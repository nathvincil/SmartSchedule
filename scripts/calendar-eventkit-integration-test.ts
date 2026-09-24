/** Real EventKit-backed calendar-engine integration, without a physical phone.
 * Run: node --import tsx scripts/calendar-eventkit-integration-test.ts
 * Creates ONLY new disposable simulators, then shuts down/deletes those UUIDs.
 * Cloud delivery is simulated using the production payload merge/apply functions;
 * this is not an iCloud network or Capacitor WebView integration test.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import dayjs from "dayjs";
import { build } from "esbuild";
import type { SchedEvent } from "../src/lib/types";

const root = path.resolve(import.meta.dirname, "..");
const bundleId = "com.getfasti.calendar-reliability-test";
const artifact = mkdtempSync(path.join(tmpdir(), "fasti-eventkit-integration-"));
const created: string[] = [];
const command = (args: string[]) => execFileSync("xcrun", args, { encoding: "utf8", timeout: 180_000 }).trim();
const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let storage = new Map<string, string>();
Object.assign(globalThis, { localStorage: {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => storage.set(key, String(value)),
  removeItem: (key: string) => storage.delete(key), clear: () => storage.clear(),
}, window: globalThis });

const { useStore } = await import("../src/lib/store");
const { __cloudSyncInternalsForTests: cloud } = await import("../src/lib/cloudSync");
const { __setCalendarSyncDeviceForTests: setAdapter, runCalendarSync, timeBounds } = await import("../src/lib/calendarSync");
const { conflictDismissalKeys, isConflictAlertSuppressed } = await import("../src/lib/retention");
const blank = useStore.getState();
const date = dayjs().add(2, "day").format("YYYY-MM-DD");
const fromMs = dayjs(date).subtract(3, "day").valueOf();
const toMs = dayjs(date).add(15, "day").valueOf();
const base: SchedEvent = { id: "qa-shift", title: "QA Work shift", category: "work", date, start: "10:00", end: "18:00", notes: "QA original note", location: "QA Room 2" };

// Exercise production read normalization against actual EventKit data. Only the
// Capacitor transport is replaced by the simulator's sandbox-file endpoint.
const bridgeBundle = await build({ entryPoints: [path.join(root, "src/lib/deviceCalendar.ts")], bundle: true, platform: "node", format: "esm", write: false,
  plugins: [{ name: "eventkit-test-transport", setup(builder) {
    builder.onResolve({ filter: /^(@capacitor\/core|@ebarooni\/capacitor-calendar)$/ }, (args) => ({ path: args.path, namespace: "eventkit-transport" }));
    builder.onLoad({ filter: /.*/, namespace: "eventkit-transport" }, (args) => ({ contents: args.path === "@capacitor/core"
      ? 'export const Capacitor = { isNativePlatform: () => true, isPluginAvailable: () => true, getPlatform: () => "ios" };'
      : 'export const CapacitorCalendar = { listEventsInRange: (args) => globalThis.__eventkitList(args), createEvent: (args) => globalThis.__eventkitCreate(args), modifyEvent: (args) => globalThis.__eventkitModify(args), commit: async () => {} };', loader: "js" }));
  } }],
});
const nativeBridge = await import(`data:text/javascript;base64,${Buffer.from(bridgeBundle.outputFiles[0].text).toString("base64")}`);

type NativeRow = { nativeId: string; title: string; startMs: number; endMs: number; allDay: boolean; notes?: string; location?: string; modifiedAt?: number };
class Device {
  sequence = 0;
  writes = { create: 0, modify: 0, delete: 0 };
  state = blank;
  storage = new Map<string, string>();
  constructor(readonly uuid: string, readonly documents: string) {}
  async request(action: string, args: Record<string, unknown> = {}): Promise<any> {
    const sequence = ++this.sequence;
    const temporary = path.join(this.documents, "pending.json");
    writeFileSync(temporary, JSON.stringify({ sequence, action, ...args }));
    renameSync(temporary, path.join(this.documents, "request.json"));
    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline) {
      let result;
      try { result = JSON.parse(readFileSync(path.join(this.documents, "response.json"), "utf8")); } catch { /* native response pending */ }
      if (result?.sequence === sequence) {
        if (result.error) throw new Error(result.error);
        return result.result;
      }
      await delay(30);
    }
    throw new Error(`EventKit ${action} timed out on disposable simulator ${this.uuid}`);
  }
  async nativeRows(): Promise<NativeRow[]> { return this.request("list", { fromMs, toMs }); }
  activate() {
    storage = this.storage;
    useStore.setState(this.state, true);
    (globalThis as any).__eventkitList = async ({ from, to }: { from: number; to: number }) => {
      const rows: NativeRow[] = await this.request("list", { fromMs: from, toMs: to });
      return { result: rows.map((row) => ({ id: row.nativeId, title: row.title, startDate: row.startMs, endDate: row.endMs,
        isAllDay: row.allDay, location: row.location ?? null, description: row.notes ?? null, lastModifiedDate: row.modifiedAt ?? null })) };
    };
    const writeInput = (args: Record<string, unknown>) => ({ ...args, startMs: args.startDate, endMs: args.endDate, allDay: args.isAllDay, notes: args.description });
    (globalThis as any).__eventkitCreate = async (args: Record<string, unknown>) => ({ id: await this.request("create", { input: writeInput(args) }) });
    (globalThis as any).__eventkitModify = async (args: Record<string, unknown>) => { await this.request("modify", { id: args.id, input: writeInput(args) }); };
    setAdapter({
      calendarPlatformSupported: () => true,
      hasCalendarAccess: async () => true, requestCalendarAccess: async () => true,
      listDeviceEvents: nativeBridge.listDeviceEvents,
      createDeviceEvent: async (input) => { this.writes.create++; return nativeBridge.createDeviceEvent({ ...input, calendarId: "test-calendar" }); },
      modifyDeviceEvent: async (id, input) => { this.writes.modify++; return nativeBridge.modifyDeviceEvent(id, { ...input, calendarId: "test-calendar" }); },
      deleteDeviceEvent: async (id) => { this.writes.delete++; return this.request("delete", { id }); },
      commitCalendarChanges: async () => {},
    });
  }
  save() { this.state = useStore.getState(); }
  async sync() {
    const result = await runCalendarSync({ force: true, reason: "manual" });
    assert.ok(result, "native integration sync must finish, not skip");
    this.save();
  }
}

async function createDevice(label: string, app: string) {
  const uuid = command(["simctl", "create", `Fasti disposable EventKit ${label}`, "com.apple.CoreSimulator.SimDeviceType.iPhone-16-Pro", "com.apple.CoreSimulator.SimRuntime.iOS-18-6"]);
  assert.match(uuid, /^[A-F0-9-]{36}$/i);
  created.push(uuid);
  console.log(`Booting disposable simulator ${label}: ${uuid}`);
  command(["simctl", "boot", uuid]);
  command(["simctl", "bootstatus", uuid, "-b"]);
  for (let attempt = 0; ; attempt++) {
    try { command(["simctl", "install", uuid, app]); break; }
    catch (error) {
      if (attempt >= 2) throw error;
      console.log(`Retrying fresh-simulator installation after setup race (${label})`);
      await delay(1500);
    }
  }
  command(["simctl", "privacy", uuid, "grant", "calendar", bundleId]);
  command(["simctl", "launch", uuid, bundleId]);
  const container = command(["simctl", "get_app_container", uuid, bundleId, "data"]);
  assert.ok(container.includes(`/CoreSimulator/Devices/${uuid}/`));
  const device = new Device(uuid, path.join(container, "Documents"));
  const nativeInfo = await device.request("init");
  console.log(`Simulator ${label} timezone: ${nativeInfo.timeZone}`);
  // The engine normally runs inside the device, in its local timezone. Match
  // that here instead of accidentally running Toronto dates against an LA OS.
  if (label === "A") process.env.TZ = nativeInfo.timeZone;
  else assert.equal(nativeInfo.timeZone, process.env.TZ);
  device.activate();
  useStore.setState({ ...blank, events: [], sharedEvents: {}, pendingCalMatches: [], dismissedMatchKeys: [], eventCombinations: [], links: [], tier: "pro",
    calendarSync: { enabled: true, auto: true, lastSync: null } });
  device.save();
  return device;
}

function receive(payload: string) {
  const merged = cloud.mergePayloads(cloud.currentSyncPayload(), payload);
  cloud.applyPayloadUnsafe(merged, "eventkit-qa", cloud.hashPayload(merged));
}

try {
  const sdk = command(["--sdk", "iphonesimulator", "--show-sdk-path"]);
  const app = path.join(artifact, "CalendarTest.app");
  mkdirSync(app);
  copyFileSync(path.join(root, "scripts/fixtures/EventKitReliability.plist"), path.join(app, "Info.plist"));
  command(["--sdk", "iphonesimulator", "swiftc", "-sdk", sdk, "-target", `${process.arch === "arm64" ? "arm64" : "x86_64"}-apple-ios18.0-simulator`, "-parse-as-library",
    path.join(root, "scripts/fixtures/EventKitReliability.swift"), "-o", path.join(app, "CalendarTest")]);
  execFileSync("codesign", ["--force", "--sign", "-", app], { stdio: "pipe" });
  const a = await createDevice("A", app);
  const allDayInput = { ...timeBounds({ ...base, allDay: true }), title: "QA direct all-day probe", allDay: true };
  const probeId = await a.request("create", { input: allDayInput });
  console.log("Native all-day create probe:", JSON.stringify({ input: allDayInput, output: await a.nativeRows() }));
  await a.request("delete", { id: probeId });
  const b = await createDevice("B", app);

  a.activate();
  useStore.setState({ events: [base] });
  await a.sync();
  const original = (await a.nativeRows())[0];
  assert.ok(original?.nativeId);
  assert.equal((await a.nativeRows()).length, 1);
  const initialPayload = cloud.currentSyncPayload();

  // Reproduce the same OS event reaching another device with a different local ID.
  const bNativeId = await b.request("create", { input: original });
  assert.notEqual(bNativeId, original.nativeId);
  b.activate();
  receive(initialPayload);
  await b.sync();
  assert.equal(useStore.getState().events.length, 1);
  assert.equal((await b.nativeRows()).length, 1);
  console.log("PASS: initial account delivery rebinds different real EventKit IDs");

  a.activate();
  useStore.getState().updateEvent(base.id, { category: "school", start: "12:00", end: "19:00", location: "QA Room 4", notes: "QA latest note" });
  const other: SchedEvent = { id: "qa-lecture", title: "QA Lecture", category: "school", date, start: "13:00", end: "14:00" };
  useStore.setState({ events: [...useStore.getState().events, other] });
  useStore.getState().neverAskConflictAgain(conflictDismissalKeys(useStore.getState().events[0], other)[0]);
  useStore.getState().setTemperatureUnit("fahrenheit");
  await a.sync();
  const latest = cloud.currentSyncPayload();
  b.activate();
  receive(latest); // B's EventKit calendar deliberately still contains the original.
  await b.sync();
  let shift = useStore.getState().events.find((e) => e.id === base.id)!;
  assert.equal(shift.start, "12:00");
  assert.equal(shift.category, "school");
  assert.equal(shift.location, "QA Room 4");
  assert.equal(shift.notes, "QA latest note");
  assert.equal(useStore.getState().events.length, 2);
  assert.equal(useStore.getState().pendingCalMatches.length, 0);
  assert.ok(isConflictAlertSuppressed(useStore.getState().retention, shift, other));
  assert.equal(useStore.getState().temperatureUnit, "fahrenheit");
  const nativeShift = (await b.nativeRows()).find((e) => e.title === base.title)!;
  assert.equal(dayjs(nativeShift.startMs).format("HH:mm"), "12:00");
  assert.equal(nativeShift.location, "QA Room 4");
  const writes = { ...b.writes };
  await b.sync();
  assert.deepEqual(b.writes, writes, "unchanged resync must not rewrite native events");
  console.log("PASS: stale native calendar converges; dismissals/units survive; repeat sync is quiet");

  // Edit in EventKit itself, bypassing Fasti, then pull and propagate the result.
  await b.request("modify", { id: nativeShift.nativeId, input: { location: "QA native Room 6", notes: "QA native note" } });
  await b.sync();
  shift = useStore.getState().events.find((e) => e.id === base.id)!;
  assert.equal(shift.location, "QA native Room 6");
  assert.equal(shift.notes, "QA native note");
  const nativeEditPayload = cloud.currentSyncPayload();
  a.activate(); receive(nativeEditPayload); await a.sync();
  assert.equal(useStore.getState().events.find((e) => e.id === base.id)!.location, "QA native Room 6");
  console.log("PASS: real native metadata edit survives account delivery to the other device");

  useStore.getState().updateEvent(base.id, { location: "", notes: "" });
  await a.sync();
  const cleared = (await a.nativeRows()).find((e) => e.title === base.title)!;
  assert.equal(cleared.location || "", "");
  assert.ok(!(cleared.notes || "").includes("QA native note"));
  await a.sync();
  assert.equal(useStore.getState().events.find((e) => e.id === base.id)!.location || "", "");
  console.log("PASS: explicit metadata clear persists in EventKit and after resync");

  // EventKit can normalize empty strings into nil. Its plugin serializes nil as
  // explicit null, which must clear a previously observed value (not be ignored).
  useStore.getState().updateEvent(base.id, { location: "QA clear from Calendar", notes: "QA remove from Calendar" });
  await a.sync();
  const clearNativeId = (await a.nativeRows()).find((e) => e.title === base.title)!.nativeId;
  await a.request("modify", { id: clearNativeId, input: { location: "", notes: "" } });
  await a.sync();
  assert.equal(useStore.getState().events.find((e) => e.id === base.id)!.location || "", "");
  assert.equal(useStore.getState().events.find((e) => e.id === base.id)!.notes || "", "");
  console.log("PASS: native nil/empty metadata clears reach Fasti through the production read bridge");

  // Actual native round trip of an all-day item and a weekly sequence.
  useStore.setState({ events: [...useStore.getState().events,
    { ...base, id: "qa-all-day", title: "QA All day", allDay: true, start: "00:00", end: "23:59" },
    { ...base, id: "qa-span", title: "QA Three day", allDay: true, start: "00:00", end: "23:59", endDate: dayjs(date).add(2, "day").format("YYYY-MM-DD") },
    { ...base, id: "qa-weekly", title: "QA Weekly", recurrence: "weekly", recurrenceEnd: dayjs(date).add(7, "day").format("YYYY-MM-DD") },
  ] });
  await a.sync();
  console.log("Engine all-day first write:", JSON.stringify((await a.nativeRows()).find((e) => e.title === "QA All day")));
  await a.sync();
  const rows = await a.nativeRows();
  const allDay = rows.find((e) => e.title === "QA All day")!;
  writeFileSync(path.join(artifact, "native-rows.json"), JSON.stringify(rows, null, 2));
  console.log(`Native all-day evidence: ${artifact}/native-rows.json`);
  assert.equal(allDay.allDay, true);
  assert.equal(allDay.endMs, timeBounds({ ...base, allDay: true }).endMs - 1000, "EventKit covers exactly the intended day, through 23:59:59");
  const span = rows.filter((e) => e.title === "QA Three day");
  assert.equal(span.length, 1, "one native record for a multi-day all-day span");
  assert.equal(span[0].endMs, timeBounds({ ...base, allDay: true, endDate: dayjs(date).add(2, "day").format("YYYY-MM-DD") }).endMs - 1000);
  assert.equal(useStore.getState().events.filter((e) => e.title === "QA Three day").length, 1, "multi-day pull must retain one canonical app event");
  assert.equal(rows.filter((e) => e.title === "QA Weekly").length, 2);
  assert.equal(useStore.getState().events.filter((e) => e.title === "QA Weekly").length, 1);
  console.log("PASS: real all-day and recurring native round trips remain stable");
  writeFileSync(path.join(artifact, "result.json"), JSON.stringify({ passed: true, nativeBackend: "EventKit on two disposable iOS 18.6 simulators", cloudTransport: "production merge/apply; simulated delivery", writesA: a.writes, writesB: b.writes }, null, 2));
  console.log(`EventKit integration passed. Evidence: ${artifact}/result.json`);
} finally {
  setAdapter();
  for (const uuid of created) {
    try { command(["simctl", "shutdown", uuid]); } catch { /* still try removal of our disposable simulator */ }
    try { command(["simctl", "delete", uuid]); console.log(`Removed disposable simulator ${uuid}`); } catch (error) { console.error(`Cleanup needed for ${uuid}:`, String(error)); }
  }
}
// The imported app store owns background subscriptions. As in the calendar
// self-test, exit only AFTER assertions and disposable-simulator cleanup finish.
process.exit(0);
