import UIKit

extension Data {
	var hex: String { map { String(format: "%02x", $0) }.joined() }
}

/// Apple's two tokens for this phone: one for notifications, one for rings. Main thread only.
final class PushAddress {
	static let shared = PushAddress()

	private var token: String?
	var voip: String? { didSet { changed() } }
	private var waiting: [([String: Any]?) -> Void] = []
	private var timeout: DispatchWorkItem?
	/// What JavaScript was told, so that a later change is sent to the server without it.
	private var told: String?

	func get(_ done: @escaping ([String: Any]?) -> Void) {
		waiting.append(done)
		guard waiting.count == 1 else { return }
		token = nil // only the one Apple gives now
		Calls.shared.listening = true
		UIApplication.shared.registerForRemoteNotifications()
		// The token for rings can be missing (no such capability): go on without it. The other one can't.
		let timeout = DispatchWorkItem { [self] in answer() }
		self.timeout = timeout
		DispatchQueue.main.asyncAfter(deadline: .now() + 5, execute: timeout)
	}

	/// Signed out, or notifications switched off. Stopped at Apple too: our server may not have heard of
	/// it (offline) and goes on sending.
	func stop() {
		UIApplication.shared.unregisterForRemoteNotifications()
		Calls.shared.listening = false
		told = nil
		token = nil
		voip = nil
		answer()
	}

	func registered(_ data: Data?) {
		guard Calls.shared.listening else { return } // asked for before `stop`
		token = data?.hex
		if token == nil { answer() } else { changed() }
	}

	private var value: [String: Any]? {
		guard let token else { return nil }
		return ["token": token, "ios": ["voip": voip as Any? ?? NSNull(), "sandbox": Self.sandbox]]
	}

	private func answer() {
		timeout?.cancel()
		guard !waiting.isEmpty else { return }
		told = token.map { "\($0) \(voip ?? "")" }
		let value = value
		for done in waiting { done(value) }
		waiting = []
	}

	/// Also after the session was stored: a token may have come too late for JavaScript's answer.
	func changed() {
		if token != nil, voip != nil { answer() }
		guard let told, let token, let value, told != "\(token) \(voip ?? "")",
			let session = NativeSession.load()
		else { return }
		self.told = "\(token) \(voip ?? "")"
		session.call("registerPhone", value.merging(["key": session.key]) { $1 })
	}

	/// Which of Apple's servers knows the tokens. Only builds from Xcode or a development profile use the
	/// sandbox; TestFlight and the App Store have no profile inside, ad hoc builds one for production.
	private static let sandbox: Bool = {
		#if targetEnvironment(simulator)
			return true
		#else
			guard let path = Bundle.main.path(forResource: "embedded", ofType: "mobileprovision"),
				let data = FileManager.default.contents(atPath: path),
				let text = String(data: data, encoding: .isoLatin1)
			else { return false }
			return text.range(
				of: "<key>aps-environment</key>\\s*<string>development</string>", options: .regularExpression) != nil
		#endif
	}()
}
