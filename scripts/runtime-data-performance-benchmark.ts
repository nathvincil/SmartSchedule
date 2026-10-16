// Direct A/B of actual store implementations; no UI/frame scheduler or production data.
import assert from "node:assert/strict";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";

const referencePath = process.argv[2];
assert.ok(referencePath, "Pass the preserved before-change store.ts snapshot");
class MemoryStorage {
  values = new Map<string, string>(); writes = 0;
  getItem(key: string) { return this.values.get(key) ?? null; }
  setItem(key: string, value: string) { this.writes++; this.values.set(key, value); }
  removeItem(key: string) { this.values.delete(key); }
}
const backing = [new MemoryStorage(), new MemoryStorage()];
const fakeWindow = { localStorage: backing[0], location: { hostname: "127.0.0.1", pathname: "/", origin: "http://127.0.0.1" }, navigator: globalThis.navigator, addEventListener() {}, removeEventListener() {} };
(globalThis as any).window = fakeWindow;
(globalThis as any).fetch = async () => { throw new Error("External requests disabled in the data benchmark"); };
const before = await import(pathToFileURL(referencePath).href);
fakeWindow.localStorage = backing[1];
const after = await import("../src/lib/store");
const implementations = [before, after];
const events = Array.from({ length: 800 }, (_, i) => ({ id: `event-${i}`, title: `Meeting ${i % 17}`, category: "school", date: `2026-10-${String(1 + i % 28).padStart(2, "0")}`, start: `${String(8 + i % 10).padStart(2, "0")}:00`, end: `${String(9 + i % 10).padStart(2, "0")}:00`, courseId: `course-${i % 20}`, notes: "Synthetic data" }));
const defaults = Object.fromEntries(Object.entries(before.useStore.getState()).filter(([, value]) => typeof value !== "function"));
const data = { ...defaults, events, courseItems: Array.from({ length: 2000 }, (_, i) => ({ id: `item-${i}`, courseId: `course-${i % 20}`, title: `Assignment ${i}`, type: "assignment", status: "approved" })), chatMessages: Array.from({ length: 60 }, (_, i) => ({ id: `chat-${i}`, role: i % 2 ? "assistant" : "user", text: "Synthetic message ".repeat(100) })), language: "en" };
implementations.forEach((implementation) => implementation.useStore.setState(data));
const badges = { ...data, importJobs: Array.from({ length: 12 }, (_, i) => ({ id: `import-${i}`, status: "ready", createdAt: i })), courseImports: Array.from({ length: 8 }, (_, i) => ({ id: `course-${i}`, status: "done", createdAt: i })), flashcardGenerationJobs: Array.from({ length: 8 }, (_, i) => ({ id: `cards-${i}`, status: "done", createdAt: i })), pendingCalMatches: Array.from({ length: 24 }, (_, i) => ({ pairKey: `pair-${i}` })), hubSeenNotificationKeys: [], retentionLaunchActionId: null };
const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];
function statistics(samples: number[][]) {
  const differences = samples[0].map((value, index) => value - samples[1][index]);
  let seed = 12345;
  const random = () => { seed = (1664525 * seed + 1013904223) >>> 0; return seed / 2 ** 32; };
  const boot = Array.from({ length: 5000 }, () => median(Array.from({ length: 15 }, () => differences[Math.floor(random() * 15)]))).sort((a, b) => a - b);
  const improvementPct = (median(samples[0]) - median(samples[1])) / median(samples[0]) * 100;
  return { medianBeforeMs: median(samples[0]), medianAfterMs: median(samples[1]), improvementPct, pairedMedianImprovement95CI: [boot[125], boot[4874]], conclusive: improvementPct >= 15 && boot[125] > 0, samples };
}
const results: any[] = [];
for (const mode of ["persistence", "duplicates", "badges"]) {
  const samples: number[][] = [[], []];
  const run = (side: number) => {
    const implementation = implementations[side];
    backing[side].writes = 0;
    let result: any;
    const start = performance.now();
    if (mode === "persistence") {
      for (let i = 0; i < 60; i++) implementation.useStore.setState({ mapsSheetLocation: `Fixture ${i}`, peopleActivityCount: i });
      result = JSON.parse(backing[side].getItem("smartschedule-v1")!);
    } else if (mode === "duplicates") {
      for (let i = 0; i < 30; i++) result = implementation.selectVisibleEvents({ ...data, events: [...events] });
    } else {
      for (let i = 0; i < 1000; i++) result = [undefined, ["import:"], ["course:", "flashcards:"], ["calendar:"]].map((prefix) => implementation.hubUnseenSourceCount({ ...badges, mapsSheetLocation: String(i) }, prefix));
    }
    return { elapsedMs: performance.now() - start, result, writes: backing[side].writes };
  };
  for (let warmup = 0; warmup < 3; warmup++) for (const side of [0, 1]) run(side);
  let writeCounts: number[] = [];
  for (let round = 0; round < 15; round++) {
    const outputs: any[] = [];
    for (const side of round % 2 ? [1, 0] : [0, 1]) { outputs[side] = run(side); samples[side].push(outputs[side].elapsedMs); }
    assert.deepEqual(outputs[1].result, outputs[0].result, `${mode}: retained implementation changed results`);
    writeCounts = outputs.map((output) => output.writes);
  }
  const result = { mode, rounds: 15, outputsEqual: true, writeCounts, ...statistics(samples) };
  assert.ok(result.conclusive, `${mode}: the direct comparison is not conclusive`);
  results.push(result);
  console.log(JSON.stringify({ ...result, samples: undefined }));
}
for (const implementation of implementations) {
  implementation.useStore.setState({ language: "fr" });
}
assert.deepEqual(JSON.parse(backing[1].getItem("smartschedule-v1")!), JSON.parse(backing[0].getItem("smartschedule-v1")!), "immediate durable writes differ");
const report = { runtime: process.version, throttle: 1, referencePath, currentStoreSha256: createHash("sha256").update(await readFile("src/lib/store.ts")).digest("hex"), rounds: 15, methodology: "Three warmups, alternating paired actual implementations, 5,000 paired bootstrap resamples; independent in-memory localStorage backings", results };
await mkdir("/tmp/fasti-performance-ab/reports", { recursive: true });
await writeFile("/tmp/fasti-performance-ab/reports/retained-direct-data.json", JSON.stringify(report, null, 2));
console.log("Direct retained-set A/B and immediate durable-write equality passed");
