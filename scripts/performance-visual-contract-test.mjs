import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { parse } from "@babel/parser";

const referenceRoot = process.argv[2];
assert.ok(referenceRoot, "Pass the preserved before-change source root");
const attributes = new Set(["initial", "animate", "exit", "transition", "layout", "layoutId", "whileTap", "whileHover", "style"]);
function visualDeclarations(source) {
  const result = [];
  const walk = (node) => {
    if (!node || typeof node !== "object") return;
    if (node.type === "JSXAttribute" && attributes.has(node.name?.name)) result.push(source.slice(node.start, node.end));
    for (const [key, value] of Object.entries(node)) {
      if (["loc", "start", "end", "extra", "comments"].includes(key)) continue;
      if (Array.isArray(value)) value.forEach(walk);
      else if (value && typeof value === "object") walk(value);
    }
  };
  walk(parse(source, { sourceType: "module", plugins: ["typescript", "jsx"] }));
  return result;
}
for (const file of ["src/App.tsx", "src/screens/HomeScreen.tsx", "src/screens/HubScreen.tsx", "src/components/DayTimeRail.tsx"]) {
  const before = await readFile(path.join(referenceRoot, file), "utf8");
  const after = await readFile(file, "utf8");
  assert.deepEqual(visualDeclarations(after), visualDeclarations(before), `${file}: style or animation declarations changed`);
}
for (const file of ["src/index.css", "src/components/ui.tsx", "src/components/ThemeVisuals.tsx"]) {
  assert.equal(await readFile(file, "utf8"), await readFile(path.join(referenceRoot, file), "utf8"), `${file}: shared effects changed`);
}
console.log("visual contract passed: identical style/animation declarations, CSS, shared UI effects and theme effects");
