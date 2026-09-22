import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
// Execute the actual Foundation-only timing implementation, not a JS rewrite.
const source = readFileSync(new URL("../ios/App/FastiWidgets/FastiWidgets.swift", import.meta.url), "utf8");
const declarations = source.slice(source.indexOf("private struct EventSummary"), source.indexOf("private struct FocusState"));
const activitySource = readFileSync(new URL("../ios/App/Shared/PomodoroLiveActivity.swift", import.meta.url), "utf8");
const activityStart = activitySource.indexOf("struct FastiEventAttributes:");
const contentStart = activitySource.indexOf("    struct ContentState:", activityStart);
const contentDeclaration = activitySource.slice(contentStart, activitySource.indexOf("\n\n    var name:", contentStart));
const dir = mkdtempSync(join(tmpdir(), "fasti-widget-timing-"));
// Decode real server payloads with the actual ActivityKit ContentState type.
// A backend-only test cannot catch Swift rejecting an otherwise valid FCM push.
const payloadPath = join(dir, "push-states.json");
writeFileSync(payloadPath, execFileSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", `
  import { liveEventMessage } from './src/server/eventLiveActivity.ts';
  const events = [
    {id:'A',title:'A',date:'2026-09-21',start:'09:00',end:'10:00',startAt:100000,endAt:200000},
    {id:'B',title:'ENGR332 LEC',date:'2026-09-21',start:'12:35',end:'13:50',startAt:300000,endAt:400000,location:'H-110'}
  ];
  process.stdout.write(JSON.stringify([150000,200000,300000,400000].map(now =>
    liveEventMessage('device','activity',events,now,500000).message.apns.payload.aps['content-state'])));
`], { cwd: new URL("..", import.meta.url), encoding: "utf8" }));
const test = `import Foundation
${declarations}
${contentDeclaration}
private struct WidgetSnapshot { var upNextQueue: [EventSummary]?; var upNext: EventSummary? }
private enum WidgetSnapshotStore {
    static var selection: String?
    static func selectedUpNextID() -> String? { selection }
}
private func event(_ id: String, _ start: Double, _ end: Double) -> EventSummary {
    EventSummary(id: id, title: id, date: "2026-09-21", start: "09:00", category: "school", end: "10:00", startAt: start * 1000, endAt: end * 1000)
}
private let a = event("A", 100, 200)
private let b = event("ENGR332 LEC", 300, 400)
private let c = event("Lab", 400, 500)
private let snapshot = WidgetSnapshot(upNextQueue: [a,b,c])
private func check(_ time: Double, _ id: String?, _ current: Bool) {
    let now = Date(timeIntervalSince1970: time)
    let actual = WidgetEventTiming.activeEvent(in: snapshot, at: now)
    precondition(actual?.id == id, "Incorrect event at \\(time)")
    precondition((actual.flatMap { WidgetEventTiming.currentEnd($0, at: now) } != nil) == current)
}
check(150, "A", true)
check(200, "ENGR332 LEC", false)
check(299, "ENGR332 LEC", false)
check(300, "ENGR332 LEC", true)
check(400, "Lab", true)
check(500, nil, false)
WidgetSnapshotStore.selection = b.selectionKey
check(150, "ENGR332 LEC", false)
check(400, "Lab", true)
WidgetSnapshotStore.selection = "deleted"
check(150, "A", true)
precondition(!WidgetEventTiming.hasNext(in: snapshot, at: Date(timeIntervalSince1970: 400)))
precondition(!WidgetEventTiming.hasPrevious(in: snapshot, at: Date(timeIntervalSince1970: 400)))
private let overnight = event("overnight", 100, 100 + 8 * 3600)
precondition(WidgetEventTiming.isCurrent(overnight, at: Date(timeIntervalSince1970: 15000)))
let payloadData = try Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))
let states = try JSONDecoder().decode([ContentState].self, from: payloadData)
precondition(states.map { $0.id } == ["A", "B", "B", ""])
precondition(states.map { $0.isCurrent } == [true, false, true, false])
precondition(states[1].location == "H-110" && states[1].start == "12:35")
precondition(states[0].nextTitle == "ENGR332 LEC" && states[2].endAt == 400000)
precondition(states[3].total == 0)
print("Native Swift timing: future entry rendering, exact boundaries, gaps, selection expiry and overnight passed")
print("Server ActivityKit payloads decode in Swift: current, upcoming, countdown start and dismissal passed")
`;
const path = join(dir, "main.swift");
writeFileSync(path, test);
process.stdout.write(execFileSync("swift", [path, payloadPath], { encoding: "utf8" }));
