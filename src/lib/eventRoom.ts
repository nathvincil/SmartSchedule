/** A room is an indoor destination, not a geocodable street address. */
export function cleanEventRoom(value: unknown): string {
  return typeof value === "string" ? value.replace(/[\r\n\t]+/g, " ").trim().slice(0, 120) : "";
}

/** Display only: routing/weather must continue to use location alone. */
export function eventPlaceLabel(event: { room?: string; location?: string }): string {
  return [cleanEventRoom(event.room), event.location?.trim()].filter(Boolean).join(" · ");
}

/** Older extractor fallback: split only an explicitly labelled room, never a
 * bare course code, street number, or a guess based on unrelated notes. */
export function normalizeEventPlace(event: { room?: unknown; location?: unknown }): { room?: string; location?: string } {
  const room = cleanEventRoom(event.room);
  const location = typeof event.location === "string" ? event.location.trim() : "";
  const match = location.match(/^(?:(.*?)\s*[,;·]\s*)?(?:room|rm\.?|local|salle|classroom|aula|sala|raum)\s*[:#]?\s*([\p{L}\d][\p{L}\d ._-]{0,60})$/iu);
  if (match) return { room: room || cleanEventRoom(match[2]), location: match[1]?.trim() || undefined };
  return { room: room || undefined, location: location || undefined };
}

/** Calendar providers have no portable room property. Retain it in Fasti's
 * existing metadata footer, leaving the provider's routing address untouched. */
export function roomFromDeviceNotes(notes?: string): string | undefined {
  const footer = notes?.split("— Fasti —").slice(1).join("— Fasti —");
  const value = footer?.match(/^Fasti room: (.*)$/m)?.[1];
  if (value === undefined) return undefined;
  try { const parsed: unknown = JSON.parse(value); return typeof parsed === "string" ? cleanEventRoom(parsed) : undefined; }
  catch { return undefined; }
}
