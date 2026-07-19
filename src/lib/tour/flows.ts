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

export const MAJOR_TOUR_FEATURES = [
  "planner-previews",
  "shared-events-proposals",
  "recurrence-scope",
  "workspace-goals-money",
  "links-groups",
] as const;

export type MajorTourFeature = (typeof MAJOR_TOUR_FEATURES)[number];

export type TourFlow = {
  id: string;
  title: string; // phrased as a "How to…" guide
  blurb: string; // one-line description for the Guide center
  mandatory: boolean;
  hidden?: boolean; // contextual flows (e.g. import) that auto-run, not listed in the Guide center
  covers?: MajorTourFeature[]; // powers the onboarding/help coverage audit
  steps: TourStep[];
};

const hasTab = (tab: "money" | "courses" | "people") => () => useStore.getState().bottomTabs.includes(tab);
const sharingEnabled = () => useStore.getState().sharingConfig?.sharing.enabled === true;
const proposalsEnabled = () => sharingEnabled() && useStore.getState().sharingConfig?.sharing.proposals === true;
const plannerChatEnabled = () => sharingEnabled() && useStore.getState().sharingConfig?.sharing.plannerChat === true;
const groupsEnabled = () => sharingEnabled() && useStore.getState().sharingConfig?.sharing.groups === true;

export const SETTINGS_SECTION_BY_TOUR_ANCHOR: Readonly<Record<string, string>> = {
  "tour-settings-subscription-card": "subscription",
  "tour-settings-guide": "guide",
  "tour-settings-bottom-bar-toggle": "bottomBar",
};

export function settingsSectionForTourAnchor(anchor: string | undefined): string | undefined {
  return anchor ? SETTINGS_SECTION_BY_TOUR_ANCHOR[anchor] : undefined;
}

export const FLOWS: TourFlow[] = [
  {
    id: "welcome-tour",
    title: "Take the full tour",
    blurb: "A guided lap of everything Fasti does.",
    mandatory: true,
    covers: [...MAJOR_TOUR_FEATURES],
    steps: [
      // Uses only anchors that exist regardless of whether the user has data yet,
      // so the very first run (often empty) still gets a real spotlight tour.
      { tab: "home", anchor: "none", title: "Welcome to Fasti", body: "Let's take a quick guided lap so you know where everything lives and how changes stay in your control." },
      { tab: "home", anchor: "tour-home-view-tabs", body: "Today is home base. Flip between Today, Week, and Widgets right here." },
      { tab: "home", anchor: "tour-global-add-button", body: "Add anything — an event, a goal, or a whole schedule — from the + button." },
      { tab: "calendar", anchor: "tour-calendar-view-toggle", body: "Your calendar is the full workspace. Switch between day, week, and month views." },
      { tab: "calendar", anchor: "tour-calendar-money-view", body: "Flip on the money overlay to see paydays and expenses on your calendar." },
      { tab: "money", anchor: "tour-money-metrics", body: "Money tracks income, expenses, and net cash right alongside your schedule." },
      { tab: "courses", anchor: "none", precondition: hasTab("courses"), body: "Workspace keeps courses, source material, assignments, and their calendar events connected." },
      { tab: "assistant", anchor: "tour-assistant-composer", body: "Ask Planner to reshape your schedule or update Workspace, goals, and money in plain language." },
      { tab: "assistant", anchor: "none", body: "Planner shows a Before and After preview before applying changes. Review it, then choose Apply or Cancel." },
      { tab: "calendar", anchor: "none", body: "When you edit a recurring event, Fasti asks whether to change only that occurrence, the series, or its meeting group." },
      { tab: "people", anchor: "none", precondition: sharingEnabled, body: "People lets you share an exact calendar scope while keeping ownership and permissions clear." },
      { tab: "people", anchor: "none", precondition: proposalsEnabled, body: "Edits to a shared event become proposals with a Before and After preview. Each affected person accepts or declines; in a group, the requester finalizes the accepted calendars." },
      { tab: "people", anchor: "none", precondition: sharingEnabled, body: "Invite links make it easy to connect, review a profile, and claim exactly the schedule access someone offered." },
      { tab: "people", anchor: "none", precondition: groupsEnabled, body: "Groups keep several people and a shared conversation together, with private invite links and owner-managed membership." },
      { tab: "settings", anchor: "tour-settings-subscription-card", body: "Pro also unlocks the Fasti web app, so your schedule is available from a browser when cloud sync is on." },
      { tab: "settings", anchor: "tour-settings-guide", body: "Want a refresher on any part? Replay these walkthroughs any time from here. That's the tour!" },
    ],
  },
  {
    id: "planner-previews",
    title: "How to review Planner changes",
    blurb: "Preview, apply, undo, and restore with confidence.",
    mandatory: true,
    covers: ["planner-previews"],
    steps: [
      { tab: "assistant", anchor: "tour-assistant-composer", title: "Ask for the outcome", body: "Tell Planner what should change. It can add, edit, move, or remove events and update other parts of Fasti." },
      { tab: "assistant", anchor: "none", body: "Schedule previews compare Before and After by day, event, and changed field, including tasks, recurrence, links, locations, and money details." },
      { tab: "assistant", anchor: "none", body: "Workspace, goal, and money requests get the same review gate in an app-data preview." },
      { tab: "assistant", anchor: "none", body: "Nothing in a gated request changes until you choose Apply. Choose Cancel when the preview is not what you meant." },
      { tab: "assistant", anchor: "none", body: "After applying, Undo restores the prior snapshot. A schedule change can also be restored if you change your mind again." },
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
      { tab: "people", anchor: "none", precondition: sharingEnabled, body: "People is where shared schedules, chats, and confirm-before-applying calendar proposals live." },
      { tab: "settings", anchor: "tour-settings-subscription-card", body: "Your plan lives here — see what's unlocked and manage your subscription." },
      { tab: "settings", anchor: "tour-settings-bottom-bar-toggle", body: "Show or hide the Courses and Money tabs from your bottom bar right here." },
      { tab: "settings", anchor: "tour-settings-guide", body: "And any time you want a refresher, replay these from the Guide section. That's the tour!" },
    ],
  },
  {
    id: "student-workspace",
    title: "How to plan a student week",
    blurb: "Classes, syllabi, deadlines, study time, and conflicts.",
    mandatory: true,
    steps: [
      { tab: "courses", anchor: "none", precondition: hasTab("courses"), title: "Your student workspace", body: "Workspace keeps courses, syllabi, readings, assignments, and class-linked events together." },
      { tab: "import", anchor: "none", body: "Import a screenshot, PDF, syllabus, or pasted schedule to turn school information into editable calendar items." },
      { tab: "home", anchor: "tour-home-weekhealth-card", body: "Week Health highlights overloaded days and conflict risk before the week gets away from you." },
      { tab: "assistant", anchor: "tour-assistant-composer", body: "Ask the Planner for study blocks, exam prep, deadline cleanup, or a safer version of a packed week." },
    ],
  },
  {
    id: "people-getting-started",
    title: "How to get started with People",
    blurb: "Choose a username, connect safely, and coordinate together.",
    mandatory: true,
    steps: [
      { tab: "people", anchor: "none", precondition: sharingEnabled, title: "Your People profile", body: "Your username is how friends find you. It starts from your onboarding name, and you can change it any time in Settings." },
      { tab: "people", anchor: "none", precondition: sharingEnabled, body: "Search a username, use a profile link, or invite someone from your contacts. A connection request always needs their approval." },
      { tab: "people", anchor: "none", precondition: sharingEnabled, body: "Share only the events and details you choose. You can set dates, categories, permissions, and automatic updates for every share." },
      { tab: "people", anchor: "none", precondition: proposalsEnabled, body: "A shared-calendar edit becomes a proposal with a preview before it applies. Each affected person accepts or declines for their own calendar." },
      { tab: "people", anchor: "none", precondition: groupsEnabled, body: "Groups bring connected people into one private conversation, with invite links and owner-controlled membership." },
      { tab: "settings", anchor: "tour-settings-guide", precondition: sharingEnabled, body: "This guide stays in Settings with the rest of your mini walkthroughs, ready whenever you want a refresher." },
    ],
  },
  {
    id: "people-shared-approvals",
    title: "How to share schedules safely",
    blurb: "Shared events, permissions, previews, and approvals.",
    mandatory: true,
    covers: ["shared-events-proposals", "planner-previews"],
    steps: [
      { tab: "people", anchor: "none", precondition: sharingEnabled, title: "Shared schedules", body: "Connect with someone, share a calendar scope, and decide what details they can see or suggest edits for." },
      { tab: "people", anchor: "none", precondition: sharingEnabled, body: "Shared copies keep their owner and source visible. View-only, edit, and delete permissions control what another person may request." },
      { tab: "people", anchor: "none", precondition: proposalsEnabled, body: "A shared-event edit becomes a proposal with a Before and After preview. The owner's calendar stays unchanged while it is pending." },
      { tab: "people", anchor: "none", precondition: proposalsEnabled, body: "Every affected person accepts or declines from the conversation. In a group, the requester is the master who finalizes the change for everyone who accepted." },
      { tab: "people", anchor: "none", precondition: plannerChatEnabled, body: "Group messages, planner requests, proposal cards, and notifications name their sender so everyone can see who said or requested what." },
      { tab: "assistant", anchor: "tour-assistant-composer", precondition: plannerChatEnabled, body: "Planner chat can coordinate a shared schedule, but changes to another person's events still become confirm-gated proposals." },
    ],
  },
  {
    id: "recurrence-scope",
    title: "How to edit recurring events",
    blurb: "Choose one occurrence, a series, or a meeting group.",
    mandatory: true,
    covers: ["recurrence-scope"],
    steps: [
      { tab: "calendar", anchor: "tour-calendar-view-toggle", title: "Start from the occurrence", body: "Open the recurring event on the date you want to change, then edit its details or completion state." },
      { tab: "calendar", anchor: "none", body: "Only this day detaches that occurrence, so the rest of the recurring series keeps its original details." },
      { tab: "calendar", anchor: "none", body: "All occurrences updates the recurring series, including future dates generated from it." },
      { tab: "calendar", anchor: "none", body: "For linked meetings with the same identity, Fasti can also offer only this event or every matching meeting in the group." },
      { tab: "calendar", anchor: "none", body: "Review any conflict warning before confirming the scope. You can cancel without changing the event." },
    ],
  },
  {
    id: "workspace-goals-money",
    title: "How to plan Workspace, goals & money",
    blurb: "Keep plans, progress, and costs connected.",
    mandatory: true,
    covers: ["workspace-goals-money", "planner-previews"],
    steps: [
      { tab: "courses", anchor: "none", precondition: hasTab("courses"), title: "One connected plan", body: "Workspace holds courses, source material, assignments, and linked calendar events so deadlines stay tied to their context." },
      { tab: "home", anchor: "tour-global-action-goal", openActionMenu: true, body: "Create a goal from +, then track its milestones and progress from Today." },
      { tab: "money", anchor: "tour-money-metrics", body: "Money combines work, income, expenses, debts, and goals with the dates already on your calendar." },
      { tab: "assistant", anchor: "tour-assistant-composer", body: "Ask Planner to update Workspace, goals, work profiles, expenses, debts, or other money details in plain language." },
      { tab: "assistant", anchor: "none", body: "Planner shows these app-data edits in a Before and After preview. Check each item, then Apply or Cancel the full request." },
    ],
  },
  {
    id: "sharing-links-groups",
    title: "How to use sharing links & groups",
    blurb: "Invite people, control access, and plan together.",
    mandatory: true,
    covers: ["links-groups", "shared-events-proposals"],
    steps: [
      { tab: "people", anchor: "none", precondition: sharingEnabled, title: "Invite with a link", body: "Share your Fasti profile link when someone is not connected yet. They can open it, review your profile, and send or accept the connection." },
      { tab: "people", anchor: "none", precondition: sharingEnabled, body: "A schedule link carries the scope you chose: dates, categories, details, and permissions. The recipient reviews it before claiming access." },
      { tab: "people", anchor: "none", precondition: groupsEnabled, body: "Create a group for several connected people, add members directly, or send the group's private invite link." },
      { tab: "people", anchor: "none", precondition: groupsEnabled, body: "Group conversations keep planning in one place and label every sender. Owners can rename the group, manage members, refresh invites, or disband it." },
      { tab: "people", anchor: "none", precondition: proposalsEnabled, body: "For a group proposal, each person responds for their own calendar. The requester is the master and finalizes once the accepted participant list is ready." },
      { tab: "people", anchor: "none", precondition: sharingEnabled, body: "You stay in control: update a share's scope, revoke access, leave an incoming share, or remove a connection from People." },
    ],
  },
  {
    id: "web-app-access",
    title: "How to use the web app",
    blurb: "Open Fasti from a browser with Pro cloud sync.",
    mandatory: true,
    steps: [
      { tab: "settings", anchor: "tour-settings-subscription-card", title: "Fasti on the web", body: "The web app is included with Pro and uses your signed-in cloud sync account to verify access." },
      { tab: "settings", anchor: "tour-settings-subscription-card", body: "Use the same Apple or Google account as the mobile app, then open getfasti.com/app from a browser." },
      { tab: "settings", anchor: "tour-settings-guide", body: "You can replay this guide any time from Settings if you want the web app link again." },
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
export const LISTED_FLOWS = (): TourFlow[] => FLOWS.filter((flow) => (
  !flow.hidden && flow.steps.some((step) => !step.precondition || step.precondition())
));
