// Client-side image downscale + re-encode before upload.
//
// Phone photos of a schedule/syllabus are commonly 3–8 MB (12 MP). Uploading those
// raw is the single biggest reason imports "take forever" on mobile networks. We
// downscale to a legible long edge and re-encode as JPEG, which typically shrinks
// the payload 10–20× while keeping dense timetable text readable for extraction.
//
// Everything here fails *open*: any unsupported type, decode failure, or non-DOM
// environment returns the original file unchanged so an import never breaks because
// compression couldn't run.

// Longest edge after downscale. 1600px keeps small cells in a weekly grid readable
// for the vision model while still collapsing a 4032×3024 photo dramatically.
const MAX_EDGE = 1600;
const JPEG_QUALITY = 0.72;
// Below this there's nothing meaningful to save; skip the work.
const MIN_BYTES_TO_COMPRESS = 600 * 1024;

type Drawable = { source: CanvasImageSource; width: number; height: number; cleanup: () => void };

async function loadDrawable(file: File): Promise<Drawable | null> {
  // Prefer createImageBitmap: off-main-thread decode, no object-URL juggling.
  if (typeof createImageBitmap === "function") {
    try {
      const bmp = await createImageBitmap(file);
      if (bmp.width && bmp.height) return { source: bmp, width: bmp.width, height: bmp.height, cleanup: () => bmp.close?.() };
      bmp.close?.();
    } catch {
      /* fall back to <img> — e.g. HEIC that WKWebView can render but not bitmap-decode */
    }
  }
  if (typeof document === "undefined" || typeof URL === "undefined" || !URL.createObjectURL) return null;
  const url = URL.createObjectURL(file);
  const img = await new Promise<HTMLImageElement | null>((resolve) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => resolve(null);
    el.src = url;
  });
  if (!img || !img.naturalWidth || !img.naturalHeight) {
    URL.revokeObjectURL(url);
    return null;
  }
  return { source: img, width: img.naturalWidth, height: img.naturalHeight, cleanup: () => URL.revokeObjectURL(url) };
}

/**
 * Returns a downscaled JPEG copy of an image file, or the original file unchanged
 * when it isn't a compressible image, is already small, can't be decoded, or the
 * re-encode wouldn't be smaller. Never throws.
 */
export async function compressImageForUpload(file: File): Promise<File> {
  try {
    if (!file) return file;
    const type = typeof file.type === "string" ? file.type : "";
    const name = typeof file.name === "string" ? file.name.toLowerCase() : "";
    // iPhone photos are HEIC/HEIF and sometimes arrive with an empty/odd MIME type from the
    // file picker. Treat them as images by extension too so the biggest uploads still get
    // downscaled and re-encoded to JPEG (which also sidesteps HEIC compatibility downstream).
    const isHeic = type === "image/heic" || type === "image/heif" || /\.(heic|heif)$/.test(name);
    if (!type.startsWith("image/") && !isHeic) return file;
    if (type === "image/gif") return file; // could be animated — leave alone
    if (file.size <= MIN_BYTES_TO_COMPRESS) return file;
    if (typeof document === "undefined") return file; // node/self-test — no-op

    const drawable = await loadDrawable(file);
    if (!drawable) return file;
    try {
      const { source, width, height } = drawable;
      const scale = Math.min(1, MAX_EDGE / Math.max(width, height));
      const w = Math.max(1, Math.round(width * scale));
      const h = Math.max(1, Math.round(height * scale));
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) return file;
      ctx.drawImage(source, 0, 0, w, h);
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), "image/jpeg", JPEG_QUALITY)
      );
      if (!blob || blob.size >= file.size) return file; // no real gain → keep original
      const base = (file.name || "upload").replace(/\.[^./\\]+$/, "") || "upload";
      return new File([blob], `${base}.jpg`, { type: "image/jpeg" });
    } finally {
      drawable.cleanup();
    }
  } catch {
    return file;
  }
}
