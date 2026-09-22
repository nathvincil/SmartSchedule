(() => {
  const config = window.FASTI_ANALYTICS_CONFIG || {};
  const API_BASE = String(config.apiBase || "https://smartschedule-api-896231089376.us-central1.run.app").replace(/\/$/, "");
  const GA_MEASUREMENT_ID = String(config.gaMeasurementId || window.FASTI_GA_MEASUREMENT_ID || "").trim();
  const APP_VERSION = String(config.appVersion || "site").slice(0, 64);
  const INSTALL_KEY = "fasti-site-install-id";
  const SESSION_KEY = "fasti-site-session-id";
  const SESSION_STARTED_KEY = "fasti-site-session-started";
  const ATTRIBUTION_KEY = "fasti-site-attribution";
  const GA_ID_RE = /^G-[A-Z0-9]+$/i;
  const scrollMilestones = new Set();
  let gaReady = false;

  const clean = (value, max = 160) => String(value ?? "").replace(/\s+/g, " ").trim().slice(0, max);

  function storageGet(store, key) {
    try { return store.getItem(key); } catch (_) { return ""; }
  }

  function storageSet(store, key, value) {
    try { store.setItem(key, value); } catch (_) { /* storage unavailable */ }
  }

  function randomId(prefix) {
    try {
      if (crypto.randomUUID) return `${prefix}_${crypto.randomUUID()}`;
    } catch (_) {
      /* fall through */
    }
    return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}`;
  }

  function installId() {
    const existing = storageGet(localStorage, INSTALL_KEY);
    if (existing) return existing;
    const fresh = randomId("site");
    storageSet(localStorage, INSTALL_KEY, fresh);
    return fresh;
  }

  function sessionId() {
    const existing = storageGet(sessionStorage, SESSION_KEY);
    if (existing) return existing;
    const fresh = randomId("session");
    storageSet(sessionStorage, SESSION_KEY, fresh);
    return fresh;
  }

  function pathWithQuery() {
    return `${location.pathname || "/"}${location.search || ""}${location.hash || ""}`.slice(0, 320);
  }

  function localeCountry(locale) {
    try {
      return new Intl.Locale(locale).region || "";
    } catch (_) {
      const match = String(locale || "").match(/[-_]([A-Za-z]{2})(?:[-_]|$)/);
      return match ? match[1].toUpperCase() : "";
    }
  }

  function referrerHost() {
    try {
      if (!document.referrer) return "";
      const url = new URL(document.referrer);
      return url.hostname.replace(/^www\./, "");
    } catch (_) {
      return "";
    }
  }

  function context() {
    const locale = clean(navigator.language || "", 40);
    let timezone = "";
    try { timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || ""; } catch (_) { timezone = ""; }
    return {
      appVersion: APP_VERSION,
      platform: "web",
      locale,
      country: localeCountry(locale),
      timezone: clean(timezone, 80),
      viewport: `${window.innerWidth || 0}x${window.innerHeight || 0}`,
      referrer: clean(document.referrer || "", 240),
      userAgent: clean(navigator.userAgent || "", 300),
    };
  }

  function parseAttributionFromUrl() {
    const params = new URLSearchParams(location.search || "");
    const out = {};
    ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "ref", "partner"].forEach((key) => {
      const value = clean(params.get(key), 120);
      if (value) out[key] = value;
    });
    if (params.has("gclid")) out.click_id_google = "present";
    if (params.has("fbclid")) out.click_id_meta = "present";
    if (params.has("ttclid")) out.click_id_tiktok = "present";
    return out;
  }

  function readAttribution() {
    try {
      const parsed = JSON.parse(localStorage.getItem(ATTRIBUTION_KEY) || "{}");
      return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
    } catch (_) {
      return {};
    }
  }

  function attribution() {
    const incoming = parseAttributionFromUrl();
    const stored = readAttribution();
    const now = new Date().toISOString();
    const landing = pathWithQuery();
    const next = { ...stored };
    if (Object.keys(incoming).length) {
      if (!stored.firstTouchedAt) {
        next.firstTouchedAt = now;
        next.firstLanding = landing;
        Object.entries(incoming).forEach(([key, value]) => { next[`first_${key}`] = value; });
      }
      Object.entries({ ...incoming, landing, touchedAt: now }).forEach(([key, value]) => { next[`last_${key}`] = value; });
      try { localStorage.setItem(ATTRIBUTION_KEY, JSON.stringify(next)); } catch (_) { /* storage unavailable */ }
    }
    return { ...next, ...incoming };
  }

  function initGa() {
    if (gaReady || !GA_ID_RE.test(GA_MEASUREMENT_ID)) return;
    gaReady = true;
    window.dataLayer = window.dataLayer || [];
    window.gtag = window.gtag || function gtagShim() { window.dataLayer.push(arguments); };
    if (window.FASTI_GA_BOOTSTRAPPED) return;
    window.FASTI_GA_BOOTSTRAPPED = true;
    window.gtag("consent", "default", {
      ad_storage: "denied",
      ad_user_data: "denied",
      ad_personalization: "denied",
      analytics_storage: "granted",
    });
    window.gtag("js", new Date());
    window.gtag("config", GA_MEASUREMENT_ID, {
      allow_google_signals: false,
      allow_ad_personalization_signals: false,
      anonymize_ip: true,
    });
    const expectedSrc = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(GA_MEASUREMENT_ID)}`;
    const hasScript = Array.from(document.scripts).some((script) => script.src === expectedSrc);
    if (!hasScript) {
      const script = document.createElement("script");
      script.async = true;
      script.src = expectedSrc;
      document.head.appendChild(script);
    }
  }

  function gaEventName(name) {
    return clean(name, 40).replace(/[^\w]/g, "_") || "event";
  }

  function sendGa(name, event) {
    initGa();
    if (!gaReady || !window.gtag) return;
    window.gtag("event", gaEventName(name), {
      event_category: event.category || "site",
      event_label: event.target || event.feature || name,
      page_path: event.path || pathWithQuery(),
      page_title: document.title,
      feature: event.feature || "marketing",
      target: event.target || "",
      ...event.meta,
    });
  }

  function track(name, input = {}) {
    const event = {
      name: clean(name, 80).replace(/[^\w:.-]/g, "_") || "site_event",
      at: new Date().toISOString(),
      category: clean(input.category || "site", 48),
      feature: clean(input.feature || "marketing", 80),
      screen: clean(input.screen || document.body?.dataset.page || "marketing", 80),
      target: clean(input.target || "", 120),
      path: clean(input.path || pathWithQuery(), 240),
      meta: {
        pageTitle: clean(document.title, 120),
        referrerHost: referrerHost(),
        ...attribution(),
        ...(input.meta || {}),
      },
    };
    sendGa(event.name, event);
    const payload = JSON.stringify({
      sessionId: sessionId(),
      context: context(),
      events: [event],
    });
    fetch(`${API_BASE}/api/analytics/site`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-SS-Install": installId(),
      },
      body: payload,
      keepalive: true,
    }).catch(() => {});
  }

  function linkLabel(el) {
    return clean(el.getAttribute("data-analytics") || el.getAttribute("aria-label") || el.textContent || el.href || "", 120);
  }

  function linkKind(url) {
    if (url.protocol === "mailto:") return "email";
    if (url.hostname.includes("apps.apple.com")) return "app_store";
    if (url.hostname.includes("play.google.com")) return "google_play";
    if (url.origin !== location.origin) return "outbound";
    if (url.pathname.startsWith("/app")) return "web_app";
    if (url.pathname.startsWith("/android-beta")) return "android_live";
    if (url.pathname.startsWith("/portal")) return "portal";
    return "internal";
  }

  function pageSection(el) {
    const section = el.closest("section, header, footer, main");
    return clean(section?.id || section?.className || section?.tagName || "", 80);
  }

  function bindClicks() {
    document.addEventListener("click", (event) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      const link = target.closest("a[href]");
      const button = target.closest("button");
      const el = link || button;
      if (!el) return;
      let href = "";
      let kind = "button";
      try {
        if (link) {
          const url = new URL(link.getAttribute("href") || "", location.href);
          href = url.href;
          kind = linkKind(url);
        }
      } catch (_) {
        href = link?.getAttribute("href") || "";
      }
      const isCta = ["app_store", "google_play", "web_app", "android_live", "email", "portal"].includes(kind) || el.classList.contains("btn") || el.classList.contains("badge") || el.classList.contains("nav-cta");
      track(kind === "outbound" ? "site_outbound_click" : isCta ? "site_cta_click" : "site_link_click", {
        target: linkLabel(el),
        meta: {
          href: clean(href, 240),
          kind,
          section: pageSection(el),
        },
      });
    }, { capture: true, passive: true });
  }

  function bindScrollDepth() {
    const check = () => {
      const doc = document.documentElement;
      const scrollable = Math.max(1, doc.scrollHeight - window.innerHeight);
      const depth = Math.max(0, Math.min(100, Math.round((window.scrollY / scrollable) * 100)));
      [25, 50, 75, 100].forEach((mark) => {
        if (depth >= mark && !scrollMilestones.has(mark)) {
          scrollMilestones.add(mark);
          track("site_scroll_depth", { target: `${mark}%`, meta: { depth: mark } });
        }
      });
    };
    window.addEventListener("scroll", check, { passive: true });
    window.addEventListener("resize", check, { passive: true });
    check();
  }

  function sendInitialSignals() {
    initGa();
    const started = storageGet(sessionStorage, SESSION_STARTED_KEY);
    if (!started) {
      storageSet(sessionStorage, SESSION_STARTED_KEY, "1");
      track("site_visit", { meta: { landingPage: pathWithQuery() } });
    }
    track("site_page_view");
  }

  function start() {
    bindClicks();
    bindScrollDepth();
    if (document.readyState === "complete") sendInitialSignals();
    else window.addEventListener("load", sendInitialSignals, { once: true });
  }

  window.fastiTrack = track;
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
  else start();
})();
