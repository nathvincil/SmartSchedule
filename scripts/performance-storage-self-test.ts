import assert from "node:assert/strict";
import { referenceDeduplicatedStorage } from "../src/lib/persistStorage";

let contents: string | null = null;
let writes = 0;
let failNext = false;
const storage = referenceDeduplicatedStorage<{ language: string; events: { id: string }[] }>(() => ({
  getItem: () => contents,
  removeItem: () => { contents = null; },
  setItem: (_, value) => { writes++; if (failNext) { failNext = false; throw new Error("quota"); } contents = value; },
}))!;
const events = [{ id: "first" }];
const first = { state: { language: "en", events }, version: 0 };
storage.setItem("test", first);
assert.equal(JSON.parse(contents!).state.events[0].id, "first", "durable writes complete synchronously");
storage.setItem("test", { ...first, state: { ...first.state } });
assert.equal(writes, 1, "an unchanged immutable projection does not rewrite JSON");
contents = JSON.stringify({ state: { language: "external", events: [] }, version: 0 });
storage.setItem("test", first);
assert.equal(JSON.parse(contents!).state.language, "en", "external cloud/rollback writes do not make a cached projection stale");
storage.setItem("test", { state: { language: "fr", events }, version: 0 });
assert.equal(JSON.parse(contents!).state.language, "fr", "primitive changes persist immediately");
storage.setItem("test", { state: { language: "fr", events: [{ id: "edited" }] }, version: 0 });
assert.equal(JSON.parse(contents!).state.events[0].id, "edited", "collection edits persist immediately");
failNext = true;
assert.throws(() => storage.setItem("test", first), /quota/);
storage.setItem("test", first);
assert.equal(JSON.parse(contents!).state.language, "en", "a failed write is retried for an identical state");
storage.removeItem("test");
assert.equal(contents, null);
storage.setItem("test", first);
assert.ok(contents, "clearing storage invalidates the remembered write");
const previousWrites = writes;
storage.getItem("test");
storage.setItem("test", first);
assert.equal(writes, previousWrites + 1, "rehydration invalidates the remembered write");
storage.setItem("test", { ...first, version: 1 });
assert.equal(JSON.parse(contents!).version, 1, "version migrations are written");

const pending: Array<() => void> = [];
let asyncContents = "";
const asynchronous = referenceDeduplicatedStorage<{ value: string }>(() => ({
  getItem: () => asyncContents || null,
  removeItem: () => { asyncContents = ""; },
  setItem: (_, value) => new Promise<void>((resolve) => pending.push(() => { asyncContents = value; resolve(); })),
}))!;
const a = { state: { value: "A" }, version: 0 };
const initial = asynchronous.setItem("test", a);
pending.shift()!(); await initial;
const b = asynchronous.setItem("test", { state: { value: "B" }, version: 0 });
const restore = asynchronous.setItem("test", a);
assert.equal(pending.length, 2, "an in-flight different write cannot suppress a restore to the previous state");
pending.shift()!(); await b;
pending.shift()!(); await restore;
assert.equal(JSON.parse(asyncContents).state.value, "A");
console.log("performance storage contract self-test passed");
