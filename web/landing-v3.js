document.addEventListener("DOMContentLoaded", function () {
  var reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var tabs = Array.from(document.querySelectorAll("[data-tour-tab]"));
  var panels = Array.from(document.querySelectorAll("[data-tour-panel]"));

  function selectTour(name, source) {
    tabs.forEach(function (tab) {
      var selected = tab.dataset.tourTab === name;
      tab.setAttribute("aria-selected", selected ? "true" : "false");
      tab.tabIndex = selected ? 0 : -1;
    });

    panels.forEach(function (panel) {
      var selected = panel.dataset.tourPanel === name;
      panel.hidden = !selected;
      if (selected && !reducedMotion) {
        panel.classList.remove("lv3-panel-enter");
        window.requestAnimationFrame(function () {
          window.requestAnimationFrame(function () {
            panel.classList.add("lv3-panel-enter");
          });
        });
      }
    });

    if (source === "user" && typeof window.fastiTrack === "function") {
      window.fastiTrack("site_product_tour_select", {
        category: "engagement",
        feature: "product_tour",
        target: name,
      });
    }
  }

  tabs.forEach(function (tab, index) {
    tab.addEventListener("click", function () {
      selectTour(tab.dataset.tourTab, "user");
    });

    tab.addEventListener("keydown", function (event) {
      if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
      event.preventDefault();
      var direction = event.key === "ArrowRight" ? 1 : -1;
      var nextIndex = (index + direction + tabs.length) % tabs.length;
      tabs[nextIndex].focus();
      selectTour(tabs[nextIndex].dataset.tourTab, "user");
    });
  });

  if (tabs.length) selectTour(tabs[0].dataset.tourTab, "initial");

  var motionGroups = [
    [".lv3-confidence-item", "scale"],
    [".lv3-tour-tabs", "scale"],
    [".lv3-workflow-step", "up"],
    [".lv3-story-point", "left"],
    [".lv3-story-media", "right"],
    [".lv3-browser", "left"],
    [".lv3-desktop-copy", "right"],
    [".lv3-plan", "up"],
    [".lv3-guide-list a", "up"],
    [".lv3-faq details", "up"],
    [".lv3-final-inner", "scale"],
  ];

  motionGroups.forEach(function (group) {
    Array.from(document.querySelectorAll(group[0])).forEach(function (item, index) {
      item.classList.add("lv3-motion");
      if (group[1] !== "up") item.dataset.motion = group[1];
      item.style.setProperty("--motion-delay", Math.min(index * 75, 300) + "ms");
    });
  });

  var revealItems = Array.from(document.querySelectorAll(".lv3-reveal, .lv3-motion"));
  if (!("IntersectionObserver" in window) || reducedMotion) {
    revealItems.forEach(function (item) { item.classList.add("is-visible"); });
  } else {
    var observer = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        entry.target.classList.add("is-visible");
        observer.unobserve(entry.target);
      });
    }, { rootMargin: "0px 0px -7%", threshold: 0.08 });

    revealItems.forEach(function (item) { observer.observe(item); });
  }

  var progress = document.createElement("div");
  progress.className = "site-scroll-progress";
  progress.setAttribute("aria-hidden", "true");
  document.body.appendChild(progress);

  var ticking = false;
  function updateScrollEffects() {
    var scrollable = Math.max(document.documentElement.scrollHeight - window.innerHeight, 1);
    var ratio = Math.min(Math.max(window.scrollY / scrollable, 0), 1);
    progress.style.setProperty("--scroll-progress", ratio.toFixed(4));

    if (!reducedMotion) {
      var phoneOffset = Math.min(window.scrollY * .035, 18);
      document.querySelectorAll(".lv3-phone").forEach(function (phone) {
        phone.style.setProperty("--phone-y", phoneOffset + "px");
      });
    }
    ticking = false;
  }

  window.addEventListener("scroll", function () {
    if (ticking) return;
    ticking = true;
    window.requestAnimationFrame(updateScrollEffects);
  }, { passive: true });
  updateScrollEffects();

  if (!reducedMotion && window.matchMedia("(pointer: fine)").matches) {
    document.querySelectorAll(".lv3-tour-media, .lv3-story-media, .lv3-browser").forEach(function (surface) {
      surface.addEventListener("pointermove", function (event) {
        var rect = surface.getBoundingClientRect();
        var x = (event.clientX - rect.left) / rect.width - .5;
        var y = (event.clientY - rect.top) / rect.height - .5;
        surface.style.setProperty("--media-rotate-x", (-y * 2.4).toFixed(2) + "deg");
        surface.style.setProperty("--media-rotate-y", (x * 3.2).toFixed(2) + "deg");
      });

      surface.addEventListener("pointerleave", function () {
        surface.style.setProperty("--media-rotate-x", "0deg");
        surface.style.setProperty("--media-rotate-y", "0deg");
      });
    });
  }

  document.querySelectorAll(".lv3-faq details").forEach(function (detail) {
    detail.addEventListener("toggle", function () {
      if (detail.open && typeof window.fastiTrack === "function") {
        window.fastiTrack("site_faq_open", {
          category: "engagement",
          feature: "faq",
          target: detail.querySelector("summary")?.textContent || "faq",
        });
      }
    });
  });
});
