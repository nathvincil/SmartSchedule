import assert from "node:assert/strict";
import fs from "node:fs";

const html = fs.readFileSync(new URL("../web/android-beta.html", import.meta.url), "utf8");
const css = fs.readFileSync(new URL("../web/styles.css", import.meta.url), "utf8");
const client = fs.readFileSync(new URL("../web/android-beta.js", import.meta.url), "utf8");
const server = fs.readFileSync(new URL("../server.ts", import.meta.url), "utf8");

const form = html.match(/<form class="beta-form" id="android-beta-form">([\s\S]*?)<\/form>/)?.[1] || "";

// The page becomes a production landing page once Android is live. Keep the
// original form contract covered for a beta page, but do not fail because a
// deliberately retired signup form has been removed.
if (!form && /data-page="android_live"/.test(html)) {
  assert.match(html, /Fasti is live on Android\./, "Android live page is explicit");
  assert.match(html, /play\.google\.com\/store\/apps\/details\?id=com\.getfasti\.app/, "live Google Play link is present");
  assert.match(html, /"operatingSystem": "Android"/, "Android application metadata is present");
  assert.match(html, /Production release/, "live release status is visible");
  assert.doesNotMatch(html, /id="android-beta-form"/, "retired beta form is not shown on the live page");
  console.log("Android live-page self-test passed: production link, metadata, release status, and retired form guard verified.");
  process.exit(0);
}

assert.ok(form, "Android beta form exists");

function fieldTag(name) {
  return form.match(new RegExp(`<(?:input|select|textarea)\\b[^>]*\\bname="${name}"[^>]*>`, "i"))?.[0] || "";
}

const requiredFields = ["name", "email", "playEmail", "consent"];
const optionalFields = ["country", "androidVersion", "device", "testerType", "notes"];

for (const name of requiredFields) {
  assert.ok(fieldTag(name), `${name} is present`);
  assert.match(fieldTag(name), /\brequired\b/i, `${name} is browser-required`);
}
for (const name of optionalFields) {
  assert.ok(fieldTag(name), `${name} is present`);
  assert.doesNotMatch(fieldTag(name), /\brequired\b/i, `${name} remains optional`);
}

assert.equal((form.match(/is-required">Required/g) || []).length, 4, "all four required fields are visibly marked");
assert.equal((form.match(/beta-field-status">Optional/g) || []).length, 5, "all five optional fields are visibly marked");
assert.match(form, /<option value="" selected>Select a profile<\/option>/, "optional profile starts unselected");
assert.match(form, /Google account you use to install the beta/, "Google Play account requirement is explained");
assert.match(css, /\.beta-field-status\.is-required/, "required marker has themed styling");
assert.match(css, /\.beta-field-help/, "field help has themed styling");

assert.match(client, /form\.reportValidity\(\)/, "native browser validation runs before submission");
assert.match(client, /Object\.fromEntries\(new FormData\(form\)\.entries\(\)\)/, "submission includes the visible form fields");
assert.match(client, /alreadySignedUp/, "duplicate signup response has a dedicated state");
assert.match(server, /Name, email, and Google Play email are required\./, "server independently enforces required identity fields");
assert.match(server, /Please agree to receive the Android beta link before signing up\./, "server independently enforces consent");

console.log("Android beta form self-test passed: 4 required fields, 5 optional fields, duplicate and server guards verified.");
