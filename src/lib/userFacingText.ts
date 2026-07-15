export function isOpaqueUserFacingToken(value: unknown): boolean {
  const text = String(value || "").trim();
  if (!text) return true;
  if (text.length > 80) return true;
  if (/^[a-f0-9]{20,}$/i.test(text)) return true;
  if (/^[a-z0-9_-]{10,}$/i.test(text)) {
    const lower = text.toLowerCase();
    const vowels = lower.match(/[aeiou]/g)?.length || 0;
    if (/[\d_-]/.test(text)) return true;
    if (lower === text && vowels <= 2) return true;
  }
  if (/^[a-z]+(?:\.[a-zA-Z0-9_-]+){2,}$/.test(text)) return true;
  return false;
}

export function safeEventTitleForDisplay(value: unknown, fallback = "an event"): string {
  const text = String(value || "").trim();
  if (!text || isOpaqueUserFacingToken(text)) return fallback;
  return text;
}

export function safePersonNameForDisplay(value: unknown, fallback = "someone"): string {
  const text = String(value || "").trim();
  if (!text || isOpaqueUserFacingToken(text)) return fallback;
  return text;
}

export function sanitizePlannerChatDisplayText(value: unknown): string {
  let text = String(value || "");
  if (!text) return "";
  text = text.replace(/\bpeople\.plannerChat\.selfDelete\b/g, "Removed event");
  text = text.replace(/\bshare_propose_failed\b/g, "Could not send the proposal.");
  text = text.replace(/\bshare_mutate_failed\b/g, "Could not update the shared event.");
  text = text.replace(/\bplanner_self_action_failed\b/g, "Could not apply that calendar change.");
  text = text.replace(/\bplanner_chat_disabled\b/g, "Planner chat is unavailable right now.");
  text = text.replace(/\bProposed a new time for\s+([a-z0-9_-]{10,})\b/gi, "Proposed a new time for an event");
  text = text.replace(/\bProposed removing\s+([a-z0-9_-]{10,})\b/gi, "Proposed removing an event");
  text = text.replace(/\bProposed adding\s+\"?([a-z0-9_-]{10,})\"?\s+to your calendar\b/gi, "Proposed adding an event to your calendar");
  text = text.replace(/\bour shared calendar\b/gi, "shared calendars");
  text = text.replace(/\bour shared calendars\b/gi, "shared calendars");
  text = text.replace(/\bour calendars\b/gi, "the calendars");
  text = text.replace(/\bwe(?:'re| are) both\b/gi, "you are both");
  text = text.replace(/\bwe both\b/gi, "you both");
  text = text.replace(/\bwe have\b/gi, "you both have");
  text = text.replace(/\bwe also have\b/gi, "you also have");
  text = text.replace(/\bwe're free\b/gi, "you are both free");
  text = text.replace(/\bwe are free\b/gi, "you are both free");
  text = text.replace(/\bfor us\b/gi, "for you both");
  text = text.replace(/\bwith us\b/gi, "with you both");
  text = text.replace(/\bus\b/gi, "you both");
  text = text.replace(/\bI don't have any events listed for someone named ([^.\n]+) in shared calendars\b/gi, "I don't see events for $1 in shared calendars");
  return text;
}

export function looksLikeFastiScheduleText(value: unknown): boolean {
  const text = String(value || "").trim();
  return /^(I can only|I can create|I don't see|I don't have|I've added|Okay, I've|The .+ has been|Next week,|His shifts|Proposed |Review this calendar change)/i.test(text);
}
