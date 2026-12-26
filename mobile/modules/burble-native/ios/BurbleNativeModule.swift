import ExpoModulesCore
import UserNotifications

struct SessionRecord: Record {
	@Field var server = ""
	@Field var token = ""
	@Field var userAgent = ""
	@Field var key = ""
}

struct ServiceRecord: Record {
	@Field var kind = ""
	@Field var title = ""
	@Field var url = ""
	@Field var muted = false
}

/// Events for JavaScript. Main thread only.
enum Bridge {
	static weak var module: BurbleNativeModule?
	static var listening: Set<String> = []
	/// Answered before JavaScript was up: told as soon as it listens.
	static var waitingAnswer: String?

	/// False: nobody listens.
	@discardableResult
	static func emit(_ name: String, _ body: [String: Any]) -> Bool {
		guard let module, listening.contains(name) else { return false }
		module.sendEvent(name, body)
		return true
	}
}

private struct KeychainException: Error {}

public final class BurbleNativeModule: Module {
	public func definition() -> ModuleDefinition {
		Name("BurbleNative")

		Events("answer", "decline", "hangup", "mute")

		OnStartObserving("answer") {
			self.observe("answer")
			DispatchQueue.main.async {
				guard let username = Bridge.waitingAnswer else { return }
				Bridge.waitingAnswer = nil
				Bridge.emit("answer", ["username": username])
			}
		}
		OnStartObserving("decline") { self.observe("decline") }
		OnStartObserving("hangup") { self.observe("hangup") }
		OnStartObserving("mute") { self.observe("mute") }
		OnStopObserving("answer") { self.unobserve("answer") }
		OnStopObserving("decline") { self.unobserve("decline") }
		OnStopObserving("hangup") { self.unobserve("hangup") }
		OnStopObserving("mute") { self.unobserve("mute") }

		AsyncFunction("getPushAddress") { (promise: Promise) in
			PushAddress.shared.get { promise.resolve($0) }
		}.runOnQueue(.main)

		AsyncFunction("notificationPermission") { (promise: Promise) in
			UNUserNotificationCenter.current().getNotificationSettings { settings in
				switch settings.authorizationStatus {
				case .notDetermined: promise.resolve("ask")
				case .denied: promise.resolve("denied")
				default: promise.resolve("granted")
				}
			}
		}

		AsyncFunction("askNotifications") { (promise: Promise) in
			UNUserNotificationCenter.current().requestAuthorization(options: [.alert, .sound, .badge]) {
				granted, _ in promise.resolve(granted ? "granted" : "denied")
			}
		}

		AsyncFunction("setNativeSession") { (session: SessionRecord?) in
			if session == nil { PushAddress.shared.stop() }
			let stored = NativeSession.store(
				session.map {
					NativeSession(server: $0.server, token: $0.token, userAgent: $0.userAgent, key: $0.key)
				})
			if !stored { throw KeychainException() }
			if session == nil {
				Calls.shared.endRings()
				BurbleAppDelegate.clearShown()
			} else {
				PushAddress.shared.changed()
			}
		}.runOnQueue(.main)

		Function("setOpenChat") { (tag: String?) in
			DispatchQueue.main.async {
				BurbleAppDelegate.openChat = tag
				guard let tag else { return }
				BurbleAppDelegate.clearShown { $0.request.content.userInfo["tag"] as? String == tag }
			}
		}

		AsyncFunction("startCallService") { (options: ServiceRecord) in
			if options.kind == "call", let username = URL(string: options.url)?.lastPathComponent {
				Calls.shared.start(username: username, title: options.title, muted: options.muted)
			} else {
				Audio.start()
			}
		}.runOnQueue(.main)

		AsyncFunction("stopCallService") {
			Calls.shared.stop()
			Audio.stop()
		}.runOnQueue(.main)

		Function("setSpeaker") { (on: Bool) in
			DispatchQueue.main.async { Audio.speaker(on) }
		}

		Function("endRing") { (username: String) in
			DispatchQueue.main.async { Calls.shared.endRing(username) }
		}

		Function("ringShown") { (username: String) -> Bool in
			Calls.shared.isRinging(username)
		}
	}

	private func observe(_ name: String) {
		DispatchQueue.main.async {
			Bridge.module = self
			Bridge.listening.insert(name)
		}
	}

	private func unobserve(_ name: String) {
		DispatchQueue.main.async { Bridge.listening.remove(name) }
	}
}
