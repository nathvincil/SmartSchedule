import assert from "node:assert/strict";
import {
  PLANNER_VISION_LIMITS,
  plannerVisionFileKind,
  validatePlannerVisionFiles,
} from "../src/lib/plannerVision";

process.env.PORT = "0";
process.env.ALLOW_UNAUTHENTICATED_API = "1";
const { createPlannerVisionSessionToken, plannerVisionSessionMatches } = await import("../server.ts");

const image = { name: "schedule.png", type: "image/png", size: 400_000 };
const pdf = { name: "course.pdf", type: "application/pdf", size: 1_200_000 };
const calendar = { name: "classes.ics", type: "application/octet-stream", size: 3_000 };

assert.equal(plannerVisionFileKind(image), "image");
assert.equal(plannerVisionFileKind(pdf), "pdf");
assert.equal(plannerVisionFileKind(calendar), "text");
assert.equal(validatePlannerVisionFiles([image, pdf, calendar]).ok, true);
assert.equal(validatePlannerVisionFiles([]).ok, false);
assert.equal(validatePlannerVisionFiles(Array.from({ length: PLANNER_VISION_LIMITS.maxFiles + 1 }, () => image)).ok, false);
assert.equal(validatePlannerVisionFiles([{ ...image, size: PLANNER_VISION_LIMITS.maxFileBytes + 1 }]).ok, false);
assert.equal(validatePlannerVisionFiles([{ ...image, size: PLANNER_VISION_LIMITS.maxTotalBytes / 2 + 1 }, { ...pdf, size: PLANNER_VISION_LIMITS.maxTotalBytes / 2 + 1 }]).ok, false);
assert.equal(validatePlannerVisionFiles([{ name: "unsafe.exe", type: "application/octet-stream", size: 4 }]).ok, false);

const subject = "user-quota-hash";
const signatures = ["image-a", "document-b"];
const now = Date.UTC(2026, 6, 13, 12, 0, 0);
const token = createPlannerVisionSessionToken(subject, signatures, now);
assert.equal(plannerVisionSessionMatches(token, subject, signatures, now + 1), true);
assert.equal(plannerVisionSessionMatches(token, subject, [...signatures].reverse(), now + 1), true);
assert.equal(plannerVisionSessionMatches(token, "another-user", signatures, now + 1), false);
assert.equal(plannerVisionSessionMatches(token, subject, ["image-a", "different-file"], now + 1), false);
assert.equal(plannerVisionSessionMatches(token, subject, signatures, now + 25 * 60 * 60 * 1000), false);

console.log("planner vision self-test: passed");
process.exit(0);
