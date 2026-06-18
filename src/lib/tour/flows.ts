import type { Tab } from "../../App";
import { useStore } from "../store";

// A single beat of a guided tour. The controller navigates to `tab` (if set),
// optionally opens the + action menu, then the overlay spotlights the element
// carrying `data-tour={anchor}` and shows the card. `anchor: "none"` renders a
// centered card with no cutout (used for intros / outros).
export type TourStep = {
  tab: Tab | "none";
  anchor: string;
  title?: string;
  body: string;
  placement?: "auto" | "top" | "bottom";
  requireTier?: "plus" | "pro"; // step dropped on a lower tier
  openActionMenu?: boolean; // open the + overflow before spotlighting a tour-global-action-* anchor
  precondition?: () => boolean; // step dropped when this returns false (e.g. a hidden tab)
};

export type TourFlow = {
  id: string;
  title: string; // phrased as a "How to…" guide
  blurb: string; // one-line description for the Guide center
  mandatory: boolean;
  hidden?: boolean; // contextual flows (e.g. import) that auto-run, not listed in the Guide center
  steps: TourStep[];
};

const hasTab = (tab: "money" | "courses") => () => useStore.getState().bottomTabs.includes(tab);

export const FLOWS: TourFlow[] = [
  {
    id: "welcome-tour",
    title: "Take the full tour",
    blurb: "A guided lap of everything Fasti does.",
    mandatory: true,
    steps: [
      // Uses only anchors that exist regardless of whether the user has data yet,
      // so the very first run (often empty) still gets a real spotlight tour.
      { tab: "home", anchor: "none", title: "Welcome to Fasti", body: "Let's take a quick guided lap — about a minute — so you know where everything lives." },
      { tab: "home", anchor: "tour-home-view-tabs", body: "Today is home base. Flip between Today, Week, and Widgets right here." },
      { tab: "home", anchor: "tour-global-add-button", body: "Add anything — an event, a goal, or a whole schedule — from the + button." },
      { tab: "calendar", anchor: "tour-calendar-view-toggle", body: "Your calendar is the full workspace. Switch between day, week, and month views." },
      { tab: "calendar", anchor: "tour-calendar-money-view", body: "Flip on the money overlay to see paydays and expenses on your calendar." },
      { tab: "money", anchor: "tour-money-metrics", body: "Money tracks income, expenses, and net cash right alongside your schedule." },
      { tab: "money", anchor: "tour-money-quick-actions", body: "Log income or an expense in two taps." },
      { tab: "assistant", anchor: "tour-assistant-composer", body: "The Planner is your AI assistant — ask it to add events, import a schedule, or reshuffle your week in plain words." },
      { tab: "settings", anchor: "tour-settings-guide", body: "Want a refresher on any part? Replay these walkthroughs any time from here. That's the tour!" },
    ],
  },
  {
    id: "daily-weekly-loop",
    title: "How to plan your day & review your week",
    blurb: "The core loop you'll run every day.",
    mandatory: true,
    steps: [
      { tab: "home", anchor: "none", title: "Welcome to Fasti", body: "This is your Today hub. Let's walk the loop you'll run every day — it takes about a minute." },
      { tab: "home", anchor: "tour-home-time-ring", body: "Your time ring shows how much of the day, week, or month is already committed. Tap it to switch the range." },
      { tab: "home", anchor: "tour-home-view-tabs", body: "Flip between Today, Week, and Widgets here — without leaving this screen." },
      { tab: "home", anchor: "tour-home-upnext-carousel", body: "Up Next is your live queue. Swipe through what's coming and tap a card to open it." },
      { tab: "home", anchor: "tour-home-weekhealth-card", body: "Week Health scores how balanced your schedule is, so you can spot an over-packed week early." },
      { tab: "home", anchor: "tour-global-add-button", body: "Add anything from the + button. Let's open it." },
      { tab: "home", anchor: "tour-global-action-add", openActionMenu: true, body: "Add an event for a one-off, a goal for something you're building toward, or import a whole schedule." },
      { tab: "home", anchor: "tour-home-retention-card", body: "Your first-week checklist lives here. Finish these and Fasti starts planning ahead for you." },
    ],
  },
  {
    id: "workspace-calendar",
    title: "How to navigate your calendar",
    blurb: "Your full scheduling workspace.",
    mandatory: true,
    steps: [
      { tab: "calendar", anchor: "none", title: "Your calendar", body: "This is the workspace where everything you schedule comes together." },
      { tab: "calendar", anchor: "tour-calendar-view-toggle", body: "Switch between day, week, and month to zoom into one day or scan the whole month." },
      { tab: "calendar", anchor: "tour-calendar-money-view", body: "Flip on the money overlay to see paydays and expenses right on your calendar." },
    ],
  },
  {
    id: "money",
    title: "How to track your money",
    blurb: "Income, expenses, and paydays.",
    mandatory: true,
    steps: [
      { tab: "money", anchor: "none", title: "Your money hub", body: "Fasti tracks income and spending right alongside your schedule." },
      { tab: "money", anchor: "tour-money-metrics", body: "Income, expenses, and net cash at a glance for the period you're viewing." },
      { tab: "money", anchor: "tour-money-paydays", body: "Paydays shows when money lands, projected from your jobs and pay schedule." },
      { tab: "money", anchor: "tour-money-jobs", body: "Add your jobs and work schedules here — Fasti uses them to project pay and block work time." },
      { tab: "money", anchor: "tour-money-quick-actions", body: "Log income or an expense in two taps with these quick actions." },
    ],
  },
  {
    id: "tabs-settings-orientation",
    title: "How to find your way around",
    blurb: "A quick lap of every tab.",
    mandatory: true,
    steps: [
      { tab: "home", anchor: "tour-global-bottom-dock", body: "Everything is one tap away from this bottom bar. Let's do a quick lap." },
      { tab: "home", anchor: "tour-global-bottom-tab-home", body: "Today is home base — your rings, what's next, and your week's health." },
      { tab: "calendar", anchor: "tour-global-bottom-tab-calendar", body: "Calendar is the full workspace for everything you've scheduled." },
      { tab: "money", anchor: "tour-global-bottom-tab-money", precondition: hasTab("money"), body: "Money tracks income, expenses, and paydays." },
      { tab: "assistant", anchor: "tour-assistant-composer", body: "The Planner is your AI assistant — ask it to add events, import a schedule, or reshuffle your week in plain language." },
      { tab: "settings", anchor: "tour-settings-subscription-card", body: "Your plan lives here — see what's unlocked and manage your subscription." },
      { tab: "settings", anchor: "tour-settings-bottom-bar-toggle", body: "Show or hide the Courses and Money tabs from your bottom bar right here." },
      { tab: "settings", anchor: "tour-settings-guide", body: "And any time you want a refresher, replay these from the Guide section. That's the tour!" },
    ],
  },
];

// ── Contextual import flows ───────────────────────────────────────────────────
// These auto-run around a background import and are NOT listed in the Guide center.
// `import-deferred` plays when the welcome tour ends while an import is still
// processing; `import-demo` plays the moment that import is ready (or inline, if it
// was already ready when the welcome tour finished).
FLOWS.push(
  {
    id: "import-deferred",
    title: "Import (deferred)",
    blurb: "",
    mandatory: false,
    hidden: true,
    steps: [
      { tab: "none", anchor: "tour-import-banner", title: "Still importing…", body: "Your schedule is still being read. I'll skip ahead for now and pop right back the moment it's ready — no need to wait." },
    ],
  },
  {
    id: "import-demo",
    title: "How to use an imported schedule",
    blurb: "Review and add what Fasti pulled in.",
    mandatory: false,
    hidden: true,
    steps: [
      { tab: "home", anchor: "tour-import-banner", title: "Your schedule's ready", body: "Nice — your import finished. This banner appears whenever one does; tap it to jump straight to the results." },
      { tab: "import", anchor: "none", body: "On the Upload tab you can review every event Fasti pulled out, untick anything that's off, and add them all in one tap." },
      { tab: "calendar", anchor: "tour-calendar-view-toggle", body: "Added events land right here on your calendar — your week, already built. You're all set!" },
    ],
  },
);

export const flowById = (id: string): TourFlow | undefined => FLOWS.find((f) => f.id === id);
export const LISTED_FLOWS = (): TourFlow[] => FLOWS.filter((f) => !f.hidden);
