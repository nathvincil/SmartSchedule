import type { BackgroundImportInput } from "./importJob";

type Source = { source: "file"; file: File } | { source: "text"; text: string };

function hex(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * Fingerprint the exact source plus import options. Reuse is deliberately
 * limited to an identical local request, so a changed period/category/label
 * can never silently inherit another import's transformed dates.
 */
export async function importFingerprint(input: Source & Omit<BackgroundImportInput, "source">): Promise<string | null> {
  try {
    const bytes = input.source === "file"
      ? await input.file.arrayBuffer()
      : new TextEncoder().encode(input.text).buffer;
    if (!bytes.byteLength || !globalThis.crypto?.subtle) return null;
    const sourceHash = hex(await globalThis.crypto.subtle.digest("SHA-256", bytes));
    const options = JSON.stringify({
      sourceHash,
      label: input.label,
      category: input.category,
      recurrence: input.recurrence,
      startDate: input.startDate || "",
      endDate: input.endDate || "",
      indefinite: !!input.indefinite,
      kind: input.kind,
      variation: input.variation,
      reminderLeadMinutes: input.reminderLeadMinutes ?? null,
      parentImportId: input.parentImportId || "",
      rotationWeeks: input.rotationWeeks || null,
      rotationCount: input.rotationCount || null,
    });
    return hex(await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(options)));
  } catch {
    // Fingerprinting is an optimization only; an unavailable crypto API must
    // never block a normal import.
    return null;
  }
}
