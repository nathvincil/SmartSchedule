# Fasti creator pipeline

The repeatable short-video ad workflow for Fasti: real screen recordings of the app,
composited with a single meme-style text hook, no voice and no on-camera presenter.

## Format

- A real retina screen recording of the app (recorded from an actual interactive flow —
  import a syllabus, share an event, get a planner suggestion — not a static screenshot).
- One **hook** ("POV: ...") pinned over the whole clip, then a **CTA card** for the last
  ~1.3s.
- No voice, no narration, no synthetic person. Nothing to license, nothing to disclose,
  nothing that can look fake because a performer never used the product.

This is the second format this pipeline has shipped. The first put a stock actor's
cutout (later an AI-generated host) over the app with a spoken testimonial — it read as
fake (a performer who never opened the app, lip-syncing nothing) and implied an
endorsement no stock licence grants. The current format sidesteps both problems: the
product doing the thing IS the pitch, and the hook just gives it a reason to keep
watching.

## The two scripts

1. **`record-app.mjs`** — records one real app-usage flow per concept and saves it to
   `assets/app-reels/<id>.mp4`. Each flow is a scripted sequence of taps/scrolls/holds
   against the real app running on a real dev server (Puppeteer + Vite), with demo data
   seeded via `../capture.mjs`'s `baseState()`/`installRequestStubs()` — the same fixture
   `capture.mjs` uses for App Store screenshots. Flows should show the actual thing the
   hook claims (import → review → confirm → result; select an event → share it → see the
   other person's reaction), not just jump to a finished state.

   ```bash
   npm run creator:record                                # record every flow
   node marketing/creator/record-app.mjs --id <concept>    # record just one
   TAP_DEBUG=1 node marketing/creator/record-app.mjs --id <concept>   # log each tap match/miss
   DEBUG_SHOT=/some/dir TAP_DEBUG=1 node marketing/creator/record-app.mjs --id <concept>  # + a screenshot after every action
   ```

2. **`render-reel.mjs`** — composites a recording + a hook (from `reel-scripts.json`)
   into a finished reel in `out/<id>-reel.mp4`.

   ```bash
   npm run creator:reel                                    # render every concept
   node marketing/creator/render-reel.mjs --id <concept>    # render just one
   ```

`reel-scripts.json` holds the `concepts` map (`hook` text, optional `sourceId` — see
below) and the shared `cta` line.

## Hook variants share one recording

Each concept can have multiple hook variants tested against the **same** screen
recording — a variant just sets `"sourceId": "<base-concept-id>"` and its own `hook`.
Testing a new hook costs a few seconds of ffmpeg, not a new capture:

```json
"classmate-sharing-b": {
  "sourceId": "classmate-sharing",
  "hook": "POV: group project planning without the back-and-forth texts"
}
```

## Writing a hook

State the outcome, not the mechanism. If a hook names a feature, a setting, or a scope
("just the," "not your," "instead of four"), it's explaining — rewrite it as the felt
result instead.

- Bad: "you share the plan, not your whole calendar" (explains the privacy scoping)
- Good: "your classmate finally knows when you're both free" (the actual payoff)

## Export fingerprint

`render-reel.mjs`'s ffmpeg pass deliberately avoids the default signature a raw ffmpeg
export leaves behind — platforms' repost/synthetic-media heuristics key off exactly this
kind of container fingerprint, and it was suppressing reach on posted reels:

- **No `Lavf/Lavc` tool signature.** Default ffmpeg output tags the container and streams
  with its own encoder string and a generic `isom` brand — a giveaway that a video was
  produced by a command-line encoder rather than exported from a phone or editing app.
  Stripped via `-map_metadata -1` + empty `-metadata:s:v:0 encoder=` and rebranded `mp42`.
- **bt709 limited-range color, not bt470bg/full-range.** Puppeteer's JPEG screenshots
  decode full-range (`yuvj420p`/`bt470bg`), which reads as "screen capture" rather than
  camera/edited footage. The `colorspace` filter converts to standard bt709/limited-range
  before encoding.
- **A quiet noise floor instead of true digital silence.** `anullsrc` produces a bit-exact
  zero waveform for the whole clip — no real recording is ever perfectly silent, so it's
  its own fingerprint. Replaced with `anoisesrc=color=pink:amplitude=0.0018`, inaudible but
  non-zero.

If you touch the ffmpeg invocation, re-check these three with `ffprobe -show_format
-show_streams` before assuming a render is fine — `verifyOutput()` only checks duration,
stream presence, and motion, not fingerprinting.

## Debugging a broken flow

If `record-app.mjs` reports a tap `MISS`, or a tap resolves to the wrong element (wrong
event, wrong sheet), don't guess — the recorder makes it visible:

- `TAP_DEBUG=1` logs every tap's resolved coordinate **and** the matched element's
  `textContent`, which is usually enough on its own to spot a collision (e.g. two
  elements both matching a substring target).
- `DEBUG_SHOT=<dir>` (combine with `TAP_DEBUG=1`) saves a screenshot after every action
  in the flow, numbered in order, so you can see exactly what was on screen when a tap
  fired.

Two real bugs this caught while building the current concepts, in case the same class of
issue resurfaces:

- Calendar event cards aren't `<button>`/`role="button"` elements, so they weren't
  reachable by tap-target text at all until `[data-event-card-id]` was added to the
  matcher's selector list.
- A demo event can carry background text ("Shared with X") that collides with an
  unrelated tap target elsewhere on the same screen — the fix was narrowing the demo
  data's scope, not the tap target.

## Current concepts

8 concepts × up to 3 hook variants = 24 reels in `out/`: `syllabus-to-calendar`,
`college-planner`, `study-planner`, `assignment-tracker`, `classmate-sharing`,
`shift-money`, `semester-reset`, `multi-semester`.

## Posting plan

Post one primary concept per day, then bring in a hook variant as the second daily post
once you see which concept gets traction. Track each post by hook variant, date, views,
profile visits, product-page opens, and installs — do not judge a hook from one post.
Cut a hook after three materially different attempts with weak retention and no profile
intent; keep the winning outcome-framing and vary only the opening visual.

A dated 30-day posting calendar (back-to-school, Aug 12 – Sep 10) with per-post captions
and rotating hashtags is in `2026-08-back-to-school-calendar.md`. It also covers why this
format doesn't trip synthetic-media detection and two optional (still ~$0) reach upgrades.

## Concept safeguards

- Do not claim to replace GradeKit, Canvas, or another product.
- Show only real Fasti functionality — every clip should be a genuine recorded
  interaction with the real app, not a mockup.
- Do not make price, ranking, or "viral" claims.
- Use the Fasti App Store link with UTM tags in profile/link-in-bio, then compare the
  cohort with organic/community traffic.
