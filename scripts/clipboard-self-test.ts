import assert from "node:assert/strict";
import { copyTextToClipboard } from "../src/lib/clipboard";

function fakeDocument(copySucceeds: boolean) {
  const node = {
    value: "",
    style: {} as CSSStyleDeclaration,
    setAttribute: () => {},
    focus: () => {},
    select: () => {},
    setSelectionRange: () => {},
    remove: () => {},
  };
  return {
    body: { appendChild: () => node },
    activeElement: null,
    createElement: () => node,
    getSelection: () => null,
    execCommand: (command: string) => command === "copy" && copySucceeds,
  } as unknown as Document;
}

{
  let copied = "";
  const method = await copyTextToClipboard("https://getfasti.com/s/token", {
    nativeWrite: async (value) => { copied = value; },
    clipboard: null,
    document: fakeDocument(false),
  });
  assert.equal(method, "native");
  assert.equal(copied, "https://getfasti.com/s/token", "native Capacitor bridge takes priority in the installed app");
}

{
  let copied = "";
  const method = await copyTextToClipboard("https://getfasti.com/s/token", {
    clipboard: { writeText: async (value: string) => { copied = value; } },
    document: fakeDocument(false),
  });
  assert.equal(method, "modern");
  assert.equal(copied, "https://getfasti.com/s/token");
}

{
  const method = await copyTextToClipboard("https://getfasti.com/s/token", {
    clipboard: { writeText: async () => { throw new Error("denied"); } },
    document: fakeDocument(true),
  });
  assert.equal(method, "legacy", "falls back when a WebView exposes but denies navigator.clipboard");
}

await assert.rejects(
  copyTextToClipboard("https://getfasti.com/s/token", { clipboard: null, document: fakeDocument(false) }),
  /clipboard_unavailable/,
);
await assert.rejects(copyTextToClipboard("   ", { clipboard: null, document: fakeDocument(true) }), /clipboard_empty/);

console.log("clipboard self-test passed");
