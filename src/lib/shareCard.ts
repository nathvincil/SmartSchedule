/**
 * Render a branded, shareable image of a stat card (Wrapped slide / weekly recap) and hand it to
 * the OS share sheet. This is an acquisition loop: every shared card carries the Fasti mark + URL,
 * and the whole thing is inherently TikTok/IG-able.
 *
 * Deliberately dependency-free: draws with the Canvas 2D API and shares via the Web Share API,
 * so it works in iOS WKWebView / Android WebView and the browser, and degrades to a download +
 * copied link where file-sharing isn't supported. (No native plugin → the build stays green.)
 */

import { copyTextToClipboard } from "./clipboard";

export interface ShareCardContent {
  kicker: string; // small label, e.g. "Time on the calendar"
  big: string;    // hero stat, e.g. "1,240h"
  sub: string;    // one-line context
}

const FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
const BRAND = "getfasti.com";

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = w;
    } else {
      line = test;
    }
  }
  if (line) lines.push(line);
  return lines;
}

/** Draw the card to a PNG blob. Returns null if canvas isn't available. */
export async function renderShareCard(c: ShareCardContent): Promise<Blob | null> {
  if (typeof document === "undefined") return null;
  const W = 1080, H = 1350, cx = W / 2;
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  // Brand gradient background.
  const g = ctx.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, "#7c5cff");
  g.addColorStop(1, "#18e0c8");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  // Soft dark vignette at the base for legibility of the footer.
  const v = ctx.createLinearGradient(0, H * 0.6, 0, H);
  v.addColorStop(0, "rgba(0,0,0,0)");
  v.addColorStop(1, "rgba(0,0,0,0.28)");
  ctx.fillStyle = v;
  ctx.fillRect(0, 0, W, H);

  ctx.textAlign = "center";

  // Kicker.
  ctx.fillStyle = "rgba(255,255,255,0.82)";
  ctx.font = `700 40px ${FONT}`;
  ctx.fillText(c.kicker.toUpperCase().slice(0, 32), cx, 470);

  // Hero stat — scale font down if it's long so it never overflows.
  ctx.fillStyle = "#ffffff";
  let bigSize = 200;
  ctx.font = `800 ${bigSize}px ${FONT}`;
  while (ctx.measureText(c.big).width > W - 160 && bigSize > 80) {
    bigSize -= 8;
    ctx.font = `800 ${bigSize}px ${FONT}`;
  }
  ctx.fillText(c.big, cx, 620);

  // Sub (wrapped, up to 4 lines).
  ctx.fillStyle = "rgba(255,255,255,0.92)";
  ctx.font = `400 44px ${FONT}`;
  const lines = wrapLines(ctx, c.sub, W - 200).slice(0, 4);
  lines.forEach((ln, i) => ctx.fillText(ln, cx, 740 + i * 60));

  // Brand footer.
  ctx.fillStyle = "#ffffff";
  ctx.font = `800 64px ${FONT}`;
  ctx.fillText("Fasti", cx, H - 200);
  ctx.fillStyle = "rgba(255,255,255,0.85)";
  ctx.font = `500 36px ${FONT}`;
  ctx.fillText(`Snap your timetable · ${BRAND}`, cx, H - 140);

  return await new Promise<Blob | null>((resolve) => canvas.toBlob((b) => resolve(b), "image/png"));
}

export type ShareResult = "shared" | "downloaded" | "unsupported";

/** Render + share the card. Tries native file share, then link share, then download + copy link. */
export async function shareCard(c: ShareCardContent, shareText: string, url = `https://${BRAND}`): Promise<ShareResult> {
  const blob = await renderShareCard(c);
  if (!blob) return "unsupported";
  const file = new File([blob], "fasti.png", { type: "image/png" });
  const nav = navigator as Navigator & { canShare?: (d: unknown) => boolean; share?: (d: unknown) => Promise<void> };

  // 1) Share the image itself (best — lands straight in TikTok/IG/Messages).
  try {
    if (nav.canShare?.({ files: [file] }) && nav.share) {
      await nav.share({ files: [file], text: shareText });
      return "shared";
    }
  } catch (err) {
    if ((err as DOMException)?.name === "AbortError") return "shared"; // user dismissed; not a failure
  }
  // 2) Share just text + link.
  try {
    if (nav.share) {
      await nav.share({ text: shareText, url });
      return "shared";
    }
  } catch (err) {
    if ((err as DOMException)?.name === "AbortError") return "shared";
  }
  // 3) Fallback: download the image and copy the link so the user can post manually.
  try {
    const dl = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = dl;
    a.download = "fasti.png";
    a.click();
    setTimeout(() => URL.revokeObjectURL(dl), 4000);
    await copyTextToClipboard(url);
    return "downloaded";
  } catch {
    return "unsupported";
  }
}
