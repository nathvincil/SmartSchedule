// Fasti partner & admin portal — Google sign-in → the live /api/portal endpoints.
// No build step: loaded as a module by portal.html. Firebase web config below is
// public by design (security is enforced server-side via verified ID tokens + the
// PORTAL_ADMIN_EMAILS allow-list).
import { initializeApp } from "https://www.gstatic.com/firebasejs/12.15.0/firebase-app.js";
import {
  getAuth, GoogleAuthProvider, signInWithCredential, signOut, onAuthStateChanged,
  setPersistence, browserLocalPersistence,
} from "https://www.gstatic.com/firebasejs/12.15.0/firebase-auth.js";

const PROD_API_BASE = "https://smartschedule-api-896231089376.us-central1.run.app";
const API_BASE = ["localhost", "127.0.0.1", "::1"].includes(location.hostname) ? "http://localhost:8787" : PROD_API_BASE;
const GOOGLE_CLIENT_ID = "896231089376-kbu7qoocgfc2m2ugvb9e64oh7spdp7gh.apps.googleusercontent.com";
const DEFAULT_AUTH_DOMAIN = "ai-studio-applet-webapp-b5618.firebaseapp.com";
const firebaseConfig = {
  apiKey: "AIzaSyDcj3SE1KFdk_L9bkRLDcnhnuAugleGYFY",
  authDomain: DEFAULT_AUTH_DOMAIN,
  projectId: "ai-studio-applet-webapp-b5618",
  storageBucket: "ai-studio-applet-webapp-b5618.firebasestorage.app",
  messagingSenderId: "896231089376",
  appId: "1:896231089376:web:42bee18ffdac8efe285c85",
};

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
auth.languageCode = "en";
setPersistence(auth, browserLocalPersistence).catch(() => {});

const requestedRole = new URLSearchParams(location.search).get("role") === "admin" ? "admin" : "partner";
document.title = requestedRole === "admin" ? "Fasti Admin Dashboard" : "Fasti Partner Dashboard";
document.getElementById(`role-${requestedRole}`)?.classList.add("active");
document.getElementById("portal-title").textContent = requestedRole === "admin" ? "Admin dashboard" : "Partner dashboard";
document.getElementById("portal-subtitle").textContent = requestedRole === "admin"
  ? "Manage partners, review channel performance, and turn customer feedback into clear priorities."
  : "View referrals, conversions, commission tier, earnings, payouts, and partner assets.";

// ── tiny DOM helpers ──────────────────────────────────────────────────────────
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const money = (n) => `$${(Number(n) || 0).toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
const num = (n) => (Number(n) || 0).toLocaleString();
const show = (id) => $(id).classList.remove("hidden");
const hide = (id) => $(id).classList.add("hidden");
const views = ["view-signin", "view-loading", "view-noaccess", "view-dash"];
const showView = (id) => views.forEach((v) => $(v).classList.toggle("hidden", v !== id));

let session = null; // { email, displayName, role, isAdmin, hasAccess, profile }
let analyticsRefreshTimer = null;
let analyticsBuildFilter = (() => {
  try {
    return localStorage.getItem("fasti-analytics-build-filter") || "";
  } catch {
    return "";
  }
})();
let aiInFlight = false; // suppress the quiet auto-refresh mid AI question so it isn't wiped

// Localhost-only preview: ?mockdash=1 renders the dashboard from a local
// fixture (scripts/portal-mock-fixture.ts) without Google sign-in. Inert in
// production — the hostname gate never matches.
const MOCK_DASH = ["localhost", "127.0.0.1", "::1"].includes(location.hostname)
  && new URLSearchParams(location.search).has("mockdash");

async function mockApi(path) {
  if (path.startsWith("/api/portal/admin/analytics/ask")) {
    return {
      ok: true,
      answer: "Mock preview answer: the highest-leverage move is to fix the largest activation leak first, then re-check Week-1 return and production revenue after a full cohort matures. In live mode this answer is generated from the real dashboard JSON.",
    };
  }
  if (path.startsWith("/api/portal/admin/analytics")) {
    // One pre-built fixture per segment (npm run portal:fixture) so the preview
    // toggle re-fetches faithful data, matching the real server's behavior.
    const seg = new URLSearchParams(path.split("?")[1] || "").get("segment") || "real";
    const file = seg === "sandbox" ? "/portal-fixture.sandbox.mock.json" : seg === "all" ? "/portal-fixture.all.mock.json" : "/portal-fixture.mock.json";
    const res = await fetch(file);
    if (!res.ok) throw new Error("Fixture missing — run: npm run portal:fixture");
    return { dashboard: await res.json() };
  }
  if (path === "/api/portal/dashboard") return { dashboard: { overview: {}, payouts: {}, profile: {}, milestones: {}, revenue: { recent: [] } } };
  if (path === "/api/portal/admin/partners") return { partners: [], summary: { total: 0, active: 0, admins: 0, pending: 0, confirmed: 0 } };
  if (path.startsWith("/api/portal/admin/feedback")) return { entries: [], count: 0 };
  throw new Error("Not available in mock preview");
}

async function api(path, opts = {}) {
  if (MOCK_DASH) return mockApi(path);
  const user = auth.currentUser;
  if (!user) throw new Error("Not signed in");
  const token = await user.getIdToken();
  const res = await fetch(`${API_BASE}${path}`, {
    ...opts,
    headers: { Authorization: `Bearer ${token}`, ...(opts.body ? { "Content-Type": "application/json" } : {}), ...(opts.headers || {}) },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || `Request failed (${res.status})`);
  return data;
}

// ── auth ─────────────────────────────────────────────────────────────────────
function authMessage(error) {
  if (error?.code === "auth/unauthorized-domain") {
    return "This domain is not authorized in Firebase Auth yet. Add getfasti.com and www.getfasti.com under Authentication -> Settings -> Authorized domains.";
  }
  if (error?.code === "auth/account-exists-with-different-credential") {
    return "This Google account is already linked with another sign-in method. Try that method first, then link Google from the portal.";
  }
  return error?.message || "Sign-in failed. Please try again.";
}

let googleIdentityPromise = null;
function loadGoogleIdentity() {
  if (window.google?.accounts?.id) return Promise.resolve(window.google);
  if (googleIdentityPromise) return googleIdentityPromise;
  googleIdentityPromise = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.defer = true;
    script.onload = () => window.google?.accounts?.id ? resolve(window.google) : reject(new Error("Google sign-in did not initialize."));
    script.onerror = () => reject(new Error("Google sign-in could not be loaded. Check your connection and try again."));
    document.head.appendChild(script);
  });
  return googleIdentityPromise;
}

async function finishGoogleSignIn(response) {
  $("signin-err").textContent = "";
  try {
    if (!response?.credential) throw new Error("Google did not return a sign-in credential.");
    const credential = GoogleAuthProvider.credential(response.credential);
    await signInWithCredential(auth, credential);
  } catch (e) {
    $("signin-err").textContent = authMessage(e);
    show("signin");
  }
}

async function renderGoogleButton() {
  $("signin-err").textContent = "";
  try {
    const google = await loadGoogleIdentity();
    $("google-signin").innerHTML = "";
    google.accounts.id.initialize({
      client_id: GOOGLE_CLIENT_ID,
      callback: finishGoogleSignIn,
      auto_select: false,
      cancel_on_tap_outside: true,
    });
    google.accounts.id.renderButton($("google-signin"), {
      type: "standard",
      theme: "filled_black",
      size: "large",
      text: "signin_with",
      shape: "pill",
      logo_alignment: "left",
      width: 260,
    });
    hide("signin");
  } catch (e) {
    $("signin-err").textContent = authMessage(e);
    show("signin");
  }
}

$("signin").addEventListener("click", renderGoogleButton);
$("signout").addEventListener("click", () => signOut(auth));
if (!MOCK_DASH) renderGoogleButton();

if (MOCK_DASH) {
  session = { email: "dev@localhost", displayName: "Dev preview", role: "admin", isAdmin: true, hasAccess: true };
  $("who-name").textContent = "dev@localhost (mock)";
  show("who");
  renderDashboard();
}

onAuthStateChanged(auth, async (user) => {
  if (MOCK_DASH) return;
  if (!user) {
    session = null;
    stopAnalyticsAutoRefresh();
    hide("who");
    showView("view-signin");
    return;
  }
  $("who-name").textContent = user.email || "";
  show("who");
  showView("view-loading");
  try {
    const res = await api("/api/portal/session");
    session = res.user;
    if (!session?.hasAccess) {
      $("noaccess-msg").textContent = `You're signed in as ${session?.email || user.email}, but this account isn't a Fasti partner or admin yet.`;
      showView("view-noaccess");
      return;
    }
    renderDashboard();
  } catch (e) {
    $("noaccess-msg").textContent = e?.message || "Could not load your portal session.";
    showView("view-noaccess");
  }
});

// ── dashboard shell + tabs ─────────────────────────────────────────────────────
function renderDashboard() {
  const tabs = [{ id: "overview", label: "Overview" }];
  if (session.isAdmin && requestedRole === "admin") tabs.push({ id: "partners", label: "Partners" }, { id: "analytics", label: "Analytics" }, { id: "feedback", label: "Feedback" });
  $("tabs").innerHTML = tabs.map((t, i) => `<div class="tab${i === 0 ? " active" : ""}" data-tab="${t.id}">${t.label}</div>`).join("");
  $("tabs").querySelectorAll(".tab").forEach((el) => el.addEventListener("click", () => switchTab(el.dataset.tab)));
  showView("view-dash");
  loadOverview();
}

function switchTab(id) {
  $("tabs").querySelectorAll(".tab").forEach((el) => el.classList.toggle("active", el.dataset.tab === id));
  ["overview", "partners", "analytics", "feedback"].forEach((t) => $(`tab-${t}`).classList.toggle("hidden", t !== id));
  if (id !== "analytics") stopAnalyticsAutoRefresh();
  if (id === "overview") loadOverview();
  if (id === "partners") loadPartners();
  if (id === "analytics") loadAnalytics();
  if (id === "feedback") loadFeedback();
}

// ── overview (partner dashboard) ───────────────────────────────────────────────
async function loadOverview() {
  const host = $("tab-overview");
  host.innerHTML = `<div class="card"><div class="spinner"></div></div>`;
  try {
    const { dashboard } = await api("/api/portal/dashboard");
    const m = dashboard.overview || {};
    const p = dashboard.payouts || {};
    const prof = dashboard.profile || {};
    const ms = dashboard.milestones || {};
    const recent = dashboard.revenue?.recent || [];
    host.innerHTML = `
      <div class="card" style="margin-bottom:14px">
        <div class="row" style="justify-content:space-between">
          <div><h2 style="margin:0">${esc(prof.displayName || session.displayName || session.email)}</h2>
            <div class="muted" style="font-size:13px">${esc(prof.currentTier || "Starter")} partner · ${esc(String(prof.commissionRate || ms.commissionRate || 0))}% for ${esc(String(prof.commissionMonths || ms.commissionMonths || 0))} months</div></div>
          <span class="pill ${esc(prof.status || "active")}">${esc(prof.status || "active")}</span>
        </div>
        ${ms.nextTier ? `<div class="muted" style="margin-top:10px;font-size:13px">${num(ms.nextTierDelta)} more paid subscribers to reach <strong style="color:var(--text)">${esc(ms.nextTier)}</strong>.</div>` : ""}
      </div>
      <div class="grid cols" style="margin-bottom:14px">
        ${stat(num(m.clicks30d), "Clicks · 30d")}
        ${stat(num(m.signups30d), "Signups · 30d")}
        ${stat(num(m.paid30d), "Paid · 30d")}
        ${stat(money(m.attributedMrr), "Attributed MRR")}
      </div>
      <div class="card">
        <h2>Payouts</h2>
        <div class="grid cols">
          ${stat(money(p.estimatedNext), "Estimated next")}
          ${stat(money(p.pending), "Pending")}
          ${stat(money(p.confirmed), "Confirmed")}
          ${stat(money(p.paidOut), "Paid out")}
        </div>
      </div>
      <div class="card" style="margin-top:14px">
        <h2>Attributed payments</h2>
        ${recent.length ? `<table>
          <thead><tr><th>Date</th><th>Product</th><th>Net</th><th>Your share</th><th>Status</th></tr></thead>
          <tbody>${recent.map((row) => `<tr>
            <td>${esc(row.purchasedAt ? new Date(row.purchasedAt).toLocaleDateString() : "—")}</td>
            <td>${esc(row.productId || "—")}<div class="muted" style="font-size:11.5px">${esc(row.eventType || "")} · ${esc(row.store || "")}</div></td>
            <td>${money(row.netRevenue)}</td>
            <td>${money(row.shareAmount)}</td>
            <td><span class="pill ${esc(row.status || "pending")}">${esc(row.status || "pending")}</span></td>
          </tr>`).join("")}</tbody>
        </table>` : `<p class="muted">No attributed payments yet. Share your referral link/code, then paid RevenueCat events will appear here automatically.</p>`}
      </div>`;
  } catch (e) {
    host.innerHTML = `<div class="card err">${esc(e?.message || "Could not load dashboard.")}</div>`;
  }
}
const stat = (n, l) => `<div class="stat"><div class="n">${n}</div><div class="l">${esc(l)}</div></div>`;

// ── admin: partners ─────────────────────────────────────────────────────────────
async function loadPartners() {
  const host = $("tab-partners");
  host.innerHTML = `<div class="card"><div class="spinner"></div></div>`;
  try {
    const { partners, summary } = await api("/api/portal/admin/partners");
    host.innerHTML = `
      <div class="grid cols" style="margin-bottom:14px">
        ${stat(num(summary.total), "Partners")}${stat(num(summary.active), "Active")}${stat(num(summary.admins), "Admins")}${stat(money(summary.pending), "Pending share")}${stat(money(summary.confirmed), "Confirmed share")}
      </div>
      <div class="card" style="margin-bottom:14px">
        <h2>Add / update a partner</h2>
        <div class="row">
          <input id="p-email" placeholder="email *" style="min-width:220px" />
          <input id="p-name" placeholder="display name" />
          <select id="p-role"><option value="partner">partner</option><option value="admin">admin</option></select>
          <select id="p-status"><option value="active">active</option><option value="pending">pending</option><option value="inactive">inactive</option></select>
          <input id="p-rate" type="number" placeholder="rate %" style="width:90px" />
          <input id="p-months" type="number" placeholder="months" style="width:90px" />
          <button id="p-save" class="btn sm">Save</button>
        </div>
        <p id="p-msg" class="muted" style="font-size:12.5px;margin:8px 0 0"></p>
      </div>
      <div class="card">
        <table>
          <thead><tr><th>Partner</th><th>Role</th><th>Status</th><th>Tier</th><th>Paid 30d</th><th>MRR</th><th>Pending</th><th>Confirmed</th></tr></thead>
          <tbody>${partners.map((p) => `<tr>
            <td><strong>${esc(p.displayName || p.email)}</strong><div class="muted" style="font-size:11.5px">${esc(p.email)}</div></td>
            <td>${p.role === "admin" ? '<span class="pill admin">admin</span>' : "partner"}</td>
            <td><span class="pill ${esc(p.status || "active")}">${esc(p.status || "active")}</span></td>
            <td>${esc(p.currentTier || "—")}</td>
            <td>${num(p.metrics?.paid30d)}</td>
            <td>${money(p.metrics?.attributedMrr)}</td>
            <td>${money(p.payouts?.pending)}</td>
            <td>${money(p.payouts?.confirmed)}</td>
          </tr>`).join("") || `<tr><td colspan="8" class="muted">No partners yet.</td></tr>`}</tbody>
        </table>
      </div>`;
    $("p-save").addEventListener("click", savePartner);
    host.querySelectorAll("tbody tr").forEach((tr, i) => {
      const p = partners[i];
      if (p) tr.style.cursor = "pointer", tr.addEventListener("click", () => fillPartner(p));
    });
  } catch (e) {
    host.innerHTML = `<div class="card err">${esc(e?.message || "Could not load partners.")}</div>`;
  }
}
function fillPartner(p) {
  $("p-email").value = p.email || ""; $("p-name").value = p.displayName || "";
  $("p-role").value = p.role || "partner"; $("p-status").value = p.status || "active";
  $("p-rate").value = p.commissionRate || ""; $("p-months").value = p.commissionMonths || "";
}
async function savePartner() {
  const email = $("p-email").value.trim();
  if (!email) { $("p-msg").textContent = "Email is required."; return; }
  $("p-save").disabled = true; $("p-msg").textContent = "Saving…";
  try {
    await api("/api/portal/admin/partners", { method: "POST", body: JSON.stringify({
      email, displayName: $("p-name").value.trim(), role: $("p-role").value, status: $("p-status").value,
      commissionRate: Number($("p-rate").value) || 0, commissionMonths: Number($("p-months").value) || 0,
    }) });
    $("p-msg").textContent = "Saved."; loadPartners();
  } catch (e) {
    $("p-msg").textContent = e?.message || "Save failed.";
  } finally {
    $("p-save").disabled = false;
  }
}

// ── admin: product analytics ──────────────────────────────────────────────────
function bars(items = []) {
  const max = Math.max(1, ...items.map((item) => Number(item.count) || 0));
  return `<div class="bar-list">${items.map((item) => {
    const width = Math.max(3, Math.round(((Number(item.count) || 0) / max) * 100));
    return `<div class="bar-row">
      <div class="bar-label" title="${esc(item.label)}">${esc(item.label)}</div>
      <div class="bar-track"><div class="bar-fill" style="width:${width}%"></div></div>
      <div class="muted" style="text-align:right">${num(item.count)}</div>
    </div>`;
  }).join("") || `<div class="empty">No data yet.</div>`}</div>`;
}

// ── decision-layer renderers ─────────────────────────────────────────────────
// One rate formatter for the whole page: counts first, percentage only when the
// server shipped one (it withholds rates below each sample-size gate).
function fmtRate(rate) {
  if (!rate) return "—";
  const base = `${num(rate.num)}<span class="muted">/${num(rate.den)}</span>`;
  if (rate.rate != null) return `${base} <strong>(${rate.rate}%)</strong>`;
  return `${base} <span class="nbadge" title="Below the sample-size gate — percentage withheld on purpose">small n</span>`;
}

function deltaChip(metric, label = "vs previous window") {
  if (!metric || metric.deltaAbs == null) {
    return `<span class="delta flat" title="Not enough history for a fair comparison">Δ —</span>`;
  }
  const cls = metric.deltaAbs > 0 ? "up" : metric.deltaAbs < 0 ? "down" : "flat";
  const arrow = metric.deltaAbs > 0 ? "▲" : metric.deltaAbs < 0 ? "▼" : "·";
  const pct = metric.deltaPct != null ? ` (${metric.deltaPct > 0 ? "+" : ""}${metric.deltaPct}%)` : "";
  return `<span class="delta ${cls}" title="${esc(label)} (complete days only)">${arrow} ${metric.deltaAbs > 0 ? "+" : ""}${num(metric.deltaAbs)}${pct}</span>`;
}

function verdictTile(main, label, sub = "", chip = "") {
  return `<div class="stat kpi">
    <div class="n">${main}</div>
    <div class="l">${esc(label)}</div>
    ${sub ? `<div class="kpi-sub">${sub}</div>` : ""}
    ${chip ? `<div class="kpi-chip">${chip}</div>` : ""}
  </div>`;
}

function dashboardBuildFilterValue(dashboard, fallback = "") {
  const filter = dashboard?.versionFilter || {};
  if (filter.minBuild != null) return `min:${filter.minBuild}`;
  if (filter.appVersion) return filter.appVersion;
  return fallback || "";
}

function buildFilterOptions(dashboard, selected) {
  const cohorts = dashboard?.versionCohorts || [];
  const buildNumbers = [...new Set([
    37,
    36,
    35,
    33,
    32,
    31,
    ...cohorts.map((cohort) => cohort.build).filter((build) => Number.isFinite(build)),
  ])].sort((a, b) => b - a);
  const options = [`<option value=""${!selected ? " selected" : ""}>All builds</option>`];
  for (const build of buildNumbers) {
    const cohort = cohorts.find((row) => row.build === build);
    const label = cohort ? `Build ${build}+ · ${num(cohort.users)} users` : `Build ${build}+`;
    options.push(`<option value="min:${build}"${selected === `min:${build}` ? " selected" : ""}>${esc(label)}</option>`);
  }
  for (const cohort of cohorts.filter((row) => row.build == null && row.label && row.label !== "unknown")) {
    options.push(`<option value="${esc(cohort.label)}"${selected === cohort.label ? " selected" : ""}>${esc(cohort.label)} · ${num(cohort.users)} users</option>`);
  }
  return options.join("");
}

function alertsHtml(alerts = []) {
  if (!alerts.length) return "";
  return `<div class="card" style="margin-bottom:14px;padding:12px 16px">
    ${alerts.map((alert) => `<div class="alert-row">
      <span class="alert-dot ${esc(alert.severity)}" title="${esc(alert.code)}"></span>
      <span>${esc(alert.text)}</span>
    </div>`).join("")}
  </div>`;
}

function moneyBand(revenue) {
  if (!revenue) return "";
  const bti = revenue.byTierInterval || {};
  const subRow = (row) => `<div class="sub-row ${row.status === "cancelled_active" ? "sub-cancel" : ""}">
    <span class="pill ${row.status === "cancelled_active" ? "void" : row.status === "active" ? "active" : "pending"}">${esc(row.status.replace(/_/g, " "))}</span>
    <strong style="text-transform:capitalize">${esc(row.tier)}</strong>
    <span class="muted">${esc(row.interval)} · ${esc(row.store)}</span>
    <span class="muted">${row.expiresAt ? `until ${esc(new Date(row.expiresAt).toLocaleDateString())}` : "no expiry recorded"}${row.daysLeft != null ? ` (${num(row.daysLeft)}d)` : ""}</span>
  </div>`;
  const zero = revenue.productionActive === 0;
  return `<div class="card" style="margin-bottom:14px">
    <div class="row" style="justify-content:space-between;align-items:flex-start">
      <h2 style="margin:0">Money — production truth</h2>
      <span class="pill" title="From RevenueCat entitlements. TestFlight sandbox is never counted as revenue.">entitlements</span>
    </div>
    ${zero ? `<p class="muted" style="margin:10px 0 4px"><strong style="color:var(--warn)">No production subscribers yet</strong> — every purchase below is TestFlight sandbox${revenue.sandboxActive ? ` (${num(revenue.sandboxActive)} active sandbox sub${revenue.sandboxActive === 1 ? "" : "s"})` : ""}. The real starting line is CA$0.</p>` : `
    <div class="grid cols" style="margin-top:12px">
      ${verdictTile(`CA$${num(revenue.estMrr)}`, "Est. MRR (list price)", `${num(revenue.productionActive)} payer${revenue.productionActive === 1 ? "" : "s"} · ${num(revenue.payersPlus)} Plus / ${num(revenue.payersPro)} Pro`, revenue.sandboxActive ? `<span class="nbadge amber">+${num(revenue.sandboxActive)} sandbox — not revenue</span>` : "")}
      ${verdictTile(num(revenue.newProduction), "New subs · window", revenue.churnedProduction ? `${num(revenue.churnedProduction)} churned` : "0 churned")}
      ${verdictTile(`${num(bti.plusMonthly || 0)}/${num(bti.plusYearly || 0)}`, "Plus mo/yr", `Pro: ${num(bti.proMonthly || 0)}/${num(bti.proYearly || 0)}`)}
      ${verdictTile(revenue.nextRenewal ? esc(new Date(revenue.nextRenewal.at).toLocaleDateString()) : "—", "Next renewal", revenue.nextRenewal?.amount != null ? `CA$${num(revenue.nextRenewal.amount)} · ${esc(revenue.nextRenewal.tier)}` : "")}
    </div>`}
    ${revenue.cancelledActive?.length ? `<div style="margin-top:12px">${revenue.cancelledActive.map(subRow).join("")}</div>` : ""}
    ${revenue.subs?.length && !zero ? `<details style="margin-top:10px"><summary class="muted">All production subscriptions (${num(revenue.subs.length)})</summary><div style="margin-top:8px">${revenue.subs.map(subRow).join("")}</div></details>` : ""}
    ${revenue.sandboxSubs?.length ? `<details style="margin-top:6px"><summary class="muted">Sandbox / TestFlight (${num(revenue.sandboxSubs.length)}) — not revenue</summary><div style="margin-top:8px">${revenue.sandboxSubs.map(subRow).join("")}</div></details>` : ""}
    ${revenue.unknownExpiry ? `<div class="muted" style="font-size:12px;margin-top:8px">${num(revenue.unknownExpiry)} production row(s) have no usable expiry — excluded from MRR rather than guessed.</div>` : ""}
    ${revenue.partnerNetRevenue ? `<div class="muted" style="font-size:12px;margin-top:6px">Partner-attributed net revenue in window: ${money(revenue.partnerNetRevenue)}.</div>` : ""}
    <div class="muted" style="font-size:11.5px;margin-top:8px">${(revenue.notes || []).map(esc).join(" · ")}</div>
  </div>`;
}

function funnelHtml(steps = [], { unitLabel = "users" } = {}) {
  const max = Math.max(1, steps[0]?.num ?? steps[0]?.users ?? 0);
  return `<div class="fun-wrap">${steps.map((step, i) => {
    const value = step.num ?? step.users ?? 0;
    const width = Math.max(4, Math.round((value / max) * 100));
    const rateChip = i > 0 && step.den != null
      ? `<div class="fun-rate">${fmtRate(step)}${step.leak ? ` <span class="leak-tag" title="Largest absolute drop in the funnel">biggest leak</span>` : ""}</div>`
      : "";
    return `${rateChip}<div class="fun-row">
      <div class="fun-label">${esc(step.label)}</div>
      <div class="fun-track"><div class="fun-fill" style="width:${width}%"></div><span class="fun-count">${num(value)} ${esc(unitLabel)}</span></div>
    </div>`;
  }).join("")}</div>`;
}

function activationCard(activation, verdict) {
  if (!activation) return "";
  const steps = (activation.steps || []).map((step) => ({ ...step }));
  let leakKey = "";
  let biggest = 0;
  for (const step of steps.slice(1)) {
    const drop = step.den - step.num;
    if (drop > biggest) { biggest = drop; leakKey = step.key; }
  }
  for (const step of steps) step.leak = step.key === leakKey && biggest > 0;
  return `<div class="card" style="margin-bottom:14px">
    <div class="row" style="justify-content:space-between">
      <h2 style="margin:0">Activation — observed app use → value → return</h2>
      <span class="muted" style="font-size:12px">${activation.medianTtvMin != null ? `median time to first value: ${num(activation.medianTtvMin)} min` : "time to value: needs ≥3 activated users"}</span>
    </div>
    ${funnelHtml(steps)}
    ${activation.valueMix?.length ? `<div class="mini-block" style="margin-top:10px"><div class="mini-title">First value mix</div>
      ${activation.valueMix.map((row) => `<div class="row" style="justify-content:space-between;font-size:12.5px"><span>${esc(row.label)}</span><strong>${num(row.users)}</strong></div>`).join("")}
    </div>` : ""}
    ${verdict?.w1Return ? `<div class="muted" style="font-size:12.5px;margin-top:8px">Week-1 return (all eligible new users): ${fmtRate(verdict.w1Return)}</div>` : ""}
    ${activation.stuckUsers?.length ? `<details style="margin-top:10px"><summary class="muted">Stuck users — your interview list (${num(activation.stuckUsers.length)})</summary>
      <div style="margin-top:8px">${activation.stuckUsers.map((user) => `<div class="sub-row">
        <span class="pill pending">${user.kind === "import_stuck" ? "import stuck" : "no first value"}</span>
        <strong>${esc(user.email || user.id)}</strong>
        <span class="muted">last seen ${esc(new Date(user.lastSeen).toLocaleDateString())}</span>
      </div>`).join("")}</div>
    </details>` : ""}
  </div>`;
}

function paywallCard(paywall, revenue, latestErrors = []) {
  if (!paywall) return "";
  const steps = (paywall.steps || []).map((step, i) => {
    const rate = (paywall.rates || [])[i - 1];
    return { label: step.label, num: step.users, users: step.users, den: rate?.den, rate: rate?.rate, insufficientN: rate?.insufficientN };
  });
  const fr = paywall.frictions || {};
  const production = revenue ? revenue.newProduction : null;
  return `<div class="card" style="margin-bottom:14px">
    <div class="row" style="justify-content:space-between">
      <h2 style="margin:0">Paywall funnel</h2>
      <span class="nbadge amber" title="paywall_purchase_success events fire in TestFlight sandbox too — production truth is the Money section">includes sandbox</span>
    </div>
    <div class="split" style="grid-template-columns:minmax(0,1.3fr) minmax(220px,.7fr)">
      <div>${funnelHtml(steps)}</div>
      <div>
        <div class="mini-block"><div class="mini-title">Plan mix (attempts)</div>
          ${(paywall.planMix || []).map((mix) => `<div class="row" style="justify-content:space-between;font-size:12.5px"><span style="text-transform:capitalize">${esc(mix.plan)} · ${esc(mix.interval)}</span><strong>${num(mix.users)}</strong></div>`).join("") || `<div class="empty" style="padding:6px 0">No attempts yet.</div>`}
          ${paywall.yearlySwitchCount ? `<div class="muted" style="font-size:12px;margin-top:4px">${num(paywall.yearlySwitchCount)} monthly→yearly switch(es)</div>` : ""}
        </div>
        <div class="mini-block"><div class="mini-title">Friction</div>
          <div class="row" style="justify-content:space-between;font-size:12.5px"><span>Skipped</span><strong>${fmtRate(paywall.skip)}</strong></div>
          <div class="row" style="justify-content:space-between;font-size:12.5px"><span>User cancelled</span><strong>${num(fr.cancelledUsers || 0)}</strong></div>
          <div class="row" style="justify-content:space-between;font-size:12.5px"><span>Restore found nothing</span><strong>${num(fr.restoreEmptyUsers || 0)}</strong></div>
          <div class="row" style="justify-content:space-between;font-size:12.5px"><span>Hit errors</span><strong>${num(fr.errorUsers || 0)}</strong></div>
          ${(fr.topErrorCodes || []).map((code) => `<div class="muted" style="font-size:11.5px">· ${esc(code.code)} ×${num(code.count)}</div>`).join("")}
        </div>
      </div>
    </div>
    ${production != null ? `<div class="muted" style="font-size:12px;margin-top:8px;border-top:1px solid var(--card-border);padding-top:8px">${num(paywall.successEventCount)} success event(s) in this window vs <strong>${num(production)}</strong> production purchase(s) in RevenueCat — treat the difference as TestFlight sandbox.</div>` : ""}
    ${latestErrors.length ? `<details style="margin-top:8px"><summary class="muted">Latest paywall errors (${num(latestErrors.length)})</summary><div style="overflow:auto;margin-top:8px">${paywallErrorsTable(latestErrors)}</div></details>` : ""}
  </div>`;
}

const FLAG_LABEL = { payer_quiet: "payer quiet", faded: "faded", never_activated: "never activated", import_stuck: "import stuck" };
function atRiskCard(rows = [], users = []) {
  const table = usersTable(users);
  return `<div class="card" style="margin-bottom:14px">
    <h2>Talk to these users</h2>
    ${rows.length ? rows.map((row) => `<div class="sub-row">
      <span class="flag-chip ${esc(row.flag)}">${esc(FLAG_LABEL[row.flag] || row.flag)}</span>
      <strong>${esc(row.email || row.id)}</strong>
      ${envBadge(row.environment)}
      <span class="muted">${esc(row.note)}</span>
      <span class="muted">last seen ${esc(new Date(row.lastSeen).toLocaleDateString())}${row.topFeature ? ` · ${esc(row.topFeature)}` : ""}</span>
    </div>`).join("") : `<div class="empty">No one at risk — go find more users.</div>`}
    <details style="margin-top:10px"><summary class="muted">Users in this segment (${num(Math.min(users.length, 60))}${users.length > 60 ? "+" : ""} shown)</summary><div style="overflow:auto;margin-top:8px">${table}</div></details>
  </div>`;
}

const ENV_BADGE = { sandbox: { label: "sandbox", cls: "amber" }, production: { label: "real", cls: "good" } };
function envBadge(env) {
  const meta = ENV_BADGE[env];
  return meta ? `<span class="nbadge ${meta.cls}" title="Classified from RevenueCat environment, build tag, or debug login">${meta.label}</span>` : "";
}

function usersTable(users = []) {
  if (!users.length) return `<div class="empty">No users tracked yet.</div>`;
  const shown = users.slice(0, 60);
  return `<table>
    <thead><tr><th>User</th><th>Tier</th><th>Type</th><th>Last seen</th><th>Sessions</th><th>Events</th><th>Top feature</th><th>Where</th><th>Platform</th></tr></thead>
    <tbody>${shown.map((user) => `<tr>
      <td><strong>${esc(user.email || "Anonymous")}</strong><div class="muted" style="font-size:11.5px">${esc(user.anonymous ? user.id : "signed in")}</div></td>
      <td>${user.tier && user.tier !== "free" ? `<span class="pill active">${esc(user.tier)}</span>` : `<span class="muted">free</span>`}</td>
      <td>${envBadge(user.environment) || `<span class="muted">unknown</span>`}</td>
      <td>${user.lastSeen ? esc(new Date(user.lastSeen).toLocaleDateString()) : "—"}</td>
      <td>${num(user.sessions)}</td>
      <td>${num(user.events)}</td>
      <td>${esc(user.topFeature || "—")}</td>
      <td>${esc([user.country, user.timezone].filter(Boolean).join(" · ") || "—")}</td>
      <td>${esc(user.platform || "—")}</td>
    </tr>`).join("")}</tbody>
  </table>`;
}

function scheduleUploadsCard(summary = {}) {
  const uploaders = summary.uploaders || [];
  const identified = uploaders.filter((row) => row.signedIn);
  const anonymous = uploaders.filter((row) => !row.signedIn);
  const uploaderLabel = (row) => {
    if (row.email) return esc(row.email);
    if (row.signedIn) return "Signed-in account";
    const shortId = String(row.id || "").split(":").at(-1)?.slice(-10) || "unknown";
    return `Anonymous · ${esc(shortId)}`;
  };
  return `<div class="card" style="margin-bottom:14px">
    <div class="row" style="justify-content:space-between;align-items:flex-start">
      <div>
        <h2 style="margin:0">Schedule uploads</h2>
        <div class="muted" style="font-size:12.5px;margin-top:4px">Server-verified at upload receipt. Retries of the same durable job count once.</div>
      </div>
      <span class="nbadge good">${num(summary.uniqueUploaders || 0)} distinct uploader${summary.uniqueUploaders === 1 ? "" : "s"}</span>
    </div>
    <div class="grid cols" style="margin:12px 0">
      ${verdictTile(num(summary.uploads || 0), "Uploads received", `${num(summary.completed || 0)} completed · ${num(summary.failed || 0)} failed`)}
      ${verdictTile(num(summary.identifiedUploaders || 0), "Signed-in uploaders", "verified accounts")}
      ${verdictTile(num(summary.anonymousUploaders || 0), "Anonymous uploaders", "kept separate")}
      ${verdictTile(num(summary.processing || 0), "Still processing", "current server state")}
    </div>
    <div class="split" style="grid-template-columns:minmax(0,1.25fr) minmax(220px,.75fr)">
      <div style="overflow:auto">
        <table>
          <thead><tr><th>Uploader</th><th>Uploads</th><th>Completed</th><th>Last upload</th><th>Mode</th><th>Platform</th></tr></thead>
          <tbody>${identified.map((row) => `<tr>
            <td><strong>${uploaderLabel(row)}</strong>${!row.email ? `<div class="muted" style="font-size:11.5px">${esc(String(row.id || "").slice(-14))}</div>` : ""}</td>
            <td>${num(row.uploads)}</td>
            <td>${num(row.completed)}${row.failed ? ` <span class="nbadge amber">${num(row.failed)} failed</span>` : ""}</td>
            <td>${row.lastUpload ? esc(new Date(row.lastUpload).toLocaleString()) : "—"}</td>
            <td>${esc((row.modes || []).join(", ") || "schedule")}</td>
            <td>${esc(row.platform || "unknown")}</td>
          </tr>`).join("") || `<tr><td colspan="6" class="empty">No signed-in schedule uploads in this range.</td></tr>`}</tbody>
        </table>
      </div>
      <div>
        <div class="mini-block">
          <div class="mini-title">Upload type</div>
          ${bars(summary.byMode || [])}
        </div>
        <div class="mini-block">
          <div class="mini-title">Source</div>
          ${bars(summary.bySource || [])}
        </div>
        ${anonymous.length ? `<details style="margin-top:8px"><summary class="muted">Anonymous uploaders (${num(anonymous.length)})</summary>
          <div class="muted" style="font-size:11.5px;margin-top:6px">These are install/IP identities, not claimed individual people.</div>
        </details>` : ""}
      </div>
    </div>
  </div>`;
}

function weeklyRetentionCell(point) {
  if (!point?.mature) return `<span class="ret-cell ret-pending">·</span>`;
  if (point.rate == null) return `<span class="ret-cell ret-pending" title="Cohort under 5 users — counts only">${num(point.users)} back</span>`;
  const cls = point.rate >= 35 ? "ret-strong" : point.rate >= 15 ? "ret-mid" : "ret-low";
  return `<span class="ret-cell ${cls}">${num(point.rate)}%</span><div class="muted" style="font-size:11px">${num(point.users)} back</div>`;
}

function engagementCard(dashboard) {
  const weekly = dashboard.retentionWeekly || { cohorts: [] };
  const tierUsage = dashboard.tierUsage || [];
  const families = tierUsage[0]?.families?.map((family) => family.family) || [];
  return `<div class="card" style="margin-bottom:14px">
    <div class="row" style="justify-content:space-between">
      <h2 style="margin:0">Retention &amp; engagement</h2>
      <span class="muted" style="font-size:12px">WAU ${num(dashboard.verdict?.wau?.current || 0)} ${deltaChip(dashboard.verdict?.wau, "vs prior 7 days")}</span>
    </div>
    ${lineChart(dashboard.series || [])}
    <div style="overflow:auto;margin-top:12px">
      <table class="retention-table">
        <thead><tr><th>Week cohort</th><th>New</th><th>D1</th><th>D7</th><th>D14</th><th>D30</th></tr></thead>
        <tbody>${(weekly.cohorts || []).map((cohort) => `<tr>
          <td><strong>${esc(cohort.weekStart)}</strong></td>
          <td>${num(cohort.users)}</td>
          <td>${weeklyRetentionCell(cohort.d1)}</td>
          <td>${weeklyRetentionCell(cohort.d7)}</td>
          <td>${weeklyRetentionCell(cohort.d14)}</td>
          <td>${weeklyRetentionCell(cohort.d30)}</td>
        </tr>`).join("") || `<tr><td colspan="6" class="empty">No cohorts yet.</td></tr>`}</tbody>
      </table>
      <div class="muted" style="font-size:11.5px;margin-top:6px">${esc(weekly.note || "")}</div>
    </div>
    <div style="overflow:auto;margin-top:14px">
      <table>
        <thead><tr><th>Feature adoption</th>${tierUsage.map((tier) => `<th>${esc(tier.tier)} (${num(tier.total)})</th>`).join("")}</tr></thead>
        <tbody>${families.map((family, i) => `<tr>
          <td style="text-transform:capitalize"><strong>${esc(family)}</strong></td>
          ${tierUsage.map((tier) => `<td>${num(tier.families[i]?.users || 0)}<span class="muted">/${num(tier.total)}</span></td>`).join("")}
        </tr>`).join("")}</tbody>
      </table>
    </div>
    <div class="muted" style="font-size:12px;margin-top:10px">
      Imports completed: ${fmtRate(dashboard.importCompletion)} ·
      Review prompt: ${num(dashboard.review?.requested || 0)}/${num(dashboard.review?.prompted || 0)} sent, ${num(dashboard.review?.storeOpens || 0)} store opens ·
      Tier here = latest observed in events, not billing truth.
    </div>
  </div>`;
}

function discoveryNudgesCard(dashboard) {
  const adoption = dashboard.featureAdoption || { totalUsers: 0, features: [] };
  const labelName = { assistant: "AI Planner", import: "Import", courses: "Workspace", money: "Money", people: "People/Sharing" };
  const items = (adoption.features || []).map((f) => ({ label: labelName[f.label] || f.label, count: f.count }));
  return `<div class="card" style="margin-bottom:14px">
    <div class="row" style="justify-content:space-between">
      <h2 style="margin:0">Feature discovery</h2>
      <span class="muted" style="font-size:12px">of ${num(adoption.totalUsers)} users in range</span>
    </div>
    <div class="muted" style="font-size:12.5px;margin-bottom:8px">Users who've ever opened each area — the gap to ${num(adoption.totalUsers)} is exactly who the in-app/push nudges target.</div>
    ${bars(items)}
  </div>`;
}

function acquisitionCard(dashboard) {
  const acq = dashboard.acquisition || { rows: [] };
  const site = dashboard.site || {};
  return `<div class="card" style="margin-bottom:14px">
    <div class="row" style="justify-content:space-between">
      <h2 style="margin:0">Acquisition — site → observed app start</h2>
      <span class="muted" style="font-size:12px">Pull-through: ${fmtRate(acq.pullThrough)}</span>
    </div>
    <div style="overflow:auto">
      <table>
        <thead><tr><th>Source</th><th>Site sessions</th><th>CTA clicks</th><th>CTA rate</th><th>Attributed app starts</th></tr></thead>
        <tbody>${(acq.rows || []).map((row) => `<tr>
          <td><strong>${esc(row.source)}</strong></td>
          <td>${num(row.visits)}</td>
          <td>${num(row.ctaClicks)}</td>
          <td>${row.ctaRate != null ? `${row.ctaRate}%` : `<span class="nbadge">small n</span>`}</td>
          <td>${row.installs != null ? num(row.installs) : "—"}</td>
        </tr>`).join("") || `<tr><td colspan="5" class="empty">No campaign-tagged traffic this window — everything is direct/unknown.</td></tr>`}</tbody>
      </table>
    </div>
    ${acq.unattributedInstalls ? `<div class="muted" style="font-size:12px;margin-top:6px">${num(acq.unattributedInstalls)} observed app start(s) had no utm/ref tag — shown here instead of guessed into a channel.</div>` : ""}
    <details style="margin-top:10px"><summary class="muted">Site detail — pages, campaigns, CTAs, devices</summary>
      <div class="mini-grid" style="margin-top:10px">
        <div><h2>Landing pages</h2>${bars(site.pages)}</div>
        <div><h2>Traffic sources</h2>${bars(site.sources)}</div>
        <div><h2>Campaigns</h2>${bars(site.campaigns)}</div>
        <div><h2>Marketing CTAs</h2>${bars(site.ctas)}</div>
        <div><h2>Outbound</h2>${bars(site.outbound)}</div>
        <div><h2>Devices</h2>${bars(site.devices)}</div>
      </div>
    </details>
  </div>`;
}

function exploreDrawer(dashboard) {
  const build = () => {
    const b = dashboard.breakdowns || {};
    return `<div class="mini-grid" style="margin-top:10px">
      <div><h2>Most-used features</h2>${bars(b.features)}</div>
      <div><h2>Top screens</h2>${bars(b.screens)}</div>
      <div><h2>Top clicks</h2>${bars(b.clicks)}</div>
      <div><h2>Countries</h2>${bars(b.countries?.length ? b.countries : b.timezones)}</div>
      <div><h2>Platforms</h2>${bars(b.platforms)}</div>
      <div><h2>Paths</h2>${bars(b.paths)}</div>
    </div>
    <div class="split" style="margin-top:12px">
      <div><h2>Recent product events</h2><div class="event-list">${(dashboard.recent || []).slice(0, 20).map((event) => `<div class="event-row">
        <div class="muted">${event.createdAt ? esc(new Date(event.createdAt).toLocaleString()) : ""}</div>
        <div class="event-main"><strong>${esc(event.name || "event")} ${event.target ? `· ${esc(event.target)}` : ""}</strong>
        <span class="muted">${esc([event.email || "anonymous", event.screen, event.feature, event.platform].filter(Boolean).join(" · "))}</span></div>
      </div>`).join("") || `<div class="empty">No recent events.</div>`}</div></div>
      <div><h2>Recent marketing events</h2><div class="event-list">${(dashboard.site?.recent || []).slice(0, 20).map((event) => `<div class="event-row">
        <div class="muted">${event.createdAt ? esc(new Date(event.createdAt).toLocaleString()) : ""}</div>
        <div class="event-main"><strong>${esc(event.name || "site_event")} ${event.target ? `· ${esc(event.target)}` : ""}</strong>
        <span class="muted">${esc([event.path, event.country || event.timezone].filter(Boolean).join(" · "))}</span></div>
      </div>`).join("") || `<div class="empty">No marketing events.</div>`}</div></div>
    </div>`;
  };
  // Lazy: heavy DOM only builds on first expand. queueMicrotask (not setTimeout)
  // drains at the end of the same task that assigns host.innerHTML, so the listener
  // always binds to its own render's drawer even if two refreshes overlap.
  queueMicrotask(() => {
    const drawer = $("explore-drawer");
    if (drawer) drawer.addEventListener("toggle", () => {
      const body = $("explore-body");
      if (drawer.open && body && !body.dataset.built) { body.dataset.built = "1"; body.innerHTML = build(); }
    }, { once: false });
  });
  return `<details class="card" id="explore-drawer" style="margin-bottom:14px"><summary><h2 style="display:inline">Explore — raw breakdowns &amp; event feeds</h2></summary><div id="explore-body"></div></details>`;
}

function paywallErrorsTable(items = []) {
  if (!items.length) return `<div class="empty">No operational paywall errors in this range.</div>`;
  return `<table>
    <thead><tr><th>When</th><th>Error</th><th>Plan</th><th>User</th><th>Device</th></tr></thead>
    <tbody>${items.map((item) => `<tr>
      <td>${item.createdAt ? esc(new Date(item.createdAt).toLocaleString()) : "—"}</td>
      <td>
        <strong>${esc(item.error || item.name || "Unknown error")}</strong>
        <div class="muted" style="font-size:11.5px">${esc([item.errorCode, item.name, item.billingMode].filter(Boolean).join(" · ") || "—")}</div>
      </td>
      <td>${esc([item.plan || item.target, item.interval].filter(Boolean).join(" · ") || "—")}</td>
      <td>${esc(item.user || "Anonymous")}<div class="muted" style="font-size:11.5px">${esc([item.country, item.timezone].filter(Boolean).join(" · ") || "—")}</div></td>
      <td>${esc([item.platform, item.appVersion].filter(Boolean).join(" · ") || "—")}</td>
    </tr>`).join("")}</tbody>
  </table>`;
}

function lineChart(series = []) {
  const w = 760, h = 180, pad = 28;
  const max = Math.max(1, ...series.flatMap((row) => [row.users || 0, row.sessions || 0]));
  const point = (row, i, key) => {
    const x = pad + (series.length <= 1 ? 0 : i * (w - pad * 2) / (series.length - 1));
    const y = h - pad - ((Number(row[key]) || 0) / max) * (h - pad * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  };
  const poly = (key) => series.map((row, i) => point(row, i, key)).join(" ");
  const start = series[0]?.date || "";
  const end = series.at(-1)?.date || "";
  return `<svg class="chart" viewBox="0 0 ${w} ${h}" role="img" aria-label="Daily active users trend">
    <line x1="${pad}" y1="${h - pad}" x2="${w - pad}" y2="${h - pad}" stroke="var(--card-border)" />
    <line x1="${pad}" y1="${pad}" x2="${pad}" y2="${h - pad}" stroke="var(--card-border)" />
    <text class="chart-label" x="${pad}" y="${h - 6}">${esc(start)}</text>
    <text class="chart-label" x="${w - pad}" y="${h - 6}" text-anchor="end">${esc(end)}</text>
    <text class="chart-label" x="${pad}" y="16">${num(max)}</text>
    <polyline fill="none" stroke="#18c8d8" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" points="${poly("users")}" />
    <polyline fill="none" stroke="#34d399" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" opacity=".7" points="${poly("sessions")}" />
  </svg>
  <div class="row muted" style="font-size:12px"><span style="color:#18c8d8">Daily users</span><span style="color:#34d399">Sessions</span></div>`;
}

function stopAnalyticsAutoRefresh() {
  if (!analyticsRefreshTimer) return;
  clearInterval(analyticsRefreshTimer);
  analyticsRefreshTimer = null;
}

function startAnalyticsAutoRefresh() {
  stopAnalyticsAutoRefresh();
  // 5 min: each refresh now also reads entitlements + the revenue ledger.
  analyticsRefreshTimer = setInterval(() => {
    // Only tick while the analytics tab is actually visible to a signed-in admin,
    // and never mid-interaction (typing a question or awaiting an AI answer).
    if (!session?.isAdmin) return;
    if ($("view-dash")?.classList.contains("hidden")) return;
    if ($("tab-analytics")?.classList.contains("hidden")) return;
    if (aiInFlight) return;
    const q = $("a-question");
    if (q && document.activeElement === q && q.value.trim()) return;
    loadAnalytics({ quiet: true });
  }, 300_000);
}

const SEGMENTS = [
  { id: "real", label: "Real users" },
  { id: "sandbox", label: "Sandbox / test" },
  { id: "all", label: "All" },
];

async function loadAnalytics(opts = {}) {
  const host = $("tab-analytics");
  const currentDays = $("a-days")?.value || "30";
  const currentSeg = $("a-seg")?.value || "real";
  const requestedBuildFilter = $("a-build")?.value ?? analyticsBuildFilter;
  if (!opts.quiet) host.innerHTML = `<div class="card"><div class="spinner"></div></div>`;
  try {
    const params = new URLSearchParams({ days: String(currentDays), segment: String(currentSeg) });
    if (requestedBuildFilter.startsWith("min:")) params.set("minBuild", requestedBuildFilter.slice(4));
    else if (requestedBuildFilter) params.set("appVersion", requestedBuildFilter);
    const { dashboard } = await api(`/api/portal/admin/analytics?${params.toString()}`);
    const verdict = dashboard.verdict || {};
    const revenue = dashboard.revenue || null;
    const coverage = dashboard.coverage || {};
    const seg = dashboard.segments || { active: currentSeg, real: {}, sandbox: {}, unknown: {} };
    const activeBuildFilter = dashboardBuildFilterValue(dashboard, requestedBuildFilter);
    analyticsBuildFilter = activeBuildFilter;
    try {
      if (activeBuildFilter) localStorage.setItem("fasti-analytics-build-filter", activeBuildFilter);
      else localStorage.removeItem("fasti-analytics-build-filter");
    } catch {
      /* storage may be unavailable */
    }
    const updated = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    const shortCoverage = coverage.days && coverage.days < dashboard.rangeDays;
    const hiddenSandbox = (seg.active === "real" && seg.sandbox?.users) ? seg.sandbox.users : 0;
    host.innerHTML = `
      <div class="toolbar">
        <div>
          <h2 style="margin:0">Product analytics</h2>
          <div class="muted" style="font-size:13px">Decisions first: money → alerts → activation → paywall → who to talk to.</div>
        </div>
        <div class="row">
          <span class="muted" style="font-size:12.5px">Auto-refresh 5m · updated ${esc(updated)}</span>
          <select id="a-seg" aria-label="Audience segment" title="Real hides confirmed TestFlight/sandbox testers">
            ${SEGMENTS.map((s) => `<option value="${s.id}"${s.id === seg.active ? " selected" : ""}>${s.label}</option>`).join("")}
          </select>
          <select id="a-days" aria-label="Analytics range">
            ${[7, 14, 30, 60, 90, 180].map((d) => `<option value="${d}"${String(d) === String(dashboard.rangeDays) ? " selected" : ""}>${d} days</option>`).join("")}
          </select>
          <select id="a-build" aria-label="Analytics build filter" title="Filter product analytics to a native app build">
            ${buildFilterOptions(dashboard, activeBuildFilter)}
          </select>
          <button id="a-refresh" class="btn ghost sm">Refresh</button>
        </div>
      </div>
      <div class="seg-bar">
        <span class="muted">Showing <strong style="color:var(--text)">${esc(SEGMENTS.find((s) => s.id === seg.active)?.label || seg.active)}</strong> · ${num(seg.real?.users || 0)} real · ${num(seg.sandbox?.users || 0)} sandbox · ${num(seg.unknown?.users || 0)} unclassified</span>
        ${hiddenSandbox ? `<span class="nbadge amber">${num(hiddenSandbox)} test user${hiddenSandbox === 1 ? "" : "s"} hidden</span>` : ""}
      </div>
      ${coverage.truncated || shortCoverage ? `<div class="card" style="margin-bottom:14px;border-color:var(--warn);padding:10px 16px"><span class="muted" style="font-size:12.5px">⚠ Data covers ${num(coverage.days || 0)} day(s)${coverage.truncated ? " and the event cap was reached" : ""} — deltas and observed-app-user counts are unreliable for this range.</span></div>` : ""}
      <div class="grid cols" style="margin-bottom:14px">
        ${verdictTile(
          revenue ? `CA$${num(revenue.estMrr)}` : "—",
          "Est. MRR (production)",
          revenue ? `${num(revenue.productionActive)} payer${revenue.productionActive === 1 ? "" : "s"} · ${num(revenue.payersPlus)} Plus / ${num(revenue.payersPro)} Pro` : "",
          revenue?.sandboxActive ? `<span class="nbadge amber">+${num(revenue.sandboxActive)} sandbox</span>` : "")}
        ${verdictTile(num(verdict.newInstalls?.current || 0), "New observed app users", "not App Store downloads", deltaChip(verdict.newInstalls))}
        ${verdictTile(fmtRate(verdict.activated), "Activated ≤72h", "first useful value event", deltaChip(verdict.activated?.delta))}
        ${verdictTile(fmtRate(verdict.w1Return), "Week-1 return", "of users old enough to count")}
      </div>
      ${alertsHtml(dashboard.alerts)}
      ${moneyBand(revenue)}
      ${activationCard(dashboard.activation, verdict)}
      ${scheduleUploadsCard(dashboard.scheduleUploads)}
      ${paywallCard(dashboard.paywallFunnel, revenue, dashboard.funnels?.paywall?.latestErrors || [])}
      ${atRiskCard(dashboard.atRisk || [], dashboard.users || [])}
      ${engagementCard(dashboard)}
      ${discoveryNudgesCard(dashboard)}
      ${acquisitionCard(dashboard)}
      <div class="split" style="margin-bottom:14px">
        <div class="card ai-box">
          <h2>Ask AI about strategy</h2>
          <div class="muted" style="font-size:12.5px">Grounded on the dashboard JSON above (sample-size caveats included).</div>
          <textarea id="a-question" placeholder="Example: What should I improve next based on usage?"></textarea>
          <div class="row">
            <button id="a-ask" class="btn sm">Ask AI</button>
            <button class="btn ghost sm" data-aq="What single thing should I fix this week, and why?">This week's fix</button>
            <button class="btn ghost sm" data-aq="Where are users dropping off or showing weak engagement?">Drop-off</button>
          </div>
          <div id="a-answer" class="answer"></div>
        </div>
        <div class="card">
          <h2>Data notes</h2>
          ${(dashboard.dataNotes || []).map((note) => `<div class="muted" style="font-size:12.5px;padding:4px 0;border-bottom:1px solid var(--card-border)">${esc(note)}</div>`).join("")}
        </div>
      </div>
      ${exploreDrawer(dashboard)}`;
    $("a-days").addEventListener("change", () => loadAnalytics());
    $("a-seg").addEventListener("change", () => loadAnalytics());
    $("a-build").addEventListener("change", () => loadAnalytics());
    $("a-refresh").addEventListener("click", () => loadAnalytics());
    $("a-ask").addEventListener("click", runAnalyticsAI);
    host.querySelectorAll("[data-aq]").forEach((button) => button.addEventListener("click", () => {
      $("a-question").value = button.dataset.aq || "";
      runAnalyticsAI();
    }));
    startAnalyticsAutoRefresh();
  } catch (e) {
    // A failed BACKGROUND refresh must not wipe the rendered dashboard — leave the
    // existing DOM in place and let the next tick recover. Only a foreground load
    // (initial, manual refresh, range/segment change) shows the error card.
    if (opts.quiet) return;
    host.innerHTML = `<div class="card err">${esc(e?.message || "Could not load analytics.")}
      <div style="margin-top:10px"><button id="a-retry" class="btn ghost sm">Retry</button></div></div>`;
    $("a-retry")?.addEventListener("click", () => loadAnalytics());
  }
}

async function runAnalyticsAI() {
  const question = $("a-question").value.trim();
  if (!question) { const box = $("a-answer"); if (box) box.innerHTML = `<div class="err">Ask a question first.</div>`; return; }
  $("a-ask").disabled = true;
  aiInFlight = true; // block the quiet auto-refresh from wiping this exchange
  const out = $("a-answer");
  if (out) out.innerHTML = `<div class="spinner"></div>`;
  try {
    const buildFilter = $("a-build")?.value || "";
    const body = { question, days: Number($("a-days")?.value) || 30, segment: $("a-seg")?.value || "real" };
    if (buildFilter.startsWith("min:")) body.minBuild = Number(buildFilter.slice(4)) || undefined;
    else if (buildFilter) body.appVersion = buildFilter;
    const r = await api("/api/portal/admin/analytics/ask", {
      method: "POST",
      body: JSON.stringify(body),
    });
    // Re-resolve the node — a refresh mid-request would have detached the old one.
    const box = $("a-answer");
    if (box) box.innerHTML = `<pre>${esc(r.answer || "No answer returned.")}</pre>`;
  } catch (e) {
    const box = $("a-answer");
    if (box) box.innerHTML = `<div class="err">${esc(e?.message || "AI request failed.")}</div>`;
  } finally {
    aiInFlight = false;
    const btn = $("a-ask");
    if (btn) btn.disabled = false;
  }
}

// ── admin: feedback ──────────────────────────────────────────────────────────────
async function loadFeedback() {
  const host = $("tab-feedback");
  host.innerHTML = `<div class="card"><div class="spinner"></div></div>`;
  try {
    const { entries, count } = await api("/api/portal/admin/feedback?limit=150");
    host.innerHTML = `
      <div class="card" style="margin-bottom:14px">
        <div class="row" style="justify-content:space-between">
          <h2 style="margin:0">Feedback · ${num(count)}</h2>
          <div class="row">
            <button id="f-sum" class="btn ghost sm">AI summary</button>
            <button id="f-pri" class="btn ghost sm">Fix priorities</button>
          </div>
        </div>
        <div id="f-ai" style="margin-top:12px"></div>
      </div>
      <div class="card">${entries.map((e) => `<div class="feedback-item">
        <div>${esc(e.message || "")}</div>
        <div class="meta">${esc(e.email || "anonymous")} · ${esc(e.page || "")} · ${esc(e.platform || "")} · ${e.createdAt ? esc(new Date(e.createdAt).toLocaleString()) : ""}</div>
      </div>`).join("") || `<div class="muted">No feedback yet.</div>`}</div>`;
    $("f-sum").addEventListener("click", () => runFeedbackAI("summary"));
    $("f-pri").addEventListener("click", () => runFeedbackAI("priorities"));
  } catch (e) {
    host.innerHTML = `<div class="card err">${esc(e?.message || "Could not load feedback.")}</div>`;
  }
}
async function runFeedbackAI(kind) {
  const out = $("f-ai");
  out.innerHTML = `<div class="spinner"></div>`;
  try {
    const r = await api(`/api/portal/admin/feedback/${kind}`, { method: "POST", body: "{}" });
    if (kind === "summary") {
      out.innerHTML = r.summary
        ? `<pre>${esc(r.summary)}</pre>${r.themes?.length ? `<div class="muted" style="font-size:12.5px">Themes: ${esc(r.themes.join(", "))} · Sentiment: ${esc(r.sentiment || "n/a")}</div>` : ""}`
        : `<div class="muted">${esc(r.message || "Not enough feedback yet.")}</div>`;
    } else {
      out.innerHTML = `<pre>${esc(r.prompt || r.message || "No priorities generated.")}</pre>`;
    }
  } catch (e) {
    out.innerHTML = `<div class="err">${esc(e?.message || "AI request failed.")}</div>`;
  }
}
