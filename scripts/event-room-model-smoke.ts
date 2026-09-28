/** Opt-in paid model test using synthetic text and the actual server schemas.
 * No production HTTP endpoints, user accounts, calendars, or Firestore writes. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import dotenv from "dotenv";
import { GoogleGenAI, Type } from "@google/genai";
import { prepareGeminiGenerationRequest, resolveGeminiRuntimeConfig } from "../src/lib/geminiModelConfig";
import { normalizeEventPlace } from "../src/lib/eventRoom";

for (const path of [".env", ".env.local"]) dotenv.config({ path, quiet: true, override: false });
const source = readFileSync("server.ts", "utf8");
const ast = ts.createSourceFile("server.ts", source, ts.ScriptTarget.Latest, true);
function serverConstant(name: string): any {
  for (const statement of ast.statements) if (ts.isVariableStatement(statement)) {
    const declaration = statement.declarationList.declarations.find(d => d.name.getText(ast) === name);
    if (declaration?.initializer) return new Function("Type", `return (${declaration.initializer.getText(ast)});`)(Type);
  }
  throw new Error(`Missing server constant ${name}`);
}
const runtime = resolveGeminiRuntimeConfig();
const ai = new GoogleGenAI({ enterprise: true, project: process.env.GOOGLE_CLOUD_PROJECT || "ai-studio-applet-webapp-b5618", location: runtime.location, apiVersion: "v1" });
const policy = serverConstant("FASTI_APP_MODEL_POLICY");
const extraction = await ai.models.generateContent(prepareGeminiGenerationRequest({ model: runtime.extractModel,
  contents: `${policy}\nExtract these synthetic events exactly. Do not invent missing rooms. Date: 2026-10-01. COEN 352 LEC 09:00–10:15, local H-820, adresse 1455 De Maisonneuve Blvd W. COEN 352 LAB 14:00–16:00, room H-903, same address. Study group 17:00–18:00, location not provided.`,
  config: { responseMimeType: "application/json", responseSchema: { type: Type.OBJECT, properties: { events: { type: Type.ARRAY, items: serverConstant("EVENT_SCHEMA") } }, required: ["events"] }, temperature: 0, httpOptions: { timeout: 60000 } },
}));
const events = JSON.parse(extraction.text || "{}").events;
assert.equal(events.length, 3);
for (const [time, room] of [["09:00", "H-820"], ["14:00", "H-903"], ["17:00", undefined]]) {
  const event = events.find((e: any) => e.start === time);
  assert.ok(event, time);
  assert.equal(normalizeEventPlace(event).room, room);
  assert.equal(event.date, "2026-10-01");
}
console.log("Live extraction passed: French local, English room, per-meeting rooms, omitted unknown room.");
const planner = await ai.models.generateContent(prepareGeminiGenerationRequest({ model: runtime.planningModel,
  contents: `${policy}\nExisting event {id:"lecture",title:"COEN 352 LEC",date:"2026-10-01",start:"09:00",end:"10:15",room:"H-820",location:"1455 De Maisonneuve Blvd W"}. User: Move ONLY the room to H-920. Return the changed fields only.`,
  config: { responseMimeType: "application/json", responseSchema: serverConstant("PATCH_SCHEMA"), temperature: 0, httpOptions: { timeout: 60000 } },
}));
const patch = JSON.parse(planner.text || "{}");
assert.deepEqual(patch, { room: "H-920" }, "room-only instruction must not change address/time/title");
console.log("Live planner passed: room-only edit. Token usage:", JSON.stringify({ extraction: extraction.usageMetadata, planner: planner.usageMetadata }));
