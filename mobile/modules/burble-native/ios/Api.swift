import UIKit

extension NativeSession {
	/// `POST /api/app/<name>`, like lib/api.ts. `done` runs on the main thread with the status (0: no
	/// answer) and `data`.
	func call(_ name: String, _ body: Any, done: @escaping (Int, Any?) -> Void = { _, _ in }) {
		guard let url = URL(string: "\(server)/api/app/\(name)") else { return done(0, nil) }
		var request = URLRequest(url: url, timeoutInterval: 15)
		request.httpMethod = "POST"
		request.httpShouldHandleCookies = false
		request.setValue("application/json", forHTTPHeaderField: "content-type")
		request.setValue("Bearer \(token)", forHTTPHeaderField: "authorization")
		request.setValue(userAgent, forHTTPHeaderField: "user-agent")
		request.httpBody = try? JSONSerialization.data(withJSONObject: body, options: .fragmentsAllowed)
		// iOS would freeze the app halfway if it's in the background.
		var task = UIBackgroundTaskIdentifier.invalid
		let finish = {
			UIApplication.shared.endBackgroundTask(task)
			task = .invalid
		}
		task = UIApplication.shared.beginBackgroundTask(expirationHandler: finish)
		URLSession.shared.dataTask(with: request) { data, response, _ in
			let json = data.flatMap { try? JSONSerialization.jsonObject(with: $0) } as? [String: Any]
			DispatchQueue.main.async {
				done((response as? HTTPURLResponse)?.statusCode ?? 0, json?["data"])
				finish()
			}
		}.resume()
	}
}
