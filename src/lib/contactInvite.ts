import { Capacitor } from "@capacitor/core";
import { normalizeSocialContactPhone } from "./social";
import { copyTextToClipboard } from "./clipboard";

export type ContactInviteOutcome = "message" | "shared" | "copied" | "cancelled";

export function buildContactInviteText(inviterName?: string): string {
  const greeting = inviterName?.trim() ? `${inviterName.trim()} invited you` : "You have been invited";
  return `${greeting} to Fasti - a smarter way to share schedules and coordinate plans. Join here:`;
}

export function buildSmsInviteUrl(phone: string, text: string, platform = Capacitor.getPlatform()): string {
  const recipient = normalizeSocialContactPhone(phone);
  if (!recipient) return "";
  const separator = platform === "ios" ? "&" : "?";
  return `sms:${recipient}${separator}body=${encodeURIComponent(text)}`;
}

async function copyInvite(text: string, url: string): Promise<void> {
  await copyTextToClipboard(`${text}\n${url}`.trim());
}

/**
 * Opens a user-controlled device composer for a known phone number. No message is
 * sent by Fasti. On iOS it opens Messages (and iMessage when the recipient uses it);
 * on Android it opens the device's chosen SMS app. Other platforms use the share sheet.
 */
export async function inviteContact(input: { phone?: string; inviterName?: string; inviteUrl: string }): Promise<ContactInviteOutcome> {
  const text = buildContactInviteText(input.inviterName);
  const message = `${text}\n${input.inviteUrl}`;
  const native = Capacitor.isNativePlatform();
  const phone = input.phone ? normalizeSocialContactPhone(input.phone) : "";
  if (native && phone && typeof window !== "undefined") {
    const smsUrl = buildSmsInviteUrl(phone, message);
    if (smsUrl) {
      window.location.assign(smsUrl);
      return "message";
    }
  }

  const nav = navigator as Navigator & { share?: (data: ShareData) => Promise<void> };
  if (nav.share) {
    try {
      await nav.share({ title: "Join me on Fasti", text, url: input.inviteUrl });
      return "shared";
    } catch (error) {
      if ((error as DOMException)?.name === "AbortError") return "cancelled";
    }
  }

  if (phone && typeof window !== "undefined") {
    const smsUrl = buildSmsInviteUrl(phone, message);
    if (smsUrl) {
      window.location.assign(smsUrl);
      return "message";
    }
  }

  await copyInvite(text, input.inviteUrl);
  return "copied";
}
