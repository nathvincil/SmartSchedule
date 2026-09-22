// Admin-only finance tracker. The API owns persistence and the calculation;
// this module keeps the portal UI separate from the product analytics renderer.
let finance = null;
const api = (path, opts) => window.fastiPortalApi(path, opts);
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const money = (n) => "CA$" + (Number(n) || 0).toLocaleString(undefined, { maximumFractionDigits: 2 });
const moneyIn = (n, currency = "CAD") => (currency === "CAD" ? "CA$" : currency + " ") + (Number(n) || 0).toLocaleString(undefined, { maximumFractionDigits: 2 });
const num = (n) => (Number(n) || 0).toLocaleString();
const pct = (n) => n == null ? "—" : Number(n).toLocaleString(undefined, { maximumFractionDigits: 1 }) + "%";

function kpi(value, label, sub) {
  return '<div class="stat kpi"><div class="n">' + value + '</div><div class="l">' + esc(label) + '</div>' + (sub ? '<div class="kpi-sub">' + sub + '</div>' : "") + '</div>';
}

function comparisonRows(rows) {
  return (rows || []).map((row) => {
    const actual = row.actual == null ? "—" : row.unit === "CAD" ? money(row.actual) : pct(row.actual);
    const benchmark = row.unit === "CAD" ? money(row.benchmark) : pct(row.benchmark);
    const read = row.status === "ahead" ? "Ahead" : row.status === "behind" ? "Behind" : "Not enough data";
    const cls = row.status === "ahead" ? "good" : row.status === "behind" ? "amber" : "";
    return '<tr><td><strong>' + esc(row.label) + '</strong></td><td>' + actual + '</td><td>' + benchmark + '</td><td><span class="nbadge ' + cls + '">' + read + '</span></td></tr>';
  }).join("");
}

function expenseRows(rows) {
  if (!rows || !rows.length) return '<div class="empty">No tracked expenses yet. Add hosting, AI, marketing, software, or other operating costs below.</div>';
  return '<table><thead><tr><th>Expense</th><th>Category</th><th>Amount</th><th>Cadence</th><th>Monthly model</th><th></th></tr></thead><tbody>' +
    rows.map((row) => {
      const monthly = row.cadence === "annual" ? Number(row.amount) / 12 : row.cadence === "monthly" ? Number(row.amount) : 0;
      return '<tr><td><strong>' + esc(row.name) + '</strong><div class="muted" style="font-size:11px">' + esc(row.date || "") + (row.notes ? " · " + esc(row.notes) : "") + '</div></td><td>' + esc(row.category) + '</td><td>' + money(row.amount) + '</td><td>' + esc(String(row.cadence || "").replace("_", " ")) + '</td><td>' + (monthly ? money(monthly) : "—") + '</td><td><button class="btn ghost sm" data-finance-delete="' + esc(row.id) + '">Delete</button></td></tr>';
    }).join("") + '</tbody></table>';
}

function projectionRows(rows) {
  const shown = (rows || []).filter((row) => [0, 1, 3, 6, 9, 12].includes(Number(row.month)));
  return shown.map((row) => {
    const positive = Number(row.profit) >= 0;
    return '<tr><td><strong>' + esc(row.label) + '</strong></td><td>' + num(row.activeUsers) + '</td><td>' + num(row.payingUsers) + '</td><td>' + money(row.netRevenue) + '</td><td>' + money(row.costs) + '</td><td style="color:' + (positive ? "var(--good)" : "var(--bad)") + ';font-weight:800">' + (positive ? "+" : "−") + money(Math.abs(row.profit)) + '</td></tr>';
  }).join("") || '<tr><td colspan="6" class="empty">Add data to build a projection.</td></tr>';
}

function input(id, label, value, step) {
  return '<label>' + label + '<input id="' + id + '" type="number" min="0" step="' + (step || "0.1") + '" value="' + esc(value) + '" /></label>';
}

function render(next) {
  finance = next || {};
  const c = finance.config || {};
  const r = finance.revenue || {};
  const u = finance.users || {};
  const costs = finance.costs || {};
  const p = finance.profitability || {};
  const googleCloud = finance.googleCloud || {};
  const positive = p.status === "profitable";
  const nextMilestone = finance.nextMilestone || {};
  const issueHtml = (finance.issues || []).map((issue) => '<div class="alert-row"><span class="alert-dot ' + (issue.severity === "red" ? "red" : issue.severity === "amber" ? "amber" : "grey") + '"></span><span><strong>' + esc(issue.title) + '</strong> <span class="muted">' + esc(issue.detail) + '</span></span></div>').join("") || '<div class="empty">No issues detected.</div>';
  const milestoneHtml = (finance.milestones || []).map((row) => '<tr><td>' + num(row.target) + '</td><td>' + (row.reached ? '<span class="nbadge good">Reached</span>' : row.monthsAway == null ? '<span class="nbadge">&gt;12 months</span>' : num(row.monthsAway) + ' month' + (row.monthsAway === 1 ? "" : "s")) + '</td><td>' + (row.reached ? "—" : num(Math.max(0, row.target - row.current)) + " to go") + '</td></tr>').join("");
  const categoryHtml = (costs.byCategory || []).map((row) => '<div class="bar-row"><div class="bar-label">' + esc(row.category) + '</div><div class="bar-track"><div class="bar-fill" style="width:' + Math.max(3, Math.round(Number(row.monthly) / Math.max(1, Number(costs.recurringMonthly) + Number(costs.googleCloudMonthly)) * 100)) + '%"></div></div><div class="muted" style="text-align:right">' + money(row.monthly) + '</div></div>').join("") || '<div class="empty">No recurring expenses yet.</div>';
  const projectionNote = p.monthsToBreakEven === 0 ? "Already above modeled break-even." : p.monthsToBreakEven ? "At the current assumptions, break-even arrives in about month " + num(p.monthsToBreakEven) + "." : "Break-even is not reached in the 12-month projection.";
  const nextText = nextMilestone.type === "break_even" ? num(Math.max(0, nextMilestone.target - nextMilestone.current)) + " more paying users" : nextMilestone.label || "—";
  const cloudLive = googleCloud.status === "live";
  const cloudStatus = cloudLive && googleCloud.runRateBasis === "provisional_current_month" ? "Live + provisional" : cloudLive ? "Live export" : googleCloud.status === "error" ? "Unavailable" : "Not connected";
  const cloudBadge = cloudLive ? "good" : googleCloud.status === "error" ? "amber" : "";
  const cloudServices = (googleCloud.byService || []).map((row) => '<tr><td>' + esc(row.service) + '</td><td style="text-align:right">' + moneyIn(row.cost, googleCloud.currency || "CAD") + '</td></tr>').join("") || '<tr><td colspan="2" class="empty">No exported charges in the selected window.</td></tr>';
  const cloudRunRateSub = cloudLive && googleCloud.runRateBasis === "provisional_current_month" ? "projected from provisional Console cost" : cloudLive && googleCloud.runRateBasis === "last_30d_estimate" ? "estimated from last 30 exported days" : cloudLive ? "used in profitability model" : "not included";
  const cloudMonthSub = cloudLive && googleCloud.runRateBasis === "provisional_current_month" ? "provisional Console amount" : cloudLive ? "actual exported charges" : "waiting for billing export";
  const cloudFreshness = googleCloud.latestUsageDay ? "Latest usage day in export: " + new Date(googleCloud.latestUsageDay + "T00:00:00Z").toLocaleDateString() + (googleCloud.latestExportAt ? " · latest export row: " + new Date(googleCloud.latestExportAt).toLocaleString() : "") : googleCloud.latestExportAt ? "Latest export row: " + new Date(googleCloud.latestExportAt).toLocaleString() : "Export freshness is not available yet.";

  $("tab-finance").innerHTML =
    '<div class="analytics-header"><div><h1 style="margin:0;font-size:24px">Finance &amp; profitability</h1><div class="muted" style="font-size:13px">RevenueCat-backed subscription revenue, tracked operating costs, and a transparent road to break-even.</div><div class="analytics-updated">Updated ' + esc(finance.updatedAt ? new Date(finance.updatedAt).toLocaleString() : "now") + '</div></div><button id="f-refresh" class="btn ghost sm">Refresh data</button></div>' +
    '<div class="grid cols" style="margin-bottom:14px">' +
      kpi(money(r.estMrr), "Est. production MRR", num(r.activeSubscribers) + " active RevenueCat subscribers · list price") +
      kpi(money(costs.totalMonthly), "Modeled monthly cost", money(costs.recurringMonthly) + " recurring · " + money((costs.variableMonthly || 0) + (costs.acquisitionMonthly || 0)) + " usage/acquisition") +
      kpi((positive ? "+" : "−") + money(Math.abs(p.currentMonthlyProfit)), positive ? "Current monthly profit" : "Current monthly burn", money(r.netMrr) + " net revenue after fees") +
      kpi(num(p.breakEvenPayers), "Break-even paying users", money(p.breakEvenNetMrr) + " net MRR required") +
    '</div>' +
    '<div class="card core-card" style="margin-bottom:14px"><div class="row" style="justify-content:space-between"><div><h2 style="margin:0">Google Cloud actual cost</h2><div class="muted" style="font-size:12.5px;margin-top:4px">Net usage charges from the configured Cloud Billing BigQuery export.</div></div><span class="nbadge ' + cloudBadge + '">' + cloudStatus + '</span></div><div class="grid cols" style="margin-top:12px">' + kpi(moneyIn(googleCloud.monthToDate, googleCloud.currency || "CAD"), "Month to date", cloudMonthSub) + kpi(moneyIn(googleCloud.monthlyRunRate, googleCloud.currency || "CAD"), "Monthly run rate", cloudRunRateSub) + kpi(moneyIn(googleCloud.last30d, googleCloud.currency || "CAD"), "Last 30 days", googleCloud.previous30d ? (moneyIn(googleCloud.last30d - googleCloud.previous30d, googleCloud.currency || "CAD") + " vs prior 30d") : "") + '</div><div class="split" style="margin-top:12px"><div class="muted" style="font-size:12px">' + esc(googleCloud.note || "Configure GOOGLE_CLOUD_BILLING_EXPORT_TABLE to connect actual costs.") + '<br>' + esc(cloudFreshness) + '<br>Refreshes when opened or manually refreshed.</div><div><table><thead><tr><th>Service · last 30d</th><th style="text-align:right">Cost</th></tr></thead><tbody>' + cloudServices + '</tbody></table></div></div></div>' +
    '<div class="split" style="margin-bottom:14px"><div class="card"><h2>Road to profitability</h2><div class="finance-callout"><div class="n">' + esc(projectionNote) + '</div><div class="muted" style="font-size:12.5px;margin-top:6px">Next milestone: <strong style="color:var(--text)">' + esc(nextText) + '</strong>' + (nextMilestone.monthsAway == null ? "" : " · " + num(nextMilestone.monthsAway) + " month" + (nextMilestone.monthsAway === 1 ? "" : "s") + " away") + '</div></div><div class="grid cols" style="margin-top:12px">' + kpi(num(u.active30d), "Active users · 30d") + kpi(num(u.new30d), "New users · 30d") + kpi(num(r.activeSubscribers), "Paying users") + kpi(money(p.cumulativeProfit12m), "Cumulative model · 12m") + '</div></div><div class="card"><h2>What needs attention</h2>' + issueHtml + '</div></div>' +
    '<div class="card core-card"><div class="row" style="justify-content:space-between"><div><h2 style="margin:0">12-month operating projection</h2><div class="muted" style="font-size:12.5px;margin-top:4px">Base case: ' + pct(c.monthlyGrowthPct) + ' monthly new-user growth, ' + pct(c.monthlyChurnPct) + ' monthly churn, and ' + pct(c.paidConversionPct) + ' paid conversion.</div></div><span class="nbadge">planning model</span></div><div style="overflow:auto;margin-top:12px"><table><thead><tr><th>When</th><th>Active users</th><th>Paying</th><th>Net revenue</th><th>Costs</th><th>Profit / (burn)</th></tr></thead><tbody>' + projectionRows(finance.projections) + '</tbody></table></div></div>' +
    '<div class="split" style="margin-bottom:14px"><div class="card"><h2>Next user milestones</h2><table><thead><tr><th>Target active users</th><th>Estimate</th><th>Gap</th></tr></thead><tbody>' + (milestoneHtml || '<tr><td colspan="3" class="empty">No milestones configured.</td></tr>') + '</tbody></table></div><div class="card"><h2>Cost mix · monthly model</h2>' + categoryHtml + '<div class="muted" style="font-size:11.5px;margin-top:10px">One-time tracked spend: ' + money(costs.oneTime || 0) + '.</div></div></div>' +
    '<div class="card core-card"><div class="row" style="justify-content:space-between"><div><h2 style="margin:0">Compared with peer benchmarks</h2><div class="muted" style="font-size:12.5px;margin-top:4px">Editable benchmark assumptions for subscription apps; these are not live competitor data.</div></div><span class="nbadge">' + num(u.active30d) + ' active users in sample</span></div><div style="overflow:auto;margin-top:12px"><table><thead><tr><th>Metric</th><th>Fasti</th><th>Benchmark</th><th>Read</th></tr></thead><tbody>' + comparisonRows(finance.peerComparisons) + '</tbody></table></div></div>' +
    '<div class="card core-card"><h2>Tracked expenses</h2>' + expenseRows(finance.expenses) + '<div class="finance-form-row" style="margin-top:14px"><input id="f-expense-name" placeholder="Expense name" /><input id="f-expense-category" placeholder="Category (AI, hosting…)" /><input id="f-expense-amount" type="number" min="0" step="0.01" placeholder="Amount" /><select id="f-expense-cadence"><option value="monthly">Monthly</option><option value="annual">Annual</option><option value="one_time">One-time</option></select><input id="f-expense-date" type="date" value="' + new Date().toISOString().slice(0, 10) + '" /><input id="f-expense-notes" placeholder="Notes (optional)" /><button id="f-expense-add" class="btn sm">Add expense</button></div><p id="f-expense-msg" class="muted" style="font-size:12px;margin:8px 0 0"></p></div>' +
    '<div class="card"><h2>Model assumptions</h2><div class="finance-form-grid">' +
      input("f-variable", "Variable cost / active user / month", c.variableCostPerActiveUser, "0.01") +
      input("f-gcp-provisional", "Google Cloud provisional month-to-date (CAD)", c.googleCloudProvisionalMonthToDate, "0.01") +
      input("f-acquisition", "Acquisition cost / new user", c.acquisitionCostPerNewUser, "0.01") +
      input("f-fee", "Payment/store fee %", c.paymentFeePct, "0.1") +
      input("f-growth", "Monthly new-user growth %", c.monthlyGrowthPct, "0.1") +
      input("f-churn", "Monthly churn %", c.monthlyChurnPct, "0.1") +
      input("f-conversion", "Paid conversion benchmark %", c.paidConversionPct, "0.1") +
      input("f-retention", "D30 retention benchmark %", c.d30RetentionPct, "0.1") +
      input("f-arppu", "Revenue / payer fallback (CAD)", c.revenuePerPayer, "0.01") +
    '</div><label class="finance-milestones">Milestone users (comma separated)<input id="f-milestones" value="' + esc((c.milestoneUsers || []).join(", ")) + '" /></label><div class="row" style="margin-top:12px"><button id="f-save" class="btn sm">Save assumptions</button><span id="f-save-msg" class="muted" style="font-size:12px"></span></div></div>' +
    '<div class="muted" style="font-size:11.5px;margin:4px 2px">' + (finance.notes || []).map(esc).join(" · ") + '</div>';

  $("f-refresh").addEventListener("click", loadFinance);
  $("f-save").addEventListener("click", saveAssumptions);
  $("f-expense-add").addEventListener("click", addExpense);
  document.querySelectorAll("[data-finance-delete]").forEach((button) => button.addEventListener("click", () => {
    persist({ config: finance.config, expenses: (finance.expenses || []).filter((row) => row.id !== button.dataset.financeDelete) });
  }));
}

function formConfig() {
  const n = (id) => Number($(id).value) || 0;
  return Object.assign({}, finance.config, {
    googleCloudProvisionalMonthToDate: n("f-gcp-provisional"),
    variableCostPerActiveUser: n("f-variable"),
    acquisitionCostPerNewUser: n("f-acquisition"),
    paymentFeePct: n("f-fee"),
    monthlyGrowthPct: n("f-growth"),
    monthlyChurnPct: n("f-churn"),
    paidConversionPct: n("f-conversion"),
    d30RetentionPct: n("f-retention"),
    revenuePerPayer: n("f-arppu"),
    milestoneUsers: String($("f-milestones").value || "").split(",").map((value) => Math.round(Number(value.trim()))).filter((value) => Number.isFinite(value) && value > 0),
  });
}

async function persist(next) {
  const msg = $("f-save-msg") || $("f-expense-msg");
  if (msg) msg.textContent = "Saving…";
  try {
    const response = await api("/api/portal/admin/finance", { method: "PUT", body: JSON.stringify(next) });
    render(response.finance);
  } catch (error) {
    if (msg) msg.textContent = error && error.message ? error.message : "Save failed.";
  }
}

function saveAssumptions() {
  if (finance) persist({ config: formConfig(), expenses: finance.expenses || [] });
}

function addExpense() {
  if (!finance) return;
  const name = $("f-expense-name").value.trim();
  const amount = Number($("f-expense-amount").value);
  if (!name || !Number.isFinite(amount) || amount <= 0) {
    $("f-expense-msg").textContent = "Enter an expense name and positive amount.";
    return;
  }
  persist({
    config: finance.config,
    expenses: [{
      id: "expense_" + Date.now().toString(36),
      name,
      category: $("f-expense-category").value.trim() || "other",
      amount,
      cadence: $("f-expense-cadence").value,
      date: $("f-expense-date").value || new Date().toISOString().slice(0, 10),
      notes: $("f-expense-notes").value.trim(),
    }, ...(finance.expenses || [])],
  });
}

export async function loadFinance(opts = {}) {
  const host = $("tab-finance");
  if (!opts.quiet) host.innerHTML = '<div class="card"><div class="spinner"></div></div>';
  try {
    const response = await api("/api/portal/admin/finance?days=30&refresh=1");
    render(response.finance || {});
  } catch (error) {
    if (opts.quiet) return;
    host.innerHTML = '<div class="card err">' + esc(error && error.message ? error.message : "Could not load finance tracker.") + '<div style="margin-top:10px"><button id="f-retry" class="btn ghost sm">Retry</button></div></div>';
    $("f-retry").addEventListener("click", loadFinance);
  }
}
