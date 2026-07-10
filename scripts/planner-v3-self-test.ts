/**
 * Planner v3 contract self-test — proves the generic, capability-negotiated client
 * executor works, so all FUTURE planner intelligence can ship server-only.
 * Covers: field-agnostic calendar mapper, generic app ops, structured apply-result
 * feedback, graceful unknown-domain handling, and forbidden-field/denylist safety.
 */
import assert from "node:assert/strict";

const storage = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => { storage.set(key, String(value)); },
  removeItem: (key: string) => { storage.delete(key); },
  clear: () => { storage.clear(); },
};
(globalThis as any).window = globalThis;

const { useStore } = await import("../src/lib/store");
const { toEventChange, toPlannerAppChange } = await import("../src/lib/ai");

function reset() { storage.clear(); useStore.getState().reset(); }
function setPro() {
  useStore.getState().applyStoreEntitlement({ tier: "pro", productIdentifier: "fasti_pro_monthly", renewsAt: Date.now() + 30 * 86_400_000, willRenew: true });
}

// ── 1. Field-agnostic calendar mapper: unknown server fields round-trip ──────
{
  const change = toEventChange({ op: "add", event: { title: "Standup", date: "2026-07-10", start: "09:00", end: "09:30", videoUrl: "https://meet.example/x", energyLevel: 3, attendees: ["a", "b"] } });
  assert.ok(change && change.type === "add", "add maps");
  const ev = (change as any).event;
  assert.equal(ev.videoUrl, "https://meet.example/x", "unknown string field round-trips");
  assert.equal(ev.energyLevel, 3, "unknown number field round-trips");
  assert.deepEqual(ev.attendees, ["a", "b"], "unknown array field round-trips");
  assert.equal(ev.title, "Standup", "known fields still validated");
}

// ── 2. Forbidden calendar fields are stripped (sync/identity integrity) ──────
{
  const change = toEventChange({ op: "add", event: { title: "X", date: "2026-07-10", start: "08:00", end: "09:00", origin: "device", deviceDirty: true, extId: "should-not-persist", id: "hijack" } });
  const ev = (change as any).event;
  assert.equal(ev.origin, undefined, "origin never settable by planner");
  assert.equal(ev.deviceDirty, undefined, "deviceDirty never settable");
  assert.equal(ev.extId, undefined, "extId never settable");
  assert.equal(ev.id, undefined, "id never settable");
}

// ── 3. Unknown field on EDIT patch survives + edit is not dropped ────────────
{
  const change = toEventChange({ op: "edit", id: "evt_1", patch: { videoUrl: "https://z" } });
  assert.ok(change && change.type === "edit", "edit with only an unknown field is not dropped");
  assert.equal((change as any).patch.videoUrl, "https://z", "unknown patch field survives");
}

// ── 4. App-change mapper: unknown domains/ops pass through; forbidden dropped ─
assert.ok(toPlannerAppChange({ domain: "reminderRule", op: "add", data: {} }), "unknown domain passes through (executor reports it)");
assert.equal(toPlannerAppChange({ domain: "billing", op: "delete", id: "x" }), null, "forbidden domain is dropped client-side");
assert.equal(toPlannerAppChange({ domain: "account", op: "set" }), null, "forbidden domain dropped");
assert.ok(toPlannerAppChange({ domain: "goal", op: "increment", data: { field: "savedAmount", value: 50 } }), "generic op accepted");

// ── 5. Generic executor: increment / toggle through validated edit path ──────
reset(); setPro();
{
  const g = useStore.getState().applyAppChanges([{ domain: "goal", op: "add", data: { title: "Trip", targetAmount: 1000, savedAmount: 100 } }], "add goal");
  assert.equal(g.failedOps.length, 0, "goal add has no failures");
  const goalId = g.applied.find((a) => a.domain === "goal")?.id;
  assert.ok(goalId, "goal id captured in applied[]");
  const inc = useStore.getState().applyAppChanges([{ domain: "goal", op: "increment", id: goalId, data: { field: "savedAmount", value: 50 } }], "inc");
  assert.equal(inc.failedOps.length, 0, "increment applies cleanly");
  const goal = useStore.getState().userGoals.find((x) => x.id === goalId);
  assert.equal(goal?.savedAmount, 150, "increment added 50 to savedAmount via validated edit path");
}

// ── 6. Generic toggle on a boolean field ────────────────────────────────────
reset(); setPro();
{
  const e = useStore.getState().applyAppChanges([{ domain: "expense", op: "add", data: { title: "Rent", amount: 1400, category: "housing", essential: false } }], "add");
  const id = e.applied.find((a) => a.domain === "expense")?.id;
  useStore.getState().applyAppChanges([{ domain: "expense", op: "toggle", id, data: { field: "essential" } }], "toggle");
  const exp = useStore.getState().expenses.find((x) => x.id === id);
  assert.equal(exp?.essential, true, "toggle flipped essential false→true");
}

// ── 7. Generic setPath into nested settings ─────────────────────────────────
reset(); setPro();
{
  const r = useStore.getState().applyAppChanges([{ domain: "settings", op: "setPath", data: { path: "goals.studyTarget", value: 22 } }], "set");
  assert.equal(r.failedOps.length, 0, "settings setPath applies");
  assert.equal(useStore.getState().goals.studyTarget, 22, "nested settings path set via setPath");
}

// ── 8. setPath to a forbidden key is rejected, state untouched ───────────────
reset(); setPro();
{
  const before = useStore.getState().tier;
  const r = useStore.getState().applyAppChanges([{ domain: "settings", op: "setPath", data: { path: "tier", value: "free" } }], "hack");
  assert.ok(r.failedOps.some((f) => f.code === "VALIDATION_REJECTED" || f.code === "FORBIDDEN"), "forbidden path rejected with a code");
  assert.equal(useStore.getState().tier, before, "tier untouched by a forbidden setPath");
}

// ── 9. Unknown domain → UNKNOWN_DOMAIN, batch continues, valid item applies ──
reset(); setPro();
{
  const r = useStore.getState().applyAppChanges([
    { domain: "reminderRule", op: "add", data: { text: "x" } },
    { domain: "expense", op: "add", data: { title: "Coffee", amount: 5, category: "coffee" } },
  ], "mixed");
  assert.ok(r.failedOps.some((f) => f.code === "UNKNOWN_DOMAIN"), "unknown domain reported as UNKNOWN_DOMAIN");
  assert.equal(r.applied.some((a) => a.domain === "expense"), true, "valid item in the same batch still applied");
}

// ── 10. Missing target → coded failure the server can self-correct from ──────
reset(); setPro();
{
  const r = useStore.getState().applyAppChanges([{ domain: "expense", op: "edit", id: "nope", patch: { amount: 20 } }], "edit-missing");
  assert.equal(r.set, null, "no change set when nothing applied");
  assert.ok(r.failedOps.some((f) => f.code === "TARGET_NOT_FOUND"), "missing edit target → TARGET_NOT_FOUND");
  assert.ok(!r.failures.some((m) => m.includes("[")), "display failure strings never leak the [CODE] prefix");
}

// ── 11. workProfile generic ops target the profile by id (not the singleton) ─
reset(); setPro();
{
  useStore.getState().applyAppChanges([{ domain: "workProfile", op: "add", data: { name: "Barista", wage: 17, active: true } }], "add-job");
  const wp = useStore.getState().investmentProfile.workProfiles.find((x) => x.name === "Barista");
  assert.ok(wp, "workProfile added");
  const inc = useStore.getState().applyAppChanges([{ domain: "workProfile", op: "increment", id: wp!.id, data: { field: "wage", value: 3 } }], "raise");
  assert.ok(!inc.failedOps.length, "workProfile increment applies (no failure)");
  assert.equal(useStore.getState().investmentProfile.workProfiles.find((x) => x.id === wp!.id)!.wage, 20, "increment read the RIGHT profile (17+3=20), not the singleton");
  const tog = useStore.getState().applyAppChanges([{ domain: "workProfile", op: "toggle", id: wp!.id, data: { field: "active" } }], "toggle");
  assert.ok(!tog.failedOps.length, "workProfile toggle applies");
  assert.equal(useStore.getState().investmentProfile.workProfiles.find((x) => x.id === wp!.id)!.active, false, "toggle flipped the right profile's active flag");
}

// ── 12. Generic op on a record domain WITHOUT an id → MISSING_REQUIRED ───────
reset(); setPro();
{
  const r = useStore.getState().applyAppChanges([{ domain: "expense", op: "merge", data: { amount: 5 } }], "merge-no-id");
  assert.ok(r.failedOps.some((f) => f.code === "MISSING_REQUIRED"), "generic op on a record domain needs an id → MISSING_REQUIRED, not a silent no-op");
}

// ── 13. Unknown op on a known domain → UNKNOWN_OP (distinct from not-found) ──
reset(); setPro();
{
  const r = useStore.getState().applyAppChanges([{ domain: "expense", op: "archive" as any, id: "x", data: {} }], "unknown-op");
  assert.ok(r.failedOps.some((f) => f.code === "UNKNOWN_OP"), "an op the client can't do → UNKNOWN_OP so the server can distinguish it");
}

// ── 14. Prototype-pollution keys are rejected by generic setPath ─────────────
reset(); setPro();
{
  const before = ({} as any).polluted;
  useStore.getState().applyAppChanges([{ domain: "settings", op: "setPath", data: { path: "__proto__.polluted", value: "yes" } }], "proto");
  assert.equal(({} as any).polluted, before, "setPath through __proto__ never pollutes Object.prototype");
}

// ── 15. copyUnknownCalendarFields caps unknown-field count per event ─────────
{
  const bloat: Record<string, unknown> = { title: "X", date: "2026-07-10", start: "08:00", end: "09:00" };
  for (let i = 0; i < 100; i++) bloat[`x${i}`] = i;
  const ev = (toEventChange({ op: "add", event: bloat }) as any).event;
  const unknownCount = Object.keys(ev).filter((k) => /^x\d+$/.test(k)).length;
  assert.ok(unknownCount <= 24, `unknown calendar fields capped per event (got ${unknownCount} ≤ 24)`);
}

// ── 16. Crash isolation: a change that THROWS can't crash the batch ──────────
reset(); setPro();
{
  // A change whose payload getter throws when read — the surest way to exercise
  // the isolation path (real payloads are defensively handled, which is the point).
  const boobyTrapped: any = { domain: "expense", op: "add", get data() { throw new Error("boom"); } };
  const r = useStore.getState().applyAppChanges([
    boobyTrapped,
    { domain: "expense", op: "add", data: { title: "Bread", amount: 3, category: "groceries" } }, // must still apply
  ], "mixed-throw");
  assert.ok(r.failedOps.some((f) => f.code === "INTERNAL_ERROR"), "a throwing change is isolated as INTERNAL_ERROR, not a crash");
  assert.ok(useStore.getState().expenses.some((x) => x.title === "Bread"), "the good change in the same batch still applied");
}

// ── 17. Batch cap: a runaway payload can't flood the store ───────────────────
reset(); setPro();
{
  const many = Array.from({ length: 1100 }, (_, i) => ({ domain: "expense" as const, op: "add" as const, data: { title: `E${i}`, amount: 1, category: "other" } }));
  const r = useStore.getState().applyAppChanges(many, "flood");
  assert.ok(r.failedOps.some((f) => f.code === "TOO_MANY"), "overflow beyond the cap is reported as TOO_MANY");
  assert.ok(useStore.getState().expenses.length <= 1000, "no more than the cap is applied");
}

// ── 18. Calendar crash isolation: a malformed change is skipped, valid lands ──
reset();
{
  assert.doesNotThrow(() => {
    useStore.getState().applyChanges([
      { type: "add", event: null as any }, // malformed — must not throw
      { type: "add", event: { title: "Yoga", category: "fitness", date: "2026-07-10", start: "08:00", end: "09:00", allDay: false, reminder: false, recurrence: "none" } as any },
    ], "cal-mixed");
  }, "a malformed calendar change never crashes the apply");
  assert.ok(useStore.getState().events.some((e) => e.title === "Yoga"), "the valid calendar change still applied");
}

console.log("planner v3 self-test passed");
process.exit(0);
