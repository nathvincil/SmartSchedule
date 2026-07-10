# WP7 — Non-Fasti recipients: share links, claim-on-install, ICS feed (Pro)

Prereqs: WP0-6. Plan §1.4, §3 ("Non-Fasti" edge cases). Server + web/ static pages + small client.

## Backend
`share_link_tokens/{token}` {shareId, ownerUid, kind:"invite"|"ics", claimCode (6 upper alnum, unique-ish), expiresAt(+30d invite, none for ics until revoked), claimedByUid?, revoked, createdAt}. Server-only access.

Endpoints:
- `POST /api/share/link/create` {shareId, kind} — owner only. kind:"ics" requires Pro (403 upsell). Returns {url, claimCode}. invite URL `https://getfasti.com/s/{token}`; ics URL `https://<api>/api/share/ics/{token}.ics` (+ `webcal://` variant string for the client to offer).
- `GET /api/share/link/preview/{token}` — PUBLIC (no auth), rate-limited: {ownerName (first name only), eventCount, next 10 upcoming projected events (title/date/start/end/allDay ONLY — even less than projection), expiresAt}. Powers the web page. 410 if revoked/expired.
- `POST /api/share/link/claim` {tokenOrCode} — requireAppUser. Resolves token or claimCode; idempotent per user; effects: (a) if claimer already connected or not — create ACCEPTED connection owner↔claimer (skip request round-trip; owner notified "X joined your share"), (b) add claimer to share audience + reproject so share_events include them, (c) mark claimed. Client then treats it like any received share; for a FRESH user the onboarding surfaces it as the "first import" experience (below). 410 revoked/expired; brute-force guard: 10 code attempts/hour/ip+install (reuse rateLimit + ipHash).
- `POST /api/share/link/revoke` {token} — owner.
- `GET /api/share/ics/{token}.ics` — PUBLIC: serves live ICS from projection: VCALENDAR/PRODID/VERSION, VTIMEZONE for owner tz (store tz on grant at creation from client), one VEVENT per projected event (UID `{eventId}@getfasti.com`, DTSTART/DTEND w/ TZID or VALUE=DATE for all-day, SUMMARY, RRULE for recurrence incl. UNTIL from recurrenceEnd + INTERVAL from stepDays, EXDATE from exDates, STATUS:CANCELLED for cancelled), correct CRLF line endings + 75-octet folding. Cache-Control: max-age=300. Content-Type text/calendar. 410 gone when revoked. Cap 2000 VEVENTs.

## Web (static, web/ hosting)
- `web/s.html` + `web/s.js` (+ firebase.json rewrite `/s/**` → `/s.html`): parse token from path, call preview endpoint, render: owner intro, event list preview (clean cards, existing site styling patterns from web/index.html), big CTA "Open in Fasti" → App Store link (+ Play beta link), "Already have Fasti?" → shows claim code prominently + `fasti://claim/{token}` attempt; footer "This preview updates live". 410 state: "This share was turned off".
- Universal links / AASA (`web/.well-known/apple-app-site-association`, JSON, no extension, hosted; paths ["/s/*","/g/*"]) + Android `assetlinks.json` — CREATE the files + document the Xcode Associated Domains + AndroidManifest intent-filter steps in WP7-CHANGES (native config lands with the final build; I (Claude) will verify).
- Group invite page `web/g.html` similarly (name, member count, Join CTA → claim code flow via `/api/group/join` after install).

## Client
- Claim intake: (a) App URL handler (Capacitor App plugin `appUrlOpen` — plugin already present? check package.json; it ships with @capacitor/app) for `/s/{token}`+`/g/{token}` universal links + `fasti://claim/*`; (b) Onboarding + Settings "Have a share code?" field. On claim success as NEW user: post-onboarding sheet "Your first schedule — from {owner}" listing the shared events (they're live shared events, presented with import-like framing per plan).
- Pro owners: in ShareScopeSheet/PersonSheet "Also deliver to their device calendar (no app needed)" → creates ics link, iOS share sheet with webcal:// URL + explainer.

## Self-tests
`scripts/share-link-self-test.ts` (npm `share-link:test`): token/code lifecycle (issue/claim idempotent/expire/revoke/brute-force counter), claim effects (connection auto-accepted, audience+reprojection updated, fresh-vs-existing user), preview payload minimalism (assert ONLY the 5 allowed fields ever appear), ICS: parse-back the generated feed (write a tiny parser in the test) asserting UID stability, RRULE/UNTIL/INTERVAL/EXDATE correctness, all-day VALUE=DATE, folding ≤75 octets, CRLF, cancelled→STATUS, revoked→410 shape, privacy parity (feed content ⊆ projection fields).

Acceptance: all green; tsc clean; `docs/wp/WP7-CHANGES.md` incl. the exact native config checklist. Do not commit.
