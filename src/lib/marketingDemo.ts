// Dev-only bypass for the marketing screen-recorder (marketing/creator/record-app.mjs),
// which drives the real app via a `?marketingScene=<id>` URL param and never signs in
// through real Firebase auth. Screens that gate on auth.currentUser need this to render
// as if "marketing-alex" (the seeded demo profile, see marketing/capture.mjs) were signed in.
export function isMarketingDemo(): boolean {
  return import.meta.env.DEV
    && typeof window !== "undefined"
    && !!new URLSearchParams(window.location.search).get("marketingScene");
}

export const MARKETING_DEMO_UID = "marketing-alex";
