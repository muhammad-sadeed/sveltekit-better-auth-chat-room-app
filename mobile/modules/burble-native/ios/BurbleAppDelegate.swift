import ExpoModulesCore
import UserNotifications

public final class BurbleAppDelegate: ExpoAppDelegateSubscriber, UNUserNotificationCenterDelegate {
	/// The chat on screen.
	static var openChat: String?

	public func application(
		_: UIApplication, didFinishLaunchingWithOptions _: [UIApplication.LaunchOptionsKey: Any]? = nil
	) -> Bool {
		UNUserNotificationCenter.current().delegate = self
		Audio.setUp()
		Calls.shared.listen()
		return true
	}

	public func application(
		_: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken token: Data
	) {
		PushAddress.shared.registered(token)
	}

	public func application(_: UIApplication, didFailToRegisterForRemoteNotificationsWithError _: Error) {
		PushAddress.shared.registered(nil)
	}

	/// Burble is in front.
	public func userNotificationCenter(
		_: UNUserNotificationCenter, willPresent notification: UNNotification,
		withCompletionHandler done: @escaping (UNNotificationPresentationOptions) -> Void
	) {
		let info = notification.request.content.userInfo
		let tag = info["tag"] as? String
		let kind = info["kind"] as? String
		// The ring may still be shown from before the app was opened.
		if kind == "callover" { Self.clearShown { $0.request.content.userInfo["tag"] as? String == tag } }
		// Rings only come this way without a VoIP token; the app rings by itself.
		let known = kind == "call" || kind == "callover" || (tag != nil && tag == Self.openChat)
		done(known ? [] : [.banner, .list, .sound])
	}

	public func userNotificationCenter(
		_: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
		withCompletionHandler done: @escaping () -> Void
	) {
		if let path = response.notification.request.content.userInfo["url"] as? String,
			let url = URL(string: "burble:/" + path) {
			// The app is still starting: Expo keeps it as the first address. It's running: React Native's
			// `url` event. Not UIApplication.open, which can fail before the app is in front.
			_ = ExpoAppDelegateSubscriberManager.application(.shared, open: url, options: [:])
			NotificationCenter.default.post(
				name: Notification.Name("RCTOpenURLNotification"), object: nil,
				userInfo: ["url": url.absoluteString])
		}
		done()
	}

	static func clearShown(where match: @escaping (UNNotification) -> Bool = { _ in true }) {
		let center = UNUserNotificationCenter.current()
		center.getDeliveredNotifications { shown in
			center.removeDeliveredNotifications(
				withIdentifiers: shown.filter(match).map(\.request.identifier))
		}
	}
}

/// Runs the app's JavaScript for a ring while Burble is closed. Expo only starts it once there's a window,
/// which a background launch doesn't have; the window then takes over the view made here.
public enum BurbleReact {
	/// Set in AppDelegate.swift (plugins/ios-app.ts).
	public static var makeRootView: (() -> UIView)?
	fileprivate static var running = false
	/// Never on screen. The view needs a size, or parts of the app wait for one.
	fileprivate static var early: UIWindow?

	static func wake() {
		guard !running, let makeRootView else { return }
		let window = UIWindow(frame: UIScreen.main.bounds)
		let view = makeRootView()
		view.frame = window.bounds
		window.addSubview(view)
		window.layoutIfNeeded()
		early = window
	}
}

public final class BurbleReactDelegateHandler: ExpoReactDelegateHandler {
	override public func createReactRootView(
		reactDelegate _: ExpoReactDelegate, moduleName _: String,
		initialProperties _: [AnyHashable: Any]?, launchOptions _: [UIApplication.LaunchOptionsKey: Any]?
	) -> UIView? {
		BurbleReact.running = true
		let view = BurbleReact.early?.subviews.first
		view?.removeFromSuperview()
		BurbleReact.early = nil
		return view // nil: Expo makes one
	}
}
