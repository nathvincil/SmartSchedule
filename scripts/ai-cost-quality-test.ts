/** Opt-in real-provider replay. PORT=0 guarantees no production database writes.
 * Usage: AI_COST_QUALITY_LIVE=1 node --import tsx scripts/ai-cost-quality-test.ts baseline|candidate [fixture]
 * Inputs stay outside git; outputs go to ignored tmp/. No writes to user accounts. */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { Models } from "@google/genai";
import { observeAiTelemetry, withAiContext } from "../src/server/aiExecution";
if (process.env.AI_COST_QUALITY_LIVE !== "1") throw new Error("Set AI_COST_QUALITY_LIVE=1 to authorize billable model tests.");
process.env.PORT = "0";
const variant = process.argv[2] || "candidate";
const filter = process.argv[3] || "";
const calls: any[] = [];
let fixtureName = "";
if (variant !== "baseline") observeAiTelemetry(event => {
  if (event.kind === "ai_usage") {
    const index = calls.findIndex(call => call.callId === event.callId);
    const call = { ...event, fixture: fixtureName };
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
const fixtures: any[] = [
  ...["IMG_6842.png", "IMG_6644.png", "IMG_6643.png", "IMG_6493.png", "IMG_6319.png", "Image 2026-08-25 at 12.36 PM.png"].map(name => ({ name, route: "/api/extract", file: () => photo(name), mime: "image/png", body: { today: "2026-09-11", ...(!["IMG_6842.png", "IMG_6644.png", "Image 2026-08-25 at 12.36 PM.png"].includes(name) ? { text: "This is my August 2026 work schedule." } : {}) } })),
  ...pdfs.map(p => ({ name: p.name, route: "/api/syllabus", file: () => p.file, mime: "application/pdf", body: { course: p.course, today: p.today } })),
  { name: "flashcards-vector", route: "/api/course/flashcards", body: {
    generationId: "qa-vector-v1", courseId: "qa-vector", courseCode: "ENGR 233", courseName: "Applied Advanced Calculus", subject: "mathematics", count: 15, today: "2026-09-11",
    sourceText: execFileSync("pdftotext", ["-layout", `${uni}/UNI_SEMESTER4/ENGR233/Lecture 1 - Vector function (9.1)_8525c7625bcfa8a44fd29ca3ee436027.pdf`, "-"], { encoding: "utf8" }),
    topics: ["Vector functions", "Limits and continuity", "Vector differentiation", "Vector integration"],
  } },
];
const results: any[] = [];
mkdirSync("tmp/cost-quality", { recursive: true });
for (const fixture of fixtures.filter(f => !filter || f.name.includes(filter))) {
  fixtureName = fixture.name;
  const filePath = fixture.file?.();
  const req: any = { body: fixture.body, method: "POST", path: fixture.route, ip: "127.0.0.1",
    get: (key: string) => key === "x-ss-persona" ? "studentJob" : undefined,
    ssTrustedRequest: { tier: "pro", source: "override", subject: "isolated-cost-quality-test" },
    ...(filePath ? { file: { buffer: readFileSync(filePath), mimetype: fixture.mime, originalname: path.basename(filePath) } } : {}) };
  const route = server.app._router.stack.find((layer: any) => layer.route?.path === fixture.route && layer.route?.methods?.post);
  let status = 200; let body: any;
  const res: any = { locals: {}, status: (code: number) => { status = code; return res; }, json: (value: any) => { body = value; return res; }, set: () => res };
  const start = Date.now();
  console.log(`START ${variant} ${fixture.name}`);
  await withAiContext(fixture.route, "isolated-cost-quality-test", () => route.route.stack.at(-1).handle(req, res));
  results.push({ name: fixture.name, status, ms: Date.now() - start, body });
  writeFileSync(`tmp/cost-quality/${variant}-${filter || "all"}.json`, JSON.stringify({ variant, results, calls }, null, 2));
  console.log(`RESULT ${fixture.name}: status=${status} items=${body?.events?.length ?? body?.items?.length ?? body?.flashcards?.length} calls=${calls.filter(c => c.fixture === fixture.name).length}`);
  if (variant === "candidate" && fixture.route !== "/api/syllabus") {
    const before = calls.length; const first = JSON.stringify(body);
    await route.route.stack.at(-1).handle(req, res);
    console.log(`REPLAY ${fixture.name}: extraCalls=${calls.length - before} identical=${JSON.stringify(body) === first}`);
  }
}
// Baseline hedges may still be running after their response: observe their usage too.
if (variant === "baseline") await new Promise(resolve => setTimeout(resolve, 45_000));
writeFileSync(`tmp/cost-quality/${variant}-${filter || "all"}.json`, JSON.stringify({ variant, results, calls }, null, 2));
