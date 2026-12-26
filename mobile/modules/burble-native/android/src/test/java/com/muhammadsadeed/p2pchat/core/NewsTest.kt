package com.muhammadsadeed.p2pchat.core

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test
import java.util.Base64
import javax.crypto.AEADBadTagException
import javax.crypto.spec.SecretKeySpec

class NewsTest {
    private val now = 1_800_000_000_000L
    private fun news(kind: String, at: Long = now, close: Boolean = false) = News(kind, "t", "", "call:a", "/dm/a", at, close = close)
    private fun act(n: News, last: Long = 0, ringShown: Boolean = false, seen: Boolean = false) = decide(n, last, ringShown, seen, now)

    @Test
    fun rings() {
        assertEquals(Act.SHOW, act(news("call")))
        assertEquals(Act.SHOW, act(news("call", now - RING_MS)))
        assertEquals(Act.KEEP, act(news("call", now - RING_MS - 1))) // over by now
        assertEquals(Act.CLEAR, act(news("call"), seen = true)) // the app rings
        assertEquals(Act.KEEP, act(news("call", now - 2), last = now - 1)) // its end came first
    }

    @Test
    fun ends() {
        assertEquals(Act.CLEAR, act(news("callover", close = true), last = now - 1, ringShown = true))
        assertEquals(Act.KEEP, act(news("callover", close = true), last = now + 5)) // after "Missed call"
        assertEquals(Act.KEEP, act(news("callover", close = true))) // an earlier missed call stays
        assertEquals(Act.SHOW, act(news("missed"), last = now - 1, ringShown = true))
    }

    @Test
    fun messages() {
        assertEquals(Act.SHOW, act(news("dm", now - 3_600_000))) // however old
        assertEquals(Act.KEEP, act(news("dm", now - 2), last = now))
        assertEquals(Act.CLEAR, act(news("dm"), seen = true))
    }

    /** Made with `sealPush` (src/lib/server/push-pure.ts). */
    @Test
    fun opensWhatTheServerSealed() {
        val key = SecretKeySpec(ByteArray(32) { it.toByte() }, "AES")
        val sealed = Base64.getDecoder().decode("fYFagDgztHkcPWH1wSUZdcQEinFrMWPzclfJgvp4X5hUNy27a+SdTxrjz9xsOu3IIzz4bb5JhdrW")
        assertArrayEquals("""{"kind":"dm","title":"Sära"}""".toByteArray(), unseal(sealed, key))
        sealed[20] = (sealed[20] + 1).toByte()
        assertThrows(AEADBadTagException::class.java) { unseal(sealed, key) }
    }
}
