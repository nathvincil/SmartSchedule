(() => {
  const GA_MEASUREMENT_ID = "G-X9PBNZHX1J";
  const GA_ID_RE = /^G-[A-Z0-9]+$/i;
  if (!GA_ID_RE.test(GA_MEASUREMENT_ID)) return;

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

  function loadGoogleTag() {
    const expectedSrc = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(GA_MEASUREMENT_ID)}`;
    if (Array.from(document.scripts).some((script) => script.src === expectedSrc)) return;
    const script = document.createElement("script");
    script.async = true;
    script.src = expectedSrc;
    document.head.appendChild(script);
  }

  function scheduleGoogleTag() {
    if ("requestIdleCallback" in window) {
      window.requestIdleCallback(loadGoogleTag, { timeout: 2500 });
      return;
    }
    window.setTimeout(loadGoogleTag, 1200);
  }

  if (document.readyState === "complete") scheduleGoogleTag();
  else window.addEventListener("load", scheduleGoogleTag, { once: true });
})();
