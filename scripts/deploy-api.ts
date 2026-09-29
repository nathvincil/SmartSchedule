import { spawnSync } from "node:child_process";
import { GEMINI_RELEASE_ENV } from "../src/lib/geminiModelConfig";

const args = ["run", "deploy", "smartschedule-api", "--source", ".", "--region", "us-central1",
  "--allow-unauthenticated", "--min-instances=0", "--project", "ai-studio-applet-webapp-b5618",
  // Update only the model-routing keys. Never replace billing/auth/queue secrets.
  `--update-env-vars=${Object.entries(GEMINI_RELEASE_ENV).map(([key, value]) => `${key}=${value}`).join(",")}`];
if (process.argv.includes("--dry-run")) {
  console.log(JSON.stringify({ command: "gcloud", args, modelRouting: GEMINI_RELEASE_ENV }, null, 2));
} else {
  const result = spawnSync("gcloud", args, { stdio: "inherit" });
  if (result.error) throw result.error;
  process.exitCode = result.status ?? 1;
  // This service historically carried a 100% QA tag, which can leave a
  // successful source deploy serving the previous revision. Promote the
  // revision we just built so API changes (including OAuth callbacks) are live.
  if (process.exitCode === 0) {
    const traffic = spawnSync("gcloud", [
      "run", "services", "update-traffic", "smartschedule-api",
      "--to-latest", "--region", "us-central1", "--project", "ai-studio-applet-webapp-b5618",
    ], { stdio: "inherit" });
    if (traffic.error) throw traffic.error;
    process.exitCode = traffic.status ?? 1;
  }
}
