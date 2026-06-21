// Fasti partner & admin portal — Google sign-in → the live /api/portal endpoints.
// No build step: loaded as a module by portal.html. Firebase web config below is
// public by design (security is enforced server-side via verified ID tokens + the
// PORTAL_ADMIN_EMAILS allow-list).
import { initializeApp } from "https://www.gstatic.com/firebasejs/12.15.0/firebase-app.js";
import {
  getAuth, GoogleAuthProvider, signInWithCredential, signOut, onAuthStateChanged,
  setPersistence, browserLocalPersistence,
} from "https://www.gstatic.com/firebasejs/12.15.0/firebase-auth.js";

const API_BASE = "https://smartschedule-api-896231089376.us-central1.run.app";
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
  if (session.isAdmin && requestedRole === "admin") tabs.push({ id: "partners", label: "Partners" }, { id: "feedback", label: "Feedback" });
  $("tabs").innerHTML = tabs.map((t, i) => `<div class="tab${i === 0 ? " active" : ""}" data-tab="${t.id}">${t.label}</div>`).join("");
  $("tabs").querySelectorAll(".tab").forEach((el) => el.addEventListener("click", () => switchTab(el.dataset.tab)));
  showView("view-dash");
  loadOverview();
}

function switchTab(id) {
  $("tabs").querySelectorAll(".tab").forEach((el) => el.classList.toggle("active", el.dataset.tab === id));
  ["overview", "partners", "feedback"].forEach((t) => $(`tab-${t}`).classList.toggle("hidden", t !== id));
  if (id === "overview") loadOverview();
  if (id === "partners") loadPartners();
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
