# Fasti

A smart **schedule copilot** for students & part-time workers — it doesn't just store your week, it diagnoses whether your week actually *works*. iOS + Android (Capacitor) with a smooth, minimal, animated, haptic-rich UI.

**Planning backend:** server-side only. No provider keys ship in the app; the client only talks to the
local or hosted API proxy, which calls the private planning service with your credentials.

## Stack
- **App:** React 19 + Vite + TypeScript + Tailwind v4
- **Animation:** `motion` (Framer Motion) · **Haptics:** `@capacitor/haptics`
- **Native:** Capacitor 7 (iOS + Android)
- **Planning service:** private server-side provider client

## Features
- Animated onboarding wizard ("what should your schedule understand?")
- Calendar with week strip, day view, recurring events, add/edit/delete
- **Import engine** — upload a timetable/work-schedule screenshot, PDF, or paste text →
  the planning service extracts events with confidence scores → you review & confirm
- **Life Diagnostics** — Life Load score, study-load, pay forecast, sleep feasibility,
  tight-transition detection, daily load bars (computed locally)
- **Weekly diagnosis** — the planning service writes a punchy, numbers-grounded weekly readout
- **Copilot chat** — ask anything about your week; it can propose & add events for you
- Haptics + spring animations on every interaction

## Money view & goals
- **Trends & projection** (`components/MoneyGraph.tsx`, `lib/money.ts → periodSeries / projectMoney`):
  tapping the money summary opens a graph of **revenue, expenses and net** over recent periods
  (actuals, including punctual amounts) — toggle the metric to isolate a line, and switch the period
  (weekly / bi-weekly / monthly). Below it, **Projected (recurring)** cards estimate revenue, expenses
  and net for **Week / 2 weeks / Month / Year**, derived from your recurring shifts and expenses.
- **Punctual money** (`components/ExpenseSheet.tsx`, `flow` on `Expense`): quick **+ Income / − Expense**
  buttons in the money view log a one-off amount. Income adds to take-home and net (e.g. an extra $30
  tip → totals go up by $30); expenses deduct. Each entry is dated, optionally recurring, and editable;
  income items render green with a coins icon, expenses red.

- **Money in the Calendar tab** (`components/MoneyCalendar.tsx`): a $ toggle in the Calendar header
  flips between the schedule and a money view structured like the calendar — a **Weekly / Bi-weekly /
  Monthly** period selector with prev/next nav, a take-home / expenses / net summary (gross + learned
  pay-cut %), and a list of money items (work-shift income in green, expenses in red, each tappable to
  edit). Add expenses inline.
- **Goal icons** use the full emoji set (`components/EmojiPicker.tsx`, `lib/emojis.ts`): a categorized
  grid (smileys, people, nature, food, travel, activities, objects, symbols) plus a "type or pick any
  emoji" field that pops the device's emoji keyboard for anything not in the grid.
- **Swipeable goals** (`components/GoalCarousel.tsx`): with more than one goal/journey the cards become
  a horizontal swipe carousel with pagination dots and a **View all** button that opens the full list.
- **Goals** (`lib/goals.ts`, `components/GoalEditor.tsx`, `GoalCard`, `GoalsSection`): create **money
  goals** (save $X for a trip — target, saved, destination, deadline) or **journey goals** (e.g. "Get
  abs", measured from a start date) from the **"+" menu → New goal**. Money goals live in the money
  view with a progress bar, one-tap *Add savings*, and rotating contextual nudges (halfway congrats,
  "packing list for {dest}?", "prices may be lower this week"); journey goals show on Today under
  **Journeys** with months-elapsed progress and milestone cheers.
- **New-info prompt for existing users** (`components/FeatureInfoPrompt.tsx`, `featurePrompts` in the
  store): when the app adds profile fields (pay region, pay-cut %, invest %, projection length), already
  -onboarded users get a one-time sheet to fill them in — keyed/dismissable so it never nags.

## Notifications, widgets & billing
- **Local notifications** (`lib/notify.ts`, `components/NotificationController.tsx`): real on-device
  scheduling via `@capacitor/local-notifications` — per-event reminders (with lead time, location and
  commute method in the body), a daily end-of-day check-in nudge, and an optional morning summary.
  The controller re-syncs whenever events/prefs change; **Settings → Notifications** has a master
  toggle, per-type toggles, lead-time (10/15/30/60 m) and hour pickers, plus a "Send a test". Web
  falls back to the Notification API. (The plan is computed everywhere; native delivery requires the
  plugin — Android is synced; run `npx cap sync ios` in Xcode to register it on iOS.)
- **Widgets dashboard** (`components/WidgetsBoard.tsx`): a customizable in-app widget board (3rd
  segment on Today) with Today summary, Next event, Time-used ring, Study load, Pay forecast (tier-
  gated) and Ask-copilot widgets. Edit mode reorders/removes/adds widgets. *Note:* true OS
  home-screen widgets need native WidgetKit (iOS) / AppWidget (Android) extensions — those Swift/Kotlin
  targets are the next step; the in-app board is the data + design source they'd render.
- **Subscriptions billed monthly** (`store.subscribe/reconcileBilling`): the Paywall has a
  **Monthly / Yearly** toggle (with yearly savings %), and subscribing records `{ interval, startedAt,
  renewsAt, status }` with the renewal exactly one period out (verified: monthly → +30 days).
  **Settings → Subscription** shows *"Billed monthly · Renews <date>"* with switch-interval and cancel
  (cancel keeps access until period end, then downgrades). `reconcileBilling()` runs on launch to roll
  the renewal date forward (simulating recurring charges) and expire cancelled plans. This is the
  single integration point for real StoreKit / Play Billing — wire the purchase + renewal callbacks to
  `subscribe()` / `reconcileBilling()`.

## Commute methods, cancelling & recurring edits
- **Per-event commute method** (`lib/commute.ts`): pick walk / bike / transit / car on any event with
  a location. A **Commute check** card on Today (Plus+) geocodes both ends (`/api/geocode`, OSM),
  estimates travel for each method, and if you won't make the next transition in time it shows the
  tight gap and a one-tap **"Switch to {faster method}"** that fits the window. (Free sees a locked teaser.)
- **Cancel an event** (`event.cancelled`): a *Mark cancelled* toggle in the editor. Cancelled events
  render struck-through and are **excluded from pay, hours, load and the time ring** — ideal for a
  dropped shift without deleting it.
- **Recurring drag → this / all** (`CalendarScreen`): dragging a recurring block to swap prompts
  *"Only this day"* (detaches that date via `exDates` + creates a one-off) or *"All occurrences"*
  (moves the series). Before "all", it **looks ahead** at the next occurrences and warns about any
  events the new time would overlap.

## Study Plans, Chat Previews & Daily Check-Ins
- **Study game plans** (`/api/gameplan`, **Pro**): ask the copilot *"make a study game plan for my
  COEN 244 midterm on June 12"* and it spreads the syllabus topics into dated study sessions in your
  free time up to the exam. Fully dynamic refinement in chat — *"cram it into 3 days, more on the
  weekend"*, *"2h Monday"*, *"move pointers to Friday"* — re-balances and **replaces** the prior plan.
  Stored syllabi (per course) are used when present; otherwise topics are inferred.
- **Chat change previews + rewind** (`components/SchedulePreview.tsx`): every calendar edit the
  copilot makes is applied through an undoable `ChangeSet` (`store.applyChanges`) and shown as a
  **Before / After** mini-schedule (a single day, or a whole-week grid for plans) that animates into
  place — with a **Rewind this change** button to revert.
- **End-of-day check-in** (`components/CheckIn.tsx`): after ~4pm (or once the day's events are past)
  a card appears on Today: *"How did today go?"* → a 4-step flow (time manageable? · needed more
  commute time? · which events you did/didn't do · free text). On submit it saves the reflection and
  (**Plus+**) asks the planning service for concrete fixes — **reschedules missed events**, adds commute
  buffers, lightens overloaded days — shown as the same animated preview with rewind.

### In-chat upsell & seamless upgrade (`components/UpsellCard.tsx`)
When a Free/Plus user asks the copilot for something above their tier, it doesn't silently fail — it
replies conversationally (*"creating and editing events from chat is a Plus power…"*) and shows a rich
**UpsellCard**: the exact ability they asked for (highlighted) **plus** the other perks of that tier,
the price, and a one-tap upgrade. The blocked request costs **no planner ask**. Tapping upgrade opens the
Paywall pre-selected to the needed tier; on activation the chat says *"You're on Plus now — here you
go ✨"* and **auto-fulfils the original request** (with the usual before/after preview + rewind) — no
re-typing.

### Tiering (drives conversion without frustrating)
- **Free**: chat *answers* (5 planner asks/mo), 2 starter schedule imports, daily check-in reflection, manual reschedule. After those are used, a non-expiring pack of 2 extra uploads is available for CA$4.99. AI syllabus import starts with Plus.
- **Plus**: **CA$6.99/mo** or **CA$59.99/yr**; the copilot *edits your calendar* from chat, planner fixes from check-ins, 60 imports/mo, 100 asks/mo, and AI syllabus import.
- **Pro**: **CA$13.99/mo** or **CA$119.99/yr**; study **game plans**, 200 imports/mo, 300 planner asks/mo. Locked features show an inline upgrade nudge at the
  exact moment of value rather than a hard wall.

## Today tab, Time ring & drag-to-swap
- **Unified Today tab** (`screens/HomeScreen.tsx`): a **Today / Week** segmented control. *Today*
  shows the Time ring, your next event, a rolling **For you** card, and today's schedule. *Week*
  shows weekly stats, the diagnosis, the daily-load bars, and your notes. (The separate Coach
  tab was removed — its tips, recommendations and notes now live here.)
- **Time ring** (`components/TimeRing.tsx`, `lib/diagnostics.ts → timeBudget`): a segmented donut
  showing how the week's 168 h are dispatched (sleep, each category, study, free), color-coded for
  health (green = balanced, amber = tight, red = overloaded). Tap it for a full breakdown sheet
  with a legend (hours + %) per slice.
- **Rolling "For you" card**: auto-advancing + swipeable, cycling through stop suggestions,
  planning recommendations and tips.
- **Stop suggestions** (`lib/stops.ts`): learns your usual stops (coffee, gas, groceries…) from
  past events and proposes adding one before an upcoming destination when there's enough buffer —
  one tap creates the stop and links it to the destination.
- **Drag-to-swap & multi-select** (`screens/CalendarScreen.tsx`): drag any day block onto another
  to **swap their time slots** — the swap only commits on drop (release elsewhere and it springs
  back). **Select** mode lets you multi-pick blocks (checkboxes, bulk delete); dragging a selected
  block onto a target swaps it and shifts the rest of the group by the same delta.
- **Maps mini-map**: the app-wide maps sheet (`components/GlobalMapsSheet.tsx`) shows an embedded
  OpenStreetMap preview (`components/MiniMap.tsx`, Leaflet, no API key — geocoded via `/api/geocode`)
  above Directions / Show place / Apple / Google. It's a single global sheet, so it never nests.

## Event dependencies (links)
- Events can depend on each other — e.g. **"Renew passport" → "Flight to Paris"**. Stored as
  `links` in the store (`requires` or `related`, with a reason and whether the planner or you made it).
- **Smart detection on creation** (`components/LinkDetector.tsx`, `lib/links.ts`): when events are
  added (manual / import / copilot), an instant local heuristic *and* the planning service (`/api/links`)
  detect likely dependencies and surface a "Looks connected" sheet — accept or dismiss. (This
  detection does not consume the user's monthly planner quota.)
- **Manual linking**: the event editor has a *Linked events* section — link/unlink any event and
  choose the relationship (this needs that first / that needs this first / just related).
- **Reschedule prompt**: moving a linked event opens *"You moved a linked event"* and offers to
  shift the linked event(s) by the same delta.
- **Auto-categorization**: every event is categorized — local keyword inference as you type the
  title (`inferCategory`) plus planner categorization on import/copilot. Manual category choice always wins.

## Maps, Coach & comments
- **Apple / Google Maps** (`src/lib/maps.ts`, `components/LocationLink.tsx`): every event location
  is tappable and opens an action sheet — **Directions** or **Show place** in your preferred maps
  app, plus explicit Apple Maps / Google Maps rows. No API keys (uses universal `maps.apple.com` /
  `google.com/maps` links). Default provider auto-resolves (Apple on iOS, Google elsewhere) and is
  configurable in **Settings → Maps app**.
- **Coach tab** (`screens/CoachScreen.tsx`): a *rolling* tips & tricks carousel (auto-advances +
  swipeable, localized) and **planning recommendations** tailored to your actual week via
  `/api/recommend`.
- **Comments / notes**: jot reflections about your week; **Ask planner to weigh in** appends a short,
  context-aware planning comment that reads your real events and diagnostics.

## Subscriptions, languages & theming
- **Tiers** (`src/lib/tiers.ts`): Free / Plus / Pro with enforced limits — uploads/month,
  active-event cap, planner asks/month, plus feature gates (pay forecast, recurring schedules,
  travel warnings, accent themes). The backend also applies per-install monthly cost guards
  to AI routes so client-side limits cannot be the only protection. Usage resets monthly. A Paywall sheet handles upgrades;
  hitting any limit opens it. Manage from **Settings → Subscription**.
- **Languages** (`src/lib/i18n.ts`): English, Spanish, French, German, Portuguese. The system
  language is auto-detected on first launch (`navigator.languages`) and falls back to English.
  The whole UI re-translates instantly, and the copilot/diagnosis reply in the chosen
  language. Change in **Settings → Language**.
- **Appearance** (`src/lib/tiers.ts` accents + `index.css` `[data-theme]`/`[data-accent]`):
  Light & Dark mode for everyone; six accent themes (Aurora free; Ocean/Sunset for Plus;
  Forest/Rose/Graphite for Pro). Locked themes show a lock and route to the paywall.

## Run it (web + API)
```bash
cp .env.example .env          # project/location/model are pre-filled from your provider setup
gcloud auth application-default login   # one-time: gives the server planning-service access
npm install
npm run dev                   # vite on :5173, API on :8787 (vite proxies /api → :8787)
```
Open http://localhost:5173

## Planning Service Configuration
All in `.env` (see `.env.example`):
- `GOOGLE_CLOUD_PROJECT` — your configured provider project
- `GOOGLE_CLOUD_BILLING_EXPORT_TABLE` — optional full Standard/Detailed Cloud Billing BigQuery table ID; this powers the live Google Cloud cost panel in the admin Finance tab
- `GOOGLE_CLOUD_BILLING_PROJECT_ID` — project ID to include in the export query (defaults to `GOOGLE_CLOUD_PROJECT`)
- `GOOGLE_CLOUD_BILLING_QUERY_PROJECT` — project that runs the BigQuery query (defaults to the export table's project)
- `GOOGLE_CLOUD_LOCATION` — Cloud Run / Cloud Tasks region
- `VERTEX_LOCATION` — Gemini Enterprise endpoint (`us`, `eu`, or `global`)
- `PLANNING_MODEL` — default planning model (`gemini-3.6-flash`)
- `PLANNER_FAST_MODEL` / `EXTRACT_FAST_MODEL` — latency-sensitive model (`gemini-3.5-flash-lite`)
- `PLANNER_STRONG_MODEL` / `EXTRACT_MODEL` — quality-sensitive model (`gemini-3.6-flash`)
- `FLASHCARD_MODEL` — flashcard generation model; defaults to full `gemini-3.5-flash` for predictable latency while its 3.6 quality-gate path is tuned
- Auth: Application Default Credentials (local) **or** `GOOGLE_APPLICATION_CREDENTIALS`
  (service-account JSON, recommended for Cloud Run / production).

### Live Google Cloud costs

The admin Finance tab reads actual net charges from the Cloud Billing Standard or
Detailed usage export in BigQuery. Enable the export in Cloud Billing, grant the
Cloud Run service account BigQuery Job User on the query project and BigQuery Data
Viewer on the export dataset, then set the three `GOOGLE_CLOUD_BILLING_*` values
above. The panel refreshes every five minutes and on demand. “Real time” here means
near-real-time: Google documents that cost reporting and BigQuery export latency
varies by service, commonly up to a day.

## Build for mobile
```bash
npm run build          # builds web (dist/) + server bundle (dist-server/)
npx cap sync           # copies web assets into iOS + Android

npm run android        # opens Android Studio
npm run ios            # opens Xcode (needs full Xcode + UTF-8 locale for pods)
```

### Native API endpoint
On device there is no `localhost` server, so point the app at your deployed API:
```bash
# .env (build-time)
VITE_API_BASE="https://api.getfasti.com"
```
Deploy `server.ts` (e.g. Cloud Run in the same project) and set `VITE_API_BASE` before
`npm run build && npx cap sync`.

> Note for iOS pods: if `pod install` fails with a Unicode/ASCII error, run it with a UTF-8
> locale: `LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8 pod install` inside `ios/App`.

## Project layout
```
server.ts              # Express API → planning-service proxy (extract / assistant / diagnose)
src/
  lib/                 # store (zustand), diagnostics engine, date utils, planner client, haptics
  components/          # ui primitives (motion+haptics), EventEditor sheet
  screens/             # Onboarding, Home/Insights, Calendar, Assistant, Import
capacitor.config.ts    # appId com.getfasti.app
```
