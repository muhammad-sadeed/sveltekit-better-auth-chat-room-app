package com.muhammadsadeed.p2pchat.core

import android.app.Activity
import android.app.KeyguardManager
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.View
import android.view.WindowManager
import android.widget.TextView

/** A call on the locked screen. Also what "Answer" in the notification goes through. */
class RingActivity : Activity() {
    private val main = Handler(Looper.getMainLooper())
    private var username = ""
    private var answering = false

    override fun onCreate(saved: Bundle?) {
        super.onCreate(saved)
        @Suppress("DEPRECATION")
        if (Build.VERSION.SDK_INT < 27) {
            window.addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON)
        }
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        setContentView(R.layout.ring)
        findViewById<View>(R.id.ring_answer).setOnClickListener { answer() }
        findViewById<View>(R.id.ring_decline).setOnClickListener {
            ActionReceiver.decline(applicationContext, username)
            finish()
        }
        Notifications.ringScreen = this
        onNewIntent(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        username = intent.data?.schemeSpecificPart ?: return finish()
        answering = false
        findViewById<TextView>(R.id.ring_name).text = intent.getStringExtra("name")
        val left = intent.getLongExtra("at", 0) + RING_MS - System.currentTimeMillis()
        main.removeCallbacksAndMessages(null)
        main.postDelayed({ finish() }, left)
        if (intent.action == ANSWER) answer()
    }

    /** The app shows chats, so it needs the phone unlocked. */
    private fun answer() {
        answering = true
        Notifications.endRing(this, username) // stops the ringtone
        val lock = getSystemService(KeyguardManager::class.java)
        if (!lock.isKeyguardLocked) return open()
        lock.requestDismissKeyguard(
            this,
            object : KeyguardManager.KeyguardDismissCallback() {
                override fun onDismissSucceeded() = open()
            },
        )
    }

    private fun open() {
        // Not in the address: any link could answer calls then.
        BurbleNativeModule.answered(username)
        startActivity(appIntent(this, "/dm/$username"))
        finish()
    }

    /** The ringing stopped. While they unlock the phone only the caller giving up counts (`sure`). */
    fun ended(tag: String, sure: Boolean = false) {
        if (tag == "call:$username" && (sure || !answering)) finish()
    }

    override fun onDestroy() {
        main.removeCallbacksAndMessages(null)
        if (Notifications.ringScreen === this) Notifications.ringScreen = null
        super.onDestroy()
    }

    companion object {
        const val ANSWER = "answer"
    }
}
