#!/usr/bin/env node

/**
 * Runs store provisioning in checkpointed, idempotent chunks.
 *
 * A sleeping Mac cannot execute local JavaScript, but this keeps the Mac awake
 * during each active chunk and resumes at the last successful product after a
 * sleep, wake, network error, or terminal interruption.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const stateDir = path.join(root, ".scratch");
const statePath = path.join(stateDir, "store-provision-progress.json");
const args = process.argv.slice(2);

function valueAfter(name, fallback) {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : fallback;
}

if (args.includes("--help")) {
  console.log("Usage: npm run themes:stores:resume -- --ios [--chunk-size 1] [--reset]");
  console.log("The checkpoint is stored in .scratch/store-provision-progress.json (ignored by git).");
  process.exit(0);
}

const platform = args.includes("--android") ? "android" : args.includes("--all") ? "all" : "ios";
const chunkSize = Math.max(1, Number(valueAfter("--chunk-size", "1")) || 1);
const reset = args.includes("--reset");
const keepAwake = !args.includes("--no-keep-awake");
const total = platform === "ios" || platform === "android" ? 60 : 60;
const platformArgs = platform === "all" ? [] : [`--${platform}`];

mkdirSync(stateDir, { recursive: true });
let state = { platform, nextOffset: 0, completed: [], updatedAt: null };
if (!reset && existsSync(statePath)) {
  try {
    const saved = JSON.parse(readFileSync(statePath, "utf8"));
    if (saved.platform === platform && Number.isInteger(saved.nextOffset) && saved.nextOffset >= 0) state = saved;
  } catch {
    // A corrupt checkpoint is safe to ignore; the underlying provisioning is idempotent.
  }
}

function save() {
  state.updatedAt = new Date().toISOString();
  writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`, "utf8");
}

while (state.nextOffset < total) {
  const limit = Math.min(chunkSize, total - state.nextOffset);
  const command = process.platform === "darwin" && keepAwake ? "caffeinate" : process.execPath;
  const commandArgs = process.platform === "darwin" && keepAwake
    ? ["-dimsu", process.execPath, "--import", "tsx", "scripts/provision-theme-store-products.ts", "--apply", ...platformArgs, "--offset", String(state.nextOffset), "--limit", String(limit)]
    : ["--import", "tsx", "scripts/provision-theme-store-products.ts", "--apply", ...platformArgs, "--offset", String(state.nextOffset), "--limit", String(limit)];

  console.log(`[store-resume] ${platform} offset ${state.nextOffset}, limit ${limit}${keepAwake && process.platform === "darwin" ? " (caffeinate active)" : ""}`);
  const result = spawnSync(command, commandArgs, { cwd: root, stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    console.error(`[store-resume] chunk failed at offset ${state.nextOffset}; rerun the same command to retry it.`);
    process.exit(result.status || 1);
  }

  const completed = new Set(Array.isArray(state.completed) ? state.completed : []);
  for (let offset = state.nextOffset; offset < state.nextOffset + limit; offset += 1) completed.add(offset);
  state.completed = [...completed].sort((a, b) => a - b);
  state.nextOffset += limit;
  save();
}

console.log(`[store-resume] ${platform} provisioning complete; checkpoint: ${statePath}`);
