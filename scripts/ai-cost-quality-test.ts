/** Opt-in real-provider replay. Isolated request identities bypass account writes;
 * PORT=0 disables the server listener (it is NOT itself a database-write guard).
 * Usage: AI_COST_QUALITY_LIVE=1 node --import tsx scripts/ai-cost-quality-test.ts baseline|candidate [fixture]
 * Inputs stay outside git; outputs go to ignored tmp/. No writes to user accounts. */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import path from "node:path";
import { Models } from "@google/genai";
import { observeAiTelemetry, withAiContext } from "../src/server/aiExecution";
import { GEMINI_RELEASE_ENV, resolveGeminiRuntimeConfig } from "../src/lib/geminiModelConfig";
import assert from "node:assert/strict";
if (process.env.AI_COST_QUALITY_LIVE !== "1") throw new Error("Set AI_COST_QUALITY_LIVE=1 to authorize billable model tests.");
process.env.PORT = "0";
if (process.env.FASTI_TEST_RELEASE_ROUTING === "1") Object.assign(process.env, GEMINI_RELEASE_ENV);
const variant = process.argv[2] || "candidate";
const filter = process.argv[3] || "";
const filters = filter.split(",").map(value => value.trim()).filter(Boolean);
const calls: any[] = [];
let fixtureName = "";
if (variant !== "baseline") observeAiTelemetry(event => {
  if (event.kind === "ai_usage") {
    const index = calls.findIndex(call => call.callId === event.callId);
    const call = { ...event, fixture: index >= 0 ? calls[index].fixture : fixtureName };
    if (index >= 0) calls[index] = call;
    else calls.push(call);
  }
});
const original = Models.prototype.generateContent;
if (variant === "baseline") Models.prototype.generateContent = async function(args: any) {
  const started = Date.now(); const fixture = fixtureName;
  try {
    const result = await original.call(this, args);
    calls.push({ fixture, model: args.model, ms: Date.now() - started, usage: result.usageMetadata, text: result.text });
    return result;
  } catch (error) { calls.push({ fixture, model: args.model, ms: Date.now() - started, error: String(error), usage: null }); throw error; }
};
const server = variant === "baseline" ? await import("../tmp/cost-quality-baseline.mjs") : await import("../server");
const uni = "/Users/nathvincil/Library/Mobile Documents/com~apple~CloudDocs";
const photos = "/private/var/folders/jm/3x2x_fg51nj7m5165s0d2lsc0000gn/T/TemporaryItems/com.apple.Photos.NSItemProvider";
function photo(name: string) {
  const ids: Record<string, string> = {
    "IMG_6842.png": "FF8A35E8-C9EF-473B-968D-40DB58AAFD30",
    "IMG_6644.png": "B05D7981-FDF4-4B09-B040-5500800E8964",
    "IMG_6643.png": "64DB5315-EB71-4762-8E67-1FE9D075D7C4",
    "IMG_6493.png": "09F0F4BC-A3A0-400B-8B7A-84B20F9BFBF5",
    "IMG_6319.png": "4BD2540F-991F-47DA-92D0-6C508E153B02",
    "Image 2026-08-25 at 12.36 PM.png": "AF9E0BC2-37DB-4226-A55D-3015BE9AE7A4",
  };
  return `${photos}/uuid=${ids[name]}&code=001&library=1&type=1&mode=1&loc=true&cap=true.png/${name}`;
}
const pdfs = [
  { name: "coen244", file: `${uni}/UNI_SEMESTER2/coen244-Course Outline-2026w_d894ea3a7d55e04b0b9ec442c5bdcecf.pdf`, course: "COEN 244 Winter 2026", today: "2026-01-12" },
  { name: "engr213", file: `${uni}/UNI_SEMESTER3/Engr213/Course Outline Summer 2026_51f91f233dc72a59c324f6979aa5af68.pdf`, course: "ENGR 213 Summer 2026", today: "2026-05-11" },
  { name: "engr233", file: `${uni}/UNI_SEMESTER4/ENGR233/Course Outline_ENGR 233_Fall2026_b878cf2a7e2a1476ad82c73600457a7c.pdf`, course: "ENGR 233 Fall 2026", today: "2026-09-11" },
];
const scheduleScreens = [
  { name: "schedule-grid-class-week", file: "class-schedule-week-grid.png", today: "2026-09-14" },
  { name: "schedule-grid-labs", file: "academic-timetable-full-labs.png", today: "2026-09-14" },
  { name: "schedule-calendar-july", file: "bx286-july-2026-full-selected-13.png", today: "2026-07-13" },
].map(sample => ({
  name: sample.name,
  route: "/api/extract",
  file: () => path.resolve("test-fixtures/import-screenshots", sample.file),
  mime: "image/png",
  body: { today: sample.today, text: "Import the visible class/work schedule exactly. Preserve each displayed date, title, start and end time; do not invent missing events." },
}));
const attachedSchedule = process.env.FASTI_TEST_SCHEDULE_IMAGE || path.resolve("test-fixtures/import-screenshots/bx286-september-2026-selected-21.png");
const fixtures: any[] = [
  ...["IMG_6842.png", "IMG_6644.png", "IMG_6643.png", "IMG_6493.png", "IMG_6319.png", "Image 2026-08-25 at 12.36 PM.png"].map(name => ({ name, route: "/api/extract", file: () => photo(name), mime: "image/png", body: { today: "2026-09-11", ...(!["IMG_6842.png", "IMG_6644.png", "Image 2026-08-25 at 12.36 PM.png"].includes(name) ? { text: "This is my August 2026 work schedule." } : {}) } })),
  ...scheduleScreens,
  ...(existsSync(attachedSchedule) ? [{ name: "attached-september-2026-work-calendar", route: "/api/extract", file: () => attachedSchedule, mime: "image/png", body: { today: "2026-09-21", text: "This is my September 2026 work schedule. Extract each visible event with its exact date and start/end times." } }] : []),
  ...(existsSync(attachedSchedule) ? [{ name: "planner-vision-september-calendar", route: "/api/assistant/vision", file: () => attachedSchedule, mime: "image/png", useFiles: true, body: { message: "What is the total number of work events, and what are the displayed hours on September 23 and September 25?", context: JSON.stringify({ today: "2026-09-21" }), history: "[]", allowEdits: false, allowAppChanges: false } }] : []),
  ...(existsSync(attachedSchedule) ? [{ name: "planner-vision-shift-preview", route: "/api/assistant/vision", file: () => attachedSchedule, mime: "image/png", useFiles: true, body: { message: "Add the BX286 work shift shown for September 23, 2026, from 2:00 PM to 9:15 PM. Return the proposed calendar change as a preview.", context: JSON.stringify({ today: "2026-09-21", events: [] }), history: "[]", allowEdits: true, allowAppChanges: false } }] : []),
  ...pdfs.map(p => ({ name: p.name, route: "/api/syllabus", file: () => p.file, mime: "application/pdf", body: { course: p.course, today: p.today } })),
  { name: "course-classification-engr233", route: "/api/course/classify", body: {
    code: "ENGR 233", name: "Applied Advanced Calculus",
    topics: ["Vector functions", "Limits and continuity", "Vector differentiation", "Vector integration"],
    syllabusText: "Advanced calculus topics include vector-valued functions, limits and continuity, derivatives and integrals of vector functions, tangent vectors, and arc length.",
  } },
  { name: "flashcards-vector", route: "/api/course/flashcards",
    sourceTextFile: `${uni}/UNI_SEMESTER4/ENGR233/Lecture 1 - Vector function (9.1)_8525c7625bcfa8a44fd29ca3ee436027.pdf`, body: {
    generationId: "qa-vector-v1", courseId: "qa-vector", courseCode: "ENGR 233", courseName: "Applied Advanced Calculus", subject: "mathematics", count: 15, today: "2026-09-11",
    topics: ["Vector functions", "Limits and continuity", "Vector differentiation", "Vector integration"],
  } },
];
const results: any[] = [];
mkdirSync("tmp/cost-quality", { recursive: true });
const reportPath = `tmp/cost-quality/${variant}-${new Date().toISOString().replace(/[:.]/g, "-")}-${process.pid}.json`;
const saveReport = () => writeFileSync(reportPath, JSON.stringify({ variant,
  modelRouting: resolveGeminiRuntimeConfig(process.env), results, calls }, null, 2));
console.log(`REPORT ${reportPath}`);
for (const fixture of fixtures.filter(f => !filters.length || filters.some(value => f.name.includes(value)))) {
  fixtureName = fixture.name;
  const filePath = fixture.file?.();
  if ((filePath && !existsSync(filePath)) || (fixture.sourceTextFile && !existsSync(fixture.sourceTextFile))) {
    results.push({ name: fixture.name, status: "skipped_fixture_missing" });
    console.log(`SKIP ${fixture.name}: source file unavailable`);
    continue;
  }
  const fileBuffer = filePath ? readFileSync(filePath) : undefined;
  const reqBody = { ...fixture.body };
  if (fixture.sourceTextFile) reqBody.sourceText = execFileSync("pdftotext", ["-layout", fixture.sourceTextFile, "-"], { encoding: "utf8" });
  const testQuotaKey = "isolated-cost-quality-test";
  const ssQuota = fixture.route === "/api/assistant/vision"
    ? { key: testQuotaKey, month: "2026-09", tier: "pro", limit: 100 }
    : undefined;
  if (fixture.route === "/api/assistant/vision" && fileBuffer && typeof server.createPlannerVisionSessionToken === "function") {
    const subject = createHash("sha256").update(testQuotaKey).digest("hex").slice(0, 24);
    const signature = createHash("sha256").update(fixture.mime).update("\0").update(fileBuffer).digest("hex");
    reqBody.visionSession = server.createPlannerVisionSessionToken(subject, [signature]);
  }
  const req: any = { body: reqBody, method: "POST", path: fixture.route, ip: "127.0.0.1",
    get: (key: string) => key === "x-ss-persona" ? "studentJob" : undefined,
    ssTrustedRequest: { tier: "pro", source: "override", subject: "isolated-cost-quality-test" },
    ...(ssQuota ? { ssQuota } : {}),
    ...(filePath && fileBuffer ? (() => {
      const file = { buffer: fileBuffer, mimetype: fixture.mime, originalname: path.basename(filePath), size: fileBuffer.byteLength };
      return fixture.useFiles ? { files: [file] } : { file };
    })() : {}) };
  const route = server.app._router.stack.find((layer: any) => layer.route?.path === fixture.route && layer.route?.methods?.post);
  let status = 200; let body: any;
  const res: any = { locals: {}, status: (code: number) => { status = code; return res; }, json: (value: any) => { body = value; return res; }, set: () => res };
  const start = Date.now();
  console.log(`START ${variant} ${fixture.name}`);
  await withAiContext(fixture.route, "isolated-cost-quality-test", () => route.route.stack.at(-1).handle(req, res));
  results.push({ name: fixture.name, status, ms: Date.now() - start,
    inputSha256: createHash("sha256").update(fileBuffer || reqBody.sourceText || JSON.stringify(reqBody)).digest("hex"), body });
  saveReport();
  console.log(`RESULT ${fixture.name}: status=${status} items=${body?.events?.length ?? body?.items?.length ?? body?.flashcards?.length} calls=${calls.filter(c => c.fixture === fixture.name).length}`);
  assert.equal(status, 200, `${fixture.name}: unexpected response; see ${reportPath}`);
  if (fixture.name === "schedule-grid-labs" || fixture.name === "schedule-grid-class-week") {
    const expected = [
      [14,"MATH 205 LEC","08:45","10:00"], [14,"COEN 244 LEC","13:15","14:30"],
      [15,"COEN 212 LEC","08:45","10:00"], [15,"COEN 231 LEC","14:45","16:00"], [15,"ENCS 282 LEC","17:45","20:15"],
      [16,"MATH 205 LEC","08:45","10:00"], [16,"COEN 244 LEC","13:15","14:30"],
      [17,"COEN 212 LEC","08:45","10:00"], [17,"COEN 231 LEC","14:45","16:00"], [17,"ENCS 282 TUT","17:45","19:30"],
      [18,"MATH 205 TUT","08:45","10:00"], [18,"COEN 231 TUT","10:15","11:15"],
      [18,"COEN 212 TUT","13:15","15:00"], [18,"COEN 244 TUT","16:15","18:00"],
      ...(fixture.name === "schedule-grid-labs" ? [[14,"COEN 212 LAB","17:45","20:30"]] : []),
    ].map(([day,title,start,end]) => `2026-09-${day}|${title}|${start}|${end}`).sort();
    assert.deepEqual(body.events.map((event: any) => `${event.date}|${event.title}|${event.start}|${event.end}`).sort(), expected);
  }
  if (fixture.name === "attached-september-2026-work-calendar") {
    const expected = [
      [3,"09:45","19:00"], [4,"13:00","21:15"], [5,"11:00","18:30"], [6,"11:00","18:00"],
      [10,"18:00","21:00"], [11,"13:45","21:00"], [12,"09:45","19:15"], [13,"10:45","17:30"],
      [14,"13:30","19:30"], [16,"14:00","21:00"], [18,"18:45","21:15"], [19,"09:45","18:15"],
      [20,"10:45","18:15"], [21,"13:30","19:15"], [23,"14:00","21:15"], [25,"14:00","21:15"],
      [26,"09:45","19:15"], [27,"10:45","18:15"], [28,"10:00","19:15"],
    ].map(([day, start, end]) => `2026-09-${String(day).padStart(2, "0")}|${start}|${end}`).sort();
    assert.deepEqual(body.events.map((event: any) => `${event.date}|${event.start}|${event.end}`).sort(), expected);
    assert.ok(body.events.every((event: any) => event.title === "BX286" && event.category === "work"));
  }
  if (fixture.name === "planner-vision-shift-preview") {
    assert.equal(body.changes?.length, 1);
    assert.equal(body.changes[0].op, "add");
    assert.equal(body.changes[0].event.date, "2026-09-23");
    assert.equal(body.changes[0].event.start, "14:00");
    assert.equal(body.changes[0].event.end, "21:15");
  }
  if (variant === "candidate" && fixture.route !== "/api/syllabus" && fixture.route !== "/api/assistant/vision") {
    const before = calls.length; const first = JSON.stringify(body);
    await route.route.stack.at(-1).handle(req, res);
    console.log(`REPLAY ${fixture.name}: extraCalls=${calls.length - before} identical=${JSON.stringify(body) === first}`);
    assert.equal(calls.length, before, "replay should not bill a second generation");
    assert.equal(JSON.stringify(body), first);
  }
}
// Baseline hedges may still be running after their response: observe their usage too.
if (variant === "baseline") await new Promise(resolve => setTimeout(resolve, 45_000));
saveReport();
