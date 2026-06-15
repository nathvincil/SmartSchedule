import type { SchedEvent } from "./types";

/** System-generated commute buffer blocks — exclude from tight-transition / buffer loops. */
export function isBufferEvent(e: Pick<SchedEvent, "title" | "notes">): boolean {
  const title = e.title.trim().toLowerCase();
  if (title.startsWith("prep buffer for")) return true;
  if (/\bbuffer\b/.test(title) && (title.includes("prep") || title.includes("commute") || title.includes("travel"))) return true;
  if ((e.notes || "").includes("Added from first-week commute loop")) return true;
  return false;
}

export function bufferTitleFor(eventTitle: string): string {
  return `Prep buffer for ${eventTitle}`;
}
