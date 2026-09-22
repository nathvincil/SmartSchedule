import assert from "node:assert/strict";
import { selectPriorityPanel, type PanelRequest } from "../src/lib/panelPriority";

function request(id: string, kind: PanelRequest["kind"], order: number): PanelRequest {
  return { id, kind, order };
}

const whatsNew = request("whats-new", "whats-new", 1);
const guidePrompt = request("guide-prompt", "guide", 2);
const activeTour = request("active-tour", "tour", 3);
const paywall = request("paywall", "paywall", 4);

assert.equal(selectPriorityPanel([]), null, "an empty queue must not present a panel");
assert.equal(
  selectPriorityPanel([whatsNew, guidePrompt, activeTour, paywall])?.id,
  "active-tour",
  "an active walkthrough must not be interrupted by a paywall",
);
assert.equal(
  selectPriorityPanel([whatsNew, guidePrompt, paywall])?.id,
  "guide-prompt",
  "the quick-tour decision must not be interrupted by a paywall",
);
assert.equal(
  selectPriorityPanel([whatsNew, paywall])?.id,
  "paywall",
  "a queued paywall may appear after the tour prompt is dismissed",
);
assert.equal(
  selectPriorityPanel([whatsNew])?.id,
  "whats-new",
  "What's New must still appear once higher-priority panels are gone",
);

const delayedPaywall = request("delayed-paywall", "paywall", 5);
const delayedTourPrompt = request("delayed-tour-prompt", "guide", 6);
assert.equal(
  selectPriorityPanel([delayedPaywall, delayedTourPrompt])?.id,
  "delayed-tour-prompt",
  "a delayed paywall must stay queued while Want a quick tour is open",
);

const runningTour = request("running-tour", "tour", 7);
assert.equal(
  selectPriorityPanel([delayedPaywall, runningTour])?.id,
  "running-tour",
  "a delayed paywall must stay queued for the full running tour",
);
assert.equal(
  selectPriorityPanel([delayedPaywall])?.id,
  "delayed-paywall",
  "the delayed paywall may present only after the tour is finished or exited",
);

const firstPaywall = request("paywall-first", "paywall", 10);
const secondPaywall = request("paywall-second", "paywall", 11);
assert.equal(
  selectPriorityPanel([secondPaywall, firstPaywall])?.id,
  "paywall-first",
  "equal-priority panels must be presented in request order",
);

console.log("Panel priority self-test passed (tour > guide > paywall > What's New, FIFO ties).");
