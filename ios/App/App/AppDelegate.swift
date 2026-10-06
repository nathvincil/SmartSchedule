import UIKit
import Capacitor
import FirebaseCore
import FirebaseMessaging
import WidgetKit

@UIApplicationMain
class AppDelegate: UIResponder, UIApplicationDelegate, MessagingDelegate {

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        #if DEBUG && targetEnvironment(simulator)
        // Deterministic widget QA without loading the web app/account or
        // replacing calendar data. The fixture writes only app-group prefs.
        if ProcessInfo.processInfo.environment["FASTI_WIDGET_QA"] == "1" {
            WidgetCenter.shared.reloadTimelines(ofKind: "FastiUpNext")
            return true
        }
        #endif
        // Firebase Authentication may configure Firebase later when its plugin
        // loads. Messaging needs the app configured at launch so it can turn an
        // APNs token into the FCM registration token our API sends to.
        if FirebaseApp.app() == nil {
            FirebaseApp.configure()
        }
        Messaging.messaging().delegate = self
        BackgroundUploadCoordinator.shared.prepare()
        return true
    }

    // Map Apple's device token into FCM. The FastiPushBridgePlugin reads the
    // resulting FCM token after this callback; the Capacitor push plugin's
    // registration event is intentionally left for the APNs token only.
    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        Messaging.messaging().apnsToken = deviceToken
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        NotificationCenter.default.post(name: .capacitorDidFailToRegisterForRemoteNotifications, object: error)
    }

    func messaging(_ messaging: Messaging, didReceiveRegistrationToken fcmToken: String?) {
        // The native bridge fetches the current token on demand. This callback
        // exists so Firebase can refresh it without making app launch depend on
        // the timing of the JavaScript listener.
    }

    func applicationWillResignActive(_ application: UIApplication) {
        // Sent when the application is about to move from active to inactive state. This can occur for certain types of temporary interruptions (such as an incoming phone call or SMS message) or when the user quits the application and it begins the transition to the background state.
        // Use this method to pause ongoing tasks, disable timers, and invalidate graphics rendering callbacks. Games should use this method to pause the game.
    }

    func applicationDidEnterBackground(_ application: UIApplication) {
        // Use this method to release shared resources, save user data, invalidate timers, and store enough application state information to restore your application to its current state in case it is terminated later.
        // If your application supports background execution, this method is called instead of applicationWillTerminate: when the user quits.
    }

    func applicationWillEnterForeground(_ application: UIApplication) {
        // Called as part of the transition from the background to the active state; here you can undo many of the changes made on entering the background.
    }

    func applicationDidBecomeActive(_ application: UIApplication) {
        // Restart any tasks that were paused (or not yet started) while the application was inactive. If the application was previously in the background, optionally refresh the user interface.
    }

    func applicationWillTerminate(_ application: UIApplication) {
        // Called when the application is about to terminate. Save data if appropriate. See also applicationDidEnterBackground:.
    }

    func application(_ app: UIApplication, open url: URL, options: [UIApplication.OpenURLOptionsKey: Any] = [:]) -> Bool {
        let widgetPomodoroAction: String? = {
            guard url.scheme?.lowercased() == "fasti", url.host?.lowercased() == "widget" else { return nil }
            switch url.path.lowercased() {
            case "/pomodoro/start", "/focus/start": return "start"
            case "/pomodoro/toggle", "/focus/toggle": return "toggle"
            case "/pomodoro/skip", "/focus/skip": return "skip"
            case "/pomodoro/reset", "/focus/reset": return "reset"
            default: return nil
            }
        }()
        if let action = widgetPomodoroAction {
            // The Lock Screen and widget controls must mutate native shared
            // state before Capacitor launches. This is intentionally not a
            // best-effort WebView callback: the Live Activity is synchronized
            // immediately so it remains visible after the user locks the phone.
            if #available(iOS 17.0, *) {
                guard FastiPomodoroIntentStore.apply(action) else { return false }
                Task {
                    let active = await FastiPomodoroLiveActivityManager.syncStoredNow()
                    NSLog("Fasti Pomodoro URL action %@; Live Activity active: %@", action, active ? "true" : "false")
                }
            } else {
                let type: String
                switch action {
                case "start": type = "startFocus"
                case "toggle": type = "toggleFocusPause"
                case "skip": type = "skipFocus"
                default: type = "resetFocus"
                }
                FastiWidgetStore.queueAction(type: type)
                FastiPomodoroLiveActivityManager.syncStored()
            }
        }
        if url.scheme?.lowercased() == "fasti", url.host?.lowercased() == "widget" {
            switch url.path.lowercased() {
            case "/event/next":
                FastiUpNextSelection.advance(1)
                if #available(iOS 16.1, *) { FastiEventLiveActivityManager.shift(1) }
            case "/event/previous":
                FastiUpNextSelection.advance(-1)
                if #available(iOS 16.1, *) { FastiEventLiveActivityManager.shift(-1) }
            default: break
            }
        }
        let handledByCapacitor = ApplicationDelegateProxy.shared.application(app, open: url, options: options)
        return handledByCapacitor || widgetPomodoroAction != nil
    }

    func application(_ application: UIApplication, continue userActivity: NSUserActivity, restorationHandler: @escaping ([UIUserActivityRestoring]?) -> Void) -> Bool {
        // Called when the app was launched with an activity, including Universal Links.
        // Feel free to add additional processing here, but if you want the App API to support
        // tracking app url opens, make sure to keep this call
        return ApplicationDelegateProxy.shared.application(application, continue: userActivity, restorationHandler: restorationHandler)
    }

    func application(_ application: UIApplication, handleEventsForBackgroundURLSession identifier: String, completionHandler: @escaping () -> Void) {
        BackgroundUploadCoordinator.shared.handleEvents(identifier: identifier, completionHandler: completionHandler)
    }

}

/// Owns the UI window under UIKit's scene-based application lifecycle.
@objc(FastiSceneDelegate)
class FastiSceneDelegate: UIResponder, UIWindowSceneDelegate {

    var window: UIWindow?

    func scene(
        _ scene: UIScene,
        willConnectTo session: UISceneSession,
        options connectionOptions: UIScene.ConnectionOptions
    ) {
        guard let windowScene = scene as? UIWindowScene else { return }

        let window = UIWindow(windowScene: windowScene)
        if ProcessInfo.processInfo.environment["FASTI_WIDGET_QA"] == "1" {
            let controller = UIViewController()
            controller.view.backgroundColor = .systemBackground
            window.rootViewController = controller
        } else {
            window.rootViewController = UIStoryboard(name: "Main", bundle: nil).instantiateInitialViewController()
        }
        self.window = window
        window.makeKeyAndVisible()

        for context in connectionOptions.urlContexts {
            route(url: context.url, options: context.options)
        }
        for activity in connectionOptions.userActivities {
            route(userActivity: activity)
        }
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        for context in URLContexts {
            route(url: context.url, options: context.options)
        }
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        route(userActivity: userActivity)
    }

    private func route(url: URL, options: UIScene.OpenURLOptions) {
        var applicationOptions: [UIApplication.OpenURLOptionsKey: Any] = [
            .openInPlace: options.openInPlace,
        ]
        if let sourceApplication = options.sourceApplication {
            applicationOptions[.sourceApplication] = sourceApplication
        }
        if let annotation = options.annotation {
            applicationOptions[.annotation] = annotation
        }
        if let eventAttribution = options.eventAttribution {
            applicationOptions[.eventAttribution] = eventAttribution
        }
        _ = (UIApplication.shared.delegate as? AppDelegate)?.application(
            UIApplication.shared,
            open: url,
            options: applicationOptions
        )
    }

    private func route(userActivity: NSUserActivity) {
        _ = (UIApplication.shared.delegate as? AppDelegate)?.application(
            UIApplication.shared,
            continue: userActivity,
            restorationHandler: { _ in }
        )
    }

}

@objc(FastiBridgeViewController)
class FastiBridgeViewController: CAPBridgeViewController {
    override func capacitorDidLoad() {
        bridge?.registerPluginInstance(BackgroundUploadPlugin())
        bridge?.registerPluginInstance(FastiPushBridgePlugin())
        bridge?.registerPluginInstance(WidgetBridgePlugin())
        bridge?.registerPluginInstance(ThemeIconBridgePlugin())
    }
}

@objc(BackgroundUploadPlugin)
class BackgroundUploadPlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "BackgroundUploadPlugin"
    let jsName = "BackgroundUpload"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "startUpload", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getUpload", returnType: CAPPluginReturnPromise)
    ]

    @objc func startUpload(_ call: CAPPluginCall) {
        guard let key = call.getString("key"), !key.isEmpty,
              let url = call.getString("url"), !url.isEmpty,
              let base64 = call.getString("base64"), !base64.isEmpty else {
            call.reject("Missing upload data")
            return
        }
        do {
            let state = try BackgroundUploadCoordinator.shared.start(
                key: key,
                endpoint: url,
                base64: base64,
                fileName: call.getString("fileName") ?? "upload",
                mimeType: call.getString("mimeType") ?? "application/octet-stream",
                fields: call.getObject("fields") ?? [:],
                headers: call.getObject("headers") ?? [:]
            )
            call.resolve(state)
        } catch {
            call.reject("Could not queue background upload", nil, error)
        }
    }

    @objc func getUpload(_ call: CAPPluginCall) {
        guard let key = call.getString("key") else {
            call.resolve(["status": "missing"])
            return
        }
        call.resolve(BackgroundUploadCoordinator.shared.state(for: key))
    }
}

final class BackgroundUploadCoordinator: NSObject, URLSessionDataDelegate {
    static let shared = BackgroundUploadCoordinator()
    private let sessionIdentifier = "com.getfasti.app.background-uploads"
    private let defaultsPrefix = "fasti.background-upload."
    private var responseData: [Int: Data] = [:]
    private var backgroundCompletion: (() -> Void)?
    private lazy var session: URLSession = {
        let config = URLSessionConfiguration.background(withIdentifier: sessionIdentifier)
        config.sessionSendsLaunchEvents = true
        config.isDiscretionary = false
        config.waitsForConnectivity = true
        config.timeoutIntervalForRequest = 120
        config.timeoutIntervalForResource = 60 * 60
        let queue = OperationQueue()
        queue.maxConcurrentOperationCount = 1
        return URLSession(configuration: config, delegate: self, delegateQueue: queue)
    }()

    func prepare() { _ = session }

    func handleEvents(identifier: String, completionHandler: @escaping () -> Void) {
        guard identifier == sessionIdentifier else {
            completionHandler()
            return
        }
        backgroundCompletion = completionHandler
        prepare()
    }

    func start(key: String, endpoint: String, base64: String, fileName: String, mimeType: String, fields: JSObject, headers: JSObject) throws -> JSObject {
        let existing = state(for: key)
        if existing["status"] as? String == "processing" { return existing }
        guard let fileData = Data(base64Encoded: base64) else { throw UploadError.invalidData }
        let boundary = "FastiBoundary" + UUID().uuidString.replacingOccurrences(of: "-", with: "")
        let directory = try FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
            .appendingPathComponent("BackgroundUploads", isDirectory: true)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        let safeKey = key.replacingOccurrences(of: "[^a-zA-Z0-9._-]", with: "_", options: .regularExpression)
        let bodyURL = directory.appendingPathComponent(safeKey + ".multipart")
        FileManager.default.createFile(atPath: bodyURL.path, contents: nil)
        let handle = try FileHandle(forWritingTo: bodyURL)
        defer { try? handle.close() }
        for (name, value) in fields {
            try handle.write(contentsOf: Data("--\(boundary)\r\nContent-Disposition: form-data; name=\"\(name)\"\r\n\r\n\(value)\r\n".utf8))
        }
        let cleanName = fileName.replacingOccurrences(of: "\"", with: "").replacingOccurrences(of: "\r", with: "").replacingOccurrences(of: "\n", with: "")
        try handle.write(contentsOf: Data("--\(boundary)\r\nContent-Disposition: form-data; name=\"file\"; filename=\"\(cleanName)\"\r\nContent-Type: \(mimeType)\r\n\r\n".utf8))
        try handle.write(contentsOf: fileData)
        try handle.write(contentsOf: Data("\r\n--\(boundary)--\r\n".utf8))

        guard let requestURL = URL(string: endpoint) else { throw UploadError.invalidURL }
        var request = URLRequest(url: requestURL)
        request.httpMethod = "POST"
        request.setValue("multipart/form-data; boundary=\(boundary)", forHTTPHeaderField: "Content-Type")
        for (name, value) in headers { request.setValue(String(describing: value), forHTTPHeaderField: name) }
        let task = session.uploadTask(with: request, fromFile: bodyURL)
        task.taskDescription = key
        // The user is actively waiting on this import (onboarding / Upload tab), so ask the
        // background session to schedule it ahead of any other queued transfers instead of
        // treating it as a low-priority trickle upload.
        task.priority = URLSessionTask.highPriority
        let next: JSObject = ["status": "processing", "updatedAt": Date().timeIntervalSince1970 * 1000]
        save(next, for: key)
        task.resume()
        return next
    }

    func state(for key: String) -> JSObject {
        guard let data = UserDefaults.standard.data(forKey: defaultsPrefix + key),
              let object = try? JSONSerialization.jsonObject(with: data) as? JSObject else { return ["status": "missing"] }
        return object
    }

    private func save(_ state: JSObject, for key: String) {
        if let data = try? JSONSerialization.data(withJSONObject: state) {
            UserDefaults.standard.set(data, forKey: defaultsPrefix + key)
        }
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        responseData[dataTask.taskIdentifier, default: Data()].append(data)
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        guard let key = task.taskDescription else { return }
        let body = responseData.removeValue(forKey: task.taskIdentifier) ?? Data()
        let status = (task.response as? HTTPURLResponse)?.statusCode ?? 0
        if error == nil, (200..<300).contains(status), let response = String(data: body, encoding: .utf8) {
            save(["status": "done", "response": response, "updatedAt": Date().timeIntervalSince1970 * 1000], for: key)
        } else {
            let responseError = String(data: body, encoding: .utf8)
            let message = error?.localizedDescription ?? ((responseError?.isEmpty == false) ? responseError! : "Upload failed (\(status))")
            save(["status": "error", "error": message, "updatedAt": Date().timeIntervalSince1970 * 1000], for: key)
        }
        if let uploadTask = task as? URLSessionUploadTask, let original = uploadTask.originalRequest?.httpBodyStream {
            original.close()
        }
        let directory = try? FileManager.default.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: false)
            .appendingPathComponent("BackgroundUploads", isDirectory: true)
        let safeKey = key.replacingOccurrences(of: "[^a-zA-Z0-9._-]", with: "_", options: .regularExpression)
        if let bodyURL = directory?.appendingPathComponent(safeKey + ".multipart") { try? FileManager.default.removeItem(at: bodyURL) }
    }

    func urlSessionDidFinishEvents(forBackgroundURLSession session: URLSession) {
        DispatchQueue.main.async {
            self.backgroundCompletion?()
            self.backgroundCompletion = nil
        }
    }

    enum UploadError: Error { case invalidData, invalidURL }
}
