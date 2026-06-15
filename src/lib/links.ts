import type { SchedEvent, Category, EventLink, LinkSuggestion } from "./types";

/** Keyword → category inference for auto-categorization (multilingual-ish). */
const CATEGORY_KEYWORDS: [Category, string[]][] = [
  ["work", ["work", "shift", "job", "boulot", "trabajo", "turno", "arbeit", "schicht", "trabalho", "meeting client", "register", "register cash"]],
  ["school", ["class", "lecture", "lab", "tutorial", "exam", "midterm", "final", "study", "assignment", "homework", "course", "seminar", "cours", "examen", "clase", "estudio", "vorlesung", "klausur", "aula", "prova", "coen", "comp", "math", "engr"]],
  ["fitness", ["gym", "run", "workout", "training", "soccer", "football", "basketball", "yoga", "match", "practice", "swim", "cycling", "entrenamiento", "fútbol", "fitness", "lauf", "treino"]],
  ["health", ["doctor", "dentist", "clinic", "therapy", "appointment doctor", "checkup", "vaccine", "physio", "médecin", "dentiste", "médico", "arzt", "consulta", "hospital"]],
  ["social", ["party", "dinner", "drinks", "hangout", "birthday", "date", "brunch", "concert", "wedding", "fête", "cena", "fiesta", "geburtstag", "festa", "jantar"]],
  ["family", ["family", "mom", "dad", "grandma", "grandpa", "parents", "famille", "familia", "familie", "família", "kids"]],
  ["project", ["project", "deadline", "presentation", "demo", "launch", "sprint", "pitch", "interview", "projet", "proyecto", "projekt", "projeto", "entrevista", "entretien"]],
  ["personal", ["passport", "visa", "flight", "trip", "travel", "vacation", "hotel", "bank", "errand", "groceries", "haircut", "renew", "license", "dmv", "passeport", "vol", "voyage", "viaje", "vuelo", "reise", "viagem", "voo"]],
];

export function inferCategory(title: string): Category | null {
  const tl = title.toLowerCase();
  if (!tl.trim()) return null;
  for (const [cat, words] of CATEGORY_KEYWORDS) {
    if (words.some((w) => tl.includes(w))) return cat;
  }
  return null;
}

// preparatory / prerequisite words and the anchors they usually precede
const PREP_WORDS = ["passport", "visa", "ticket", "book", "booking", "renew", "pick up", "pickup", "buy", "get ", "prepare", "prep", "study", "review", "pack", "print", "apply", "application", "register", "registration", "deposit", "pay ", "checkin", "check-in", "rsvp", "passeport", "billet", "réserver", "boleto", "billete", "comprar", "reservar", "estudiar", "estudar"];
const ANCHOR_WORDS = ["flight", "trip", "travel", "vacation", "holiday", "exam", "test", "interview", "meeting", "presentation", "conference", "wedding", "ceremony", "appointment", "match", "game", "concert", "vol", "voyage", "examen", "entretien", "viaje", "vuelo", "entrevista", "reunión", "prova", "voo"];

const STOP = new Set(["the", "a", "an", "to", "for", "of", "my", "at", "in", "on", "and", "with", "de", "la", "le", "el", "para", "mi"]);
function tokens(s: string): string[] {
  return s.toLowerCase().replace(/[^a-z0-9áéíóúüñàâçèêëîïôûœ\s]/gi, " ").split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w));
}
function shareToken(a: string, b: string): boolean {
  const tb = new Set(tokens(b));
  return tokens(a).some((w) => tb.has(w));
}
const has = (s: string, words: string[]) => words.some((w) => s.toLowerCase().includes(w));

/**
 * Instant local heuristic: find likely prerequisite→dependent links involving
 * the given new events. Catches common cases (passport before flight, study
 * before exam) with zero latency; the planner pass augments this.
 */
export function localSuggestLinks(newEvents: SchedEvent[], allEvents: SchedEvent[], existing: EventLink[]): LinkSuggestion[] {
  const out: LinkSuggestion[] = [];
  const linked = new Set(existing.map((l) => key(l.dependentId, l.prerequisiteId)));
  const seen = new Set<string>();

  for (const a of newEvents) {
    for (const b of allEvents) {
      if (a.id === b.id) continue;
      const pair = [a, b];
      // identify which is prep and which is anchor
      const aPrep = has(a.title, PREP_WORDS), bPrep = has(b.title, PREP_WORDS);
      const aAnchor = has(a.title, ANCHOR_WORDS), bAnchor = has(b.title, ANCHOR_WORDS);

      let prereq: SchedEvent | null = null, dep: SchedEvent | null = null, conf = 0;
      if (aPrep && bAnchor) { prereq = a; dep = b; conf = 0.7; }
      else if (bPrep && aAnchor) { prereq = b; dep = a; conf = 0.7; }

      if (prereq && dep) {
        // boost if they share a token (same destination/subject) or prereq is earlier
        if (shareToken(prereq.title, dep.title)) conf += 0.2;
        if (prereq.date <= dep.date) conf += 0.05;
        else conf -= 0.3; // prereq after dependent is unlikely
        if (conf < 0.55) { prereq = null; dep = null; }
      }

      if (prereq && dep) {
        const k = key(dep.id, prereq.id);
        if (linked.has(k) || seen.has(k)) continue;
        seen.add(k);
        out.push({
          dependentId: dep.id,
          prerequisiteId: prereq.id,
          kind: "requires",
          reason: `"${dep.title}" likely needs "${prereq.title}" done first.`,
          confidence: Math.min(0.95, conf),
          by: "heuristic",
        });
      }
      void pair;
    }
  }
  return out.sort((x, y) => y.confidence - x.confidence);
}

export function key(a: string, b: string) {
  return [a, b].sort().join("::");
}

/** All links touching an event id. */
export function linksFor(id: string, links: EventLink[]): EventLink[] {
  return links.filter((l) => l.dependentId === id || l.prerequisiteId === id);
}

/** The "other" event id in a link relative to `id`. */
export function otherId(id: string, link: EventLink): string {
  return link.dependentId === id ? link.prerequisiteId : link.dependentId;
}
