(function () {
  var API_BASE = (window.FASTI_API_BASE || "https://smartschedule-api-896231089376.us-central1.run.app").replace(/\/$/, "");
  var APP_STORE_URL = "https://apps.apple.com/app/id6775917727";
  var ANDROID_URL = "https://play.google.com/store/apps/details?id=com.getfasti.app";
  var MOBILE_STORE_URL = /Android/i.test(navigator.userAgent || "") ? ANDROID_URL : APP_STORE_URL;
  var content = document.getElementById("content");

  function escapeHtml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function tokenFromLocation() {
    var parts = location.pathname.split("/").filter(Boolean);
    var token = parts[0] === "g" ? parts[1] : "";
    if (!token) token = new URLSearchParams(location.search).get("token") || "";
    return token.trim();
  }

  function renderUnavailable() {
    content.innerHTML =
      '<h1>This invite is no longer available.</h1>' +
      '<p>The group owner may have revoked it, the invite may be full, or it may have expired.</p>' +
      '<div class="actions"><a class="btn" href="' + APP_STORE_URL + '">Download Fasti</a><a class="btn secondary" href="' + ANDROID_URL + '">Get it on Google Play</a></div>';
  }

  function renderError(message) {
    content.innerHTML =
      '<h1>Could not load this invite.</h1>' +
      '<p class="error">' + escapeHtml(message || "Please try again in a moment.") + '</p>' +
      '<div class="actions"><a class="btn secondary" href="/">Back to Fasti</a></div>';
  }

  function renderPreview(data, token) {
    var deepLink = "fasti://group/" + encodeURIComponent(token);
    content.innerHTML =
      '<h1>' + escapeHtml(data.ownerName || "Someone") + ' invited you to ' + escapeHtml(data.groupName || "a Fasti group") + '.</h1>' +
      '<p>Groups let people share schedule updates, chat, and coordinate changes inside Fasti. You will choose what to accept after opening the app.</p>' +
      '<div class="stat">' +
      '<div><strong>' + escapeHtml(data.memberCount || 1) + '</strong><span>members now</span></div>' +
      '<div><strong>' + escapeHtml(data.usesLeft || 0) + '</strong><span>uses left</span></div>' +
      '<div><strong>Live</strong><span>updates in Fasti</span></div>' +
      '</div>' +
      '<p>Fallback invite token</p><div class="code" aria-label="Group invite token">' + escapeHtml(token) + '</div>' +
      '<div class="actions">' +
      '<a class="btn" data-open-app href="' + deepLink + '">Open in Fasti</a>' +
      '<a class="btn secondary" href="' + APP_STORE_URL + '">Download on iPhone</a>' +
      '<a class="btn secondary" href="' + ANDROID_URL + '">Get it on Google Play</a>' +
      '</div>';

    var opener = content.querySelector("[data-open-app]");
    if (opener) {
      opener.addEventListener("click", function () {
        setTimeout(function () {
          if (!document.hidden) location.href = MOBILE_STORE_URL;
        }, 900);
      });
    }
  }

  var token = tokenFromLocation();
  if (!content) return;
  if (!token) {
    renderError("Missing group invite token.");
    return;
  }

  fetch(API_BASE + "/api/group/invite/preview/" + encodeURIComponent(token), { headers: { Accept: "application/json" } })
    .then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (body) {
        if (res.status === 410) return { unavailable: true };
        if (!res.ok || !body.ok) throw new Error(body.error || "Preview failed.");
        return body;
      });
    })
    .then(function (body) {
      if (body.unavailable) renderUnavailable();
      else renderPreview(body, token);
    })
    .catch(function (err) {
      renderError(err && err.message ? err.message : "Preview failed.");
    });
})();
