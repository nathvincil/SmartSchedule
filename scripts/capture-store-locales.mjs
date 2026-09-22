#!/usr/bin/env node

import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_STORE_LOCALE, STORE_LOCALES } from "../marketing/store-locales.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const requested = args.find((arg) => arg.startsWith("--locale="))?.slice("--locale=".length);
const includeEnglish = args.includes("--include-english");
const locales = requested
  ? [requested]
  : Object.keys(STORE_LOCALES).filter((locale) => includeEnglish || locale !== DEFAULT_STORE_LOCALE);

for (const locale of locales) {
  if (!STORE_LOCALES[locale]) throw new Error(`Unknown locale ${locale}`);
  console.log(`[store-artwork] capturing ${locale}`);
  await new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [path.join(root, "marketing", "capture.mjs")], {
      cwd: root,
      env: { ...process.env, MARKETING_LOCALE: locale },
      stdio: "inherit",
    });
    child.once("error", reject);
    child.once("exit", (code, signal) => code === 0 ? resolve() : reject(new Error(`${locale} capture exited with ${code ?? signal}`)));
  });
}

console.log(`[store-artwork] finished ${locales.length} locale(s)`);
