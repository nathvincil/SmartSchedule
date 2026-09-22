import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Explicit simulator ID only; never reads/writes a physical device or app account.
const device = process.argv[2];
if (!device || !/^[A-Fa-f0-9-]{36}$/.test(device)) throw Error("Pass a simulator UUID");
const group = execFileSync("xcrun", ["simctl", "get_app_container", device, "com.getfasti.app", "group.com.getfasti.app"], { encoding: "utf8" }).trim();
if (!group.includes(`/CoreSimulator/Devices/${device}/`)) throw Error("Not a simulator group");
const prefs = join(group, "Library", "Preferences");
mkdirSync(prefs, { recursive: true });
const domain = join(prefs, "group.com.getfasti.app");
const keys = ["fasti.widgetSnapshot.v1", "fasti.widget.upNextSelectedId"];
const defaults = (...args) => execFileSync("xcrun", ["simctl", "spawn", device, "defaults", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
if (process.argv[3] === "--restore") {
  const backup = JSON.parse(readFileSync(process.argv[4], "utf8"));
  if (backup.domain !== domain) throw Error("Fixture backup belongs to another simulator");
  for (const key of keys) {
    if (backup.values[key] !== null) defaults("write", domain, key, "-string", backup.values[key]);
    else { try { defaults("delete", domain, key); } catch {} }
  }
  console.log("Restored original simulator widget preferences");
} else {
  const values = Object.fromEntries(keys.map(key => {
    try { return [key, defaults("read", domain, key).trim()]; } catch { return [key, null]; }
  }));
  const backupPath = join(mkdtempSync(join(tmpdir(), "fasti-widget-fixture-")), "backup.json");
  writeFileSync(backupPath, JSON.stringify({ domain, values }));
  const now = Date.now();
  const date = new Date(now).toLocaleDateString("en-CA");
  const time = at => new Date(at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  const event = (id, startAt, endAt) => ({ id, title: id, date, start: time(startAt), end: time(endAt), category: "school", startAt, endAt, location: "QA room" });
  const queue = [event("QA CURRENT", now - 60_000, now + 120_000), event("ENGR332 LEC QA", now + 180_000, now + 240_000), event("QA FINAL", now + 240_000, now + 300_000)];
  const snapshot = { appearance: { mode: "light" }, streak: { count: 0, alive: false, includesToday: false }, upNext: queue[0], upNextQueue: queue, today: [],
    focus: { status: "idle", phase: "work", durationMs: 1500000, remainingMs: 1500000, workMinutes: 25 },
    progress: { completedTasks: 0, totalTasks: 0, percent: 0, focusMinutes: 0 }, generatedAt: new Date(now).toISOString() };
  defaults("write", domain, keys[0], "-string", JSON.stringify(snapshot));
  try { defaults("delete", domain, keys[1]); } catch {}
  console.log(JSON.stringify({ backupPath, transitions: queue.map(e => ({ title: e.title, start: new Date(e.startAt).toISOString(), end: new Date(e.endAt).toISOString() })) }, null, 2));
}
