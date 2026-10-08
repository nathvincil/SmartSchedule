import { ApiError, apiHeaders, apiHeadersAsync } from "./ai";
import { API_BASE, fetchWithTimeout } from "./apiBase";
import type { Course, Flashcard } from "./types";

const APP_VERSION = (import.meta as any).env?.VITE_APP_VERSION || "1.6.1";

export type FeedbackKind = "bug" | "improvement" | "idea" | "general" | "flashcard" | "cancellation";
export type FeedbackStatus = "new" | "reviewing" | "planned" | "implemented";
export type CancellationFeedbackReasonCode =
  | "too_expensive"
  | "missing_features"
  | "not_what_expected"
  | "not_using_enough"
  | "switched_app"
  | "technical_issues"
  | "other";

export function cancellationReasonLabelKey(code: CancellationFeedbackReasonCode): string {
  return `billing.cancelReason${code.split("_").map((part) => part[0].toUpperCase() + part.slice(1)).join("")}`;
}

export interface FeedbackEntry {
  id: string;
  message: string;
  email: string;
  createdAt: string;
  installId: string;
  installHash: string;
  tier: "free" | "plus" | "pro";
  persona: string;
  appVersion: string;
  platform: string;
  page: string;
  kind: FeedbackKind;
  status: FeedbackStatus;
  reasonCode?: CancellationFeedbackReasonCode;
  userUid?: string;
  ideaKey?: string;
  implementedAt?: string;
  reward?: {
    xp: number;
    themeId?: "cofounder_theme";
    grantedAt: string;
  };
  flashcardContext?: FlashcardFeedbackContext;
}

export interface FlashcardFeedbackContext {
  cardId: string;
  question: string;
  answer: string;
  explanation?: string;
  choices?: string[];
  cardType: Flashcard["type"];
  topic?: string;
  courseId: string;
  courseCode: string;
  courseName: string;
  taxonomy?: Course["category"];
  sourceIds?: string[];
  sourceTypes?: string[];
  materialLabels?: string[];
  assessedSkills?: string[];
  assessmentLabels?: string[];
  generatedAt?: number;
}

export interface FeedbackReward {
  feedbackId: string;
  userUid: string;
  ideaKey: string;
  xp: number;
  themeId?: "cofounder_theme";
  grantedAt: string;
}

async function readError(res: Response, label: string): Promise<ApiError> {
  let data: any = null;
  try {
    data = await res.json();
  } catch {
    /* ignore */
  }
  return new ApiError(data?.message || data?.error || `${label} ${res.status}`, res.status, data);
}

export async function submitFeedback(input: {
  message: string;
  kind?: FeedbackKind;
  email?: string;
  page?: string;
  platform?: string;
  reasonCode?: CancellationFeedbackReasonCode;
  flashcardContext?: FlashcardFeedbackContext;
}): Promise<{ ok: boolean; id: string }> {
  const res = await fetchWithTimeout(`${API_BASE}/api/feedback`, {
    method: "POST",
    // The signed-in identity lets the server attach a later thank-you reward
    // without trusting a user-entered email address.
    headers: await apiHeadersAsync({ "Content-Type": "application/json", "X-SS-Version": APP_VERSION }),
    body: JSON.stringify({
      message: input.message,
      kind: input.kind || "general",
      email: input.email || "",
      page: input.page || "settings",
      platform: input.platform || (typeof navigator !== "undefined" ? navigator.userAgent : "unknown"),
      appVersion: APP_VERSION,
      ...(input.reasonCode ? { reasonCode: input.reasonCode } : {}),
      ...(input.flashcardContext ? { flashcardContext: input.flashcardContext } : {}),
    }),
  }, 20_000);
  if (!res.ok) throw await readError(res, "feedback");
  return res.json() as Promise<{ ok: boolean; id: string }>;
}

/** Sends a structured cancellation response into the same admin feedback inbox
 * used by the in-app feedback form. No free-text explanation is required. */
export async function submitCancellationFeedback(input: {
  reasonCode?: CancellationFeedbackReasonCode;
  reasonLabel?: string;
  details?: string;
}): Promise<{ ok: boolean; id: string } | null> {
  const details = String(input.details || "").trim().slice(0, 3500);
  if (!input.reasonCode && !details) return null;
  const reasonCode = input.reasonCode || "other";
  const reasonLabel = String(input.reasonLabel || "Other").trim().slice(0, 120);
  const message = [
    `Subscription cancellation reason: ${reasonLabel}`,
    details ? `Additional details: ${details}` : "",
  ].filter(Boolean).join("\n");
  return submitFeedback({
    kind: "cancellation",
    page: "subscription/cancellation",
    reasonCode,
    message,
  });
}

export async function submitFlashcardFeedback(input: {
  reason: string;
  card: Flashcard;
  course: Pick<Course, "id" | "code" | "name" | "category">;
}): Promise<{ ok: boolean; id: string }> {
  const context = input.card.generationContext;
  return submitFeedback({
    message: input.reason.trim(),
    kind: "flashcard",
    page: "workspace/flashcards",
    flashcardContext: {
      cardId: input.card.id,
      question: input.card.prompt,
      answer: input.card.answer,
      ...(input.card.explanation ? { explanation: input.card.explanation } : {}),
      ...(input.card.choices?.length ? { choices: input.card.choices } : {}),
      cardType: input.card.type,
      ...(input.card.topic ? { topic: input.card.topic } : {}),
      courseId: input.course.id,
      courseCode: input.course.code,
      courseName: input.course.name,
      ...(context?.taxonomy || input.course.category ? { taxonomy: context?.taxonomy || input.course.category } : {}),
      ...(context?.sourceIds?.length ? { sourceIds: context.sourceIds } : {}),
      ...(context?.sourceTypes?.length ? { sourceTypes: context.sourceTypes } : {}),
      ...(context?.materialLabels?.length ? { materialLabels: context.materialLabels } : {}),
      ...(context?.assessedSkills?.length ? { assessedSkills: context.assessedSkills } : {}),
      ...(context?.assessmentLabels?.length ? { assessmentLabels: context.assessmentLabels } : {}),
      ...(context?.generatedAt ? { generatedAt: context.generatedAt } : {}),
    },
  });
}

/** Rewards are resolved from the Firebase bearer token on the server. This means
 * a user cannot claim another person's theme by typing their email address. */
export async function fetchFeedbackRewards(): Promise<FeedbackReward[]> {
  const res = await fetchWithTimeout(`${API_BASE}/api/feedback/rewards`, {
    headers: await apiHeadersAsync(),
  }, 20_000);
  if (!res.ok) throw await readError(res, "feedback rewards");
  const body = await res.json() as { rewards?: unknown };
  if (!Array.isArray(body.rewards)) return [];
  return body.rewards.filter((reward): reward is FeedbackReward => {
    if (!reward || typeof reward !== "object") return false;
    const value = reward as Partial<FeedbackReward>;
    return typeof value.feedbackId === "string" && typeof value.userUid === "string" && typeof value.grantedAt === "string";
  });
}

function adminHeaders(adminKey: string, extra?: Record<string, string>) {
  return apiHeaders({
    ...extra,
    "X-SS-Admin": adminKey,
    "X-SS-Version": APP_VERSION,
  });
}

export async function fetchFeedbackInbox(adminKey: string, limit = 100): Promise<{
  ok: boolean;
  count: number;
  entries: FeedbackEntry[];
  cancellationReasons?: Partial<Record<CancellationFeedbackReasonCode | "not_provided", number>>;
}> {
  const res = await fetchWithTimeout(`${API_BASE}/api/feedback/admin?limit=${encodeURIComponent(String(limit))}`, {
    headers: adminHeaders(adminKey),
  }, 20_000);
  if (!res.ok) throw await readError(res, "feedback inbox");
  return res.json() as Promise<{
    ok: boolean;
    count: number;
    entries: FeedbackEntry[];
    cancellationReasons?: Partial<Record<CancellationFeedbackReasonCode | "not_provided", number>>;
  }>;
}

export async function summarizeFeedback(adminKey: string): Promise<{
  ok: boolean;
  count: number;
  summary: string | null;
  sentiment: string | null;
  themes: string[];
  message?: string;
}> {
  const res = await fetchWithTimeout(`${API_BASE}/api/feedback/admin/summary`, {
    method: "POST",
    headers: adminHeaders(adminKey, { "Content-Type": "application/json" }),
    body: "{}",
  }, 30_000);
  if (!res.ok) throw await readError(res, "feedback summary");
  return res.json() as Promise<{
    ok: boolean;
    count: number;
    summary: string | null;
    sentiment: string | null;
    themes: string[];
    message?: string;
  }>;
}

export async function generateFeedbackPriorities(adminKey: string): Promise<{ ok: boolean; count: number; prompt: string }> {
  const res = await fetchWithTimeout(`${API_BASE}/api/feedback/admin/priorities`, {
    method: "POST",
    headers: adminHeaders(adminKey, { "Content-Type": "application/json" }),
    body: "{}",
  }, 30_000);
  if (!res.ok) throw await readError(res, "feedback priorities");
  return res.json() as Promise<{ ok: boolean; count: number; prompt: string }>;
}
