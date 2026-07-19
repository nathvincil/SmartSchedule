#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { GoogleAuth } from "google-auth-library";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const APP_ID = "com.getfasti.app";
const FIREBASE_APP_ID = "1:896231089376:android:1f0b0cf2f0c51337285c85";
const PLAY_SIGNING_SHA1 = "7f68b60b43e38d08aa35edc549e25b55f4795c65";
const PLAY_SIGNING_SHA256 = "119cedfe386ee8f7d4d7f763f122ea9883f38cf04096554e546f8013fd829e83";
const UPLOAD_SIGNING_SHA1 = "063a85bc9dd0f23dfb32d7d1525f9221640e8c05";
const REFERENCE_VERSION_CODE = process.env.ANDROID_PLAY_SIGNING_REFERENCE_VERSION_CODE || "44";
const offline = process.argv.includes("--offline");

function normalizeSha(value) {
  return String(value || "").replace(/[^a-fA-F0-9]/g, "").toLowerCase();
}

function fail(message) {
  console.error(`android-auth-preflight: FAIL\n- ${message}`);
  process.exit(1);
}

function parseProperties(contents) {
  return Object.fromEntries(contents
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#") && line.includes("="))
    .map((line) => {
      const separator = line.indexOf("=");
      return [line.slice(0, separator).trim(), line.slice(separator + 1).trim()];
    }));
}

function verifyBundledFirebaseConfig() {
  const configPath = path.join(root, "android", "app", "google-services.json");
  if (!fs.existsSync(configPath)) fail("Missing android/app/google-services.json.");
  const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
  const client = config.client?.find((entry) => entry?.client_info?.android_client_info?.package_name === APP_ID);
  if (!client) fail(`Firebase config does not contain ${APP_ID}.`);
  if (client.client_info?.mobilesdk_app_id !== FIREBASE_APP_ID) fail("Firebase Android app id does not match the production app.");
  const oauthClients = Array.isArray(client.oauth_client) ? client.oauth_client : [];
  const androidHashes = new Set(oauthClients
    .filter((entry) => entry?.client_type === 1 && entry?.android_info?.package_name === APP_ID)
    .map((entry) => normalizeSha(entry.android_info?.certificate_hash)));
  if (!androidHashes.has(PLAY_SIGNING_SHA1)) fail("Firebase config is missing the Google Play app-signing SHA-1 OAuth client.");
  if (!androidHashes.has(UPLOAD_SIGNING_SHA1)) fail("Firebase config is missing the Android upload-key SHA-1 OAuth client.");
  if (!oauthClients.some((entry) => entry?.client_type === 3 && entry?.client_id)) fail("Firebase config is missing the web OAuth client used for token exchange.");
}

function verifyUploadKeystore() {
  const propertiesPath = path.join(root, ".secrets", "android", "upload-keystore.properties");
  if (!fs.existsSync(propertiesPath)) fail("Missing Android upload keystore properties.");
  const properties = parseProperties(fs.readFileSync(propertiesPath, "utf8"));
  const storeFile = path.resolve(root, properties.storeFile || "");
  if (!properties.storeFile || !fs.existsSync(storeFile)) fail("Android upload keystore file is missing.");
  if (!properties.keyAlias || !properties.storePassword) fail("Android upload keystore credentials are incomplete.");
  const result = spawnSync("keytool", [
    "-list", "-v",
    "-keystore", storeFile,
    "-alias", properties.keyAlias,
    "-storepass:env", "FASTI_KEYSTORE_PASSWORD",
  ], {
    encoding: "utf8",
    env: { ...process.env, FASTI_KEYSTORE_PASSWORD: properties.storePassword },
  });
  if (result.status !== 0) fail("Could not inspect the Android upload keystore.");
  const sha1 = normalizeSha(result.stdout.match(/SHA1:\s*([^\r\n]+)/)?.[1]);
  if (sha1 !== UPLOAD_SIGNING_SHA1) fail("The configured Android upload keystore is not the production upload key.");
}

async function verifyPlaySigningCertificate() {
  const keyFile = path.resolve(process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_PATH || path.join(root, ".secrets", "google-play", "play-service-account.json"));
  if (!fs.existsSync(keyFile)) fail("Missing Google Play service account; Play signing identity cannot be verified.");
  const auth = new GoogleAuth({ keyFile, scopes: ["https://www.googleapis.com/auth/androidpublisher"] });
  const authClient = await auth.getClient();
  const tokenResult = await authClient.getAccessToken();
  const token = typeof tokenResult === "string" ? tokenResult : tokenResult?.token;
  if (!token) fail("Google Play service account did not issue an access token.");
  const response = await fetch(
    `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${APP_ID}/generatedApks/${REFERENCE_VERSION_CODE}`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  if (!response.ok) fail(`Could not inspect Google Play's signed reference build (${response.status}).`);
  const body = await response.json();
  const hashes = new Set((body.generatedApks || []).map((entry) => normalizeSha(entry?.certificateSha256Hash)));
  if (!hashes.has(PLAY_SIGNING_SHA256)) fail("Google Play is signing installs with a certificate that is not registered by this release.");
}

verifyBundledFirebaseConfig();
verifyUploadKeystore();
if (!offline) await verifyPlaySigningCertificate();
console.log(`android-auth-preflight: PASS${offline ? " (offline)" : ""}`);
