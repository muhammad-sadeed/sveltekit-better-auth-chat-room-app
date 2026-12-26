package com.muhammadsadeed.p2pchat.core

import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.net.Uri
import android.os.Handler
import android.os.Looper
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.app.Person
import androidx.core.net.toUri
import androidx.core.os.bundleOf
import java.io.File

private const val ID = 1
private const val MESSAGES = "messages"
private const val CALLS = "calls"
private const val MISSED = "missed"
private const val FRIENDS = "friends"
internal const val ONGOING = "ongoing"

/** `path`: as in the website's addresses, e.g. `/dm/sara`. */
internal fun appIntent(context: Context, path: String): Intent =
    Intent(Intent.ACTION_VIEW, "burble:/$path".toUri())
        .setPackage(context.packageName)
        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)

internal fun openApp(context: Context, path: String): PendingIntent =
    PendingIntent.getActivity(context, 0, appIntent(context, path), PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)

/** Tells pending intents of different callers apart (extras don't). */
internal fun callUri(username: String): Uri = Uri.fromParts("call", username, null)

/** What's on screen, and what may go there. */
internal object Notifications {
    /** The app is in front (not RingActivity). */
    private var front = false
    private var openChat: String? = null

    /** When the newest news of a tag happened, for what arrives out of order (while the process lives). */
    private val newest = HashMap<String, Long>()

    /** A live ring that only the app itself shows, because it's in front. */
    private var held: News? = null

    private val main = Handler(Looper.getMainLooper())

    /** Told when a ring is over. Main thread only. */
    var ringScreen: RingActivity? = null

    @Synchronized
    fun receive(context: Context, n: News) {
        val shown = shown(context, n.tag)
        val last = maxOf(newest[n.tag] ?: 0, shown?.extras?.getLong("at") ?: 0)
        newest[n.tag] = maxOf(last, n.at)
        // In front, calls have their own bar, ringtone and "missed" message in the app.
        val seen = front && (n.tag == openChat || n.tag.startsWith("call:"))
        val act = decide(n, last, shown?.isRing == true, seen, System.currentTimeMillis())
        if (n.at >= last && n.tag.startsWith("call:") && !n.ring) main.post { ringScreen?.ended(n.tag, sure = true) }
        if (n.at >= last && held?.tag == n.tag) held = null
        if (act == Act.CLEAR && n.ring) held = n
        when (act) {
            Act.SHOW -> {
                // Replacing a ring leaves its ringtone going, and replacing by a ring doesn't wake the phone.
                if (shown != null && (shown.isRing || n.ring)) clear(context, n.tag)
                show(context, n)
            }
            Act.CLEAR -> clear(context, n.tag)
            Act.KEEP -> {}
        }
    }

    fun ringShown(context: Context, username: String) = shown(context, "call:$username")?.isRing == true

    /** Leaves a "Missed call" alone. */
    @Synchronized
    fun endRing(context: Context, username: String) {
        if (held?.username == username) held = null
        if (ringShown(context, username)) clear(context, "call:$username")
    }

    @Synchronized
    fun setOpenChat(context: Context, tag: String?) {
        openChat = tag
        if (front && tag != null) clear(context, tag)
    }

    @Synchronized
    fun setFront(context: Context, on: Boolean) {
        front = on
        if (on) {
            openChat?.let { clear(context, it) }
            // The app rings from here on.
            manager(context).activeNotifications.filter { it.notification.isRing }.forEach {
                val x = it.notification.extras
                held = News("call", x.getString("title")!!, "", it.tag, x.getString("url")!!, x.getLong("at"))
                clear(context, it.tag)
            }
        } else {
            held?.let { if (System.currentTimeMillis() < it.at + RING_MS) show(context, it) }
            held = null
        }
    }

    /** Signed out. */
    @Synchronized
    fun clearAll(context: Context) {
        held = null
        openChat = null
        manager(context).activeNotifications.forEach { if (it.id == ID) clear(context, it.tag) }
    }

    private fun clear(context: Context, tag: String) {
        manager(context).cancel(tag, ID)
        if (tag.startsWith("call:")) main.post { ringScreen?.ended(tag) }
    }

    @SuppressLint("MissingPermission") // without it nothing shows, and nothing fails
    private fun show(context: Context, n: News) {
        channels(context)
        val b = NotificationCompat.Builder(
            context,
            when (n.kind) {
                "call" -> CALLS
                "missed" -> MISSED
                "request", "accepted" -> FRIENDS
                else -> MESSAGES
            },
        )
            .setSmallIcon(R.drawable.burble_mark)
            .setContentTitle(n.title)
            .setContentIntent(openApp(context, n.url))
            .setAutoCancel(true)
            .setWhen(n.at)
            .setShowWhen(true)
            .setSilent(n.silent)
            .setOnlyAlertOnce(!n.renotify)
            .addExtras(bundleOf("at" to n.at, "ring" to n.ring, "title" to n.title, "url" to n.url))
        if (n.ring) {
            val name = n.title.removeSuffix(" is calling")
            val open = { answer: Boolean -> ringScreen(context, n, name, answer) }
            b.setContentText(context.getString(R.string.ring_text))
                .setCategory(NotificationCompat.CATEGORY_CALL)
                .setPriority(NotificationCompat.PRIORITY_MAX)
                .setOngoing(true)
                .setAutoCancel(false)
                .setTimeoutAfter(maxOf(1, n.at + RING_MS - System.currentTimeMillis()))
                .setFullScreenIntent(open(false), true)
                .setStyle(
                    NotificationCompat.CallStyle.forIncomingCall(
                        Person.Builder().setName(name).setImportant(true).build(),
                        ActionReceiver.intent(context, ActionReceiver.DECLINE, n.username),
                        open(true),
                    ),
                )
        } else {
            b.setContentText(n.body)
                .setStyle(NotificationCompat.BigTextStyle().bigText(n.body))
                .setCategory(if (n.kind == "missed") NotificationCompat.CATEGORY_MISSED_CALL else NotificationCompat.CATEGORY_MESSAGE)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
        }
        val notification = b.build()
        // The ringtone starts over until the ring ends.
        if (n.ring) notification.flags = notification.flags or Notification.FLAG_INSISTENT
        NotificationManagerCompat.from(context).notify(n.tag, ID, notification)
    }

    private fun ringScreen(context: Context, n: News, name: String, answer: Boolean): PendingIntent {
        val intent = Intent(context, RingActivity::class.java)
            .setAction(if (answer) RingActivity.ANSWER else null)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
            .setData(callUri(n.username))
            .putExtra("name", name)
            .putExtra("at", n.at)
        return PendingIntent.getActivity(context, 0, intent, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT)
    }

    private fun shown(context: Context, tag: String) =
        manager(context).activeNotifications.find { it.tag == tag && it.id == ID }?.notification

    private val Notification.isRing get() = extras.getBoolean("ring")

    private fun manager(context: Context) = context.getSystemService(NotificationManager::class.java)

    fun channels(context: Context) {
        val m = manager(context)
        fun add(id: String, name: Int, importance: Int, more: NotificationChannel.() -> Unit = {}) =
            m.createNotificationChannel(NotificationChannel(id, context.getString(name), importance).apply(more))
        add(MESSAGES, R.string.channel_messages, NotificationManager.IMPORTANCE_HIGH)
        add(CALLS, R.string.channel_calls, NotificationManager.IMPORTANCE_HIGH) {
            setSound(
                RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE),
                AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                    .build(),
            )
            enableVibration(true)
            vibrationPattern = longArrayOf(0, 1000, 1000, 1000, 1000)
        }
        add(MISSED, R.string.channel_missed, NotificationManager.IMPORTANCE_DEFAULT)
        add(FRIENDS, R.string.channel_friends, NotificationManager.IMPORTANCE_DEFAULT)
        add(ONGOING, R.string.channel_ongoing, NotificationManager.IMPORTANCE_LOW)
    }

    /** What the old app (a website wrapper) left behind: its bubble's channel and signed-in web view. */
    fun removeOldApp(context: Context) {
        val m = manager(context)
        if (m.getNotificationChannel("bubble") == null) return
        m.deleteNotificationChannel("bubble")
        File(context.dataDir, "app_webview").deleteRecursively()
    }
}
