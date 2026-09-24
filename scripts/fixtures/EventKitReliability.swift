import UIKit
import EventKit

// Test-only native endpoint. Its sandbox is a NEW disposable simulator, never a
// physical device. The Node integration runner exchanges synthetic JSON files.
@main
class ReliabilityApp: UIResponder, UIApplicationDelegate {
    var window: UIWindow?
    let store = EKEventStore()
    var timer: Timer?
    var calendar: EKCalendar?
    var colorCalendars: [String: EKCalendar] = [:]
    let directory = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]

    func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        window = UIWindow(frame: UIScreen.main.bounds)
        let controller = UIViewController()
        controller.view.backgroundColor = .systemBackground
        window?.rootViewController = controller
        window?.makeKeyAndVisible()
        timer = Timer.scheduledTimer(withTimeInterval: 0.04, repeats: true) { [weak self] _ in self?.poll() }
        return true
    }

    func poll() {
        let requestURL = directory.appendingPathComponent("request.json")
        guard let data = try? Data(contentsOf: requestURL),
              let request = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let sequence = request["sequence"] as? Int else { return }
        try? FileManager.default.removeItem(at: requestURL)
        var response: [String: Any] = ["sequence": sequence]
        do { response["result"] = try execute(request) }
        catch { response["error"] = String(describing: error) }
        if let encoded = try? JSONSerialization.data(withJSONObject: response, options: [.sortedKeys]) {
            try? encoded.write(to: directory.appendingPathComponent("response.json"), options: .atomic)
        }
    }

    func execute(_ request: [String: Any]) throws -> Any {
        let action = request["action"] as? String ?? ""
        if action == "init" {
            guard EKEventStore.authorizationStatus(for: .event) == .fullAccess else {
                throw NSError(domain: "Reliability", code: 1, userInfo: [NSLocalizedDescriptionKey: "Test simulator lacks full calendar permission"])
            }
            let value = EKCalendar(for: .event, eventStore: store)
            value.title = "Fasti disposable reliability test"
            value.source = store.sources.first(where: { $0.sourceType == .local }) ?? store.defaultCalendarForNewEvents?.source
            guard value.source != nil else { throw NSError(domain: "ReliabilityNoLocalSource", code: 2) }
            try store.saveCalendar(value, commit: true)
            calendar = value
            return ["calendarId": value.calendarIdentifier, "timeZone": TimeZone.current.identifier]
        }
        guard let calendar = calendar else { throw NSError(domain: "ReliabilityNotInitialized", code: 3) }
        if action == "list" {
            let from = Date(timeIntervalSince1970: (request["fromMs"] as! Double) / 1000)
            let to = Date(timeIntervalSince1970: (request["toMs"] as! Double) / 1000)
            return store.events(matching: store.predicateForEvents(withStart: from, end: to, calendars: [calendar] + Array(colorCalendars.values))).map { event -> [String: Any] in
                var result: [String: Any] = ["nativeId": event.eventIdentifier!, "title": event.title ?? "", "startMs": event.startDate.timeIntervalSince1970 * 1000,
                    "endMs": event.endDate.timeIntervalSince1970 * 1000, "allDay": event.isAllDay]
                // Match the production plugin: EventKit nil metadata serializes
                // as absent; empty values may be normalized to nil by EventKit.
                if let location = event.location { result["location"] = location }
                if let notes = event.notes { result["notes"] = notes }
                if let modified = event.lastModifiedDate { result["modifiedAt"] = modified.timeIntervalSince1970 * 1000 }
                return result
            }
        }
        let input = request["input"] as? [String: Any] ?? [:]
        let event: EKEvent
        if action == "create" {
            event = EKEvent(eventStore: store)
            // Match production plugin ordering: create sets all-day BEFORE dates;
            // setting it afterward asks EventKit to normalize an existing range.
            event.isAllDay = input["allDay"] as? Bool ?? false
            event.calendar = calendar
        } else {
            let owned = Set(([calendar] + Array(colorCalendars.values)).map { $0.calendarIdentifier })
            guard let id = request["id"] as? String, let existing = store.event(withIdentifier: id), owned.contains(existing.calendar.calendarIdentifier) else {
                throw NSError(domain: "ReliabilityUnknownTestEvent", code: 4)
            }
            event = existing
        }
        if action == "delete" {
            try store.remove(event, span: .thisEvent, commit: true)
            return true
        }
        // Production iOS represents event colors with separate calendars. Moving
        // between them can change native identity, so exercise that EventKit path.
        if let color = input["color"] as? String {
            if colorCalendars[color] == nil {
                let target = EKCalendar(for: .event, eventStore: store)
                target.title = "Fasti disposable color \(color)"
                target.source = calendar.source
                try store.saveCalendar(target, commit: true)
                colorCalendars[color] = target
            }
            event.calendar = colorCalendars[color]!
        }
        // As in the plugin, choose the destination calendar before setting dates.
        if let title = input["title"] as? String { event.title = title }
        if let location = input["location"] as? String { event.location = location }
        if let start = input["startMs"] as? Double { event.startDate = Date(timeIntervalSince1970: start / 1000) }
        if let end = input["endMs"] as? Double { event.endDate = Date(timeIntervalSince1970: end / 1000) }
        if action != "create", let allDay = input["allDay"] as? Bool { event.isAllDay = allDay }
        if let notes = input["notes"] as? String { event.notes = notes }
        try store.save(event, span: .thisEvent, commit: true)
        return action == "create" ? event.eventIdentifier! : true
    }
}
