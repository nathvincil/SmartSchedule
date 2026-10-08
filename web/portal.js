// Fasti partner & admin portal — Google sign-in → the live /api/portal endpoints.
// No build step: loaded as a module by portal.html. Firebase web config below is
// public by design (security is enforced server-side via verified ID tokens + the
// PORTAL_ADMIN_EMAILS allow-list).
import { initializeApp } from "https://www.gstatic.com/firebasejs/12.15.0/firebase-app.js";
import {
  getAuth, GoogleAuthProvider, signInWithCredential, signOut, onAuthStateChanged,
  setPersistence, browserLocalPersistence,
} from "https://www.gstatic.com/firebasejs/12.15.0/firebase-auth.js";
import { loadFinance } from "./finance.js?v=20260902-finance-provisional-v2";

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
let analyticsBuildFilter = (() => {
  try {
    return localStorage.getItem("fasti-analytics-build-filter") || "";
  } catch {
    return "";
  }
})();
let analyticsPlatform = "all";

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
    // One pre-built fixture per segment/platform (npm run portal:fixture) so
    // the preview toggle re-fetches faithful data like the live endpoint.
    const seg = new URLSearchParams(path.split("?")[1] || "").get("segment") || "real";
    const platform = new URLSearchParams(path.split("?")[1] || "").get("platform") || "all";
    const base = seg === "sandbox" ? "portal-fixture.sandbox" : seg === "all" ? "portal-fixture.all" : "portal-fixture";
    const file = `/${base}${platform === "all" ? "" : `.${platform}`}.mock.json`;
    const res = await fetch(file);
    if (!res.ok) throw new Error("Fixture missing — run: npm run portal:fixture");
    return { dashboard: await res.json() };
  }
  if (path.startsWith("/api/portal/admin/finance")) {
    const res = await fetch("/portal-fixture.mock.json");
    if (!res.ok) throw new Error("Fixture missing — run: npm run portal:fixture");
    return { finance: (await res.json()).finance || {} };
  }
  if (path === "/api/portal/dashboard") return { dashboard: { overview: {}, payouts: {}, profile: {}, milestones: {}, revenue: { recent: [] } } };
  if (path === "/api/portal/admin/partners") return { partners: [], summary: { total: 0, active: 0, admins: 0, pending: 0, confirmed: 0 } };
  if (path.endsWith("/feedback/implement")) return { ok: true, updated: 0, rewarded: 0, alreadyRewarded: 0, themeUnlocks: 0 };
  if (path.startsWith("/api/portal/admin/feedback")) return { entries: [], count: 0 };
  if (path.startsWith("/api/portal/admin/whats-new")) return { items: [], themes: [] };
  throw new Error("Not available in mock preview");
}

async function api(path, opts = {}) {
  if (MOCK_DASH) return mockApi(path);
  const user = auth.currentUser;
  if (!user) throw new Error("Not signed in");
  const token = await user.getIdToken();
  const res = await fetch(`${API_BASE}${path}`, {
    ...opts,
    cache: opts.cache || "no-store",
    headers: { Authorization: `Bearer ${token}`, ...(opts.body ? { "Content-Type": "application/json" } : {}), ...(opts.headers || {}) },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || `Request failed (${res.status})`);
  return data;
}
window.fastiPortalApi = api;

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
  if (session.isAdmin && requestedRole === "admin") tabs.push({ id: "partners", label: "Partners" }, { id: "analytics", label: "Analytics" }, { id: "finance", label: "Finance" }, { id: "feedback", label: "Feedback" }, { id: "whats-new", label: "What's New" });
  $("tabs").innerHTML = tabs.map((t, i) => `<div class="tab${i === 0 ? " active" : ""}" data-tab="${t.id}">${t.label}</div>`).join("");
  $("tabs").querySelectorAll(".tab").forEach((el) => el.addEventListener("click", () => switchTab(el.dataset.tab)));
  showView("view-dash");
  loadOverview();
}

function switchTab(id) {
  $("tabs").querySelectorAll(".tab").forEach((el) => el.classList.toggle("active", el.dataset.tab === id));
  ["overview", "partners", "analytics", "finance", "feedback", "whats-new"].forEach((t) => $(`tab-${t}`).classList.toggle("hidden", t !== id));
  if (id === "overview") loadOverview();
  if (id === "partners") loadPartners();
  if (id === "analytics") loadAnalytics();
  if (id === "finance") loadFinance();
  if (id === "feedback") loadFeedback();
  if (id === "whats-new") loadWhatsNew();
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

function productPeriodCard(period) {
  if (!period) return "";
  const values = [
    [period.newUsers, "new users"],
    [period.activeUsers, "active users"],
    [period.onboardingFinished, "finished onboarding"],
    [period.uploads, "uploads"],
  ];
  return `<div class="period-card ${esc(period.key)}">
    <div class="period-head"><span class="period-name">${esc(period.label)}</span><span class="period-window">${num(period.key === "daily" ? 1 : period.key === "weekly" ? 7 : 30)}d window</span></div>
    ${values.map(([value, label]) => `<div class="period-value"><strong>${num(value)}</strong><span>${esc(label)}</span></div>`).join("")}
  </div>`;
}

function productTrendChart(trend = []) {
  const rows = trend || [];
  const width = 760;
  const height = 166;
  const padX = 28;
  const padTop = 16;
  const padBottom = 28;
  const max = Math.max(1, ...rows.flatMap((row) => [row.newUsers || 0, row.activeUsers || 0, row.onboardingFinished || 0, row.uploads || 0]));
  const x = (index) => padX + (rows.length <= 1 ? 0 : index * (width - padX * 2) / (rows.length - 1));
  const y = (value) => height - padBottom - ((Number(value) || 0) / max) * (height - padTop - padBottom);
  const points = (key) => rows.map((row, index) => `${x(index).toFixed(1)},${y(row[key]).toFixed(1)}`).join(" ");
  const labels = rows.length ? [rows[0].date, rows[Math.floor((rows.length - 1) / 2)].date, rows.at(-1).date] : [];
  return `<div class="trend-wrap">
    <div class="row" style="justify-content:space-between;margin-bottom:2px"><strong>Daily trend</strong><span class="muted" style="font-size:11.5px">selected range</span></div>
    <svg class="trend-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="Daily new users, active users, onboarding completions, and uploads">
      ${[0, .5, 1].map((ratio) => `<line class="trend-grid-line" x1="${padX}" y1="${y(max * ratio)}" x2="${width - padX}" y2="${y(max * ratio)}" />`).join("")}
      <text class="trend-axis" x="${padX}" y="${padTop - 3}">${num(max)}</text>
      <text class="trend-axis" x="${padX}" y="${height - 8}">${esc(labels[0] || "")}</text>
      <text class="trend-axis" x="${width / 2}" y="${height - 8}" text-anchor="middle">${esc(labels[1] || "")}</text>
      <text class="trend-axis" x="${width - padX}" y="${height - 8}" text-anchor="end">${esc(labels[2] || "")}</text>
      <polyline fill="none" stroke="#18c8d8" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" points="${points("activeUsers")}" />
      <polyline fill="none" stroke="#7c6cff" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" points="${points("newUsers")}" />
      <polyline fill="none" stroke="#34d399" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" points="${points("onboardingFinished")}" />
      <polyline fill="none" stroke="#ffb454" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" points="${points("uploads")}" />
    </svg>
    <div class="trend-legend"><span style="color:#18c8d8">Active</span><span style="color:#7c6cff">New</span><span style="color:#34d399">Onboarding</span><span style="color:#ffb454">Uploads</span></div>
  </div>`;
}

function primaryMetricsCard(dashboard) {
  const metrics = dashboard.productMetrics || {};
  const periods = metrics.periods || {};
  const platform = metrics.platform || dashboard.platform || "all";
  const webCoverage = platform === "web"
    ? `<div class="muted" style="font-size:11.5px;margin-top:6px"><strong style="color:var(--text)">${num(dashboard.overview?.knownUsers || 0)}</strong> signed-in · <strong style="color:var(--text)">${num(dashboard.overview?.anonymousUsers || 0)}</strong> anonymous trial installs · marketing visits remain separate</div>`
    : "";
  return `<div class="card core-card">
    <div class="row" style="justify-content:space-between;align-items:flex-start;margin-bottom:10px">
      <div><h2 style="margin:0">Growth at a glance</h2><div class="muted" style="font-size:12.5px;margin-top:3px">Acquisition, active users, onboarding completion, and uploads for the selected platform. New users are first observed product users, not store downloads.</div>${webCoverage}</div>
      <span class="nbadge good">${esc(platform.toUpperCase())}</span>
    </div>
    <div class="core-split">
      <div class="period-grid">
        ${productPeriodCard(periods.daily)}
        ${productPeriodCard(periods.weekly)}
        ${productPeriodCard(periods.monthly)}
      </div>
      ${productTrendChart(metrics.trend)}
    </div>
  </div>`;
}

function retentionPointSummary(point) {
  if (!point?.mature) return { value: "—", sub: "not mature yet" };
  if (point.rate != null) return { value: `${num(point.rate)}%`, sub: `${num(point.users)} users returned` };
  return { value: `${num(point.users)}`, sub: "returned · small cohort" };
}

function retentionHeroCard(dashboard) {
  const retention = dashboard.retention || {};
  const summary = retention.summary || {};
  const weekly = dashboard.retentionWeekly || { cohorts: [] };
  const summaryRows = [["d1", "Day 1"], ["d7", "Day 7"], ["d14", "Day 14"], ["d30", "Day 30"]].map(([key, label]) => {
    const point = retentionPointSummary(summary[key]);
    return `<div class="retention-stat"><div class="n">${point.value}</div><div class="l">${label} retention</div><div class="s">${point.sub}</div></div>`;
  });
  return `<div class="card core-card retention-hero">
    <div class="row" style="justify-content:space-between;align-items:flex-start">
      <div><h2 style="margin:0">Retention</h2><div class="muted" style="font-size:12.5px;margin-top:3px">The main product-health signal: do new users come back after their first day?</div></div>
      <span class="nbadge">cohort-based</span>
    </div>
    <div class="retention-summary">${summaryRows.join("")}</div>
    <div style="overflow:auto">
      <table class="retention-table">
        <thead><tr><th>New-user cohort</th><th>New</th><th>D1</th><th>D7</th><th>D14</th><th>D30</th></tr></thead>
        <tbody>${(weekly.cohorts || []).map((cohort) => `<tr>
          <td><strong>${esc(cohort.weekStart)}</strong></td><td>${num(cohort.users)}</td>
          <td>${weeklyRetentionCell(cohort.d1)}</td><td>${weeklyRetentionCell(cohort.d7)}</td><td>${weeklyRetentionCell(cohort.d14)}</td><td>${weeklyRetentionCell(cohort.d30)}</td>
        </tr>`).join("") || `<tr><td colspan="6" class="empty">No retention cohorts yet.</td></tr>`}</tbody>
      </table>
    </div>
    <div class="muted" style="font-size:11.5px;margin-top:7px">${esc(weekly.note || "Rates are withheld for cohorts that are too small or not mature yet.")}</div>
  </div>`;
}

function featureUsageCard(dashboard) {
  const usage = dashboard.productMetrics?.featureUsage || { totalUsers: 0, features: [], mostUsed: null, leastUsed: null };
  const features = usage.features || [];
  const maxUsers = Math.max(1, ...features.map((feature) => feature.users || 0));
  const least = [...features].sort((a, b) => a.users - b.users || a.events - b.events).slice(0, 3);
  const featureRow = (feature) => {
    const width = Math.max(3, Math.round(((feature.users || 0) / maxUsers) * 100));
    return `<div class="feature-row"><div class="bar-label" title="${esc(feature.label)}">${esc(feature.label)}</div><div class="bar-track"><div class="bar-fill" style="width:${width}%"></div></div><div class="count">${num(feature.users)}<small>${num(feature.events)} events</small></div></div>`;
  };
  return `<div class="card core-card">
    <div class="row" style="justify-content:space-between;align-items:flex-start"><div><h2 style="margin:0">Feature usage</h2><div class="muted" style="font-size:12.5px;margin-top:3px">Ranked by unique users in the selected range; event count is shown as context.</div></div><span class="muted" style="font-size:12px">${num(usage.totalUsers)} users</span></div>
    <div class="feature-summary">
      <div class="feature-highlight good"><div class="label">Most used feature</div><div class="name">${esc(usage.mostUsed?.label || "—")}</div><div class="sub">${usage.mostUsed ? `${num(usage.mostUsed.users)} users · ${num(usage.mostUsed.events)} events` : "No feature activity yet"}</div></div>
      <div class="feature-highlight warn"><div class="label">Least used feature</div><div class="name">${esc(usage.leastUsed?.label || "—")}</div><div class="sub">${usage.leastUsed ? `${num(usage.leastUsed.users)} users · ${num(usage.leastUsed.events)} events` : "No feature activity yet"}</div></div>
    </div>
    ${features.length ? `<div class="feature-rows">${features.map(featureRow).join("")}</div>` : `<div class="empty">No product feature activity in this selection.</div>`}
    ${least.length > 1 ? `<div class="muted" style="font-size:11.5px;margin-top:10px">Other low-use features: ${least.slice(1).map((feature) => `${esc(feature.label)} (${num(feature.users)} users)`).join(" · ")}</div>` : ""}
  </div>`;
}

function studyLoopCard(study = {}) {
  const impressions = study.impressions || {};
  const actions = study.actions || {};
  const generated = study.generated || {};
  const failures = study.failures || {};
  const sessions = study.sessions || {};
  const materials = study.materialsNotificationOpens || {};
  const ready = study.flashcardsNotificationOpens || {};
  const sources = study.courseMaterials || {};
  const accuracy = sessions.accuracyPct == null ? "—" : `${num(sessions.accuracyPct)}%`;
  return `<section class="card core-card">
    <div class="row" style="justify-content:space-between;align-items:flex-start">
      <div><h2 style="margin:0">Study loop · prompt to practice</h2><div class="muted" style="font-size:12.5px;margin-top:3px">Selected platform, audience, build, and date window. New prompt events arrive only from updated app builds.</div></div>
      <span class="nbadge">${fmtRate(study.actionRate)}</span>
    </div>
    <div style="overflow-x:auto;margin-top:10px"><table><thead><tr><th>Step</th><th>Events</th><th>Distinct users</th><th>Context</th></tr></thead><tbody>
      <tr><td>Today class-review card viewed</td><td>${num(impressions.events)}</td><td>${num(impressions.users)}</td><td>At least half the card entered the viewport</td></tr>
      <tr><td>Card action</td><td>${num(actions.events)}</td><td>${num(actions.users)}</td><td>${num(study.actionUsersAfterImpression || 0)} also had an impression · generate ${num(study.generateActions)} · saved review ${num(study.savedReviewActions)} · daily mix ${num(study.dailyMixActions)}</td></tr>
      <tr><td>Course material added / processed</td><td>${num(sources.added?.events)} / ${num(sources.ready?.events)}</td><td>—</td><td>${num(sources.added?.users)} users added · ${num(sources.ready?.users)} ready · ${num(sources.failed?.events)} processing failures</td></tr>
      <tr><td>Deck generated</td><td>${num(generated.events)}</td><td>${num(generated.users)}</td><td>${num(generated.previewEvents)} free previews · ${num(generated.lessonReviewEvents)} class-review decks · ${num(failures.events)} failed</td></tr>
      <tr><td>Study session completed</td><td>${num(sessions.events)}</td><td>${num(sessions.users)}</td><td>${num(sessions.reviewedCards)} cards reviewed · ${accuracy} correct · ${num(study.sessionsAfterImpression || 0)} users also had an impression</td></tr>
      <tr><td>Notification opened</td><td>${num(materials.events + ready.events)}</td><td>—</td><td>Course-material prompt ${num(materials.events)} events / ${num(materials.users)} users · ready-to-review ${num(ready.events)} events / ${num(ready.users)} users</td></tr>
    </tbody></table></div>
    <div class="muted" style="font-size:11.5px;margin-top:8px">${esc(study.note || "Counts describe observed events; older builds may not emit prompt view/action events.")}</div>
  </section>`;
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
  const lead = alerts[0];
  const severityLabel = lead.severity === "red" ? "Needs attention" : lead.severity === "amber" ? "Worth watching" : "Data note";
  return `<details class="attention-card">
    <summary><div class="attention-summary">
      <span class="alert-dot ${esc(lead.severity)}" title="${esc(lead.code)}"></span>
      <strong>${severityLabel}</strong><span class="attention-count">${num(alerts.length)} item${alerts.length === 1 ? "" : "s"}</span>
      <span class="attention-lead">${esc(lead.text)}</span><span class="attention-action">View details</span>
    </div></summary>
    <div class="attention-list">${alerts.map((alert) => `<div class="alert-row">
      <span class="alert-dot ${esc(alert.severity)}" title="${esc(alert.code)}"></span><span>${esc(alert.text)}</span>
    </div>`).join("")}</div>
  </details>`;
}

function trackingHealthCard(health = {}) {
  const statusMeta = {
    healthy: { label: "Healthy", cls: "good" },
    watch: { label: "Needs review", cls: "amber" },
    critical: { label: "Critical", cls: "void" },
  }[health.status] || { label: "Unknown", cls: "amber" };
  const checkBadge = (status) => status === "ok"
    ? `<span class="nbadge good">ok</span>`
    : status === "critical" ? `<span class="nbadge void">critical</span>` : `<span class="nbadge amber">watch</span>`;
  const lastEvent = health.lastEventAt ? new Date(health.lastEventAt).toLocaleString() : "never";
  return `<div class="card core-card" style="border-color:${health.status === "critical" ? "var(--bad)" : health.status === "watch" ? "var(--warn)" : "var(--good)"}">
    <div class="row" style="justify-content:space-between;align-items:flex-start">
      <div><h2 style="margin:0">Tracking health</h2><div class="muted" style="font-size:12.5px;margin-top:3px">Checks whether the numbers used for growth decisions are arriving, identifiable, and mapped to the current product.</div></div>
      <span class="nbadge ${statusMeta.cls}">${statusMeta.label} · ${num(health.score || 0)}/100</span>
    </div>
    <div class="grid cols" style="margin:12px 0">
      ${verdictTile(num(health.events || 0), "Product events", `last received ${esc(lastEvent)}`)}
      ${verdictTile(health.identityCoveragePct == null ? "—" : `${num(health.identityCoveragePct)}%`, "Identity coverage", `${num(health.identifiedEvents || 0)} events resolve to a user or install`)}
      ${verdictTile(health.knownEventPct == null ? "—" : `${num(health.knownEventPct)}%`, "Catalog coverage", `${num(health.unknownEvents || 0)} unmapped · ${num(health.legacyEvents || 0)} legacy`)}
    </div>
    <div class="feature-rows">${(health.checks || []).map((check) => `<div class="row" style="justify-content:space-between;gap:10px;font-size:12.5px;border-top:1px solid var(--card-border);padding-top:7px"><span><strong>${esc(check.label)}</strong><span class="muted"> · ${esc(check.detail)}</span></span>${checkBadge(check.status)}</div>`).join("")}</div>
    ${health.staleEventNames?.length ? `<details style="margin-top:10px"><summary class="muted">Unmapped event names (${num(health.unknownEvents)})</summary><div class="muted" style="font-size:11.5px;margin-top:6px">${health.staleEventNames.map((row) => `${esc(row.label)} ×${num(row.count)}`).join(" · ")}</div></details>` : ""}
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

function activationOutcomesCard(outcomes) {
  if (!outcomes) return `<section class="card"><h3>Activation outcomes</h3><p class="muted">Unavailable on this API version. No outcome data has been inferred.</p></section>`;
  const ratio = (n, d) => d ? `${num(n)} / ${num(d)} (${Math.round(n / d * 100)}%)` : "Not enough mature data";
  const time = outcomes.timeToFirstSaved;
  const upgrade = outcomes.upgradeCompletion24h;
  return `<section class="card" style="margin-bottom:14px"><h3>Value delivered · observed outcomes</h3>
    <p class="muted">Selected app-user filters and fetched history only. First saved means first observed accepted, nonempty import in this range—not necessarily a user’s lifetime first. Incomplete history or telemetry can undercount; these are diagnostic signals, not proof of conversion uplift.</p>
    <div style="overflow-x:auto"><table><thead><tr><th>Outcome</th><th>Observed result</th><th>Definition</th></tr></thead><tbody>
    <tr><td>Time to saved schedule</td><td>${time?.medianMs == null ? "Unavailable" : `${num(Math.round(time.medianMs / 1000))} seconds median`} · n=${num(time?.sample || 0)}</td><td>First observed open/onboarding start → import saved. Includes time away.</td></tr>
    <tr><td>Feature completed after checkout</td><td>${ratio(upgrade.completed, upgrade.eligible)} · ${num(upgrade.pending)} pending</td><td>Same user + blocked-action ID, completed within 24h. Only fully observed 24h windows enter the denominator. Client checkout success can include a trial; this is not paid conversion.</td></tr>
    <tr><td>Return 24–48h after import</td><td>${ratio(outcomes.return24to48h.returned, outcomes.return24to48h.eligible)}</td><td>App open, foreground resume, or screen view; full 48h observation windows only.</td></tr>
    <tr><td>Return during days 2–7</td><td>${ratio(outcomes.returnDays2to7.returned, outcomes.returnDays2to7.eligible)}</td><td>Open, resume, or screen view 24h to under 7 days after import; full 7-day windows only.</td></tr>
    <tr><td>Import corrections</td><td>${num(outcomes.corrections.events)} saves · ${num(outcomes.corrections.users)} users</td><td>Actual preview field changes. Does not imply every edit fixes an AI error.</td></tr>
    <tr><td>Duplicate bug reports</td><td>${num(outcomes.duplicateReports?.events || 0)} reports · ${num(outcomes.duplicateReports?.users || 0)} users</td><td>Explicitly categorized feedback successfully sent; inspect Feedback for details.</td></tr>
    <tr><td>Potential-duplicate reviews</td><td>${num(outcomes.duplicateReviews.events)} decisions · ${num(outcomes.duplicateReviews.users)} users</td><td>Match-resolution actions, not confirmed bugs.</td></tr>
    </tbody></table></div></section>`;
}

function subscriptionOutcomesCard(outcomes, throughDay = "") {
  if (!outcomes?.available) return `<section class="card" style="margin-bottom:14px"><h3>Subscription lifecycle · production</h3><p class="muted">Webhook history unavailable. Trial conversion, refunds, and early cancellations are unknown—not zero.</p></section>`;
  const rate = outcomes.maturedTrials ? `${num(outcomes.convertedTrials)} / ${num(outcomes.maturedTrials)} (${Math.round(outcomes.trialConversionRate * 100)}%)` : "Not enough mature trial data";
  return `<section class="card" style="margin-bottom:14px"><h3>Subscription lifecycle · production</h3>
    <p class="muted">Authoritative RevenueCat webhook history, recorded forward from rollout; no historical backfill is implied. All production platforms/versions, excluding known test/internal aliases, regardless of app analytics filters. Trial starts/refund signals are bounded by the selected window through ${esc(throughDay)} (Toronto); trial maturity is evaluated as of that cutoff. The revenue and entitlement snapshot elsewhere is live, not historical. Counts below are subscription trial episodes, not people.</p>
    <p class="muted">${outcomes.observedFrom ? `Earliest stored event: ${esc(new Date(outcomes.observedFrom).toISOString())}.` : "No production webhook history recorded yet."} ${outcomes.truncated ? "⚠ The 20,000-event history cap was reached; these cohorts may be incomplete." : ""}</p>
    <div style="overflow-x:auto"><table><thead><tr><th>Metric</th><th>Observed result</th></tr></thead><tbody>
    <tr><td>Trial → first billed renewal</td><td>${rate}</td></tr>
    <tr><td>Trial episodes / still awaiting full observation</td><td>${num(outcomes.trials)} / ${num(outcomes.pendingTrials)}</td></tr>
    <tr><td>Trial auto-renew disabled within 24h</td><td>${num(outcomes.trialCancelledWithin24h)}</td></tr>
    <tr><td>Refund / revocation signals</td><td>${num(outcomes.refundOrRevocationEvents)}</td></tr>
    <tr><td>Trial events missing stable subscription identity</td><td>${num(outcomes.missingTrialIdentity)}</td></tr>
    </tbody></table></div><p class="muted">A trial matures 48h after its recorded/extended expiry. Conversion requires a positive-price trial-conversion renewal on the same original transaction. Late billing recovery can revise the result. Disabling renewal is not immediate loss of access or confirmed churn. Refund signals are event counts, not refunded dollars.</p></section>`;
}

function activationCard(activation, verdict, growthSignals = {}, coverage = {}, rangeDays = 30, rangeStartDay = "") {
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
    ${(coverage.truncated || (coverage.startDay && rangeStartDay && coverage.startDay > rangeStartDay)) ? `<div class="card" style="margin:10px 0 0;border-color:var(--warn);padding:10px 14px"><span class="muted" style="font-size:12px">⚠ ${coverage.truncated ? "The event safety cap was reached; activation counts are partial." : `No events were loaded before ${esc(coverage.startDay)}; earlier report days have no records in the available history.`} Cohort counts should be interpreted with this coverage limit.</span></div>` : ""}
    ${funnelHtml(steps)}
    <div class="mini-block" style="margin-top:10px">
      <div class="mini-title">Meaningful first-value actions</div>
      <div class="grid cols" style="margin-top:8px">
        ${verdictTile(num(growthSignals.importsAccepted?.users || 0), "Schedules imported", `${num(growthSignals.importsAccepted?.events || 0)} accepted import(s)`) }
        ${verdictTile(num(growthSignals.eventsCreated?.users || 0), "Calendar creators", `${num(growthSignals.eventsCreated?.events || 0)} saved event(s)`) }
      </div>
      <div class="muted" style="font-size:11.5px;margin-top:7px">Imports count here only after the user accepts parsed rows. This is separate from “Import ready,” which means parsing finished.</div>
    </div>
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

function androidActivityCard(activity) {
  if (!activity) return "";
  const d24 = activity.last24h || {};
  const d7 = activity.last7d || {};
  const rows = activity.series || [];
  const kpi = (value, label, sub = "") => verdictTile(num(value), label, sub);
  return `<div class="card" style="margin-bottom:14px;border-color:#38bdf8">
    <div class="row" style="justify-content:space-between;align-items:flex-start">
      <div>
        <h2 style="margin:0">Android activity — near real time</h2>
        <div class="muted" style="font-size:12.5px;margin-top:4px">${esc(activity.note || "App events received directly from Android builds.")}</div>
      </div>
      <span class="pill active">${activity.available ? "receiving events" : "no events yet"}</span>
    </div>
    <div class="grid cols" style="margin-top:12px">
      ${kpi(d24.newUsers, "New Android users · 24h", `${num(d7.newUsers)} in 7d · first observed event`)}
      ${kpi(d24.activeUsers, "Active devices · 24h", `${num(d7.activeUsers)} in 7d`)}
      ${kpi(d24.appOpens, "App opens · 24h", `${num(d7.appOpens)} in 7d`)}
      ${kpi(d24.importsAccepted, "Imports accepted · 24h", `${num(d7.importsAccepted)} in 7d`)}
      ${kpi(d24.eventsCreated, "Events created · 24h", `${num(d7.eventsCreated)} in 7d`)}
    </div>
    <details style="margin-top:12px">
      <summary class="muted">Android 7-day detail</summary>
      <div style="overflow:auto;margin-top:8px"><table>
        <thead><tr><th>Date</th><th>Active devices</th><th>Sessions</th><th>Events</th><th>Imports</th><th>Events created</th></tr></thead>
        <tbody>${rows.map((row) => `<tr><td>${esc(row.date)}</td><td>${num(row.activeUsers)}</td><td>${num(row.sessions)}</td><td>${num(row.events)}</td><td>${num(row.importsAccepted)}</td><td>${num(row.eventsCreated)}</td></tr>`).join("") || `<tr><td colspan="6" class="empty">No Android events in this range.</td></tr>`}</tbody>
      </table></div>
    </details>
    ${activity.sources?.length ? `<div class="mini-block" style="margin-top:12px"><div class="mini-title">Attributed Android acquisition</div>${bars(activity.sources)}</div>` : `<div class="muted" style="font-size:11.5px;margin-top:10px">No Android acquisition tags were present. Direct/organic Android users are still counted, but their source cannot be inferred.</div>`}
    <div class="muted" style="font-size:11.5px;margin-top:8px">${activity.lastEventAt ? `Last Android event received ${esc(new Date(activity.lastEventAt).toLocaleString())}.` : "The panel will populate after the Android build sends its first event."} Store-reported downloads and installs remain delayed by Google Play.</div>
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
const ADMIN_FEATURE_LABELS = {
  workspace: "Study",
  courses: "Study",
  study: "Study",
  assistant: "AI planner",
  import: "Schedule import",
  calendar: "Calendar",
  money: "Money",
  people: "People & sharing",
  themes: "Themes",
  referral_prompt: "Referrals",
  onboarding: "Onboarding",
  paywall: "Paywall",
  app: "App",
};
function adminFeatureLabel(value) {
  const raw = String(value || "").trim();
  return ADMIN_FEATURE_LABELS[raw.toLowerCase()] || raw.replace(/[_-]+/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function atRiskCard(rows = [], users = []) {
  const table = usersTable(users);
  return `<div class="card" style="margin-bottom:14px">
    <h2>Talk to these users</h2>
    ${rows.length ? rows.map((row) => `<div class="sub-row">
      <span class="flag-chip ${esc(row.flag)}">${esc(FLAG_LABEL[row.flag] || row.flag)}</span>
      <strong>${esc(row.email || row.id)}</strong>
      ${envBadge(row.environment)}
      <span class="muted">${esc(row.note)}</span>
      <span class="muted">last seen ${esc(new Date(row.lastSeen).toLocaleDateString())}${row.topFeature ? ` · ${esc(adminFeatureLabel(row.topFeature))}` : ""}</span>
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
      <td>${esc(adminFeatureLabel(user.topFeature) || "—")}</td>
      <td>${esc([user.country, user.timezone].filter(Boolean).join(" · ") || "—")}</td>
      <td>${esc(user.platform || "—")}</td>
    </tr>`).join("")}</tbody>
  </table>`;
}

function scheduleUploadsCard(summary = {}) {
  const uploaders = summary.uploaders || [];
  const identified = uploaders.filter((row) => row.signedIn);
  const anonymous = uploaders.filter((row) => !row.signedIn);
  const queueFallbacks = Number(summary.queueFallbacks) || 0;
  const recoveredFallbacks = Number(summary.recoveredFallbacks) || 0;
  const unresolvedFallbacks = Math.max(0, queueFallbacks - recoveredFallbacks);
  const uploaderLabel = (row) => {
    if (row.email) return esc(row.email);
    if (row.signedIn) return "Signed-in account";
    const shortId = String(row.id || "").split(":").at(-1)?.slice(-10) || "unknown";
    return `Anonymous · ${esc(shortId)}`;
  };
  return `<div class="card" style="margin-bottom:14px">
    <div class="row" style="justify-content:space-between;align-items:flex-start">
      <div>
        <h2 style="margin:0">Schedule import outcomes</h2>
        <div class="muted" style="font-size:12.5px;margin-top:4px">One end-to-end result per import. Queue fallbacks that reached users successfully are not counted as failures.</div>
      </div>
      <span class="nbadge good">${num(summary.uniqueUploaders || 0)} uploader${summary.uniqueUploaders === 1 ? "" : "s"} · ${num(summary.identifiedUploaders || 0)} signed in · ${num(summary.anonymousUploaders || 0)} anonymous</span>
    </div>
    <div class="grid cols" style="margin:12px 0">
      ${verdictTile(num(summary.uploads || 0), "Import attempts", "deduplicated end-to-end requests")}
      ${verdictTile(num(summary.completed || 0), "Successful imports", "final extraction completed")}
      ${verdictTile(num(summary.failed || 0), "User-facing failures", "failed after all fallbacks")}
      ${verdictTile(num(recoveredFallbacks), "Recovered fallbacks", queueFallbacks ? `${num(queueFallbacks)} queue issue${queueFallbacks === 1 ? "" : "s"} · ${num(unresolvedFallbacks)} not recovered` : "no queue fallback needed")}
      ${verdictTile(num(summary.processing || 0), "In progress", "no final result yet")}
    </div>
    <div class="split" style="grid-template-columns:minmax(0,1.25fr) minmax(220px,.75fr)">
      <div style="overflow:auto">
        <table>
          <thead><tr><th>Uploader</th><th>Attempts</th><th>Succeeded</th><th>Failed</th><th>Recovered</th><th>Last upload</th><th>Mode</th><th>Platform</th></tr></thead>
          <tbody>${identified.map((row) => `<tr>
            <td><strong>${uploaderLabel(row)}</strong>${!row.email ? `<div class="muted" style="font-size:11.5px">${esc(String(row.id || "").slice(-14))}</div>` : ""}</td>
            <td>${num(row.uploads)}</td>
            <td>${num(row.completed)}</td>
            <td>${row.failed ? `<span class="nbadge amber">${num(row.failed)}</span>` : "0"}</td>
            <td>${row.recoveredFallbacks ? `<span class="nbadge good">${num(row.recoveredFallbacks)}</span>` : "0"}</td>
            <td>${row.lastUpload ? esc(new Date(row.lastUpload).toLocaleString()) : "—"}</td>
            <td>${esc((row.modes || []).join(", ") || "schedule")}</td>
            <td>${esc(row.platform || "unknown")}</td>
          </tr>`).join("") || `<tr><td colspan="8" class="empty">No signed-in schedule imports in this range.</td></tr>`}</tbody>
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
  const items = (adoption.features || []).map((f) => ({ label: f.label === "webapp" ? "Web app" : adminFeatureLabel(f.label), count: f.count }));
  return `<div class="card" style="margin-bottom:14px">
    <div class="row" style="justify-content:space-between">
      <h2 style="margin:0">Feature discovery</h2>
      <span class="muted" style="font-size:12px">of ${num(adoption.totalUsers)} users in range</span>
    </div>
    <div class="muted" style="font-size:12.5px;margin-bottom:8px">Users who've ever opened each area — the gap to ${num(adoption.totalUsers)} is exactly who the in-app/push nudges target.</div>
    ${bars(items)}
  </div>`;
}

const ADMIN_EVENT_LABELS = {
  workspace_source_ready: "Study source ready",
  workspace_source_added: "Study source added",
  workspace_source_failed: "Study source failed",
  workspace_course_saved: "Study course saved",
  workspace_course_deleted: "Study course deleted",
  workspace_events_published: "Study events published",
  workspace_study_plan_published: "Study plan published",
  workspace_event_linked: "Study event linked",
  workspace_event_unlinked: "Study event unlinked",
  workspace_event_deleted: "Study event deleted",
  workspace_item_saved: "Study item saved",
  workspace_item_deleted: "Study item deleted",
  workspace_flashcards_generated: "Study cards generated",
  workspace_flashcards_generation_failed: "Study cards generation failed",
  workspace_flashcard_session_completed: "Study session completed",
  study_companion_impression: "Class-review prompt viewed",
  study_companion_action: "Class-review prompt action",
  study_materials_notification_opened: "Course-material prompt opened",
  study_flashcards_notification_opened: "Study-card notification opened",
  paywall_shown: "Legacy paywall view",
  purchase_started: "Legacy purchase started",
  purchase_completed: "Legacy purchase completed",
};
function adminEventLabel(name) {
  return ADMIN_EVENT_LABELS[name] || name || "event";
}

function acquisitionCard(dashboard) {
  const acq = dashboard.acquisition || { rows: [] };
  const site = dashboard.site || {};
  return `<div class="card" style="margin-bottom:14px">
    <div class="row" style="justify-content:space-between">
      <h2 style="margin:0">Acquisition signals — website and app kept distinct</h2>
      <span class="muted" style="font-size:12px">Tagged new app identities: ${num(acq.attributedStarts || 0)} / ${num(acq.totalAppStarts || 0)}</span>
    </div>
    <div style="overflow:auto">
      <table>
        <thead><tr><th>First-touch source</th><th>Site sessions</th><th>Sessions with CTA</th><th>CTA session rate</th><th>Tagged new app identities*</th></tr></thead>
        <tbody>${(acq.rows || []).map((row) => `<tr>
          <td><strong>${esc(row.source)}</strong></td>
          <td>${num(row.visits)}</td>
          <td>${num(row.ctaSessions)}</td>
          <td>${row.ctaRate != null ? `${row.ctaRate}%` : `<span class="nbadge">small n</span>`}</td>
          <td>${row.installs != null ? num(row.installs) : "—"}</td>
        </tr>`).join("") || `<tr><td colspan="5" class="empty">No tagged traffic this window — direct/unattributed visits are not guessed into a channel.</td></tr>`}</tbody>
      </table>
    </div>
    <div class="muted" style="font-size:12px;margin-top:6px">*App identities carrying a first-touch tag in Fasti analytics; this is not a user-level website-to-install join or proof that a site session caused an install. ${num(acq.unattributedInstalls || 0)} new observed app identity/identities have no usable tag.</div>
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
        <div class="event-main"><strong>${esc(adminEventLabel(event.name))} ${event.target ? `· ${esc(event.target)}` : ""}</strong>
        <span class="muted">${esc([event.email || "anonymous", event.screen, adminFeatureLabel(event.feature), event.platform].filter(Boolean).join(" · "))}</span></div>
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

const SEGMENTS = [
  { id: "real", label: "Real users" },
  { id: "sandbox", label: "Sandbox / test" },
  { id: "all", label: "All" },
];

const PLATFORMS = [
  { id: "all", label: "All platforms" },
  { id: "android", label: "Android" },
  { id: "ios", label: "iOS" },
  { id: "web", label: "Web" },
];

async function loadAnalytics(opts = {}) {
  const host = $("tab-analytics");
  const currentDays = $("a-days")?.value || "30";
  const currentSeg = $("a-seg")?.value || "real";
  const currentPlatform = $("a-platform")?.value || analyticsPlatform || "all";
  const currentThrough = $("a-through")?.value || "";
  const requestedBuildFilter = $("a-build")?.value ?? analyticsBuildFilter;
  if (!opts.quiet) host.innerHTML = `<div class="card"><div class="spinner"></div></div>`;
  try {
    const params = new URLSearchParams({ days: String(currentDays), segment: String(currentSeg), platform: String(currentPlatform) });
    if (currentThrough) params.set("through", currentThrough);
    if (opts.force) params.set("refresh", "1");
    if (requestedBuildFilter.startsWith("min:")) params.set("minBuild", requestedBuildFilter.slice(4));
    else if (requestedBuildFilter) params.set("appVersion", requestedBuildFilter);
    const { dashboard } = await api(`/api/portal/admin/analytics?${params.toString()}`);
    const verdict = dashboard.verdict || {};
    const revenue = dashboard.revenue || null;
    const coverage = dashboard.coverage || {};
    const seg = dashboard.segments || { active: currentSeg, real: {}, sandbox: {}, unknown: {} };
    const activePlatform = dashboard.productMetrics?.platform || dashboard.platform || currentPlatform;
    const activeBuildFilter = dashboardBuildFilterValue(dashboard, requestedBuildFilter);
    analyticsBuildFilter = activeBuildFilter;
    try {
      if (activeBuildFilter) localStorage.setItem("fasti-analytics-build-filter", activeBuildFilter);
      else localStorage.removeItem("fasti-analytics-build-filter");
    } catch {
      /* storage may be unavailable */
    }
    const updated = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    const shortCoverage = coverage.startDay && coverage.startDay > dashboard.rangeStartDay;
    const hiddenSandbox = (seg.active === "real" && seg.sandbox?.users) ? seg.sandbox.users : 0;
    analyticsPlatform = activePlatform;
    host.innerHTML = `
      <div class="analytics-header">
        <div>
          <h1 style="margin:0;font-size:24px">Growth dashboard</h1>
          <div class="muted" style="font-size:13px">The shortest path from “what happened?” to “what should I improve next?”</div>
          <div class="analytics-updated">Last updated ${esc(updated)} · refreshes when opened or manually refreshed</div>
        </div>
      </div>
      <div class="analytics-filter-panel">
        <div class="filter-panel-top">
          <div>
            <div class="filter-title">Platform view</div>
            <div class="platform-switch" role="tablist" aria-label="Platform filter">
              ${PLATFORMS.map((item) => `<button type="button" class="platform-option${item.id === activePlatform ? " active" : ""}" data-analytics-platform="${item.id}" role="tab" aria-selected="${item.id === activePlatform}">${item.label.replace(" platforms", "")}</button>`).join("")}
            </div>
          </div>
          <button id="a-refresh" class="btn ghost sm">Refresh data</button>
        </div>
        <div class="filter-grid">
          <label class="filter-control">Audience
            <select id="a-seg" aria-label="Audience segment" title="Real hides confirmed TestFlight/sandbox testers">
              ${SEGMENTS.map((s) => `<option value="${s.id}"${s.id === seg.active ? " selected" : ""}>${s.label}</option>`).join("")}
            </select>
          </label>
          <label class="filter-control">Date range
            <select id="a-days" aria-label="Analytics range">
              ${[7, 14, 30, 60, 90, 180].map((d) => `<option value="${d}"${String(d) === String(dashboard.rangeDays) ? " selected" : ""}>Last ${d} days</option>`).join("")}
            </select>
          </label>
          <label class="filter-control">Through (Toronto)
            <input id="a-through" type="date" value="${esc(dashboard.throughDay || "")}" max="${esc(dashboard.latestCompleteDay || dashboard.throughDay || "")}" aria-label="Analytics cutoff date" title="Uses complete Toronto calendar days only">
          </label>
          <label class="filter-control">Release build
            <select id="a-build" aria-label="Analytics release build filter" title="Filter product analytics to an app or Web release build">
              ${buildFilterOptions(dashboard, activeBuildFilter)}
            </select>
          </label>
        </div>
      </div>
      <div class="seg-bar">
        <span class="muted">Showing <strong style="color:var(--text)">${esc(PLATFORMS.find((item) => item.id === activePlatform)?.label || activePlatform)}</strong> · <strong style="color:var(--text)">${esc(SEGMENTS.find((s) => s.id === seg.active)?.label || seg.active)}</strong> · ${num(seg.real?.users || 0)} real · ${num(seg.sandbox?.users || 0)} sandbox · ${num(seg.unknown?.users || 0)} unclassified</span>
        ${hiddenSandbox ? `<span class="nbadge amber">${num(hiddenSandbox)} test user${hiddenSandbox === 1 ? "" : "s"} hidden</span>` : ""}
      </div>
      ${coverage.truncated || shortCoverage ? `<div class="card" style="margin-bottom:14px;border-color:var(--warn);padding:10px 16px"><span class="muted" style="font-size:12.5px">⚠ ${coverage.truncated ? "The 100,000-event safety cap was reached; user, activation, and retention counts are partial and should not be used as totals." : `The oldest event currently available is ${esc(coverage.startDay)}; there are no earlier records in the loaded history for this report.`} ${num(coverage.days || 0)} observed day(s) are loaded through ${esc(dashboard.throughDay || "")}.</span></div>` : ""}
      ${alertsHtml(dashboard.alerts)}
      ${trackingHealthCard(dashboard.trackingHealth)}
      ${retentionHeroCard(dashboard)}
      ${primaryMetricsCard(dashboard)}
      ${featureUsageCard(dashboard)}
      ${studyLoopCard(dashboard.studyLoop)}
      ${activationCard(dashboard.activation, verdict, dashboard.funnels?.growthSignals, dashboard.coverage, dashboard.rangeDays, dashboard.rangeStartDay)}
      ${activationOutcomesCard(dashboard.funnels?.outcomes)}
      ${subscriptionOutcomesCard(revenue.subscriptionOutcomes, dashboard.throughDay)}
      ${dashboard.funnels?.experiences?.length ? `<section class="card" style="margin-bottom:14px"><h3>Experience versions · observed adoption</h3><p class="muted">Distinct reconciled users within the selected range and filters. Versions can overlap; these are not ordered conversion funnels or proof of uplift. Share activation requires events loaded after a successful claim, not a link click. Flow/paywall versions are explicit onboarding metadata; blank means the event came from another surface or an older build.</p><div style="overflow-x:auto"><table><thead><tr><th>Version</th><th>Users</th><th>Onboarding flow</th><th>Paywall</th><th>Imports accepted</th><th>Update reviewed / applied</th><th>Inline offer viewed / selected</th><th>Share claimed / loaded</th></tr></thead><tbody>${dashboard.funnels.experiences.map((row) => `<tr><td>${esc(row.version)}</td><td>${num(row.users)}</td><td>${esc((row.flowVersions || []).join(", ") || "—")}</td><td>${esc((row.paywallVersions || []).join(", ") || "—")}</td><td>${num(row.importsAccepted)}</td><td>${num(row.updateReviewers)} / ${num(row.updateAppliers)}</td><td>${num(row.inlineOfferViewers)} / ${num(row.inlineOfferSelectors)}</td><td>${num(row.shareClaimants)} / ${num(row.shareActivated)}</td></tr>`).join("")}</tbody></table></div></section>` : ""}
      ${scheduleUploadsCard(dashboard.scheduleUploads)}
      <details class="card" style="margin-bottom:14px">
        <summary class="secondary-summary">More admin detail — revenue, billing, acquisition, and user follow-up</summary>
        <div style="margin-top:14px">
          ${moneyBand(revenue)}
          ${paywallCard(dashboard.paywallFunnel, revenue, dashboard.funnels?.paywall?.latestErrors || [])}
          ${atRiskCard(dashboard.atRisk || [], dashboard.users || [])}
          ${acquisitionCard(dashboard)}
          ${discoveryNudgesCard(dashboard)}
        </div>
      </details>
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
    host.querySelectorAll("[data-analytics-platform]").forEach((button) => button.addEventListener("click", () => {
      analyticsPlatform = button.dataset.analyticsPlatform || "all";
      loadAnalytics();
    }));
    $("a-days").addEventListener("change", () => loadAnalytics());
    $("a-through").addEventListener("change", () => loadAnalytics());
    $("a-seg").addEventListener("change", () => loadAnalytics());
    $("a-build").addEventListener("change", () => loadAnalytics());
    $("a-refresh").addEventListener("click", () => loadAnalytics({ force: true }));
    $("a-ask").addEventListener("click", runAnalyticsAI);
    host.querySelectorAll("[data-aq]").forEach((button) => button.addEventListener("click", () => {
      $("a-question").value = button.dataset.aq || "";
      runAnalyticsAI();
    }));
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
  const out = $("a-answer");
  if (out) out.innerHTML = `<div class="spinner"></div>`;
  try {
    const buildFilter = $("a-build")?.value || "";
    const body = { question, days: Number($("a-days")?.value) || 30, segment: $("a-seg")?.value || "real", platform: analyticsPlatform || "all" };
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
    const btn = $("a-ask");
    if (btn) btn.disabled = false;
  }
}

// ── admin: feedback ──────────────────────────────────────────────────────────────
async function loadFeedback() {
  const host = $("tab-feedback");
  host.innerHTML = `<div class="card"><div class="spinner"></div></div>`;
  try {
    const { entries, count, cancellationReasons = {} } = await api("/api/portal/admin/feedback?limit=150");
    const cancellationReasonLabels = {
      too_expensive: "Too expensive",
      missing_features: "Missing features",
      not_what_expected: "Not what I expected",
      not_using_enough: "Not using it enough",
      switched_app: "Switched apps",
      technical_issues: "Technical issues",
      other: "Other",
      not_provided: "No reason selected",
    };
    const cancellationReasonSummary = Object.entries(cancellationReasons)
      .sort((a, b) => b[1] - a[1])
      .map(([reason, n]) => `<span class="nbadge amber">${esc(cancellationReasonLabels[reason] || reason)} · ${num(n)}</span>`)
      .join(" ");
    host.innerHTML = `
      <div class="card" style="margin-bottom:14px">
        <div class="row" style="justify-content:space-between">
          <h2 style="margin:0">Feedback · ${num(count)}</h2>
          <div class="row">
            <button id="f-sum" class="btn ghost sm">AI summary</button>
            <button id="f-pri" class="btn ghost sm">Fix priorities</button>
            <button id="f-flashcard" class="btn ghost sm">Flashcard repair prompt</button>
          </div>
        </div>
        <div id="f-ai" style="margin-top:12px"></div>
        ${cancellationReasonSummary ? `<div style="margin-top:12px"><strong style="font-size:13px">Cancellation reasons</strong><div class="row" style="gap:7px;flex-wrap:wrap;margin-top:7px">${cancellationReasonSummary}</div></div>` : ""}
      </div>
      <div class="card" style="margin-bottom:14px">
        <div class="row" style="align-items:flex-end;gap:10px;flex-wrap:wrap">
          <label style="flex:1;min-width:220px"><span class="muted" style="display:block;font-size:12px;margin:0 0 5px">Implemented recommendation</span><input id="f-idea" maxlength="120" value="Implemented community feedback" /></label>
          <label style="width:104px"><span class="muted" style="display:block;font-size:12px;margin:0 0 5px">XP each</span><input id="f-xp" type="number" min="1" max="500" value="100" /></label>
          <label class="row muted" style="font-size:12px;min-height:40px;gap:7px"><input id="f-theme" type="checkbox" /> Co-founder theme (eligible general feedback only)</label>
          <button id="f-implement" class="btn sm" disabled>Mark implemented</button>
        </div>
        <div id="f-selection-note" class="muted" style="margin-top:10px;font-size:12px">Select verified contributors to reward XP and the theme. Anonymous feedback can still be marked implemented.</div>
        <div id="f-action" style="margin-top:10px"></div>
      </div>
      <div class="card">${entries.map((e) => {
        const selectable = e.status !== "implemented" && e.kind !== "cancellation";
        const cancellationReason = e.kind === "cancellation" && e.reasonCode
          ? `<span class="nbadge amber">Reason: ${esc(cancellationReasonLabels[e.reasonCode] || e.reasonCode)}</span>`
          : "";
        const reward = e.reward ? ` · ${num(e.reward.xp)} XP${e.reward.themeId ? " · Co-founder theme" : ""}` : "";
        const fc = e.flashcardContext;
        const taxonomy = fc?.taxonomy ? [fc.taxonomy.subject, fc.taxonomy.subcategory, fc.taxonomy.specialization].filter(Boolean).join(" › ") : "";
        const flashcardDetails = fc ? `<div style="margin-top:9px;padding:10px 12px;border-radius:10px;background:var(--bg-soft);font-size:12px;line-height:1.5">
          <strong>${esc(fc.courseCode || fc.courseName || "Course")} · ${esc(fc.cardType || "card")}${fc.topic ? ` · ${esc(fc.topic)}` : ""}</strong>
          ${taxonomy ? `<div class="muted">${esc(taxonomy)}</div>` : ""}
          <div style="margin-top:5px"><strong>Question:</strong> ${esc(fc.question || "")}</div>
          <div><strong>Expected answer:</strong> ${esc(fc.answer || "")}</div>
          ${fc.materialLabels?.length ? `<div class="muted"><strong>Materials:</strong> ${esc(fc.materialLabels.join(" · "))}</div>` : ""}
          ${fc.assessmentLabels?.length ? `<div class="muted"><strong>Assessment targets:</strong> ${esc(fc.assessmentLabels.join(" · "))}</div>` : ""}
          <div class="nbadge" style="margin-top:6px">XP-only reward</div>
        </div>` : "";
        return `<label class="feedback-item" style="display:flex;gap:12px;cursor:${selectable ? "pointer" : "default"};opacity:${selectable ? "1" : ".72"}">
          <input class="f-select" data-kind="${esc(e.kind || "general")}" type="checkbox" value="${esc(e.id)}" ${selectable ? "" : "disabled"} style="width:18px;height:18px;margin-top:3px;accent-color:var(--accent)" />
          <span style="min-width:0;flex:1">
            <span style="display:flex;gap:7px;align-items:center;flex-wrap:wrap;margin-bottom:4px"><strong>${esc(e.kind || "general")}</strong><span class="nbadge">${esc(e.status || "new")}</span>${cancellationReason}${e.userUid ? `<span class="nbadge good">Verified contributor</span>` : `<span class="nbadge amber">No reward account</span>`}</span>
            <span style="display:block">${esc(e.message || "")}</span>
            ${flashcardDetails}
            <span class="meta">${esc(e.email || "anonymous")} · ${esc(e.page || "")} · ${esc(e.platform || "")} · ${e.createdAt ? esc(new Date(e.createdAt).toLocaleString()) : ""}${e.ideaKey ? ` · ${esc(e.ideaKey)}` : ""}${reward}</span>
          </span>
        </label>`;
      }).join("") || `<div class="muted">No feedback yet.</div>`}</div>`;
    $("f-sum").addEventListener("click", () => runFeedbackAI("summary"));
    $("f-pri").addEventListener("click", () => runFeedbackAI("priorities"));
    $("f-flashcard").addEventListener("click", () => runFeedbackAI("flashcards/prompt"));
    const updateSelection = () => {
      const selected = [...host.querySelectorAll(".f-select:checked")];
      const flashcardCount = selected.filter((input) => input.dataset.kind === "flashcard").length;
      const themeEligibleCount = selected.length - flashcardCount;
      const themeInput = $("f-theme");
      themeInput.disabled = selected.length > 0 && themeEligibleCount === 0;
      if (themeInput.disabled) themeInput.checked = false;
      $("f-implement").disabled = selected.length === 0;
      $("f-selection-note").textContent = selected.length
        ? `${selected.length} feedback item${selected.length === 1 ? "" : "s"} selected. Each verified contributor is rewarded once.${flashcardCount ? ` ${flashcardCount} flashcard report${flashcardCount === 1 ? " is" : "s are"} XP-only.${themeEligibleCount ? " Any enabled theme reward applies only to the other selected feedback." : ""}` : ""}`
        : "Select verified contributors to reward XP and the theme. Anonymous feedback can still be marked implemented.";
    };
    host.querySelectorAll(".f-select").forEach((input) => input.addEventListener("change", updateSelection));
    $("f-implement").addEventListener("click", () => implementSelectedFeedback(host));
  } catch (e) {
    host.innerHTML = `<div class="card err">${esc(e?.message || "Could not load feedback.")}</div>`;
  }
}

async function implementSelectedFeedback(host) {
  const entryIds = [...host.querySelectorAll(".f-select:checked")].map((input) => input.value);
  if (!entryIds.length) return;
  const button = $("f-implement");
  const out = $("f-action");
  button.disabled = true;
  out.innerHTML = `<div class="spinner"></div>`;
  try {
    const result = await api("/api/portal/admin/feedback/implement", {
      method: "POST",
      body: JSON.stringify({
        entryIds,
        ideaKey: $("f-idea").value.trim(),
        xp: Number($("f-xp").value) || 100,
        unlockCofounderTheme: $("f-theme").checked,
      }),
    });
    out.innerHTML = `<div class="nbadge good">Implemented ${num(result.updated)} · rewarded ${num(result.rewarded)} · theme unlocks ${num(result.themeUnlocks)}</div>`;
    window.setTimeout(() => loadFeedback(), 550);
  } catch (e) {
    out.innerHTML = `<div class="err">${esc(e?.message || "Could not issue feedback rewards.")}</div>`;
    button.disabled = false;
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

// ── admin: server-driven What's New ─────────────────────────────────────────
const whatsNewThemes = [
  "default", "ocean", "sunset", "mint", "forest", "lavender", "rose", "amber", "midnight", "lagoon", "candy",
  "halloween", "backToSchool", "canadaDay", "cofounder",
];

function localDateTimeValue(ms) {
  const date = new Date(Number(ms) || Date.now());
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 16);
}

function isoFromLocalInput(value) {
  if (!value) return null;
  const ms = new Date(value).getTime();
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

function whatsNewForm(item = null, themes = []) {
  const options = (themes.length ? themes : whatsNewThemes.map((id) => ({ id, label: id })))
    .map((theme) => `<option value="${esc(theme.id)}"${item?.visualTheme === theme.id ? " selected" : ""}>${esc(theme.label || theme.id)}</option>`).join("");
  return `<div class="card" style="margin-bottom:14px">
    <div class="toolbar"><div><h2 style="margin:0">Publish to every app user</h2><div class="muted" style="font-size:12px">Schedule an announcement, promotion, or theme spotlight. Changes are live without an app build.</div></div><span class="nbadge good">server-driven</span></div>
    <div class="grid" style="grid-template-columns:repeat(3,minmax(0,1fr));gap:10px">
      <label><span class="muted" style="display:block;font-size:12px;margin-bottom:5px">Stable ID</span><input id="wn-id" maxlength="120" placeholder="semester-planning-2026" value="${esc(item?.id || "")}" /></label>
      <label><span class="muted" style="display:block;font-size:12px;margin-bottom:5px">Type</span><select id="wn-kind"><option value="new"${item?.kind === "new" || !item ? " selected" : ""}>Announcement</option><option value="theme"${item?.kind === "theme" ? " selected" : ""}>Theme promotion</option><option value="deal"${item?.kind === "deal" ? " selected" : ""}>Offer / deal</option></select></label>
      <label><span class="muted" style="display:block;font-size:12px;margin-bottom:5px">Destination tab</span><select id="wn-tab"><option value="home"${item?.destination?.tab === "home" || !item ? " selected" : ""}>Today</option><option value="calendar"${item?.destination?.tab === "calendar" ? " selected" : ""}>Calendar</option><option value="assistant"${item?.destination?.tab === "assistant" ? " selected" : ""}>Planner</option><option value="courses"${item?.destination?.tab === "courses" ? " selected" : ""}>Courses</option><option value="money"${item?.destination?.tab === "money" ? " selected" : ""}>Money</option><option value="people"${item?.destination?.tab === "people" ? " selected" : ""}>People</option><option value="settings"${item?.destination?.tab === "settings" ? " selected" : ""}>Settings</option></select></label>
    </div>
    <div class="grid" style="grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin-top:10px">
      <label><span class="muted" style="display:block;font-size:12px;margin-bottom:5px">Title</span><input id="wn-title" maxlength="120" style="width:100%" placeholder="Make your week feel lighter" value="${esc(item?.title || "")}" /></label>
      <label><span class="muted" style="display:block;font-size:12px;margin-bottom:5px">Button label</span><input id="wn-action" maxlength="80" style="width:100%" placeholder="Explore" value="${esc(item?.action || "Explore")}" /></label>
    </div>
    <label style="display:block;margin-top:10px"><span class="muted" style="display:block;font-size:12px;margin-bottom:5px">Message</span><textarea id="wn-body" maxlength="320" style="width:100%;min-height:86px" placeholder="Explain the value in one short, useful message.">${esc(item?.body || "")}</textarea></label>
    <div class="grid" style="grid-template-columns:repeat(4,minmax(0,1fr));gap:10px;margin-top:10px">
      <label><span class="muted" style="display:block;font-size:12px;margin-bottom:5px">Publish at</span><input id="wn-publish" type="datetime-local" style="width:100%" value="${localDateTimeValue(item?.publishedAt || Date.now())}" /></label>
      <label><span class="muted" style="display:block;font-size:12px;margin-bottom:5px">Expires at (optional)</span><input id="wn-expires" type="datetime-local" style="width:100%" value="${item?.expiresAt ? localDateTimeValue(item.expiresAt) : ""}" /></label>
      <label><span class="muted" style="display:block;font-size:12px;margin-bottom:5px">Theme (for promotion)</span><select id="wn-theme"><option value="">No theme</option>${options}</select></label>
      <label><span class="muted" style="display:block;font-size:12px;margin-bottom:5px">Settings section (optional)</span><input id="wn-settings-section" maxlength="80" style="width:100%" placeholder="appearance" value="${esc(item?.destination?.settingsSection || "")}" /></label>
    </div>
    <div class="row" style="margin-top:12px;justify-content:space-between">
      <label class="row muted" style="font-size:12px;gap:7px"><input id="wn-daily" type="checkbox" ${item?.isDailyTheme ? "checked" : ""} /> Use as the scheduled daily theme</label>
      <label class="row muted" style="font-size:12px;gap:7px"><input id="wn-enabled" type="checkbox" ${item?.enabled !== false ? "checked" : ""} /> Published</label>
      <div class="row"><button id="wn-clear" class="btn ghost sm">Clear</button><button id="wn-save" class="btn sm">Publish</button></div>
    </div>
    <div id="wn-form-msg" style="margin-top:10px"></div>
  </div>`;
}

async function loadWhatsNew() {
  const host = $("tab-whats-new");
  host.innerHTML = `<div class="card"><div class="spinner"></div></div>`;
  try {
    const { items = [], themes = [] } = await api("/api/portal/admin/whats-new");
    host.innerHTML = `${whatsNewForm(null, themes)}<div class="card"><div class="toolbar"><h2 style="margin:0">Published and scheduled messages · ${num(items.length)}</h2><button id="wn-refresh" class="btn ghost sm">Refresh</button></div><div class="event-list">${items.map((item) => `<div class="event-row" style="grid-template-columns:minmax(180px,1fr) auto;align-items:center"><div class="event-main"><strong>${esc(item.title)} <span class="nbadge ${item.enabled ? "good" : "amber"}">${item.enabled ? "live" : "archived"}</span></strong><span class="muted">${esc(item.kind)} · ${item.isDailyTheme ? "daily theme · " : ""}${new Date(item.publishedAt).toLocaleString()}${item.expiresAt ? ` → ${new Date(item.expiresAt).toLocaleString()}` : ""}</span><span class="muted">${esc(item.body || "")}</span></div><div class="row"><button class="btn ghost sm wn-edit" data-id="${esc(item.id)}">Edit</button>${item.enabled ? `<button class="btn ghost sm wn-archive" data-id="${esc(item.id)}">Archive</button>` : ""}</div></div>`).join("") || `<div class="empty">No remote messages yet. The app will keep its bundled fallback until you publish one.</div>`}</div></div>`;
    const setForm = (item) => { host.querySelector(".card")?.remove(); host.insertAdjacentHTML("afterbegin", whatsNewForm(item, themes)); bindWhatsNewForm(themes); };
    bindWhatsNewForm(themes);
    host.querySelectorAll(".wn-edit").forEach((button) => button.addEventListener("click", () => {
      const item = items.find((candidate) => candidate.id === button.dataset.id);
      if (item) setForm(item);
    }));
    host.querySelectorAll(".wn-archive").forEach((button) => button.addEventListener("click", async () => {
      if (!confirm("Archive this message for future users?")) return;
      button.disabled = true;
      try { await api(`/api/portal/admin/whats-new/${encodeURIComponent(button.dataset.id)}`, { method: "DELETE" }); await loadWhatsNew(); }
      catch (e) { alert(e?.message || "Could not archive message."); button.disabled = false; }
    }));
    $("wn-refresh").addEventListener("click", loadWhatsNew);
  } catch (e) {
    host.innerHTML = `<div class="card err">${esc(e?.message || "Could not load What's New.")}</div>`;
  }
}

function bindWhatsNewForm(themes) {
  const kind = $("wn-kind");
  const theme = $("wn-theme");
  const daily = $("wn-daily");
  const syncThemeState = () => {
    const isTheme = kind.value === "theme";
    theme.disabled = !isTheme;
    daily.disabled = !isTheme;
    if (!isTheme) { theme.value = ""; daily.checked = false; }
  };
  kind.addEventListener("change", syncThemeState);
  syncThemeState();
  $("wn-clear").addEventListener("click", () => loadWhatsNew());
  $("wn-save").addEventListener("click", async () => {
    const button = $("wn-save");
    const msg = $("wn-form-msg");
    button.disabled = true; msg.innerHTML = `<div class="spinner"></div>`;
    try {
      const publishAt = isoFromLocalInput($("wn-publish").value);
      const expiresAt = isoFromLocalInput($("wn-expires").value);
      const payload = {
        id: $("wn-id").value.trim(), kind: kind.value, title: $("wn-title").value.trim(), body: $("wn-body").value.trim(), action: $("wn-action").value.trim(),
        publishedAt: publishAt, expiresAt, visualTheme: theme.value || undefined, isDailyTheme: daily.checked, enabled: $("wn-enabled").checked,
        destination: { tab: $("wn-tab").value, settingsSection: $("wn-settings-section").value.trim() || undefined, settingsTheme: theme.value || undefined },
      };
      const result = await api("/api/portal/admin/whats-new", { method: "POST", body: JSON.stringify(payload) });
      msg.innerHTML = `<span class="nbadge good">Published ${esc(result.item?.id || "message")}. It will appear after the scheduled time.</span>`;
      window.setTimeout(loadWhatsNew, 500);
    } catch (e) {
      msg.innerHTML = `<span class="err">${esc(e?.message || "Could not publish message.")}</span>`;
      button.disabled = false;
    }
  });
}
