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

  function inviteFromLocation() {
    var parts = location.pathname.split("/").filter(Boolean);
    if (parts[0] !== "p") return null;
    if (parts[1] === "uid" && parts[2]) return { kind: "uid", value: decodeURIComponent(parts[2]) };
    if (parts[1] && /^[a-z0-9_]{3,20}$/i.test(parts[1])) return { kind: "handle", value: parts[1].toLowerCase() };
    return null;
  }

  function previewPath(invite) {
    return invite.kind === "uid"
      ? "/api/social/profile/preview/uid/" + encodeURIComponent(invite.value)
      : "/api/social/profile/preview/" + encodeURIComponent(invite.value);
  }

  function renderUnavailable() {
    content.innerHTML =
      '<h1>This profile invite is not available.</h1>' +
      '<p>The person may have changed their username, turned off discovery, or removed their profile.</p>' +
      '<div class="actions"><a class="btn" href="' + APP_STORE_URL + '">Download Fasti</a><a class="btn secondary" href="' + ANDROID_URL + '">Get it on Google Play</a></div>';
  }

  function renderError(message) {
    content.innerHTML =
      '<h1>Could not load this invite.</h1>' +
      '<p class="error">' + escapeHtml(message || "Please try again in a moment.") + '</p>' +
      '<div class="actions"><a class="btn secondary" href="/">Back to Fasti</a></div>';
  }

  function renderPreview(profile, invite) {
    var name = profile.displayName || "A Fasti user";
    var handle = profile.handle ? "@" + profile.handle : "";
    var universalLink = location.href.split("#")[0];
    var deepLink = invite.kind === "uid"
      ? "fasti://people/uid/" + encodeURIComponent(invite.value)
      : "fasti://people/" + encodeURIComponent(invite.value);
    content.innerHTML =
      '<h1>' + escapeHtml(name) + ' wants to connect on Fasti.</h1>' +
      '<p>Open Fasti to add them on the People tab and start sharing schedules together.</p>' +
      (handle ? '<div class="pill">' + escapeHtml(handle) + '</div>' : '') +
      '<div class="actions">' +
      '<a class="btn" data-open-app href="' + universalLink + '">Open in Fasti</a>' +
      '<a class="btn secondary" data-open-custom href="' + deepLink + '">Open app directly</a>' +
      '<a class="btn secondary" href="' + APP_STORE_URL + '">Download on iPhone</a>' +
      '<a class="btn secondary" href="' + ANDROID_URL + '">Get it on Google Play</a>' +
      '</div>' +
      '<p>If Fasti is not installed yet, download it first, then open this link again.</p>';

    function fallbackToStore(link) {
      link.addEventListener("click", function () {
        setTimeout(function () {
          if (!document.hidden) location.href = MOBILE_STORE_URL;
        }, 900);
      });
    }
    var opener = content.querySelector("[data-open-app]");
    var custom = content.querySelector("[data-open-custom]");
    if (opener) fallbackToStore(opener);
    if (custom) fallbackToStore(custom);
  }

  var invite = inviteFromLocation();
  if (!content) return;
  if (!invite) {
    renderError("Missing profile invite.");
    return;
  }

  fetch(API_BASE + previewPath(invite), { headers: { Accept: "application/json" } })
    .then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (body) {
        if (!res.ok || !body.ok) throw new Error(body.error || "Preview failed.");
        return body.profile;
      });
    })
    .then(function (profile) {
      if (!profile) renderUnavailable();
      else renderPreview(profile, invite);
    })
    .catch(function (err) {
      if (err && err.message === "profile_not_found") renderUnavailable();
      else renderError(err && err.message ? err.message : "Preview failed.");
    });
})();
