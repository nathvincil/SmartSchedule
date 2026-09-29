export const GEMINI_MODEL_DEFAULTS = {
  // 3.6 Flash is the strong/general production candidate. Keep the Lite
  // tiers separate: they are intentionally optimized for cheap first-pass
  // extraction and fallback work.
  general: "gemini-3.6-flash",
  fast: "gemini-3.5-flash-lite",
  strong: "gemini-3.6-flash",
  // Keep flashcards on 3.5 while the 3.6 quality-gate replay is tuned. In the
  // current workload, 3.6 occasionally triggers a second full deck request.
  flashcard: "gemini-3.5-flash",
  fallback: "gemini-3.1-flash-lite",
} as const;

/** Release tooling must update existing Cloud Run overrides as well as source
 * defaults, otherwise a source-only deploy silently retains the old routing. */
export const GEMINI_RELEASE_ENV = {
  PLANNING_MODEL: GEMINI_MODEL_DEFAULTS.general,
  PLANNER_FAST_MODEL: GEMINI_MODEL_DEFAULTS.fast,
  PLANNER_STRONG_MODEL: GEMINI_MODEL_DEFAULTS.strong,
  PLANNER_FALLBACK_MODEL: GEMINI_MODEL_DEFAULTS.fallback,
  FLASHCARD_MODEL: GEMINI_MODEL_DEFAULTS.flashcard,
  EXTRACT_MODEL: GEMINI_MODEL_DEFAULTS.strong,
  EXTRACT_GRID_MODEL: GEMINI_MODEL_DEFAULTS.strong,
  EXTRACT_FAST_MODEL: GEMINI_MODEL_DEFAULTS.fast,
  EXTRACT_FALLBACK_MODEL: GEMINI_MODEL_DEFAULTS.fallback,
  EXTRACT_PASS1_HEDGE_MS: "0",
  AI_REQUEST_TIMEOUT_MS: "60000",
  ASSISTANT_REQUEST_TIMEOUT_MS: "15000",
  ASSISTANT_COMPLEX_REQUEST_TIMEOUT_MS: "75000",
  EXTRACT_FAST_TIMEOUT_MS: "45000",
  EXTRACT_STRONG_TIMEOUT_MS: "75000",
  EXTRACT_PASS1_TOTAL_TIMEOUT_MS: "90000",
  EXTRACT_GRID_TOTAL_TIMEOUT_MS: "100000",
  EXTRACT_VERIFY_TOTAL_TIMEOUT_MS: "75000",
  SCHEDULE_EXTRACTION_TIMEOUT_MS: "240000",
  SYLLABUS_AI_TIMEOUT_MS: "150000",
  FLASHCARD_DECK_TIMEOUT_MS: "180000",
  FLASHCARD_STAGE_TIMEOUT_MS: "80000",
} as const;

const DEPRECATED_GEMINI_MODELS: Record<string, string> = {
  "gemini-2.5-flash-lite": "gemini-3.1-flash-lite",
  "gemini-2.5-flash": GEMINI_MODEL_DEFAULTS.fast,
  "gemini-2.5-pro": GEMINI_MODEL_DEFAULTS.strong,
};

type Environment = Record<string, string | undefined>;

export type GeminiConfigMigration = {
  source: string;
  from: string;
  to: string;
};

export type GeminiRuntimeConfig = {
  location: string;
  planningModel: string;
  plannerFastModel: string;
  plannerStrongModel: string;
  plannerFallbackModel: string;
  flashcardModel: string;
  extractModel: string;
  extractGridModel: string;
  extractFallbackModel: string;
  extractFastModel: string;
  extractPass1HedgeModel: string;
  migrations: GeminiConfigMigration[];
};

export function migrateDeprecatedGeminiModel(value: string): { model: string; from?: string } {
  const model = String(value || "").trim();
  const lower = model.toLowerCase();
  for (const [legacy, replacement] of Object.entries(DEPRECATED_GEMINI_MODELS)) {
    if (lower === legacy || lower.endsWith(`/${legacy}`)) {
      return {
        model: `${model.slice(0, model.length - legacy.length)}${replacement}`,
        from: model,
      };
    }
  }
  return { model };
}

function configuredModel(
  env: Environment,
  source: string,
  value: string | undefined,
  fallback: string,
  migrations: GeminiConfigMigration[],
): string {
  const configured = String(value || fallback).trim() || fallback;
  const migrated = migrateDeprecatedGeminiModel(configured);
  if (migrated.from) migrations.push({ source, from: migrated.from, to: migrated.model });
  return migrated.model;
}

export function normalizeGeminiLocation(value: string | undefined): { location: string; from?: string } {
  const location = String(value || "").trim().toLowerCase();
  if (!location) return { location: "us" };
  if (location === "global" || location === "us" || location === "eu") return { location };
  if (location.startsWith("us-") || location.startsWith("northamerica-")) {
    return { location: "us", from: location };
  }
  if (location.startsWith("europe-")) return { location: "eu", from: location };
  return { location: "global", from: location };
}

export function resolveGeminiRuntimeConfig(env: Environment = process.env): GeminiRuntimeConfig {
  const migrations: GeminiConfigMigration[] = [];
  const locationValue = env.VERTEX_LOCATION || env.GOOGLE_VERTEX_LOCATION || env.GEMINI_LOCATION;
  const normalizedLocation = normalizeGeminiLocation(locationValue);
  if (normalizedLocation.from) {
    migrations.push({
      source: env.VERTEX_LOCATION ? "VERTEX_LOCATION" : env.GOOGLE_VERTEX_LOCATION ? "GOOGLE_VERTEX_LOCATION" : "GEMINI_LOCATION",
      from: normalizedLocation.from,
      to: normalizedLocation.location,
    });
  }

  const planningModel = configuredModel(
    env,
    env.PLANNING_MODEL ? "PLANNING_MODEL" : env.VERTEX_MODEL ? "VERTEX_MODEL" : "default planning model",
    env.PLANNING_MODEL || env.VERTEX_MODEL,
    GEMINI_MODEL_DEFAULTS.general,
    migrations,
  );
  const extractModel = configuredModel(
    env,
    "EXTRACT_MODEL",
    env.EXTRACT_MODEL,
    GEMINI_MODEL_DEFAULTS.strong,
    migrations,
  );
  const plannerFastModel = configuredModel(
    env,
    "PLANNER_FAST_MODEL",
    env.PLANNER_FAST_MODEL,
    GEMINI_MODEL_DEFAULTS.fast,
    migrations,
  );
  const plannerStrongModel = configuredModel(
    env,
    env.PLANNER_STRONG_MODEL ? "PLANNER_STRONG_MODEL" : env.EXTRACT_MODEL ? "EXTRACT_MODEL (planner strong fallback)" : "default planner strong model",
    env.PLANNER_STRONG_MODEL || env.EXTRACT_MODEL,
    GEMINI_MODEL_DEFAULTS.strong,
    migrations,
  );
  const plannerFallbackModel = configuredModel(
    env,
    "PLANNER_FALLBACK_MODEL",
    env.PLANNER_FALLBACK_MODEL,
    GEMINI_MODEL_DEFAULTS.fallback,
    migrations,
  );
  const flashcardModel = configuredModel(
    env,
    "FLASHCARD_MODEL",
    env.FLASHCARD_MODEL,
    GEMINI_MODEL_DEFAULTS.flashcard,
    migrations,
  );
  const extractFastModel = configuredModel(
    env,
    "EXTRACT_FAST_MODEL",
    env.EXTRACT_FAST_MODEL,
    GEMINI_MODEL_DEFAULTS.fast,
    migrations,
  );
  const extractFallbackModel = configuredModel(
    env,
    "EXTRACT_FALLBACK_MODEL",
    env.EXTRACT_FALLBACK_MODEL,
    GEMINI_MODEL_DEFAULTS.fallback,
    migrations,
  );
  const extractGridModel = configuredModel(
    env,
    "EXTRACT_GRID_MODEL",
    env.EXTRACT_GRID_MODEL,
    extractModel,
    migrations,
  );
  const extractPass1HedgeModel = configuredModel(
    env,
    "EXTRACT_PASS1_HEDGE_MODEL",
    env.EXTRACT_PASS1_HEDGE_MODEL,
    extractFastModel,
    migrations,
  );

  return {
    location: normalizedLocation.location,
    planningModel,
    plannerFastModel,
    plannerStrongModel,
    plannerFallbackModel,
    flashcardModel,
    extractModel,
    extractGridModel,
    extractFallbackModel,
    extractFastModel,
    extractPass1HedgeModel,
    migrations,
  };
}

function isGemini3Model(model: unknown): boolean {
  const normalized = String(model || "").toLowerCase();
  return /(?:^|\/)gemini-3(?:[.-]|$)/.test(normalized);
}

/**
 * Gemini 3 manages sampling internally. Keep legacy request builders compatible
 * while ensuring deprecated sampling fields never reach a Gemini 3 endpoint.
 *
 * Fasti currently uses text/structured-output calls only. If model function
 * calls are introduced later, the full returned model Content (including its
 * thoughtSignature parts) must be appended unchanged before function results.
 */
export function prepareGeminiGenerationRequest<T extends Record<string, any>>(request: T): T {
  if (!isGemini3Model(request.model) || !request.config || typeof request.config !== "object") {
    return request;
  }

  const config = { ...request.config };
  delete config.temperature;
  delete config.topP;
  delete config.topK;
  delete config.top_p;
  delete config.top_k;
  delete config.thinkingBudget;
  delete config.thinking_budget;

  if (config.thinkingConfig && typeof config.thinkingConfig === "object") {
    const thinkingConfig = { ...config.thinkingConfig };
    delete thinkingConfig.thinkingBudget;
    delete thinkingConfig.thinking_budget;
    config.thinkingConfig = thinkingConfig;
  }

  return { ...request, config };
}
