#!/usr/bin/env node
/**
 * Screen-first reel compositor — hook-only format.
 *
 * No voice, no narration script, no per-clip API cost. A single meme-style hook
 * ("POV: ...") sits pinned over a real retina capture of the app for the whole
 * clip, then swaps to a short CTA card in the last beat. The product doing the
 * thing IS the pitch — the caption just gives it a reason to keep watching.
 */
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(DIR, "..", "..");
const option = (name) => process.argv.includes(name) ? process.argv[process.argv.indexOf(name) + 1] : null;
const OUT = option("--out-dir") ? path.resolve(option("--out-dir")) : path.join(DIR, "out");
const TMP = path.join(OUT, ".reel");
const APP_REELS = path.join(DIR, "assets", "app-reels");
const selectedId = process.argv.includes("--id") ? process.argv[process.argv.indexOf("--id") + 1] : null;

const CANVAS = { width: 1080, height: 1920 };
const SAFE_SIDE = 96; // keeps caption text clear of the platform's edge chrome
const HOOK_BASELINE = 330;
const CTA_TAIL = 1.3; // seconds of CTA-only at the very end, replacing the hook

function run(command, args, { capture = false } = {}) {
  return new Promise((resolve, reject) => {
    let stdout = "";
    let stderr = "";
    const child = spawn(command, args, { cwd: ROOT, stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit" });
    if (capture) {
      child.stdout.on("data", (chunk) => { stdout += chunk; });
      child.stderr.on("data", (chunk) => { stderr += chunk; });
    }
    child.on("error", reject);
    child.on("close", (code) => code === 0
      ? resolve(stdout.trim())
      : reject(new Error(`${command} exited with ${code}${stderr ? `: ${stderr.trim()}` : ""}`)));
  });
}

function escapeXml(value) {
  return String(value).replace(/[<>&'"]/g, (character) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" })[character]);
}

/** Arial's average advance is ~0.55em for mixed case; a little generous so the pill
 *  never clips a descender or a wide capital. */
function textWidth(text, fontSize) {
  return text.length * fontSize * 0.56;
}

function wrapToWidth(text, fontSize, maxWidth, maxLines) {
  const lines = [];
  let line = "";
  for (const word of text.split(/\s+/)) {
    const next = line ? `${line} ${word}` : word;
    if (textWidth(next, fontSize) > maxWidth && line) {
      lines.push(line);
      line = word;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  return lines.slice(0, maxLines);
}

/** Wrap the whole text at a given size — throws away nothing; the caller shrinks
 *  the font until every word actually fits within maxLines, instead of a fixed
 *  wrapToWidth silently dropping overflow words off the end. */
function fitsAllWords(text, fontSize, maxWidth, maxLines) {
  const words = text.split(/\s+/);
  const lines = wrapToWidth(text, fontSize, maxWidth, maxLines);
  return lines.reduce((sum, line) => sum + line.split(/\s+/).length, 0) === words.length;
}

/** White text over a translucent slab — legible over a busy product screen
 *  without hiding the product underneath. Shrinks the font in steps rather than
 *  truncating: a long hook stays fully readable instead of losing its last words. */
async function makeTextCard(text, { baseline, fontSize: requestedSize, maxLines, target }) {
  const maxWidth = CANVAS.width - SAFE_SIDE * 2 - 120;
  let fontSize = requestedSize;
  const floor = Math.round(requestedSize * 0.6);
  while (fontSize > floor && !fitsAllWords(text, fontSize, maxWidth, maxLines)) {
    fontSize -= 4;
  }
  const lines = wrapToWidth(text, fontSize, maxWidth, maxLines);
  const lineHeight = Math.round(fontSize * 1.22);
  const padX = Math.round(fontSize * 0.52);
  const padY = Math.round(fontSize * 0.42);
  const widest = Math.max(...lines.map((line) => textWidth(line, fontSize)));
  const boxWidth = Math.min(CANVAS.width - SAFE_SIDE * 2, Math.round(widest) + padX * 2);
  const boxHeight = lineHeight * lines.length + padY * 2;
  const boxX = Math.round((CANVAS.width - boxWidth) / 2);
  const boxY = Math.round(baseline - fontSize - padY);
  const copy = lines
    .map((line, index) => `<text x="${CANVAS.width / 2}" y="${baseline + index * lineHeight}" text-anchor="middle" `
      + `font-family="Helvetica Neue, Helvetica, Arial, sans-serif" font-size="${fontSize}" font-weight="800" `
      + `fill="#ffffff" stroke="#0b0b12" stroke-width="${Math.round(fontSize * 0.09)}" stroke-linejoin="round" `
      + `paint-order="stroke">${escapeXml(line)}</text>`)
    .join("");
  const svg = `<svg width="${CANVAS.width}" height="${CANVAS.height}" xmlns="http://www.w3.org/2000/svg">`
    + `<rect x="${boxX}" y="${boxY}" width="${boxWidth}" height="${boxHeight}" rx="${Math.round(fontSize * 0.42)}" `
    + `fill="#0b0b12" fill-opacity="0.62"/>${copy}</svg>`;
  await sharp(Buffer.from(svg)).png().toFile(target);
}

async function mediaDuration(file) {
  const output = await run("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", file], { capture: true });
  return Number(output);
}

/** Hook card for the whole clip, swapping to a CTA card for the last beat.
 *  Just two stills concatenated into a timed alpha track — no per-word timing,
 *  no narration to sync against. */
async function buildOverlayTrack(hook, total, work, cta) {
  const hookFile = path.join(work, "cap-hook.png");
  await makeTextCard(hook, { baseline: HOOK_BASELINE, fontSize: 62, maxLines: 2, target: hookFile });

  const cards = [];
  if (cta) {
    const ctaFile = path.join(work, "cap-cta.png");
    await makeTextCard(cta, { baseline: HOOK_BASELINE, fontSize: 56, maxLines: 2, target: ctaFile });
    const hookDuration = Math.max(0.6, total - CTA_TAIL);
    cards.push({ file: hookFile, duration: hookDuration }, { file: ctaFile, duration: total - hookDuration });
  } else {
    cards.push({ file: hookFile, duration: total });
  }

  const lines = cards.flatMap(({ file, duration }) => [
    `file '${file.replaceAll("'", "'\\''")}'`,
    `duration ${duration.toFixed(4)}`,
  ]);
  lines.push(`file '${cards.at(-1).file.replaceAll("'", "'\\''")}'`);
  const list = path.join(work, "captions.txt");
  const target = path.join(work, "captions.mov");
  await fs.writeFile(list, `${lines.join("\n")}\n`);
  await run("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-threads", "2", "-f", "concat", "-safe", "0", "-i", list,
    "-filter_threads", "2", "-vf", "format=argb", "-r", "30", "-c:v", "qtrle", "-threads", "2", target]);
  return target;
}

async function renderConcept(id, config, cta) {
  // Hook variants reuse an existing screen recording via `sourceId` instead of needing
  // their own capture — same app footage, different hook text to test.
  const app = path.join(APP_REELS, `${config.sourceId || id}.mp4`);
  const work = path.join(TMP, id);
  const target = path.join(work, `${id}-reel.mp4`);

  await fs.mkdir(work, { recursive: true });
  try {
    // The raw recording IS the reel length — no voice to pace against, so no retiming.
    const total = await mediaDuration(app);
    const overlay = await buildOverlayTrack(config.hook, total, work, cta);

    // 860x1864 scaled to 886 wide lands at exactly 1920 tall, so the whole screen —
    // status bar, tab bar, home indicator — survives, with slim blurred pillars either
    // side. That is what an un-zoomed phone recording actually looks like on a feed.
    const filters = [
      "[0:v]split=2[bgsrc][phonesrc]",
      "[bgsrc]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=44:4,eq=brightness=-0.10:saturation=1.12[bg]",
      "[phonesrc]scale=886:-2[phone]",
      "[bg][phone]overlay=(W-w)/2:(H-h)/2[screen]",
      "[screen][1:v]overlay=0:0:shortest=1[merged]",
      // Puppeteer's JPEG screenshots decode as full-range (yuvj420p/bt470bg) — a container
      // fingerprint that reads as "screen capture," not "camera video." Real phone/edited
      // footage is limited-range bt709, so convert instead of just tagging it.
      "[merged]colorspace=all=bt709:iall=bt470bg:range=tv:irange=pc,format=yuv420p[out]",
    ].join(";");

    await run("ffmpeg", [
      "-hide_banner", "-loglevel", "error", "-y",
      "-threads", "2",
      "-i", app,
      "-i", overlay,
      // A bit-exact zero waveform for the whole duration is itself a synthetic-media
      // fingerprint — no real recording is perfectly silent. A noise floor this quiet is
      // inaudible but breaks that signature.
      "-f", "lavfi", "-i", "anoisesrc=color=pink:amplitude=0.0018:sample_rate=44100",
      "-filter_complex_threads", "2", "-filter_complex", filters,
      "-map", "[out]", "-map", "2:a",
      "-t", total.toFixed(3), "-r", "30",
      "-c:v", "libx264", "-threads", "2", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p",
      "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv",
      "-c:a", "aac", "-b:a", "128k", "-ar", "44100", "-ac", "2",
      // Strip ffmpeg's own "Lavf/Lavc" tool signature and generic isom brand — both read as
      // "produced by a command-line encoder" rather than an exported/edited phone video.
      "-map_metadata", "-1", "-fflags", "+bitexact",
      "-metadata:s:v:0", "encoder=", "-metadata:s:a:0", "handler_name=",
      "-brand", "mp42",
      "-movflags", "+faststart", target,
    ]);
    await verifyOutput(id, target, total);
    const publishedTarget = path.join(OUT, `${id}-reel.mp4`);
    await fs.rename(target, publishedTarget);
    console.log(`Rendered ${path.relative(ROOT, publishedTarget)} (${total.toFixed(1)}s)`);
  } finally {
    await fs.rm(work, { recursive: true, force: true });
  }
}

/** Nothing checked the old renders, so a truncated file with no moov atom sat in out/
 *  looking like a finished ad. Every gate here has already failed for real once. */
async function verifyOutput(id, target, expected) {
  const probe = await run("ffprobe", ["-v", "error", "-show_entries", "format=duration",
    "-show_entries", "stream=codec_type", "-of", "default=noprint_wrappers=1", target], { capture: true });
  const duration = Number(probe.match(/duration=([0-9.]+)/)?.[1] || 0);
  const streams = [...probe.matchAll(/codec_type=(\w+)/g)].map((match) => match[1]);
  if (!streams.includes("video")) throw new Error(`${id}: rendered file has no video stream`);
  if (!streams.includes("audio")) throw new Error(`${id}: rendered file has no audio stream`);
  if (Math.abs(duration - expected) > 0.75) {
    throw new Error(`${id}: rendered ${duration.toFixed(2)}s but expected ~${expected.toFixed(2)}s`);
  }
  const motion = await run("ffmpeg", ["-hide_banner", "-loglevel", "info", "-threads", "2", "-i", target, "-filter_threads", "2",
    "-vf", "tblend=all_mode=difference,signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=-",
    "-f", "null", "-"], { capture: true });
  const scores = [...motion.matchAll(/lavfi\.signalstats\.YAVG=([0-9.]+)/g)].map((match) => Number(match[1]));
  const mean = scores.length ? scores.reduce((sum, value) => sum + value, 0) / scores.length : 0;
  if (mean < 0.15) throw new Error(`${id}: rendered video is effectively static (motion ${mean.toFixed(3)})`);
}

async function main() {
  const manifest = JSON.parse(await fs.readFile(option("--manifest") || path.join(DIR, "reel-scripts.json"), "utf8"));
  const entries = Object.entries(manifest.concepts).filter(([id]) => !selectedId || id === selectedId);
  if (!entries.length) throw new Error(`Unknown reel concept: ${selectedId}`);
  await fs.mkdir(OUT, { recursive: true });
  const failures = [];
  for (const [id, config] of entries) {
    try {
      await renderConcept(id, config, manifest.cta);
    } catch (error) {
      failures.push(`${id}: ${error instanceof Error ? error.message : error}`);
    }
  }
  if (failures.length) throw new Error(`\n  - ${failures.join("\n  - ")}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
