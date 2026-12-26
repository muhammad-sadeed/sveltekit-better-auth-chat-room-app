import UserNotifications

/// Runs for every notification before it's shown: Apple only carries ciphertext and "New notification".
final class NotificationService: UNNotificationServiceExtension {
	private var show: ((UNNotificationContent) -> Void)?
	private var original: UNNotificationContent?

	override func didReceive(
		_ request: UNNotificationRequest,
		withContentHandler contentHandler: @escaping (UNNotificationContent) -> Void
	) {
		show = contentHandler
		original = request.content
		guard let content = request.content.mutableCopy() as? UNMutableNotificationContent,
			let sealed = content.userInfo["c"] as? String,
			let session = NativeSession.load(), // nil: signed out, or not unlocked since it started
			let message = openPush(sealed, key: session.key)
		else { return contentHandler(request.content) }

		content.title = message.title
		content.body = message.text
		content.threadIdentifier = message.tag
		content.userInfo = ["tag": message.tag, "url": message.url, "at": message.at ?? 0, "kind": message.kind ?? ""]
		if message.isQuiet { Self.hush(content) }

		UNUserNotificationCenter.current().getDeliveredNotifications { notifications in
			let shown = notifications.map(\.request.content)
			// It replaces what's shown for the same tag (apns-collapse-id) and can't be held back: an older
			// one that arrives late repeats the newer one, without a sound.
			if isOutdated(message, shown: shown.map(\.userInfo)),
				let newest = shown.filter({ $0.userInfo["tag"] as? String == message.tag })
					.max(by: { $0.userInfo["at"] as? Double ?? 0 < $1.userInfo["at"] as? Double ?? 0 }),
				let again = newest.mutableCopy() as? UNMutableNotificationContent {
				Self.hush(again)
				contentHandler(again)
			} else {
				contentHandler(content)
			}
		}
	}

	/// Out of time (about 30 s).
	override func serviceExtensionTimeWillExpire() {
		if let original { show?(original) }
	}

	private static func hush(_ content: UNMutableNotificationContent) {
		content.sound = nil
		content.interruptionLevel = .passive
	}
}
