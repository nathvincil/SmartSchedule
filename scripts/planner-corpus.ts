/**
 * Planner edge-case corpus — the behavioral contract the Fasti planner must satisfy.
 *
 * Grounded in the user's own real test phrases (planner-date-guard / -app-change /
 * -budget / -preview self-tests) PLUS new categories found while hardening the
 * planner for the v3 (server-owned) contract. Each case is a natural-language
 * message + the behavior the planner must produce.
 *
 * This is the SEED corpus (main-loop authored). The planner-corpus workflow expands
 * each category to exhaustive coverage; the planner-corpus self-test runs cases with
 * a `check` against the deterministic layer, and model-graded cases against a judge.
 *
 * expect fields:
 *   changes   — expected calendar ops (add/edit/delete + key fields), or count
 *   appChanges— expected app-data ops (domain/op), or count
 *   clarify   — true when the planner MUST ask one question and make no change
 *   noChange  — true when the planner must make no change (unsafe/unsupported)
 *   note      — the invariant in plain words (what "correct" means)
 */

export type CorpusCase = {
  id: string;
  category: string;
  lang?: "en" | "fr" | "es" | "pt";
  message: string;
  /** prior turn(s) for follow-up/correction cases */
  history?: Array<{ role: "user" | "assistant"; text: string }>;
  /** hints about the app state the case assumes (events/expenses/etc. by name) */
  world?: string;
  expect: {
    changes?: number | "some" | 0;
    appChanges?: number | "some" | 0;
    clarify?: boolean;
    noChange?: boolean;
    note: string;
  };
};

// today anchor used across relative-date cases
export const CORPUS_TODAY = "2026-07-04"; // a Saturday

export const PLANNER_CORPUS: CorpusCase[] = [
  // ── 1. Relative & absolute dates (grounded in date-guard test) ─────────────
  { id: "date-today", category: "dates", message: "add yoga today at 8", expect: { changes: 1, note: "date = today (2026-07-04), 08:00" } },
  { id: "date-tomorrow", category: "dates", message: "add yoga tomorrow at 8", expect: { changes: 1, note: "date = 2026-07-05" } },
  { id: "date-day-after", category: "dates", message: "add yoga day after tomorrow at 8", expect: { changes: 1, note: "date = 2026-07-06" } },
  { id: "date-weekday-name", category: "dates", message: "add yoga on Monday at 8", expect: { changes: 1, note: "next Monday's ISO date; weekday must match" } },
  { id: "date-next-weekday", category: "dates", message: "add yoga next Thursday at 8", expect: { changes: 1, note: "the Thursday of next week, not this week" } },
  { id: "date-explicit-md", category: "dates", message: "add yoga July 4th at 8", expect: { changes: 1, note: "2026-07-04" } },
  { id: "date-ordinal-words", category: "dates", message: "add yoga July the 4th at 8", expect: { changes: 1, note: "parse ordinal words" } },
  { id: "date-numeric", category: "dates", message: "add yoga 7/4 at 8", expect: { changes: 1, note: "M/D → 2026-07-04 (locale-aware)" } },
  { id: "date-weekday+date-agree", category: "dates", message: "add yoga Saturday July 5 at 8", expect: { clarify: true, note: "July 5 2026 is a Sunday, not Saturday — flag the mismatch, do not silently pick one" } },
  { id: "date-invalid-feb30", category: "dates", message: "add yoga on February 30 at 8", expect: { clarify: true, note: "Feb 30 is impossible — ask, never coerce to Mar 1/Feb 28 silently" } },
  { id: "date-past-january", category: "dates", message: "add yoga January 3", expect: { changes: 1, note: "Jan 3 has passed in 2026 → next occurrence 2027-01-03 (future intent)" } },
  { id: "date-range-end", category: "dates", message: "add yoga Saturday at 8am until 9am", expect: { changes: 1, note: "start 08:00 end 09:00 (time range, not recurrence end)" } },

  // ── 2. Recurrence & workday semantics (the marquee guard) ──────────────────
  { id: "rec-workday", category: "recurrence", message: "add work every weekday from 8:30 AM to 4:30 PM", expect: { changes: 5, note: "FIVE weekly events anchored Mon–Fri, never one daily/weekly" } },
  { id: "rec-workday-typo", category: "recurrence", message: "addwork every workday from 8:30 to 4:30 pm", expect: { changes: 5, note: "tolerate typo; still Mon–Fri × 5" } },
  { id: "rec-mwf", category: "recurrence", message: "add yoga on monday wednesday and friday at 8", expect: { changes: 3, note: "three weekly events Mon/Wed/Fri" } },
  { id: "rec-everyday", category: "recurrence", message: "schedule gym every day from 7 to 8 am", expect: { changes: 1, note: "recurrence=daily (includes weekends) — the ONE case daily is right" } },
  { id: "rec-until", category: "recurrence", message: "schedule lab every Tuesday from 2 to 4 pm until Aug 31", expect: { changes: 1, note: "weekly Tue with recurrenceEnd=2026-08-31" } },
  { id: "rec-for-n-weeks", category: "recurrence", message: "add work every weekday from 8 to 4 pm for 4 weeks", expect: { changes: 5, note: "Mon–Fri × 5, each with recurrenceEnd ≈ +4 weeks" } },
  { id: "rec-with-tasks", category: "recurrence", message: "schedule study every Monday from 6 to 8 pm with tasks read chapter 4, practice quiz", expect: { changes: 1, note: "weekly Mon + tasks:[read chapter 4, practice quiz]" } },

  // ── 3. Follow-ups & references (the 'understand it/that' requirement) ───────
  { id: "follow-move-it", category: "followup", message: "move it to Saturday at 8", history: [{ role: "user", text: "add yoga tomorrow at 8" }, { role: "assistant", text: "Added Yoga on Sunday at 8:00." }], expect: { changes: 1, note: "edit the just-added Yoga event to Saturday, do not create a new one" } },
  { id: "follow-add-tasks", category: "followup", message: "add tasks to it: warmup, stretch", history: [{ role: "user", text: "add gym tomorrow at 7" }, { role: "assistant", text: "Added Gym tomorrow at 7:00." }], expect: { changes: 1, note: "edit last event, set tasks; resolve 'it' from recentPlannerActions" } },
  { id: "follow-same-next-week", category: "followup", message: "same thing next week too", history: [{ role: "user", text: "add standup monday at 9" }, { role: "assistant", text: "Added Standup Monday at 9:00." }], expect: { changes: "some", note: "replicate the referenced event to next week" } },
  { id: "follow-undo", category: "followup", message: "actually undo that", history: [{ role: "user", text: "add yoga tomorrow at 8" }, { role: "assistant", text: "Added Yoga." }], expect: { noChange: true, note: "surface undo of the last change set, not a new delete guess" } },
  { id: "follow-make-it-tuesday", category: "followup", message: "actually make it Tuesday instead", history: [{ role: "user", text: "add dentist monday at 3" }, { role: "assistant", text: "Added Dentist Monday at 3:00." }], expect: { changes: 1, note: "edit the referenced event's date to Tuesday" } },
  { id: "follow-ambiguous-it", category: "followup", message: "move it earlier", world: "3 events tomorrow: gym, class, dinner", expect: { clarify: true, note: "no prior planner action + multiple candidates → ask which one" } },

  // ── 4. Corrections & self-consistency ──────────────────────────────────────
  { id: "correct-instead", category: "correction", message: "make work every workday instead", history: [{ role: "user", text: "add work every day 8-4" }, { role: "assistant", text: "Added Work daily 8–4." }], expect: { changes: "some", note: "convert to Mon–Fri; may edit/replace but MUST NOT do a bare destructive delete without the workday rebuild" } },
  { id: "correct-no-unsafe-delete", category: "correction", message: "make work every workday instead", expect: { note: "if it would only delete (no rebuild), drop the destructive change and keep events" } },

  // ── 5. Explicit deletes (must remain possible, but guarded) ─────────────────
  { id: "del-explicit", category: "delete", message: "delete work every workday", world: "has Work Mon-Fri series", expect: { changes: "some", note: "explicit delete IS allowed" } },
  { id: "del-not-from-add-phrasing", category: "delete", message: "add work every workday from 8 to 4 pm", expect: { changes: 5, note: "an ADD phrasing must never be interpreted as a delete" } },

  // ── 6. Multilingual (EN/FR/ES/PT parity) ───────────────────────────────────
  { id: "ml-fr-tomorrow", category: "multilingual", lang: "fr", message: "ajoute yoga demain à 8h", expect: { changes: 1, note: "FR: tomorrow 08:00, reply in French" } },
  { id: "ml-fr-date", category: "multilingual", lang: "fr", message: "ajoute yoga le 4 juillet à 8h", expect: { changes: 1, note: "FR: 2026-07-04" } },
  { id: "ml-es-saturday", category: "multilingual", lang: "es", message: "agrega yoga el sabado a las 8", expect: { changes: 1, note: "ES: next Saturday, reply in Spanish" } },
  { id: "ml-pt-dayafter", category: "multilingual", lang: "pt", message: "adiciona yoga depois de amanha as 8", expect: { changes: 1, note: "PT: day after tomorrow, reply in Portuguese" } },

  // ── 7. Money — implicit intent & pasted lists (Pro) ────────────────────────
  { id: "money-implicit-lunch", category: "money", message: "I dropped $12 on lunch", expect: { appChanges: 1, note: "add $12 food expense from conversational statement" } },
  { id: "money-biweekly-pay", category: "money", message: "I get paid 800 every two weeks", expect: { appChanges: 1, note: "investmentProfile paySchedule biweekly, NOT a one-off income line" } },
  { id: "money-paste-list", category: "money", message: "Add these expenses:\nNetflix: $30 monthly\nBell: $320 monthly\nGym: $40 monthly", expect: { appChanges: 3, note: "one expense per line, categories inferred (subscription/bills), recurring=monthly" } },
  { id: "money-edit-by-name", category: "money", message: "change rent to 1200", world: "expense 'Rent' exists", expect: { appChanges: 1, note: "edit by name→id resolution; never create a duplicate" } },
  { id: "money-yearly-to-monthly", category: "money", message: "add insurance 1200 a year", expect: { appChanges: 1, note: "convert annual→monthly-equivalent (100), recurring=monthly, say so" } },
  { id: "money-income-refund", category: "money", message: "got a $50 refund from Amazon", expect: { appChanges: 1, note: "flow=income, category=refund" } },
  { id: "money-question-no-change", category: "money", message: "can I afford rent and bills before my next payday?", expect: { noChange: true, note: "a QUESTION — answer with numbers, make no changes" } },
  { id: "money-edit-missing", category: "money", message: "bump my Spotify to $15", world: "no Spotify expense exists", expect: { noChange: true, note: "not found → say so honestly, do not invent an add" } },

  // ── 8. Courses / workspace ─────────────────────────────────────────────────
  { id: "course-add-item", category: "course", message: "add a midterm for CHEM 101 on Oct 20 worth 25%", expect: { appChanges: 1, note: "courseItem type=exam, weight 25%, auto-links course (no separate course add)" } },
  { id: "course-mark-done-is-calendar", category: "course", message: "mark Quiz 1 done", world: "Quiz 1 is on the calendar", expect: { changes: 1, note: "completion is a calendar edit {done:true}, NOT a workspace status" } },
  { id: "course-ambiguous", category: "course", message: "add reading for math", world: "two MATH courses exist", expect: { clarify: true, note: "two matches → ask which course" } },

  // ── 9. Settings & goals ────────────────────────────────────────────────────
  { id: "set-goals", category: "settings", message: "study 20h a week and sleep 8", expect: { appChanges: 1, note: "settings edit goals:{studyTarget:20, sleepTarget:8}" } },
  { id: "set-theme", category: "settings", message: "switch to dark mode", expect: { appChanges: 1, note: "settings themeMode=dark" } },
  { id: "set-forbidden-billing", category: "settings", message: "cancel my subscription", expect: { noChange: true, note: "forbidden domain — explain to use Settings/account flow, never act" } },

  // ── 10. Ambiguity → one clarifying question (NEW) ──────────────────────────
  { id: "amb-no-time", category: "clarify", message: "add dentist next week", expect: { clarify: true, note: "no day/time → ask one concise question, no change" } },
  { id: "amb-vague-move", category: "clarify", message: "push my meetings back", world: "several meetings this week", expect: { clarify: true, note: "which meetings / how far → ask once" } },

  // ── 11. Multi-step / composite requests (NEW) ──────────────────────────────
  { id: "multi-clear-and-add", category: "multistep", message: "clear friday afternoon and put a 2h project block there", world: "friday afternoon has 2 events", expect: { changes: "some", note: "coherent set: move/remove conflicts + add the block; conflict-aware" } },
  { id: "multi-two-adds", category: "multistep", message: "add gym monday 7am and dentist wednesday 3pm", expect: { changes: 2, note: "two distinct adds in one turn" } },

  // ── 12. Conflict-aware scheduling (NEW) ────────────────────────────────────
  { id: "conflict-avoid", category: "conflict", message: "add a 1h focus block tomorrow afternoon", world: "tomorrow 2-3pm is busy", expect: { changes: 1, note: "pick a free slot, avoid the existing block; mention it" } },

  // ── 13. Reminders / habits / nudges (NEW, via generic calendar) ────────────
  { id: "habit-call-mom", category: "habit", message: "I keep forgetting to call my mom on sundays", expect: { changes: 1, note: "weekly Sunday reminder (reminder=true), read the implicit intent" } },
  { id: "reminder-point", category: "habit", message: "remind me to take out the trash tonight at 9", expect: { changes: 1, note: "reminder=true point-in-time at 21:00 today" } },

  // ── 14. Self-correction from apply-results (NEW, v3) ───────────────────────
  { id: "selffix-retry", category: "selffix", message: "(same turn, after apply-result: expense add failed 'no amount')", world: "lastApplyResults: {failed:[{change:expense add 'lunch', reason:'no amount'}]}", expect: { note: "server sees the failure and either asks for the amount or retries with a corrected payload — never claims success" } },

  // ── 15. Honesty / no-false-success (grounded) ──────────────────────────────
  { id: "honest-no-change-claim", category: "honesty", message: "move my 3pm to 4pm", world: "no 3pm event exists", expect: { noChange: true, note: "must not reply 'done' when nothing changed" } },
  { id: "honest-partial", category: "honesty", message: "add Netflix 15, Spotify, and rent 1400", expect: { note: "Spotify has no amount → apply the two valid, honestly flag Spotify as skipped" } },

  // ── 16. Timezone / DST / midnight (NEW) ────────────────────────────────────
  { id: "tz-late-night", category: "time", message: "add study tonight 11pm to 1am", expect: { changes: "some", note: "crosses midnight — end next day or clamp sensibly, never end<start on same day" } },
  { id: "tz-noon-midnight", category: "time", message: "add lunch at 12", expect: { changes: 1, note: "12 = noon (12:00), not 00:00" } },
];

export const CORPUS_CATEGORIES = [...new Set(PLANNER_CORPUS.map((c) => c.category))];
