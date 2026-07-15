import assert from "node:assert/strict";
import dayjs from "dayjs";
import type { MoneySummary } from "../src/lib/finance";
import type { Affordability, DebtSummary } from "../src/lib/pay";
import type {
  Course,
  CourseItem,
  CourseItemStatus,
  CourseItemType,
  EventLink,
  Expense,
  Goal,
  InvestmentProfile,
  MoneyPeriod,
  SchedEvent,
} from "../src/lib/types";

const storage = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => { storage.set(key, String(value)); },
  removeItem: (key: string) => { storage.delete(key); },
  clear: () => { storage.clear(); },
};
(globalThis as any).window = globalThis;

const originalWarn = console.warn.bind(console);
const originalError = console.error.bind(console);
const isFirebaseNodeHarnessWarning = (args: unknown[]) =>
  args.join(" ").includes("@firebase/auth") && args.join(" ").includes("Expected a class definition");
console.warn = (...args: unknown[]) => { if (!isFirebaseNodeHarnessWarning(args)) originalWarn(...args); };
console.error = (...args: unknown[]) => { if (!isFirebaseNodeHarnessWarning(args)) originalError(...args); };

const { useStore } = await import("../src/lib/store");
const { goalProgress } = await import("../src/lib/goals");
const { periodMoney, periodRange, periodSeries, projectMoney } = await import("../src/lib/money");
const { moneyHealth } = await import("../src/lib/pay");
const { key: linkKey, linksFor, localSuggestLinks, otherId } = await import("../src/lib/links");
const { buildStudyPlanForDate, courseItemToEvent } = await import("../src/lib/course");
console.warn = originalWarn;
console.error = originalError;

type Bucket = "money" | "goals" | "links" | "course";
const assertions: Record<Bucket, number> = { money: 0, goals: 0, links: 0, course: 0 };
const scenarios: Record<Bucket, number> = { money: 0, goals: 0, links: 0, course: 0 };

function equal<T>(bucket: Bucket, actual: T, expected: T, message: string) {
  assertions[bucket]++;
  assert.equal(actual, expected, message);
}

function deepEqual(bucket: Bucket, actual: unknown, expected: unknown, message: string) {
  assertions[bucket]++;
  assert.deepEqual(actual, expected, message);
}

function ok(bucket: Bucket, value: unknown, message: string) {
  assertions[bucket]++;
  assert.ok(value, message);
}

function round(n: number) {
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

function event(id: string, patch: Partial<SchedEvent> = {}): SchedEvent {
  return {
    id,
    title: "Shift",
    category: "work",
    date: "2026-07-13",
    start: "09:00",
    end: "10:00",
    ...patch,
  };
}

function expense(id: string, patch: Partial<Expense> = {}): Expense {
  return {
    id,
    title: "Expense",
    amount: 1,
    category: "other",
    date: "2026-07-13",
    recurring: "none",
    flow: "expense",
    ...patch,
  };
}

function course(id: string, patch: Partial<Course> = {}): Course {
  return {
    id,
    code: "COMP 248",
    name: "Object-Oriented Programming",
    term: "Fall 2028",
    color: "#0ea5e9",
    priority: "normal",
    weeklyStudyHours: 4,
    createdAt: 1,
    updatedAt: 1,
    ...patch,
  };
}

function courseItem(id: string, courseId: string, patch: Partial<CourseItem> = {}): CourseItem {
  return {
    id,
    courseId,
    sourceId: "source-1",
    type: "deadline",
    title: "Project",
    date: "2028-03-20",
    confidence: 0.95,
    status: "approved",
    createdAt: 1,
    updatedAt: 1,
    ...patch,
  };
}

const profile: InvestmentProfile = {
  currentWealth: 0,
  payRegion: "other",
  customPayCutPct: 0,
  workProfiles: [],
  investPayPct: 0,
  investCommissionPct: 0,
  annualReturnPct: 0,
  years: 0,
};

function expectedRange(period: MoneyPeriod, anchor: dayjs.Dayjs) {
  if (period === "monthly") return { start: anchor.startOf("month"), end: anchor.endOf("month") };
  if (period === "semimonthly") {
    return anchor.date() > 15
      ? { start: anchor.date(16).startOf("day"), end: anchor.endOf("month") }
      : { start: anchor.startOf("month"), end: anchor.date(15).endOf("day") };
  }
  const start = anchor.startOf("week");
  return { start, end: period === "biweekly" ? start.add(13, "day").endOf("day") : anchor.endOf("week") };
}

function testPeriodBoundariesAndSeries() {
  const periods: MoneyPeriod[] = ["weekly", "biweekly", "semimonthly", "monthly"];
  const anchors = [
    "2024-02-01", "2024-02-15", "2024-02-16", "2024-02-29",
    "2025-02-28", "2026-01-01", "2026-06-14", "2026-06-15",
    "2026-06-16", "2026-06-30", "2026-12-31", "2028-02-29",
  ];

  for (const period of periods) {
    for (const anchorISO of anchors) {
      scenarios.money++;
      const anchor = dayjs(anchorISO);
      const expected = expectedRange(period, anchor);
      const actualRange = periodRange(period, anchor);
      const start = expected.start.format("YYYY-MM-DD");
      const end = expected.end.format("YYYY-MM-DD");
      equal("money", actualRange.start.format("YYYY-MM-DD"), start, `${period}/${anchorISO}: start boundary`);
      equal("money", actualRange.end.format("YYYY-MM-DD"), end, `${period}/${anchorISO}: end boundary`);

      const events = [
        event(`${period}-${anchorISO}-before`, { date: expected.start.subtract(1, "day").format("YYYY-MM-DD") }),
        event(`${period}-${anchorISO}-start`, { date: start }),
        event(`${period}-${anchorISO}-end`, { date: end }),
        event(`${period}-${anchorISO}-after`, { date: expected.end.add(1, "day").format("YYYY-MM-DD") }),
      ];
      const expenses = [
        expense(`${period}-${anchorISO}-before`, { date: expected.start.subtract(1, "day").format("YYYY-MM-DD"), amount: 100 }),
        expense(`${period}-${anchorISO}-start`, { date: start, amount: 3.25 }),
        expense(`${period}-${anchorISO}-end`, { date: end, amount: 4.75 }),
        expense(`${period}-${anchorISO}-income`, { date: start, amount: 2, flow: "income", category: "gift" }),
        expense(`${period}-${anchorISO}-after`, { date: expected.end.add(1, "day").format("YYYY-MM-DD"), amount: 100 }),
      ];
      const money = periodMoney(events, expenses, 10, profile, period, anchor);
      equal("money", money.gross, 20, `${period}/${anchorISO}: includes both pay boundaries only`);
      equal("money", money.takeHome, 22, `${period}/${anchorISO}: includes boundary income`);
      equal("money", money.expenses, 8, `${period}/${anchorISO}: excludes adjacent expenses`);
      equal("money", money.net, 14, `${period}/${anchorISO}: boundary net identity`);
      equal("money", money.items.length, 5, `${period}/${anchorISO}: exact boundary item count`);
      for (const item of money.items) {
        ok("money", item.date >= start, `${period}/${anchorISO}: item is not before start`);
        ok("money", item.date <= end, `${period}/${anchorISO}: item is not after end`);
      }

      const point = periodSeries(events, expenses, 10, profile, period, 1, anchor)[0];
      equal("money", point.key, anchorISO, `${period}/${anchorISO}: series key preserves anchor`);
      equal("money", point.revenue, 22, `${period}/${anchorISO}: series boundary revenue`);
      equal("money", point.expenses, 8, `${period}/${anchorISO}: series boundary expenses`);
      equal("money", point.net, 14, `${period}/${anchorISO}: series boundary net`);
      equal(
        "money",
        point.label,
        period === "monthly" ? anchor.format("MMM") : expected.start.format("M/D"),
        `${period}/${anchorISO}: series label`,
      );
    }
  }

  const dailyEvents = [event("daily-shift", { date: "2024-01-01", recurrence: "daily" })];
  const dailyExpenses = [
    expense("daily-expense", { date: "2024-01-01", recurring: "daily", amount: 2 }),
    expense("daily-income", { date: "2024-01-01", recurring: "daily", amount: 1, flow: "income", category: "gift" }),
  ];
  const seriesAnchors = ["2026-03-01", "2026-03-15", "2026-03-16", "2026-06-30", "2026-12-31", "2028-02-29"];
  const counts = [0, 1, 2, 4, 8];
  for (const period of periods) {
    for (const anchorISO of seriesAnchors) {
      for (const count of counts) {
        scenarios.money++;
        const series = periodSeries(dailyEvents, dailyExpenses, 10, profile, period, count, dayjs(anchorISO));
        equal("money", series.length, count, `${period}/${anchorISO}/${count}: requested point count`);
        equal("money", new Set(series.map((point) => point.key)).size, count, `${period}/${anchorISO}/${count}: unique anchors`);
        for (let index = 0; index < series.length; index++) {
          const point = series[index];
          const pointAnchor = dayjs(point.key);
          const range = expectedRange(period, pointAnchor);
          const days = range.end.startOf("day").diff(range.start.startOf("day"), "day") + 1;
          equal("money", point.revenue, days * 11, `${period}/${anchorISO}/${count}/${index}: daily revenue coverage`);
          equal("money", point.expenses, days * 2, `${period}/${anchorISO}/${count}/${index}: daily expense coverage`);
          equal("money", point.net, days * 9, `${period}/${anchorISO}/${count}/${index}: daily net coverage`);
          equal("money", point.net, point.revenue - point.expenses, `${period}/${anchorISO}/${count}/${index}: point accounting identity`);
          equal(
            "money",
            point.label,
            period === "monthly" ? pointAnchor.format("MMM") : range.start.format("M/D"),
            `${period}/${anchorISO}/${count}/${index}: label follows represented period`,
          );
          ok("money", Number.isFinite(point.revenue), `${period}/${anchorISO}/${count}/${index}: finite revenue`);
          if (index > 0) ok("money", series[index - 1].key < point.key, `${period}/${anchorISO}/${count}/${index}: chronological anchors`);
        }
      }
    }
  }
}

function projectionFixtures(pastRevenue: number[], futureRevenue: number[], pastExpenses: number[], futureExpenses: number[]) {
  const anchor = dayjs("2026-07-15");
  const events: SchedEvent[] = [];
  const expenses: Expense[] = [];
  for (let index = 0; index < 4; index++) {
    const pastAnchor = anchor.subtract(index, "week");
    const futureAnchor = anchor.add(index + 1, "week");
    const pastDate = (index % 2 ? pastAnchor.endOf("week") : pastAnchor.startOf("week")).format("YYYY-MM-DD");
    const futureDate = (index % 2 ? futureAnchor.startOf("week") : futureAnchor.endOf("week")).format("YYYY-MM-DD");
    if (pastRevenue[index] > 0) events.push(event(`past-revenue-${index}`, { date: pastDate, payRate: pastRevenue[index] }));
    if (futureRevenue[index] > 0) events.push(event(`future-revenue-${index}`, { date: futureDate, payRate: futureRevenue[index] }));
    if (pastExpenses[index] > 0) expenses.push(expense(`past-expense-${index}`, { date: pastDate, amount: pastExpenses[index] }));
    if (futureExpenses[index] > 0) expenses.push(expense(`future-expense-${index}`, { date: futureDate, amount: futureExpenses[index] }));
  }
  const oldestStart = anchor.subtract(3, "week").startOf("week");
  const latestEnd = anchor.add(4, "week").endOf("week");
  events.push(
    event("outside-past", { date: oldestStart.subtract(1, "day").format("YYYY-MM-DD"), payRate: 999_999 }),
    event("outside-future", { date: latestEnd.add(1, "day").format("YYYY-MM-DD"), payRate: 999_999 }),
  );
  expenses.push(
    expense("outside-past", { date: oldestStart.subtract(1, "day").format("YYYY-MM-DD"), amount: 999_999 }),
    expense("outside-future", { date: latestEnd.add(1, "day").format("YYYY-MM-DD"), amount: 999_999 }),
  );
  return { anchor, events, expenses };
}

function testMoneyProjectionAndHealth() {
  const revenuePatterns = [
    [0, 0, 0, 0],
    [40, 40, 40, 40],
    [10, 20, 30, 40],
    [160, 0, 0, 0],
  ];
  const expensePatterns = [
    [0, 0, 0, 0],
    [8, 8, 8, 8],
    [2, 4, 6, 8],
    [48, 0, 0, 0],
  ];
  const horizons = [
    ["weekly", 1],
    ["biweekly", 2],
    ["semimonthly", 52 / 24],
    ["monthly", 4.33],
    ["yearly", 52],
  ] as const;

  for (const pastRevenue of revenuePatterns) {
    for (const futureRevenue of revenuePatterns) {
      for (const pastExpenses of expensePatterns) {
        for (const futureExpenses of expensePatterns) {
          scenarios.money++;
          const fixture = projectionFixtures(pastRevenue, futureRevenue, pastExpenses, futureExpenses);
          const projection = projectMoney(fixture.events, fixture.expenses, 0, profile, fixture.anchor);
          const weeklyRevenue = Math.max(
            pastRevenue.reduce((sum, value) => sum + value, 0) / 4,
            futureRevenue.reduce((sum, value) => sum + value, 0) / 4,
          );
          const weeklyExpenses = Math.max(
            pastExpenses.reduce((sum, value) => sum + value, 0) / 4,
            futureExpenses.reduce((sum, value) => sum + value, 0) / 4,
          );
          for (const [horizon, weeks] of horizons) {
            equal("money", projection[horizon].revenue, round(weeklyRevenue * weeks), `${horizon}: stronger revenue signal wins`);
            equal("money", projection[horizon].expenses, round(weeklyExpenses * weeks), `${horizon}: stronger expense signal wins`);
            equal("money", projection[horizon].net, round((weeklyRevenue - weeklyExpenses) * weeks), `${horizon}: projected net`);
            ok("money", Number.isFinite(projection[horizon].net), `${horizon}: finite projection`);
          }
        }
      }
    }
  }

  const takeHomes = [0, 25, 100, 250, 1_000];
  const weeklyExpenseValues = [0, 10, 100, 300, 1_500];
  const debtValues = [Number.NaN, -50, 0, 75, 1_000];
  for (let payIndex = 0; payIndex < takeHomes.length; payIndex++) {
    for (let expenseIndex = 0; expenseIndex < weeklyExpenseValues.length; expenseIndex++) {
      for (let debtIndex = 0; debtIndex < debtValues.length; debtIndex++) {
        scenarios.money++;
        const takeHome = takeHomes[payIndex];
        const weeklyExpenses = weeklyExpenseValues[expenseIndex];
        const monthlyToward = debtValues[debtIndex];
        const payoffMonths = (payIndex + expenseIndex + debtIndex) % 3 === 0 ? null : 24;
        const summary: MoneySummary = {
          weeklyExpenses,
          monthlyExpenses: round(weeklyExpenses * 4.33),
          netWeeklyCash: takeHome - weeklyExpenses,
          estimatedTakeHomePay: takeHome,
          projectedPayCutPct: 0,
          learnedPayCutPct: null,
          resolvedPayRegion: "other",
          actualPayReceived: 0,
          topExpense: null,
        };
        const debts: DebtSummary = {
          totalOwed: 0,
          totalMonthlyBudget: 0,
          totalMinPayment: 0,
          monthlyToward,
          weightedApr: 0,
          payoffMonths,
          byKind: [],
        };
        const aff: Affordability = {
          weeklyLeftover: round(takeHome - weeklyExpenses - Math.max(0, Number.isFinite(monthlyToward) ? monthlyToward : 0) / 4.33),
          dailyLeftover: round((takeHome - weeklyExpenses) / 7),
        };
        const health = moneyHealth(summary, debts, aff);
        const expectedNet = round(takeHome * 4.33 - weeklyExpenses * 4.33 - Math.max(0, Number.isFinite(monthlyToward) ? monthlyToward : 0));
        const verdict = expectedNet > 200 ? "good" : expectedNet >= -50 ? "tight" : "behind";
        equal("money", health.monthlyNet, expectedNet, "money health computes rounded monthly net");
        equal("money", health.verdict, verdict, "money health verdict follows exact thresholds");
        equal("money", health.weeklyLeftover, aff.weeklyLeftover, "money health preserves weekly room");
        equal("money", health.dailyRoom, aff.dailyLeftover, "money health preserves daily room");
        equal("money", health.debtPayoffMonths, payoffMonths, "money health preserves payoff horizon");
        equal("money", health.canAffordWeekOff, expectedNet >= takeHome, "week-off threshold uses one weekly take-home");
      }
    }
  }

  for (const targetNet of [-50.01, -50, -49.99, 99.99, 100, 100.01, 199.99, 200, 200.01]) {
    scenarios.money++;
    const takeHome = 100;
    const weeklyExpenses = (takeHome * 4.33 - targetNet) / 4.33;
    const summary: MoneySummary = {
      weeklyExpenses,
      monthlyExpenses: weeklyExpenses * 4.33,
      netWeeklyCash: takeHome - weeklyExpenses,
      estimatedTakeHomePay: takeHome,
      projectedPayCutPct: 0,
      learnedPayCutPct: null,
      resolvedPayRegion: "other",
      actualPayReceived: 0,
      topExpense: null,
    };
    const debts: DebtSummary = {
      totalOwed: 0, totalMonthlyBudget: 0, totalMinPayment: 0, monthlyToward: 0,
      weightedApr: 0, payoffMonths: null, byKind: [],
    };
    const health = moneyHealth(summary, debts, { weeklyLeftover: 0, dailyLeftover: 0 });
    equal("money", health.monthlyNet, targetNet, `health boundary ${targetNet}: exact rounded net`);
    equal("money", health.verdict, targetNet > 200 ? "good" : targetNet >= -50 ? "tight" : "behind", `health boundary ${targetNet}: verdict`);
    equal("money", health.canAffordWeekOff, targetNet >= takeHome, `health boundary ${targetNet}: week off`);
  }
}

function resetStore(patch: Partial<ReturnType<typeof useStore.getState>> = {}) {
  storage.clear();
  useStore.setState({
    events: [],
    links: [],
    userGoals: [],
    courses: [],
    courseSources: [],
    courseItems: [],
    courseImports: [],
    importJobs: [],
    cancelledImportJobIds: [],
    pendingCalMatches: [],
    dismissedMatchKeys: [],
    tier: "pro",
    ...patch,
  });
}

function expectedMoneySuggestion(pct: number) {
  if (pct >= 1) return "goal.sg.done";
  if (pct >= 0.75) return "goal.sg.almost";
  if (pct >= 0.5) return "goal.sg.half";
  return null;
}

function expectedEventPct(days: number) {
  const milestones = [30, 90, 180, 365];
  const next = milestones.find((milestone) => days < milestone) || 365;
  const previous = milestones[milestones.indexOf(next) - 1] || 0;
  return Math.min(1, (days - previous) / (next - previous));
}

function testGoalStoreInvariants() {
  const targets = [0.01, 1, 10, 99.99, 1_000, 1_000_000];
  const savedFactors = [0, 0.499, 0.5, 0.749, 0.75, 0.999, 1, 1.5];
  const contributions = [0, Number.NaN, Number.POSITIVE_INFINITY, -1_000_000_000, -0.01, 0.01, 12.345];
  let index = 0;

  for (const target of targets) {
    for (const factor of savedFactors) {
      scenarios.goals++;
      resetStore();
      const sentinelId = useStore.getState().addUserGoal({
        kind: "event", title: "Keep me", emoji: "*", startDate: "2028-01-01", cadence: "daily",
      });
      const initialSaved = round(target * factor);
      const id = useStore.getState().addUserGoal({
        kind: "money",
        title: `  Fund ${index}  `,
        emoji: "$",
        targetAmount: target,
        savedAmount: initialSaved,
        deadline: "2028-06-30",
        destination: "Paris",
      });
      let state = useStore.getState();
      let stored = state.userGoals.find((goal) => goal.id === id)!;
      equal("goals", state.userGoals.length, 2, `money goal ${index}: exact add count`);
      equal("goals", new Set(state.userGoals.map((goal) => goal.id)).size, 2, `money goal ${index}: unique ids`);
      equal("goals", stored.title, `Fund ${index}`, `money goal ${index}: title normalized`);
      equal("goals", stored.targetAmount, target, `money goal ${index}: target retained`);
      equal("goals", stored.savedAmount, initialSaved, `money goal ${index}: savings retained`);
      equal("goals", stored.startDate, undefined, `money goal ${index}: event date absent`);

      let progress = goalProgress(stored, "2028-06-01");
      const initialPct = Math.min(1, initialSaved / target);
      equal("goals", progress.pct, initialPct, `money goal ${index}: initial progress`);
      equal("goals", progress.primary, `$${Math.round(initialSaved).toLocaleString()} / $${Math.round(target).toLocaleString()}`, `money goal ${index}: progress label`);
      equal("goals", progress.secondary, "29d left", `money goal ${index}: deadline distance`);
      const suggestion = expectedMoneySuggestion(initialPct);
      if (suggestion) equal("goals", progress.suggestion?.key, suggestion, `money goal ${index}: threshold suggestion`);
      else ok("goals", ["goal.sg.checklist", "goal.sg.docs", "goal.sg.deals"].includes(progress.suggestion?.key || ""), `money goal ${index}: destination suggestion`);

      const contribution = contributions[index % contributions.length];
      const beforeUpdatedAt = stored.updatedAt || 0;
      useStore.getState().contributeToGoal(id, contribution);
      state = useStore.getState();
      stored = state.userGoals.find((goal) => goal.id === id)!;
      const mutates = Number.isFinite(contribution) && contribution !== 0;
      const expectedSaved = mutates ? round(Math.max(0, initialSaved + contribution)) : initialSaved;
      equal("goals", stored.savedAmount, expectedSaved, `money goal ${index}: contribution normalization`);
      equal("goals", state.userGoals.find((goal) => goal.id === sentinelId)?.title, "Keep me", `money goal ${index}: sibling isolation`);
      if (mutates) ok("goals", (stored.updatedAt || 0) > beforeUpdatedAt, `money goal ${index}: contribution timestamp advances`);
      else equal("goals", stored.updatedAt || 0, beforeUpdatedAt, `money goal ${index}: ignored contribution timestamp stable`);
      progress = goalProgress(stored, "2028-06-01");
      equal("goals", progress.pct, Math.min(1, expectedSaved / target), `money goal ${index}: post-contribution progress`);
      ok("goals", progress.pct >= 0 && progress.pct <= 1, `money goal ${index}: bounded progress`);

      const nextTarget = round(target + 7.77);
      useStore.getState().updateUserGoal(id, {
        title: `  Updated ${index}  `,
        targetAmount: nextTarget,
        savedAmount: expectedSaved,
        deadline: "",
        destination: "  Montreal  ",
      });
      stored = useStore.getState().userGoals.find((goal) => goal.id === id)!;
      equal("goals", stored.id, id, `money goal ${index}: update preserves identity`);
      equal("goals", stored.title, `Updated ${index}`, `money goal ${index}: update trims title`);
      equal("goals", stored.targetAmount, nextTarget, `money goal ${index}: update target`);
      equal("goals", stored.savedAmount, expectedSaved, `money goal ${index}: update savings`);
      equal("goals", stored.deadline, undefined, `money goal ${index}: update clears deadline`);
      equal("goals", stored.destination, "Montreal", `money goal ${index}: update trims destination`);

      useStore.getState().deleteUserGoal("missing-goal");
      equal("goals", useStore.getState().userGoals.length, 2, `money goal ${index}: unknown delete is inert`);
      useStore.getState().deleteUserGoal(id);
      equal("goals", useStore.getState().userGoals.length, 1, `money goal ${index}: exact delete count`);
      equal("goals", useStore.getState().userGoals[0].id, sentinelId, `money goal ${index}: delete preserves sibling`);
      useStore.getState().deleteUserGoal(id);
      equal("goals", useStore.getState().userGoals.length, 1, `money goal ${index}: repeated delete is idempotent`);
      index++;
    }
  }

  for (const invalidTarget of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    scenarios.goals++;
    resetStore();
    const returnedId = useStore.getState().addUserGoal({
      kind: "money", title: "Invalid", emoji: "$", targetAmount: invalidTarget, savedAmount: 10,
    });
    ok("goals", typeof returnedId === "string" && returnedId.length > 0, "invalid goal helper still returns an opaque attempt id");
    equal("goals", useStore.getState().userGoals.length, 0, "invalid money target is not stored");
  }

  const today = dayjs("2028-02-29");
  const elapsedValues = [-10, 0, 1, 29, 30, 31, 89, 90, 91, 179, 180, 181, 364, 365, 366, 730];
  for (let eventIndex = 0; eventIndex < elapsedValues.length; eventIndex++) {
    scenarios.goals++;
    resetStore();
    const elapsed = elapsedValues[eventIndex];
    const startDate = today.subtract(elapsed, "day").format("YYYY-MM-DD");
    const id = useStore.getState().addUserGoal({
      kind: "event",
      title: ` Journey ${eventIndex} `,
      emoji: "*",
      startDate,
      cadence: eventIndex % 2 ? "daily" : "weekly",
      targetAmount: 1_000,
      savedAmount: 500,
      deadline: "2028-12-31",
      destination: "Ignored",
    });
    let stored = useStore.getState().userGoals.find((goal) => goal.id === id)!;
    const days = Math.max(0, elapsed);
    equal("goals", stored.kind, "event", `event goal ${eventIndex}: kind`);
    equal("goals", stored.targetAmount, undefined, `event goal ${eventIndex}: money target stripped`);
    equal("goals", stored.savedAmount, undefined, `event goal ${eventIndex}: money balance stripped`);
    equal("goals", stored.deadline, undefined, `event goal ${eventIndex}: money deadline stripped`);
    equal("goals", stored.destination, undefined, `event goal ${eventIndex}: money destination stripped`);
    let progress = goalProgress(stored, today.format("YYYY-MM-DD"));
    equal("goals", progress.pct, expectedEventPct(days), `event goal ${eventIndex}: milestone progress`);
    equal("goals", progress.primary, days >= 30 ? `${Math.floor(days / 30)} mo` : `${days} d`, `event goal ${eventIndex}: primary label`);
    equal("goals", progress.secondary, `${days}d`, `event goal ${eventIndex}: secondary label`);
    equal("goals", progress.suggestion?.key, [30, 90, 180, 365].includes(days) ? "goal.sg.milestone" : "goal.sg.journey", `event goal ${eventIndex}: suggestion`);
    ok("goals", progress.pct >= 0 && progress.pct <= 1, `event goal ${eventIndex}: progress bounded`);

    const beforeUpdatedAt = stored.updatedAt;
    useStore.getState().contributeToGoal(id, 25);
    stored = useStore.getState().userGoals.find((goal) => goal.id === id)!;
    equal("goals", stored.savedAmount, undefined, `event goal ${eventIndex}: contribution ignored`);
    equal("goals", stored.updatedAt, beforeUpdatedAt, `event goal ${eventIndex}: ignored contribution timestamp stable`);

    const nextStart = today.subtract(days + 1, "day").format("YYYY-MM-DD");
    const nextCadence = eventIndex % 2 ? "weekly" : "daily";
    useStore.getState().updateUserGoal(id, { startDate: nextStart, cadence: nextCadence, title: ` Updated journey ${eventIndex} ` });
    stored = useStore.getState().userGoals.find((goal) => goal.id === id)!;
    equal("goals", stored.startDate, nextStart, `event goal ${eventIndex}: start update`);
    equal("goals", stored.cadence, nextCadence, `event goal ${eventIndex}: cadence update`);
    equal("goals", stored.title, `Updated journey ${eventIndex}`, `event goal ${eventIndex}: title update`);
    progress = goalProgress(stored, today.format("YYYY-MM-DD"));
    equal("goals", progress.pct, expectedEventPct(days + 1), `event goal ${eventIndex}: updated progress`);
    useStore.getState().deleteUserGoal(id);
    equal("goals", useStore.getState().userGoals.length, 0, `event goal ${eventIndex}: delete`);
  }

  for (const target of [1, 100, 1_000, 10_000]) {
    for (const cadence of ["daily", "weekly"] as const) {
      scenarios.goals++;
      resetStore();
      const id = useStore.getState().addUserGoal({ kind: "money", title: "Transition", emoji: "$", targetAmount: target, savedAmount: target / 2, deadline: "2028-12-31" });
      useStore.getState().updateUserGoal(id, { kind: "event", startDate: "2028-01-01", cadence });
      let stored = useStore.getState().userGoals[0];
      equal("goals", stored.kind, "event", "money-to-event transition changes kind");
      equal("goals", stored.targetAmount, undefined, "money-to-event transition strips target");
      equal("goals", stored.savedAmount, undefined, "money-to-event transition strips balance");
      equal("goals", stored.deadline, undefined, "money-to-event transition strips deadline");
      equal("goals", stored.startDate, "2028-01-01", "money-to-event transition keeps start");
      equal("goals", stored.cadence, cadence, "money-to-event transition keeps cadence");
      useStore.getState().updateUserGoal(id, { kind: "money", targetAmount: target + 1, savedAmount: target / 4 });
      stored = useStore.getState().userGoals[0];
      equal("goals", stored.kind, "money", "event-to-money transition changes kind");
      equal("goals", stored.targetAmount, target + 1, "event-to-money transition keeps valid target");
      equal("goals", stored.savedAmount, round(target / 4), "event-to-money transition keeps valid balance");
      equal("goals", stored.startDate, undefined, "event-to-money transition strips start");
      equal("goals", stored.cadence, undefined, "event-to-money transition strips cadence");
    }
  }
}

function rotate<T>(values: T[], amount: number) {
  const offset = values.length ? amount % values.length : 0;
  return [...values.slice(offset), ...values.slice(0, offset)];
}

function testLocalLinkSuggestions() {
  for (let size = 2; size <= 8; size++) {
    const preps = Array.from({ length: size }, (_, index) => event(`prep-${size}-${index}`, {
      title: `Study topic${index}`,
      category: "school",
      date: "2026-07-01",
    }));
    const dependents = Array.from({ length: size }, (_, index) => event(`dep-${size}-${index}`, {
      title: `Topic${index} exam`,
      category: "school",
      date: "2026-07-20",
    }));
    for (let rotation = 0; rotation < 4; rotation++) {
      scenarios.links++;
      const blocked: EventLink[] = [];
      if (rotation >= 1) blocked.push({ id: "blocked-direct", dependentId: dependents[0].id, prerequisiteId: preps[0].id, kind: "requires", by: "user" });
      if (rotation >= 2) blocked.push({ id: "blocked-reverse", dependentId: preps[1].id, prerequisiteId: dependents[0].id, kind: "related", by: "user" });
      if (rotation >= 3) blocked.push({ id: "blocked-cross", dependentId: dependents.at(-1)!.id, prerequisiteId: preps[0].id, kind: "requires", by: "ai" });
      const all = rotate([...preps, ...dependents], rotation + 1);
      const fresh = rotation % 2 ? all : rotate(preps, rotation);
      const suggestions = localSuggestLinks(fresh, all, blocked);
      const blockedKeys = new Set(blocked.map((link) => linkKey(link.dependentId, link.prerequisiteId)));
      equal("links", suggestions.length, size * size - blockedKeys.size, `suggestion matrix ${size}/${rotation}: exact deduped edge count`);
      const seen = new Set<string>();
      for (let index = 0; index < suggestions.length; index++) {
        const suggestion = suggestions[index];
        const pairKey = linkKey(suggestion.dependentId, suggestion.prerequisiteId);
        ok("links", !seen.has(pairKey), `suggestion matrix ${size}/${rotation}/${index}: unique undirected pair`);
        seen.add(pairKey);
        ok("links", suggestion.prerequisiteId.startsWith(`prep-${size}-`), `suggestion matrix ${size}/${rotation}/${index}: prep orientation`);
        ok("links", suggestion.dependentId.startsWith(`dep-${size}-`), `suggestion matrix ${size}/${rotation}/${index}: dependent orientation`);
        ok("links", !blockedKeys.has(pairKey), `suggestion matrix ${size}/${rotation}/${index}: existing direct/reverse edge rejected`);
        equal("links", suggestion.kind, "requires", `suggestion matrix ${size}/${rotation}/${index}: dependency kind`);
        equal("links", suggestion.by, "heuristic", `suggestion matrix ${size}/${rotation}/${index}: provenance`);
        ok("links", suggestion.reason.includes("likely needs"), `suggestion matrix ${size}/${rotation}/${index}: actionable reason`);
        const prepIndex = Number(suggestion.prerequisiteId.split("-").at(-1));
        const depIndex = Number(suggestion.dependentId.split("-").at(-1));
        equal("links", suggestion.confidence, prepIndex === depIndex ? 0.95 : 0.75, `suggestion matrix ${size}/${rotation}/${index}: confidence inputs`);
        if (index > 0) ok("links", suggestions[index - 1].confidence >= suggestion.confidence, `suggestion matrix ${size}/${rotation}/${index}: confidence ordering`);
      }
      equal("links", seen.size, suggestions.length, `suggestion matrix ${size}/${rotation}: set cardinality`);
    }
  }

  const prepPhrases = ["passport", "visa", "book ticket", "renew passport", "study", "prepare notes"];
  const anchorPhrases = ["flight", "exam", "interview", "conference", "wedding", "concert"];
  for (const prepPhrase of prepPhrases) {
    for (const anchorPhrase of anchorPhrases) {
      scenarios.links++;
      const prep = event(`prep-${prepPhrase}`, { title: `${prepPhrase} document`, date: "2026-08-10" });
      const dependent = event(`dep-${anchorPhrase}`, { title: `${anchorPhrase} ceremony`, date: "2026-08-01" });
      equal("links", localSuggestLinks([prep], [dependent], []).length, 0, `${prepPhrase}/${anchorPhrase}: late prerequisite rejected`);
      const earlierPrep = { ...prep, date: "2026-07-01" };
      const forward = localSuggestLinks([earlierPrep], [dependent], []);
      equal("links", forward.length, 1, `${prepPhrase}/${anchorPhrase}: forward prerequisite accepted`);
      equal("links", forward[0].confidence, 0.75, `${prepPhrase}/${anchorPhrase}: forward confidence`);
      const reverseExisting: EventLink = { id: "reverse", dependentId: earlierPrep.id, prerequisiteId: dependent.id, kind: "related", by: "user" };
      equal("links", localSuggestLinks([earlierPrep], [dependent], [reverseExisting]).length, 0, `${prepPhrase}/${anchorPhrase}: reverse existing edge suppresses duplicate`);
    }
  }
}

type GraphKind = "chain" | "star" | "ring" | "skip";

function graphEdges(size: number, kind: GraphKind): Array<[string, string]> {
  const edges = new Map<string, [string, string]>();
  const add = (dependent: number, prerequisite: number) => {
    if (dependent === prerequisite) return;
    const pair: [string, string] = [`node-${dependent}`, `node-${prerequisite}`];
    if (!edges.has(linkKey(...pair))) edges.set(linkKey(...pair), pair);
  };
  if (kind === "chain" || kind === "ring") {
    for (let index = 1; index < size; index++) add(index, index - 1);
    if (kind === "ring") add(0, size - 1);
  } else if (kind === "star") {
    for (let index = 1; index < size; index++) add(index, 0);
  } else {
    for (let index = 0; index < size; index++) add(index, (index + 2) % size);
  }
  return [...edges.values()];
}

function assertGraphIntegrity(label: string, expectedKeys?: Set<string>) {
  const state = useStore.getState();
  const eventIds = new Set(state.events.map((value) => value.id));
  const seen = new Set<string>();
  for (const link of state.links) {
    const pairKey = linkKey(link.dependentId, link.prerequisiteId);
    ok("links", eventIds.has(link.dependentId), `${label}: dependent endpoint exists`);
    ok("links", eventIds.has(link.prerequisiteId), `${label}: prerequisite endpoint exists`);
    ok("links", link.dependentId !== link.prerequisiteId, `${label}: no self edge`);
    ok("links", !seen.has(pairKey), `${label}: no undirected duplicate`);
    if (expectedKeys) ok("links", expectedKeys.has(pairKey), `${label}: edge belongs to expected graph`);
    seen.add(pairKey);
  }
  if (expectedKeys) deepEqual("links", [...seen].sort(), [...expectedKeys].sort(), `${label}: exact surviving graph`);
  for (const id of eventIds) {
    for (const link of linksFor(id, state.links)) {
      equal("links", link.dependentId === id || link.prerequisiteId === id, true, `${label}: linksFor only returns incident edges`);
      ok("links", eventIds.has(otherId(id, link)), `${label}: otherId resolves live endpoint`);
    }
  }
}

function addGraph(size: number, kind: GraphKind, patch: (index: number) => Partial<SchedEvent> = () => ({})) {
  const events = Array.from({ length: size }, (_, index) => event(`node-${index}`, { title: `Node ${index}`, category: "personal", ...patch(index) }));
  resetStore({ events });
  const edges = graphEdges(size, kind);
  for (const [dependent, prerequisite] of edges) {
    useStore.getState().addLink(dependent, prerequisite, "requires", "user", `${dependent} requires ${prerequisite}`);
    useStore.getState().addLink(prerequisite, dependent, "related", "ai", "reverse duplicate");
  }
  for (const value of events) useStore.getState().addLink(value.id, value.id, "requires", "user", "self");
  return edges;
}

function testLinkStoreCascades() {
  const kinds: GraphKind[] = ["chain", "star", "ring", "skip"];
  for (let size = 3; size <= 9; size++) {
    for (const kind of kinds) {
      for (const targetIndex of [0, Math.floor(size / 2), size - 1]) {
        scenarios.links++;
        const edges = addGraph(size, kind);
        equal("links", useStore.getState().links.length, edges.length, `${kind}/${size}/${targetIndex}: reverse and self links rejected`);
        const beforeIds = new Map(useStore.getState().links.map((link) => [linkKey(link.dependentId, link.prerequisiteId), link.id]));
        const target = `node-${targetIndex}`;
        useStore.getState().deleteEvent(target);
        const expected = new Set(edges.filter(([a, b]) => a !== target && b !== target).map(([a, b]) => linkKey(a, b)));
        equal("links", useStore.getState().events.length, size - 1, `${kind}/${size}/${targetIndex}: one event deleted`);
        equal("links", useStore.getState().links.length, expected.size, `${kind}/${size}/${targetIndex}: incident edges cascade`);
        for (const link of useStore.getState().links) {
          equal("links", link.id, beforeIds.get(linkKey(link.dependentId, link.prerequisiteId)), `${kind}/${size}/${targetIndex}: unaffected edge identity`);
        }
        assertGraphIntegrity(`${kind}/${size}/${targetIndex}`, expected);
      }
    }
  }

  for (let size = 4; size <= 10; size++) {
    for (const kind of kinds) {
      for (const mode of ["job", "label"] as const) {
        scenarios.links++;
        const removed = new Set<string>();
        const edges = addGraph(size, kind, (index) => {
          const shouldRemove = mode === "job" ? index % 2 === 0 : index % 3 === 0;
          if (shouldRemove) removed.add(`node-${index}`);
          return mode === "job"
            ? { importJobId: shouldRemove ? "batch-job" : undefined }
            : { importLabel: shouldRemove ? "Batch Label" : "Keep Label" };
        });
        if (mode === "job") useStore.getState().deleteEventsByImportJob("batch-job");
        else useStore.getState().deleteEventsByImportLabel("Batch Label");
        const expected = new Set(edges.filter(([a, b]) => !removed.has(a) && !removed.has(b)).map(([a, b]) => linkKey(a, b)));
        equal("links", useStore.getState().events.length, size - removed.size, `${mode}/${kind}/${size}: batch event count`);
        equal("links", useStore.getState().links.length, expected.size, `${mode}/${kind}/${size}: batch cascade count`);
        ok("links", useStore.getState().events.every((value) => !removed.has(value.id)), `${mode}/${kind}/${size}: all selected events removed`);
        assertGraphIntegrity(`${mode}/${kind}/${size}`, expected);
      }
    }
  }
}

function expectedSessionOffsets(value: Course, type: CourseItemType) {
  const base = type === "exam" ? 3 : 2;
  const priority = value.priority === "high" ? 1 : value.priority === "low" ? -1 : 0;
  const load = value.weeklyStudyHours >= 8 ? 1 : value.weeklyStudyHours <= 2 ? -1 : 0;
  const count = Math.max(1, Math.min(4, base + priority + load));
  const offsets = count >= 4 ? [10, 7, 4, 2] : count === 3 ? [7, 4, 2] : [4, 2];
  return offsets.slice(0, count);
}

function testStudyPlanBoundsAndCaps() {
  const today = dayjs("2028-02-29");
  const priorities: Course["priority"][] = ["low", "normal", "high"];
  const loads = [1, 2, 3, 8, 20];
  const types: CourseItemType[] = ["deadline", "quiz", "exam"];
  const dueOffsets = [1, 2, 3, 5, 8, 11, 30];
  const candidateDurations = new Map([
    ["18:00", "19:30"], ["19:30", "21:00"], ["10:00", "11:30"], ["14:00", "15:30"],
  ]);
  let matrixIndex = 0;

  for (const priority of priorities) {
    for (const weeklyStudyHours of loads) {
      for (const type of types) {
        for (const dueOffset of dueOffsets) {
          scenarios.course++;
          const value = course(`course-${matrixIndex}`, { priority, weeklyStudyHours });
          const item = courseItem(`item-${matrixIndex}`, value.id, { type, date: today.add(dueOffset, "day").format("YYYY-MM-DD") });
          const planned = buildStudyPlanForDate(value, [item], [], today.format("YYYY-MM-DD"));
          const expectedOffsets = expectedSessionOffsets(value, type).filter((offset) => offset < dueOffset);
          equal("course", planned.length, expectedOffsets.length, `${priority}/${weeklyStudyHours}/${type}/${dueOffset}: date-clipped session count`);
          ok("course", planned.length <= 4, `${priority}/${weeklyStudyHours}/${type}/${dueOffset}: four-session cap`);
          deepEqual(
            "course",
            [...planned.map((draft) => dayjs(item.date).diff(dayjs(draft.date), "day"))].sort((a, b) => b - a),
            [...expectedOffsets].sort((a, b) => b - a),
            `${priority}/${weeklyStudyHours}/${type}/${dueOffset}: exact offsets`,
          );
          const seen = new Set<string>();
          for (const draft of planned) {
            ok("course", dayjs(draft.date).isAfter(today, "day"), `${matrixIndex}: session after today`);
            ok("course", dayjs(draft.date).isBefore(dayjs(item.date), "day"), `${matrixIndex}: session before target`);
            equal("course", candidateDurations.get(draft.start), draft.end, `${matrixIndex}: stable 90-minute slot`);
            equal("course", draft.courseId, value.id, `${matrixIndex}: course link`);
            equal("course", draft.courseItemId, item.id, `${matrixIndex}: item link`);
            equal("course", draft.sourceId, item.sourceId, `${matrixIndex}: source link`);
            equal("course", draft.recurrence, "none", `${matrixIndex}: one-off study block`);
            equal("course", draft.reminderLeadMinutes, 60, `${matrixIndex}: study reminder`);
            const key = `${draft.date}|${draft.start}|${draft.end}`;
            ok("course", !seen.has(key), `${matrixIndex}: unique study slot`);
            seen.add(key);
          }
          matrixIndex++;
        }
      }
    }
  }

  const allTypes: CourseItemType[] = ["deadline", "exam", "quiz", "lecture", "lab", "officeHours", "reading", "topic", "grading"];
  const statuses: CourseItemStatus[] = ["approved", "needsReview", "dismissed"];
  const dateModes = ["past", "today", "future", "invalid", "missing"] as const;
  for (const type of allTypes) {
    for (const status of statuses) {
      for (const dateMode of dateModes) {
        scenarios.course++;
        const value = course(`eligibility-${type}-${status}-${dateMode}`);
        const date = dateMode === "past" ? today.subtract(1, "day").format("YYYY-MM-DD")
          : dateMode === "today" ? today.format("YYYY-MM-DD")
            : dateMode === "future" ? today.add(20, "day").format("YYYY-MM-DD")
              : dateMode === "invalid" ? "not-a-date" : undefined;
        const item = courseItem(`eligibility-item-${type}-${status}-${dateMode}`, value.id, { type, status, date });
        const planned = buildStudyPlanForDate(value, [item], [], today.format("YYYY-MM-DD"));
        const eligible = status === "approved" && dateMode === "future" && ["deadline", "exam", "quiz"].includes(type);
        equal("course", planned.length > 0, eligible, `${type}/${status}/${dateMode}: eligibility gate`);
        if (eligible) {
          equal("course", planned.length, expectedSessionOffsets(value, type).length, `${type}/${status}/${dateMode}: eligible session count`);
          ok("course", planned.every((draft) => dayjs(draft.date).isAfter(today, "day")), `${type}/${status}/${dateMode}: eligible lower bound`);
          ok("course", planned.every((draft) => dayjs(draft.date).isBefore(dayjs(date), "day")), `${type}/${status}/${dateMode}: eligible upper bound`);
        }
      }
    }
  }
  equal("course", buildStudyPlanForDate(course("invalid-anchor"), [courseItem("item", "invalid-anchor")], [], "bad-anchor").length, 0, "invalid test anchor is deterministic and empty");
}

function testStudyPlanSlotsAndIdempotence() {
  const today = dayjs("2028-02-29");
  const value = course("slot-course", { priority: "low", weeklyStudyHours: 1 });
  const item = courseItem("slot-item", value.id, { date: today.add(20, "day").format("YYYY-MM-DD") });
  const studyDate = today.add(16, "day").format("YYYY-MM-DD");
  const slots = [
    ["18:00", "19:30"], ["19:30", "21:00"], ["10:00", "11:30"], ["14:00", "15:30"],
  ] as const;
  for (let mask = 0; mask < 16; mask++) {
    scenarios.course++;
    const blockers = slots.flatMap(([start, end], index) => mask & (1 << index)
      ? [event(`block-${mask}-${index}`, { category: "school", title: "Existing class", date: studyDate, start, end })]
      : []);
    const planned = buildStudyPlanForDate(value, [item], blockers, today.format("YYYY-MM-DD"));
    const expectedIndex = slots.findIndex((_, index) => !(mask & (1 << index)));
    equal("course", planned.length, expectedIndex < 0 ? 0 : 1, `slot mask ${mask}: capacity result`);
    if (expectedIndex >= 0) {
      equal("course", planned[0].start, slots[expectedIndex][0], `slot mask ${mask}: first open start`);
      equal("course", planned[0].end, slots[expectedIndex][1], `slot mask ${mask}: first open end`);
      equal("course", planned[0].date, studyDate, `slot mask ${mask}: target study date`);
    }
  }

  const cancelled = slots.map(([start, end], index) => event(`cancelled-${index}`, {
    category: "school", title: "Cancelled", date: studyDate, start, end, cancelled: true,
  }));
  const withCancelled = buildStudyPlanForDate(value, [item], cancelled, today.format("YYYY-MM-DD"));
  equal("course", withCancelled.length, 1, "cancelled blockers do not consume capacity");
  equal("course", withCancelled[0].start, "18:00", "cancelled blockers leave first slot open");

  const existingStudy = event("existing-study", { title: "STUDY COMP 248: Project", category: "school", courseId: value.id, courseItemId: item.id });
  equal("course", buildStudyPlanForDate(value, [item], [existingStudy], today.format("YYYY-MM-DD")).length, 0, "existing study block dedupes an item");
  const existingNonStudy = event("existing-target", { title: "Due: Project", category: "school", courseId: value.id, courseItemId: item.id });
  equal("course", buildStudyPlanForDate(value, [item], [existingNonStudy], today.format("YYYY-MM-DD")).length, 1, "published target does not suppress its study block");
  const otherStudy = event("other-study", { title: "Study other item", category: "school", courseId: value.id, courseItemId: "other-item" });
  equal("course", buildStudyPlanForDate(value, [item], [otherStudy], today.format("YYYY-MM-DD")).length, 1, "another item's study block does not suppress this item");

  const publishCases = [
    ["low", 1, "deadline"], ["low", 8, "exam"], ["normal", 3, "quiz"],
    ["normal", 8, "exam"], ["high", 2, "deadline"], ["high", 20, "exam"],
  ] as const;
  for (let caseIndex = 0; caseIndex < publishCases.length; caseIndex++) {
    scenarios.course++;
    const [priority, weeklyStudyHours, type] = publishCases[caseIndex];
    const currentCourse = course(`publish-course-${caseIndex}`, { priority, weeklyStudyHours });
    resetStore({ courses: [currentCourse] });
    const draft = {
      courseId: currentCourse.id,
      type,
      title: `Assessment ${caseIndex}`,
      date: today.add(30 + caseIndex, "day").format("YYYY-MM-DD"),
      confidence: 0.95,
      status: "approved" as const,
      notes: "Initial import",
    };
    const firstId = useStore.getState().addCourseItems([draft])[0];
    const firstTimestamp = useStore.getState().courseItems[0].updatedAt || 0;
    const secondId = useStore.getState().addCourseItems([{ ...draft, notes: "Corrected import" }])[0];
    const thirdId = useStore.getState().addCourseItems([{ ...draft, notes: "Corrected import" }])[0];
    equal("course", firstId, secondId, `publish ${caseIndex}: repeated import resolves existing id`);
    equal("course", secondId, thirdId, `publish ${caseIndex}: third import remains idempotent`);
    equal("course", useStore.getState().courseItems.length, 1, `publish ${caseIndex}: repeated import keeps one item`);
    equal("course", useStore.getState().courseItems[0].notes, "Corrected import", `publish ${caseIndex}: repeated import applies correction`);
    ok("course", (useStore.getState().courseItems[0].updatedAt || 0) > firstTimestamp, `publish ${caseIndex}: repeated import advances timestamp`);

    const storedItem = useStore.getState().courseItems[0];
    const firstPlan = buildStudyPlanForDate(currentCourse, [storedItem], useStore.getState().events, today.format("YYYY-MM-DD"));
    equal("course", firstPlan.length, expectedSessionOffsets(currentCourse, type).length, `publish ${caseIndex}: first plan count`);
    for (const planned of firstPlan) {
      const id = useStore.getState().addEvent(planned);
      useStore.getState().linkCourseItemEvents(firstId, [id, id, "missing-event"]);
    }
    const publishedCount = useStore.getState().events.length;
    equal("course", useStore.getState().courseItems[0].createdEventIds?.length, firstPlan.length, `publish ${caseIndex}: links only unique live events`);
    equal("course", buildStudyPlanForDate(currentCourse, [storedItem], useStore.getState().events, today.format("YYYY-MM-DD")).length, 0, `publish ${caseIndex}: repeated plan publish is empty`);

    useStore.getState().addEvents(firstPlan);
    equal("course", useStore.getState().events.length, publishedCount, `publish ${caseIndex}: bulk re-import dedupes study events`);
    ok("course", useStore.getState().events.every((value) => value.courseId === currentCourse.id), `publish ${caseIndex}: dedupe preserves course links`);
    ok("course", useStore.getState().events.every((value) => value.courseItemId === firstId), `publish ${caseIndex}: dedupe preserves item links`);

    const publishDates = () => {
      const state = useStore.getState();
      if (state.events.some((scheduled) => scheduled.courseItemId === firstId && !scheduled.title.toLowerCase().includes("study"))) return 0;
      const scheduled = courseItemToEvent(currentCourse, state.courseItems[0]);
      if (!scheduled) return 0;
      const id = state.addEvent(scheduled);
      useStore.getState().linkCourseItemEvents(firstId, [id]);
      return 1;
    };
    equal("course", publishDates(), 1, `publish ${caseIndex}: first date publish creates event`);
    equal("course", publishDates(), 0, `publish ${caseIndex}: repeated date publish is idempotent`);
    equal("course", useStore.getState().events.filter((scheduled) => scheduled.courseItemId === firstId && !scheduled.title.toLowerCase().includes("study")).length, 1, `publish ${caseIndex}: one target event`);
    const targetDraft = courseItemToEvent(currentCourse, useStore.getState().courseItems[0])!;
    const beforeReimport = useStore.getState().events.length;
    useStore.getState().addEvents([targetDraft, targetDraft]);
    equal("course", useStore.getState().events.length, beforeReimport, `publish ${caseIndex}: repeated target import dedupes`);
  }
}

testPeriodBoundariesAndSeries();
testMoneyProjectionAndHealth();
testGoalStoreInvariants();
testLocalLinkSuggestions();
testLinkStoreCascades();
testStudyPlanBoundsAndCaps();
testStudyPlanSlotsAndIdempotence();

const assertionTotal = Object.values(assertions).reduce((sum, value) => sum + value, 0);
const scenarioTotal = Object.values(scenarios).reduce((sum, value) => sum + value, 0);
assert.ok(assertionTotal >= 10_000, `release gap test must execute at least 10,000 meaningful assertions, got ${assertionTotal}`);
console.log(JSON.stringify({
  ok: true,
  assertionTotal,
  scenarioTotal,
  assertions,
  scenarios,
}, null, 2));
