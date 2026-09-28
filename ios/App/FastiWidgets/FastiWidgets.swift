import SwiftUI
import WidgetKit
import AppIntents
import ActivityKit

private let appGroup = "group.com.getfasti.app"
private let snapshotKey = "fasti.widgetSnapshot.v1"
private let nativeSurfacesEnabledKey = "fasti.nativeSurfacesEnabled.v1"
private let selectedUpNextIDKey = "fasti.widget.upNextSelectedId"
private let pendingFocusKey = "fasti.widget.pendingFocusAt"
private let pendingFocusActionsKey = "fasti.widget.pendingFocusActions.v1"

private struct Appearance: Codable {
    var mode: String?
    var accentStart: String?
    var accentEnd: String?
    var lightBackground: String?
    var lightSurface: String?
    var lightText: String?
    var lightMuted: String?
    var darkBackground: String?
    var darkSurface: String?
    var darkText: String?
    var darkMuted: String?
}

private struct EventSummary: Codable, Identifiable {
    var id: String
    var title: String
    var date: String
    var start: String
    var category: String
    var location: String?
    var room: String?
    var end: String?
    var allDay: Bool?
    var reminder: Bool?
    var done: Bool?
    var taskProgress: Int?
    var startAt: Double?
    var endAt: Double?

    var selectionKey: String { "\(id)|\(date)|\(start)" }

    var timeLabel: String {
        if allDay == true { return "All day" }
        guard let end, !end.isEmpty else { return start }
        return "\(start)-\(end)"
    }
}

/// Native widgets must be able to decide whether an event is currently in
/// progress without waiting for JavaScript to wake up. The shared snapshot
/// already contains the filtered Up Next queue, so this keeps the selection
/// rule identical while allowing the system timer to continue in the
/// background.
private enum WidgetEventTiming {
    static func bounds(for event: EventSummary) -> (start: Date, end: Date)? {
        if let start = event.startAt, let end = event.endAt, end > start {
            return (Date(timeIntervalSince1970: start / 1_000), Date(timeIntervalSince1970: end / 1_000))
        }
        guard event.allDay != true,
              let end = event.end,
              !event.date.isEmpty,
              !event.start.isEmpty,
              !end.isEmpty else { return nil }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = .current
        formatter.dateFormat = "yyyy-MM-dd HH:mm"
        guard let start = formatter.date(from: "\(event.date) \(event.start)"),
              let finish = formatter.date(from: "\(event.date) \(end)"),
              finish > start else { return nil }
        return (start, finish)
    }

    static func isCurrent(_ event: EventSummary, at now: Date = Date()) -> Bool {
        guard let range = bounds(for: event) else { return false }
        return range.start <= now && range.end > now
    }

    static func currentEnd(_ event: EventSummary, at now: Date = Date()) -> Date? {
        guard isCurrent(event, at: now) else { return nil }
        return bounds(for: event)?.end
    }

    static func activeEvent(in snapshot: WidgetSnapshot, at now: Date = Date()) -> EventSummary? {
        let queue = snapshot.upNextQueue ?? (snapshot.upNext.map { [$0] } ?? [])
        if let selectedID = WidgetSnapshotStore.selectedUpNextID(),
           let selected = queue.first(where: { $0.selectionKey == selectedID || $0.id == selectedID }) {
            if let range = bounds(for: selected), range.end > now { return selected }
            if selected.allDay == true { return selected }
        }
        if let current = queue.first(where: { isCurrent($0, at: now) }) { return current }
        if let upcoming = queue.first(where: {
            guard let range = bounds(for: $0) else { return false }
            return range.start > now
        }) { return upcoming }
        return nil
    }

    static func hasNext(in snapshot: WidgetSnapshot, at now: Date = Date()) -> Bool {
        let queue = (snapshot.upNextQueue ?? (snapshot.upNext.map { [$0] } ?? [])).filter { (bounds(for: $0)?.end ?? .distantPast) > now }
        guard let active = activeEvent(in: snapshot, at: now),
              let selectedIndex = queue.firstIndex(where: { $0.id == active.id && $0.date == active.date && $0.start == active.start }) else { return false }
        return selectedIndex + 1 < queue.count
    }

    static func hasPrevious(in snapshot: WidgetSnapshot, at now: Date = Date()) -> Bool {
        let queue = (snapshot.upNextQueue ?? (snapshot.upNext.map { [$0] } ?? [])).filter { (bounds(for: $0)?.end ?? .distantPast) > now }
        guard let active = activeEvent(in: snapshot, at: now),
              let selectedIndex = queue.firstIndex(where: { $0.id == active.id && $0.date == active.date && $0.start == active.start }) else { return false }
        return selectedIndex > 0
    }

    static func nextBoundary(in snapshot: WidgetSnapshot, at now: Date = Date()) -> Date? {
        guard let event = activeEvent(in: snapshot, at: now),
              let range = bounds(for: event) else { return nil }
        return isCurrent(event, at: now) ? range.end : range.start
    }
}

private struct FocusState: Codable {
    var status: String
    var phase: String
    var durationMs: Double
    var remainingMs: Double
    var endAt: Double?
    var workMinutes: Int
    var shortBreakMinutes: Int?
    var longBreakMinutes: Int?
    var workSeconds: Double?
    var shortBreakSeconds: Double?
    var longBreakSeconds: Double?
    var cyclesBeforeLongBreak: Int?
    var completedWorkCycles: Int?
    var updatedAt: Double?
}

private struct ProgressState: Codable {
    var completedTasks: Int
    var totalTasks: Int
    var percent: Int
    var focusMinutes: Int
}

private struct StreakState: Codable {
    var count: Int
    var alive: Bool
    var includesToday: Bool
}

private struct LeaveBy: Codable {
    var id: String
    var title: String
    var date: String
    var start: String
    var category: String
    var location: String?
    var end: String?
    var time: String
    var distanceKm: Double
    var travelMinutes: Int
    var method: String
    var fastestMethod: String
}

private struct EasyToMiss: Codable {
    var id: String
    var title: String
    var date: String
    var start: String
    var category: String
    var location: String?
    var end: String?
    var score: Double
}

private struct WidgetSnapshot: Codable {
    var appearance: Appearance
    var streak: StreakState
    var upNext: EventSummary?
    var upNextQueue: [EventSummary]?
    var today: [EventSummary]
    var focus: FocusState
    var progress: ProgressState
    var easyToMiss: EasyToMiss?
    var leaveBy: LeaveBy?
    var generatedAt: String

    static let empty = WidgetSnapshot(
        appearance: Appearance(),
        streak: StreakState(count: 0, alive: false, includesToday: false),
        upNext: nil,
        upNextQueue: nil,
        today: [],
        focus: FocusState(
            status: "idle",
            phase: "work",
            durationMs: 1_500_000,
            remainingMs: 1_500_000,
            endAt: nil,
            workMinutes: 25,
            shortBreakMinutes: 5,
            longBreakMinutes: 15,
            workSeconds: 1_500,
            shortBreakSeconds: 300,
            longBreakSeconds: 900,
            cyclesBeforeLongBreak: 4,
            completedWorkCycles: 0,
            updatedAt: nil
        ),
        progress: ProgressState(completedTasks: 0, totalTasks: 0, percent: 0, focusMinutes: 0),
        easyToMiss: nil,
        leaveBy: nil,
        generatedAt: ""
    )
}

private enum WidgetSnapshotStore {
    static var defaults: UserDefaults? { UserDefaults(suiteName: appGroup) }

    static var nativeSurfacesEnabled: Bool {
        defaults?.object(forKey: nativeSurfacesEnabledKey) as? Bool ?? true
    }

    static func load() -> WidgetSnapshot {
        guard nativeSurfacesEnabled else { return .empty }
        guard let json = defaults?.string(forKey: snapshotKey),
              let data = json.data(using: .utf8),
              let snapshot = try? JSONDecoder().decode(WidgetSnapshot.self, from: data) else {
            return .empty
        }
        return snapshot
    }

    static func selectedUpNextID() -> String? {
        defaults?.string(forKey: selectedUpNextIDKey)
    }

}

private struct FastiEntry: TimelineEntry {
    let date: Date
    let snapshot: WidgetSnapshot
}

private struct FastiProvider: TimelineProvider {
    func placeholder(in context: Context) -> FastiEntry {
        FastiEntry(date: Date(), snapshot: .empty)
    }

    func getSnapshot(in context: Context, completion: @escaping (FastiEntry) -> Void) {
        completion(FastiEntry(date: Date(), snapshot: WidgetSnapshotStore.load()))
    }

    func getTimeline(in context: Context, completion: @escaping (Timeline<FastiEntry>) -> Void) {
        let snapshot = WidgetSnapshotStore.load()
        let now = Date()
        let regularRefresh = now.addingTimeInterval(15 * 60)
        var boundaries: [Date] = []
        if snapshot.focus.status == "running", let endAt = snapshot.focus.endAt {
            boundaries.append(Date(timeIntervalSince1970: endAt / 1_000))
        }
        let queue = snapshot.upNextQueue ?? (snapshot.upNext.map { [$0] } ?? [])
        // Give WidgetKit explicit entries at the current event's end and the next
        // event's start. The view also resolves the queue from the current clock,
        // so a suspended app can promote the next event without JavaScript waking.
        for event in queue {
            if let range = WidgetEventTiming.bounds(for: event) {
                boundaries.append(range.start)
                boundaries.append(range.end)
            }
        }
        let futureBoundaries = boundaries
            .filter { $0 > now }
            .sorted()
        let entryDates = Array(Set(futureBoundaries)).sorted()
        let entries = [FastiEntry(date: now, snapshot: snapshot)] + entryDates.map { FastiEntry(date: $0, snapshot: snapshot) }
        // Keep the full fallback timeline even if iOS delays the refresh. Other
        // widget families share this provider and still need their normal refresh.
        completion(Timeline(entries: entries, policy: .after(regularRefresh)))
    }
}

private struct Palette {
    let background: Color
    let surface: Color
    let text: Color
    let muted: Color
    let start: Color
    let end: Color

    init(_ appearance: Appearance, systemScheme: ColorScheme) {
        let explicitDark = appearance.mode == "dark"
        let explicitLight = appearance.mode == "light"
        let dark = explicitDark || (!explicitLight && systemScheme == .dark)
        background = Color(hex: dark ? appearance.darkBackground : appearance.lightBackground, fallback: dark ? 0x0B0B12 : 0xF7F7FC)
        surface = Color(hex: dark ? appearance.darkSurface : appearance.lightSurface, fallback: dark ? 0x171720 : 0xFFFFFF)
        text = Color(hex: dark ? appearance.darkText : appearance.lightText, fallback: dark ? 0xF7F7FC : 0x171720)
        muted = Color(hex: dark ? appearance.darkMuted : appearance.lightMuted, fallback: dark ? 0xA7A7B5 : 0x696978)
        start = Color(hex: appearance.accentStart, fallback: 0x7761FF)
        end = Color(hex: appearance.accentEnd, fallback: 0x22D4CB)
    }
}

private extension Color {
    init(hex: String?, fallback: UInt64) {
        let cleaned = (hex ?? "").trimmingCharacters(in: CharacterSet.alphanumerics.inverted)
        let value = UInt64(cleaned, radix: 16) ?? fallback
        self.init(
            .sRGB,
            red: Double((value >> 16) & 0xff) / 255,
            green: Double((value >> 8) & 0xff) / 255,
            blue: Double(value & 0xff) / 255,
            opacity: 1
        )
    }
}

private extension View {
    @ViewBuilder
    func fastiWidgetBackground(_ color: Color) -> some View {
        if #available(iOSApplicationExtension 17.0, *) {
            containerBackground(for: .widget) { color }
        } else {
            background(color)
        }
    }
}

private struct WidgetShell<Content: View>: View {
    let label: String
    let icon: String
    let palette: Palette
    let destination: URL?
    @ViewBuilder let content: Content

    init(label: String, icon: String, palette: Palette, destination: URL? = URL(string: "fasti://widget")!, @ViewBuilder content: () -> Content) {
        self.label = label
        self.icon = icon
        self.palette = palette
        self.destination = destination
        self.content = content()
    }

    @ViewBuilder
    var body: some View {
        if let destination {
            shell.widgetURL(destination)
        } else {
            shell
        }
    }

    private var shell: some View {
        VStack(alignment: .leading, spacing: 9) {
            HStack(spacing: 6) {
                Image(systemName: icon)
                Text(label.uppercased())
                    .font(.caption2.weight(.bold))
                    .lineLimit(1)
            }
            .foregroundStyle(palette.start)
            content
            Spacer(minLength: 0)
        }
        .padding()
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .fastiWidgetBackground(palette.background)
    }
}

private struct UpNextView: View {
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.widgetFamily) private var family
    let entry: FastiEntry

    var body: some View {
        let palette = Palette(entry.snapshot.appearance, systemScheme: colorScheme)
        // WidgetKit renders future entries ahead of time. Date() here would
        // bake the current event into every future entry, including its end.
        let event = WidgetEventTiming.activeEvent(in: entry.snapshot, at: entry.date)
        let currentEnd = event.flatMap { WidgetEventTiming.currentEnd($0, at: entry.date) }
        if #available(iOSApplicationExtension 16.0, *), family == .accessoryInline {
            if let event, let currentEnd {
                (Text("\(event.room.map { "\($0) · " } ?? "")\(event.title) · ") + Text(timerInterval: entry.date...currentEnd, countsDown: true))
                    .lineLimit(1)
                    .widgetLabel { Text("Up Next") }
            } else {
                Text(event.map { "\($0.timeLabel) · \($0.room.map { "\($0) · " } ?? "")\($0.title)" } ?? "No upcoming events")
                    .lineLimit(1)
                    .widgetLabel { Text("Up Next") }
            }
        } else if #available(iOSApplicationExtension 16.0, *), family == .accessoryCircular {
            ZStack {
                Circle().stroke(palette.start.opacity(0.8), lineWidth: 2)
                if let currentEnd {
                    Text(timerInterval: entry.date...currentEnd, countsDown: true)
                        .font(.caption2.monospacedDigit().weight(.bold))
                        .minimumScaleFactor(0.65)
                        .foregroundStyle(palette.start)
                } else {
                    Image(systemName: "calendar.badge.clock")
                        .font(.headline)
                        .foregroundStyle(palette.start)
                }
            }
            .widgetLabel { Text(event?.room ?? (currentEnd == nil ? (event?.timeLabel ?? "Up Next") : "Time left")) }
        } else if #available(iOSApplicationExtension 16.0, *), family == .accessoryRectangular {
            VStack(alignment: .leading, spacing: 2) {
                Text("UP NEXT")
                    .font(.caption2.weight(.bold))
                    .foregroundStyle(palette.start)
                Text(event?.title ?? "No upcoming events")
                    .font(.caption.weight(.bold))
                    .lineLimit(1)
                if let location = event?.location, !location.isEmpty {
                    Text(location).font(.caption2).lineLimit(1)
                }
                if let currentEnd {
                    Text(timerInterval: entry.date...currentEnd, countsDown: true)
                        .font(.caption2.monospacedDigit())
                        .foregroundStyle(palette.muted)
                } else if let event {
                    Text(event.timeLabel)
                        .font(.caption2.monospacedDigit())
                        .foregroundStyle(palette.muted)
                }
            }
            .widgetURL(URL(string: "fasti://widget")!)
        } else {
                WidgetShell(label: "Up next", icon: "calendar.badge.clock", palette: palette) {
                if let event {
                    HStack(alignment: .top, spacing: 8) {
                        Text(event.title.isEmpty ? "Event" : event.title)
                            .font(.title3.weight(.bold))
                            .foregroundStyle(palette.text)
                            .lineLimit(2)
                        Spacer(minLength: 0)
                        if WidgetEventTiming.hasPrevious(in: entry.snapshot, at: entry.date) || WidgetEventTiming.hasNext(in: entry.snapshot, at: entry.date) {
                            HStack(spacing: 4) {
                                if WidgetEventTiming.hasPrevious(in: entry.snapshot, at: entry.date) {
                                    previousEventButton(palette)
                                }
                                if WidgetEventTiming.hasNext(in: entry.snapshot, at: entry.date) {
                                    nextEventButton(palette)
                                }
                            }
                        }
                    }
                    if let currentEnd {
                        if #available(iOSApplicationExtension 16.0, *) {
                            HStack(spacing: 5) {
                                Text("TIME LEFT")
                                Text(timerInterval: entry.date...currentEnd, countsDown: true)
                                    .monospacedDigit()
                            }
                            .font(.caption.weight(.semibold))
                            .foregroundStyle(palette.start)
                        } else {
                            Text("\(event.date)  \(event.timeLabel)")
                                .font(.caption)
                                .foregroundStyle(palette.muted)
                                .lineLimit(1)
                        }
                    } else {
                        Text("\(event.date)  \(event.timeLabel)")
                            .font(.caption)
                            .foregroundStyle(palette.muted)
                            .lineLimit(1)
                    }
                    if let location = event.location, !location.isEmpty {
                        Label(location, systemImage: "location.fill")
                            .font(.caption2)
                            .foregroundStyle(palette.muted)
                            .lineLimit(1)
                    }
                } else {
                    Text("Time is yours")
                        .font(.title3.weight(.bold))
                        .foregroundStyle(palette.text)
                    Text("No upcoming events")
                        .font(.caption)
                        .foregroundStyle(palette.muted)
                }
            }
        }
    }

    @ViewBuilder
    private func nextEventButton(_ palette: Palette) -> some View {
        if #available(iOSApplicationExtension 17.0, *) {
            Button(intent: NextUpNextWidgetIntent()) {
                Image(systemName: "chevron.right")
                    .font(.caption.weight(.bold))
                    .foregroundStyle(palette.start)
                    .frame(width: 28, height: 28)
                    .background(palette.start.opacity(0.12), in: Circle())
                    .contentShape(Circle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Show next event")
        } else {
            Link(destination: URL(string: "fasti://widget/event/next")!) {
                Image(systemName: "chevron.right")
                    .font(.caption.weight(.bold))
                    .foregroundStyle(palette.start)
                    .frame(width: 28, height: 28)
                    .background(palette.start.opacity(0.12), in: Circle())
            }
            .accessibilityLabel("Show next event")
        }
    }

    @ViewBuilder
    private func previousEventButton(_ palette: Palette) -> some View {
        if #available(iOSApplicationExtension 17.0, *) {
            Button(intent: PreviousUpNextWidgetIntent()) {
                Image(systemName: "chevron.left")
                    .font(.caption.weight(.bold))
                    .foregroundStyle(palette.start)
                    .frame(width: 28, height: 28)
                    .background(palette.start.opacity(0.12), in: Circle())
                    .contentShape(Circle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Show previous event")
        } else {
            Link(destination: URL(string: "fasti://widget/event/previous")!) {
                Image(systemName: "chevron.left")
                    .font(.caption.weight(.bold))
                    .foregroundStyle(palette.start)
                    .frame(width: 28, height: 28)
                    .background(palette.start.opacity(0.12), in: Circle())
            }
            .accessibilityLabel("Show previous event")
        }
    }
}

private struct TodayView: View {
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.widgetFamily) private var family
    let entry: FastiEntry

    var body: some View {
        let palette = Palette(entry.snapshot.appearance, systemScheme: colorScheme)
        let maxRows = family == .systemLarge ? 7 : 3
        WidgetShell(label: "Today", icon: "sun.max.fill", palette: palette) {
            HStack(alignment: .firstTextBaseline) {
                Text(entry.snapshot.today.isEmpty ? "A clear day" : "\(entry.snapshot.today.count) events")
                    .font(.title3.weight(.bold))
                    .foregroundStyle(palette.text)
                Spacer()
                Text(Date.now, format: .dateTime.weekday(.abbreviated).day())
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(palette.muted)
            }
            VStack(spacing: 7) {
                ForEach(Array(entry.snapshot.today.prefix(maxRows))) { event in
                    HStack(spacing: 8) {
                        RoundedRectangle(cornerRadius: 2)
                            .fill(LinearGradient(colors: [palette.start, palette.end], startPoint: .top, endPoint: .bottom))
                            .frame(width: 4, height: 25)
                        Text(event.timeLabel)
                            .font(.caption2.monospacedDigit())
                            .foregroundStyle(palette.muted)
                            .frame(width: 66, alignment: .leading)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(event.title)
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(palette.text)
                                .lineLimit(1)
                            if let location = event.location, !location.isEmpty {
                                Text(location).font(.caption2).foregroundStyle(palette.muted).lineLimit(1)
                            }
                        }
                        Spacer(minLength: 0)
                    }
                }
            }
        }
    }
}

private struct FocusView: View {
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.widgetFamily) private var family
    let entry: FastiEntry

    var body: some View {
        let palette = Palette(entry.snapshot.appearance, systemScheme: colorScheme)
        if #available(iOSApplicationExtension 16.0, *), family == .accessoryInline {
            Text(accessoryInlineLabel())
                .lineLimit(1)
                .widgetLabel { Text("Pomodoro") }
        } else if #available(iOSApplicationExtension 16.0, *), family == .accessoryCircular {
            ZStack {
                Circle().stroke(palette.start.opacity(0.8), lineWidth: 2)
                Text(accessoryTimerLabel())
                    .font(.caption2.monospacedDigit().weight(.bold))
                    .foregroundStyle(palette.text)
                    .minimumScaleFactor(0.7)
            }
            .widgetURL(URL(string: "fasti://widget")!)
            .widgetLabel { Text(accessoryInlineLabel()) }
        } else if #available(iOSApplicationExtension 16.0, *), family == .accessoryRectangular {
            VStack(alignment: .leading, spacing: 2) {
                Text(entry.snapshot.focus.phase == "work" ? "FOCUS" : "BREAK")
                    .font(.caption2.weight(.bold))
                    .foregroundStyle(palette.start)
                Text(accessoryTimerLabel())
                    .font(.headline.monospacedDigit().weight(.bold))
                Text(entry.snapshot.focus.status == "paused" ? "Paused" : "Pomodoro")
                    .font(.caption2)
                    .foregroundStyle(palette.muted)
            }
            .widgetURL(URL(string: "fasti://widget")!)
        } else {
            standardView(palette: palette)
        }
    }

    @ViewBuilder
    private func standardView(palette: Palette) -> some View {
        // Do not put a widgetURL over this surface: each control owns its own
        // native route and updates the shared Pomodoro state before Fasti opens.
        WidgetShell(label: "Pomodoro", icon: "timer", palette: palette, destination: nil) {
            if entry.snapshot.focus.status == "running", let endAt = entry.snapshot.focus.endAt, endAt > Date().timeIntervalSince1970 * 1_000 {
                runningTimer(endAt: endAt, palette: palette)
                Text(entry.snapshot.focus.phase == "work" ? "Focus in progress" : "Break in progress")
                    .font(.caption)
                    .foregroundStyle(palette.muted)
                focusControls(status: "running", palette: palette)
            } else if entry.snapshot.focus.status == "running" {
                Text("0:00")
                    .font(.system(.title, design: .rounded).weight(.bold).monospacedDigit())
                    .foregroundStyle(palette.text)
                Text("Session complete · Open Pomodoro")
                    .font(.caption)
                    .foregroundStyle(palette.muted)
            } else if entry.snapshot.focus.status == "paused" {
                remainingTimer(palette: palette)
                Text(entry.snapshot.focus.phase == "work" ? "Focus paused" : "Break paused")
                    .font(.caption)
                    .foregroundStyle(palette.muted)
                focusControls(status: "paused", palette: palette)
            } else {
                Text(readyTimerLabel())
                    .font(.system(.title, design: .rounded).weight(.bold).monospacedDigit())
                    .foregroundStyle(palette.text)
                Text("Ready when you are")
                    .font(.caption)
                    .foregroundStyle(palette.muted)
                focusButton(palette)
            }
        }
    }

    private func accessoryTimerLabel() -> String {
        let totalSeconds: Int
        if entry.snapshot.focus.status == "paused" {
            totalSeconds = max(0, Int(entry.snapshot.focus.remainingMs / 1_000))
        } else if entry.snapshot.focus.status == "running", let endAt = entry.snapshot.focus.endAt {
            totalSeconds = max(0, Int(endAt - Date().timeIntervalSince1970 * 1_000) / 1_000)
        } else {
            totalSeconds = max(0, Int(entry.snapshot.focus.workSeconds ?? Double(entry.snapshot.focus.workMinutes * 60)))
        }
        return String(format: "%d:%02d", totalSeconds / 60, totalSeconds % 60)
    }

    private func accessoryInlineLabel() -> String {
        let phase = entry.snapshot.focus.phase == "work" ? "Focus" : "Break"
        return "Pomodoro · \(phase) \(accessoryTimerLabel())"
    }

    private func readyTimerLabel() -> String {
        let totalSeconds = max(0, Int(entry.snapshot.focus.workSeconds ?? Double(entry.snapshot.focus.workMinutes * 60)))
        return String(format: "%d:%02d", totalSeconds / 60, totalSeconds % 60)
    }

    private func remainingTimer(palette: Palette) -> some View {
        let remainingSeconds = max(0, Int(entry.snapshot.focus.remainingMs / 1_000))
        return Text(String(format: "%d:%02d", remainingSeconds / 60, remainingSeconds % 60))
            .font(.system(.title, design: .rounded).weight(.bold).monospacedDigit())
            .foregroundStyle(palette.text)
    }

    @ViewBuilder
    private func focusControls(status: String, palette: Palette) -> some View {
        HStack(spacing: 10) {
            if #available(iOSApplicationExtension 17.0, *) {
                Button(intent: ToggleFocusIntent()) {
                    controlIcon(status == "paused" ? "play.fill" : "pause.fill", label: status == "paused" ? "Resume" : "Pause", palette: palette)
                }
                Button(intent: SkipFocusIntent()) {
                    controlIcon("forward.end.fill", label: "Skip", palette: palette)
                }
                Button(intent: ResetFocusIntent()) {
                    controlIcon("arrow.counterclockwise", label: "Reset", palette: palette)
                }
            } else {
                Link(destination: pomodoroActionURL("toggle")) {
                    controlIcon(status == "paused" ? "play.fill" : "pause.fill", label: status == "paused" ? "Resume" : "Pause", palette: palette)
                }
                Link(destination: pomodoroActionURL("skip")) {
                    controlIcon("forward.end.fill", label: "Skip", palette: palette)
                }
                Link(destination: pomodoroActionURL("reset")) {
                    controlIcon("arrow.counterclockwise", label: "Reset", palette: palette)
                }
            }
        }
        .buttonStyle(.plain)
    }

    private func controlIcon(_ systemName: String, label: String, palette: Palette) -> some View {
        Image(systemName: systemName)
            .font(.caption.weight(.bold))
            .foregroundStyle(palette.text)
            .frame(maxWidth: .infinity, minHeight: 28)
            .background(palette.surface, in: RoundedRectangle(cornerRadius: 8))
            .accessibilityLabel(label)
    }

    @ViewBuilder
    private func runningTimer(endAt: Double, palette: Palette) -> some View {
        if #available(iOSApplicationExtension 16.0, *) {
            Text(timerInterval: Date()...Date(timeIntervalSince1970: endAt / 1_000), countsDown: true)
                .font(.system(.title, design: .rounded).weight(.bold).monospacedDigit())
                .foregroundStyle(palette.text)
        } else {
            let remainingSeconds = max(0, Int(entry.snapshot.focus.remainingMs / 1_000))
            Text(String(format: "%d:%02d", remainingSeconds / 60, remainingSeconds % 60))
                .font(.system(.title, design: .rounded).weight(.bold).monospacedDigit())
                .foregroundStyle(palette.text)
        }
    }

    @ViewBuilder
    private func focusButton(_ palette: Palette) -> some View {
        if #available(iOSApplicationExtension 17.0, *) {
            Button(intent: StartFocusIntent()) {
                focusButtonLabel(palette)
            }
            .buttonStyle(.plain)
        } else {
            Link(destination: pomodoroActionURL("start")) {
                focusButtonLabel(palette)
            }
        }
    }

    private func pomodoroActionURL(_ action: String) -> URL {
        URL(string: "fasti://widget/pomodoro/\(action)")!
    }

    private func focusButtonLabel(_ palette: Palette) -> some View {
        Label("Start Pomodoro", systemImage: "play.fill")
            .font(.caption.weight(.bold))
            .foregroundStyle(.white)
            .padding(.vertical, 8)
            .frame(maxWidth: .infinity)
            .background(
                LinearGradient(colors: [palette.start, palette.end], startPoint: .leading, endPoint: .trailing),
                in: RoundedRectangle(cornerRadius: 9)
            )
    }
}

private struct HeadsUpView: View {
    @Environment(\.colorScheme) private var colorScheme
    let entry: FastiEntry

    var body: some View {
        let palette = Palette(entry.snapshot.appearance, systemScheme: colorScheme)
        WidgetShell(label: "Heads up", icon: "bell.badge.fill", palette: palette) {
            if let leave = entry.snapshot.leaveBy {
                Text("Leave by \(leave.time)")
                    .font(.title3.weight(.bold))
                    .foregroundStyle(palette.text)
                Text(leave.title)
                    .font(.caption.weight(.semibold))
                    .foregroundStyle(palette.muted)
                    .lineLimit(1)
                Text("\(leave.travelMinutes) min away")
                    .font(.caption2)
                    .foregroundStyle(palette.muted)
            } else if let event = entry.snapshot.easyToMiss {
                Text(event.title)
                    .font(.title3.weight(.bold))
                    .foregroundStyle(palette.text)
                    .lineLimit(2)
                Text("Worth a quick check  \(event.start)")
                    .font(.caption)
                    .foregroundStyle(palette.muted)
            } else {
                Text("Nothing urgent")
                    .font(.title3.weight(.bold))
                    .foregroundStyle(palette.text)
                Text("Your schedule looks clear")
                    .font(.caption)
                    .foregroundStyle(palette.muted)
            }
        }
    }
}

private struct ProgressView: View {
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.widgetFamily) private var family
    let entry: FastiEntry

    var body: some View {
        let palette = Palette(entry.snapshot.appearance, systemScheme: colorScheme)
        WidgetShell(label: "Daily progress", icon: "chart.bar.fill", palette: palette) {
            HStack(spacing: 12) {
                ZStack {
                    Circle().stroke(palette.muted.opacity(0.2), lineWidth: 8)
                    Circle()
                        .trim(from: 0, to: CGFloat(max(0, min(100, entry.snapshot.progress.percent))) / 100)
                        .stroke(
                            LinearGradient(colors: [palette.start, palette.end], startPoint: .topLeading, endPoint: .bottomTrailing),
                            style: StrokeStyle(lineWidth: 8, lineCap: .round)
                        )
                        .rotationEffect(.degrees(-90))
                    Text("\(entry.snapshot.progress.percent)%")
                        .font(.caption.weight(.bold))
                        .foregroundStyle(palette.text)
                }
                .frame(width: 65, height: 65)
                VStack(alignment: .leading, spacing: 4) {
                    Text(entry.snapshot.progress.totalTasks > 0
                         ? "\(entry.snapshot.progress.completedTasks) of \(entry.snapshot.progress.totalTasks) tasks"
                         : "Ready to begin")
                        .font(.headline)
                        .foregroundStyle(palette.text)
                    Text("\(entry.snapshot.progress.focusMinutes) focus min")
                        .font(.caption)
                        .foregroundStyle(palette.muted)
                    Label("\(entry.snapshot.streak.count) day streak", systemImage: "flame.fill")
                        .font(.caption2.weight(.semibold))
                        .foregroundStyle(palette.start)
                }
                if family == .systemMedium { Spacer(minLength: 0) }
            }
        }
    }
}

struct FastiUpNextWidget: Widget {
    let kind = "FastiUpNext"
    var body: some WidgetConfiguration {
        if #available(iOSApplicationExtension 16.0, *) {
            StaticConfiguration(kind: kind, provider: FastiProvider()) { UpNextView(entry: $0) }
                .configurationDisplayName("Up Next")
                .description("See your next event, its time, and location.")
                .supportedFamilies([
                    .systemSmall,
                    .systemMedium,
                    .accessoryInline,
                    .accessoryCircular,
                    .accessoryRectangular,
                ])
        } else {
            StaticConfiguration(kind: kind, provider: FastiProvider()) { UpNextView(entry: $0) }
                .configurationDisplayName("Up Next")
                .description("See your next event, its time, and location.")
                .supportedFamilies([.systemSmall, .systemMedium])
        }
    }
}

struct FastiTodayWidget: Widget {
    let kind = "FastiToday"
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: FastiProvider()) { TodayView(entry: $0) }
            .configurationDisplayName("Today")
            .description("Keep today's agenda visible at a glance.")
            .supportedFamilies([.systemMedium, .systemLarge])
    }
}

struct FastiFocusWidget: Widget {
    let kind = "FastiFocus"
    var body: some WidgetConfiguration {
        if #available(iOSApplicationExtension 16.0, *) {
            StaticConfiguration(kind: kind, provider: FastiProvider()) { FocusView(entry: $0) }
                .configurationDisplayName("Pomodoro")
                .description("Start a Pomodoro and follow the live countdown.")
                .supportedFamilies([
                    .systemSmall,
                    .systemMedium,
                    .accessoryInline,
                    .accessoryCircular,
                    .accessoryRectangular,
                ])
        } else {
            StaticConfiguration(kind: kind, provider: FastiProvider()) { FocusView(entry: $0) }
                .configurationDisplayName("Pomodoro")
                .description("Start a Pomodoro and follow the live countdown.")
                .supportedFamilies([.systemSmall, .systemMedium])
        }
    }
}

struct FastiHeadsUpWidget: Widget {
    let kind = "FastiHeadsUp"
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: FastiProvider()) { HeadsUpView(entry: $0) }
            .configurationDisplayName("Heads Up")
            .description("See the reminder that matters most right now.")
            .supportedFamilies([.systemSmall, .systemMedium])
    }
}

@available(iOSApplicationExtension 16.1, *)
struct FastiEventLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: FastiEventAttributes.self) { context in
            // ActivityKit does not run a WidgetKit/TimelineView schedule. Native
            // updates and scheduled ActivityKit pushes advance the content.
            // staleDate gives a safe no-countdown fallback if delivery is late.
            Group {
                let now = Date()
                let promotedNext = shouldPromoteNext(context.state, now: now) || (isStale(context) && context.state.isCurrent && context.state.nextTitle != nil)
                let title = promotedNext ? (context.state.nextTitle ?? context.state.title) : context.state.title
                let date = promotedNext ? (context.state.nextDate ?? context.state.date) : context.state.date
                let start = promotedNext ? (context.state.nextStart ?? context.state.start) : context.state.start
                let end = promotedNext ? context.state.nextEnd : context.state.end
                let location = promotedNext ? context.state.nextLocation : context.state.location
                let current = !isStale(context) && (promotedNext ? nextIsCurrent(context.state, now: now) : isCurrent(context.state, now: now))
                VStack(alignment: .leading, spacing: 8) {
                    HStack(spacing: 10) {
                        Image(systemName: current ? "calendar.badge.clock" : "calendar")
                            .foregroundStyle(.tint)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(current ? "Now" : "Up next")
                                .font(.caption.weight(.semibold))
                                .foregroundStyle(.secondary)
                            Text(title)
                                .font(.headline.weight(.bold))
                                .lineLimit(1)
                        }
                        Spacer()
                        eventTime(current: current, endAt: promotedNext ? context.state.nextEndAt : context.state.endAt, start: start)
                            .font(.caption.weight(.semibold).monospacedDigit())
                    }
                    if let location, !location.isEmpty {
                        Label(location, systemImage: "location.fill")
                            .font(.caption2)
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                    }
                    HStack(spacing: 8) {
                        if context.state.position > 0 {
                            if #available(iOSApplicationExtension 17.0, *) {
                                Button(intent: PreviousEventIntent()) { Image(systemName: "chevron.up") }
                            } else {
                                Link(destination: eventActionURL("previous")) { Image(systemName: "chevron.up") }
                            }
                        }
                        Text(current ? "Time left" : eventRange(date: date, start: start, end: end))
                            .font(.caption2)
                            .foregroundStyle(.secondary)
                            .lineLimit(1)
                        Spacer()
                        if context.state.position + 1 < context.state.total {
                            if #available(iOSApplicationExtension 17.0, *) {
                                Button(intent: NextEventIntent()) { Image(systemName: "chevron.down") }
                            } else {
                                Link(destination: eventActionURL("next")) { Image(systemName: "chevron.down") }
                            }
                        }
                    }
                    .font(.caption.weight(.semibold))
                }
                .padding(.horizontal, 16)
                .padding(.vertical, 12)
                .frame(minHeight: 92, alignment: .top)
            }
        } dynamicIsland: { context in
            let now = Date()
            let promotedNext = shouldPromoteNext(context.state, now: now) || (isStale(context) && context.state.isCurrent && context.state.nextTitle != nil)
            let title = promotedNext ? (context.state.nextTitle ?? context.state.title) : context.state.title
            let current = !isStale(context) && (promotedNext ? nextIsCurrent(context.state, now: now) : isCurrent(context.state, now: now))
            return DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    Image(systemName: "calendar.badge.clock")
                }
                DynamicIslandExpandedRegion(.trailing) {
                    eventTime(current: current, endAt: promotedNext ? context.state.nextEndAt : context.state.endAt, start: promotedNext ? (context.state.nextStart ?? context.state.start) : context.state.start).monospacedDigit()
                }
                DynamicIslandExpandedRegion(.center) {
                    Text(title).lineLimit(1)
                }
                    DynamicIslandExpandedRegion(.bottom) {
                    HStack {
                        if context.state.position > 0 {
                            if #available(iOSApplicationExtension 17.0, *) {
                                Button(intent: PreviousEventIntent()) { Image(systemName: "chevron.up") }
                            } else {
                                Link(destination: eventActionURL("previous")) { Image(systemName: "chevron.up") }
                            }
                        }
                        Spacer()
                        Text(current ? "Current event" : "Up next")
                            .font(.caption.weight(.semibold))
                        Spacer()
                        if context.state.position + 1 < context.state.total {
                            if #available(iOSApplicationExtension 17.0, *) {
                                Button(intent: NextEventIntent()) { Image(systemName: "chevron.down") }
                            } else {
                                Link(destination: eventActionURL("next")) { Image(systemName: "chevron.down") }
                            }
                        }
                    }
                }
            } compactLeading: {
                Image(systemName: "calendar.badge.clock")
            } compactTrailing: {
                eventTime(current: current, endAt: promotedNext ? context.state.nextEndAt : context.state.endAt, start: promotedNext ? (context.state.nextStart ?? context.state.start) : context.state.start).monospacedDigit()
            } minimal: {
                Image(systemName: "calendar.badge.clock")
            }
        }
    }

    @ViewBuilder
    private func eventTime(current: Bool, endAt: Double?, start: String) -> some View {
        if current, let endAt {
            Text(timerInterval: Date()...Date(timeIntervalSince1970: endAt / 1_000), countsDown: true)
        } else {
            Text(start)
        }
    }

    private func eventRange(date: String, start: String, end: String?) -> String {
        let range = end.map { "\(start)–\($0)" } ?? start
        return date.isEmpty ? range : "\(date) · \(range)"
    }

    private func isStale(_ context: ActivityViewContext<FastiEventAttributes>) -> Bool {
        if #available(iOSApplicationExtension 16.2, *) { return context.isStale }
        return false
    }

    private func isCurrent(_ state: FastiEventAttributes.ContentState, now: Date = Date()) -> Bool {
        guard let startAt = state.startAt, let endAt = state.endAt else { return state.isCurrent }
        let nowMs = now.timeIntervalSince1970 * 1_000
        return startAt <= nowMs && endAt > nowMs
    }

    private func shouldPromoteNext(_ state: FastiEventAttributes.ContentState, now: Date = Date()) -> Bool {
        guard state.nextTitle != nil, let endAt = state.endAt else { return false }
        return now.timeIntervalSince1970 * 1_000 >= endAt
    }

    private func nextIsCurrent(_ state: FastiEventAttributes.ContentState, now: Date = Date()) -> Bool {
        guard let startAt = state.nextStartAt, let endAt = state.nextEndAt else { return false }
        let nowMs = now.timeIntervalSince1970 * 1_000
        return startAt <= nowMs && endAt > nowMs
    }

    private func eventActionURL(_ action: String) -> URL {
        URL(string: "fasti://widget/event/\(action)")!
    }
}

struct FastiProgressWidget: Widget {
    let kind = "FastiProgress"
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: kind, provider: FastiProvider()) { ProgressView(entry: $0) }
            .configurationDisplayName("Daily Progress")
            .description("Track tasks, focus time, and your current streak.")
            .supportedFamilies([.systemSmall, .systemMedium])
    }
}

@available(iOSApplicationExtension 16.1, *)
struct FastiPomodoroLiveActivity: Widget {
    var body: some WidgetConfiguration {
        ActivityConfiguration(for: FastiPomodoroAttributes.self) { context in
            VStack(alignment: .leading, spacing: 9) {
                HStack(spacing: 12) {
                    Image(systemName: context.state.phase == "work" ? "timer" : "cup.and.saucer.fill")
                        .foregroundStyle(.tint)
                    VStack(alignment: .leading, spacing: 2) {
                        Text(context.state.phase == "work" ? "Focus" : "Break")
                            .font(.caption.weight(.semibold))
                        timerLabel(context.state)
                            .font(.title3.weight(.bold).monospacedDigit())
                    }
                    Spacer()
                    Text(context.state.status == "paused" ? "Paused" : "Pomodoro")
                        .font(.caption)
                        .foregroundStyle(.secondary)
                }
                lockScreenControls(context.state)
            }
            .padding(.horizontal, 16)
            .padding(.vertical, 12)
            .frame(minHeight: 116, alignment: .top)
        } dynamicIsland: { context in
            DynamicIsland {
                DynamicIslandExpandedRegion(.leading) {
                    Image(systemName: "timer")
                }
                DynamicIslandExpandedRegion(.trailing) {
                    timerLabel(context.state).monospacedDigit()
                }
                DynamicIslandExpandedRegion(.bottom) {
                    VStack(spacing: 8) {
                        Text(context.state.phase == "work" ? "Focus session" : "Break")
                        compactControls(context.state)
                    }
                }
            } compactLeading: {
                Image(systemName: "timer")
            } compactTrailing: {
                timerLabel(context.state).monospacedDigit()
            } minimal: {
                Image(systemName: "timer")
            }
        }
    }

    @ViewBuilder
    private func timerLabel(_ state: FastiPomodoroAttributes.ContentState) -> some View {
        if state.status == "running", let endAt = state.endAt {
            Text(timerInterval: Date()...Date(timeIntervalSince1970: endAt / 1_000), countsDown: true)
        } else {
            let seconds = max(0, Int(state.remainingMs / 1_000))
            Text(String(format: "%d:%02d", seconds / 60, seconds % 60))
        }
    }

    @ViewBuilder
    private func lockScreenControls(_ state: FastiPomodoroAttributes.ContentState) -> some View {
        HStack(spacing: 8) {
            if #available(iOSApplicationExtension 17.0, *) {
                Button(intent: ToggleFocusIntent()) {
                    lockScreenControlLabel(
                        state.status == "paused" ? "Resume" : "Pause",
                        systemImage: state.status == "paused" ? "play.fill" : "pause.fill"
                    )
                }
                .frame(maxWidth: .infinity)
                Button(intent: SkipFocusIntent()) {
                    lockScreenControlLabel("Skip", systemImage: "forward.fill")
                }
                .frame(maxWidth: .infinity)
                Button(intent: ResetFocusIntent()) {
                    lockScreenControlLabel("Reset", systemImage: "arrow.counterclockwise")
                }
                .frame(maxWidth: .infinity)
            } else {
                Link(destination: pomodoroActionURL("toggle")) {
                    lockScreenControlLabel(
                        state.status == "paused" ? "Resume" : "Pause",
                        systemImage: state.status == "paused" ? "play.fill" : "pause.fill"
                    )
                }
                .frame(maxWidth: .infinity)
                Link(destination: pomodoroActionURL("skip")) {
                    lockScreenControlLabel("Skip", systemImage: "forward.fill")
                }
                .frame(maxWidth: .infinity)
                Link(destination: pomodoroActionURL("reset")) {
                    lockScreenControlLabel("Reset", systemImage: "arrow.counterclockwise")
                }
                .frame(maxWidth: .infinity)
            }
        }
        .font(.caption.weight(.semibold))
        .buttonStyle(.bordered)
        .buttonBorderShape(.capsule)
    }

    private func lockScreenControlLabel(_ title: String, systemImage: String) -> some View {
        Label(title, systemImage: systemImage)
            .lineLimit(1)
            .minimumScaleFactor(0.8)
            .frame(maxWidth: .infinity, minHeight: 34)
    }

    @ViewBuilder
    private func compactControls(_ state: FastiPomodoroAttributes.ContentState) -> some View {
        HStack(spacing: 28) {
            if #available(iOSApplicationExtension 17.0, *) {
                Button(intent: ToggleFocusIntent()) {
                    Image(systemName: state.status == "paused" ? "play.fill" : "pause.fill")
                }
                Button(intent: SkipFocusIntent()) {
                    Image(systemName: "forward.fill")
                }
                Button(intent: ResetFocusIntent()) {
                    Image(systemName: "arrow.counterclockwise")
                }
            } else {
                Link(destination: pomodoroActionURL("toggle")) {
                    Image(systemName: state.status == "paused" ? "play.fill" : "pause.fill")
                }
                Link(destination: pomodoroActionURL("skip")) {
                    Image(systemName: "forward.fill")
                }
                Link(destination: pomodoroActionURL("reset")) {
                    Image(systemName: "arrow.counterclockwise")
                }
            }
        }
        .font(.caption.weight(.semibold))
    }

    private func pomodoroActionURL(_ action: String) -> URL {
        URL(string: "fasti://widget/pomodoro/\(action)")!
    }
}

@main
struct FastiWidgetsBundle: WidgetBundle {
    var body: some Widget {
        FastiUpNextWidget()
        FastiTodayWidget()
        FastiFocusWidget()
        FastiHeadsUpWidget()
        FastiProgressWidget()
        if #available(iOSApplicationExtension 16.1, *) {
            FastiPomodoroLiveActivity()
            FastiEventLiveActivity()
        }
    }
}
