import assert from "node:assert/strict";
import type { AdminFinanceConfig, AdminFinanceExpense, AdminGoogleCloudCostSnapshot } from "../server";

process.env.PORT = "0";
const { buildAdminFinanceSnapshot } = await import("../server");

const config: AdminFinanceConfig = {
  currency: "CAD",
  variableCostPerActiveUser: 0.2,
  acquisitionCostPerNewUser: 1,
  paymentFeePct: 10,
  monthlyGrowthPct: 10,
  monthlyChurnPct: 5,
  paidConversionPct: 3,
  d30RetentionPct: 25,
  revenuePerPayer: 8.99,
  milestoneUsers: [100, 250, 500],
};
const expenses: AdminFinanceExpense[] = [
  { id: "hosting", name: "Hosting", category: "hosting", amount: 100, cadence: "monthly", date: "2026-09-01", notes: "" },
  { id: "domain", name: "Domain", category: "software", amount: 120, cadence: "annual", date: "2026-09-01", notes: "" },
  { id: "launch", name: "Launch", category: "marketing", amount: 500, cadence: "one_time", date: "2026-09-01", notes: "" },
];
const dashboard: any = {
  overview: { users: 100 },
  productMetrics: { periods: { monthly: { activeUsers: 100, newUsers: 20 } } },
  revenue: { productionActive: 10, estMrr: 100, newProduction: 2, churnedProduction: 1 },
  retention: { summary: { d30: { rate: 30 } } },
  activation: { biggestLeak: "onboarding → first value" },
};

const snapshot = buildAdminFinanceSnapshot({ config, expenses, updatedAt: "2026-09-01T00:00:00.000Z" }, dashboard, Date.parse("2026-09-01T00:00:00.000Z"));
assert.equal(snapshot.costs.recurringMonthly, 110, "annual costs should be amortized into monthly run rate");
assert.equal(snapshot.costs.oneTime, 500, "one-time costs should stay visible but not inflate run-rate");
assert.equal(snapshot.costs.variableMonthly, 20);
assert.equal(snapshot.costs.acquisitionMonthly, 20);
assert.equal(snapshot.costs.totalMonthly, 150);
assert.equal(snapshot.revenue.netMrr, 90, "payment fee should be applied to RevenueCat MRR");
assert.equal(snapshot.profitability.breakEvenPayers, 17, "break-even payer count should use net revenue per payer");
assert.equal(snapshot.profitability.status, "burning");
assert.equal(snapshot.nextMilestone.type, "break_even");
assert.equal(snapshot.peerComparisons.find((row) => row.key === "paidConversion")?.actual, 10);
assert.equal(snapshot.projections.length, 13, "projection should include now plus 12 months");
assert.ok(snapshot.issues.some((issue) => issue.title === "Operating burn"));

const liveGoogleCloud: AdminGoogleCloudCostSnapshot = {
  status: "live",
  currency: "CAD",
  monthToDate: 40,
  last30d: 55,
  previous30d: 42,
  monthlyRunRate: 50,
  daily: [{ date: "2026-09-01", cost: 40 }],
  byService: [{ service: "Cloud Run", cost: 55 }],
  latestExportAt: "2026-09-01T01:00:00.000Z",
  fetchedAt: "2026-09-01T02:00:00.000Z",
  source: "test",
  note: "test",
};
const cloudSnapshot = buildAdminFinanceSnapshot({ config, expenses, updatedAt: "2026-09-01T00:00:00.000Z" }, dashboard, Date.parse("2026-09-01T00:00:00.000Z"), liveGoogleCloud);
assert.equal(cloudSnapshot.costs.googleCloudMonthly, 50, "live Google Cloud run rate should be included");
assert.equal(cloudSnapshot.costs.googleCloudMonthToDate, 40);
assert.equal(cloudSnapshot.costs.totalMonthly, 200);
assert.equal(cloudSnapshot.googleCloud.status, "live");

const provisionalSnapshot = buildAdminFinanceSnapshot(
  { config: { ...config, googleCloudProvisionalMonthToDate: 14 }, expenses, updatedAt: "2026-09-01T00:00:00.000Z" },
  dashboard,
  Date.parse("2026-09-01T00:00:00.000Z"),
  { ...liveGoogleCloud, monthToDate: 0, monthlyRunRate: 0, runRateBasis: "last_30d_estimate" },
);
assert.equal(provisionalSnapshot.googleCloud.monthToDate, 14, "provisional Console cost should replace a stale exported month-to-date value");
assert.equal(provisionalSnapshot.googleCloud.runRateBasis, "provisional_current_month");
assert.equal(provisionalSnapshot.costs.googleCloudMonthly, 420, "provisional current-month cost should be projected across the month");
assert.ok(provisionalSnapshot.issues.some((issue) => issue.title === "Provisional Cloud cost in use"));

const empty = buildAdminFinanceSnapshot(
  { config, expenses: [], updatedAt: "2026-09-01T00:00:00.000Z" },
  { overview: { users: 0 }, productMetrics: { periods: { monthly: { activeUsers: 0, newUsers: 0 } } }, revenue: { productionActive: 0, estMrr: 0, newProduction: 0, churnedProduction: 0 }, retention: { summary: { d30: { rate: null } } }, activation: {} } as any,
  Date.parse("2026-09-01T00:00:00.000Z"),
);
assert.equal(empty.profitability.status, "insufficient_data");

console.log("admin finance self-test passed");
