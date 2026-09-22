import assert from "node:assert/strict";
import type { SchedEvent } from "../src/lib/types";
import {
  EVENT_APPEARANCE_ANGLES,
  EVENT_APPEARANCE_GROUPS,
  EXTENDED_EVENT_COLORS,
  eventAppearanceStyle,
  normalizeEventAppearance,
  resolveEventColor,
} from "../src/lib/eventAppearance";
import { sanitizeEventDraft } from "../src/lib/eventSanitize";
import { extraEventDetails } from "../src/lib/eventDetailFields";

const base: SchedEvent = {
  id: "appearance-test",
  title: "Design review",
  category: "work",
  date: "2026-07-22",
  start: "09:00",
  end: "10:00",
  color: "#60a5fa",
};

assert.equal(EXTENDED_EVENT_COLORS.length, 24);
assert.equal(EVENT_APPEARANCE_GROUPS.reduce((count, group) => count + group.items.length, 0), 16);
assert.equal(resolveEventColor({ color: "auto" }, "#ff9500"), "#ff9500");
assert.equal(resolveEventColor({ color: "not-a-color" }, "#ff9500"), "#ff9500");
assert.equal(resolveEventColor({ color: "#ABCDEF" }, "#ff9500"), "#abcdef");
assert.deepEqual(normalizeEventAppearance(null), undefined);
assert.deepEqual(normalizeEventAppearance({ pattern: "solid" }), undefined);
assert.deepEqual(normalizeEventAppearance({ pattern: "stripes", angle: 90, scale: "large", patternColor: "#ABCDEF" }), {
  pattern: "stripes",
  angle: 90,
  scale: "large",
  patternColor: "#abcdef",
});
assert.deepEqual(normalizeEventAppearance({ pattern: "stripes", angle: 17, scale: "huge", patternColor: "oops" }), {
  pattern: "stripes",
  angle: 45,
  scale: "medium",
});
assert.equal(normalizeEventAppearance({ pattern: "not-real" }), undefined);

for (const group of EVENT_APPEARANCE_GROUPS) {
  for (const item of group.items) {
    const appearance = normalizeEventAppearance({ pattern: item.key, angle: EVENT_APPEARANCE_ANGLES[0] });
    assert.ok(appearance, `${item.key} should normalize`);
    const style = eventAppearanceStyle({ ...base, appearance }, base.color!);
    assert.match(style.backgroundColor, /color-mix/);
    assert.ok(style.backgroundImage, `${item.key} should render a pattern`);
    assert.ok(style.backgroundSize, `${item.key} should have a stable tile size`);
  }
}

const sanitized = sanitizeEventDraft({
  ...base,
  appearance: { pattern: "dots", patternColor: "#F0F0F0", scale: "small" },
});
assert.deepEqual(sanitized.appearance, { pattern: "dots", angle: 45, scale: "small", patternColor: "#f0f0f0" });
const stripped = sanitizeEventDraft({ ...base, appearance: { pattern: "dots", angle: 999 as never, patternColor: "javascript:alert(1)" } });
assert.deepEqual(stripped.appearance, { pattern: "dots", angle: 45, scale: "medium" });

const legacyTask = sanitizeEventDraft({
  ...base,
  tasks: [{ id: "legacy", text: "  Keep the old shape  ", done: false }],
});
assert.deepEqual(legacyTask.tasks, [{ id: "legacy", text: "Keep the old shape", done: false }]);

const richTask = sanitizeEventDraft({
  ...base,
  tasks: [{
    id: "essay",
    text: "Draft essay",
    done: false,
    type: "essay",
    trackProgress: true,
    progress: 42.6,
    subtasks: [{ id: "outline", text: "Outline", done: true, type: "revision", trackProgress: true, progress: 140, subtasks: [{ id: "too-deep", text: "Too deep", done: false }] }],
  }],
});
assert.deepEqual(richTask.tasks, [{
  id: "essay",
  text: "Draft essay",
  done: true,
  type: "essay",
  trackProgress: true,
  subtasks: [{ id: "outline", text: "Outline", done: true, type: "revision", trackProgress: true, progress: 100 }],
}]);

const weightedTask = sanitizeEventDraft({
  ...base,
  color: "auto",
  createdAt: 1787073851097,
  tasks: [{
    id: "weighted",
    text: "Weighted work",
    done: true,
    progress: 100,
    subtasks: [
      { id: "major", text: "Major step", done: true, progress: 100, weight: 3 },
      { id: "minor", text: "Minor step", done: false, progress: 0, weight: 1 },
    ],
  }],
});
assert.equal(weightedTask.color, undefined);
assert.equal(weightedTask.tasks?.[0].done, false);
assert.equal(weightedTask.tasks?.[0].progress, undefined);
assert.equal(extraEventDetails({ ...base, createdAt: 1787073851097, completedAt: 1787073851098 }).some((field) => field.label === "Created At" || field.label === "Completed At"), false);

console.log("event appearance self-test passed");
