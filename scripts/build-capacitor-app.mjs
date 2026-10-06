#!/usr/bin/env node

import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cp, mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = process.env.FASTI_BUILD_OUT_DIR || "dist";
const assetBase = (process.env.FASTI_ASSET_BASE || "/assets").replace(/\/$/, "");
const baseUrl = process.env.FASTI_BASE_URL || "/";
const dist = path.resolve(root, outDir);
const assets = path.join(dist, "assets");

async function exists(target) {
  try {
    await readFile(target);
    return true;
  } catch {
    return false;
  }
}

async function readIosPlistValue(key) {
  const plistPath = path.join(root, "ios", "App", "App", "Info.plist");
  try {
    const plist = await readFile(plistPath, "utf8");
    const escapedKey = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const match = plist.match(new RegExp(`<key>${escapedKey}</key>\\s*<string>([^<]*)</string>`));
    return (match?.[1] || "").trim();
  } catch {
    return "";
  }
}

async function loadBuildMetadata() {
  let packageVersion = "";
  try {
    const pkg = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
    packageVersion = String(pkg.version || "").trim();
  } catch {
    packageVersion = "";
  }
  const marketingVersion = await readIosPlistValue("CFBundleShortVersionString") || packageVersion || "1.6.1";
  const buildNumber = await readIosPlistValue("CFBundleVersion");
  return {
    marketingVersion,
    buildNumber,
    displayVersion: buildNumber ? `${marketingVersion} (${buildNumber})` : marketingVersion,
  };
}

async function loadEnv(mode = "production") {
  const files = [".env", ".env.local", `.env.${mode}`, `.env.${mode}.local`];
  const env = {};
  for (const file of files) {
    const fullPath = path.join(root, file);
    if (await exists(fullPath)) {
      Object.assign(env, dotenv.parse(await readFile(fullPath)));
    }
  }
  for (const [key, value] of Object.entries(process.env)) {
    if (key.startsWith("VITE_")) env[key] = value;
    if (key === "APP_API_KEY" && !env.VITE_APP_API_KEY) env.VITE_APP_API_KEY = value;
  }
  if (!env.VITE_APP_API_KEY && env.APP_API_KEY) env.VITE_APP_API_KEY = env.APP_API_KEY;
  const buildMetadata = await loadBuildMetadata();
  if (!env.VITE_APP_MARKETING_VERSION) env.VITE_APP_MARKETING_VERSION = buildMetadata.marketingVersion;
  if (!env.VITE_APP_BUILD) env.VITE_APP_BUILD = buildMetadata.buildNumber;
  if (!env.VITE_APP_VERSION || env.VITE_APP_VERSION === "1.0.0") env.VITE_APP_VERSION = buildMetadata.displayVersion;
  return {
    ...Object.fromEntries(Object.entries(env).filter(([key]) => key.startsWith("VITE_"))),
    BASE_URL: baseUrl,
    MODE: mode,
    DEV: false,
    PROD: true,
  };
}

async function copyPublic() {
  const publicDir = path.join(root, "public");
  try {
    await cp(publicDir, dist, { recursive: true, force: true });
  } catch (error) {
    if (error?.code !== "ENOENT") throw error;
  }
}

async function buildCss() {
  const tempCss = path.join(assets, "index.css");
  const bin = path.join(root, "node_modules", ".bin", "tailwindcss");
  console.log("[build] compiling Tailwind CSS");
  execFileSync(
    bin,
    ["-i", "src/index.css", "-o", tempCss, "--minify"],
    {
      cwd: root,
      stdio: "inherit",
    },
  );
  const css = await readFile(tempCss);
  const hash = createHash("sha256").update(css).digest("hex").slice(0, 8);
  const hashedName = `index-${hash}.css`;
  await rename(tempCss, path.join(assets, hashedName));
  console.log("[build] Tailwind CSS complete");
  return hashedName;
}

async function buildJs(env) {
  console.log("[build] bundling app JavaScript with esbuild");
  const result = await build({
    absWorkingDir: root,
    entryPoints: ["src/main.tsx"],
    bundle: true,
    splitting: true,
    format: "esm",
    target: "es2020",
    outdir: assets,
    entryNames: "index-[hash]",
    chunkNames: "chunk-[hash]",
    assetNames: "asset-[hash]",
    publicPath: assetBase,
    sourcemap: false,
    minify: true,
    metafile: true,
    define: {
      "process.env.NODE_ENV": JSON.stringify("production"),
      "import.meta.env": JSON.stringify(env),
    },
    loader: {
      ".png": "file",
      ".jpg": "file",
      ".jpeg": "file",
      ".svg": "file",
      ".webp": "file",
      ".gif": "file",
    },
    plugins: [
      {
        name: "ignore-css-imports",
        setup(builder) {
          builder.onLoad({ filter: /\.css$/ }, () => ({ contents: "", loader: "js" }));
        },
      },
    ],
    logLevel: "info",
  });
  const entry = Object.entries(result.metafile.outputs).find(([, output]) => output.entryPoint === "src/main.tsx");
  if (!entry) throw new Error("Could not find generated app entry");
  console.log("[build] app JavaScript bundle complete");
  return path.basename(entry[0]);
}

async function writeHtml(jsFile, cssFile) {
  const original = await readFile(path.join(root, "index.html"), "utf8");
  const html = original
    .replace(/\s*<script type="module" src="\/src\/main\.tsx"><\/script>\s*/, `\n    <script type="module" src="${assetBase}/${jsFile}"></script>\n`)
    .replace("</head>", `    <link rel="stylesheet" href="${assetBase}/${cssFile}" />\n  </head>`);
  await writeFile(path.join(dist, "index.html"), html);
}

async function main() {
  await rm(dist, { recursive: true, force: true });
  await mkdir(assets, { recursive: true });
  console.log(`[build] preparing public assets in ${outDir}`);
  await copyPublic();

  const env = await loadEnv("production");
  const cssPromise = buildCss();
  const jsPromise = buildJs(env);
  const [cssFile, jsFile] = await Promise.all([cssPromise, jsPromise]);
  await writeHtml(jsFile, cssFile);

  const files = await readdir(assets);
  console.log(`[build] wrote ${outDir} with ${files.length} assets`);
}

main().catch((error) => {
  console.error("[build] failed:", error);
  process.exit(1);
});
