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
import { useStore } from "../src/lib/store";
import type { SharingConfig } from "../src/lib/types";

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
  return [flow.title, flow.blurb, ...flow.steps.flatMap((step) => [step.title || "", step.body])]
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

for (const flow of FLOWS) {
  assert.ok(flow.title.trim(), `${flow.id} needs a title`);
  for (const [index, step] of flow.steps.entries()) {
    assert.ok(step.body.trim(), `${flow.id} step ${index + 1} needs body copy`);
    assert.ok(step.body.length <= 190, `${flow.id} step ${index + 1} is too long for compact tour viewports`);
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
  ["tour-settings-bottom-bar-toggle", "tour-settings-guide", "tour-settings-subscription-card"],
);
assert.equal(settingsSectionForTourAnchor("none"), undefined);

const originalSharingConfig = useStore.getState().sharingConfig;
const originalBottomTabs = useStore.getState().bottomTabs;
try {
  useStore.setState({
    sharingConfig: enabledSharing,
    bottomTabs: ["home", "calendar", "courses", "money", "people", "assistant"],
  });
  const listedIds = new Set(LISTED_FLOWS().map((flow) => flow.id));
  for (const id of ["planner-previews", "people-getting-started", "people-shared-approvals", "recurrence-scope", "workspace-goals-money", "sharing-links-groups"]) {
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
assert.match(tourOverlaySource, /maxHeight: "calc\(100dvh - 32px\)"/, "tour cards must stay inside the dynamic viewport");
assert.match(tourOverlaySource, /overflowY: "auto"/, "oversized tour cards must remain fully reachable");

console.log(`onboarding tour self-test passed (${FLOWS.length} flows, ${MAJOR_TOUR_FEATURES.length} major feature contracts)`);
