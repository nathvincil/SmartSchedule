import dayjs from "dayjs";
import type { Expense, PayFrequency, PlannerAppChange } from "./types";

type ExpenseRecurring = NonNullable<Expense["recurring"]>;

const MONEY_ACTION_RE = /\b(add|log|record|track|remember|save|put|create|set up|expense|expenses|subscription|subscriptions|payment|payments|bill|bills|spent|spend|dropped|paid|bought|ordered|got|received|earned|made|sold|sale|refund|income|paycheck|payday|salary|wage)\b/i;
const MONEY_SECTION_RE = /\b(subscription|subscriptions|payment|payments|bill|bills|expense|expenses|income|incomes|money)\b/i;
const MONEY_DECLARATIVE_RE = /\b(rent|mortgage|loan|credit card|bill|bills|subscription|membership|payment|payments|due|renews?|renewal|costs?|charged|charge)\b/i;
const CURRENCY_RE = /(?:\b(?:ca|cad|us|usd)\s*)?\$\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)|([0-9][0-9,]*(?:\.[0-9]{1,2})?)\s*(?:cad|usd|dollars?|bucks)\b/i;
const CURRENCY_GLOBAL_RE = /(?:\b(?:ca|cad|us|usd)\s*)?\$\s*[0-9][0-9,]*(?:\.[0-9]{1,2})?|[0-9][0-9,]*(?:\.[0-9]{1,2})?\s*(?:cad|usd|dollars?|bucks)\b/ig;
const READ_ONLY_APP_RE = /\b(can i|can we|could i|could we|should i|should we|do i|do we|will i|will we|am i able|are we able|afford|recommend|suggest|advice|strategy|strategies|analy[sz]e|forecast|how much|what should|is it safe|do you think|tell(?: me)?|show(?: me)?|list|read|summari[sz]e|identify|explain|compare|which|what|when|where)\b/i;
const DECISION_ADVICE_RE = /\b(should i|should we|do you think i should|would it be smart to|is it worth|shouldn'?t i|shouldn'?t we)\b/i;
const EXPLICIT_APP_MUTATION_RE = /\b(add|create|set up|log|record|track|remember|save|delete|remove|mark|switch|turn on|turn off|rename|cancel|bump|raise|lower|drop|dropped|spent|paid|owe|put|bought|ordered|got|received|earned|made|sold)\b|\b(change|update|edit|set)\b.{0,80}\b(to|as|from)\b/i;

function withoutNegatedMutationVerbs(message: string): string {
  return String(message || "")
    .replace(/\b(?:do\s+not|don't|dont|never)\s+(?:add|create|set\s+up|log|record|track|remember|save|delete|remove|mark|switch|turn\s+on|turn\s+off|rename|cancel|change|update|edit|modify|put)\b/gi, "")
    .replace(/\bwithout\s+(?:adding|creating|setting\s+up|logging|recording|tracking|remembering|saving|deleting|removing|marking|switching|turning\s+on|turning\s+off|renaming|cancelling|changing|updating|editing|modifying|putting)\b/gi, "")
    .replace(/\b(?:sans)\s+(?:ajouter|créer|enregistrer|supprimer|modifier|changer)\b/gi, "");
}

function normalizeDashes(text: string): string {
  return text.replace(/[\u2010-\u2015]/g, "-");
}

function cleanLine(line: string): string {
  return normalizeDashes(line)
    .replace(/^\s*(?:[-*]|\d+[.)])\s+/, "")
    .trim();
}

function splitMoneySegments(message: string): string[] {
  return normalizeDashes(message)
    .split(/\r?\n|[;•]+/g)
    .map(cleanLine)
    .filter(Boolean);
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

  const slash = lower.match(/\b(0?[1-9]|1[0-2])\/(0?[1-9]|[12][0-9]|3[01])(?:\/(20[0-9]{2}|[0-9]{2}))?\b/);
  if (slash) {
    const month = Number(slash[1]) - 1;
    const day = Number(slash[2]);
    const yearRaw = slash[3];
    const year = yearRaw ? (yearRaw.length === 2 ? 2000 + Number(yearRaw) : Number(yearRaw)) : base.year();
    let out = dayjs().year(year).month(month).date(day);
    if (!yearRaw && !out.isAfter(base, "day") && !/\b(paid|spent|bought|ordered|yesterday|last)\b/.test(lower)) out = out.add(1, "year");
    return out.format("YYYY-MM-DD");
  }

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

function inferIncomeCategory(text: string): Expense["category"] {
  const lower = text.toLowerCase();
  if (/\b(refund|returned|cashback)\b/.test(lower)) return "refund";
  if (/\b(tips?|tipout|gratuity)\b/.test(lower)) return "tips";
  if (/\bbonus\b/.test(lower)) return "bonus";
  if (/\bcommission\b/.test(lower)) return "commission";
  if (/\b(sold|sale|sold my|marketplace|kijiji|facebook marketplace)\b/.test(lower)) return "sale";
  if (/\b(gift|gifted)\b/.test(lower)) return "gift";
  if (/\b(paycheck|salary|wage|got paid|earned)\b/.test(lower)) return "wage";
  return "other";
}

function isIncomeLine(text: string): boolean {
  return /\b(income|paycheck|paid me|got paid|refund|bonus|tips?|commission|gift|sold|sale|earned)\b/i.test(text) &&
    !/\b(subscription|bill|expense|rent|due|payment)\b/i.test(text);
}

function isRecurringPayIntent(text: string): boolean {
  return /\b(paycheck|payday|pay day|salary|wage|wages|get paid|got paid|paid every|paid biweekly|paid weekly|paid monthly)\b/i.test(text) &&
    /\b(weekly|bi[-\s]?weekly|every\s+(?:2|two)\s+weeks?|fortnightly|semi[-\s]?monthly|twice\s+a\s+month|monthly|every\s+month)\b/i.test(text);
}

function payFrequency(text: string): PayFrequency {
  const lower = text.toLowerCase();
  if (/\b(semi[-\s]?monthly|twice\s+a\s+month|15th\s+and\s+(?:last|30|31)|1st\s+and\s+15th)\b/.test(lower)) return "semimonthly";
  if (/\b(bi[-\s]?weekly|every\s+(?:2|two)\s+weeks?|fortnightly)\b/.test(lower)) return "biweekly";
  if (/\b(monthly|every\s+month)\b/.test(lower)) return "monthly";
  return "weekly";
}

function recurringPayChangeFromText(text: string, today: string): PlannerAppChange | null {
  if (!isRecurringPayIntent(text)) return null;
  const frequency = payFrequency(text);
  const anchorDate = parseDueDate(text, today);
  const data: Record<string, unknown> = {
    paySchedule: {
      enabled: true,
      frequency,
      anchorDate,
      semiDays: [15, 31],
      monthlyDay: dayjs(anchorDate).date(),
      lagDays: 0,
    },
  };
  return { domain: "investmentProfile", op: "edit", data };
}

function stripMoneyMeta(text: string): string {
  return normalizeDashes(text)
    .replace(CURRENCY_GLOBAL_RE, " ")
    .replace(/\b(?:please|can you|could you|for me|i|me|my|a|an|the)\b/gi, " ")
    .replace(/\b(?:add|log|record|track|remember|save|put|create|set up|expense|expenses|subscription|subscriptions|payment|payments|bill|bills|spent|spend|dropped|paid|bought|ordered|got|received|earned|made|costs?|is|was|were)\b/gi, " ")
    .replace(/\b(?:due|renews?|renewal|charged|charge|already paid|paid yesterday|spent yesterday|today|tomorrow|yesterday|next week|next month|last week|last month)\b/gi, " ")
    .replace(/\bin\s+[0-9]{1,3}\s*(?:day|days|week|weeks|month|months)\b/gi, " ")
    .replace(/\b(?:daily|weekly|bi[-\s]?weekly|fortnightly|monthly|quarterly|annual|annually|yearly|per\s+(?:day|week|month|quarter|year)|each\s+(?:day|week|month)|every\s+2\s+weeks?|every\s+month)\b/gi, " ")
    .replace(/\b(?:on|for|from|at|to|by|of|with)\b/gi, " ")
    .replace(/\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+[0-9]{1,2}(?:,\s*20[0-9]{2})?\b/gi, " ")
    .replace(/\b(?:20[0-9]{2}-[0-9]{1,2}-[0-9]{1,2}|[0-9]{1,2}\/[0-9]{1,2}(?:\/(?:20[0-9]{2}|[0-9]{2}))?)\b/gi, " ")
    .replace(/\b(?:the\s+)?[0-9]{1,2}(?:st|nd|rd|th)\b/gi, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(?:on|for|at|from)\s+/i, "")
    .replace(/\s+(?:on|for|at|from)$/i, "")
    .trim();
}

function explicitlyNamedMoneyTitle(line: string): string {
  const match = line.match(
    /\b(?:named|called|titled)\s+["'\u201c\u201d]?(.{1,100}?)["'\u201c\u201d]?\s+(?:for|at|costing|costs?)\s+(?=(?:(?:ca|cad|us|usd)\s*)?\$|[0-9][0-9,.]*\s*(?:cad|usd|dollars?|bucks)\b)/i,
  );
  return match?.[1]?.trim().replace(/^["'\u201c\u201d]+|["'\u201c\u201d]+$/g, "") || "";
}

function explicitMoneyNotes(line: string): string | undefined {
  const match = line.match(/\b(?:with\s+)?notes?\s*(?::|=|-|\bis\b)?\s+(.+)$/i);
  if (!match?.[1]) return undefined;
  const notes = match[1]
    .replace(/\s+(?:and\s+)?(?:do\s+not|don't|without)\s+(?:modify|change|edit|touch)\b.*$/i, "")
    .replace(/[.!?]+$/g, "")
    .trim();
  return notes ? notes.slice(0, 1000) : undefined;
}

function explicitEssentialValue(line: string): boolean | undefined {
  if (/\b(?:not\s+essential|non[-\s]?essential|discretionary)\b/i.test(line)) return false;
  if (/\b(?:mark|make|set)(?:\s+it|\s+this)?\s+(?:as\s+)?essential\b/i.test(line) || /\bessential\s+(?:expense|payment|bill|purchase)\b/i.test(line)) return true;
  return undefined;
}

function naturalTitle(line: string, section: string): string {
  const named = explicitlyNamedMoneyTitle(line);
  if (named) return named;
  const patterns = [
    /\b(?:spent|spend|dropped|paid|bought|ordered)\b.{0,30}?\b(?:on|for|at)\s+(.+?)$/i,
    /\b(?:got|received)\b.{0,30}?\b(?:from|for)\s+(.+?)$/i,
    /\b(?:refund)\b.{0,20}?\b(?:from|for)\s+(.+?)$/i,
    /\b(?:add|log|record|track|remember|save|put|create|set up)\b\s+(.+?)$/i,
  ];
  for (const pattern of patterns) {
    const m = line.match(pattern);
    if (m?.[1]) {
      const title = stripMoneyMeta(m[1]);
      if (title) return title;
    }
  }
  const fallback = stripMoneyMeta(line);
  if (fallback) return fallback;
  const sectionTitle = stripMoneyMeta(section);
  return sectionTitle || "Money";
}

function titleFromIncome(line: string): string {
  const lower = line.toLowerCase();
  if (/\brefund\b/.test(lower)) {
    const from = line.match(/\b(?:from|for)\s+(.+?)$/i)?.[1];
    const merchant = from ? stripMoneyMeta(from) : "";
    return merchant ? `${merchant} refund` : "Refund";
  }
  if (/\btips?\b/.test(lower)) return "Tips";
  if (/\bbonus\b/.test(lower)) return "Bonus";
  if (/\bcommission\b/.test(lower)) return "Commission";
  if (/\b(gift|gifted)\b/.test(lower)) return "Gift";
  if (/\b(sold|sale)\b/.test(lower)) {
    const item = stripMoneyMeta(line.replace(/\b(?:sold|sale|from)\b/gi, " "));
    return item ? `Sold ${item}` : "Sale";
  }
  return naturalTitle(line, "") || "Income";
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
  const category = flow === "income" ? inferIncomeCategory(full) : inferCategory(parts.title, parts.detail, section);
  const explicitEssential = explicitEssentialValue(full);
  const notes = explicitMoneyNotes(parts.detail);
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
      essential: explicitEssential ?? ["housing", "bills", "transport", "health", "school"].includes(String(category)),
      ...(notes ? { notes } : {}),
    },
  };
}

function parseNaturalMoneySegment(line: string, section: string, today: string): PlannerAppChange | null {
  if (!CURRENCY_RE.test(line)) return null;
  const amount = parseAmount(line);
  if (amount == null) return null;
  const cadence = cadenceInfo(line);
  const adjustedAmount = Math.round((amount / cadence.divisor) * 100) / 100;
  const flow = isIncomeLine(line) ? "income" : "expense";
  const title = flow === "income" ? titleFromIncome(line) : naturalTitle(line, section);
  if (!title || /^\d+$/.test(title)) return null;
  const category = flow === "income" ? inferIncomeCategory(line) : inferCategory(title, line, section);
  const explicitEssential = explicitEssentialValue(line);
  const notes = explicitMoneyNotes(line);
  return {
    domain: "expense",
    op: "add",
    data: {
      title: title.replace(/\bsubscription$/i, "").trim() || title,
      amount: adjustedAmount,
      category,
      date: parseDueDate(line, today),
      recurring: cadence.recurring,
      flow,
      essential: explicitEssential ?? ["housing", "bills", "transport", "health", "school"].includes(String(category)),
      ...(notes ? { notes } : {}),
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
  const rawLines = splitMoneySegments(message);
  if (DECISION_ADVICE_RE.test(message)) return [];
  if (READ_ONLY_APP_RE.test(message) && !EXPLICIT_APP_MUTATION_RE.test(message)) return [];
  const payChange = recurringPayChangeFromText(message, today);
  if (payChange) return [payChange];
  const shouldParseList = shouldParseMoneyList(message, rawLines);
  if (!shouldParseList && !((MONEY_ACTION_RE.test(message) || MONEY_DECLARATIVE_RE.test(message)) && CURRENCY_RE.test(message))) return [];
  let section = "";
  const out: PlannerAppChange[] = [];
  for (const line of rawLines) {
    const header = line.match(/^(?:add\s+this:\s*)?(.{1,80})$/i);
    if (header && MONEY_SECTION_RE.test(header[1]) && !CURRENCY_RE.test(line)) {
      section = header[1];
      continue;
    }
    const parsed = parseMoneyLine(line, section, today) || parseNaturalMoneySegment(line, section, today);
    if (parsed) out.push(parsed);
  }
  return out;
}

export function wantsPlannerAppMutation(message: string): boolean {
  const rawLines = splitMoneySegments(String(message || ""));
  if (shouldParseMoneyList(message, rawLines)) return true;

  if (DECISION_ADVICE_RE.test(message)) return false;
  const positiveIntent = withoutNegatedMutationVerbs(message);
  if (READ_ONLY_APP_RE.test(message) && !EXPLICIT_APP_MUTATION_RE.test(positiveIntent)) return false;

  const action = /\b(add|create|make|set|change|update|edit|delete|remove|track|log|record|remember|mark|switch|turn on|turn off|drop|dropped|spent|put|bump|raise|lower|paid|owe|save|saved|budget|rename|cancel|start|begin|run|pause|resume|skip|reset)\b/i;
  const domain = /\b(expense|expenses|income|spend|spent|cost|rent|bill|bills|debt|loan|credit card|money goal|saving|savings|paycheck|pay ?day|pay schedule|pay profile|payment|payments|recurring|due|job|job profile|salary|wage|course|class|workspace|syllabus|deadline|assignment|homework|exam|midterm|final|quiz|lecture|lab|reading|grade|theme|accent|dark mode|light mode|color mode|settings|widget|today card|dock|tab|language|maps|notifications?|sound effects?|subscription|subscriptions|membership|netflix|spotify|disney|amazon|gym|coffee|groceries|pomodoro|focus timer|focus session|break timer)\b/i;
  return (action.test(positiveIntent) && domain.test(positiveIntent)) || (MONEY_DECLARATIVE_RE.test(positiveIntent) && CURRENCY_RE.test(positiveIntent));
}

function extractPomodoroAppChange(message: string): PlannerAppChange | null {
  const text = String(message || "");
  if (!/\b(pomodoro|focus timer|focus session|focus block|break timer)\b/i.test(text)) return null;
  const lower = text.toLowerCase();
  const settings: Record<string, unknown> = {};
  const duration = (pattern: RegExp) => {
    const match = lower.match(pattern);
    return match ? Math.max(0, Math.min(180, Math.round(Number(match[1])))) : undefined;
  };
  const compoundDuration = (pattern: RegExp, maxMinutes: number) => {
    const match = lower.match(pattern);
    if (!match) return undefined;
    return Math.max(0, Math.min(maxMinutes * 60, Math.round(Number(match[1]) * 60 + Number(match[2]))));
  };
  const work = duration(/(?:focus|work|pomodoro)\s*(?:for|of|=|:|to)?\s*(\d{1,3})\s*(?:m|min|mins|minute|minutes)\b/)
    ?? duration(/(\d{1,3})\s*(?:m|min|mins|minute|minutes)\s*(?:pomodoro|focus)/);
  const short = duration(/(?:short\s*break|small\s*break)\s*(?:for|of|=|:|to)?\s*(\d{1,3})\s*(?:m|min|mins|minute|minutes)\b/)
    ?? duration(/(\d{1,3})\s*(?:m|min|mins|minute|minutes)\s*(?:short|small)\s*break/);
  const long = duration(/(?:long\s*break)\s*(?:for|of|=|:|to)?\s*(\d{1,3})\s*(?:m|min|mins|minute|minutes)\b/)
    ?? duration(/(\d{1,3})\s*(?:m|min|mins|minute|minutes)\s*long\s*break/);
  const workSeconds = compoundDuration(/(?:focus|work|pomodoro)\s*(?:for|of|=|:|to)?\s*(\d{1,3})\s*(?:m|min|mins|minute|minutes)\s*(\d{1,2})\s*(?:s|sec|secs|second|seconds)\b/, 180)
    ?? compoundDuration(/(\d{1,3})\s*(?:m|min|mins|minute|minutes)\s*(\d{1,2})\s*(?:s|sec|secs|second|seconds)\s*(?:focus|work|pomodoro)\b/, 180);
  const shortSeconds = compoundDuration(/(?:short\s*break|small\s*break)\s*(?:for|of|=|:|to)?\s*(\d{1,3})\s*(?:m|min|mins|minute|minutes)\s*(\d{1,2})\s*(?:s|sec|secs|second|seconds)\b/, 60)
    ?? compoundDuration(/(\d{1,3})\s*(?:m|min|mins|minute|minutes)\s*(\d{1,2})\s*(?:s|sec|secs|second|seconds)\s*(?:short|small)\s*break\b/, 60);
  const longSeconds = compoundDuration(/(?:long\s*break)\s*(?:for|of|=|:|to)?\s*(\d{1,3})\s*(?:m|min|mins|minute|minutes)\s*(\d{1,2})\s*(?:s|sec|secs|second|seconds)\b/, 120)
    ?? compoundDuration(/(\d{1,3})\s*(?:m|min|mins|minute|minutes)\s*(\d{1,2})\s*(?:s|sec|secs|second|seconds)\s*long\s*break\b/, 120);
  const cyclesMatch = lower.match(/(\d{1,2})\s*(?:cycles?|rounds?)\b/);
  if (workSeconds != null) settings.workSeconds = workSeconds;
  else if (work != null) settings.workMinutes = work;
  if (shortSeconds != null) settings.shortBreakSeconds = shortSeconds;
  else if (short != null) settings.shortBreakMinutes = Math.min(60, short);
  if (longSeconds != null) settings.longBreakSeconds = longSeconds;
  else if (long != null) settings.longBreakMinutes = Math.min(120, long);
  if (cyclesMatch) settings.cyclesBeforeLongBreak = Math.max(0, Math.min(12, Math.round(Number(cyclesMatch[1]))));
  if (/\b(no|without|skip|zero)\s+(?:a\s+)?(?:short\s+|small\s+)break/.test(lower)) settings.shortBreakMinutes = 0;
  if (/\b(no|without|skip|zero)\s+(?:a\s+)?long\s+break/.test(lower)) settings.longBreakMinutes = 0;
  const action = /\b(start|begin|run|launch)\b/.test(lower) ? "start"
    : /\bresume\b/.test(lower) ? "resume"
      : /\bpause\b/.test(lower) ? "pause"
        : /\bskip\b/.test(lower) ? "skip"
          : /\breset\b/.test(lower) ? "reset" : "";
  if (!Object.keys(settings).length && !action) return null;
  return { domain: "pomodoro", op: "edit", data: { ...(Object.keys(settings).length ? { settings } : {}), ...(action ? { action } : {}) } };
}

export function mergePlannerAppChangesFromText(message: string, appChanges: PlannerAppChange[], today = dayjs().format("YYYY-MM-DD")): PlannerAppChange[] {
  const pomodoro = extractPomodoroAppChange(message);
  const parsed = extractMoneyAppChangesFromText(message, today);
  if (!parsed.length && !pomodoro) return appChanges;
  const parsedTitles = new Set(parsed.map((change) => titleKey(change.data?.title ?? change.data?.name)));
  const kept = appChanges.filter((change) => {
    if (change.domain !== "expense" || change.op !== "add") return true;
    const payload = change.data || change.patch || {};
    const key = titleKey(payload.title ?? payload.name);
    return !key || !parsedTitles.has(key);
  });
  const withoutPomodoro = pomodoro ? kept.filter((change) => change.domain !== "pomodoro") : kept;
  return [...withoutPomodoro, ...parsed, ...(pomodoro ? [pomodoro] : [])];
}
