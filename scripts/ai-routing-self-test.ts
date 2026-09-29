import assert from "node:assert/strict";
import { GEMINI_RELEASE_ENV } from "../src/lib/geminiModelConfig";

Object.assign(process.env, GEMINI_RELEASE_ENV, { PORT: "0", NODE_ENV: "test", ASSISTANT_REQUEST_TIMEOUT_MS: "3000",
  ASSISTANT_COMPLEX_REQUEST_TIMEOUT_MS: "6000" });
const { app, setAiGenerationForTest } = await import("../server");
const calls: string[] = [];
const signals: AbortSignal[] = [];
let mode: "stall-strong" | "bad-json" | "offline" | "normal" = "normal";
setAiGenerationForTest(async (args: any) => {
  calls.push(args.model);
  if (mode === "offline") throw new Error("503 unavailable");
  if (args.model === GEMINI_RELEASE_ENV.PLANNER_STRONG_MODEL) {
    if (mode === "bad-json") return { text: "not json" } as any;
    if (mode === "stall-strong") {
      signals.push(args.config.abortSignal);
      return new Promise<any>(() => {});
    }
  }
  return { text: JSON.stringify({ reply: "You have no events to review this week.", changes: [], appChanges: [] }) } as any;
});

async function request(message: string) {
  calls.length = 0;
  const req: any = { body: { message, context: { today: "2026-09-29", events: [] }, history: [],
    allowEdits: false, allowAppChanges: false }, get: () => undefined,
    ssTrustedRequest: { tier: "pro", source: "override", subject: "isolated-ai-routing-test" } };
  let status = 200;
  let resolve!: (data: any) => void;
  const response = new Promise<any>(done => { resolve = done; });
  const res: any = { json: (data: any) => { resolve(data); return res; }, status: (value: number) => { status = value; return res; } };
  const route = app._router.stack.find((layer: any) => layer.route?.path === "/api/assistant");
  route.route.stack.at(-1).handle(req, res);
  const timer = setTimeout(() => resolve({ testDeadlineExceeded: true }), 8000);
  try { const data = await response; assert.equal(data.testDeadlineExceeded, undefined); assert.equal(status, 200); return data; }
  finally { clearTimeout(timer); }
}

try {
  await request("Tell me a short productivity tip.");
  assert.deepEqual(calls, [GEMINI_RELEASE_ENV.PLANNER_FAST_MODEL]);
  const complex = "Analyze my whole week and recommend how to balance my courses.";
  mode = "stall-strong";
  const recovered = await request(complex);
  assert.deepEqual(calls, [GEMINI_RELEASE_ENV.PLANNER_STRONG_MODEL, GEMINI_RELEASE_ENV.PLANNER_FAST_MODEL]);
  assert.equal(signals[0].aborted, true);
  assert.equal(recovered.plannerMeta.model, GEMINI_RELEASE_ENV.PLANNER_FAST_MODEL);
  assert.deepEqual(recovered.changes, []);
  mode = "bad-json";
  const repaired = await request(complex);
  assert.equal(repaired.plannerMeta.model, GEMINI_RELEASE_ENV.PLANNER_FAST_MODEL);
  mode = "offline";
  const unavailable = await request(complex);
  assert.equal(unavailable.fallback, true);
  assert.deepEqual(unavailable.changes, []);
  assert.deepEqual(unavailable.appChanges, []);
  assert.deepEqual(calls, [GEMINI_RELEASE_ENV.PLANNER_STRONG_MODEL, GEMINI_RELEASE_ENV.PLANNER_FAST_MODEL,
    GEMINI_RELEASE_ENV.PLANNER_FALLBACK_MODEL]);
  console.log("AI routing endpoint self-test passed: simple/complex routes, stalled primary, malformed output, safe outage response.");
} finally { setAiGenerationForTest(); }
