#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const androidDir = path.join(root, "android");
const args = process.argv.slice(2);

function javaHomesIn(dir) {
  try {
    return readdirSync(dir)
      .map((name) => path.join(dir, name, "Contents", "Home"))
      .filter((candidate) => existsSync(path.join(candidate, "bin", "java")));
  } catch {
    return [];
  }
}

const candidates = [
  process.env.JAVA_HOME,
  "/Applications/Android Studio.app/Contents/jbr/Contents/Home",
  "/Library/Java/JavaVirtualMachines/jdk-21.jdk/Contents/Home",
  "/Users/nathvincil/.vscode/extensions/redhat.java-1.54.0-darwin-arm64/jre/21.0.10-macosx-aarch64",
  ...javaHomesIn(path.join(process.env.HOME || "", "Library/Java/JavaVirtualMachines")),
  ...javaHomesIn("/Library/Java/JavaVirtualMachines"),
].filter(Boolean);

function javaMajor(javaHome) {
  const javaBin = path.join(javaHome, "bin", "java");
  if (!existsSync(javaBin)) return null;
  const result = spawnSync(javaBin, ["-version"], { encoding: "utf8" });
  const text = `${result.stderr || ""}\n${result.stdout || ""}`;
  const match = text.match(/version "(\d+)(?:\.(\d+))?/);
  if (!match) return null;
  const first = Number(match[1]);
  const second = Number(match[2] || 0);
  return first === 1 ? second : first;
}

const javaHome = candidates.find((candidate) => {
  const major = javaMajor(candidate);
  return major !== null && major >= 17 && major <= 21;
});

if (!javaHome) {
  console.error("[android] Could not find a JDK 17-21. Install Android Studio or set JAVA_HOME to a supported JDK.");
  process.exit(1);
}

const gradleArgs = ["--no-daemon", ...(args.length ? args : ["assembleDebug"])];
const releaseTarget = gradleArgs.some((arg) => /(^|:)bundleRelease$|(^|:)assembleRelease$|(^|:)publishRelease/i.test(arg));
console.log(`[android] Using JAVA_HOME=${javaHome}`);
if (releaseTarget || process.env.FASTI_RELEASE_BUILD === "true") {
  const preflight = spawnSync(process.execPath, [path.join(root, "scripts", "release-preflight.mjs"), "--platform=android"], {
    cwd: root,
    stdio: "inherit",
  });
  if ((preflight.status ?? 1) !== 0) process.exit(preflight.status ?? 1);
}
const cleanArgs = [path.join(root, "scripts", "clean-capacitor-generated.mjs"), "--reset-plugin-builds"];
if (releaseTarget || process.env.FASTI_RELEASE_BUILD === "true") cleanArgs.push("--reset-gradle");
const cleanResult = spawnSync(process.execPath, cleanArgs, {
  cwd: root,
  stdio: "inherit",
});
if ((cleanResult.status ?? 1) !== 0) process.exit(cleanResult.status ?? 1);

const result = spawnSync("./gradlew", gradleArgs, {
  cwd: androidDir,
  env: { ...process.env, JAVA_HOME: javaHome },
  stdio: "inherit",
});

process.exit(result.status ?? 1);
