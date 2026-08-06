#!/usr/bin/env node

/**
 * Submit changed public URLs to IndexNow after a real website deployment.
 * The key must be created in Bing Webmaster Tools and supplied at runtime.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const host = process.env.INDEXNOW_HOST || "getfasti.com";
const key = process.env.INDEXNOW_KEY?.trim();
const keyLocation = process.env.INDEXNOW_KEY_LOCATION || `https://${host}/${key}.txt`;
const sitemapPath = path.join(root, "web", "sitemap.xml");

if (!key || !/^[A-Za-z0-9-]{8,128}$/.test(key)) {
  console.error("Set INDEXNOW_KEY to the real Bing Webmaster Tools key before submitting.");
  process.exit(1);
}

const xml = await readFile(sitemapPath, "utf8");
const urlList = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1].trim());
const requested = process.argv.slice(2).filter(Boolean);
const urlListToSubmit = requested.length ? requested : urlList;

for (const url of urlListToSubmit) {
  const parsed = new URL(url);
  if (parsed.hostname !== host && parsed.hostname !== `www.${host}`) {
    throw new Error(`Refusing to submit a URL outside ${host}: ${url}`);
  }
}

const response = await fetch("https://api.indexnow.org/indexnow", {
  method: "POST",
  headers: { "content-type": "application/json; charset=utf-8" },
  body: JSON.stringify({ host, key, keyLocation, urlList: urlListToSubmit }),
});

if (!response.ok) {
  const body = await response.text();
  throw new Error(`IndexNow returned ${response.status}: ${body}`);
}

console.log(`IndexNow accepted ${urlListToSubmit.length} URL(s) for ${host}.`);
