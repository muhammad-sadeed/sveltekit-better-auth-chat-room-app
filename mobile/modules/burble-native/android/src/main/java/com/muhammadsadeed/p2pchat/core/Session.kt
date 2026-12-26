package com.muhammadsadeed.p2pchat.core

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import androidx.core.content.edit
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import javax.crypto.spec.SecretKeySpec

/** What notifications need while no JavaScript runs. `key`: the push key, base64url. */
internal class Session(val server: String, val token: String, val userAgent: String, val key: String) {
    /** One of the app API's functions; `body` is JSON. Blocks. False if it didn't work. */
    fun call(name: String, body: String): Boolean = try {
        val c = URL("$server/api/app/$name").openConnection() as HttpURLConnection
        try {
            c.requestMethod = "POST"
            c.instanceFollowRedirects = false // the token goes to our server only
            c.connectTimeout = 8000
            c.readTimeout = 8000
            c.doOutput = true
            c.setRequestProperty("Content-Type", "application/json")
            c.setRequestProperty("Authorization", "Bearer $token")
            c.setRequestProperty("User-Agent", userAgent)
            c.outputStream.use { it.write(body.toByteArray()) }
            c.responseCode == 200
        } finally {
            c.disconnect()
        }
    } catch (e: Exception) {
        false
    }

    /** The notification in `data.c`, or null if it isn't for this session. */
    fun open(sealed: String): JSONObject? = try {
        JSONObject(String(unseal(Base64.decode(sealed, Base64.DEFAULT), secret()), Charsets.UTF_8))
    } catch (e: Exception) {
        null
    }

    private fun secret() = SecretKeySpec(Base64.decode(key, Base64.URL_SAFE), "AES")

    companion object {
        private const val NAME = "burble_session"

        fun load(context: Context): Session? = try {
            prefs(context).getString(NAME, null)?.let {
                val s = JSONObject(String(unseal(Base64.decode(it, Base64.DEFAULT), storeKey()), Charsets.UTF_8))
                Session(s.getString("server"), s.getString("token"), s.getString("userAgent"), s.getString("key"))
            }
        } catch (e: Exception) {
            null // moved to another phone, or the Keystore lost its key: signed out until the app is opened
        }

        fun save(context: Context, s: Session?) {
            if (s == null) return prefs(context).edit { clear() }
            val json = JSONObject(mapOf("server" to s.server, "token" to s.token, "userAgent" to s.userAgent, "key" to s.key))
            val cipher = Cipher.getInstance(AES).apply { init(Cipher.ENCRYPT_MODE, storeKey()) }
            val sealed = cipher.iv + cipher.doFinal(json.toString().toByteArray())
            prefs(context).edit { putString(NAME, Base64.encodeToString(sealed, Base64.NO_WRAP)) }
        }

        private fun prefs(context: Context) = context.getSharedPreferences(NAME, Context.MODE_PRIVATE)

        private fun storeKey(): SecretKey {
            val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
            (store.getKey(NAME, null) as? SecretKey)?.let { return it }
            val use = KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
            return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").run {
                init(
                    KeyGenParameterSpec.Builder(NAME, use)
                        .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                        .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                        .setKeySize(256)
                        .build(),
                )
                generateKey()
            }
        }
    }
}

private const val AES = "AES/GCM/NoPadding"

/** iv(12), ciphertext, tag(16): `sealPush` in src/lib/server/push-pure.ts. Throws if anything was changed. */
internal fun unseal(data: ByteArray, key: SecretKey): ByteArray =
    Cipher.getInstance(AES).run {
        init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, data, 0, 12))
        doFinal(data, 12, data.size - 12)
    }
