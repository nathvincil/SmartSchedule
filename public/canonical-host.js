(function () {
  try {
    var host = String(window.location.hostname || "").toLowerCase();
    if (
      host !== "ai-studio-applet-webapp-b5618.web.app" &&
      host !== "ai-studio-applet-webapp-b5618.firebaseapp.com"
    ) {
      return;
    }
    window.location.replace(
      "https://getfasti.com" +
        window.location.pathname +
        window.location.search +
        window.location.hash,
    );
  } catch (_) {
    /* Best-effort canonical host redirect. */
  }
})();
