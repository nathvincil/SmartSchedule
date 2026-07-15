import { Capacitor } from "@capacitor/core";
import { Clipboard } from "@capacitor/clipboard";

export type ClipboardCopyMethod = "native" | "modern" | "legacy";

type ClipboardEnvironment = {
  nativeWrite?: ((value: string) => Promise<void>) | null;
  clipboard?: Pick<Clipboard, "writeText"> | null;
  document?: Document | null;
};

function defaultClipboard(): Pick<Clipboard, "writeText"> | null {
  if (typeof navigator === "undefined") return null;
  return navigator.clipboard || null;
}

function defaultDocument(): Document | null {
  return typeof document === "undefined" ? null : document;
}

function legacyCopy(text: string, doc: Document): boolean {
  if (!doc.body) return false;
  const textarea = doc.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "");
  textarea.setAttribute("aria-hidden", "true");
  textarea.style.position = "fixed";
  textarea.style.left = "-9999px";
  textarea.style.top = "0";
  textarea.style.opacity = "0";
  textarea.style.pointerEvents = "none";

  const activeElement = typeof HTMLElement !== "undefined" && doc.activeElement instanceof HTMLElement ? doc.activeElement : null;
  const selection = doc.getSelection?.();
  const priorRange = selection && selection.rangeCount > 0 ? selection.getRangeAt(0) : null;
  doc.body.appendChild(textarea);
  try {
    textarea.focus({ preventScroll: true });
    textarea.select();
    textarea.setSelectionRange(0, textarea.value.length);
    return doc.execCommand("copy");
  } finally {
    textarea.remove();
    if (selection && priorRange) {
      selection.removeAllRanges();
      selection.addRange(priorRange);
    }
    activeElement?.focus({ preventScroll: true });
  }
}

/**
 * Copy text inside a direct user gesture. Safari/Capacitor can expose the
 * modern Clipboard API and still deny the write, so keep a browser-native
 * textarea fallback instead of reporting a false success.
 */
export async function copyTextToClipboard(text: string, environment: ClipboardEnvironment = {}): Promise<ClipboardCopyMethod> {
  const value = String(text || "").trim();
  if (!value) throw new Error("clipboard_empty");

  const nativeWrite = environment.nativeWrite === undefined
    ? (Capacitor.isNativePlatform() ? (copy: string) => Clipboard.write({ string: copy }) : null)
    : environment.nativeWrite;
  if (nativeWrite) {
    try {
      await nativeWrite(value);
      return "native";
    } catch {
      // Fall through for a partially initialized native bridge.
    }
  }

  const clipboard = environment.clipboard === undefined ? defaultClipboard() : environment.clipboard;
  if (clipboard?.writeText) {
    try {
      await clipboard.writeText(value);
      return "modern";
    } catch {
      // iOS WKWebView may expose navigator.clipboard but deny the write.
    }
  }

  const doc = environment.document === undefined ? defaultDocument() : environment.document;
  if (doc && legacyCopy(value, doc)) return "legacy";
  throw new Error("clipboard_unavailable");
}
