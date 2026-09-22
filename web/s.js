(function () {
  var API_BASE = (window.FASTI_API_BASE || "https://smartschedule-api-896231089376.us-central1.run.app").replace(/\/$/, "");
  var APP_STORE_URL = "https://apps.apple.com/app/id6775917727";
  var ANDROID_URL = "https://play.google.com/store/apps/details?id=com.getfasti.app";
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
    var token = parts[0] === "s" ? parts[1] : "";
    if (!token) token = new URLSearchParams(location.search).get("token") || "";
    return token.trim();
  }

  function dateLabel(event) {
    var when = event.date || "";
    var time = event.allDay ? "All day" : [event.start, event.end].filter(Boolean).join(" - ");
    return [when, time].filter(Boolean).join(" · ");
  }

  function renderUnavailable() {
    content.innerHTML =
      '<h1>This share was turned off.</h1>' +
      '<p>The owner may have revoked the link, changed the share, or the invite may have expired.</p>' +
      '<div class="actions"><a class="btn" href="' + APP_STORE_URL + '">Download Fasti</a><a class="btn secondary" href="' + ANDROID_URL + '">Get it on Google Play</a></div>';
  }

  function renderError(message) {
    content.innerHTML =
      '<h1>Could not load this share.</h1>' +
      '<p class="error">' + escapeHtml(message || "Please try again in a moment.") + '</p>' +
      '<div class="actions"><a class="btn secondary" href="/">Back to Fasti</a></div>';
  }

  function renderPreview(data, token) {
    var events = Array.isArray(data.events) ? data.events : [];
    var eventHtml = events.length
      ? events.map(function (event) {
          return '<div class="event"><strong>' + escapeHtml(event.title || "Shared event") + '</strong><span>' + escapeHtml(dateLabel(event)) + '</span></div>';
        }).join("")
      : '<p>No upcoming shared events are visible in this preview.</p>';
    var hiddenCount = Math.max(0, Number(data.eventCount || 0) - events.length);
    var deepLink = "fasti://claim/" + encodeURIComponent(token);
    content.innerHTML =
      '<h1>' + escapeHtml(data.ownerName || "Someone") + ' shared a schedule with you.</h1>' +
      '<p>Preview the next shared events here, then open Fasti to accept the live schedule. The owner controls exactly what is shared and can turn it off any time.</p>' +
      '<div class="events">' + eventHtml + '</div>' +
      (hiddenCount ? '<p>' + hiddenCount + ' more event' + (hiddenCount === 1 ? "" : "s") + ' will appear in Fasti after you accept.</p>' : '') +
      (data.claimCode ? '<p>Fallback code</p><div class="code" aria-label="Share claim code">' + escapeHtml(data.claimCode) + '</div>' : '') +
      '<div class="actions">' +
      '<a class="btn" data-open-app href="' + deepLink + '">Add to my Fasti calendar</a>' +
      '<a class="btn secondary" href="' + APP_STORE_URL + '">Download on iPhone</a>' +
      '<a class="btn secondary" href="' + ANDROID_URL + '">Get it on Google Play</a>' +
      '</div>' +
      '<p>Accepting does not share your own calendar. Device-calendar sync is a separate setup inside Fasti.</p>';

    var opener = content.querySelector("[data-open-app]");
    if (opener) {
      opener.addEventListener("click", function () {
        // Do not send a slow app launch to the store on a timer. The explicit
        // store links remain available, and the fallback code survives install.
        var hint = document.createElement("p");
        hint.textContent = "If Fasti did not open, install it using a store link above, then enter the fallback code to accept this schedule.";
        hint.setAttribute("role", "status");
        if (!content.querySelector('[role="status"]')) content.appendChild(hint);
      });
    }
  }

  var token = tokenFromLocation();
  if (!content) return;
  if (!token) {
    renderError("Missing share token.");
    return;
  }

  fetch(API_BASE + "/api/share/link/preview/" + encodeURIComponent(token), { headers: { Accept: "application/json" } })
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
