import { build } from "vite";
import react from "@vitejs/plugin-react";
import puppeteer from "puppeteer";
import { cp, mkdir, readFile, writeFile, readdir, realpath } from "node:fs/promises";
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import path from "node:path";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const repo = process.cwd();
const artifactRoot = process.env.FASTI_PERF_ROOT || "/tmp/fasti-performance-ab";
const [command, before, after, mode] = process.argv.slice(2);
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const debug = (...args) => { if (process.env.FASTI_PERF_DEBUG) console.log(...args); };
if (command === "suite") {
  const cases = before === "individual" ? [
    ["baseline", "candidate-1", "rail"], ["candidate-1", "candidate-2", "home"],
    ["candidate-2", "candidate-3", "persistence"], ["candidate-3", "candidate-4", "duplicates"],
    ["candidate-4", "candidate-5", "courses"], ["candidate-5", "candidate-6", "badges"], ["candidate-6", "candidate-7", "app"],
  ] : ["rail", "home", "persistence", "duplicates", "badges", "app"].map((mode) => ["baseline", "retained", mode]);
  for (const args of cases) await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [fileURLToPath(import.meta.url), "compare", ...args], { cwd: repo, stdio: "inherit" });
    child.on("exit", (code) => code === 0 ? resolve() : reject(new Error(`Comparison ${args.join(" ")} failed (${code})`)));
  });
  process.exit(0);
}
if (command === "build") {
  const sourceRoot = path.join(artifactRoot, "sources", before);
  await mkdir(sourceRoot, { recursive: true });
  const root = await realpath(sourceRoot);
  if (!process.argv.includes("--reuse")) for (const file of ["src", "public", "package.json", "postcss.config.cjs", "tailwind.config.cjs", "firebase-applet-config.json"]) await cp(path.join(repo, file), path.join(root, file), { recursive: true });
  await mkdir(path.join(root, "scripts/fixtures"), { recursive: true });
  for (const file of ["runtime-performance.html", "runtime-performance.tsx"]) await cp(path.join(repo, "scripts/fixtures", file), path.join(root, "scripts/fixtures", file));
  const { symlink } = await import("node:fs/promises");
  await symlink(path.join(repo, "node_modules"), path.join(root, "node_modules")).catch((error) => { if (error.code !== "EEXIST") throw error; });
  await build({ root, configFile: false, base: `/${before}/`, plugins: [react()], logLevel: "error",
    resolve: { alias: { "react-dom/client": path.join(repo, "node_modules/react-dom/profiling.js") } },
    build: { outDir: path.join(artifactRoot, "builds", before), emptyOutDir: true, target: "es2020", rollupOptions: { input: path.join(root, "scripts/fixtures/runtime-performance.html") } },
  });
  console.log(`Built isolated production profiling fixture: ${before}`);
  process.exit(0);
}
assert.equal(command, "compare", "Use build LABEL or compare BEFORE AFTER MODE");
const server = createServer(async (request, response) => {
  const filename = path.join(artifactRoot, "builds", decodeURIComponent(new URL(request.url, "http://localhost").pathname));
  try { const buffer = await readFile(filename); const ext = path.extname(filename); response.setHeader("Content-Type", ({ ".js": "text/javascript", ".css": "text/css", ".html": "text/html", ".svg": "image/svg+xml", ".woff2": "font/woff2" })[ext] || "application/octet-stream"); response.end(buffer); } catch { response.statusCode = 404; response.end(); }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const port = server.address().port;
const browser = await puppeteer.launch({ headless: true, protocolTimeout: 30000, executablePath: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", args: ["--no-first-run", "--disable-background-networking", "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows"] });
try {
  const pages = [];
  const errors = [];
  for (const label of [before, after]) {
    debug("prepare", label, mode);
    const context = await browser.createBrowserContext();
    const page = await context.newPage();
    await page.bringToFront();
    page.on("pageerror", (error) => errors.push(String(error)));
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 1 });
    await page.setRequestInterception(true);
    page.on("request", (request) => request.url().startsWith(`http://127.0.0.1:${port}/`) || request.url().startsWith("data:") || request.url().startsWith("blob:") ? request.continue() : request.abort());
    await page.evaluateOnNewDocument(() => {
      window.__perfNow = new Date("2026-10-14T12:00:00").valueOf();
      const OriginalDate = Date;
      window.Date = class extends OriginalDate { constructor(...args) { super(...(args.length ? args : [window.__perfNow])); } static now() { return window.__perfNow; } };
      const clocks = new Map();
      let clockId = 0;
      const interval = window.setInterval.bind(window);
      const clearInterval = window.clearInterval.bind(window);
      window.setInterval = (callback, delay, ...args) => {
        if ([30_000, 60_000].includes(delay) && typeof callback === "function") {
          const id = --clockId; clocks.set(id, { callback: () => callback(...args), delay, next: window.__perfNow + delay }); return id;
        }
        return interval(callback, delay, ...args);
      };
      window.clearInterval = (id) => { if (id < 0) clocks.delete(id); else clearInterval(id); };
      window.__advanceClock = (time) => { window.__perfNow = time; for (const clock of Array.from(clocks.values())) if (time >= clock.next) { clock.next = time + clock.delay; clock.callback(); } };
      const original = Storage.prototype.setItem;
      window.__storageWrites = 0;
      Storage.prototype.setItem = function (key, value) { if (key === "smartschedule-v1") window.__storageWrites++; return original.call(this, key, value); };
    });
    await page.goto(`http://127.0.0.1:${port}/${label}/scripts/fixtures/runtime-performance.html?mode=${mode}`, { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.waitForFunction(() => window.perfFixture?.ready, { timeout: 60000 });
    await page.bringToFront();
    await page.evaluate(() => window.perfFixture.prepare());
    debug("prepared", label);
    const session = await page.createCDPSession(); await session.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    for (let i = 0; i < 3; i++) { debug("warmup", label, i); await page.bringToFront(); await page.evaluate(() => window.perfFixture.run()); }
    pages.push(page);
  }
  const samples = [[], []]; const rounds = Number(process.env.FASTI_PERF_ROUNDS || 15);
  for (let i = 0; i < rounds; i++) {
    const outputs = [];
    for (const side of i % 2 ? [1, 0] : [0, 1]) {
      debug("round", i, "side", side);
      await pages[side].bringToFront();
      if (["rail", "home", "courses", "app"].includes(mode)) await pages[side].evaluate(() => new Promise(requestAnimationFrame));
      outputs[side] = await pages[side].evaluate(() => window.perfFixture.run()); samples[side].push(outputs[side]);
      debug("measured", i, side);
    }
    const normalize = (value) => { if (mode !== "persistence") return value; const { writes, ...rest } = value; return rest; };
    assert.deepEqual(normalize(outputs[0].result), normalize(outputs[1].result), `Behavior differs for ${mode}, round ${i}`);
  }
  const edgeCases = [];
  for (const page of pages) { debug("verify", mode); await page.bringToFront(); edgeCases.push(await page.evaluate(() => window.perfFixture.verify())); debug("verified", mode); }
  assert.deepEqual(edgeCases[0], edgeCases[1], `Boundary/recovery behavior differs for ${mode}`);
  const imageHashes = [];
  for (let i = 0; i < pages.length; i++) {
    debug("screenshot", i);
    await pages[i].bringToFront();
    await pages[i].evaluate(async (visualWorkload) => {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      for (const animation of document.getAnimations()) { animation.pause(); animation.currentTime = 500; }
      // JS-driven decorative Motion spans are not Web Animations. Pin their
      // transform to the same phase for a pixel comparison; product code is untouched.
      const phase = document.createElement("style");
      phase.textContent = '[aria-hidden="true"][style*="transform:"] { transform: none !important; }';
      document.head.append(phase);
      if (visualWorkload) await new Promise(requestAnimationFrame);
    }, ["rail", "home", "courses", "app"].includes(mode));
    const image = await pages[i].screenshot();
    await mkdir(path.join(artifactRoot, "screenshots"), { recursive: true });
    await writeFile(path.join(artifactRoot, "screenshots", `${after}-${mode}-${i ? "after" : "before"}.png`), image);
    imageHashes.push(createHash("sha256").update(image).digest("hex"));
    debug("captured", i);
  }
  assert.deepEqual(errors, [], "Fixture raised an uncaught browser error");
  const metric = ["rail", "courses", "app"].includes(mode) ? "renderMs" : "elapsedMs";
  const a = samples[0].map((s) => s[metric]); const b = samples[1].map((s) => s[metric]);
  assert.ok(median(a) > 0, `No useful ${metric} sample was collected`);
  const differences = a.map((value, i) => value - b[i]);
  // Deterministic paired bootstrap: 95% confidence interval for median improvement.
  let seed = 12345; const random = () => { seed = (1664525 * seed + 1013904223) >>> 0; return seed / 2 ** 32; };
  const boots = Array.from({ length: 5000 }, () => median(Array.from({ length: rounds }, () => differences[Math.floor(random() * rounds)]))).sort((x, y) => x - y);
  const cssHashes = [];
  for (const label of [before, after]) { const assets = path.join(artifactRoot, "builds", label, "assets"); const files = (await readdir(assets)).filter((name) => name.endsWith(".css")).sort(); cssHashes.push(createHash("sha256").update((await Promise.all(files.map((name) => readFile(path.join(assets, name))))).map((buf) => buf.toString()).sort().join("\n")).digest("hex")); }
  const improvement = (median(a) - median(b)) / median(a) * 100;
  const report = { before, after, mode, metric, rounds, cpuThrottle: 4, completedAt: new Date().toISOString(), browser: await browser.version(), medianBeforeMs: median(a), medianAfterMs: median(b), improvementPct: improvement,
    pairedMedianImprovement95CI: [boots[125], boots[4874]], behaviorEqual: true, cssEqual: cssHashes[0] === cssHashes[1],
    edgeCasesEqual: true, screenshotEqual: imageHashes[0] === imageHashes[1],
    conclusive: improvement >= 15 && boots[125] > 0 && cssHashes[0] === cssHashes[1] && imageHashes[0] === imageHashes[1], samples };
  await mkdir(path.join(artifactRoot, "reports"), { recursive: true });
  await writeFile(path.join(artifactRoot, "reports", `${after}-${mode}.json`), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ ...report, samples: undefined }, null, 2));
} finally { await browser.close(); server.close(); }
