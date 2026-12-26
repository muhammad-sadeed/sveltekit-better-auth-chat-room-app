import CryptoKit
import Foundation
import Security

// Compiled twice: into the app, and into the notification extension (plugins/ios-app.ts copies it there).
// Foundation only, so that ios-extension/push.test.ts can run it on a Mac.

/// `PushMessage` in src/lib/server/push-pure.ts, plus `kind`.
struct PushMessage: Decodable {
	let title: String
	let body: String?
	let tag: String
	let url: String
	let silent: Bool?
	let at: Double?
	let kind: String?

	/// The end of a ring that came as a notification. It can't take the ring down here, only replace it.
	var endsRing: Bool { kind == "callover" }
	var isQuiet: Bool { silent == true || endsRing }
	/// "Call ended" alone doesn't say whose.
	var text: String { body ?? (endsRing ? "@" + tag.dropFirst("call:".count) : "") }
}

/// Opens what `sealPush` made (base64 of iv, AES-256-GCM, tag) with the phone's key (base64url).
func openPush(_ sealed: String, key: String) -> PushMessage? {
	let base64 = key.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
	guard let raw = Data(base64Encoded: base64 + "="), raw.count == 32,
		let data = Data(base64Encoded: sealed),
		let box = try? AES.GCM.SealedBox(combined: data),
		let plain = try? AES.GCM.open(box, using: SymmetricKey(data: raw))
	else { return nil }
	return try? JSONDecoder().decode(PushMessage.self, from: plain)
}

/// Something newer about the same thing is on screen already (pushes can arrive out of order).
func isOutdated(_ message: PushMessage, shown: [[AnyHashable: Any]]) -> Bool {
	shown.contains {
		$0["tag"] as? String == message.tag && ($0["at"] as? Double ?? 0) > (message.at ?? 0)
	}
}

/// What `setNativeSession` stores, for when JavaScript isn't running.
struct NativeSession: Codable {
	let server: String
	let token: String
	let userAgent: String
	let key: String

	// No access group: new items go to the first one of the `keychain-access-groups` entitlement, which
	// the app and the extension share, and reads search all of them.
	private static let item: [CFString: Any] = [
		kSecClass: kSecClassGenericPassword,
		kSecAttrService: "burble.native",
		kSecAttrAccount: "session"
	]

	/// Also while the phone is locked, once it was unlocked after starting.
	static func load() -> NativeSession? {
		var found: CFTypeRef?
		let query = item.merging([kSecReturnData: true]) { $1 }
		guard SecItemCopyMatching(query as CFDictionary, &found) == errSecSuccess,
			let data = found as? Data
		else { return nil }
		return try? JSONDecoder().decode(NativeSession.self, from: data)
	}

	/// Signed out for sure, not just unreadable (the phone wasn't unlocked since it started).
	static var isMissing: Bool { SecItemCopyMatching(item as CFDictionary, nil) == errSecItemNotFound }

	@discardableResult
	static func store(_ session: NativeSession?) -> Bool {
		SecItemDelete(item as CFDictionary)
		guard let session, let data = try? JSONEncoder().encode(session) else { return session == nil }
		let add = item.merging([
			kSecValueData: data,
			kSecAttrAccessible: kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
		]) { $1 }
		return SecItemAdd(add as CFDictionary, nil) == errSecSuccess
	}
}
