export const PLANNER_VISION_LIMITS = {
  maxFiles: 4,
  maxFileBytes: 6 * 1024 * 1024,
  maxTotalBytes: 16 * 1024 * 1024,
  maxTextBytesPerFile: 80 * 1024,
} as const;

export type PlannerVisionFileLike = {
  name?: string;
  type?: string;
  size?: number;
};

export type PlannerVisionFileKind = "image" | "pdf" | "text";

const TEXT_EXTENSIONS = new Set(["txt", "csv", "ics", "md", "markdown"]);

export function plannerVisionFileKind(file: PlannerVisionFileLike): PlannerVisionFileKind | null {
  const type = String(file.type || "").toLowerCase().trim();
  const name = String(file.name || "").toLowerCase().trim();
  const extension = name.includes(".") ? name.split(".").pop() || "" : "";
  if (type.startsWith("image/")) return "image";
  if (type === "application/pdf" || extension === "pdf") return "pdf";
  if (type.startsWith("text/") || type === "application/json" || TEXT_EXTENSIONS.has(extension)) return "text";
  return null;
}

export function validatePlannerVisionFiles(files: PlannerVisionFileLike[]): { ok: true } | { ok: false; message: string } {
  if (!files.length) return { ok: false, message: "Choose at least one image, PDF, or text file." };
  if (files.length > PLANNER_VISION_LIMITS.maxFiles) {
    return { ok: false, message: `You can attach up to ${PLANNER_VISION_LIMITS.maxFiles} files at once.` };
  }
  let total = 0;
  for (const file of files) {
    const size = Math.max(0, Number(file.size) || 0);
    if (!plannerVisionFileKind(file)) {
      return { ok: false, message: "Attach images, PDFs, or text-based schedule files only." };
    }
    if (size > PLANNER_VISION_LIMITS.maxFileBytes) {
      return { ok: false, message: "Each attachment must be 6 MB or smaller." };
    }
    total += size;
  }
  if (total > PLANNER_VISION_LIMITS.maxTotalBytes) {
    return { ok: false, message: "The selected attachments must total 16 MB or less." };
  }
  return { ok: true };
}
