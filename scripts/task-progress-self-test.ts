import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { sanitizeEventTasks } from "../src/lib/eventSanitize";
import {
  setSubtaskProgress,
  setTaskProgress,
  setTaskProgressTracking,
  taskProgress,
  taskTracksProgress,
  taskWeight,
  toggleSubtaskProgress,
  toggleTaskProgress,
} from "../src/lib/taskProgress";
import type { EventTask } from "../src/lib/types";

const task: EventTask = {
  id: "parent",
  text: "Final project",
  done: false,
  trackProgress: true,
  subtasks: [
    { id: "research", text: "Research", done: true, trackProgress: true, progress: 100, weight: 3 },
    { id: "draft", text: "Draft", done: false, trackProgress: true, progress: 0, weight: 1 },
  ],
};

assert.equal(taskProgress(task), 75);
assert.equal(taskWeight({ weight: 0 }), 1);
assert.equal(taskWeight({ weight: 4 }), 4);
assert.equal(taskProgress(setSubtaskProgress(task, "draft", 100)), 100);
assert.equal(setSubtaskProgress(task, "draft", 100).done, true);
assert.equal(taskProgress(toggleSubtaskProgress(task, "research")), 0);
assert.equal(taskProgress(setTaskProgress(task, 50)), 50);

const checkboxTask: EventTask = { id: "default", text: "Default checkbox", done: false, progress: 0 };
assert.equal(taskTracksProgress(checkboxTask), false, "legacy zero progress must not opt a checkbox task into tracking");
assert.equal(taskProgress(checkboxTask), 0);
const checkedTask = toggleTaskProgress(checkboxTask);
assert.equal(checkedTask.done, true);
assert.equal(checkedTask.trackProgress, undefined);
assert.equal(checkedTask.progress, undefined);

const sanitizedCheckbox = sanitizeEventTasks([checkboxTask])?.[0];
assert.equal(sanitizedCheckbox?.trackProgress, undefined);
assert.equal(sanitizedCheckbox?.progress, undefined, "legacy accidental progress values must be removed");

const optedInTask = setTaskProgress(checkboxTask, 45);
assert.equal(optedInTask.trackProgress, true);
assert.equal(optedInTask.progress, 45);
const sanitizedOptedIn = sanitizeEventTasks([optedInTask])?.[0];
assert.equal(sanitizedOptedIn?.trackProgress, true);
assert.equal(sanitizedOptedIn?.progress, 45);

const mixedCheckboxTask: EventTask = {
  id: "mixed",
  text: "Mixed checklist",
  done: false,
  subtasks: [
    { id: "done", text: "Already done", done: true },
    { id: "open", text: "Still open", done: false },
  ],
};
const trackedMixedTask = setTaskProgressTracking(mixedCheckboxTask, true);
assert.equal(trackedMixedTask.trackProgress, true);
assert.equal(taskProgress(trackedMixedTask.subtasks![0]), 100);
assert.equal(taskProgress(trackedMixedTask.subtasks![1]), 0);
const restoredMixedTask = setTaskProgressTracking(trackedMixedTask, false);
assert.equal(restoredMixedTask.trackProgress, undefined);
assert.equal(restoredMixedTask.subtasks![0].done, true, "mode switches must preserve completed subtasks");
assert.equal(restoredMixedTask.subtasks![1].done, false);

const sanitized = sanitizeEventTasks([{
  ...task,
  subtasks: [
    { ...task.subtasks![0], weight: 0 },
    { ...task.subtasks![1], weight: 3 },
  ],
}]);
assert.equal(sanitized?.[0].subtasks?.[0].weight, undefined);
assert.equal(sanitized?.[0].subtasks?.[1].weight, 3);

const homeSource = readFileSync(new URL("../src/screens/HomeScreen.tsx", import.meta.url), "utf8");
const editorSource = readFileSync(new URL("../src/components/EventEditor.tsx", import.meta.url), "utf8");
const detailSource = readFileSync(new URL("../src/components/EventDetailSheet.tsx", import.meta.url), "utf8");
const cssSource = readFileSync(new URL("../src/index.css", import.meta.url), "utf8");
assert.doesNotMatch(editorSource, /text: "", done: false, progress: 0/, "new tasks must default to checkbox mode");
assert.match(editorSource, /setTaskProgressTrackingDirect/, "task options must provide an explicit progress opt-in");
assert.match(homeSource, /const tracksProgress = taskTracksProgress\(task\)/, "Up Next must respect each task's progress mode");
assert.match(homeSource, /\{tracksProgress && <div className="task-progress-shell/, "Up Next sliders must be conditional");
assert.match(homeSource, /dragListener=\{false\}/, "Today navigation must not listen to every pointer gesture automatically");
assert.match(homeSource, /closest\('\[data-home-swipe-lock="true"\], input\[type="range"\]'\)/, "Today navigation must ignore progress controls");
assert.ok((homeSource.match(/data-home-swipe-lock="true"/g) || []).length >= 2, "task and subtask ranges must both lock page swiping");
assert.doesNotMatch(homeSource, /setPointerCapture\(input\.pointerId\)/, "native range inputs must not use fragile pointer capture on iOS");
assert.doesNotMatch(homeSource, /progressFromPointer/, "native range inputs must own value calculation instead of overriding touch coordinates");
assert.match(homeSource, /const activeProgressGestures = useRef<Set<string>>/, "progress controls must track a single active drag transaction");
assert.match(homeSource, /const progressInputValue = \(target: EventTarget \| null\)/, "Up Next must synchronously extract a primitive value from the native input target");
assert.doesNotMatch(homeSource, /currentTarget\.value/, "Up Next must never read a released React synthetic event during a progress gesture");
assert.ok((homeSource.match(/onInput=\{\(input\) => \{ input\.stopPropagation\(\); updateProgressDraft\(progressInputValue\(input\.target\)/g) || []).length >= 2, "task and subtask sliders must preview native continuous input from captured values");
assert.doesNotMatch(homeSource, /onChange=\{\(input\) => changeProgress/, "dragging must never persist on every native change event");
assert.ok((homeSource.match(/onKeyUp=\{\(input\) => \{ input\.stopPropagation\(\); commitKeyboardProgress\(input\.key, progressInputValue\(input\.target\)/g) || []).length >= 2, "task and subtask sliders must persist completed keyboard adjustments from captured values");
assert.ok((homeSource.match(/onPointerUp=\{\(input\) => \{ input\.stopPropagation\(\); finishProgressGesture\(progressInputValue\(input\.target\)/g) || []).length >= 2, "task and subtask sliders must persist once at pointer release from captured values");
assert.ok((homeSource.match(/onPointerMove=\{\(input\) => input\.stopPropagation\(\)\}/g) || []).length >= 2, "task and subtask sliders must keep movement out of carousel gestures");
assert.doesNotMatch(homeSource, /onTouchStart=\{\(input\) => beginProgressGesture/, "iOS progress must use one pointer stream instead of duplicate pointer and touch streams");
assert.ok((homeSource.match(/onPointerCancel=\{\(input\) => \{ input\.stopPropagation\(\); cancelProgressGesture/g) || []).length >= 2, "cancelled drags must revert without persisting during WebKit cancellation");
assert.match(homeSource, /if \(!activeProgressGestures\.current\.has\(key\)\) return;/, "duplicate pointer and touch completion events must be ignored");
assert.match(cssSource, /\.home-task-progress-range[\s\S]*?min-height:\s*32px[\s\S]*?touch-action:\s*none/, "progress ranges need a mobile-sized, gesture-isolated touch target");
assert.match(cssSource, /\.task-progress-shell/, "progress controls need a dedicated modern container");
assert.match(cssSource, /\.task-progress-range::-webkit-slider-runnable-track/, "progress controls need a styled track");
assert.match(cssSource, /\.task-progress-value/, "progress controls need a readable value capsule");
assert.doesNotMatch(detailSource, /onChange=\{\(input\) => setTaskProgressDirect/, "event details must not persist task progress on every movement");
assert.doesNotMatch(detailSource, /onChange=\{\(input\) => setSubtaskProgressDirect/, "event details must not persist subtask progress on every movement");
assert.match(detailSource, /function TaskProgressRange/, "event details must use the staged mobile-safe range control");
assert.match(detailSource, /Do not set state here[\s\S]*?cancel WebKit's native drag/, "event-detail pointer-down must not rerender the native iOS range");
assert.match(detailSource, /const targetProgressValue = \(target: EventTarget \| null\)/, "event-detail sliders must synchronously extract a primitive native value");
assert.doesNotMatch(detailSource, /currentTarget\.value/, "event-detail sliders must never read a released React synthetic event");
assert.match(detailSource, /onInput=\{\(event\) => \{ event\.stopPropagation\(\); preview\(targetProgressValue\(event\.target\)\); \}\}/, "event-detail sliders must preview locally from captured values");
assert.match(detailSource, /onPointerUp=\{\(event\) => \{ event\.stopPropagation\(\); finish\(targetProgressValue\(event\.target\)\); \}\}/, "event-detail sliders must commit on pointer release from captured values");
assert.match(detailSource, /onPointerMove=\{\(event\) => event\.stopPropagation\(\)\}/, "event-detail sliders must keep movement out of parent gestures");
assert.doesNotMatch(detailSource, /onTouchStart=/, "event-detail sliders must not register a duplicate touch stream");

console.log("task-progress self-test: ok");
