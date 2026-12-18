package com.muhammadsadeed.p2pchat

import android.net.Uri
import androidx.core.net.toUri
import java.util.Locale

/** URLs into the hosted site. The origin comes from the `appOrigin` Gradle property. */
object AppLinks {
    val ORIGIN: Uri = BuildConfig.APP_ORIGIN.toUri()

    /** Server route that trades a one-time handoff token for a session cookie, then redirects to `next`. */
    const val HANDOFF_PATH = "/api/handoff"

    /** The handoff route rejects requests without this header (blocks login CSRF via plain links). */
    val HANDOFF_HEADERS = mapOf("X-P2P-Bubble" to "1")

    private val ROOM = Regex("^[A-Z2-9]{6,10}$")
    private val HANDOFF = Regex("^[A-Za-z0-9_-]{43}$")

    fun twa(action: String): Uri = ORIGIN.buildUpon()
        .path("/")
        .appendQueryParameter("source", "twa")
        .appendQueryParameter("action", action)
        .build()

    fun handoff(room: String, token: String): String = ORIGIN.buildUpon()
        .path(HANDOFF_PATH)
        .appendQueryParameter("token", token)
        .appendQueryParameter("next", "/room/$room?overlay=1")
        .build()
        .toString()

    fun isAppOrigin(uri: Uri): Boolean =
        uri.scheme.equals(ORIGIN.scheme, ignoreCase = true) &&
            uri.host.equals(ORIGIN.host, ignoreCase = true) &&
            effectivePort(uri) == effectivePort(ORIGIN)

    private fun effectivePort(uri: Uri): Int = when {
        uri.port != -1 -> uri.port
        uri.scheme.equals("https", ignoreCase = true) -> 443
        uri.scheme.equals("http", ignoreCase = true) -> 80
        else -> -1
    }

    /** Parsed `p2pchat://bubble?room=..&handoff=..`, or null if anything is off. */
    data class BubbleLink(val room: String, val handoff: String)

    fun parseBubbleLink(uri: Uri?): BubbleLink? {
        if (uri == null || uri.scheme != "p2pchat" || uri.host != "bubble") return null
        val room = uri.getQueryParameter("room")?.uppercase(Locale.ROOT) ?: return null
        val handoff = uri.getQueryParameter("handoff") ?: return null
        if (!ROOM.matches(room) || !HANDOFF.matches(handoff)) return null
        return BubbleLink(room, handoff)
    }
}
