import ActivityKit
import AppIntents
import Foundation
import WidgetKit

/// The app, widget extension, and Live Activity all mutate this single app-group
/// record. Keeping the intents in the app target is what lets Lock Screen controls
/// update the active Live Activity without opening Fasti.
@available(iOS 17.0, *)
enum FastiPomodoroIntentStore {
    private static let appGroup = "group.com.getfasti.app"
    private static let snapshotKey = "fasti.widgetSnapshot.v1"
    private static let pendingActionsKey = "fasti.widget.pendingFocusActions.v1"
    private static let legacyPendingKey = "fasti.widget.pendingFocusAt"

    static func start() {
        mutate(action: "startFocus") { focus, now in
            let duration = max(1, duration(for: "work", focus: focus))
            focus["status"] = "running"
            focus["phase"] = "work"
            focus["durationMs"] = duration
            focus["remainingMs"] = duration
            focus["endAt"] = now + duration
            focus["completedWorkCycles"] = 0
        }
    }

    static func toggle() {
        mutate(action: "toggleFocusPause") { focus, now in
            let status = string(focus["status"], fallback: "idle")
            let endAt = number(focus["endAt"])
            let fallback = number(focus["durationMs"], fallback: 1_500_000)
            let remaining = status == "running" && endAt > now
                ? endAt - now
                : max(0, number(focus["remainingMs"], fallback: fallback))
            guard remaining > 0 else { return }
            if status == "running" {
                focus["status"] = "paused"
                focus["durationMs"] = remaining
                focus["remainingMs"] = remaining
                focus.removeValue(forKey: "endAt")
            } else if status == "paused" {
                focus["status"] = "running"
                focus["durationMs"] = remaining
                focus["remainingMs"] = remaining
                focus["endAt"] = now + remaining
            }
        }
    }

    static func skip() {
        mutate(action: "skipFocus") { focus, now in
            let status = string(focus["status"], fallback: "idle")
            let phase = string(focus["phase"], fallback: "work")
            let completed = max(0, int(focus["completedWorkCycles"], fallback: 0))
            let cycleLimit = max(1, int(focus["cyclesBeforeLongBreak"], fallback: 4))
            let nextPhase: String
            if status == "idle" {
                nextPhase = "work"
            } else if phase == "work" {
                nextPhase = completed > 0 && completed % cycleLimit == 0 ? "longBreak" : "shortBreak"
            } else {
                nextPhase = "work"
            }
            let duration = duration(for: nextPhase, focus: focus)
            focus["status"] = "running"
            focus["phase"] = nextPhase
            focus["completedWorkCycles"] = completed
            focus["durationMs"] = duration
            focus["remainingMs"] = duration
            focus["endAt"] = now + duration
        }
    }

    static func reset() {
        mutate(action: "resetFocus") { focus, _ in
            let duration = duration(for: "work", focus: focus)
            focus["status"] = "idle"
            focus["phase"] = "work"
            focus["completedWorkCycles"] = 0
            focus["durationMs"] = duration
            focus["remainingMs"] = duration
            focus.removeValue(forKey: "endAt")
        }
    }

    /// Handles the URL routes used by the visible widget and Lock Screen
    /// controls. Keeping this beside the App Intents gives both paths the same
    /// mutation semantics and leaves the web view to reconcile afterwards.
    @discardableResult
    static func apply(_ action: String) -> Bool {
        switch action {
        case "start":
            start()
        case "toggle":
            toggle()
        case "skip":
            skip()
        case "reset":
            reset()
        default:
            return false
        }
        return true
    }

    private static func mutate(action: String, update: (inout [String: Any], Double) -> Void) {
        guard let defaults = UserDefaults(suiteName: appGroup) else { return }
        NSLog("Fasti Pomodoro native action: %@", action)
        let now = Date().timeIntervalSince1970 * 1_000
        var root = rootSnapshot(defaults) ?? [:]
        var focus = root["focus"] as? [String: Any] ?? [:]
        update(&focus, now)
        focus["updatedAt"] = now
        root["focus"] = focus
        if let data = try? JSONSerialization.data(withJSONObject: root),
           let json = String(data: data, encoding: .utf8) {
            defaults.set(json, forKey: snapshotKey)
        }
        // Update the widget-facing snapshot before doing any reconciliation.
        // This keeps every control responsive even when the app or Live
        // Activity takes longer to receive the same action.
        defaults.synchronize()
        WidgetCenter.shared.reloadTimelines(ofKind: "FastiFocus")

        queue(action: action, at: now, defaults: defaults)
        defaults.synchronize()
    }

    private static func rootSnapshot(_ defaults: UserDefaults) -> [String: Any]? {
        guard let value = defaults.string(forKey: snapshotKey),
              let data = value.data(using: .utf8) else { return nil }
        return try? JSONSerialization.jsonObject(with: data) as? [String: Any]
    }

    private static func queue(action: String, at timestamp: Double, defaults: UserDefaults) {
        var actions: [[String: Any]] = []
        if let raw = defaults.string(forKey: pendingActionsKey),
           let data = raw.data(using: .utf8),
           let decoded = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] {
            actions = decoded
        }
        let legacy = defaults.double(forKey: legacyPendingKey)
        if legacy > 0 { actions.append(["type": "startFocus", "at": legacy]) }
        actions.append(["type": action, "at": timestamp])
        actions = Array(actions.suffix(20))
        if let data = try? JSONSerialization.data(withJSONObject: actions),
           let value = String(data: data, encoding: .utf8) {
            defaults.set(value, forKey: pendingActionsKey)
        }
        defaults.removeObject(forKey: legacyPendingKey)
    }

    private static func duration(for phase: String, focus: [String: Any]) -> Double {
        let seconds: Double
        switch phase {
        case "shortBreak": seconds = number(focus["shortBreakSeconds"], fallback: number(focus["shortBreakMinutes"], fallback: 5) * 60)
        case "longBreak": seconds = number(focus["longBreakSeconds"], fallback: number(focus["longBreakMinutes"], fallback: 15) * 60)
        default: seconds = number(focus["workSeconds"], fallback: number(focus["workMinutes"], fallback: 25) * 60)
        }
        return max(1, seconds) * 1_000
    }

    private static func number(_ value: Any?, fallback: Double = 0) -> Double {
        if let number = value as? NSNumber { return number.doubleValue }
        if let value = value as? String, let number = Double(value) { return number }
        return fallback
    }

    private static func int(_ value: Any?, fallback: Int) -> Int { Int(number(value, fallback: Double(fallback))) }
    private static func string(_ value: Any?, fallback: String) -> String { (value as? String) ?? fallback }
}

@available(iOS 17.0, *)
struct StartFocusIntent: LiveActivityIntent {
    static var title: LocalizedStringResource = "Start Pomodoro"
    static var openAppWhenRun = false
    func perform() async throws -> some IntentResult {
        FastiPomodoroIntentStore.start()
        await FastiPomodoroLiveActivityManager.syncStoredNow()
        return .result()
    }
}

@available(iOS 17.0, *)
struct ToggleFocusIntent: LiveActivityIntent {
    static var title: LocalizedStringResource = "Pause or resume Pomodoro"
    static var openAppWhenRun = false
    func perform() async throws -> some IntentResult {
        FastiPomodoroIntentStore.toggle()
        await FastiPomodoroLiveActivityManager.syncStoredNow()
        return .result()
    }
}

@available(iOS 17.0, *)
struct SkipFocusIntent: LiveActivityIntent {
    static var title: LocalizedStringResource = "Skip Pomodoro phase"
    static var openAppWhenRun = false
    func perform() async throws -> some IntentResult {
        FastiPomodoroIntentStore.skip()
        await FastiPomodoroLiveActivityManager.syncStoredNow()
        return .result()
    }
}

@available(iOS 17.0, *)
struct ResetFocusIntent: LiveActivityIntent {
    static var title: LocalizedStringResource = "Reset Pomodoro"
    static var openAppWhenRun = false
    func perform() async throws -> some IntentResult {
        FastiPomodoroIntentStore.reset()
        // The widget is already authoritative and has been reloaded above. End
        // the Live Activity in the background so its dismissal cannot hold up
        // the visible Reset response.
        FastiPomodoroLiveActivityManager.syncStored()
        return .result()
    }
}

@available(iOS 17.0, *)
struct NextEventIntent: LiveActivityIntent {
    static var title: LocalizedStringResource = "Show next event"
    static var openAppWhenRun = false

    func perform() async throws -> some IntentResult {
        await FastiEventLiveActivityManager.shiftNow(1)
        return .result()
    }
}

@available(iOS 17.0, *)
struct PreviousEventIntent: LiveActivityIntent {
    static var title: LocalizedStringResource = "Show previous event"
    static var openAppWhenRun = false

    func perform() async throws -> some IntentResult {
        await FastiEventLiveActivityManager.shiftNow(-1)
        return .result()
    }
}

@available(iOS 17.0, *)
struct NextUpNextWidgetIntent: AppIntent {
    static var title: LocalizedStringResource = "Show next event"
    static var openAppWhenRun = false

    func perform() async throws -> some IntentResult {
        FastiUpNextSelection.advance(1)
        return .result()
    }
}

@available(iOS 17.0, *)
struct PreviousUpNextWidgetIntent: AppIntent {
    static var title: LocalizedStringResource = "Show previous event"
    static var openAppWhenRun = false

    func perform() async throws -> some IntentResult {
        FastiUpNextSelection.advance(-1)
        return .result()
    }
}
