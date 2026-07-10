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
})();
