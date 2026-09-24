import Foundation
import Capacitor
import WidgetKit
import FirebaseMessaging
import UIKit

enum FastiWidgetStore {
    static let appGroup = "group.com.getfasti.app"
    static let snapshotKey = "fasti.widgetSnapshot.v1"
    static let nativeSurfacesEnabledKey = "fasti.nativeSurfacesEnabled.v1"
    static let pendingFocusKey = "fasti.widget.pendingFocusAt"
    static let pendingFocusActionsKey = "fasti.widget.pendingFocusActions.v1"

    static var defaults: UserDefaults? {
        UserDefaults(suiteName: appGroup)
    }

    static var nativeSurfacesEnabled: Bool {
        defaults?.object(forKey: nativeSurfacesEnabledKey) as? Bool ?? true
    }

    static func saveSnapshot(_ json: String) {
        defaults?.set(json, forKey: snapshotKey)
    }

    /// Widget and Live Activity controls may change focus while the web view is
    /// suspended. Never let a delayed JS export erase that newer native state.
    static func mergePreservingNewerFocus(_ incoming: String) -> String {
        guard let incomingData = incoming.data(using: .utf8),
              var incomingRoot = (try? JSONSerialization.jsonObject(with: incomingData)) as? [String: Any],
              let stored = defaults?.string(forKey: snapshotKey),
              let storedData = stored.data(using: .utf8),
              let storedRoot = (try? JSONSerialization.jsonObject(with: storedData)) as? [String: Any],
              let storedFocus = storedRoot["focus"] as? [String: Any] else {
            return incoming
        }
        let incomingFocus = incomingRoot["focus"] as? [String: Any]
        // A widget or Lock Screen button can start a session just before a
        // suspended web view exports its old idle state. The native action queue
        // is the tie-breaker for that short hand-off window, even if clocks make
        // the two snapshots appear to have the same revision.
        let nativeActionAwaitingImport = isActiveFocus(storedFocus)
            && !isActiveFocus(incomingFocus)
            && hasPendingActions()
        guard nativeActionAwaitingImport || focusUpdatedAt(storedFocus) > focusUpdatedAt(incomingFocus) else {
            return incoming
        }
        incomingRoot["focus"] = storedFocus
        guard let mergedData = try? JSONSerialization.data(withJSONObject: incomingRoot),
              let merged = String(data: mergedData, encoding: .utf8) else {
            return incoming
        }
        return merged
    }

    private static func focusUpdatedAt(_ focus: [String: Any]?) -> Double {
        guard let focus else { return 0 }
        if let value = focus["updatedAt"] as? NSNumber { return value.doubleValue }
        if let value = focus["updatedAt"] as? String, let parsed = Double(value) { return parsed }
        return 0
    }

    private static func isActiveFocus(_ focus: [String: Any]?) -> Bool {
        let status = focus?["status"] as? String ?? "idle"
        return status == "running" || status == "paused"
    }

    private static func hasPendingActions() -> Bool {
        guard let defaults else { return false }
        if defaults.double(forKey: pendingFocusKey) > 0 { return true }
        return !decodeActions(defaults.string(forKey: pendingFocusActionsKey)).isEmpty
    }

    static func queueFocus(at timestamp: Double = Date().timeIntervalSince1970 * 1_000) {
        queueAction(type: "startFocus", at: timestamp)
    }

    static func queueAction(type: String, at timestamp: Double = Date().timeIntervalSince1970 * 1_000) {
        guard let defaults else { return }
        var actions = decodeActions(defaults.string(forKey: pendingFocusActionsKey))
        let legacyTimestamp = defaults.double(forKey: pendingFocusKey)
        if legacyTimestamp > 0 {
            actions.append(["type": "startFocus", "at": legacyTimestamp])
        }
        actions.append(["type": type, "at": timestamp])
        actions = Array(actions.suffix(20))
        if let data = try? JSONSerialization.data(withJSONObject: actions),
           let json = String(data: data, encoding: .utf8) {
            defaults.set(json, forKey: pendingFocusActionsKey)
        }
        defaults.removeObject(forKey: pendingFocusKey)
    }

    static func takePendingActions() -> [[String: Any]] {
        guard let defaults else { return [] }
        var actions = decodeActions(defaults.string(forKey: pendingFocusActionsKey))
        defaults.removeObject(forKey: pendingFocusActionsKey)

        let legacyTimestamp = defaults.double(forKey: pendingFocusKey)
        if legacyTimestamp > 0 {
            actions.append(["type": "startFocus", "at": legacyTimestamp])
            defaults.removeObject(forKey: pendingFocusKey)
        }
        return actions.sorted {
            (($0["at"] as? NSNumber)?.doubleValue ?? 0) < (($1["at"] as? NSNumber)?.doubleValue ?? 0)
        }
    }

    private static func decodeActions(_ json: String?) -> [[String: Any]] {
        guard let json,
              let data = json.data(using: .utf8),
              let actions = (try? JSONSerialization.jsonObject(with: data)) as? [[String: Any]] else {
            return []
        }
        return actions
    }
}

@objc(WidgetBridgePlugin)
class WidgetBridgePlugin: CAPPlugin, CAPBridgedPlugin {
    let identifier = "WidgetBridgePlugin"
    let jsName = "WidgetBridge"
    let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "setSnapshot", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "reload", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setLockScreenWidgetsEnabled", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getPendingActions", returnType: CAPPluginReturnPromise),
    ]

    @objc func setSnapshot(_ call: CAPPluginCall) {
        guard let json = call.getString("json") else {
            call.reject("Missing widget snapshot")
            return
        }
        let merged = FastiWidgetStore.mergePreservingNewerFocus(json)
        FastiWidgetStore.saveSnapshot(merged)
        WidgetCenter.shared.reloadAllTimelines()
        // Do not resolve while ActivityKit work is merely queued. The caller can
        // immediately background the app after starting Pomodoro, so the system
        // timer has to be created or updated before this bridge call completes.
        if #available(iOS 16.1, *) {
            Task {
                await MainActor.run {
                    // ActivityKit updates have no alert/sound/badge and must not
                    // depend on whether chat notification alerts are enabled.
                    UIApplication.shared.registerForRemoteNotifications()
                    FastiEventLiveActivityManager.beginRemoteWork = {
                        var identifier: UIBackgroundTaskIdentifier = .invalid
                        let finish = {
                            if identifier != .invalid {
                                UIApplication.shared.endBackgroundTask(identifier)
                                identifier = .invalid
                            }
                        }
                        identifier = UIApplication.shared.beginBackgroundTask(withName: "Register event boundaries", expirationHandler: finish)
                        return finish
                    }
                }
                if let url = call.getString("eventUpdateURL"),
                   let headers = call.getObject("eventUpdateHeaders") as? [String: String] {
                    // Credentials stay in memory, never in the widget snapshot.
                    await FastiEventLiveActivityManager.configureRemote(url: url, headers: headers, token: Messaging.messaging().fcmToken, owner: call.getString("eventUpdateOwner") ?? "")
                    Messaging.messaging().token { token, _ in
                        Task { @MainActor in
                            await FastiEventLiveActivityManager.updateRemoteToken(token, for: headers)
                        }
                    }
                } else {
                    await FastiEventLiveActivityManager.clearRemoteConfiguration()
                }
                let liveActivityActive = await FastiPomodoroLiveActivityManager.syncStoredNow()
                let eventLiveActivityActive = await FastiEventLiveActivityManager.syncStoredNow()
                call.resolve(["liveActivityActive": liveActivityActive, "eventLiveActivityActive": eventLiveActivityActive])
            }
        } else {
            call.resolve()
        }
    }

    @objc func reload(_ call: CAPPluginCall) {
        WidgetCenter.shared.reloadAllTimelines()
        if #available(iOS 16.1, *) {
            Task {
                await FastiPomodoroLiveActivityManager.syncStoredNow()
                await FastiEventLiveActivityManager.syncStoredNow()
                call.resolve()
            }
        } else {
            call.resolve()
        }
    }

    @objc func setLockScreenWidgetsEnabled(_ call: CAPPluginCall) {
        let enabled = call.getBool("enabled") ?? true
        FastiWidgetStore.defaults?.set(enabled, forKey: FastiWidgetStore.nativeSurfacesEnabledKey)
        FastiWidgetStore.defaults?.synchronize()
        WidgetCenter.shared.reloadAllTimelines()
        if #available(iOS 16.1, *) {
            Task {
                if enabled {
                    await FastiPomodoroLiveActivityManager.syncStoredNow()
                    await FastiEventLiveActivityManager.syncStoredNow()
                } else {
                    await FastiPomodoroLiveActivityManager.stopAll()
                    await FastiEventLiveActivityManager.stopAll()
                }
                call.resolve()
            }
        } else {
            call.resolve()
        }
    }

    @objc func getPendingActions(_ call: CAPPluginCall) {
        call.resolve(["actions": FastiWidgetStore.takePendingActions()])
    }
}
