import dayjs from "dayjs";
import type { Expense, PlannerAppChange } from "./types";

type ExpenseRecurring = NonNullable<Expense["recurring"]>;

const MONEY_ACTION_RE = /\b(add|log|record|track|remember|save|put|create|set up|expense|expenses|subscription|subscriptions|payment|payments|bill|bills)\b/i;
const MONEY_SECTION_RE = /\b(subscription|subscriptions|payment|payments|bill|bills|expense|expenses)\b/i;
const CURRENCY_RE = /(?:\b(?:ca|cad|us|usd)\s*)?\$\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)|([0-9][0-9,]*(?:\.[0-9]{1,2})?)\s*(?:cad|usd|dollars?|bucks)\b/i;

function normalizeDashes(text: string): string {
  return text.replace(/[\u2010-\u2015]/g, "-");
}

function cleanLine(line: string): string {
  return normalizeDashes(line)
    .replace(/^\s*(?:[-*]|\d+[.)])\s+/, "")
    .trim();
}

function titleKey(value: unknown): string {
  return String(value || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function moneyLineParts(line: string): { title: string; detail: string } | null {
  const colon = line.match(/^([^:]{1,120}):\s*(.+)$/);
  if (!colon) return null;
  const title = colon[1].trim().replace(/^add\s+this$/i, "");
  const detail = colon[2].trim();
  if (!title || !detail || /^subscriptions?\s*\/\s*payments?$/i.test(detail)) return null;
  return { title, detail };
}

function parseAmount(text: string): number | null {
  const match = text.match(CURRENCY_RE);
  const raw = match?.[1] || match?.[2];
  if (!raw) return null;
  const amount = Number(raw.replace(/,/g, ""));
  return Number.isFinite(amount) && amount > 0 ? Math.round(amount * 100) / 100 : null;
}

function cadenceInfo(text: string): { recurring: ExpenseRecurring; divisor: number } {
  const lower = text.toLowerCase();
  if (/\b(bi[-\s]?weekly|fortnightly|every\s+2\s+weeks?)\b/.test(lower)) return { recurring: "biweekly", divisor: 1 };
  if (/\b(daily|each day|per day|\/day)\b/.test(lower)) return { recurring: "daily", divisor: 1 };
  if (/\b(weekly|each week|per week|\/week)\b/.test(lower)) return { recurring: "weekly", divisor: 1 };
  if (/\b(annual|annually|yearly|per year|\/year|\/yr)\b/.test(lower)) return { recurring: "monthly", divisor: 12 };
  if (/\b(quarterly|per quarter)\b/.test(lower)) return { recurring: "monthly", divisor: 3 };
  if (/\b(monthly|each month|per month|\/month|\/mo)\b/.test(lower)) return { recurring: "monthly", divisor: 1 };
  return { recurring: "none", divisor: 1 };
}

const MONTH_INDEX: Record<string, number> = {
  jan: 0, january: 0,
  feb: 1, february: 1,
  mar: 2, march: 2,
  apr: 3, april: 3,
  may: 4,
  jun: 5, june: 5,
  jul: 6, july: 6,
  aug: 7, august: 7,
  sep: 8, sept: 8, september: 8,
  oct: 9, october: 9,
  nov: 10, november: 10,
  dec: 11, december: 11,
};

function nextDayOfMonth(base: dayjs.Dayjs, day: number): string {
  const clamped = Math.max(1, Math.min(31, Math.round(day)));
  let out = base.date(Math.min(clamped, base.daysInMonth()));
  if (!out.isAfter(base, "day")) {
    const next = base.add(1, "month");
    out = next.date(Math.min(clamped, next.daysInMonth()));
  }
  return out.format("YYYY-MM-DD");
}

function parseDueDate(text: string, today: string): string {
  const lower = text.toLowerCase();
  const base = dayjs(today).isValid() ? dayjs(today) : dayjs();
  const iso = lower.match(/\b(20[0-9]{2})-(0?[1-9]|1[0-2])-(0?[1-9]|[12][0-9]|3[01])\b/);
  if (iso) return dayjs(`${iso[1]}-${iso[2].padStart(2, "0")}-${iso[3].padStart(2, "0")}`).format("YYYY-MM-DD");
  if (/\btomorrow\b/.test(lower)) return base.add(1, "day").format("YYYY-MM-DD");
  if (/\btoday\b/.test(lower)) return base.format("YYYY-MM-DD");
  if (/\byesterday\b|\balready paid\b|\bpaid yesterday\b|\bspent yesterday\b/.test(lower)) return base.subtract(1, "day").format("YYYY-MM-DD");

  const relative = lower.match(/\bin\s+([0-9]{1,3})\s*(day|days|week|weeks|month|months)\b/);
  if (relative) {
    const n = Math.max(0, Number(relative[1]));
    const unit = relative[2].startsWith("day") ? "day" : relative[2].startsWith("week") ? "week" : "month";
    return base.add(n, unit).format("YYYY-MM-DD");
  }

  if (/\bnext week\b/.test(lower)) return base.add(1, "week").format("YYYY-MM-DD");
  if (/\bnext month\b/.test(lower)) return base.add(1, "month").format("YYYY-MM-DD");

  const month = lower.match(/\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+([0-9]{1,2})(?:,\s*(20[0-9]{2}))?\b/);
  if (month) {
    const monthIdx = MONTH_INDEX[month[1].replace(".", "")];
    const day = Math.max(1, Math.min(31, Number(month[2])));
    let out = dayjs().year(month[3] ? Number(month[3]) : base.year()).month(monthIdx).date(day);
    if (!month[3] && !out.isAfter(base, "day")) out = out.add(1, "year");
    return out.format("YYYY-MM-DD");
  }

  const dayOfMonth = lower.match(/\b(?:due|renews?|on)\s+(?:on\s+)?(?:the\s+)?([0-9]{1,2})(?:st|nd|rd|th)?\b/);
  if (dayOfMonth) return nextDayOfMonth(base, Number(dayOfMonth[1]));

  return base.format("YYYY-MM-DD");
}

function inferCategory(title: string, detail: string, section: string): Expense["category"] {
  const text = `${title} ${detail} ${section}`.toLowerCase();
  if (/\b(refund|bonus|tips?|commission|gift|sold|sale)\b/.test(text)) return "other";
  if (/\b(bus|metro|train|transit|transport|uber|lyft|gas|parking)\b/.test(text)) return "transport";
  if (/\b(gym|fitness|pharmacy|doctor|dentist|therapy|health)\b/.test(text)) return "health";
  if (/\b(rent|mortgage|lease)\b/.test(text)) return "housing";
  if (/\b(phone|internet|hydro|utility|utilities|insurance|bell|loan|credit|fairstone[0-9]*)\b/.test(text)) return "bills";
  if (/\b(grocery|groceries|supermarket)\b/.test(text)) return "groceries";
  if (/\b(coffee|starbucks|tim hortons?)\b/.test(text)) return "coffee";
  if (/\b(restaurant|lunch|dinner|breakfast|food)\b/.test(text)) return "food";
  if (/\b(tuition|school|course|bookstore|textbook)\b/.test(text)) return "school";
  if (/\b(netflix|spotify|disney|apple|google play|prime|amazon|subscription|membership|payments?)\b/.test(text)) return "subscription";
  return "other";
}

function isIncomeLine(text: string): boolean {
  return /\b(income|paycheck|paid me|got paid|refund|bonus|tips?|commission|gift|sold|sale|earned)\b/i.test(text) &&
    !/\b(subscription|bill|expense|rent|due|payment)\b/i.test(text);
}

function parseMoneyLine(line: string, section: string, today: string): PlannerAppChange | null {
  const parts = moneyLineParts(line);
  if (!parts) return null;
  const amount = parseAmount(parts.detail);
  if (amount == null) return null;
  const cadence = cadenceInfo(parts.detail);
  const adjustedAmount = Math.round((amount / cadence.divisor) * 100) / 100;
  const full = `${parts.title} ${parts.detail} ${section}`;
  const flow = isIncomeLine(full) ? "income" : "expense";
  const category = flow === "income" ? "other" : inferCategory(parts.title, parts.detail, section);
  return {
    domain: "expense",
    op: "add",
    data: {
      title: parts.title,
      amount: adjustedAmount,
      category,
      date: parseDueDate(parts.detail, today),
      recurring: cadence.recurring,
      flow,
      essential: ["housing", "bills", "transport", "health", "school"].includes(String(category)),
    },
  };
}

function shouldParseMoneyList(message: string, lines: string[]): boolean {
  const candidateCount = lines.filter((line) => {
    const parts = moneyLineParts(line);
    return !!parts && CURRENCY_RE.test(parts.detail);
  }).length;
  if (candidateCount <= 0) return false;
  if (candidateCount >= 2) return MONEY_ACTION_RE.test(message) || MONEY_SECTION_RE.test(message);
  return /\b(add|log|record|track|remember|save|put|create|set up)\b/i.test(message);
}

export function extractMoneyAppChangesFromText(message: string, today = dayjs().format("YYYY-MM-DD")): PlannerAppChange[] {
  const rawLines = normalizeDashes(message).split(/\r?\n/).map(cleanLine).filter(Boolean);
  if (!shouldParseMoneyList(message, rawLines)) return [];
  let section = "";
  const out: PlannerAppChange[] = [];
  for (const line of rawLines) {
    const header = line.match(/^(?:add\s+this:\s*)?(.{1,80})$/i);
    if (header && MONEY_SECTION_RE.test(header[1]) && !CURRENCY_RE.test(line)) {
      section = header[1];
      continue;
    }
    const parsed = parseMoneyLine(line, section, today);
    if (parsed) out.push(parsed);
  }
  return out;
}

export function wantsPlannerAppMutation(message: string): boolean {
  const rawLines = normalizeDashes(String(message || "")).split(/\r?\n/).map(cleanLine).filter(Boolean);
  if (shouldParseMoneyList(message, rawLines)) return true;

  const readOnlyAdvice = /\b(can i|can we|could i|could we|should i|should we|do i|do we|will i|will we|am i able|are we able|afford|recommend|suggest|advice|strategy|strategies|analy[sz]e|forecast|how much|what should|is it safe|do you think|tell me)\b/i;
  const explicitMutation = /\b(add|create|set up|log|record|track|remember|save|delete|remove|mark|switch|turn on|turn off|rename|cancel|bump|raise|lower|drop|dropped|spent|paid|owe|put)\b|\b(change|update|edit|set)\b.{0,80}\b(to|as|from)\b/i;
  if (readOnlyAdvice.test(message) && !explicitMutation.test(message)) return false;

  const action = /\b(add|create|make|set|change|update|edit|delete|remove|track|log|record|mark|switch|turn on|turn off|drop|dropped|spent|put|bump|raise|lower|paid|owe|save|saved|budget|rename|cancel)\b/i;
  const domain = /\b(expense|expenses|income|spend|spent|cost|rent|bill|bills|debt|loan|credit card|money goal|saving|savings|paycheck|pay ?day|pay schedule|pay profile|payment|payments|recurring|due|job|job profile|salary|wage|course|class|workspace|syllabus|deadline|assignment|homework|exam|midterm|final|quiz|lecture|lab|reading|grade|theme|accent|dark mode|light mode|color mode|settings|widget|today card|dock|tab|language|maps|notifications?|sound effects?|subscription|subscriptions|membership|netflix|spotify|disney|amazon|gym|coffee|groceries)\b/i;
  return action.test(message) && domain.test(message);
}

export function mergePlannerAppChangesFromText(message: string, appChanges: PlannerAppChange[], today = dayjs().format("YYYY-MM-DD")): PlannerAppChange[] {
  const parsed = extractMoneyAppChangesFromText(message, today);
  if (!parsed.length) return appChanges;
  const parsedTitles = new Set(parsed.map((change) => titleKey(change.data?.title ?? change.data?.name)));
  const kept = appChanges.filter((change) => {
    if (change.domain !== "expense" || change.op !== "add") return true;
    const payload = change.data || change.patch || {};
    const key = titleKey(payload.title ?? payload.name);
    return !key || !parsedTitles.has(key);
  });
  return [...kept, ...parsed];
}
