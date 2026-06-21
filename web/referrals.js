(() => {
  const API_BASE = "https://smartschedule-api-896231089376.us-central1.run.app";
  const STORAGE_KEY = "fasti-partner-ref";
  const clean = (value) => String(value || "").trim().toUpperCase().replace(/[^A-Z0-9-]/g, "").slice(0, 64);
  const params = new URLSearchParams(window.location.search);
  const incoming = clean(params.get("ref") || params.get("partner"));
  let ref = incoming;
  try {
    if (incoming) window.localStorage.setItem(STORAGE_KEY, incoming);
    if (!ref) ref = clean(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    ref = incoming;
  }
  if (!ref) return;

  const preserveRef = () => {
    for (const link of document.querySelectorAll("a[href]")) {
      const href = link.getAttribute("href") || "";
      if (!href || href.startsWith("#") || href.startsWith("mailto:") || href.startsWith("tel:")) continue;
      try {
        const url = new URL(href, window.location.origin);
        if (url.origin !== window.location.origin) continue;
        if (!url.searchParams.get("ref")) url.searchParams.set("ref", ref);
        link.setAttribute("href", `${url.pathname}${url.search}${url.hash}`);
      } catch {
        /* keep the original href */
      }
    }
  };

  const payload = JSON.stringify({
    referralCode: ref,
    kind: incoming ? "click" : "visit",
    path: `${window.location.pathname}${window.location.search}`,
  });
  const url = `${API_BASE}/api/portal/track`;
  if (!navigator.sendBeacon || !navigator.sendBeacon(url, new Blob([payload], { type: "application/json" }))) {
    fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: payload,
      keepalive: true,
    }).catch(() => {});
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", preserveRef, { once: true });
  else preserveRef();
})();
