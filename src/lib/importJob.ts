import type { Category, ExtractedEvent, Recurrence } from "./types";

export type ImportKind = "schedule" | "syllabus";
export type ImportVariation = "a" | "b" | "c";

export function defaultImportRecurrence(category: Category, kind: ImportKind): Recurrence {
  return category === "school" && kind === "schedule" ? "weekly" : "none";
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
  dismissed?: boolean; // notification deactivated — no longer shown in the floating badge
}

/** A Course Hub syllabus read that runs in the background so the user can keep
 *  using (or leave) the app while the AI extracts course items. Results are
 *  written straight into courseItems; this just tracks progress for the indicator. */
export interface CourseImportJob {
  id: string;
  courseId: string;
  courseLabel: string;
  status: "reading" | "done" | "error";
  count?: number; // course items found on success
  createdAt: number;
  dismissed?: boolean;
}
