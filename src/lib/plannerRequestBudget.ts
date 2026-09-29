export const DEFAULT_ASSISTANT_FAST_TIMEOUT_MS = 15_000;
export const DEFAULT_ASSISTANT_COMPLEX_TIMEOUT_MS = 45_000;

export interface AssistantBudgetInput {
  message: unknown;
  allowEdits?: unknown;
  allowAppChanges?: unknown;
  requestedAppMutation?: unknown;
  contextSize?: number;
}

export interface AssistantBudgetOptions {
  fastMs?: number;
  complexMs?: number;
}

function textValue(value: unknown): string {
  return String(value || "").trim();
}

function cleanText(value: unknown): string {
  return textValue(value)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function countMatches(text: string, pattern: RegExp): number {
  return [...text.matchAll(pattern)].length;
}

export function assistantRequestLooksComplex(input: AssistantBudgetInput): boolean {
  const raw = textValue(input.message);
  const text = cleanText(raw);
  if (!text) return false;
  const lines = raw.split(/\n+/).map((line) => line.trim()).filter(Boolean);
  const listLikeLines = lines.filter((line) => /^([-*•]|\d+[.)]|[A-Za-z0-9][^:]{0,50}:)/.test(line));
  const actionCount = countMatches(text, /\b(add|create|schedule|move|reschedule|delete|remove|change|edit|update|mark|set|plan|organize|optimise|optimize|shift|ajoute|deplace|supprime|agrega|mueve|elimina|adiciona|remarca|fuge|verschieb|losche)\b/g);

  if (input.allowAppChanges && input.requestedAppMutation) return true;
  if (input.allowEdits && /\b(it|that|this|same|last|previous|one you just|just added|earlier|later|instead|again|also|too)\b/.test(text)) return true;
  if (raw.length > 650) return true;
  if ((input.contextSize || 0) > 120_000) return true;
  if (lines.length >= 4 || listLikeLines.length >= 3) return true;
  if (actionCount >= 3) return true;

  return /\b(all|multiple|several|everything|for each|every|whole week|this week|next week|reschedule my|move all|clean up|plan my|build me|make room|find time|study plan|budget|afford|rent|bills|debt|debts|paycheck|pay day|payday|forecast|analy[sz]e|diagnose|recommend|workspace|course|courses|assignment|assignments|syllabus|settings|goals|expenses)\b/.test(text);
}

export function assistantRequestTimeoutMs(input: AssistantBudgetInput, opts: AssistantBudgetOptions = {}): number {
  const fastMs = Math.max(3_000, opts.fastMs ?? DEFAULT_ASSISTANT_FAST_TIMEOUT_MS);
  const complexMs = Math.max(fastMs, opts.complexMs ?? DEFAULT_ASSISTANT_COMPLEX_TIMEOUT_MS);
  return assistantRequestLooksComplex(input) ? complexMs : fastMs;
}

/**
 * Split a request's remaining wall-clock budget across sequential model
 * candidates. The first model gets most of the budget, but cannot starve the
 * backups (the old planner let candidate one consume the entire 45s ceiling).
 */
export function plannerModelAttemptBudgetMs(remainingMs: number, candidatesRemaining: number): number {
  const remaining = Math.max(0, Math.floor(remainingMs));
  const count = Math.max(1, Math.floor(candidatesRemaining));
  if (count === 1) return remaining;
  const firstShare = count === 2 ? 0.65 : 0.5;
  return Math.min(remaining, Math.max(0, Math.floor(remaining * firstShare)));
}
