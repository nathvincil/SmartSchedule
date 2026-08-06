// Multi-semester scoping.
//
// The rule this file protects: switching semester is a VIEW change. It must never mutate,
// drop, or reorder course data, and it must never be able to strand the user on an empty
// screen — a term that no longer exists has to fall back to showing everything.

import assert from "node:assert/strict";
import { ALL_TERMS, coursesForTerm, defaultTerm, knownTerms, pendingTermSuggestion, resolveActiveTerm, suggestedTerms } from "../src/lib/terms";
import type { Course } from "../src/lib/types";

function course(patch: Partial<Course> & { id: string; term: string }): Course {
  return {
    code: patch.code ?? patch.id.toUpperCase(),
    name: patch.name ?? `Course ${patch.id}`,
    color: "#0A84FF",
    priority: "normal",
    weeklyStudyHours: 3,
    createdAt: 1,
    updatedAt: 1,
    ...patch,
  } as Course;
}

const fall26 = course({ id: "a", term: "Fall 2026" });
const winter26 = course({ id: "b", term: "Winter 2026" });
const spring25 = course({ id: "c", term: "Spring 2025" });
const fall25 = course({ id: "d", term: "Fall 2025" });
const untermed = course({ id: "e", term: "" });
const all = [spring25, fall26, untermed, fall25, winter26];

// ── Ordering: newest first, by year then season within the year.
assert.deepEqual(
  knownTerms(all),
  ["Fall 2026", "Winter 2026", "Fall 2025", "Spring 2025"],
  "terms list newest-first by year, then by season within a year",
);
assert.ok(!knownTerms(all).includes(""), "a blank term is never offered as a selectable semester");
assert.deepEqual(knownTerms([]), [], "no courses means no terms");

// ── Default: a returning student opens on their current semester, not on everything.
assert.equal(defaultTerm(all), "Fall 2026", "the newest term is the default scope");
assert.equal(defaultTerm([]), ALL_TERMS, "with no courses the default is the all-terms sentinel");

// ── Filtering.
assert.deepEqual(
  coursesForTerm(all, "Fall 2025").map((c) => c.id),
  ["d"],
  "scoping to a term returns only that term's courses",
);
assert.equal(coursesForTerm(all, ALL_TERMS).length, all.length, "the all-terms sentinel returns every course");

// ── The critical safety property: a stale/renamed term must NOT blank the screen.
assert.equal(
  resolveActiveTerm("Summer 2019", all),
  ALL_TERMS,
  "a stored term with no remaining courses resolves to all-terms, never to an empty view",
);
assert.equal(
  coursesForTerm(all, "Summer 2019").length,
  all.length,
  "an unknown term shows everything rather than hiding the user's whole workspace",
);
assert.equal(resolveActiveTerm("  Fall 2026  ", all), "Fall 2026", "surrounding whitespace still resolves");
assert.equal(resolveActiveTerm(ALL_TERMS, all), ALL_TERMS, "the all-terms sentinel is preserved");

// ── Switching semesters is non-destructive: same objects, untouched, still all there.
const snapshot = JSON.stringify(all);
const viewA = coursesForTerm(all, "Fall 2026");
const viewB = coursesForTerm(all, "Spring 2025");
const backToA = coursesForTerm(all, "Fall 2026");
assert.equal(JSON.stringify(all), snapshot, "scoping never mutates the underlying course list");
assert.deepEqual(backToA.map((c) => c.id), viewA.map((c) => c.id), "switching away and back restores the same courses");
assert.ok(viewA[0] === fall26, "scoping returns the original course objects, not copies that could drift");
assert.deepEqual(viewB.map((c) => c.id), ["c"], "an old semester is still fully readable after switching away");

// A course with no term is only ever reachable through the all-terms view — it must not
// silently vanish from the app just because it predates term tagging.
assert.ok(
  coursesForTerm(all, ALL_TERMS).some((c) => c.id === "e"),
  "an untermed legacy course remains visible under all-semesters",
);
assert.ok(
  !coursesForTerm(all, "Fall 2026").some((c) => c.id === "e"),
  "an untermed course does not leak into a specific semester",
);

// ── Calendar-derived semester suggestions.
// These MUST agree with inferTerm() in courseSync.ts (Jan–Apr Winter, May–Aug Summer,
// Sep–Dec Fall). If they drift, a hand-added course and an imported one land in different
// "semesters" for the same date — which is exactly the bug that made a bare year ("2026")
// show up as its own term next to the real "Fall 2026".
assert.deepEqual(
  suggestedTerms("2026-08-06"),
  ["Winter 2026", "Summer 2026", "Fall 2026"],
  "August sits in Summer, offering the surrounding Winter/Summer/Fall of 2026",
);
assert.deepEqual(
  suggestedTerms("2026-02-10"),
  ["Fall 2025", "Winter 2026", "Summer 2026"],
  "February is Winter, and the PREVIOUS season correctly rolls back into the prior year",
);
assert.deepEqual(
  suggestedTerms("2026-11-30"),
  ["Summer 2026", "Fall 2026", "Winter 2027"],
  "late Fall correctly rolls the NEXT season forward into the following year",
);
assert.deepEqual(suggestedTerms("not-a-date"), [], "an unparseable date suggests nothing rather than throwing");

// The suggestion for "today" must be exactly what an import would infer for the same day,
// so the manual form and the importer can never disagree.
for (const day of ["2026-01-15", "2026-04-30", "2026-05-01", "2026-08-31", "2026-09-01", "2026-12-31"]) {
  const season = suggestedTerms(day)[1]; // index 1 is the CURRENT season
  const month = Number(day.slice(5, 7)) - 1;
  const expected = `${month <= 3 ? "Winter" : month <= 7 ? "Summer" : "Fall"} ${day.slice(0, 4)}`;
  assert.equal(season, expected, `manual-form suggestion matches inferTerm's season boundary on ${day}`);
}

// ── Post-import semester suggestion.
// The contract: surface an import's guessed semester ONCE so it can be corrected, and never
// re-ask once the user has answered — including when a later import lands in the same term.
{
  const imported = (id: string, term: string) => course({ id, term, autoCreated: true } as Partial<Course> & { id: string; term: string });
  const handMade = (id: string, term: string) => course({ id, term });

  const fresh = [imported("i1", "Fall 2026"), imported("i2", "Fall 2026")];
  const suggestion = pendingTermSuggestion(fresh, []);
  assert.equal(suggestion?.term, "Fall 2026", "an unconfirmed imported semester is suggested");
  assert.deepEqual(suggestion?.courseIds.sort(), ["i1", "i2"], "the suggestion covers every course the import filed under that term");

  assert.equal(
    pendingTermSuggestion(fresh, ["Fall 2026"]),
    null,
    "once confirmed, the same semester is never suggested again",
  );

  // The core of "if it wasn't done already": a NEW import into an already-answered term
  // must stay silent rather than re-asking a settled question.
  const laterImport = [...fresh, imported("i3", "Fall 2026")];
  assert.equal(pendingTermSuggestion(laterImport, ["Fall 2026"]), null, "a later import into a settled term does not re-prompt");

  // A hand-created course carries a term the user typed — nothing to confirm.
  assert.equal(
    pendingTermSuggestion([handMade("h1", "Spring 2027")], []),
    null,
    "hand-created courses are never second-guessed",
  );

  // Correcting the guess must retire BOTH names, or the original guess resurfaces on the
  // next import into it.
  const corrected = pendingTermSuggestion(
    [imported("i4", "Summer 2026")],
    ["Summer 2026", "Fall 2026"],
  );
  assert.equal(corrected, null, "recording both the guessed and the chosen term retires the prompt for good");

  // With several unconfirmed terms, ask about the most recent import first.
  const mixed = [imported("old", "Fall 2025"), imported("new", "Fall 2026")];
  assert.equal(pendingTermSuggestion(mixed, [])?.term, "Fall 2026", "the newest unconfirmed semester is asked about first");

  // Untermed imports cannot produce a prompt with no semester to show.
  assert.equal(pendingTermSuggestion([imported("blank", "")], []), null, "an import with no inferred term produces no prompt");
}

console.log("terms self-test passed");
