import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const source = await readFile(new URL("../src/screens/HomeScreen.tsx", import.meta.url), "utf8");

const toggleSource = source.slice(
  source.indexOf("const toggleDone = useCallback"),
  source.indexOf("  useEffect(() => {", source.indexOf("const toggleDone = useCallback")),
);

assert.match(toggleSource, /haptics\.impact\("medium"\)/, "checking a launch-week task needs an immediate medium impact");
assert.match(toggleSource, /haptics\.impact\("light"\)/, "undoing a launch-week task needs a distinct light impact");
assert.match(toggleSource, /haptics\.success\(\)/, "committing a launch-week task needs a success cue");
assert.match(toggleSource, /window\.setTimeout[\s\S]*?1000/, "launch-week completion must retain its one-second undo window");
assert.match(source, /function PendingCompletionStatus\(/, "pending completion needs an explicit status component");
assert.match(source, /animate=\{\{ rotate: 360 \}\}/, "pending completion needs a visible countdown motion");
assert.match(source, /layout\s*\n\s*animate=\{pendingDone\[a\.id\]/, "secondary launch-week tasks must animate their layout when completed");
assert.match(source, /borderColor: pendingDone\[main\.id\]/, "the primary task needs its completion border emphasis");
assert.match(source, /animate=\{pendingDone\[main\.id\] \? \{ scale: \[1, 1\.018, 1\]/, "the primary task needs its completion pulse");
assert.match(source, /AnimatePresence initial=\{false\} mode="wait"/, "check and uncheck icons must transition instead of popping");
assert.match(source, /animate=\{checked \? \{ scale: \[1, 1\.12, 1\]/, "checking must pulse the checkbox");
assert.match(source, /: \{ scale: 1, rotate: 0 \}\}/, "an idle unchecked checkbox must remain still");
assert.doesNotMatch(source, /: \{ scale: \[1, 0\.92, 1\]/, "unchecked checkboxes must not replay a pulse on unrelated rerenders");

console.log("retention card animation self-test passed");
