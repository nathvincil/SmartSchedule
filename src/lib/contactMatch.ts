import { Capacitor } from "@capacitor/core";

type NativeContact = {
  emails?: Array<string | { address?: string; email?: string; value?: string }>;
};

function emailValue(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (value && typeof value === "object") {
    const raw = value as { address?: unknown; email?: unknown; value?: unknown };
    return String(raw.address || raw.email || raw.value || "").trim();
  }
  return "";
}

export async function getContactEmails(): Promise<string[]> {
  if (!Capacitor.isNativePlatform()) return [];
  try {
    const pluginName = "@capacitor/contacts";
    const mod: any = await import(/* @vite-ignore */ pluginName);
    const Contacts = mod?.Contacts;
    if (!Contacts?.getContacts) return [];
    if (Contacts.requestPermissions) {
      const permission = await Contacts.requestPermissions().catch(() => null);
      const contactsState = permission?.contacts || permission?.granted;
      if (contactsState && contactsState !== "granted") return [];
    }
    const result = await Contacts.getContacts({
      projection: { name: false, emails: true, phones: false },
    }).catch(() => null);
    const contacts = Array.isArray(result?.contacts) ? result.contacts as NativeContact[] : [];
    return Array.from(new Set(
      contacts.flatMap((contact) => (contact.emails || []).map(emailValue)).filter((email) => email.includes("@"))
    )).slice(0, 500);
  } catch {
    return [];
  }
}
