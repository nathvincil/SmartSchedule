import ActivityKit
import Foundation
import UserNotifications
import WidgetKit

enum FastiUpNextSelection {
    private static let appGroup = "group.com.getfasti.app"
    private static let snapshotKey = "fasti.widgetSnapshot.v1"
    private static let selectedIDKey = "fasti.widget.upNextSelectedId"

    /// Advances the native widget selection without touching the user's
    /// schedule. Keeping the selection in the app group lets iOS 17 widget
    /// buttons work while the app is suspended.
    static func advance(_ direction: Int) {
        guard let defaults = UserDefaults(suiteName: appGroup),
              let json = defaults.string(forKey: snapshotKey),
              let data = json.data(using: .utf8),
              let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
        let now = Date().timeIntervalSince1970 * 1_000
        let queue = ((root["upNextQueue"] as? [[String: Any]]) ?? ((root["upNext"] as? [String: Any]).map { [$0] } ?? [])).filter {
            if let endAt = $0["endAt"] as? NSNumber { return endAt.doubleValue > now }
            let formatter = DateFormatter()
            formatter.locale = Locale(identifier: "en_US_POSIX")
            formatter.dateFormat = "yyyy-MM-dd HH:mm"
            guard let date = $0["date"] as? String, let end = $0["end"] as? String,
                  let finish = formatter.date(from: "\(date) \(end)") else { return false }
            return finish.timeIntervalSince1970 * 1_000 > now
        }
        guard !queue.isEmpty else {
            defaults.removeObject(forKey: selectedIDKey)
            WidgetCenter.shared.reloadTimelines(ofKind: "FastiUpNext")
            return
        }
        let selectedID = defaults.string(forKey: selectedIDKey)
        let currentIndex = selectedID.flatMap { id in queue.firstIndex { selectionKey($0) == id || ($0["id"] as? String) == id } } ?? 0
        let nextIndex = max(0, min(queue.count - 1, currentIndex + (direction >= 0 ? 1 : -1)))
        let nextID = selectionKey(queue[nextIndex])
        defaults.set(nextID, forKey: selectedIDKey)
        defaults.synchronize()
        WidgetCenter.shared.reloadTimelines(ofKind: "FastiUpNext")
    }

    private static func selectionKey(_ event: [String: Any]) -> String {
        ["id", "date", "start"].map { event[$0] as? String ?? "" }.joined(separator: "|")
    }
}

@available(iOS 16.1, *)
struct FastiPomodoroAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        var phase: String
        var status: String
        var endAt: Double?
        var remainingMs: Double
    }

    var name: String
}

@available(iOS 16.1, *)
struct FastiEventAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        var id: String
        var title: String
        var date: String
        var start: String
        var end: String?
        var location: String?
        var isCurrent: Bool
        var startAt: Double?
        var endAt: Double?
        var nextTitle: String?
        var nextDate: String?
        var nextStart: String?
        var nextEnd: String?
        var nextLocation: String?
        var nextStartAt: Double?
        var nextEndAt: Double?
        var position: Int
        var total: Int
    }

    var name: String
    var supportsRemoteUpdates: Bool?
    var createdAt: Double?
    var ownerID: String?
}

/// Mirrors the Up Next source-filtered queue into an iOS Live Activity. The
/// arrows deliberately operate on the same queue exported to widgets, so the
/// lock screen can never show an event hidden by the user's Today filter.
@available(iOS 16.1, *)
@MainActor
enum FastiEventLiveActivityManager {
    private static let appGroup = "group.com.getfasti.app"
    private static let snapshotKey = "fasti.widgetSnapshot.v1"
    private static let nativeSurfacesEnabledKey = "fasti.nativeSurfacesEnabled.v1"
    private static var remoteURL: URL?
    private static var remoteHeaders: [String: String] = [:]
    private static var fcmToken: String?
    private static var remoteOwnerID: String?
    private static var tokenTasks: [String: Task<Void, Never>] = [:]
    private static var lastRegistration: Data?
    // Injected by the app target only. The widget extension must not call
    // UIApplication APIs, but app-side token uploads need a short background lease.
    static var beginRemoteWork: (() -> (() -> Void))?

    static func configureRemote(url: String, headers: [String: String], token: String?, owner: String) {
        guard let endpoint = URL(string: url), endpoint.scheme == "https" else { return }
        if remoteHeaders["Authorization"] != headers["Authorization"] { lastRegistration = nil }
        remoteURL = endpoint
        remoteHeaders = headers
        fcmToken = token
        remoteOwnerID = owner.isEmpty ? nil : owner
    }

    static func clearRemoteConfiguration() {
        remoteURL = nil
        remoteHeaders = [:]
        remoteOwnerID = nil
        fcmToken = nil
        lastRegistration = nil
    }

    static func updateRemoteToken(_ token: String?, for headers: [String: String]) async {
        // Ignore an FCM callback belonging to a previous account/export.
        guard headers == remoteHeaders else { return }
        fcmToken = token
        await registerRemote()
    }

    /// Token delivery is asynchronous and may arrive after the JS bridge call.
    /// Observe it natively so locking the phone doesn't lose registration.
    private static func observeToken(_ activity: Activity<FastiEventAttributes>) {
        guard tokenTasks[activity.id] == nil else { return }
        tokenTasks[activity.id] = Task {
            for await _ in activity.pushTokenUpdates {
                lastRegistration = nil
                await registerRemote()
            }
            tokenTasks.removeValue(forKey: activity.id)
        }
    }

    static func registerRemote() async {
        guard let url = remoteURL, let fcmToken, !fcmToken.isEmpty,
              let activity = Activity<FastiEventAttributes>.activities.first,
              let owner = remoteOwnerID, activity.attributes.ownerID == owner,
              let token = activity.pushToken,
              let json = UserDefaults(suiteName: appGroup)?.string(forKey: snapshotKey),
              let data = json.data(using: .utf8),
              let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
        let events = queueFrom(root).map { event -> [String: Any] in
            var value = event
            value["startAt"] = eventTimestamp(event, end: false)
            value["endAt"] = eventTimestamp(event, end: true)
            return value
        }
        var body: [String: Any] = ["activityId": activity.id,
            "activityToken": token.map { String(format: "%02x", $0) }.joined(),
            "fcmToken": fcmToken, "events": events,
            "createdAt": activity.attributes.createdAt ?? Date().timeIntervalSince1970 * 1_000]
        guard let fingerprint = try? JSONSerialization.data(withJSONObject: body, options: [.sortedKeys]),
              fingerprint != lastRegistration else { return }
        body["snapshotAt"] = Date().timeIntervalSince1970 * 1_000
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.timeoutInterval = 15
        request.allHTTPHeaderFields = remoteHeaders
        request.httpBody = try? JSONSerialization.data(withJSONObject: body)
        let finishWork = beginRemoteWork?()
        defer { finishWork?() }
        do {
            let (_, response) = try await URLSession.shared.data(for: request)
            guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode) else {
                NSLog("Fasti event boundary registration failed; retrying on next sync")
                return
            }
            lastRegistration = fingerprint
        } catch {
            NSLog("Fasti event boundary registration unavailable; retrying on next sync")
        }
    }

    static func syncStored() {
        Task { _ = await syncStoredNow() }
    }

    @discardableResult
    static func syncStoredNow() async -> Bool {
        guard nativeSurfacesEnabled else {
            await stopNow()
            return false
        }
        return await sync(snapshotJSON: UserDefaults(suiteName: appGroup)?.string(forKey: snapshotKey))
    }

    @available(iOS 16.1, *)
    static func stopAll() async {
        await stopNow()
    }

    @discardableResult
    private static func sync(snapshotJSON: String?) async -> Bool {
        guard nativeSurfacesEnabled else {
            await stopNow()
            return false
        }
        guard let snapshotJSON,
              let data = snapshotJSON.data(using: .utf8),
              let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
            await stopNow()
            return false
        }
        guard cardIsEnabledToday(in: root) else {
            await stopNow()
            return false
        }
        let queue = queueFrom(root)
        guard !queue.isEmpty else {
            await registerRemote()
            await stopNow()
            return false
        }
        let nextState = state(for: queue, index: 0)
        // Keep the next event visible before it starts. Previously this guard only
        // created the activity for an event already in progress, which made the
        // Lock Screen look empty until the user reopened Fasti during the event.
        let active = await update(nextState)
        await registerRemote()
        return active
    }

    static func shift(_ direction: Int) {
        Task { await shiftNow(direction) }
    }

    static func shiftNow(_ direction: Int) async {
        guard let activity = Activity<FastiEventAttributes>.activities.first,
              let json = UserDefaults(suiteName: appGroup)?.string(forKey: snapshotKey),
              let data = json.data(using: .utf8),
              let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { return }
        guard nativeSurfacesEnabled, cardIsEnabledToday(in: root) else {
            await stopNow()
            return
        }
        let queue = queueFrom(root)
        guard !queue.isEmpty else { return }
        guard #available(iOS 16.2, *) else { return }
        let old = queue.firstIndex {
            ($0["id"] as? String) == activity.content.state.id &&
            ($0["date"] as? String) == activity.content.state.date &&
            ($0["start"] as? String) == activity.content.state.start
        } ?? 0
        let next = max(0, min(queue.count - 1, old + (direction >= 0 ? 1 : -1)))
        guard next != old else { return }
        // App Intents run in the extension, where app-only auth configuration
        // is intentionally absent. Update this activity, never recreate it.
        let nextState = state(for: queue, index: next)
        await activity.update(ActivityContent(state: nextState, staleDate: staleDate(nextState)))
    }

    private static func queueFrom(_ root: [String: Any]) -> [[String: Any]] {
        let queue = root["upNextQueue"] as? [[String: Any]] ?? (root["upNext"] as? [String: Any]).map { [$0] } ?? []
        let now = Date().timeIntervalSince1970 * 1_000
        return queue.filter {
            guard let start = eventTimestamp($0, end: false), let end = eventTimestamp($0, end: true) else { return false }
            return end > start && end > now
        }.sorted { (eventTimestamp($0, end: false) ?? 0) < (eventTimestamp($1, end: false) ?? 0) }
    }

    private static func state(for queue: [[String: Any]], index: Int) -> FastiEventAttributes.ContentState {
        let event = queue[max(0, min(queue.count - 1, index))]
        let now = Date().timeIntervalSince1970 * 1_000
        let start = event["start"] as? String ?? ""
        let end = event["end"] as? String
        let startAt = eventTimestamp(event, end: false)
        let endAt = eventTimestamp(event, end: true)
        let current = startAt.map { $0 <= now } == true && endAt.map { $0 > now } == true
        let next = index + 1 < queue.count ? queue[index + 1] : nil
        return FastiEventAttributes.ContentState(
            id: event["id"] as? String ?? "event",
            title: event["title"] as? String ?? "Event",
            date: event["date"] as? String ?? "",
            start: start,
            end: end,
            location: event["location"] as? String,
            isCurrent: current,
            startAt: startAt,
            endAt: endAt,
            nextTitle: next?["title"] as? String,
            nextDate: next?["date"] as? String,
            nextStart: next?["start"] as? String,
            nextEnd: next?["end"] as? String,
            nextLocation: next?["location"] as? String,
            nextStartAt: next.flatMap { eventTimestamp($0, end: false) },
            nextEndAt: next.flatMap { eventTimestamp($0, end: true) },
            position: index,
            total: queue.count
        )
    }

    private static func timestamp(date: String?, time: String) -> Double? {
        guard let date, !date.isEmpty, !time.isEmpty else { return nil }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = .current
        formatter.dateFormat = "yyyy-MM-dd HH:mm"
        guard let parsed = formatter.date(from: "\(date) \(time)") else { return nil }
        return parsed.timeIntervalSince1970 * 1_000
    }

    private static func eventTimestamp(_ event: [String: Any], end: Bool) -> Double? {
        if let value = event[end ? "endAt" : "startAt"] as? NSNumber { return value.doubleValue }
        return timestamp(date: event["date"] as? String, time: event[end ? "end" : "start"] as? String ?? "")
    }

    private static func staleDate(_ state: FastiEventAttributes.ContentState) -> Date? {
        let boundary = state.isCurrent ? state.endAt : state.startAt
        return boundary.map { Date(timeIntervalSince1970: $0 / 1_000) }
    }

    private static var nativeSurfacesEnabled: Bool {
        UserDefaults(suiteName: appGroup)?.object(forKey: nativeSurfacesEnabledKey) as? Bool ?? true
    }

    private static func cardIsEnabledToday(in snapshot: [String: Any]) -> Bool {
        let card = snapshot["lockScreenEventCard"] as? [String: Any] ?? [:]
        guard card["enabled"] as? Bool ?? true else { return false }
        let dayKey = Calendar.current.isDateInWeekend(Date()) ? "weekends" : "weekdays"
        return card[dayKey] as? Bool ?? true
    }

    private static func update(_ state: FastiEventAttributes.ContentState) async -> Bool {
        guard ActivityAuthorizationInfo().areActivitiesEnabled else { return false }
        if let activity = Activity<FastiEventAttributes>.activities.first {
            if activity.attributes.supportsRemoteUpdates == true && activity.attributes.ownerID == remoteOwnerID {
                observeToken(activity)
                if #available(iOS 16.2, *) {
                    await activity.update(ActivityContent(state: state, staleDate: staleDate(state)))
                } else { await activity.update(using: state) }
                return true
            }
            // Activities made by older builds have no push token. Replace once.
            await activity.end(dismissalPolicy: .immediate)
        }
        do {
            let activity: Activity<FastiEventAttributes>
            if #available(iOS 16.2, *) {
                activity = try Activity.request(attributes: FastiEventAttributes(name: "Up Next", supportsRemoteUpdates: true, createdAt: Date().timeIntervalSince1970 * 1_000, ownerID: remoteOwnerID),
                    content: ActivityContent(state: state, staleDate: staleDate(state)), pushType: .token)
            } else {
                activity = try Activity.request(attributes: FastiEventAttributes(name: "Up Next", supportsRemoteUpdates: true, createdAt: Date().timeIntervalSince1970 * 1_000, ownerID: remoteOwnerID), contentState: state, pushType: .token)
            }
            observeToken(activity)
            return true
        } catch {
            NSLog("Fasti event Live Activity request failed: %@", String(describing: error))
            return false
        }
    }

    private static func stopNow() async {
        for activity in Activity<FastiEventAttributes>.activities {
            tokenTasks.removeValue(forKey: activity.id)?.cancel()
            if #available(iOS 16.2, *) {
                await activity.end(nil, dismissalPolicy: .immediate)
            } else {
                await activity.end(dismissalPolicy: .immediate)
            }
        }
    }
}

/// Keeps the system-owned Pomodoro surface in sync with the same app-group
/// snapshot used by the widgets. It deliberately never changes JS state.
enum FastiPomodoroLiveActivityManager {
    private static let appGroup = "group.com.getfasti.app"
    private static let snapshotKey = "fasti.widgetSnapshot.v1"
    private static let completionNotificationId = "fasti.pomodoro.native.completion"
    private static let nativeSurfacesEnabledKey = "fasti.nativeSurfacesEnabled.v1"

    static func syncStored() {
        sync(snapshotJSON: UserDefaults(suiteName: appGroup)?.string(forKey: snapshotKey))
    }

    static func sync(snapshotJSON: String?) {
        guard #available(iOS 16.1, *) else { return }
        Task {
            await syncNow(snapshotJSON: snapshotJSON)
        }
    }

    /// Use this from a widget/App Intent action. The explicit await matters: it
    /// gives a user-initiated start enough time to create the Live Activity
    /// before the widget extension is suspended.
    @available(iOS 16.1, *)
    @discardableResult
    static func syncStoredNow() async -> Bool {
        guard nativeSurfacesEnabled else {
            await stopNow()
            return false
        }
        return await syncNow(snapshotJSON: UserDefaults(suiteName: appGroup)?.string(forKey: snapshotKey))
    }

    @available(iOS 16.1, *)
    static func stopAll() async {
        await stopNow()
    }

    @available(iOS 16.1, *)
    @discardableResult
    private static func syncNow(snapshotJSON: String?) async -> Bool {
        guard nativeSurfacesEnabled else {
            await stopNow()
            return false
        }
        guard let snapshotJSON,
              let data = snapshotJSON.data(using: .utf8),
              let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let focus = root["focus"] as? [String: Any] else {
            await stopNow()
            return false
        }

        let status = focus["status"] as? String ?? "idle"
        let phase = focus["phase"] as? String ?? "work"
        let remainingMs = number(focus["remainingMs"], fallback: number(focus["durationMs"], fallback: 1_500_000))
        let endAt = numberOptional(focus["endAt"])
        let state = FastiPomodoroAttributes.ContentState(phase: phase, status: status, endAt: endAt, remainingMs: remainingMs)

        if status == "running" || status == "paused" {
            let isLive = await update(state)
            scheduleCompletionIfNeeded(status: status, phase: phase, endAt: endAt)
            return isLive
        } else {
            await stopNow()
            return false
        }
    }

    @available(iOS 16.1, *)
    private static func update(_ state: FastiPomodoroAttributes.ContentState) async -> Bool {
        let authorization = ActivityAuthorizationInfo()
        guard authorization.areActivitiesEnabled else {
            NSLog("Fasti Pomodoro Live Activity unavailable: Live Activities are disabled for this device or app")
            return false
        }
        if let activity = Activity<FastiPomodoroAttributes>.activities.first {
            await activity.update(using: state)
            return true
        }
        do {
            let activity = try Activity.request(
                attributes: FastiPomodoroAttributes(name: "Pomodoro"),
                contentState: state,
                pushType: nil
            )
            NSLog("Fasti Pomodoro Live Activity started: %@", activity.id)
            return true
        } catch {
            // Keep the app/widget timer usable if Live Activities are disabled,
            // but leave an actionable native diagnostic rather than swallowing
            // the failed user-initiated request.
            NSLog("Fasti Pomodoro Live Activity request failed: %@", String(describing: error))
            return false
        }
    }

    private static func stop() {
        UNUserNotificationCenter.current().removePendingNotificationRequests(withIdentifiers: [completionNotificationId])
        guard #available(iOS 16.1, *) else { return }
        Task {
            await stopNow()
        }
    }

    @available(iOS 16.1, *)
    private static func stopNow() async {
        UNUserNotificationCenter.current().removePendingNotificationRequests(withIdentifiers: [completionNotificationId])
        for activity in Activity<FastiPomodoroAttributes>.activities {
            if #available(iOS 16.2, *) {
                await activity.end(nil, dismissalPolicy: .immediate)
            } else {
                await activity.end(dismissalPolicy: .immediate)
            }
        }
    }

    private static func scheduleCompletionIfNeeded(status: String, phase: String, endAt: Double?) {
        let center = UNUserNotificationCenter.current()
        center.removePendingNotificationRequests(withIdentifiers: [completionNotificationId])
        guard status == "running", let endAt else { return }
        let seconds = (endAt / 1_000) - Date().timeIntervalSince1970
        guard seconds > 1 else { return }
        let content = UNMutableNotificationContent()
        content.title = phase == "work" ? "Focus session complete" : "Break complete"
        content.body = phase == "work" ? "Time for a break." : "Ready to focus again?"
        content.sound = .default
        content.interruptionLevel = .timeSensitive
        center.add(UNNotificationRequest(
            identifier: completionNotificationId,
            content: content,
            trigger: UNTimeIntervalNotificationTrigger(timeInterval: seconds, repeats: false)
        ))
    }

    private static func number(_ value: Any?, fallback: Double) -> Double {
        if let value = value as? NSNumber { return value.doubleValue }
        if let value = value as? String, let parsed = Double(value) { return parsed }
        return fallback
    }

    private static func numberOptional(_ value: Any?) -> Double? {
        if let value = value as? NSNumber { return value.doubleValue }
        if let value = value as? String { return Double(value) }
        return nil
    }

    private static var nativeSurfacesEnabled: Bool {
        UserDefaults(suiteName: appGroup)?.object(forKey: nativeSurfacesEnabledKey) as? Bool ?? true
    }
}
