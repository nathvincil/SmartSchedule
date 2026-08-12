#!/usr/bin/env node
import fs from "node:fs/promises";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  APP_DEVICES,
  APP_URL,
  SCENES,
  baseState,
  installRequestStubs,
  launchBrowser,
  sleep,
  startVite,
} from "../capture.mjs";

const DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(DIR, "..", "..");
const OUT = path.join(DIR, "assets", "app-reels");
const TMP = path.join(DIR, "out", ".recording");
const selectedId = process.argv.includes("--id") ? process.argv[process.argv.indexOf("--id") + 1] : null;

// A recording that never visibly changes is worse than no recording — it renders a
// frozen "ad" that reads as broken. Measured as mean inter-frame pixel difference,
// so a smooth scroll counts as motion (scene-score only detects hard cuts, which is
// why a scroll-only flow used to score ~0 and look "frozen" to the old check).
const MIN_MOTION_SCORE = 0.15;
const TARGET_FPS = 30;
// CDP screencast always returns CSS-pixel frames (430x932) no matter the device
// scale factor, which is what made every reel a soft 2.5x upscale. page.screenshot
// does honour DPR: 2 gives 860x1864 at ~8fps, which is ~1:1 for the final render.
// DPR 3 is sharper still but collapses to ~3fps, too slow to capture interaction.
const CAPTURE_DPR = 2;

// Each flow should land around 9-12s of real interaction so the compositor has room
// for a hook beat, the payoff, and a breath at the end. `hold` buys a beat on a
// moment worth reading; a wall of back-to-back taps is unreadable at scroll speed.
// Each flow is a deliberate TWO-BEAT structure, because the compositor uniformly
// time-stretches the whole recording to fill the reel and the host narrates in two
// ~8s halves. So beat 1 (the SETUP the first narration line describes) must occupy
// roughly the first half of the raw footage, and beat 2 (the PAYOFF the second line
// describes) the second half, ending on a settled "here it is" frame. Keep the two
// beats close to equal in raw duration or the words drift off what's on screen.
const FLOWS = [
  // The `hold` right after a tab tap is a spinner-clear beat: these marketing scenes show
  // a brief loading spinner when a tab first opens, so we dwell there until the real
  // content renders before moving on (otherwise the stretched footage can land a blank
  // loading frame under a spoken line). Beat 1 is kept to ~46-50% of the raw timeline so
  // the screen switch lands on the ~8s audio boundary between the two narration halves.
  //
  // No narration to pace against anymore (hook-only format), so this now plays the
  // FULL story instead of jumping straight to a finished state: the ready import →
  // open its review sheet (shows the "source photo" thumbnail + the events Fasti
  // actually extracted from it, each with a confidence score) → confirm them onto the
  // calendar → the payoff, the built week.
  { id: "syllabus-to-calendar", scene: "import", actions: [
    { hold: 1200 }, { tap: ["Preview & edit"] }, { hold: 1800 }, { scroll: 220 }, { hold: 1600 },
    { tap: ["event(s)"] }, { hold: 1500 },
    { tap: ["Calendar"] }, { hold: 900 }, { tap: ["Week"] }, { hold: 1400 }, { scroll: 320 }, { hold: 1300 },
  ] },
  // Beat 1: the Today dashboard — classes, shifts, tasks stacked together ("you only need one").
  // Beat 2: Calendar → Week → Money — the one week view, then the money ("even your money").
  { id: "college-planner", scene: "today", actions: [
    { hold: 900 }, { scroll: 340 }, { hold: 900 }, { scroll: 300 }, { hold: 1000 }, { scroll: -200 }, { hold: 700 },
    { tap: ["Calendar"] }, { hold: 1000 }, { tap: ["Week"] }, { hold: 1300 }, { tap: ["Money"] }, { hold: 1300 },
  ] },
  // Beat 1: scroll to the top of the thread — the actual request typed to the planner,
  // then its reply — before Beat 2 shows the change card ("hate planning your study time?").
  // Beat 3: the "Added by Planner" change with a "Rewind this change" control ("nothing sticks until you approve").
  { id: "study-planner", scene: "planner-update", actions: [
    { scroll: -700 }, { hold: 1400 }, { scroll: -700 }, { hold: 1600 },
    { scroll: 320 }, { hold: 1200 }, { tap: ["Before"] }, { hold: 1400 },
    { tap: ["After"] }, { hold: 1800 }, { scroll: 280 }, { hold: 1000 }, { hold: 1400 },
  ] },
  // Beat 1: Courses → MATH 240 → the assignment list ("a due-date list never tells you when to start").
  // Beat 2: back to Calendar — the assignment sitting inside the real week ("right beside your week").
  // Rebalanced: the Calendar payoff used to get only ~22% of the timeline (it landed at the
  // very tail, after the part-2 line), so beat 1's mid scrolls are cut to give Calendar ~50%.
  { id: "assignment-tracker", scene: "courses", actions: [
    { hold: 500 }, { tap: ["Workspace", "Courses"] }, { hold: 1500 }, { tap: ["MATH 240"] }, { hold: 1600 },
    { tap: ["Calendar"] }, { hold: 1200 }, { hold: 1600 }, { scroll: 300 }, { hold: 1300 },
  ] },
  // The full real story instead of jumping straight to an abstract share sheet:
  // find the actual CHEM 101 Lab event on the calendar → open it → Share event →
  // pick Samira → confirm → then the real payoff, Samira's chat where she already
  // knows you're both free right after lab.
  { id: "classmate-sharing", scene: "calendar", actions: [
    { hold: 900 }, { scroll: 460 }, { hold: 1200 }, { tap: ["CHEM 101 Lab"] }, { hold: 1500 },
    { tap: ["Share event"] }, { hold: 1300 }, { tap: ["Samira Patel"] }, { hold: 1300 },
    // Samira already has an existing share in the demo data, so this reads "Update
    // share" (adding one more event to it) rather than "Create share" — both labels
    // covered so this keeps working if the demo seed ever changes.
    { tap: ["Update share", "Create share"] }, { hold: 1400 },
    // Confirming closes the ShareScopeSheet itself, but EventDetailSheet (CHEM 101 Lab)
    // is still open underneath and covers the tab bar — one Escape per remaining sheet.
    { key: "Escape" }, { hold: 400 }, { key: "Escape" }, { hold: 400 },
    { tap: ["People"] }, { hold: 900 }, { tap: ["Samira Patel", "Samira"] }, { hold: 1200 },
    { tap: ["Message"] }, { hold: 2200 },
  ] },
  // Beat 1: Money — the pay-in vs going-out summary ("if you work while in school").
  // Beat 2: the itemized period breakdown ("totals your pay, right next to what's going out").
  { id: "shift-money", scene: "money", actions: [
    { hold: 600 }, { tap: ["Money"] }, { hold: 1200 }, { scroll: 320 }, { hold: 1500 },
    { tap: ["Bi-weekly"] }, { hold: 1300 }, { scroll: 360 }, { hold: 1000 }, { scroll: 260 }, { hold: 1300 },
  ] },
  // Same real depth as syllabus-to-calendar: open the review sheet, see what got
  // extracted, confirm it — then the payoff, a whole semester already running.
  { id: "semester-reset", scene: "import", actions: [
    { hold: 1200 }, { tap: ["Preview & edit"] }, { hold: 1800 }, { scroll: 220 }, { hold: 1600 },
    { tap: ["event(s)"] }, { hold: 1500 },
    { tap: ["Calendar"] }, { hold: 900 }, { tap: ["Week"] }, { hold: 1500 }, { scroll: 320 }, { hold: 1200 },
  ] },
  // Beat 1: the current semester's courses (Fall 2026) — open the picker, switch to last
  // term (Winter 2026) — STAT 250 is still there, untouched, exactly as left ("your whole
  // degree, not just this term"). Beat 2: switch back to Fall 2026 — the current semester
  // reappears unchanged ("switch back anytime").
  // Targets the picker by its aria-label (not the visible term text alone), because a course
  // card's own text also contains the term name — see CourseHubScreen.tsx's TermPicker for
  // why the label was added.
  { id: "multi-semester", scene: "workspace-semesters", actions: [
    { hold: 500 }, { tap: ["Workspace", "Courses"] }, { hold: 1200 },
    { tap: ["Semester: Fall 2026"] }, { hold: 900 },
    { tap: ["Winter 2026"] }, { hold: 1700 }, { scroll: 200 }, { hold: 1500 },
    { tap: ["Semester: Winter 2026"] }, { hold: 900 },
    { tap: ["Fall 2026"] }, { hold: 1600 }, { scroll: 200 }, { hold: 1400 },
  ] },
];

function shell(command, commandArgs, { capture = false } = {}) {
  return new Promise((resolve, reject) => {
    let stdout = "";
    let stderr = "";
    const child = spawn(command, commandArgs, { cwd: ROOT, stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit" });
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

/** The captured viewport is a browser, so it has none of the chrome that makes a clip
 *  read as "a screen recording from someone's phone". The app already reserves
 *  --safe-top / --safe-bottom, so a real-looking status bar and home indicator drop
 *  straight into that reserved band and scale with the device pixel ratio. */
async function addDeviceChrome(page, device) {
  await page.addStyleTag({ content: `
    #fasti-status-bar {
      position: fixed; z-index: 2147483646; inset: 0 0 auto 0; height: ${device.safeTop}px;
      display: flex; align-items: flex-end; justify-content: space-between;
      padding: 0 30px 7px; pointer-events: none; color: var(--text, #16161e);
      font: 600 15px/1 -apple-system, BlinkMacSystemFont, "SF Pro Text", "Helvetica Neue", Arial, sans-serif;
      letter-spacing: 0.2px;
    }
    #fasti-status-bar .status-right { display: flex; align-items: center; gap: 6px; }
    #fasti-home-indicator {
      position: fixed; z-index: 2147483646; left: 50%; bottom: 8px; width: 140px; height: 5px;
      margin-left: -70px; border-radius: 99px; background: currentColor; opacity: .32;
      color: var(--text, #16161e); pointer-events: none;
    }
  ` });
  await page.evaluate((safeTop) => {
    const bar = document.createElement("div");
    bar.id = "fasti-status-bar";
    // Static 9:41 — the same convention Apple uses in every marketing shot, so the
    // clip never advertises the hour it happened to be recorded.
    bar.innerHTML = `
      <span>9:41</span>
      <span class="status-right">
        <svg width="18" height="12" viewBox="0 0 18 12" fill="currentColor" aria-hidden="true">
          <rect x="0" y="8" width="3" height="4" rx="1"/><rect x="5" y="5.5" width="3" height="6.5" rx="1"/>
          <rect x="10" y="3" width="3" height="9" rx="1"/><rect x="15" y="0.5" width="3" height="11.5" rx="1"/>
        </svg>
        <svg width="16" height="12" viewBox="0 0 16 12" fill="currentColor" aria-hidden="true">
          <path d="M8 10.6 6.1 8.7a2.7 2.7 0 0 1 3.8 0L8 10.6Zm0-4.2a5.2 5.2 0 0 0-3.7 1.5L2.9 6.5a7.2 7.2 0 0 1 10.2 0l-1.4 1.4A5.2 5.2 0 0 0 8 6.4Zm0-4a9.2 9.2 0 0 0-6.5 2.7L0 3.6a11.2 11.2 0 0 1 16 0l-1.5 1.5A9.2 9.2 0 0 0 8 2.4Z"/>
        </svg>
        <svg width="25" height="12" viewBox="0 0 25 12" aria-hidden="true">
          <rect x="0.5" y="0.5" width="21" height="11" rx="3.2" fill="none" stroke="currentColor" stroke-opacity=".38"/>
          <rect x="2" y="2" width="15" height="8" rx="1.9" fill="currentColor"/>
          <path d="M23 4.2v3.6a2 2 0 0 0 0-3.6Z" fill="currentColor" fill-opacity=".38"/>
        </svg>
      </span>`;
    bar.style.height = `${safeTop}px`;
    document.body.appendChild(bar);
    const indicator = document.createElement("div");
    indicator.id = "fasti-home-indicator";
    document.body.appendChild(indicator);
  }, device.safeTop);
}

async function addTouchIndicator(page) {
  // Deliberately subtle: iOS screen recordings do not draw touches, so a loud
  // tutorial pointer is an instant "this is a promo" tell. This reads as a light
  // press highlight while still showing the viewer where the tap landed.
  await page.addStyleTag({ content: `
    #fasti-demo-pointer {
      position: fixed; z-index: 2147483645; left: 0; top: 0; width: 26px; height: 26px;
      margin: -13px 0 0 -13px; border-radius: 50%;
      background: rgba(16,16,24,.16); box-shadow: 0 0 0 1px rgba(16,16,24,.10);
      pointer-events: none; opacity: 0; transform: translate3d(215px,466px,0) scale(1);
      transition: transform 260ms cubic-bezier(.2,.8,.2,1), opacity 150ms ease;
    }
    #fasti-demo-pointer.visible { opacity: 1; }
    #fasti-demo-pointer.tap { animation: fasti-demo-tap 380ms ease-out; }
    @keyframes fasti-demo-tap {
      0% { transform: var(--pointer-position) scale(1); opacity: .95; }
      45% { transform: var(--pointer-position) scale(.66); opacity: .7; }
      100% { transform: var(--pointer-position) scale(1.5); opacity: 0; }
    }
  ` });
  await page.evaluate(() => {
    const pointer = document.createElement("div");
    pointer.id = "fasti-demo-pointer";
    document.body.appendChild(pointer);
  });
}

// Tags the matched control with a marker attribute (so tapControl can re-find and
// DOM-click the exact same element) and returns its on-screen center for the pointer
// visual. Returns null when nothing matches.
async function controlCenter(page, labels) {
  return page.evaluate((targets) => {
    const norm = (value) => String(value || "").replace(/\s+/g, " ").trim().toLowerCase();
    const controls = Array.from(document.querySelectorAll("button,[role='button'],a,[aria-label],[data-tour],[data-event-card-id]"))
      .filter((element) => {
        const box = element.getBoundingClientRect();
        const style = window.getComputedStyle(element);
        return box.width > 0 && box.height > 0 && style.visibility !== "hidden" && style.display !== "none";
      });
    for (const target of targets) {
      const wanted = norm(target);
      const match = controls.find((element) => norm(element.getAttribute("aria-label")) === wanted)
        || controls.find((element) => norm(element.getAttribute("data-tour")) === wanted)
        || controls.find((element) => norm(element.textContent) === wanted)
        || controls.find((element) => norm(element.textContent).includes(wanted));
      if (match) {
        document.querySelectorAll("[data-fasti-tap]").forEach((el) => el.removeAttribute("data-fasti-tap"));
        match.setAttribute("data-fasti-tap", "1");
        const box = match.getBoundingClientRect();
        return { x: box.left + box.width / 2, y: box.top + box.height / 2, label: target, debugHtml: JSON.stringify(match.textContent).slice(0, 300) };
      }
    }
    return null;
  }, labels);
}

async function tapControl(page, labels, report) {
  const point = await controlCenter(page, labels);
  if (process.env.TAP_DEBUG) console.log(`  tap ${labels.join("/")} -> ${point ? `(${Math.round(point.x)},${Math.round(point.y)}) ${point.debugHtml}` : "MISS"}`);
  if (!point) {
    report.missed.push(labels.join(" / "));
    await sleep(320);
    return false;
  }
  await page.evaluate(({ x, y }) => {
    const pointer = document.querySelector("#fasti-demo-pointer");
    const position = `translate3d(${x}px,${y}px,0)`;
    pointer.style.setProperty("--pointer-position", position);
    pointer.style.transform = position;
    pointer.classList.add("visible");
  }, point);
  await sleep(320);
  await page.evaluate(() => {
    const pointer = document.querySelector("#fasti-demo-pointer");
    pointer.classList.remove("tap");
    void pointer.offsetWidth;
    pointer.classList.add("tap");
  });
  // DOM-click the exact matched element rather than a computed coordinate. A
  // coordinate click missed the bottom-nav buttons by a few px (safe-area inset made
  // the computed center land on the dock container's padding), so nothing navigated.
  const clicked = await page.evaluate(() => {
    const el = document.querySelector("[data-fasti-tap]");
    if (!el) return false;
    el.click();
    return true;
  });
  if (!clicked) { report.missed.push(labels.join(" / ")); await sleep(320); return false; }
  await sleep(720);
  return true;
}

/** The chat/planner screens scroll inside their own container, not `.app-main-scroll`,
 *  which is why the study-planner flow used to record a completely frozen screen.
 *  Pick whichever visible element actually has overflow to give. */
async function scrollApp(page, delta, report) {
  const scrolled = await page.evaluate((amount) => {
    const candidates = Array.from(document.querySelectorAll("div,main,section,ul"))
      .filter((element) => {
        const style = window.getComputedStyle(element);
        const scrollable = /(auto|scroll)/.test(`${style.overflowY}${style.overflow}`);
        return scrollable && element.scrollHeight - element.clientHeight > 40 && element.clientHeight > 200;
      })
      .sort((a, b) => (b.scrollHeight - b.clientHeight) - (a.scrollHeight - a.clientHeight));
    const target = candidates[0]
      || document.querySelector(".app-main-scroll")
      || document.scrollingElement;
    if (!target) return false;
    const before = target.scrollTop;
    target.scrollBy({ top: amount, left: 0, behavior: "smooth" });
    return { before, room: target.scrollHeight - target.clientHeight };
  }, delta);
  if (!scrolled) report.missed.push(`scroll ${delta}`);
  await sleep(860);
}

/** Screenshot loop running concurrently with the interaction script. Each frame is
 *  stamped with the real wall-clock time it was taken, so the encoder can reproduce
 *  the true pace instead of assuming a fixed rate the capture never achieved. */
function startFrameCapture(page, directory) {
  const frames = [];
  const state = { stop: false };
  const started = Date.now();
  const loop = (async () => {
    let index = 0;
    while (!state.stop) {
      let shot;
      try {
        shot = await page.screenshot({ type: "jpeg", quality: 92 });
      } catch {
        break; // page closed underneath us
      }
      const timestamp = (Date.now() - started) / 1000;
      const file = path.join(directory, `frame-${String(index++).padStart(5, "0")}.jpg`);
      frames.push({ file, timestamp });
      await fs.writeFile(file, Buffer.from(shot));
    }
  })();
  return {
    frames,
    async stop() {
      state.stop = true;
      await loop;
    },
  };
}

/** Real capture timestamps → a concat list with real per-frame durations, then
 *  motion-compensated interpolation up to 30fps. The capture rate (~8fps at retina)
 *  is honest but choppy on its own; `minterpolate` synthesizes the in-between frames
 *  so scrolling reads as smooth without faking the pace. */
async function encodeFrames(frames, directory, target) {
  if (frames.length < 8) throw new Error(`only ${frames.length} frames captured`);
  const lines = [];
  for (const [position, frame] of frames.entries()) {
    const next = frames[position + 1];
    const duration = next
      ? Math.max(1 / 60, Math.min(1.5, next.timestamp - frame.timestamp))
      : 1 / TARGET_FPS;
    lines.push(`file '${frame.file.replaceAll("'", "'\\''")}'`, `duration ${duration.toFixed(5)}`);
  }
  lines.push(`file '${frames.at(-1).file.replaceAll("'", "'\\''")}'`);
  const list = path.join(directory, "frames.txt");
  await fs.writeFile(list, `${lines.join("\n")}\n`);
  await shell("ffmpeg", [
    "-hide_banner", "-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", list,
    "-vf", `minterpolate=fps=${TARGET_FPS}:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1,format=yuv420p`,
    "-an", "-c:v", "libx264", "-preset", "slow", "-crf", "17", "-movflags", "+faststart", target,
  ]);
}

/** Mean inter-frame pixel difference. Scene-score only fires on hard cuts, so a
 *  scroll-only flow scored ~0 there and passed as "fine" while rendering frozen. */
async function motionScore(file) {
  const output = await shell("ffmpeg", [
    "-hide_banner", "-loglevel", "info", "-i", file,
    "-vf", "tblend=all_mode=difference,signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=-",
    "-f", "null", "-",
  ], { capture: true });
  const scores = [...output.matchAll(/lavfi\.signalstats\.YAVG=([0-9.]+)/g)].map((match) => Number(match[1]));
  if (!scores.length) return 0;
  return scores.reduce((sum, value) => sum + value, 0) / scores.length;
}

async function recordFlow(browser, flow) {
  const scene = SCENES.find((candidate) => candidate.id === flow.scene);
  if (!scene) throw new Error(`Missing marketing scene: ${flow.scene}`);
  const directory = path.join(TMP, flow.id);
  await fs.rm(directory, { recursive: true, force: true });
  await fs.mkdir(directory, { recursive: true });
  const page = await browser.newPage();
  const device = APP_DEVICES.iphone;
  await page.setViewport({
    width: device.width,
    height: device.height,
    deviceScaleFactor: CAPTURE_DPR,
    isMobile: true,
    hasTouch: true,
  });
  await installRequestStubs(page);
  await page.evaluateOnNewDocument((persisted) => {
    window.localStorage.clear();
    window.localStorage.setItem("smartschedule-v1", JSON.stringify({ state: persisted, version: 0 }));
  }, baseState(scene));
  await page.goto(`${APP_URL}/?marketingScene=${scene.id}&platform=iphone`, { waitUntil: "networkidle0" });
  await page.addStyleTag({ content: `
    :root { --safe-top: ${device.safeTop}px !important; --safe-bottom: ${device.safeBottom}px !important; --app-shell-max: 100vw !important; }
    #root { max-width: none !important; width: 100vw !important; }
    * { caret-color: transparent !important; }
  ` });
  await page.evaluate(() => document.fonts?.ready);
  // Pre-warm every lazy tab chunk BEFORE capture starts. The screens are
  // React.lazy(() => import("./screens/X")), so the first visit to a tab otherwise renders
  // the <Suspense> spinner (AppLoading) while Vite transforms and serves the chunk — the
  // reel then captures that as a blank loading frame mid-flow. Importing the same dev-server
  // URLs up front puts every screen in the module cache, so the recorded tab taps land on
  // rendered content instantly instead of a spinner. Best-effort: a missed preload just
  // falls back to the old behaviour for that one screen.
  await page.evaluate(async () => {
    const mods = [
      "/src/screens/HomeScreen.tsx", "/src/screens/CalendarScreen.tsx",
      "/src/screens/CourseHubScreen.tsx", "/src/screens/MoneyScreen.tsx",
      "/src/screens/PeopleScreen.tsx", "/src/screens/AssistantScreen.tsx",
      "/src/screens/ImportScreen.tsx",
    ];
    await Promise.all(mods.map((m) => import(/* @vite-ignore */ m).catch(() => {})));
  });
  await sleep(450);
  await addDeviceChrome(page, device);
  await addTouchIndicator(page);
  await sleep(800);

  const report = { missed: [] };
  const cast = startFrameCapture(page, directory);
  await sleep(700);
  let debugStep = 0;
  for (const action of flow.actions) {
    if (action.tap) await tapControl(page, action.tap, report);
    if (action.scroll) await scrollApp(page, action.scroll, report);
    if (action.hold) await sleep(action.hold);
    if (process.env.DEBUG_SHOT) {
      debugStep += 1;
      await page.screenshot({ path: path.join(process.env.DEBUG_SHOT, `${String(debugStep).padStart(2, "0")}.png`) }).catch(() => {});
    }
    // Sheets close on Escape (see ui.tsx's Sheet keydown handler) — the backdrop itself
    // is a plain unlabeled div, so this is the only way to dismiss one without a named
    // close control to tap.
    if (action.key) { await page.keyboard.press(action.key); await sleep(260); }
  }
  await sleep(520);
  await cast.stop();
  await page.close();

  const target = path.join(OUT, `${flow.id}.mp4`);
  await fs.mkdir(OUT, { recursive: true });
  await encodeFrames(cast.frames, directory, target);

  const motion = await motionScore(target);
  const duration = Number(await shell("ffprobe", [
    "-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", target,
  ], { capture: true }));
  if (motion < MIN_MOTION_SCORE) {
    throw new Error(`${flow.id}: capture is effectively frozen (motion ${motion.toFixed(4)} < ${MIN_MOTION_SCORE}). `
      + `Missed interactions: ${report.missed.length ? report.missed.join(", ") : "none"}.`);
  }
  const missedNote = report.missed.length ? ` · missed: ${report.missed.join(", ")}` : "";
  console.log(`Recorded ${flow.id}: ${cast.frames.length} frames · ${duration.toFixed(1)}s · motion ${motion.toFixed(4)}${missedNote}`);
}

async function main() {
  const flows = selectedId ? FLOWS.filter((flow) => flow.id === selectedId) : FLOWS;
  if (!flows.length) throw new Error(`Unknown creator flow: ${selectedId}`);
  const server = await startVite();
  const browser = await launchBrowser();
  const failures = [];
  try {
    for (const flow of flows) {
      try {
        await recordFlow(browser, flow);
      } catch (error) {
        failures.push(error instanceof Error ? error.message : String(error));
      }
    }
  } finally {
    await browser.close();
    if (server) server.kill("SIGTERM");
  }
  if (failures.length) throw new Error(`\n  - ${failures.join("\n  - ")}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
