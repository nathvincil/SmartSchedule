import { peopleHubApi } from "./peopleHub";
import { todayISO } from "./date";
import type { SocialChatMessage } from "./types";

export type PlannerChatResult = {
  reply: string;
  message: SocialChatMessage;
  proposals: Array<{ id: string }>;
  skipped: Array<{ shareId: string; eventId: string; error: string }>;
};

/** Pro-only: ask the planner to coordinate the two shared calendars inside a DM.
 *  Every suggestion comes back as a confirm-gated reschedule proposal — nothing
 *  is written to either calendar until the other person accepts. */
export async function runChatPlanner(chatId: string, message: string, lang?: string): Promise<PlannerChatResult> {
  const res = await peopleHubApi<{ ok: true } & PlannerChatResult>("/api/chat/planner", {
    method: "POST",
    body: JSON.stringify({ chatId, message, today: todayISO(), lang }),
  });
  return { reply: res.reply, message: res.message, proposals: res.proposals || [], skipped: res.skipped || [] };
}
