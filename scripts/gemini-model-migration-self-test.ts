import assert from "node:assert/strict";
import {
  GEMINI_MODEL_DEFAULTS,
  migrateDeprecatedGeminiModel,
  normalizeGeminiLocation,
  prepareGeminiGenerationRequest,
  resolveGeminiRuntimeConfig,
} from "../src/lib/geminiModelConfig";

const defaults = resolveGeminiRuntimeConfig({});
assert.equal(defaults.location, "us");
assert.equal(defaults.planningModel, GEMINI_MODEL_DEFAULTS.general);
assert.equal(defaults.plannerFastModel, GEMINI_MODEL_DEFAULTS.fast);
assert.equal(defaults.plannerStrongModel, GEMINI_MODEL_DEFAULTS.strong);
assert.equal(defaults.plannerFallbackModel, GEMINI_MODEL_DEFAULTS.fallback);
assert.equal(defaults.flashcardModel, GEMINI_MODEL_DEFAULTS.flashcard);
assert.equal(defaults.extractModel, GEMINI_MODEL_DEFAULTS.strong);
assert.equal(defaults.extractFastModel, GEMINI_MODEL_DEFAULTS.fast);
assert.equal(defaults.extractFallbackModel, GEMINI_MODEL_DEFAULTS.fallback);
assert.deepEqual(defaults.migrations, []);

const productionLegacy = resolveGeminiRuntimeConfig({
  VERTEX_LOCATION: "us-central1",
  EXTRACT_FAST_MODEL: "gemini-2.5-flash",
  EXTRACT_MODEL: "gemini-2.5-pro",
  EXTRACT_FALLBACK_MODEL: "gemini-2.5-flash-lite",
  FLASHCARD_MODEL: "gemini-2.5-flash",
  PLANNING_MODEL: "gemini-2.5-flash",
});
assert.equal(productionLegacy.location, "us");
assert.equal(productionLegacy.planningModel, "gemini-3.5-flash-lite");
assert.equal(productionLegacy.plannerStrongModel, "gemini-3.6-flash");
assert.equal(productionLegacy.extractModel, "gemini-3.6-flash");
assert.equal(productionLegacy.extractFastModel, "gemini-3.5-flash-lite");
assert.equal(productionLegacy.extractFallbackModel, "gemini-3.1-flash-lite");
assert.equal(productionLegacy.flashcardModel, "gemini-3.5-flash-lite");
assert.equal(productionLegacy.migrations.length, 7);

assert.deepEqual(
  migrateDeprecatedGeminiModel("projects/demo/locations/us/publishers/google/models/gemini-2.5-pro"),
  {
    model: "projects/demo/locations/us/publishers/google/models/gemini-3.6-flash",
    from: "projects/demo/locations/us/publishers/google/models/gemini-2.5-pro",
  },
);
assert.deepEqual(migrateDeprecatedGeminiModel("gemini-3.5-flash"), { model: "gemini-3.5-flash" });
assert.deepEqual(normalizeGeminiLocation("europe-west4"), { location: "eu", from: "europe-west4" });
assert.deepEqual(normalizeGeminiLocation("asia-southeast1"), { location: "global", from: "asia-southeast1" });

const original = {
  model: "gemini-3.5-flash",
  contents: [{ role: "user", parts: [{ text: "Return JSON." }] }],
  config: {
    temperature: 0,
    topP: 0.9,
    topK: 32,
    responseMimeType: "application/json",
    responseSchema: { type: "OBJECT" },
    thinkingConfig: { thinkingBudget: 1000, thinkingLevel: "HIGH" },
  },
};
const prepared = prepareGeminiGenerationRequest(original);
assert.notEqual(prepared, original);
assert.notEqual(prepared.config, original.config);
assert.equal(prepared.config.temperature, undefined);
assert.equal(prepared.config.topP, undefined);
assert.equal(prepared.config.topK, undefined);
assert.equal(prepared.config.thinkingConfig.thinkingBudget, undefined);
assert.equal(prepared.config.thinkingConfig.thinkingLevel, "HIGH");
assert.equal(prepared.config.responseMimeType, "application/json");
assert.equal(original.config.temperature, 0, "request preparation must not mutate retry inputs");
assert.equal(original.config.thinkingConfig.thinkingBudget, 1000, "nested thinking config must remain immutable");

const customLegacyRequest = {
  model: "custom-provider-model",
  config: { temperature: 0.2, topP: 0.7 },
};
assert.equal(
  prepareGeminiGenerationRequest(customLegacyRequest),
  customLegacyRequest,
  "non-Gemini-3 requests must remain untouched for explicit custom overrides",
);

console.log("Gemini model migration self-test passed");
