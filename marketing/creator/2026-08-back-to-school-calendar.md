# Back-to-school TikTok calendar — Aug 12 to Sep 10, 2026

30 days, one post/day (two on the strongest days), using only assets already renderable
by the existing pipeline. Marginal cost per post: one `ffmpeg` render (seconds of compute)
plus your own posting time. No paid tools, no per-video API calls, no AI generation.

## Why this format won't get flagged as AI

Every clip in this calendar is a **real Puppeteer screen capture of the actual running
app**, composited with a text hook and a CTA card — see `README.md`'s "Export
fingerprint" section. There is no synthetic video, no AI voice, no generated avatar, so
there is nothing for a synthetic-media classifier to key off. The pipeline already
strips the specific signals that flag command-line-produced video as non-organic
(ffmpeg's `Lavf` tool tag, full-range screen-capture color, digital silence) — confirmed
still present in today's render: `bt709`/`tv` color range, `mp42` brand, no `Lavf` tag.

**If reach is weak, it is far more likely ordinary low-effort/repetition suppression than
an AI flag** — TikTok's ranking favors a visible human presence (face, voice, hands) and
penalizes near-identical repeated uploads. The two optional upgrades below target that
directly; neither is required to post this calendar.

### Optional, still ~$0, biggest reach lever if you have 10 spare minutes/week

- **Film the phone screen with a second phone, handheld, instead of only posting the raw
  capture.** Real hands + real desk + real light is the single strongest "not a bot"
  signal TikTok's ranking responds to. Doesn't require re-recording anything — just play
  a rendered `.mp4` on your phone and film it once.
- **6–10 seconds of your own voice** over any clip ("I built this because..."). Retention
  jumps, and it's an unmistakably human signal.

Both are entirely optional. Every post below works as a pure screen-capture-plus-hook
post if you'd rather not do either.

## Caption discipline (do not skip this)

**Never caption a post with the exact on-screen hook text.** TikTok's near-duplicate
detection considers on-screen text, audio, and caption together — repeating the hook
verbatim in the caption is the single easiest way to make two different videos look like
reposts of each other. Every row below has a caption that says something adjacent to the
hook, not a copy of it.

### Hashtags — checked against real post counts, not a flat invented list

An earlier draft of this calendar used 15 hand-picked tags treated as roughly
equivalent. They are not. Checked against real TikTok post counts (web search, Aug
2026):

| Tag | Real post count | Tier |
| --- | ---: | --- |
| `#backtoschool` | 6.4M | A — reach |
| `#studytok` | 4.3M | A — reach |
| `#studytips` | 1.2M | A — reach |
| `#collegehacks` | 218K | B — mid |
| `#collegetips` | 89.1K | C — niche |
| `#collegetok` | 48.3K | C — niche |
| `#universitytips` | 11.4K | C — niche |

`#collegetok` — 48.3K posts — is roughly **130x smaller** than `#backtoschool`. The
earlier draft used both as if they carried similar reach. They don't; `#collegetok` is
a low-competition niche tag, not a discovery tag.

Several tags in the earlier draft (`studyapp`, `plannerapp`, `productivityapp`,
`studentapp`, `organizedstudent`, `timemanagement`, `freshmanyear`, `universitylife`,
lowercase `studentlife`) have no confirmed presence as active TikTok community
hashtags at all — they read like invented SaaS-marketing tags rather than tags real
TikTok search/discovery serves against. Dropped.

Added in their place, TikTok's own currently-listed education-category tags (Tier D —
platform-endorsed surface even without an independently confirmed count):
`#LearnOnTikTok` `#studywithme` `#productivity` `#tiktokuniversity` `#careeradvice`
`#SchoolVibes` `#FirstDayOfSchool`

Every post below gets **1 Tier A + 1 Tier B/C + 2 Tier D**, rotated by
`build-calendar-folders.mjs` so no two posts within roughly the same week repeat the
same four tags — see that script's header comment for the exact rotation and full
sourcing notes.

## Posting the calendar

```bash
# One-time: render every concept (already done for today's batch; re-run if you edit a hook)
npm run creator:reel

# Each entry below maps to marketing/creator/out/<concept>-reel.mp4
```

### Posting times — keyed to actual weekday, not hand-picked

Sourced from published TikTok posting-time research: a general Mon–Thu 5–9pm peak, a
student/education-specific Wed/Thu 11am–6pm window, a 1–2pm lunch peak, and the
"post 30–60 minutes before the peak opens, not into it" principle. `timeForDate()` in
`build-calendar-folders.mjs` applies this as a fixed rule against each date's *real*
day of week (computed, not assigned by day-of-month):

| Weekday | Time | Why |
| --- | --- | --- |
| Wed / Thu | 11:30am | Early in the Wed/Thu 11am–6pm student-specific peak window |
| Sat | 11:00am | Lead-in to midday weekend browsing |
| Sun | 5:00pm | 30–60min lead into the evening peak |
| Mon / Tue / Fri | 4:00pm | 30–60min lead into the general 5–9pm evening peak |

You can still jitter ±15 minutes for natural variance, but don't move a post off its
weekday-correct window just for the sake of looking different — the window itself is
the point.

## Schedule

Generated by `build-calendar-folders.mjs` from `marketing/creator/calendar/INDEX.md` —
re-run that script after editing dates/concepts and re-paste its `INDEX.md` here so this
table can't drift from the actual folders.

| Day | Date | Time | Concept | Tags |
| --- | --- | --- | --- | --- |
| 1 | 2026-08-12 | 11:30 | `syllabus-to-calendar` | #backtoschool #collegehacks #LearnOnTikTok #tiktokuniversity |
| 2 | 2026-08-13 | 11:30 | `multi-semester` | #studytok #collegetips #studywithme #careeradvice |
| 3 | 2026-08-14 | 16:00 | `shift-money` | #studytips #collegetok #productivity #SchoolVibes |
| 4 | 2026-08-15 | 11:00 | `college-planner-b` | #backtoschool #universitytips #tiktokuniversity #FirstDayOfSchool |
| 5 | 2026-08-16 | 17:00 | `classmate-sharing` | #studytok #collegehacks #careeradvice #LearnOnTikTok |
| 6 | 2026-08-17 | 16:00 | `assignment-tracker` | #studytips #collegetips #SchoolVibes #studywithme |
| 7 | 2026-08-18 | 16:00 | `study-planner-c` | #backtoschool #collegetok #FirstDayOfSchool #productivity |
| 8 | 2026-08-19 | 11:30 | `semester-reset` | #studytok #universitytips #LearnOnTikTok #tiktokuniversity |
| 9 | 2026-08-20 | 11:30 | `multi-semester-b` | #studytips #collegehacks #studywithme #careeradvice |
| 10 | 2026-08-21 | 16:00 | `syllabus-to-calendar-b` | #backtoschool #collegetips #productivity #SchoolVibes |
| 11 | 2026-08-22 | 11:00 | `shift-money-b` | #studytok #collegetok #tiktokuniversity #FirstDayOfSchool |
| 12 | 2026-08-23 | 17:00 | `college-planner-c` | #studytips #universitytips #careeradvice #LearnOnTikTok |
| 13 | 2026-08-24 | 16:00 | `classmate-sharing-b` | #backtoschool #collegehacks #SchoolVibes #studywithme |
| 14 | 2026-08-25 | 16:00 | `assignment-tracker-b` | #studytok #collegetips #FirstDayOfSchool #productivity |
| 15 | 2026-08-26 | 11:30 | `study-planner` | #studytips #collegetok #LearnOnTikTok #tiktokuniversity |
| 16 | 2026-08-27 | 11:30 | `multi-semester-c` | #backtoschool #universitytips #studywithme #careeradvice |
| 17 | 2026-08-28 | 16:00 | `semester-reset-b` | #studytok #collegehacks #productivity #SchoolVibes |
| 18 | 2026-08-29 | 11:00 | `syllabus-to-calendar-c` | #studytips #collegetips #tiktokuniversity #FirstDayOfSchool |
| 19 | 2026-08-30 | 17:00 | `shift-money-c` | #backtoschool #collegetok #careeradvice #LearnOnTikTok |
| 20 | 2026-08-31 | 16:00 | `college-planner` | #studytok #universitytips #SchoolVibes #studywithme |
| 21 | 2026-09-01 | 16:00 | `classmate-sharing-c` | #studytips #collegehacks #FirstDayOfSchool #productivity |
| 22 | 2026-09-02 | 11:30 | `assignment-tracker-c` | #backtoschool #collegetips #LearnOnTikTok #tiktokuniversity |
| 23 | 2026-09-03 | 11:30 | `study-planner-b` | #studytok #collegetok #studywithme #careeradvice |
| 24 | 2026-09-04 | 16:00 | `semester-reset-c` | #studytips #universitytips #productivity #SchoolVibes |
| 25 | 2026-09-05 | 11:00 | `multi-semester` *(repost)* | #backtoschool #collegehacks #tiktokuniversity #FirstDayOfSchool |
| 26 | 2026-09-06 | 17:00 | `syllabus-to-calendar` *(repost)* | #studytok #collegetips #careeradvice #LearnOnTikTok |
| 27 | 2026-09-07 | — | *pending — see below* | rotate per script once chosen |
| 28 | 2026-09-08 | — | *pending — see below* | rotate per script once chosen |
| 29 | 2026-09-09 | 11:30 | `multi-semester-b` *(repost)* | #studytok #collegehacks #LearnOnTikTok #tiktokuniversity |
| 30 | 2026-09-10 | — | *pending — see below* | rotate per script once chosen |
Days 27–30 are deliberately left for you to fill with whatever is actually winning by
early September — per the README's own rule, don't judge a hook from one post, and don't
keep spending slots on one that's shown three weak attempts with no profile-visit signal.

## Tracking

Reuse the existing discipline from `performance/`: log each post's date, concept/hook id,
views, profile visits, and (once the attribution work lands) tie profile-visit spikes
back to specific posts via the App Store's traffic-source view. Do not touch Apple Ads
spend based on TikTok performance alone — they are different acquisition channels with
different decision rules.
