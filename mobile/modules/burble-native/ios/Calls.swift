import AVFoundation
import CallKit
import PushKit
import UIKit

/// The iPhone's own call screen. Everything here runs on the main thread, except `isRinging`.
final class Calls: NSObject {
	static let shared = Calls()
	private static let ringSeconds = 45.0 // RING_MS

	private struct Call {
		let username: String
		var answered = false
		/// JavaScript has taken it over (`startCallService`).
		var claimed = false
		var muted = false
		var background = UIBackgroundTaskIdentifier.invalid
	}

	private let provider: CXProvider
	private let controller = CXCallController()
	private var registry: PKPushRegistry?
	private var calls: [UUID: Call] = [:] {
		didSet {
			lock.withLock { ringing = Set(calls.values.filter { !$0.answered }.map(\.username)) }
		}
	}
	private let lock = NSLock()
	private var ringing: Set<String> = []

	override private init() {
		let config = CXProviderConfiguration()
		config.supportsVideo = false
		config.maximumCallGroups = 1
		config.maximumCallsPerCallGroup = 1
		config.supportedHandleTypes = [.generic]
		// The Phone app's list would sync to iCloud, and calling back from it isn't handled.
		config.includesCallsInRecents = false
		provider = CXProvider(configuration: config)
		super.init()
		provider.setDelegate(self, queue: nil)
	}

	/// At every launch: iOS starts the app for a ring and hands it over as soon as this exists.
	func listen() {
		registry = PKPushRegistry(queue: .main)
		registry?.delegate = self
		listening = !NativeSession.isMissing
	}

	/// Whether Apple sends this phone rings. Setting it asks Apple for a token.
	var listening = false {
		didSet {
			if listening != oldValue { registry?.desiredPushTypes = listening ? [.voIP] : [] }
		}
	}

	/// Any thread.
	func isRinging(_ username: String) -> Bool {
		lock.withLock { ringing.contains(username) }
	}

	private func find(_ username: String) -> UUID? {
		calls.first { $0.value.username == username }?.key
	}

	// MARK: - From JavaScript

	/// Again for the same call: only `muted` can have changed.
	func start(username: String, title: String, muted: Bool) {
		if let id = find(username), let call = calls[id] {
			calls[id]?.claimed = true
			if !call.claimed { Audio.prepare(loud: false) } // JavaScript has just set its own mode
			// Answered in the app while the iPhone was ringing too.
			if !call.answered { request(CXAnswerCallAction(call: id)) }
			if call.muted != muted {
				calls[id]?.muted = muted
				request(CXSetMutedCallAction(call: id, muted: muted))
			}
			return
		}
		let id = UUID()
		calls[id] = Call(username: username, answered: true, claimed: true)
		let action = CXStartCallAction(call: id, handle: CXHandle(type: .generic, value: username))
		request(action) { [self] error in
			guard calls[id] != nil else { return provider.reportCall(with: id, endedAt: nil, reason: .remoteEnded) }
			if error == nil {
				provider.reportCall(with: id, updated: Self.update(username, name: title))
			} else {
				// CallKit refused (another app's call): the sound works without it.
				Audio.start()
			}
		}
	}

	/// The call is over. Not one just answered: JavaScript first stops what it was in before.
	func stop() {
		for (id, call) in calls where call.claimed { finish(id, .remoteEnded) }
	}

	/// Also one that was answered, but JavaScript couldn't join.
	func endRing(_ username: String) {
		for (id, call) in calls where call.username == username && !call.claimed { finish(id, .remoteEnded) }
	}

	/// Signed out, or notifications switched off. A call JavaScript has taken over is its to end.
	func endRings() {
		for (id, call) in calls where !call.claimed { finish(id, .remoteEnded) }
	}

	// MARK: -

	private func request(_ action: CXAction, done: @escaping (Error?) -> Void = { _ in }) {
		controller.request(CXTransaction(action: action)) { error in
			DispatchQueue.main.async { done(error) }
		}
	}

	private static func update(_ username: String, name: String) -> CXCallUpdate {
		let update = CXCallUpdate()
		update.remoteHandle = CXHandle(type: .generic, value: username)
		update.localizedCallerName = name
		update.hasVideo = false
		update.supportsHolding = false
		update.supportsGrouping = false
		update.supportsUngrouping = false
		update.supportsDTMF = false
		return update
	}

	private func finish(_ id: UUID, _ reason: CXCallEndedReason) {
		provider.reportCall(with: id, endedAt: nil, reason: reason)
		forget(id)
	}

	private func forget(_ id: UUID) {
		guard let call = calls.removeValue(forKey: id) else { return }
		UIApplication.shared.endBackgroundTask(call.background)
		if Bridge.waitingAnswer == call.username { Bridge.waitingAnswer = nil }
	}

	/// iOS ends the app, and in time stops its VoIP pushes, if one arrives without a call being reported:
	/// so also for one that can't be read or is over, which is then ended at once.
	private func ring(_ message: PushMessage?, done: @escaping () -> Void) {
		let username = message.flatMap { $0.tag.hasPrefix("call:") ? String($0.tag.dropFirst(5)) : nil }
		let title = message?.title ?? "Burble"
		let suffix = " is calling" // pushFor() in push-pure.ts
		let name = title.hasSuffix(suffix) ? String(title.dropLast(suffix.count)) : title
		let id = UUID()
		let previous = username.flatMap(find)
		let busy = previous.map { calls[$0]?.answered == true } ?? false
		// They hung up and rang again before we noticed the first one was over.
		if let previous, !busy { finish(previous, .remoteEnded) }
		if let username, !busy { calls[id] = Call(username: username) }

		provider.reportNewIncomingCall(with: id, update: Self.update(username ?? "burble", name: name)) {
			error in
			DispatchQueue.main.async { [self] in
				if error != nil {
					forget(id) // Do Not Disturb, or the caller is blocked on this iPhone
				} else if username == nil || busy {
					provider.reportCall(with: id, endedAt: nil, reason: busy ? .answeredElsewhere : .failed)
				} else if calls[id] != nil {
					keepAwake(id)
					BurbleReact.wake() // so that answering is quick
					poll(id, until: Date().addingTimeInterval(Self.ringSeconds))
				}
				done()
			}
		}
	}

	private func keepAwake(_ id: UUID) {
		calls[id]?.background = UIApplication.shared.beginBackgroundTask { [self] in
			UIApplication.shared.endBackgroundTask(calls[id]?.background ?? .invalid)
			calls[id]?.background = .invalid
		}
	}

	/// The server tells iPhones nothing when a ring is over (each VoIP push must ring): ask. Until
	/// JavaScript has taken the call over: it may refuse after the answer (no microphone).
	private func poll(_ id: UUID, until: Date) {
		guard let call = calls[id], !call.claimed else { return }
		guard Date() < until, let session = NativeSession.load() else {
			return call.answered ? () : finish(id, .unanswered)
		}
		session.call("callState", call.username) { [self] status, state in
			guard let call = calls[id], !call.claimed else { return }
			let again = { DispatchQueue.main.asyncAfter(deadline: .now() + 2) { [self] in poll(id, until: until) } }
			switch (status, state as? String) {
			case (200, "ringing"), (0, _), (429, _), (500..., _): again()
			case (200, "accepted"): call.answered ? again() : finish(id, .answeredElsewhere)
			case (200, "declined"): finish(id, .declinedElsewhere)
			default: finish(id, .remoteEnded)
			}
		}
	}
}

extension Calls: PKPushRegistryDelegate {
	func pushRegistry(_: PKPushRegistry, didUpdate credentials: PKPushCredentials, for _: PKPushType) {
		if listening { PushAddress.shared.voip = credentials.token.hex }
	}

	func pushRegistry(_: PKPushRegistry, didInvalidatePushTokenFor _: PKPushType) {
		PushAddress.shared.voip = nil
	}

	func pushRegistry(
		_: PKPushRegistry, didReceiveIncomingPushWith payload: PKPushPayload, for _: PKPushType,
		completion: @escaping () -> Void
	) {
		let message = (payload.dictionaryPayload["c"] as? String).flatMap { sealed in
			NativeSession.load().flatMap { openPush(sealed, key: $0.key) }
		}
		ring(message, done: completion)
	}
}

extension Calls: CXProviderDelegate {
	func providerDidReset(_: CXProvider) {
		for (id, call) in calls {
			if call.answered { hangUp(call) }
			forget(id)
		}
	}

	func provider(_: CXProvider, perform action: CXStartCallAction) {
		Audio.prepare(loud: false)
		action.fulfill()
		// shortcut: counts from now, not from when they answer; JavaScript doesn't say when that is.
		provider.reportOutgoingCall(with: action.callUUID, connectedAt: nil)
	}

	func provider(_: CXProvider, perform action: CXAnswerCallAction) {
		let id = action.callUUID
		guard let call = calls[id] else { return action.fail() }
		calls[id]?.answered = true
		Audio.prepare(loud: false)
		action.fulfill()
		if call.claimed { return }
		if !Bridge.emit("answer", ["username": call.username]) { Bridge.waitingAnswer = call.username }
		BurbleReact.wake()
		DispatchQueue.main.asyncAfter(deadline: .now() + 30) { [self] in
			guard let call = calls[id], !call.claimed else { return }
			NativeSession.load()?.call("endCall", call.username)
			finish(id, .failed)
		}
	}

	/// Decline or hang up, on the iPhone's call screen.
	func provider(_: CXProvider, perform action: CXEndCallAction) {
		if let call = calls[action.callUUID] {
			if call.answered {
				hangUp(call)
			} else {
				NativeSession.load()?.call("endCall", call.username)
				Bridge.emit("decline", ["username": call.username])
			}
			forget(action.callUUID)
		}
		action.fulfill()
	}

	private func hangUp(_ call: Call) {
		if !Bridge.emit("hangup", ["username": call.username]) || !call.claimed {
			NativeSession.load()?.call("endCall", call.username)
		}
	}

	func provider(_: CXProvider, perform action: CXSetMutedCallAction) {
		if let call = calls[action.callUUID], call.muted != action.isMuted {
			calls[action.callUUID]?.muted = action.isMuted
			Bridge.emit("mute", ["username": call.username, "muted": action.isMuted])
		}
		action.fulfill()
	}

	func provider(_: CXProvider, didActivate session: AVAudioSession) { Audio.activated(session) }
	func provider(_: CXProvider, didDeactivate session: AVAudioSession) { Audio.deactivated(session) }
}
