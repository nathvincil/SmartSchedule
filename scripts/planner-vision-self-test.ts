import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  PLANNER_VISION_LIMITS,
  plannerVisionFileKind,
  shouldReusePlannerVisionContext,
  validatePlannerVisionFiles,
} from "../src/lib/plannerVision";

process.env.PORT = "0";
process.env.ALLOW_UNAUTHENTICATED_API = "1";
const {
  createPlannerVisionSessionToken,
  plannerVisionMessageRequestsMutation,
  plannerVisionNeedsScheduleGrounding,
  plannerVisionSessionMatches,
  normalizePlannerVisionImage,
  repairAcademicGridFromImage,
} = await import("../server.ts");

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
assert.equal(validatePlannerVisionFiles(
  [{ ...image, size: PLANNER_VISION_LIMITS.maxFileBytes + 1 }],
  { allowLargeImagesForCompression: true },
).ok, true, "large phone photos should be allowed through to the client compressor");
assert.equal(validatePlannerVisionFiles(
  [{ name: "camera-photo.heic", type: "application/octet-stream", size: 8_000_000 }],
  { allowLargeImagesForCompression: true },
).ok, true, "HEIC files with generic picker MIME types should be recognized as images");
assert.equal(validatePlannerVisionFiles(
  [{ ...image, size: PLANNER_VISION_LIMITS.maxSourceImageBytes + 1 }],
  { allowLargeImagesForCompression: true },
).ok, false, "source photo decoding must stay memory-bounded");
assert.equal(validatePlannerVisionFiles(
  [{ name: "large.pdf", type: "application/pdf", size: PLANNER_VISION_LIMITS.maxFileBytes + 1 }],
  { allowLargeImagesForCompression: true },
).ok, false, "PDFs cannot bypass the upload limit");
assert.equal(validatePlannerVisionFiles([{ ...image, size: PLANNER_VISION_LIMITS.maxTotalBytes / 2 + 1 }, { ...pdf, size: PLANNER_VISION_LIMITS.maxTotalBytes / 2 + 1 }]).ok, false);
assert.equal(validatePlannerVisionFiles([{ name: "unsafe.exe", type: "application/octet-stream", size: 4 }]).ok, false);

assert.equal(shouldReusePlannerVisionContext("Look at the second image"), true);
assert.equal(shouldReusePlannerVisionContext("Add those too"), true);
assert.equal(shouldReusePlannerVisionContext("What does that screenshot say?"), true);
assert.equal(shouldReusePlannerVisionContext("Modify the address for Guy-Concordia station and add EV 2.301 in notes"), false);
assert.equal(shouldReusePlannerVisionContext("Move it to Tuesday"), false);

const uploadedImage = [{ originalname: image.name, mimetype: image.type, size: image.size }];
assert.equal(plannerVisionNeedsScheduleGrounding("Which class ends latest?", [], uploadedImage), true);
assert.equal(plannerVisionNeedsScheduleGrounding("Quel cours finit le plus tard?", [], uploadedImage), true);
assert.equal(plannerVisionNeedsScheduleGrounding("What does this receipt total?", [], uploadedImage), false);
assert.equal(plannerVisionNeedsScheduleGrounding(
  "What about the Tuesday one?",
  [{ role: "user", text: "Read this timetable" }],
  uploadedImage,
), true);
assert.equal(plannerVisionNeedsScheduleGrounding("Read this timetable", [], [{
  originalname: "notes.txt",
  mimetype: "text/plain",
  size: 100,
}]), false);
assert.equal(plannerVisionMessageRequestsMutation("Which class block ends latest?"), false);
assert.equal(plannerVisionMessageRequestsMutation("Do not change my calendar"), false);
assert.equal(plannerVisionMessageRequestsMutation("Block 2 PM to 4 PM for study"), true);
assert.equal(plannerVisionMessageRequestsMutation("Move the Tuesday class to Thursday"), true);

const academicImage = await readFile(new URL("../test-fixtures/import-screenshots/class-schedule-week-grid.png", import.meta.url));
const normalizedPhonePhoto = await normalizePlannerVisionImage({
  originalname: "phone-photo.png",
  mimetype: "application/octet-stream",
  buffer: academicImage,
});
assert.equal(normalizedPhonePhoto.subarray(0, 3).toString("hex"), "ffd8ff", "generic-MIME phone photos should be normalized to JPEG using their extension");
assert.ok(normalizedPhonePhoto.length > 0);
await assert.rejects(
  normalizePlannerVisionImage({ originalname: "broken.heic", mimetype: "application/octet-stream", buffer: Buffer.from("not an image") }),
  (error: any) => error?.code === "invalid_attachment",
  "unreadable photos should produce an explicit upload error instead of reaching the model",
);
const shiftedAcademicEvents = [
  ["MATH 205 LEC", "2026-06-22", "08:30", "09:45"],
  ["COEN 244 LEC", "2026-06-22", "13:00", "14:15"],
  ["COEN 212 LEC", "2026-06-23", "08:30", "09:45"],
  ["COEN 231 LEC", "2026-06-23", "14:30", "15:45"],
  ["ENCS 282 LEC", "2026-06-23", "17:30", "20:00"],
  ["MATH 205 LEC", "2026-06-24", "08:30", "09:45"],
  ["COEN 244 LEC", "2026-06-24", "13:00", "14:15"],
  ["COEN 212 LEC", "2026-06-25", "08:30", "09:45"],
  ["COEN 231 LEC", "2026-06-25", "14:30", "15:45"],
  ["ENCS 282 TUT", "2026-06-25", "17:30", "19:15"],
  ["MATH 205 TUT", "2026-06-26", "08:30", "09:45"],
  ["COEN 231 TUT", "2026-06-26", "10:00", "11:00"],
  ["COEN 212 TUT", "2026-06-26", "13:00", "14:45"],
  ["COEN 244 TUT", "2026-06-26", "16:00", "17:45"],
].map(([title, date, start, end]) => ({ title, date, start, end, confidence: 0.94 }));
const repairedAcademicEvents = await repairAcademicGridFromImage(
  academicImage,
  "image/png",
  shiftedAcademicEvents,
  "2026-06-25",
);
assert.equal(repairedAcademicEvents.length, 14);
assert.equal(repairedAcademicEvents.filter((event) => event.title === "MATH 205 LEC" && event.start === "08:45" && event.end === "10:00").length, 2);
assert.equal(repairedAcademicEvents.filter((event) => event.title === "ENCS 282 LEC" && event.start === "17:45" && event.end === "20:15").length, 1);

const croppedAcademicImage = await readFile(new URL("../test-fixtures/import-screenshots/academic-timetable-cropped-four-columns.jpeg", import.meta.url));
const croppedAcademicEvents = [
  ["COEN 311 LEC", "2026-07-06", "11:15", "13:45"],
  ["COEN 352 LEC", "2026-07-06", "14:15", "16:45"],
  ["COEN 311 TUT", "2026-07-06", "17:15", "18:45"],
  ["ENGR 213 TUT", "2026-07-07", "08:15", "09:45"],
  ["ENGR 213 LEC", "2026-07-07", "10:15", "12:45"],
  ["COEN 311 LEC", "2026-07-08", "11:15", "13:45"],
  ["COEN 352 LEC", "2026-07-08", "14:15", "16:45"],
  ["COEN 352 TUT", "2026-07-08", "17:15", "18:45"],
  ["ENGR 213 TUT", "2026-07-09", "08:15", "09:45"],
  ["ENGR 213 LEC", "2026-07-09", "10:15", "12:45"],
].map(([title, date, start, end]) => ({ title, date, start, end, confidence: 0.94 }));
const repairedCroppedAcademicEvents = await repairAcademicGridFromImage(
  croppedAcademicImage,
  "image/jpeg",
  croppedAcademicEvents,
  "2026-07-08",
  "07:00",
);
assert.equal(repairedCroppedAcademicEvents.length, 10);
assert.equal(repairedCroppedAcademicEvents.filter((event) => event.title === "ENGR 213 TUT" && event.start === "08:15" && event.end === "10:00").length, 2);
assert.equal(repairedCroppedAcademicEvents.filter((event) => event.title === "COEN 311 LEC" && event.start === "11:45" && event.end === "14:30").length, 2);
assert.equal(repairedCroppedAcademicEvents.filter((event) => event.title === "COEN 352 TUT" && event.start === "17:45" && event.end === "19:30").length, 1);

const fullAcademicImage = await readFile(new URL("../test-fixtures/import-screenshots/academic-timetable-full-labs.png", import.meta.url));
const fullAcademicEvents = [
  ["MATH 205 LEC", "2026-07-06", "08:00", "09:15"],
  ["COEN 244 LEC", "2026-07-06", "12:30", "13:45"],
  ["COEN 212 LAB", "2026-07-06", "17:00", "19:45"],
  ["COEN 212 LEC", "2026-07-07", "08:00", "09:15"],
  ["COEN 231 LEC", "2026-07-07", "14:00", "15:15"],
  ["ENCS 282 LEC", "2026-07-07", "17:00", "19:30"],
  ["MATH 205 LEC", "2026-07-08", "08:00", "09:15"],
  ["COEN 244 LEC", "2026-07-08", "12:30", "13:45"],
  ["COEN 212 LEC", "2026-07-09", "08:00", "09:15"],
  ["COEN 231 LEC", "2026-07-09", "14:00", "15:15"],
  ["ENCS 282 TUT", "2026-07-09", "17:00", "18:45"],
  ["MATH 205 TUT", "2026-07-10", "08:00", "09:15"],
  ["COEN 231 TUT", "2026-07-10", "09:30", "10:30"],
  ["COEN 212 TUT", "2026-07-10", "12:30", "14:15"],
  ["COEN 244 TUT", "2026-07-10", "15:30", "17:15"],
].map(([title, date, start, end]) => ({ title, date, start, end, confidence: 0.94 }));
const repairedFullAcademicEvents = await repairAcademicGridFromImage(
  fullAcademicImage,
  "image/png",
  fullAcademicEvents,
  "2026-07-08",
  "07:00",
);
assert.equal(repairedFullAcademicEvents.length, 15);
assert.equal(repairedFullAcademicEvents.filter((event) => event.title === "MATH 205 LEC" && event.start === "08:45" && event.end === "10:00").length, 2);
assert.equal(repairedFullAcademicEvents.filter((event) => event.title === "COEN 212 LAB" && event.start === "17:45" && event.end === "20:30").length, 1);

// A single misread start must not reorder identities across weekday columns.
// The old global start-time sort swapped Mon MATH with Tue COEN here.
const unevenClockReads = fullAcademicEvents.map(event => event.title === "COEN 212 LEC" && event.date === "2026-07-07"
  ? { ...event, start: "07:45" } : event);
const repairedUneven = await repairAcademicGridFromImage(fullAcademicImage, "image/png", unevenClockReads, "2026-07-08", "07:00");
assert.deepEqual(repairedUneven.map(event => `${event.date}|${event.title}`).sort(),
  fullAcademicEvents.map(event => `${event.date}|${event.title}`).sort());
assert.equal(repairedUneven.find(event => event.title === "MATH 205 LEC" && event.date === "2026-07-06")?.start, "08:45");
assert.equal(repairedUneven.find(event => event.title === "COEN 212 LEC" && event.date === "2026-07-07")?.start, "08:45");

const datedAcademicImage = await readFile(new URL("../test-fixtures/import-screenshots/academic-timetable-june-1-7-2026.png", import.meta.url));
const datedAcademicEvents = [
  ["COEN 311 LEC", "2026-06-01", "10:45", "13:30"],
  ["COEN 352 LEC", "2026-06-01", "13:45", "16:30"],
  ["COEN 311 TUT", "2026-06-01", "16:45", "18:30"],
  ["ENGR 213 TUT", "2026-06-02", "07:15", "09:00"],
  ["ENGR 213 LEC", "2026-06-02", "09:15", "12:00"],
  ["COEN 311 LEC", "2026-06-03", "10:45", "13:30"],
  ["COEN 352 LEC", "2026-06-03", "13:45", "16:30"],
  ["COEN 352 TUT", "2026-06-03", "16:45", "18:30"],
  ["ENGR 213 TUT", "2026-06-04", "07:15", "09:00"],
  ["ENGR 213 LEC", "2026-06-04", "09:15", "12:00"],
  ["COEN 311 LAB", "2026-06-05", "09:15", "12:00"],
].map(([title, date, start, end]) => ({ title, date, start, end, confidence: 0.94 }));
const repairedDatedAcademicEvents = await repairAcademicGridFromImage(
  datedAcademicImage,
  "image/png",
  datedAcademicEvents,
  "2026-06-25",
  "07:00",
);
assert.equal(repairedDatedAcademicEvents.length, 11);
assert.equal(repairedDatedAcademicEvents[0]?.date, "2026-06-01");
assert.equal(repairedDatedAcademicEvents.filter((event) => event.title === "ENGR 213 TUT" && event.start === "08:15" && event.end === "10:00").length, 2);
assert.equal(repairedDatedAcademicEvents.filter((event) => event.title === "COEN 311 LAB" && event.start === "10:15" && event.end === "13:00").length, 1);
assert.equal(repairedDatedAcademicEvents.filter((event) => event.title === "COEN 352 TUT" && event.start === "17:45" && event.end === "19:30").length, 1);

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
