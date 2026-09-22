import { readFileSync } from "node:fs";
import { summarizeAiUsage } from "../src/server/aiUsageSummary";

// Read-only: accepts a local NDJSON log or a gcloud Logging JSON array on stdin.
const raw = readFileSync(process.argv[2] || 0, "utf8");
let events: Record<string, any>[];
if (raw.trimStart().startsWith("[")) events = JSON.parse(raw);
else events = raw.split("\n").flatMap(line => {
  try { return [JSON.parse(line)]; } catch { return []; }
});
console.log(JSON.stringify(summarizeAiUsage(events), null, 2));
