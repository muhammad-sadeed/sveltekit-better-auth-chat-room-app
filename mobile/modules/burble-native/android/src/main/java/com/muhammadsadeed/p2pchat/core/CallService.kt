package com.muhammadsadeed.p2pchat.core

import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.PowerManager
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.core.app.Person
import androidx.core.app.ServiceCompat

/** Keeps the app running, with its microphone and network, while in a call or in a room's voice chat. */
class CallService : Service() {
    private lateinit var audio: CallAudio
    private lateinit var awake: PowerManager.WakeLock
    private var nearEar: PowerManager.WakeLock? = null

    override fun onBind(intent: Intent?) = null

    override fun onCreate() {
        super.onCreate()
        val power = getSystemService(PowerManager::class.java)
        // While nothing plays (ringing, reconnecting) nothing else keeps the phone awake.
        awake = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "burble:call").apply { setReferenceCounted(false) }
        nearEar = PowerManager.PROXIMITY_SCREEN_OFF_WAKE_LOCK.takeIf(power::isWakeLockLevelSupported)
            ?.let { power.newWakeLock(it, "burble:ear").apply { setReferenceCounted(false) } }
        audio = CallAudio(this, now?.room == true) { earpiece ->
            if (earpiece) nearEar?.acquire(LONGEST_MS) else nearEar?.release()
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        try {
            val type = if (Build.VERSION.SDK_INT >= 30) ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE else 0
            ServiceCompat.startForeground(this, ID, notification(now!!), type)
        } catch (e: Exception) {
            // Stopped already, or not allowed any more: the call goes on for as long as the app is open.
            Log.w("Burble", "call service not started", e)
            stopSelf()
            return START_NOT_STICKY
        }
        if (running == null) {
            running = this
            awake.acquire(LONGEST_MS)
            audio.start()
        }
        return START_NOT_STICKY
    }

    /** Swiped away from the recent apps: hang up, or it would go on without a screen. */
    override fun onTaskRemoved(rootIntent: Intent?) {
        hangUp()
        stopSelf()
    }

    override fun onDestroy() {
        if (running == this) {
            running = null
            audio.stop()
            awake.release()
            nearEar?.release()
        }
        super.onDestroy()
    }

    private fun notification(call: Call) = NotificationCompat.Builder(this, ONGOING).apply {
        val mute = ActionReceiver.intent(this@CallService, ActionReceiver.MUTE)
        val hangUp = ActionReceiver.intent(this@CallService, ActionReceiver.HANGUP)
        setSmallIcon(R.drawable.burble_mark)
        setContentTitle(call.title)
        setContentText(getString(if (call.room) R.string.room_text else R.string.call_text))
        setContentIntent(openApp(this@CallService, call.url))
        setOngoing(true)
        setSilent(true)
        setWhen(call.since)
        setUsesChronometer(!call.room)
        setCategory(NotificationCompat.CATEGORY_CALL)
        setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
        addAction(0, getString(if (call.muted) R.string.call_unmute else R.string.call_mute), mute)
        if (call.room) {
            addAction(0, getString(R.string.call_leave), hangUp)
        } else {
            setStyle(NotificationCompat.CallStyle.forOngoingCall(Person.Builder().setName(call.title).build(), hangUp))
        }
    }.build()

    private fun update() = getSystemService(NotificationManager::class.java).notify(ID, notification(now!!))

    class Call(val room: Boolean, val title: String, val url: String, var muted: Boolean, val since: Long) {
        val username get() = if (room) "" else url.substringAfterLast('/')
    }

    companion object {
        private const val ID = 2
        private const val LONGEST_MS = 12 * 3600_000L

        /** Main thread only. */
        private var now: Call? = null
        private var running: CallService? = null

        /** Also changes what a running one shows. From the front only: throws otherwise (Android's rule). */
        fun start(context: Context, call: Call) {
            val same = now?.takeIf { it.room == call.room && it.url == call.url }
            if (same == null) stop(context)
            now = Call(call.room, call.title, call.url, call.muted, same?.since ?: call.since)
            Notifications.channels(context)
            // Not startForegroundService: that one crashes the app if the call ends before it's up.
            if (same != null && running != null) running!!.update() else context.startService(Intent(context, CallService::class.java))
        }

        fun stop(context: Context) {
            now = null
            context.stopService(Intent(context, CallService::class.java))
        }

        fun setSpeaker(on: Boolean) {
            running?.audio?.setSpeaker(on)
        }

        fun hangUp() {
            now?.let { BurbleNativeModule.emit("hangup", it.username) }
        }

        fun toggleMute() {
            val call = now ?: return
            call.muted = !call.muted
            running?.update()
            BurbleNativeModule.emit("mute", call.username, call.muted)
        }
    }
}
