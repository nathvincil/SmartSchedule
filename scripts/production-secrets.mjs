import { execFileSync } from "node:child_process";

const DEFAULT_GCP_PROJECT = "ai-studio-applet-webapp-b5618";

const SECRET_ENV = {
  REVENUECAT_SECRET_API_KEY: "fasti-revenuecat-secret-api-key",
  REVENUECAT_V2_SECRET_API_KEY: "fasti-revenuecat-v2-api-key",
  REVENUECAT_WEBHOOK_SECRET: "fasti-revenuecat-webhook-secret",
};

function clean(value) {
  return String(value ?? "").trim().replace(/^['"]|['"]$/g, "");
}

function commandOutput(command, args) {
  try {
    return clean(execFileSync(command, args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }));
  } catch {
    return "";
  }
}

function gcpProjectId() {
  return (
    clean(process.env.FASTI_GCP_PROJECT_ID) ||
    clean(process.env.GOOGLE_CLOUD_PROJECT) ||
    clean(process.env.GCLOUD_PROJECT) ||
    commandOutput("gcloud", ["config", "get-value", "project"]) ||
    DEFAULT_GCP_PROJECT
  );
}

/**
 * Load production-only server credentials from GCP Secret Manager when they
 * are not already present in the environment. Values are kept in memory and
 * are intentionally never logged or written to an env file.
 */
export function loadProductionSecrets() {
  const project = gcpProjectId();
  if (!project) return;

  for (const [envName, secretName] of Object.entries(SECRET_ENV)) {
    if (clean(process.env[envName])) continue;
    const value = commandOutput("gcloud", [
      "secrets",
      "versions",
      "access",
      "latest",
      `--secret=${secretName}`,
      `--project=${project}`,
    ]);
    if (value) process.env[envName] = value;
  }
}
