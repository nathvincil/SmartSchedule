type OutcomeEvent = { id: string; name: string; createdAt: string; feature?: string; meta?: Record<string, unknown> };
const DAY = 86400000;
type IdentityEvent = { id: string; email?: string; subjectHash?: string; rcUserHash?: string; authSource?: string; installHash?: string; hasInstallId?: boolean };
/** Resolve known account IDs across devices. Never join two accounts just
 * because they used the same device. Ambiguous anonymous installs stay separate. */
export function activationPersonResolver<T extends IdentityEvent>(events: T[]): (event: T) => string {
  const parents = new Map<string, string>();
  const root = (key: string): string => { let current = key; while (parents.has(current) && parents.get(current) !== current) current = parents.get(current)!; return current; };
  const keys = (row: T) => [row.email ? `email:${row.email.trim().toLowerCase()}` : "", row.subjectHash && row.authSource !== "ip" ? `subject:${row.subjectHash}` : "", row.rcUserHash ? `rc:${row.rcUserHash}` : ""].filter(Boolean);
  for (const row of events) { const ids = keys(row); for (const id of ids) { if (!parents.has(id)) parents.set(id, id); parents.set(root(id), root(ids[0])); } }
  const installs = new Map<string, Set<string>>();
  for (const row of events) {
    const ids = keys(row);
    if (!row.installHash || row.hasInstallId === false || !ids.length) continue;
    if (!installs.has(row.installHash)) installs.set(row.installHash, new Set());
    installs.get(row.installHash)!.add(root(ids[0]));
  }
  return (row) => {
    const ids = keys(row);
    if (ids.length) return root(ids[0]);
    if (row.installHash && row.hasInstallId !== false) {
      const accounts = installs.get(row.installHash);
      return accounts?.size === 1 ? [...accounts][0] : `install:${row.installHash}`;
    }
    return `unattributed:${row.id}`;
  };
}
export function buildActivationOutcomes<T extends OutcomeEvent>(input: T[], person: (event: T) => string, now = Date.now()) {
  const events = [...new Map(input.map((event) => [event.id, event])).values()].filter((event) => Number.isFinite(Date.parse(event.createdAt)) && Date.parse(event.createdAt) <= now).sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
  const grouped = new Map<string, T[]>();
  for (const event of events) { const key = person(event); if (!key) continue; if (!grouped.has(key)) grouped.set(key, []); grouped.get(key)!.push(event); }
  const durations: number[] = [];
  let importers = 0, d1Eligible = 0, d1Returned = 0, d7Eligible = 0, d7Returned = 0;
  for (const rows of grouped.values()) {
    const first = rows.find((row) => row.name === "import_accepted" && Number(row.meta?.events) > 0);
    if (!first) continue;
    importers++;
    const at = Date.parse(first.createdAt);
    const opened = rows.find((row) => ["onboarding_started", "app_open"].includes(row.name) && Date.parse(row.createdAt) <= at);
    if (opened) durations.push(at - Date.parse(opened.createdAt));
    const returns = rows.filter((row) => ["screen_view", "app_open", "app_resume"].includes(row.name)).map((row) => Date.parse(row.createdAt) - at);
    if (now - at >= 2 * DAY) { d1Eligible++; if (returns.some((elapsed) => elapsed >= DAY && elapsed < 2 * DAY)) d1Returned++; }
    if (now - at >= 7 * DAY) { d7Eligible++; if (returns.some((elapsed) => elapsed >= DAY && elapsed < 7 * DAY)) d7Returned++; }
  }
  durations.sort((a, b) => a - b);
  const middle = Math.floor(durations.length / 2);
  const medianMs = durations.length ? (durations[middle] + durations[Math.floor((durations.length - 1) / 2)]) / 2 : null;
  const receipts = new Map<string, T>();
  const completions = new Map<string, number[]>();
  for (const event of events) {
    if (event.name === "upgrade_action_completed" && event.meta?.intentId) {
      const key = `${person(event)}:${event.meta.intentId}`;
      if (!completions.has(key)) completions.set(key, []);
      completions.get(key)!.push(Date.parse(event.createdAt));
    }
    if (event.name !== "paywall_purchase_success" || !event.meta?.intentId || event.meta.simulated === true || event.meta.billingMode === "simulated") continue;
    const key = `${person(event)}:${event.meta.intentId}`;
    if (!receipts.has(key)) receipts.set(key, event);
  }
  let mature = 0, completed = 0, pending = 0;
  for (const receipt of receipts.values()) {
    const at = Date.parse(receipt.createdAt);
    const done = (completions.get(`${person(receipt)}:${receipt.meta?.intentId}`) || []).some((completedAt) => completedAt >= at && completedAt - at < DAY);
    if (now - at >= DAY) { mature++; if (done) completed++; } else pending++;
  }
  const unique = (name: string) => new Set(events.filter((event) => event.name === name).map(person)).size;
  return { importers, timeToFirstSaved: { sample: durations.length, medianMs }, return24to48h: { eligible: d1Eligible, returned: d1Returned }, returnDays2to7: { eligible: d7Eligible, returned: d7Returned }, upgradeCompletion24h: { linkedCheckouts: receipts.size, eligible: mature, completed, pending, rate: mature ? completed / mature : null }, corrections: { users: unique("import_corrected"), events: events.filter((event) => event.name === "import_corrected").length }, duplicateReviews: { users: unique("calendar_duplicate_reviewed"), events: events.filter((event) => event.name === "calendar_duplicate_reviewed").length }, duplicateReports: { users: unique("calendar_duplicate_reported"), events: events.filter((event) => event.name === "calendar_duplicate_reported").length } };
}
