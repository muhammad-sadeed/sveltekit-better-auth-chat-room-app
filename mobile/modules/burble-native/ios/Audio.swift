import AVFoundation
import WebRTC

/// The one audio session, shared with react-native-webrtc. WebRTC may only touch the microphone and
/// speaker while `isAudioEnabled`: CallKit decides when a call's sound starts.
enum Audio {
	private static let rtc = RTCAudioSession.sharedInstance()
	/// Turned on by us, not by CallKit.
	private static var started = false
	/// CallKit's sound is on: a call answered while still in a room's voice.
	private static var callKit = false

	static func setUp() {
		rtc.useManualAudio = true
		rtc.isAudioEnabled = false
	}

	/// Before CallKit turns the sound on. `loud`: the speaker, unless headphones are connected.
	static func prepare(loud: Bool) {
		let config = RTCAudioSessionConfiguration.webRTC()
		config.category = AVAudioSession.Category.playAndRecord.rawValue
		config.mode = AVAudioSession.Mode.voiceChat.rawValue
		config.categoryOptions = loud ? [.allowBluetoothHFP, .defaultToSpeaker] : [.allowBluetoothHFP]
		RTCAudioSessionConfiguration.setWebRTC(config) // WebRTC applies it again when it starts
		change { try rtc.setConfiguration(config) }
	}

	/// Voice in a room: no CallKit, the `audio` background mode keeps it going.
	static func start() {
		guard !started else { return }
		started = true
		prepare(loud: true)
		change { try rtc.setActive(true) }
		rtc.isAudioEnabled = true
	}

	static func stop() {
		guard started else { return }
		started = false
		if !callKit { rtc.isAudioEnabled = false }
		change { try rtc.setActive(false) } // WebRTC counts: it stays active for CallKit's call
		if !callKit { quiet() }
	}

	static func activated(_ session: AVAudioSession) {
		callKit = true
		rtc.audioSessionDidActivate(session)
		rtc.isAudioEnabled = true
	}

	static func deactivated(_ session: AVAudioSession) {
		callKit = false
		rtc.isAudioEnabled = false
		rtc.audioSessionDidDeactivate(session)
		quiet()
	}

	static func speaker(_ on: Bool) {
		change { try rtc.overrideOutputAudioPort(on ? .speaker : .none) }
	}

	/// The app's own sounds: they follow the silent switch and don't stop music.
	private static func quiet() {
		change { try rtc.setCategory(.ambient, mode: .default, options: []) }
	}

	private static func change(_ body: () throws -> Void) {
		rtc.lockForConfiguration()
		defer { rtc.unlockForConfiguration() }
		do { try body() } catch { NSLog("burble audio: %@", error.localizedDescription) }
	}
}
