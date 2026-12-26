package com.muhammadsadeed.p2pchat.core

import android.Manifest
import android.content.pm.PackageManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.credentials.exceptions.GetCredentialCancellationException
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import com.facebook.react.jstasks.HeadlessJsTaskContext
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import com.google.android.gms.tasks.Task
import com.google.android.gms.tasks.Tasks
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import expo.modules.interfaces.permissions.PermissionsStatus
import expo.modules.kotlin.Promise
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.records.Field
import expo.modules.kotlin.records.Record

class NativeSession : Record {
    @Field val server: String = ""
    @Field val token: String = ""
    @Field val userAgent: String = ""
    @Field val key: String = ""
}

class CallOptions : Record {
    @Field val kind: String = "call"
    @Field val title: String = ""
    @Field val url: String = ""
    @Field val muted: Boolean = false
}

/** The interface is described in index.ts. */
@Suppress("DEPRECATION") // Firebase's tokens: see PushService
class BurbleNativeModule : Module() {
    private val context get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()
    private var task: Int? = null
    private var forgetting: Task<Void> = Tasks.forResult(null)

    override fun definition() = ModuleDefinition {
        Name("BurbleNative")
        Events("answer", "decline", "hangup", "mute")

        OnCreate {
            instance = this@BurbleNativeModule
            Notifications.removeOldApp(context)
        }
        OnDestroy {
            if (instance == this@BurbleNativeModule) {
                instance = null
                listening = false
            }
        }
        OnStartObserving("answer") {
            main.post {
                listening = true
                waiting?.let { (username, at) -> if (System.currentTimeMillis() < at + RING_MS) answered(username) }
                waiting = null
            }
        }
        OnStopObserving("answer") { main.post { listening = false } }

        OnActivityEntersForeground { Notifications.setFront(context, true) }
        OnActivityEntersBackground { Notifications.setFront(context, false) }

        // Not set up in this build: FirebaseInitProvider found no ids (plugins/android-app.ts).
        Constant("pushAvailable") { FirebaseApp.getApps(context).isNotEmpty() }

        AsyncFunction("getPushAddress") { promise: Promise ->
            if (FirebaseApp.getApps(context).isEmpty()) return@AsyncFunction promise.resolve(null)
            // Turned off and on again: not the address that's about to go.
            forgetting.continueWithTask { FirebaseMessaging.getInstance().token }.addOnCompleteListener {
                promise.resolve(if (it.isSuccessful) mapOf("token" to it.result) else null)
            }
        }

        AsyncFunction("notificationPermission") { promise: Promise -> permission(ask = false, promise) }
        AsyncFunction("askNotifications") { promise: Promise -> permission(ask = true, promise) }

        AsyncFunction("setNativeSession") { s: NativeSession? ->
            Session.save(context, s?.let { Session(it.server, it.token, it.userAgent, it.key) })
            if (s == null) {
                Notifications.clearAll(context)
                main.post { waiting = null }
            }
            if (FirebaseApp.getApps(context).isEmpty()) return@AsyncFunction
            val messaging = FirebaseMessaging.getInstance()
            messaging.isAutoInitEnabled = s != null
            // Whatever is still on its way to this phone has nowhere to go any more.
            if (s == null) forgetting = messaging.deleteToken()
        }

        Function("setOpenChat") { tag: String? -> Notifications.setOpenChat(context, tag) }
        Function("ringShown") { username: String -> Notifications.ringShown(context, username) }
        Function("endRing") { username: String -> Notifications.endRing(context, username) }

        AsyncFunction("startCallService") { o: CallOptions ->
            if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                throw CodedException("The microphone isn't allowed")
            }
            CallService.start(context, CallService.Call(o.kind == "room", o.title, o.url, o.muted, System.currentTimeMillis()))
            // React Native stops JavaScript's timers in the background, except while such a task runs.
            if (task == null) {
                task = tasks()?.startTask(HeadlessJsTaskConfig("BurbleCall", Arguments.createMap(), 0, true))
            }
        }.runOnQueue(Queues.MAIN)

        AsyncFunction("stopCallService") {
            CallService.stop(context)
            task?.let { tasks()?.finishTask(it) }
            task = null
        }.runOnQueue(Queues.MAIN)

        AsyncFunction("setSpeaker") { on: Boolean -> CallService.setSpeaker(on) }.runOnQueue(Queues.MAIN)

        AsyncFunction("googleIdToken") Coroutine { webClientId: String ->
            val activity = appContext.currentActivity ?: throw Exceptions.MissingActivity()
            val request = GetCredentialRequest.Builder()
                .addCredentialOption(GetSignInWithGoogleOption.Builder(webClientId).build())
                .build()
            try {
                val credential = CredentialManager.create(activity).getCredential(activity, request).credential
                GoogleIdTokenCredential.createFrom((credential as CustomCredential).data).idToken
            } catch (e: GetCredentialCancellationException) {
                null
            }
        }
    }

    private fun tasks() = (appContext.reactContext as? ReactContext)?.let(HeadlessJsTaskContext::getInstance)

    private fun permission(ask: Boolean, promise: Promise) {
        val name = Manifest.permission.POST_NOTIFICATIONS
        val on = NotificationManagerCompat.from(context).areNotificationsEnabled()
        val permissions = appContext.permissions
        // Before Android 13 there's nothing to ask: they're on, or turned off in the phone's settings.
        if (on || Build.VERSION.SDK_INT < 33 || permissions == null) return promise.resolve(if (on) "granted" else "denied")
        val answer = { status: Map<String, expo.modules.interfaces.permissions.PermissionsResponse> ->
            val p = status[name]
            promise.resolve(
                when {
                    p?.status == PermissionsStatus.GRANTED -> "granted"
                    p?.canAskAgain == false -> "denied"
                    else -> "ask"
                },
            )
        }
        if (ask) permissions.askForPermissions(answer, name) else permissions.getPermissions(answer, name)
    }

    companion object {
        private var instance: BurbleNativeModule? = null
        private val main = Handler(Looper.getMainLooper())

        /** Does JavaScript wait for "answer"? Main thread only, like `waiting`. */
        private var listening = false

        /** Answered before it did: who, and when. */
        private var waiting: Pair<String, Long>? = null

        internal fun answered(username: String) {
            if (listening) emit("answer", username) else waiting = username to System.currentTimeMillis()
        }

        /** Does nothing while no JavaScript runs. */
        internal fun emit(event: String, username: String, muted: Boolean? = null) {
            instance?.sendEvent(event, mapOf("username" to username) + (muted?.let { mapOf("muted" to it) } ?: emptyMap()))
        }
    }
}
