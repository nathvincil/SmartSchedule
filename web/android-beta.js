(function () {
  var API_BASE = (window.FASTI_API_BASE || "https://smartschedule-api-896231089376.us-central1.run.app").replace(/\/$/, "");
  var INSTALL_KEY = "smartschedule-install-id";

  function installId() {
    try {
      var existing = localStorage.getItem(INSTALL_KEY);
      if (existing) return existing;
      var fresh = "ss_" + (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + "_" + Math.random().toString(36).slice(2));
      localStorage.setItem(INSTALL_KEY, fresh);
      return fresh;
    } catch (_) {
      return "ss_web_beta";
    }
  }

  function countryGuess() {
    try {
      var locale = Intl.DateTimeFormat().resolvedOptions().locale || navigator.language || "";
      var match = locale.match(/[-_]([A-Za-z]{2})(?:[-_]|$)/);
      if (!match) return "";
      if (typeof Intl.DisplayNames === "function") {
        return new Intl.DisplayNames([navigator.language || "en"], { type: "region" }).of(match[1].toUpperCase()) || "";
      }
      return match[1].toUpperCase();
    } catch (_) {
      return "";
    }
  }

  function setResult(el, state, html) {
    el.dataset.state = state || "";
    el.innerHTML = html || "";
  }

  function cleanEmail(value) {
    return String(value || "").trim().toLowerCase();
  }

  function linkList(links) {
    var items = [];
    if (links && links.group) items.push('<a class="btn btn-ghost" href="' + links.group + '">Join tester group</a>');
    if (links && links.play) items.push('<a class="btn btn-primary" href="' + links.play + '">Open Play beta</a>');
    if (links && links.feedback) items.push('<a class="btn btn-ghost" href="' + links.feedback + '">Send feedback</a>');
    return items.length ? '<span class="beta-links">' + items.join("") + '</span>' : "";
  }

  document.addEventListener("DOMContentLoaded", function () {
    var form = document.getElementById("android-beta-form");
    var result = document.getElementById("android-beta-result");
    var submit = document.getElementById("android-beta-submit");
    if (!form || !result || !submit) return;

    var country = form.elements.country;
    if (country && !country.value) country.value = countryGuess();

    form.addEventListener("submit", function (event) {
      event.preventDefault();
      if (!form.reportValidity()) return;
      submit.disabled = true;
      submit.setAttribute("aria-busy", "true");
      setResult(result, "busy", "Saving your beta signup...");

      var data = Object.fromEntries(new FormData(form).entries());
      data.email = cleanEmail(data.email);
      data.playEmail = cleanEmail(data.playEmail || data.email);
      if (window.fastiTrack) {
        window.fastiTrack("site_beta_signup_submit", {
          target: "android_beta_form",
          meta: {
            country: data.country || "",
            testerType: data.testerType || "",
            hasDevice: !!data.device,
            hasNotes: !!data.notes
          }
        });
      }
      fetch(API_BASE + "/api/beta/android", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-SS-Install": installId()
        },
        body: JSON.stringify(data)
      }).then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (body) {
          if (!res.ok || !body.ok) throw new Error(body.message || "Could not save the beta signup.");
          return body;
        });
      }).then(function (body) {
        var links = linkList(body.links || {});
        var days = Number(body.proGrantDays) || 30;
        var rewardLimit = Number(body.rewardLimit) || 50;
        var already = !!body.alreadySignedUp;
        var message = already
          ? "That Google Play email is already on the Android beta list. The original entry is protected; no duplicate reward was created."
          : "You're on the Android beta list. The first " + rewardLimit + " unique Google Play emails get " + days + " days of Pro after signing into Fasti with that same email.";
        setResult(result, "success", "<strong>" + message + "</strong>" + (links || "<br />The Play link will be emailed as soon as it is ready."));
        form.classList.add("is-complete");
        if (window.fastiTrack) {
          window.fastiTrack("site_beta_signup_success", {
            target: "android_beta_form",
            meta: {
              rewardDays: days,
              alreadySignedUp: already,
              rewardLimit: rewardLimit
            }
          });
        }
      }).catch(function (err) {
        setResult(result, "error", err && err.message ? err.message : "Could not save the beta signup. Please try again.");
        if (window.fastiTrack) {
          window.fastiTrack("site_beta_signup_error", {
            target: "android_beta_form",
            meta: { error: err && err.message ? err.message : "unknown" }
          });
        }
      }).finally(function () {
        submit.disabled = false;
        submit.removeAttribute("aria-busy");
      });
    });
  });
})();
