import type { Category, ExtractedEvent, Recurrence } from "./types";
import type { FlashcardFocus } from "./flashcards";
import dayjs from "dayjs";

export type ImportKind = "schedule" | "syllabus";
export type ImportVariation = "a" | "b" | "c";

export function defaultImportRecurrence(category: Category, kind: ImportKind): Recurrence {
  return category === "school" && kind === "schedule" ? "weekly" : "none";
}

export function defaultImportPeriod(startDate = dayjs().format("YYYY-MM-DD")) {
  return {
    startDate,
    endDate: dayjs(startDate).add(4, "month").format("YYYY-MM-DD"),
    indefinite: false,
  };
}

function validDate(value?: string): value is string {
  return !!value && /^\d{4}-\d{2}-\d{2}$/.test(value) && dayjs(value).isValid() && dayjs(value).format("YYYY-MM-DD") === value;
}

/** Anchor an extracted recurring item inside the selected schedule period while preserving
 * its weekday/day-of-month. Rotation offsets are applied to the period start, so B/C
 * schedules keep their phase instead of collapsing onto A. */
export function alignImportDateToPeriod(
  sourceDate: string,
  recurrence: Recurrence,
  startDate?: string,
  offsetDays = 0,
): string {
  if (recurrence === "none" || !validDate(sourceDate) || !validDate(startDate)) return sourceDate;
  const source = dayjs(sourceDate);
  const start = dayjs(startDate).add(Math.max(0, offsetDays), "day");
  if (recurrence === "daily") return start.format("YYYY-MM-DD");
  if (recurrence === "weekly" || recurrence === "biweekly") {
    const weekdayOffset = (source.day() - start.day() + 7) % 7;
    return start.add(weekdayOffset, "day").format("YYYY-MM-DD");
  }
  if (recurrence === "monthly") {
    let candidate = start.date(Math.min(source.date(), start.daysInMonth()));
    if (candidate.isBefore(start, "day")) {
      const next = start.add(1, "month");
      candidate = next.date(Math.min(source.date(), next.daysInMonth()));
    }
    return candidate.format("YYYY-MM-DD");
  }
  let candidate = start.month(source.month()).date(1);
  candidate = candidate.date(Math.min(source.date(), candidate.daysInMonth()));
  if (candidate.isBefore(start, "day")) {
    candidate = candidate.add(1, "year").month(source.month()).date(1);
    candidate = candidate.date(Math.min(source.date(), candidate.daysInMonth()));
  }
  return candidate.format("YYYY-MM-DD");
}

export function importRecurrenceEnd(
  input: Pick<BackgroundImportInput, "category" | "recurrence" | "endDate" | "indefinite">,
  eventDate: string,
): string | undefined {
  if (!input.recurrence || input.recurrence === "none" || input.indefinite) return undefined;
  if (validDate(input.endDate)) return input.endDate;
  // Backward compatibility for imports created before schedule periods were persisted.
  if (input.category !== "school") return undefined;
  const date = dayjs(eventDate);
  const month = date.month();
  const endMonth = month <= 3 ? 3 : month <= 7 ? 7 : 11;
  return date.month(endMonth).endOf("month").format("YYYY-MM-DD");
}

export function importPeriodError(input: Pick<BackgroundImportInput, "recurrence" | "startDate" | "endDate" | "indefinite">): "start" | "end" | "order" | null {
  if (input.recurrence === "none") return null;
  if (!validDate(input.startDate)) return "start";
  if (input.indefinite) return null;
  if (!validDate(input.endDate)) return "end";
  return dayjs(input.endDate).isBefore(dayjs(input.startDate), "day") ? "order" : null;
}

export interface BackgroundImportInput {
  label: string;
  category: Category;
  source: "file" | "text";
  recurrence: Recurrence;
  startDate?: string;
  endDate?: string;
  indefinite?: boolean;
  kind: ImportKind;
  variation: ImportVariation;
  reminderLeadMinutes?: number | null;
  // Rotation metadata when this import is part of an A/B(/C) alternating set:
  parentImportId?: string;        // first import in the rotation (A) — present on B and C
  rotationWeeks?: 1 | 2;          // how many weeks each schedule lasts before rotating
  rotationCount?: 2 | 3;          // total schedules in the rotation (A+B = 2, A+B+C = 3)
}

export type BackgroundImportJob =
  | { status: "idle" }
  | ({ status: "uploading" } & BackgroundImportInput)
  | ({ status: "ready"; results: (ExtractedEvent & { _selected: boolean })[] } & Omit<BackgroundImportInput, "source">)
  | ({ status: "error"; messageKey: string } & BackgroundImportInput);

export type ImportJobStatus = "uploading" | "ready" | "error";

/** Descriptive fields chosen in the import wizard (no transient source/file). */
export type ImportJobMeta = {
  label: string;
  category: Category;
  source?: "file" | "text";
  recurrence: Recurrence;
  startDate?: string;
  endDate?: string;
  indefinite?: boolean;
  kind: ImportKind;
  variation: ImportVariation;
  reminderLeadMinutes?: number | null;
  parentImportId?: string;
  rotationWeeks?: 1 | 2;
  rotationCount?: 2 | 3;
  resumable?: boolean;
  sourceFingerprint?: string;
  serverJobId?: string;
  attempts?: number;
  lastStartedAt?: number;
};

/**
 * A persisted import. Lives in the store so it survives navigation / relaunch
 * and can be reviewed, accepted, deactivated (badge hidden) or deleted from the
 * Import page — independent of the transient compose-a-new-import wizard.
 */
export interface ImportJob extends ImportJobMeta {
  id: string;
  createdAt: number;
  status: ImportJobStatus;
  results?: (ExtractedEvent & { _selected: boolean })[];
  messageKey?: string;
  accepted?: boolean; // events applied to the calendar
  addedCount?: number; // how many events were added on accept
  updateTargetId?: string;
  updatedCount?: number;
  dismissed?: boolean; // notification deactivated — no longer shown in the floating badge
}

/** A Course Hub syllabus read that runs in the background so the user can keep
 *  using (or leave) the app while the AI extracts course items. Results are
 *  written straight into courseItems; this just tracks progress for the indicator. */
export interface CourseImportJob {
  id: string;
  courseId: string;
  sourceId?: string;
  courseLabel: string;
  status: "reading" | "done" | "error";
  count?: number; // course items found on success
  createdAt: number;
  dismissed?: boolean;
}

/** A flashcard request that keeps running while the student moves around the
 *  app. This state is deliberately transient: an app reload or force-quit must
 *  never revive a request whose browser/native process was interrupted. */
export interface FlashcardGenerationJob {
  id: string;
  courseId: string;
  sourceId?: string;
  courseLabel: string;
  requestedCount: number;
  scope?: FlashcardFocus;
  status: "generating" | "done" | "error";
  count?: number;
  createdAt: number;
  startedAt?: number;
  attempts?: number;
  lastError?: string;
  dismissed?: boolean;
}
