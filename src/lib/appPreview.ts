import type { AppChangeSet, AppChangeSnapshot, PlannerAppDomain } from "./types";

export type AppPreviewField = {
  path: string;
  label: string;
  before: unknown;
  after: unknown;
};

export type AppPreviewPair = {
  key: string;
  domain: PlannerAppDomain;
  id?: string;
  title: string;
  before: unknown;
  after: unknown;
  fields: AppPreviewField[];
};

const INTERNAL_FIELDS = new Set(["id", "createdAt", "updatedAt"]);
const FIELD_LABELS: Record<string, string> = {
  title: "Name", name: "Name", amount: "Amount", category: "Category", date: "Date",
  notes: "Notes", recurring: "Repeats", flow: "Money type", essential: "Essential",
  kind: "Type", balance: "Balance", apr: "APR", minPayment: "Minimum payment",
  monthlyBudget: "Monthly budget", dueDay: "Due day", targetAmount: "Target",
  savedAmount: "Saved", deadline: "Deadline", destination: "Destination", startDate: "Start date",
  cadence: "Cadence", code: "Course code", term: "Term", color: "Color", priority: "Priority",
  weeklyStudyHours: "Weekly study hours", instructor: "Instructor", location: "Location",
  type: "Type", fileName: "File", rawText: "Content", weight: "Weight", confidence: "Confidence",
  status: "Status", investPayPct: "Pay invested", investCommissionPct: "Commission invested",
  annualReturnPct: "Annual return", years: "Projection years", currentWealth: "Current wealth",
  customPayCutPct: "Pay deduction", payRegion: "Pay region", wage: "Hourly wage",
  active: "Active", sourceLabels: "Imported schedules", frequency: "Pay frequency",
  anchorDate: "Pay anchor date", semiDays: "Pay days", monthlyDay: "Monthly pay day", lagDays: "Pay lag",
  workMinutes: "Focus minutes", shortBreakMinutes: "Short break minutes", longBreakMinutes: "Long break minutes",
  cyclesBeforeLongBreak: "Cycles before long break", phase: "Timer phase", completedWorkCycles: "Completed work cycles",
};

function stable(value: unknown): string {
  if (value === undefined) return "__undefined__";
  if (value === null) return "__null__";
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map((key) => `${key}:${stable(record[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

function humanize(value: string): string {
  return value.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").replace(/^./, (char) => char.toUpperCase());
}

function itemName(value: Record<string, unknown>, index: number): string {
  return String(value.title || value.name || value.code || value.fileName || `Item ${index + 1}`);
}

function flatten(value: unknown, path: string, label: string, out: Map<string, { label: string; value: unknown }>, depth = 0) {
  if (out.size >= 1000 || depth > 12) return;
  if (Array.isArray(value)) {
    if (!value.length) { out.set(path || "value", { label, value: [] }); return; }
    if (value.every((item) => item == null || typeof item !== "object")) {
      out.set(path || "value", { label, value });
      return;
    }
    value.forEach((item, index) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        out.set(`${path}.${index}`, { label: `${label} ${index + 1}`, value: item });
        return;
      }
      const record = item as Record<string, unknown>;
      const identity = String(record.id || record.title || record.name || index).replace(/[^a-z0-9_-]+/gi, "_");
      const childLabel = `${label} · ${itemName(record, index)}`;
      flatten(record, `${path}.${identity}`, childLabel, out, depth + 1);
    });
    return;
  }
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>).filter(([key]) => !INTERNAL_FIELDS.has(key));
    if (!entries.length) { out.set(path || "value", { label, value: {} }); return; }
    for (const [key, child] of entries) {
      const childPath = path ? `${path}.${key}` : key;
      const fieldLabel = FIELD_LABELS[key] || humanize(key);
      flatten(child, childPath, label ? `${label} · ${fieldLabel}` : fieldLabel, out, depth + 1);
    }
    return;
  }
  out.set(path || "value", { label, value });
}

function snapshotKey(snapshot: Pick<AppChangeSnapshot, "domain" | "id">): string {
  return `${snapshot.domain}:${snapshot.id || "singleton"}`;
}

function recordTitle(value: unknown): string {
  if (!value || typeof value !== "object" || Array.isArray(value)) return "";
  const record = value as Record<string, unknown>;
  const nested = (record.course || record.source) as Record<string, unknown> | undefined;
  const target = nested && typeof nested === "object" ? nested : record;
  return String(target.title || target.name || target.code || "").trim();
}

export function appDomainLabel(domain: PlannerAppDomain): string {
  return ({
    expense: "Money entry", debt: "Debt", goal: "Goal", course: "Course",
    courseItem: "Workspace item", courseSource: "Workspace source", workProfile: "Job profile",
    investmentProfile: "Money profile", pomodoro: "Pomodoro timer", settings: "App settings",
  } as Record<PlannerAppDomain, string>)[domain];
}

export function appPreviewPairs(changeSet: AppChangeSet): AppPreviewPair[] {
  const before = new Map<string, AppChangeSnapshot>();
  const after = new Map<string, AppChangeSnapshot>();
  for (const snapshot of changeSet.before || []) if (!before.has(snapshotKey(snapshot))) before.set(snapshotKey(snapshot), snapshot);
  for (const snapshot of changeSet.added || []) {
    const key = snapshotKey(snapshot);
    if (!before.has(key)) before.set(key, { domain: snapshot.domain, id: snapshot.id, value: undefined });
    if (!changeSet.after && !after.has(key)) after.set(key, snapshot);
  }
  for (const snapshot of changeSet.after || []) after.set(snapshotKey(snapshot), snapshot);
  // History created before after-snapshots existed cannot distinguish an edit
  // from a deletion. Never invent a false "Removed" state for those records;
  // their exact legacy summaries remain available to the renderer instead.
  const keys = changeSet.after
    ? [...new Set([...before.keys(), ...after.keys()])]
    : [...after.keys()];
  return keys.map((key) => {
    const oldSnapshot = before.get(key);
    const nextSnapshot = after.get(key);
    const oldValue = oldSnapshot?.value;
    const nextValue = nextSnapshot?.value;
    const oldFields = new Map<string, { label: string; value: unknown }>();
    const nextFields = new Map<string, { label: string; value: unknown }>();
    flatten(oldValue, "", "", oldFields);
    flatten(nextValue, "", "", nextFields);
    const fields = [...new Set([...oldFields.keys(), ...nextFields.keys()])]
      .filter((path) => stable(oldFields.get(path)?.value) !== stable(nextFields.get(path)?.value))
      .map((path) => ({
        path,
        label: nextFields.get(path)?.label || oldFields.get(path)?.label || humanize(path),
        before: oldFields.get(path)?.value,
        after: nextFields.get(path)?.value,
      }));
    const domain = (nextSnapshot?.domain || oldSnapshot?.domain)!;
    return {
      key,
      domain,
      id: nextSnapshot?.id || oldSnapshot?.id,
      title: recordTitle(nextValue) || recordTitle(oldValue) || appDomainLabel(domain),
      before: oldValue,
      after: nextValue,
      fields,
    };
  }).filter((pair) => stable(pair.before) !== stable(pair.after));
}

export function appPreviewValue(path: string, value: unknown): string {
  if (value === undefined || value === null || value === "") return "Not set";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (Array.isArray(value)) return value.length ? value.map((item) => String(item)).join(", ") : "None";
  if (typeof value === "number") {
    if (/apr|pct|percent/i.test(path)) return `${value}%`;
    if (/amount|balance|payment|budget|wealth|wage|payRate|commission|received|target|saved/i.test(path)) return `$${value.toFixed(2)}`;
    return String(value);
  }
  if (typeof value === "object") return "None";
  return String(value);
}
