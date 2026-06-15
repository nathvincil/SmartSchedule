#!/usr/bin/env node

import { build } from "esbuild";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cp, mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dist = path.join(root, "dist");
const assets = path.join(dist, "assets");

async function exists(target) {
  try {
    await readFile(target);
    return true;
  } catch {
    return false;
  }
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
  }
  return {
    ...Object.fromEntries(Object.entries(env).filter(([key]) => key.startsWith("VITE_"))),
    BASE_URL: "/",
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
  execFileSync(
    bin,
    ["-i", "src/index.css", "-o", tempCss, "--content", "index.html", "--content", "src/**/*.{ts,tsx}", "--minify"],
    {
      cwd: root,
      stdio: "inherit",
    },
  );
  const css = await readFile(tempCss);
  const hash = createHash("sha256").update(css).digest("hex").slice(0, 8);
  const hashedName = `index-${hash}.css`;
  await rename(tempCss, path.join(assets, hashedName));
  return hashedName;
}

async function buildJs(env) {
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
    publicPath: "/assets",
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
  return path.basename(entry[0]);
}

async function writeHtml(jsFile, cssFile) {
  const original = await readFile(path.join(root, "index.html"), "utf8");
  const html = original
    .replace(/\s*<script type="module" src="\/src\/main\.tsx"><\/script>\s*/, `\n    <script type="module" src="/assets/${jsFile}"></script>\n`)
    .replace("</head>", `    <link rel="stylesheet" href="/assets/${cssFile}" />\n  </head>`);
  await writeFile(path.join(dist, "index.html"), html);
}

async function main() {
  await rm(dist, { recursive: true, force: true });
  await mkdir(assets, { recursive: true });
  await copyPublic();

  const env = await loadEnv("production");
  const [cssFile, jsFile] = await Promise.all([buildCss(), buildJs(env)]);
  await writeHtml(jsFile, cssFile);

  const files = await readdir(assets);
  console.log(`[build] wrote dist with ${files.length} assets`);
}

main().catch((error) => {
  console.error("[build] failed:", error);
  process.exit(1);
});
