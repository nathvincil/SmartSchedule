import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  FLOWS,
  LISTED_FLOWS,
  MAJOR_TOUR_FEATURES,
  SETTINGS_SECTION_BY_TOUR_ANCHOR,
  flowById,
  settingsSectionForTourAnchor,
  type TourFlow,
} from "../src/lib/tour/flows";
import {
  DISCOVERABLE_FEATURES,
  FEATURE_NUDGE_META,
  featureNudgeDismissKey,
  pickNudgeCandidate,
  sanitizeUnusedFeatures,
} from "../src/lib/featureNudges";
import { migrateTodayCards, TODAY_CARDS_VERSION, useStore } from "../src/lib/store";
import type { SharingConfig } from "../src/lib/types";
import { WORKSPACE_NAV_ITEMS } from "../src/lib/workspaceNavigation";
import { LANGS, translate } from "../src/lib/i18n";
import { useTour } from "../src/lib/tour/controller";

const enabledSharing: SharingConfig = {
  ok: true,
  sharing: {
    enabled: true,
    chat: true,
    groups: true,
    proposals: true,
    plannerChat: true,
    icsFeed: true,
  },
  limits: {
    maxRecipientsPerShare: 20,
    maxEventsPerShare: 1_000,
    maxActiveSharesFree: 2,
  },
};

function guideText(flow: TourFlow): string {
  return [translate("en", flow.title), translate("en", flow.blurb), ...flow.steps.flatMap((step) => [step.title ? translate("en", step.title) : "", translate("en", step.body)])]
    .join(" ")
    .toLowerCase();
}

function requireGuideTerms(flowId: string, terms: RegExp[]): void {
  const flow = flowById(flowId);
  assert.ok(flow, `missing guide ${flowId}`);
  const text = guideText(flow);
  for (const term of terms) assert.match(text, term, `${flowId} must mention ${term}`);
}

const ids = FLOWS.map((flow) => flow.id);
assert.equal(new Set(ids).size, ids.length, "tour flow ids must be unique");

const welcome = flowById("welcome-tour");
assert.ok(welcome, "welcome tour must exist");
const wp21FlowIds = ["grades", "flashcards", "pomodoro", "leaderboard-xp", "performance-analytics"] as const;
assert.equal(MAJOR_TOUR_FEATURES.length, 10, "WP21 must expand the major-feature audit from 5 to 10 contracts");
for (const id of wp21FlowIds) {
  const flow = flowById(id);
  assert.ok(flow, `missing WP21 guide ${id}`);
  assert.equal(flow.mandatory, false, `${id} must stay contextual rather than forced`);
  assert.equal(flow.hidden, undefined, `${id} must remain visible in GuideCenter`);
  assert.deepEqual(flow.covers, [id], `${id} must own its matching major-feature contract`);
}
for (const feature of MAJOR_TOUR_FEATURES) {
  assert.ok(welcome.covers?.includes(feature), `welcome tour must cover ${feature}`);
  assert.ok(
    FLOWS.some((flow) => !flow.hidden && flow.id !== welcome.id && flow.covers?.includes(feature)),
    `Settings guides must include detailed coverage for ${feature}`,
  );
}

requireGuideTerms("welcome-tour", [
  /before/, /after/, /apply/, /cancel/,
  /recurring/, /occurrence/, /series/, /meeting group/,
  /shared event/, /proposal/, /accept/, /decline/,
  /workspace/, /goals/, /money/,
  /invite links/, /groups/,
]);
requireGuideTerms("planner-previews", [/before/, /after/, /apply/, /cancel/, /undo/, /restore/, /workspace/, /goal/, /money/]);
requireGuideTerms("people-shared-approvals", [/shared/, /permission/, /proposal/, /before/, /after/, /owner/, /accept/, /decline/, /requester/, /master/, /sender/]);
requireGuideTerms("people-getting-started", [/username/, /invite/, /share/, /permission/, /proposal/, /group/, /settings/]);
requireGuideTerms("sharing-links-groups", [/invite/, /group/, /sender/, /requester/, /master/, /accept/]);
requireGuideTerms("recurrence-scope", [/only this day/, /all occurrences/, /series/, /group/, /conflict/, /cancel/]);
requireGuideTerms("workspace-goals-money", [/workspace/, /goal/, /money/, /before/, /after/, /apply/, /cancel/]);
requireGuideTerms("sharing-links-groups", [/profile link/, /schedule link/, /scope/, /group/, /invite link/, /revoke/]);
requireGuideTerms("today-widgets", [/launch week/, /move/, /hide/, /add|restore/, /today/]);
requireGuideTerms("grades", [/score/, /weight/, /final/, /gpa/, /plus|pro/]);
requireGuideTerms("flashcards", [/syllabus|source/, /15/, /weak/, /reveal/, /plus|pro/, /monthly/]);
requireGuideTerms("pomodoro", [/start/, /pause/, /break/, /today/, /5 xp/]);
requireGuideTerms("leaderboard-xp", [/early/, /on-time/, /pomodoro/, /streak/, /subject/, /level/, /privacy|academic detail/]);
requireGuideTerms("performance-analytics", [/course/, /semester/, /year/, /plus/, /pro/, /5/, /30/, /month/]);

const welcomeWorkspace = welcome.steps.find((step) => step.tab === "courses");
assert.ok(welcomeWorkspace, "welcome tour must still visit Workspace");
assert.match(translate("en", welcomeWorkspace.body), /Grades.*Milestones.*Leaderboard.*Pomodoro.*Performance.*Money/, "welcome Workspace copy must name every WP20 destination");
const money = flowById("money");
assert.equal(money?.steps[0]?.anchor, "tour-workspace-nav-money", "Money guide must begin on the Workspace Money card");
assert.equal(money?.steps[0]?.workspaceSurface, "list", "Money guide must reveal the Workspace grid before spotlighting its card");

const widgetGuide = flowById("today-widgets");
assert.ok(widgetGuide?.steps.some((step) => step.homeView === "widgets" && step.anchor === "tour-home-widgets-panel"), "widget guide must open the real Widgets surface");
assert.ok(welcome.steps.some((step) => step.homeView === "widgets" && step.anchor === "tour-home-widget-launch-row"), "welcome tour must visibly demonstrate the Launch Week widget");
assert.deepEqual(migrateTodayCards(["ring", "upnext"], 1), ["launch", "ring", "upnext"], "legacy layouts must receive Launch Week once");
assert.deepEqual(migrateTodayCards(["ring", "upnext"], TODAY_CARDS_VERSION), ["ring", "upnext"], "current layouts must preserve a deliberate Launch Week hide");
assert.deepEqual(migrateTodayCards(["ring", "commute", "upnext"], 2), ["ring", "upnext"], "the standalone commute card must migrate into Up next");
assert.deepEqual(migrateTodayCards(["ring", "commute"], 2), ["ring", "upnext"], "a saved commute-only layout must retain leave-by through Up next");
assert.deepEqual(migrateTodayCards(["launch", "ring", "upnext", "tips", "goals"], 1), ["upnext", "launch"], "the shipped legacy default must migrate to Up next first");
assert.deepEqual(migrateTodayCards(["launch", "ring", "upnext", "tips", "goals"], 3), ["upnext", "launch"], "the pre-v4 default must migrate to Up next first");
assert.deepEqual(migrateTodayCards(["launch", "upnext"], 3), ["upnext", "launch"], "the compact old default must migrate to Up next first");
assert.deepEqual(migrateTodayCards(["launch", "upnext"], 4), ["upnext", "launch"], "the persisted v4 compact default must migrate to Up next first");
assert.deepEqual(migrateTodayCards(["launch", "upnext"], TODAY_CARDS_VERSION), ["launch", "upnext"], "a current user reorder must remain untouched");

assert.deepEqual(
  WORKSPACE_NAV_ITEMS.map(({ id, target }) => ({ id, target })),
  [
    { id: "courses", target: { kind: "workspaceView", value: "list" } },
    { id: "grades", target: { kind: "sheet", value: "grades" } },
    { id: "milestones", target: { kind: "workspaceView", value: "milestones" } },
    { id: "leaderboard", target: { kind: "workspaceView", value: "leaderboard" } },
    { id: "pomodoro", target: { kind: "sheet", value: "pomodoro" } },
    { id: "performance", target: { kind: "workspaceView", value: "performance" } },
    { id: "money", target: { kind: "tab", value: "money" } },
  ],
  "Workspace sub-navigation must keep every labeled entry wired to its intended destination",
);
for (const item of WORKSPACE_NAV_ITEMS) {
  for (const lang of LANGS) {
    assert.notEqual(translate(lang, item.labelKey), item.labelKey, `${lang} must translate ${item.labelKey}`);
  }
}

const remainingMoneySteps = FLOWS.flatMap((flow) => flow.steps).filter((step) => step.tab === "money");
assert.ok(remainingMoneySteps.length > 0, "direct Money tour navigation must remain available");
assert.ok(remainingMoneySteps.every((step) => !step.precondition), "Money tour steps must not depend on dock membership");
assert.ok(remainingMoneySteps.every((step) => step.anchor !== "tour-global-bottom-tab-money"), "no tour may target the removed Money dock icon");

for (const flow of FLOWS) {
  assert.ok(flow.title.trim(), `${flow.id} needs a title`);
  for (const [index, step] of flow.steps.entries()) {
    const englishBody = translate("en", step.body);
    assert.ok(englishBody.trim(), `${flow.id} step ${index + 1} needs body copy`);
    assert.ok(englishBody.length <= 190, `${flow.id} step ${index + 1} is too long for compact tour viewports`);
    if (step.anchor.startsWith("tour-settings-")) {
      assert.ok(settingsSectionForTourAnchor(step.anchor), `${step.anchor} must reveal its Settings section`);
    }
    if (step.anchor.startsWith("tour-global-action-")) {
      assert.equal(step.openActionMenu, true, `${step.anchor} needs the + menu open`);
    }
  }
}

assert.deepEqual(
  Object.keys(SETTINGS_SECTION_BY_TOUR_ANCHOR).sort(),
  ["tour-leaderboard-privacy", "tour-pomodoro-session-length", "tour-settings-guide", "tour-settings-subscription-card"],
);
assert.equal(settingsSectionForTourAnchor("none"), undefined);

const wp21CopyKeys = new Set(wp21FlowIds.flatMap((id) => {
  const flow = flowById(id)!;
  return [flow.title, flow.blurb, ...flow.steps.flatMap((step) => [step.title || "", step.body])].filter((value) => value.startsWith("tour.wp21."));
}));
wp21CopyKeys.add(welcomeWorkspace.body);
wp21CopyKeys.add(money!.steps[0].title!);
wp21CopyKeys.add(money!.steps[0].body);
for (const key of wp21CopyKeys) {
  for (const lang of LANGS) assert.notEqual(translate(lang, key), key, `${lang} must translate ${key}`);
}

const anchorOwnerFiles: Record<string, string> = {
  "tour-grades-gpa": "../src/components/GradesSheet.tsx",
  "tour-grades-add-grade": "../src/components/GradesSheet.tsx",
  "tour-grades-weight": "../src/components/GradesSheet.tsx",
  "tour-grades-what-if": "../src/components/GradesSheet.tsx",
  "tour-flashcards-generate": "../src/components/FlashcardReview.tsx",
  "tour-flashcards-review": "../src/components/FlashcardReview.tsx",
  "tour-flashcards-reveal": "../src/components/FlashcardReview.tsx",
  "tour-pomodoro-control": "../src/components/PomodoroTimer.tsx",
  "tour-pomodoro-session-length": "../src/components/PomodoroSettings.tsx",
  "tour-home-pomodoro-card": "../src/screens/HomeScreen.tsx",
  "tour-xp-level-summary": "../src/components/XpLevelSummary.tsx",
  "tour-leaderboard-ranking": "../src/screens/CourseHubScreen.tsx",
  "tour-leaderboard-privacy": "../src/components/SocialProfileSettings.tsx",
  "tour-performance-scope": "../src/components/PerformanceAnalytics.tsx",
  "tour-performance-chart": "../src/components/PerformanceAnalytics.tsx",
  "tour-performance-insights": "../src/components/PerformanceAnalytics.tsx",
};
const ownerSources = new Map<string, string>();
for (const file of new Set(Object.values(anchorOwnerFiles))) {
  ownerSources.set(file, await readFile(new URL(file, import.meta.url), "utf8"));
}
const [courseHubSource, moneyScreenSource, appSource] = await Promise.all([
  readFile(new URL("../src/screens/CourseHubScreen.tsx", import.meta.url), "utf8"),
  readFile(new URL("../src/screens/MoneyScreen.tsx", import.meta.url), "utf8"),
  readFile(new URL("../src/App.tsx", import.meta.url), "utf8"),
]);
assert.ok(courseHubSource.includes('data-tour={`tour-workspace-nav-${item.id}`}'), "Workspace nav items must render exact data-tour anchors");
assert.deepEqual(
  [...courseHubSource.matchAll(/<motion\.div\s+key="(list|milestones|leaderboard|performance)"\s+custom=\{workspaceDirection\}\s+variants=\{workspacePageVariants\}/g)].map((match) => match[1]).sort(),
  ["leaderboard", "list", "milestones", "performance"],
  "all four Workspace views must use the shared animated page wrapper",
);
assert.equal(
  courseHubSource.match(/<AnimatePresence initial=\{false\} mode="wait" custom=\{workspaceDirection\}>/g)?.length,
  4,
  "each Workspace conditional render must coordinate keyed exits without double layout",
);
assert.match(
  courseHubSource,
  /const itemActive = item\.target\.kind === "workspaceView" && item\.target\.value === active;/,
  "Workspace view navigation must keep identifying its active item from the unchanged target mapping",
);
assert.match(
  moneyScreenSource,
  /export default function MoneyScreen\(\{ onBack \}: \{ onBack: \(\) => void \}\)/,
  "MoneyScreen must require an onBack callback",
);
assert.ok(moneyScreenSource.includes('onClick={onBack} aria-label={t("workspace.backToWorkspace")}'), "Money back control must call onBack and reuse the Workspace label");
assert.equal(appSource.match(/<MoneyScreen\b/g)?.length, 1, "MoneyScreen must have exactly one mounted usage");
assert.ok(appSource.includes('<MoneyScreen onBack={() => setTab("courses")} />'), "Money back must return to Workspace");
assert.match(
  appSource,
  /<motion\.div\s+key=\{tab\}[\s\S]*?transition=\{pageTransition\}[\s\S]*?tab === "money" && <MoneyScreen/,
  "Money must use the shared page transition on entry and exit",
);
for (const id of WORKSPACE_NAV_ITEMS.map((item) => item.id)) {
  assert.ok(FLOWS.some((flow) => flow.steps.some((step) => step.anchor === `tour-workspace-nav-${id}`)) || id === "milestones" || id === "courses", `Workspace ${id} anchor must be consumed by a real guide when in WP21 scope`);
}
for (const id of wp21FlowIds) {
  for (const step of flowById(id)!.steps.filter((candidate) => candidate.anchor !== "none" && !candidate.anchor.startsWith("tour-workspace-nav-"))) {
    const owner = anchorOwnerFiles[step.anchor];
    assert.ok(owner, `${id} anchor ${step.anchor} needs a rendered component owner`);
    assert.ok(ownerSources.get(owner)?.includes(step.anchor), `${id} anchor ${step.anchor} must exist in ${owner}`);
  }
}

const originalSharingConfig = useStore.getState().sharingConfig;
const originalBottomTabs = useStore.getState().bottomTabs;
try {
  useStore.setState({
    sharingConfig: enabledSharing,
    bottomTabs: ["home", "calendar", "courses", "people", "assistant"],
  });
  const listedIds = new Set(LISTED_FLOWS().map((flow) => flow.id));
  for (const id of ["planner-previews", "people-getting-started", "people-shared-approvals", "recurrence-scope", "workspace-goals-money", "sharing-links-groups", ...wp21FlowIds]) {
    assert.ok(listedIds.has(id), `${id} must appear in the Settings guide catalog when available`);
  }

  useStore.setState({ sharingConfig: { ...enabledSharing, sharing: { ...enabledSharing.sharing, enabled: false } } });
  const sharingDisabledIds = new Set(LISTED_FLOWS().map((flow) => flow.id));
  assert.ok(!sharingDisabledIds.has("people-shared-approvals"), "unavailable sharing guide must not render as a dead capsule");
  assert.ok(!sharingDisabledIds.has("people-getting-started"), "unavailable People setup guide must not render as a dead capsule");
  assert.ok(!sharingDisabledIds.has("sharing-links-groups"), "unavailable links/groups guide must not render as a dead capsule");
} finally {
  useStore.setState({ sharingConfig: originalSharingConfig, bottomTabs: originalBottomTabs });
}

const originalTier = useStore.getState().tier;
try {
  const visibleTourText = (tier: "free" | "plus" | "pro", flowId: string) => {
    useStore.setState({ tier });
    useTour.getState().start(flowId);
    const steps = useTour.getState().steps;
    const text = steps.map((step) => translate("en", step.body)).join(" ");
    useTour.getState().stop(false);
    return { steps, text };
  };
  const flashcardsFree = visibleTourText("free", "flashcards");
  assert.match(flashcardsFree.text, /needs Plus or Pro/, "Free flashcard guide must state the studyTools gate");
  assert.ok(!flashcardsFree.steps.some((step) => step.anchor === "tour-flashcards-generate"), "Free flashcard guide must drop paid walkthrough steps");
  const flashcardsPlus = visibleTourText("plus", "flashcards");
  assert.ok(flashcardsPlus.steps.some((step) => step.anchor === "tour-flashcards-generate"), "Plus flashcard guide must include the real generation control");
  assert.match(flashcardsPlus.text, /monthly Planner AI allowance/, "paid flashcard copy must disclose its shared quota");

  const performanceFree = visibleTourText("free", "performance-analytics");
  assert.match(performanceFree.text, /need Plus or Pro/, "Free performance guide must state the feature gate");
  assert.ok(!performanceFree.steps.some((step) => step.anchor === "tour-performance-scope"), "Free performance guide must drop paid walkthrough steps");
  const performancePlus = visibleTourText("plus", "performance-analytics");
  assert.match(performancePlus.text, /5 generations per month/, "Plus performance guide must state its 5/month cap");
  assert.doesNotMatch(performancePlus.text, /30 generations per month/, "Plus performance guide must not show the Pro cap");
  const performancePro = visibleTourText("pro", "performance-analytics");
  assert.match(performancePro.text, /30 generations per month/, "Pro performance guide must state its 30/month cap");
} finally {
  useTour.getState().stop(false);
  useStore.setState({ tier: originalTier });
}

assert.deepEqual(
  sanitizeUnusedFeatures(["people", "unknown", "assistant", "people", null]),
  ["people", "assistant"],
);
assert.equal(
  pickNudgeCandidate(["unknown", "people", "assistant"], {}, { people: false }),
  "assistant",
  "nudge picker must skip malformed and unavailable candidates",
);
assert.equal(
  pickNudgeCandidate(["assistant", "import"], { [featureNudgeDismissKey("assistant")]: true }),
  "import",
  "nudge picker must skip dismissed candidates",
);
assert.equal(pickNudgeCandidate(["people"], {}, { people: false }), null);

for (const feature of DISCOVERABLE_FEATURES) {
  const meta = FEATURE_NUDGE_META[feature];
  assert.ok(meta.titleKey && meta.bodyKey && meta.tab, `${feature} needs complete nudge metadata`);
  assert.equal(featureNudgeDismissKey(feature), `feature-nudge:${feature}`);
}

const onboardingSource = await readFile(new URL("../src/screens/Onboarding.tsx", import.meta.url), "utf8");
assert.doesNotMatch(onboardingSource, /Start free/i, "final onboarding must not show a Start free action");
assert.match(onboardingSource, /welcome: 0,\s*import: 1,\s*personalize: 2,\s*ready: 3/, "onboarding must start import before personalization");
assert.match(onboardingSource, /setStep\(STEP\.personalize\);\n    \} catch/, "import completion must move into personalization while processing continues");
assert.match(onboardingSource, /step === STEP\.import[\s\S]{0,260}setStep\(STEP\.personalize\)/, "skipping import must still preserve the personalization step");
assert.match(onboardingSource, /key: "widgets"/, "onboarding recommendations must include Today widget customization");
assert.match(onboardingSource, /function WidgetFeatureDemo/, "onboarding must show a real widget-order and visibility demo");
const permissionsStepSource = onboardingSource.slice(
  onboardingSource.indexOf("function PermissionsStep("),
  onboardingSource.indexOf("function Slider(", onboardingSource.indexOf("function PermissionsStep(")),
);
assert.match(permissionsStepSource, /Enable notifications/, "onboarding must name the only up-front permission request");
assert.match(permissionsStepSource, /Not now/, "permission setup must always provide a no-prompt escape path");
assert.match(permissionsStepSource, /In context/, "calendar and location permissions must stay contextual");
assert.doesNotMatch(permissionsStepSource, /askAll|setBusy\("all"\)/, "onboarding must not chain native permission prompts");

const tourOverlaySource = await readFile(new URL("../src/components/tour/TourOverlay.tsx", import.meta.url), "utf8");
assert.match(tourOverlaySource, /vh < 480/, "short landscape viewports need compact tour placement");
assert.match(tourOverlaySource, /maxHeight: "calc\(100dvh - var\(--safe-top\) - var\(--safe-bottom\) - 32px\)"/, "tour cards must stay inside the safe dynamic viewport");
assert.match(tourOverlaySource, /overflowY: "auto"/, "oversized tour cards must remain fully reachable");

console.log(`onboarding tour self-test passed (${FLOWS.length} flows, ${MAJOR_TOUR_FEATURES.length} major feature contracts)`);
