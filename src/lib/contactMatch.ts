import { Capacitor } from "@capacitor/core";
import type { ContactPayload, ContactsPlugin } from "@capacitor-community/contacts";
import { normalizeSocialContactEmail, normalizeSocialContactPhone } from "./social";

const MAX_CONTACTS = 1000;
const MAX_VALUES_PER_KIND = 3;

export type DeviceContact = {
  id: string;
  displayName: string;
  emails: string[];
  phones: string[];
};

export type DeviceContactsResult =
  | { status: "granted"; contacts: DeviceContact[] }
  | { status: "denied" | "unavailable"; contacts: [] };

function uniqueValues(values: string[], limit = MAX_VALUES_PER_KIND): string[] {
  return Array.from(new Set(values.filter(Boolean))).slice(0, limit);
}

function uniquePhones(values: unknown[], limit = MAX_VALUES_PER_KIND): string[] {
  const phones = new Map<string, string>();
  for (const value of values) {
    const raw = String(value || "").trim();
    const normalized = normalizeSocialContactPhone(raw);
    if (normalized.replace(/\D/g, "").length < 7 || phones.has(normalized)) continue;
    phones.set(normalized, raw);
    if (phones.size >= limit) break;
  }
  return [...phones.values()];
}

function contactDisplayName(contact: ContactPayload, emails: string[], phones: string[]): string {
  const name = contact.name;
  const display = String(name?.display || "").trim();
  if (display) return display;
  const parts = [name?.given, name?.middle, name?.family].map((part) => String(part || "").trim()).filter(Boolean);
  if (parts.length) return parts.join(" ");
  return emails[0] || phones[0] || "Contact";
}

export function normalizeDeviceContacts(contacts: ContactPayload[]): DeviceContact[] {
  const seen = new Set<string>();
  const normalized: DeviceContact[] = [];
  for (const contact of contacts) {
    const emails = uniqueValues((contact.emails || [])
      .map((email) => normalizeSocialContactEmail(email?.address))
      .filter((email) => email.includes("@")));
    const phones = uniquePhones((contact.phones || []).map((phone) => phone?.number));
    if (!emails.length && !phones.length) continue;
    const id = String(contact.contactId || "").trim() || `${emails.join("|")}:${phones.join("|")}`;
    const dedupeKey = `${emails.join("|")}:${phones.map(normalizeSocialContactPhone).join("|")}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    normalized.push({ id, displayName: contactDisplayName(contact, emails, phones), emails, phones });
  }
  return normalized.sort((left, right) => left.displayName.localeCompare(right.displayName)).slice(0, MAX_CONTACTS);
}

/** Reads only the contact fields needed for discovery and a user-initiated invite. */
export async function getDeviceContacts(): Promise<DeviceContactsResult> {
  if (!Capacitor.isNativePlatform()) return { status: "unavailable", contacts: [] };
  try {
    const mod = await import("@capacitor-community/contacts");
    const Contacts = mod?.Contacts as ContactsPlugin | undefined;
    if (!Contacts?.getContacts) return { status: "unavailable", contacts: [] };
    let status = (await Contacts.checkPermissions().catch(() => null))?.contacts;
    if (status === "prompt" || status === "prompt-with-rationale" || status == null) {
      status = (await Contacts.requestPermissions().catch(() => null))?.contacts;
    }
    if (status !== "granted" && status !== "limited") return { status: "denied", contacts: [] };
    const result = await Contacts.getContacts({
      projection: { name: true, emails: true, phones: true },
    }).catch(() => null);
    return { status: "granted", contacts: normalizeDeviceContacts(result?.contacts || []) };
  } catch {
    return { status: "unavailable", contacts: [] };
  }
}

/** Compatibility wrapper for callers that only need email addresses. */
export async function getContactEmails(): Promise<string[]> {
  const result = await getDeviceContacts();
  return result.status === "granted" ? Array.from(new Set(result.contacts.flatMap((contact) => contact.emails))) : [];
}

export const __contactMatchInternalsForTests = { normalizeDeviceContacts };
