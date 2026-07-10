export function isSha256Hex(value: unknown): value is string {
  return typeof value === "string" && /^[a-f0-9]{64}$/i.test(value.trim());
}

export function normalizeSocialContactEmail(value: unknown): string {
  return String(value ?? "").trim().toLowerCase();
}

export function normalizeSocialContactPhone(value: unknown): string {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  const digits = raw.replace(/[^\d+]/g, "");
  const plus = digits.startsWith("+") ? "+" : "";
  return plus + digits.replace(/\D/g, "");
}

export function normalizeSocialContactValue(value: unknown): string {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  if (raw.includes("@")) return `email:${normalizeSocialContactEmail(raw)}`;
  const phone = normalizeSocialContactPhone(raw);
  return phone ? `phone:${phone}` : raw.toLowerCase();
}

export async function sha256Hex(value: string): Promise<string> {
  const cryptoApi = globalThis.crypto?.subtle;
  if (!cryptoApi) throw new Error("crypto_subtle_unavailable");
  const digest = await cryptoApi.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function hashSocialContact(value: unknown): Promise<string> {
  const normalized = normalizeSocialContactValue(value);
  if (!normalized) return "";
  return sha256Hex(normalized);
}
