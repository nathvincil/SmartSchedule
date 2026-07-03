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

async function api(path, opts = {}) {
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
renderGoogleButton();

onAuthStateChanged(auth, async (user) => {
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

function metricRows(items = []) {
  return `<table>
    <thead><tr><th>Signal</th><th>Events</th><th>People</th></tr></thead>
    <tbody>
      ${items.map((item) => `<tr>
        <td><strong>${esc(item.label)}</strong>${item.note ? `<div class="muted" style="font-size:11.5px">${esc(item.note)}</div>` : ""}</td>
        <td>${num(item.value?.events || 0)}</td>
        <td>${num(item.value?.users || 0)}</td>
      </tr>`).join("") || `<tr><td colspan="3" class="empty">No data yet.</td></tr>`}
    </tbody>
  </table>`;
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
  const w = 760, h = 220, pad = 28;
  const max = Math.max(1, ...series.flatMap((row) => [row.events || 0, row.users || 0, row.sessions || 0]));
  const point = (row, i, key) => {
    const x = pad + (series.length <= 1 ? 0 : i * (w - pad * 2) / (series.length - 1));
    const y = h - pad - ((Number(row[key]) || 0) / max) * (h - pad * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  };
  const poly = (key) => series.map((row, i) => point(row, i, key)).join(" ");
  const start = series[0]?.date || "";
  const end = series.at(-1)?.date || "";
  return `<svg class="chart" viewBox="0 0 ${w} ${h}" role="img" aria-label="Analytics trend chart">
    <line x1="${pad}" y1="${h - pad}" x2="${w - pad}" y2="${h - pad}" stroke="var(--card-border)" />
    <line x1="${pad}" y1="${pad}" x2="${pad}" y2="${h - pad}" stroke="var(--card-border)" />
    <text class="chart-label" x="${pad}" y="${h - 6}">${esc(start)}</text>
    <text class="chart-label" x="${w - pad}" y="${h - 6}" text-anchor="end">${esc(end)}</text>
    <text class="chart-label" x="${pad}" y="16">${num(max)}</text>
    <polyline fill="none" stroke="#7c6cff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" points="${poly("events")}" />
    <polyline fill="none" stroke="#18c8d8" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" points="${poly("users")}" />
    <polyline fill="none" stroke="#34d399" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" opacity=".78" points="${poly("sessions")}" />
  </svg>
  <div class="row muted" style="font-size:12px"><span style="color:#9b8cff">Events</span><span style="color:#18c8d8">Users</span><span style="color:#34d399">Sessions</span></div>`;
}

function retentionCell(point) {
  if (!point?.mature || point.rate == null) return `<span class="ret-cell ret-pending">maturing</span>`;
  const cls = point.rate >= 35 ? "ret-strong" : point.rate >= 15 ? "ret-mid" : "ret-low";
  return `<span class="ret-cell ${cls}">${num(point.rate)}%</span><div class="muted" style="font-size:11px">${num(point.users)} users</div>`;
}

function retentionTable(retention) {
  const cohorts = retention?.cohorts || [];
  const summary = retention?.summary || {};
  return `<table class="retention-table">
    <thead><tr><th>Cohort</th><th>New users</th><th>D1</th><th>D7</th><th>D14</th><th>D30</th></tr></thead>
    <tbody>
      <tr>
        <td><strong>Weighted average</strong><div class="muted" style="font-size:11.5px">Mature cohorts only</div></td>
        <td>—</td>
        <td>${retentionCell(summary.d1)}</td>
        <td>${retentionCell(summary.d7)}</td>
        <td>${retentionCell(summary.d14)}</td>
        <td>${retentionCell(summary.d30)}</td>
      </tr>
      ${cohorts.map((c) => `<tr>
        <td><strong>${esc(c.cohortDate)}</strong></td>
        <td>${num(c.users)}</td>
        <td>${retentionCell(c.d1)}</td>
        <td>${retentionCell(c.d7)}</td>
        <td>${retentionCell(c.d14)}</td>
        <td>${retentionCell(c.d30)}</td>
      </tr>`).join("") || `<tr><td colspan="6" class="empty">No cohorts yet.</td></tr>`}
    </tbody>
  </table>`;
}

function stopAnalyticsAutoRefresh() {
  if (!analyticsRefreshTimer) return;
  clearInterval(analyticsRefreshTimer);
  analyticsRefreshTimer = null;
}

function startAnalyticsAutoRefresh() {
  stopAnalyticsAutoRefresh();
  analyticsRefreshTimer = setInterval(() => {
    if (!$("tab-analytics")?.classList.contains("hidden")) loadAnalytics({ quiet: true });
  }, 30_000);
}

async function loadAnalytics(opts = {}) {
  const host = $("tab-analytics");
  const currentDays = $("a-days")?.value || "30";
  if (!opts.quiet) host.innerHTML = `<div class="card"><div class="spinner"></div></div>`;
  try {
    const { dashboard } = await api(`/api/portal/admin/analytics?days=${encodeURIComponent(currentDays)}`);
    const o = dashboard.overview || {};
    const b = dashboard.breakdowns || {};
    const f = dashboard.funnels || {};
    const users = dashboard.users || [];
    const recent = dashboard.recent || [];
    const updated = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    host.innerHTML = `
      <div class="toolbar">
        <div>
          <h2 style="margin:0">Product analytics</h2>
          <div class="muted" style="font-size:13px">Qualified app usage only: native app users plus signed-in verified web access. Anonymous web-gate traffic is filtered out.</div>
        </div>
        <div class="row">
          <span class="muted" style="font-size:12.5px">Auto-refresh 30s · updated ${esc(updated)}</span>
          <select id="a-days" aria-label="Analytics range">
            ${[7, 14, 30, 60, 90, 180].map((d) => `<option value="${d}"${String(d) === String(dashboard.rangeDays) ? " selected" : ""}>${d} days</option>`).join("")}
          </select>
          <button id="a-refresh" class="btn ghost sm">Refresh</button>
        </div>
      </div>
      <div class="grid cols" style="margin-bottom:14px">
        ${stat(num(o.users), "Unique users")}
        ${stat(num(o.sessions), "Sessions")}
        ${stat(num(o.events), "Tracked events")}
        ${stat(num(o.clicks), "Clicks")}
        ${stat(num(o.activeToday), "Active users today")}
        ${stat(num(o.active7d), "Active users 7d")}
        ${stat(num(o.knownUsers), "Signed-in users")}
        ${stat(num(o.avgEventsPerSession), "Events / session")}
      </div>
      <div class="split" style="margin-bottom:14px">
        <div class="card">
          <h2>Daily trend</h2>
          ${lineChart(dashboard.series || [])}
        </div>
        <div class="card ai-box">
          <h2>Ask AI about strategy</h2>
          <div class="muted" style="font-size:12.5px">Ask about growth, retention, popular features, weak spots, or what to build next.</div>
          <textarea id="a-question" placeholder="Example: What should I improve next based on usage?"></textarea>
          <div class="row">
            <button id="a-ask" class="btn sm">Ask AI</button>
            <button class="btn ghost sm" data-aq="Which features should I double down on this week?">Feature bets</button>
            <button class="btn ghost sm" data-aq="Where are users dropping off or showing weak engagement?">Drop-off</button>
          </div>
          <div id="a-answer" class="answer"></div>
        </div>
      </div>
      <div class="card" style="margin-bottom:14px">
        <div class="row" style="justify-content:space-between">
          <div>
            <h2 style="margin:0">Retention cohorts</h2>
            <div class="muted" style="font-size:12.5px">Users grouped by first seen date. D1/D7/D14/D30 show who returned on that exact day.</div>
          </div>
          <div class="row muted" style="font-size:12px"><span class="ret-cell ret-strong">strong</span><span class="ret-cell ret-mid">ok</span><span class="ret-cell ret-low">weak</span></div>
        </div>
        <div style="overflow:auto;margin-top:12px">${retentionTable(dashboard.retention)}</div>
      </div>
      <div class="mini-grid" style="margin-bottom:14px">
        <div class="card"><h2>Most-used features</h2>${bars(b.features)}</div>
        <div class="card"><h2>Top screens</h2>${bars(b.screens)}</div>
        <div class="card"><h2>Top clicks</h2>${bars(b.clicks)}</div>
        <div class="card"><h2>Where unique users are</h2>${bars(b.countries?.length ? b.countries : b.timezones)}</div>
        <div class="card"><h2>Platforms by unique users</h2>${bars(b.platforms)}</div>
        <div class="card"><h2>Paths</h2>${bars(b.paths)}</div>
      </div>
      <div class="mini-grid" style="margin-bottom:14px">
        <div class="card"><h2>Paywall funnel</h2>${metricRows([
          { label: "Seen", value: f.paywall?.views },
          { label: "Skipped", value: f.paywall?.skips },
          { label: "Navigated inside", value: f.paywall?.navigations, note: "Plan, billing, terms, restore, or manage taps" },
          { label: "CTA tapped", value: f.paywall?.ctaClicks },
          { label: "Purchase started", value: f.paywall?.purchasesStarted },
          { label: "Purchase succeeded", value: f.paywall?.purchasesSucceeded },
          { label: "Purchase cancelled", value: f.paywall?.purchasesCancelled },
          { label: "Restore found nothing", value: f.paywall?.restoreEmpty },
          { label: "Errors", value: f.paywall?.errors },
        ])}</div>
        <div class="card"><h2>Review prompt</h2>${metricRows([
          { label: "Prompt requested", value: f.reviewPrompt?.views, note: "Native Apple/Google card request" },
          { label: "OS request sent", value: f.reviewPrompt?.requested },
          { label: "Manual rate taps", value: f.reviewPrompt?.manualRequests },
          { label: "Store page opens", value: f.reviewPrompt?.storeNavigations },
        ])}</div>
        <div class="card"><h2>Growth signals</h2>${metricRows([
          { label: "Onboarding completed", value: f.growthSignals?.onboardingCompleted },
          { label: "Imports started", value: f.growthSignals?.importsStarted },
          { label: "Imports ready", value: f.growthSignals?.importsReady },
          { label: "Events saved", value: f.growthSignals?.eventsCreated },
          { label: "Event tasks saved", value: f.growthSignals?.eventTasksSaved },
          { label: "Money entries saved", value: f.growthSignals?.moneyEntriesSaved },
          { label: "Money goals saved", value: f.growthSignals?.moneyGoalsSaved },
          { label: "Work profiles saved", value: f.growthSignals?.workProfilesSaved },
          { label: "Workspace saved", value: f.growthSignals?.workspaceCoursesSaved },
          { label: "Workspace items saved", value: f.growthSignals?.workspaceItemsSaved },
          { label: "Workspace sources added", value: f.growthSignals?.workspaceSourcesAdded },
        ])}</div>
      </div>
      <div class="card" style="margin-bottom:14px">
        <h2>Latest paywall errors</h2>
        <div class="muted" style="font-size:12.5px;margin-bottom:10px">Operational failures only. User cancellations and empty restores are counted in their own funnel rows.</div>
        ${paywallErrorsTable(f.paywall?.latestErrors || [])}
      </div>
      <div class="card" style="margin-bottom:14px">
        <h2>Users</h2>
        ${users.length ? `<table>
          <thead><tr><th>User</th><th>Last seen</th><th>Sessions</th><th>Events</th><th>Clicks</th><th>Top feature</th><th>Where</th><th>Platform</th></tr></thead>
          <tbody>${users.map((u) => `<tr>
            <td><strong>${esc(u.email || "Anonymous")}</strong><div class="muted" style="font-size:11.5px">${esc(u.anonymous ? u.id : "signed in")}</div></td>
            <td>${u.lastSeen ? esc(new Date(u.lastSeen).toLocaleString()) : "—"}</td>
            <td>${num(u.sessions)}</td>
            <td>${num(u.events)}</td>
            <td>${num(u.clicks)}</td>
            <td>${esc(u.topFeature || "—")}</td>
            <td>${esc([u.country, u.timezone].filter(Boolean).join(" · ") || "—")}</td>
            <td>${esc(u.platform || "—")}</td>
          </tr>`).join("")}</tbody>
        </table>` : `<div class="empty">No users tracked yet. Open the app once after deploying the tracker.</div>`}
      </div>
      <div class="card">
        <h2>Recent events</h2>
        <div class="event-list">${recent.map((e) => `<div class="event-row">
          <div class="muted">${e.createdAt ? esc(new Date(e.createdAt).toLocaleString()) : ""}</div>
          <div class="event-main">
            <strong>${esc(e.name || "event")} ${e.target ? `· ${esc(e.target)}` : ""}</strong>
            <span class="muted">${esc([e.email || "anonymous", e.screen, e.feature, e.country || e.timezone, e.platform].filter(Boolean).join(" · "))}</span>
          </div>
        </div>`).join("") || `<div class="empty">No recent events.</div>`}</div>
      </div>`;
    $("a-days").addEventListener("change", loadAnalytics);
    $("a-refresh").addEventListener("click", loadAnalytics);
    $("a-ask").addEventListener("click", runAnalyticsAI);
    host.querySelectorAll("[data-aq]").forEach((button) => button.addEventListener("click", () => {
      $("a-question").value = button.dataset.aq || "";
      runAnalyticsAI();
    }));
    startAnalyticsAutoRefresh();
  } catch (e) {
    host.innerHTML = `<div class="card err">${esc(e?.message || "Could not load analytics.")}</div>`;
  }
}

async function runAnalyticsAI() {
  const question = $("a-question").value.trim();
  const out = $("a-answer");
  if (!question) { out.innerHTML = `<div class="err">Ask a question first.</div>`; return; }
  $("a-ask").disabled = true;
  out.innerHTML = `<div class="spinner"></div>`;
  try {
    const r = await api("/api/portal/admin/analytics/ask", {
      method: "POST",
      body: JSON.stringify({ question, days: Number($("a-days")?.value) || 30 }),
    });
    out.innerHTML = `<pre>${esc(r.answer || "No answer returned.")}</pre>`;
  } catch (e) {
    out.innerHTML = `<div class="err">${esc(e?.message || "AI request failed.")}</div>`;
  } finally {
    $("a-ask").disabled = false;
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
