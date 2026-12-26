package com.muhammadsadeed.p2pchat.core

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import org.json.JSONObject
import kotlin.concurrent.thread

/** Buttons on notifications that don't open the app. */
class ActionReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val username = intent.data?.schemeSpecificPart ?: ""
        when (intent.action) {
            DECLINE -> {
                val done = goAsync()
                decline(context, username) { done.finish() }
            }
            HANGUP -> CallService.hangUp()
            MUTE -> CallService.toggleMute()
        }
    }

    companion object {
        const val DECLINE = "decline"
        const val HANGUP = "hangup"
        const val MUTE = "mute"

        fun intent(context: Context, action: String, username: String = ""): PendingIntent = PendingIntent.getBroadcast(
            context,
            0,
            Intent(context, ActionReceiver::class.java).setAction(action).setData(callUri(username)),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )

        fun decline(context: Context, username: String, done: () -> Unit = {}) {
            Notifications.endRing(context, username)
            BurbleNativeModule.emit("decline", username)
            thread {
                Session.load(context)?.call("endCall", JSONObject.quote(username))
                done()
            }
        }
    }
}
