# Fasti growth brief for Muse

Setup status (September 22, 2026): the initial growth task was submitted in Muse and its activity panel confirmed work started. Growth Studio now supports either Upload-Post or a free first-party adapter; neither external publishing path is connected yet. The sections below preserve the operating brief; they do not assert that the external integrations are complete.

## Initial task

Help grow Fasti (https://getfasti.com), the planner for students balancing classes, work shifts, deadlines, study time, and money. Our public Instagram and TikTok handles are @getfasti.

Research audience problems, propose truthful short-video hooks and captions, and turn recurring product feedback into specific app improvement proposals. Use actual Fasti demonstrations. Do not invent testimonials, supported features, results, or store availability. Check the current website before making product claims.

The existing Fasti Growth Studio is the sole automatic publisher. It runs on the owner's Mac and sends videos through either the official direct APIs or Upload-Post. Its dashboard is local to that Mac at http://127.0.0.1:4318; it is not reachable from Muse's cloud computer. Do not treat that address as a service on your own VM. Do not create a second publishing schedule or repost the same media independently.

Start by checking which connectors and permissions are actually available. Ask the owner to connect services through their secure authorization interfaces. Do not request account passwords or API keys in ordinary chat. Prefer read-only access for research and analytics where the provider supports it.

For each proposed week, provide seven items with: audience problem, demonstrated feature, on-screen hook, separate TikTok and Instagram captions, required recording, and hypothesis. Keep the plan to one post per platform per day in America/Toronto. Proposals are not live posts; return them for application to Growth Studio until a verified integration exists.

When the owner supplies or authorizes access to performance data, distinguish organic from paid traffic and unavailable values from zero. Compare mature posts, and do not infer a winning concept from a handful of views. Prioritize link visits, installs, successful first schedule imports, and retention when those measurements are available; report them as unavailable otherwise.

Do not purchase ads, subscribe to services, send outreach or DMs, change account settings, or reply to comments as part of this research task. Escalate actual restriction notices and failed publishing jobs with their evidence. Low views alone are not proof of a ban.

## Connection checklist

1. Sign in to Muse and create the free TikTok/Meta developer apps if using first-party publishing.
2. Authorize the exact @getfasti accounts and configure the local tokens described in `FREE_DIRECT_SETUP.md`.
3. If using Upload-Post instead, connect both accounts there and save its publishing key locally; never commit it.
4. Connect Muse to a supported research/analytics source after reviewing its actual access request. Do not assume the Instagram connector includes publishing or analytics.
5. Apply the initial queue in Growth Studio, verify a real post on each platform, then leave its worker active.

The local worker requires the Mac to be awake, logged in, and online. Continuous cloud hosting would be a separate deployment.
