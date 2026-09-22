#!/usr/bin/env node

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const webDir = path.join(root, "web");
const read = (file) => fs.readFileSync(path.join(webDir, file), "utf8");

const sitemap = read("sitemap.xml");
const sitemapUrls = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
const sitemapSet = new Set(sitemapUrls);
assert.equal(sitemapUrls.length, sitemapSet.size, "sitemap must not contain duplicate URLs");
assert.ok(sitemapUrls.length > 0, "sitemap must contain at least one URL");

for (const url of sitemapUrls) {
  const parsed = new URL(url);
  assert.equal(parsed.origin, "https://getfasti.com", `sitemap URL must use the canonical host: ${url}`);
  assert.equal(parsed.search, "", `sitemap URL must not contain a query string: ${url}`);
  assert.equal(parsed.hash, "", `sitemap URL must not contain a fragment: ${url}`);

  const file = parsed.pathname === "/" ? "index.html" : `${parsed.pathname.slice(1)}.html`;
  assert.ok(fs.existsSync(path.join(webDir, file)), `sitemap URL has no matching static page: ${url}`);
  const html = read(file);
  const robots = html.match(/<meta\s+name=["']robots["'][^>]*content=["']([^"']+)/i)?.[1] ?? "";
  assert.doesNotMatch(robots, /noindex/i, `sitemap must not include a noindex page: ${url}`);
  const canonical = html.match(/<link\s+rel=["']canonical["'][^>]*href=["']([^"']+)/i)?.[1] ?? "";
  assert.equal(canonical, url, `sitemap URL must match its page canonical: ${url}`);
}

const noindexFiles = [
  "app/index.html",
  "s.html",
  "g.html",
  "p.html",
  "portal.html",
  "support.html",
  "privacy.html",
  "terms.html",
  "delete-account.html",
  "creators.html",
];
for (const file of noindexFiles) {
  const html = read(file);
  assert.match(html, /<meta\s+name=["']robots["'][^>]*content=["'][^"']*noindex/i, `${file} must be noindex`);
}

assert.match(read("index.html"), /google-site-verification/,
  "the canonical home page must retain Search Console verification");
assert.match(fs.readFileSync(path.join(root, "firebase.json"), "utf8"), /X-Robots-Tag/,
  "hosting must send server-side indexing directives");
assert.doesNotMatch(sitemap, /https:\/\/getfasti\.com\/app(?:<|\/)/,
  "the client-rendered app shell must not be in the sitemap");

console.log(`[seo:indexation] passed: ${sitemapUrls.length} canonical public URLs, ${noindexFiles.length} protected surfaces`);
