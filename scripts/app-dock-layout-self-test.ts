import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const css = await readFile(new URL("../src/index.css", import.meta.url), "utf8");
const app = await readFile(new URL("../src/App.tsx", import.meta.url), "utf8");
const assistant = await readFile(new URL("../src/screens/AssistantScreen.tsx", import.meta.url), "utf8");

assert.match(
  css,
  /--app-dock-clearance:\s*calc\(var\(--dock-tab-h\) \+ var\(--dock-bottom-offset\) \+ 16px\)/,
  "page clearance must follow the dock height and safe-area offset",
);
assert.match(
  css,
  /\.app-main-scroll\s*\{\s*height:\s*calc\(100dvh - var\(--app-dock-clearance\)\);\s*min-height:\s*0;/,
  "the app page viewport must end above the fixed dock rather than paint behind it",
);
assert.match(css, /\.app-shell\.keyboard-open\s*\{\s*--app-dock-clearance:\s*var\(--safe-bottom\);/, "hide-dock keyboard state must release the reserved dock area");
assert.match(css, /html\[data-app-surface="web"\] \.app-main-scroll\s*\{\s*height:\s*100%;/, "wide web layout must use its sidebar viewport without a dock reserve");
assert.match(css, /html\[data-app-surface="web"\] \.app-bottom-dock\s*\{\s*display:\s*none;/, "desktop web layout must hide the dock when its reserve is zero");

const scrollStart = app.indexOf('className="app-main-scroll');
assert.ok(scrollStart >= 0, "the app must render its shared page scroller");
const scrollElement = app.slice(scrollStart, app.indexOf("<ErrorBoundary", scrollStart));
assert.doesNotMatch(scrollElement, /minHeight:\s*"100dvh"/, "inline viewport minimums must not override the dock-safe scroll height");
assert.match(app, /className=\{`app-shell relative h-full\$\{keyboardOpen \? " keyboard-open" : ""\}`\}/, "keyboard dock state must reach the shared app shell");
assert.match(assistant, /bottom: keyboardOpen \? "var\(--safe-bottom\)" : "var\(--app-dock-clearance\)"/, "Planner must end above the dock and expand when the keyboard hides it");

console.log("app dock layout self-test passed");
