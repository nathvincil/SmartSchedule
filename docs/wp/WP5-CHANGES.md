# WP5 Proposal Changes

Implemented the gated reschedule proposal model foundation:

- Added proposal record types, memory store, current/proposed time validation, expiry handling, counter-depth limits, pending inbox counters, and stale-event protection.
- Added server routes behind `sharing.proposals`: `/api/share/propose` and `/api/share/proposal/respond`.
- Accepting a proposal verifies the owner event still matches the proposal baseline before mutating canonical owner events and reprojecting shared events.
- Added proposal chat-card system messages through the chat model path.
- Added Firestore rules for future durable `share_proposals` reads by participants only; writes remain server-only.
- Added `scripts/share-proposal-self-test.ts` and `npm run share-proposal:test` covering creation, accept, decline, stale-event voiding, participant checks, and reproject effects.

Important rollout note:

- The state machine is implemented and tested, but production routes are dark behind `sharing.proposals` until durable Firestore writes and UI proposal cards are finished.
