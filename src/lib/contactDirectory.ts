import type { DeviceContact } from "./contactMatch";

export const CONTACT_DIRECTORY_INITIAL_LIMIT = 6;
export const CONTACT_DIRECTORY_PAGE_SIZE = 18;

function foldSearchValue(value: unknown): string {
  return String(value || "")
    .normalize("NFKD")
    .replace(/\p{Diacritic}/gu, "")
    .toLocaleLowerCase()
    .trim();
}

export function contactMatchesSearch(contact: DeviceContact, query: string, extraValues: unknown[] = []): boolean {
  const foldedQuery = foldSearchValue(query);
  if (!foldedQuery) return true;

  const searchable = foldSearchValue([
    contact.displayName,
    ...contact.emails,
    ...contact.phones,
    ...extraValues,
  ].join(" "));
  if (searchable.includes(foldedQuery)) return true;

  const digits = foldedQuery.replace(/\D/g, "");
  return digits.length >= 2 && contact.phones.some((phone) => phone.replace(/\D/g, "").includes(digits));
}

export function nextContactLimit(current: number, total: number): number {
  return Math.min(total, Math.max(CONTACT_DIRECTORY_INITIAL_LIMIT, current) + CONTACT_DIRECTORY_PAGE_SIZE);
}

export const __contactDirectoryInternalsForTests = { foldSearchValue };
