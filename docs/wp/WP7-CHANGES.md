# WP7 Link And ICS Changes

Implemented the gated non-Fasti recipient foundation:

- Added share-link record types, memory store, invite/ICS token creation, fallback claim codes, public minimal preview, authenticated claim, revoke, and ICS feed generation.
- Added server routes: `/api/share/link/create`, `/api/share/link/preview/:token`, `/api/share/link/claim`, `/api/share/link/revoke`, and `/api/share/ics/:token.ics`.
- Invite previews expose only first name, event count, fallback claim code, expiry, and minimal event fields: title, date, start, end, allDay.
- ICS feeds are Pro-only, live from the projected share, capped at 2,000 events, CRLF terminated, folded, and include recurrence, recurrence end, exDates, all-day dates, and cancelled status.
- Added public fallback pages `web/s.html` + `web/s.js` and `web/g.html` + `web/g.js`.
- Added Firebase Hosting rewrites for `/s/**` and `/g/**`.
- Verified AASA already includes `/s/*` and `/g/*`; Android assetlinks exists for the app package.
- Added `scripts/share-link-self-test.ts` and `npm run share-link:test` covering token creation, fallback code, preview privacy, claim backfill, Pro-only ICS, ICS formatting, and revoke.

Important rollout note:

- Link routes are deployed dark behind sharing flags and use the model foundation. Do not enable public invite creation in production until durable Firestore-backed link storage and app claim intake are complete.
