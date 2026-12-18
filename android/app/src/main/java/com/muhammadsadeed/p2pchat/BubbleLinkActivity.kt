package com.muhammadsadeed.p2pchat

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.provider.Settings
import android.widget.Toast
import androidx.core.net.toUri

/**
 * Handles `p2pchat://bubble?room=CODE&handoff=TOKEN` from the site's "Pop out" button.
 * Gets the overlay (and, on 13+, notification) permission if needed, then hands off to
 * [BubbleService]. Invisible apart from the permission dialog.
 */
class BubbleLinkActivity : Activity() {
    private var pending: AppLinks.BubbleLink? = null
    private var receivedAt = 0L
    private var waitingForOverlaySettings = false

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (savedInstanceState != null) {
            val room = savedInstanceState.getString(KEY_ROOM)
            val token = savedInstanceState.getString(KEY_HANDOFF)
            if (room != null && token != null) pending = AppLinks.BubbleLink(room, token)
            receivedAt = savedInstanceState.getLong(KEY_RECEIVED_AT)
            waitingForOverlaySettings = savedInstanceState.getBoolean(KEY_WAITING)
            if (pending == null) finish()
            return
        }
        handle(intent)
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handle(intent)
    }

    private fun handle(intent: Intent) {
        val link = AppLinks.parseBubbleLink(intent.data)
        if (link == null) {
            Toast.makeText(this, R.string.bubble_invalid_link, Toast.LENGTH_SHORT).show()
            finish()
            return
        }
        pending = link
        receivedAt = SystemClock.elapsedRealtime()
        waitingForOverlaySettings = false
        proceed()
    }

    override fun onResume() {
        super.onResume()
        if (waitingForOverlaySettings) {
            waitingForOverlaySettings = false
            if (Settings.canDrawOverlays(this)) {
                proceed()
            } else {
                Toast.makeText(this, R.string.bubble_permission_denied, Toast.LENGTH_LONG).show()
                finish()
            }
        }
    }

    private fun proceed() {
        val link = pending ?: return finish()
        if (!Settings.canDrawOverlays(this)) {
            askForOverlayPermission()
            return
        }
        // The handoff token lives 60s on the server; don't start a bubble that can only show an error.
        if (SystemClock.elapsedRealtime() - receivedAt > HANDOFF_TTL_MS) {
            Toast.makeText(this, R.string.bubble_link_expired, Toast.LENGTH_LONG).show()
            finish()
            return
        }
        BubbleService.show(this, link)
        pending = null
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
        ) {
            // Optional: the bubble works without it, the notification just stays hidden.
            requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), REQUEST_NOTIFICATIONS)
        } else {
            finish()
        }
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        finish()
    }

    private fun askForOverlayPermission() {
        AlertDialog.Builder(this)
            .setTitle(R.string.bubble_permission_title)
            .setMessage(R.string.bubble_permission_message)
            .setPositiveButton(R.string.bubble_permission_open) { _, _ ->
                waitingForOverlaySettings = true
                startActivity(
                    Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, "package:$packageName".toUri()),
                )
            }
            .setNegativeButton(R.string.cancel) { _, _ -> finish() }
            .setOnCancelListener { finish() }
            .show()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        pending?.let {
            outState.putString(KEY_ROOM, it.room)
            outState.putString(KEY_HANDOFF, it.handoff)
        }
        outState.putLong(KEY_RECEIVED_AT, receivedAt)
        outState.putBoolean(KEY_WAITING, waitingForOverlaySettings)
    }

    private companion object {
        const val HANDOFF_TTL_MS = 60_000L
        const val REQUEST_NOTIFICATIONS = 1
        const val KEY_ROOM = "room"
        const val KEY_HANDOFF = "handoff"
        const val KEY_RECEIVED_AT = "receivedAt"
        const val KEY_WAITING = "waiting"
    }
}
