package com.muhammadsadeed.p2pchat.core

import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import org.json.JSONObject

/** Runs without the app: Google starts the process for each notification. */
class PushService : FirebaseMessagingService() {
    override fun onMessageReceived(message: RemoteMessage) {
        val sealed = message.data["c"] ?: return
        val news = Session.load(this)?.open(sealed) ?: return
        Notifications.receive(this, News.from(news))
    }

    // shortcut: one try, on failure the app registers again when it's opened; use WorkManager if tokens get lost.
    @Suppress("OVERRIDE_DEPRECATION") // for installation ids, which our server would have to learn first
    override fun onNewToken(token: String) {
        val session = Session.load(this) ?: return
        session.call("registerPhone", JSONObject(mapOf("token" to token, "key" to session.key)).toString())
    }
}
