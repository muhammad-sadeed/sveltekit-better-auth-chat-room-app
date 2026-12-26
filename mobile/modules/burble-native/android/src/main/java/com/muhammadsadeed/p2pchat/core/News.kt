package com.muhammadsadeed.p2pchat.core

import org.json.JSONObject

/** How long a call rings (RING_MS in src/lib/server). */
internal const val RING_MS = 45_000L

/** `PushMessage` in src/lib/server/push-pure.ts, plus `kind`. */
internal class News(
    val kind: String,
    val title: String,
    val body: String,
    val tag: String,
    val url: String,
    val at: Long,
    val renotify: Boolean = false,
    val silent: Boolean = false,
    val close: Boolean = false,
) {
    val ring get() = kind == "call"
    val username get() = tag.substringAfter(':')

    companion object {
        fun from(o: JSONObject) = News(
            o.getString("kind"), o.getString("title"), o.optString("body"), o.getString("tag"), o.getString("url"),
            o.optLong("at"), o.optBoolean("renotify"), o.optBoolean("silent"), o.optBoolean("close"),
        )
    }
}

internal enum class Act { SHOW, CLEAR, KEEP }

/**
 * Same rules as `show` in src/service-worker.ts. `last`: when the newest news of this tag happened.
 * `ringShown`: what's on screen under this tag is a ring. `seen`: the app itself tells them.
 */
internal fun decide(n: News, last: Long, ringShown: Boolean, seen: Boolean, now: Long): Act {
    val late = n.at < last || (n.ring && now > n.at + RING_MS)
    return when {
        late -> Act.KEEP
        // The end of a ring leaves an earlier "Missed call" alone.
        n.close -> if (ringShown) Act.CLEAR else Act.KEEP
        seen -> Act.CLEAR
        else -> Act.SHOW
    }
}
