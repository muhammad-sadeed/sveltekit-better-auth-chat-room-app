package com.muhammadsadeed.p2pchat.core

import android.content.Context
import android.media.AudioAttributes
import android.media.AudioDeviceCallback
import android.media.AudioDeviceInfo
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.os.Build
import android.os.Handler
import android.os.Looper

/** Where a call's sound goes. Main thread only. */
internal class CallAudio(context: Context, private val room: Boolean, private val onEarpiece: (Boolean) -> Unit) {
    private val audio = context.getSystemService(AudioManager::class.java)

    /** Someone's choice, until another headset comes or goes. null: a headset, else the usual place. */
    private var speaker: Boolean? = null

    // Other apps' music stops, and comes back afterwards.
    private val focus = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
        .setAudioAttributes(
            AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                .build(),
        )
        .build()

    private val devices = object : AudioDeviceCallback() {
        override fun onAudioDevicesAdded(added: Array<AudioDeviceInfo>) = changed(added)
        override fun onAudioDevicesRemoved(removed: Array<AudioDeviceInfo>) = changed(removed)
        private fun changed(which: Array<AudioDeviceInfo>) {
            if (which.none { it.type in HEADSETS }) return
            speaker = null
            route()
        }
    }

    fun start() {
        audio.requestAudioFocus(focus)
        audio.mode = AudioManager.MODE_IN_COMMUNICATION
        audio.registerAudioDeviceCallback(devices, Handler(Looper.getMainLooper()))
        route()
    }

    fun setSpeaker(on: Boolean) {
        speaker = on
        route()
    }

    @Suppress("DEPRECATION")
    fun stop() {
        audio.unregisterAudioDeviceCallback(devices)
        if (Build.VERSION.SDK_INT >= 31) {
            audio.clearCommunicationDevice()
        } else {
            audio.isSpeakerphoneOn = false
            audio.isBluetoothScoOn = false
            audio.stopBluetoothSco()
        }
        audio.mode = AudioManager.MODE_NORMAL
        audio.abandonAudioFocusRequest(focus)
        onEarpiece(false)
    }

    @Suppress("DEPRECATION")
    private fun route() {
        val out = if (Build.VERSION.SDK_INT >= 31) audio.availableCommunicationDevices else audio.getDevices(AudioManager.GET_DEVICES_OUTPUTS).toList()
        val headset = HEADSETS.firstNotNullOfOrNull { type -> out.find { it.type == type } }
        val loud = speaker ?: (room && headset == null)
        if (Build.VERSION.SDK_INT >= 31) {
            val to = if (loud) out.find { it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER } else headset ?: out.find { it.type == AudioDeviceInfo.TYPE_BUILTIN_EARPIECE }
            if (to == null || !audio.setCommunicationDevice(to)) audio.clearCommunicationDevice()
        } else {
            val bluetooth = !loud && headset?.type == AudioDeviceInfo.TYPE_BLUETOOTH_SCO
            if (bluetooth) audio.startBluetoothSco() else audio.stopBluetoothSco()
            audio.isBluetoothScoOn = bluetooth
            audio.isSpeakerphoneOn = loud
        }
        onEarpiece(!loud && headset == null)
    }

    private companion object {
        /** Best first. */
        val HEADSETS = listOf(
            AudioDeviceInfo.TYPE_BLE_HEADSET,
            AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
            AudioDeviceInfo.TYPE_WIRED_HEADSET,
            AudioDeviceInfo.TYPE_WIRED_HEADPHONES,
            AudioDeviceInfo.TYPE_USB_HEADSET,
        )
    }
}
