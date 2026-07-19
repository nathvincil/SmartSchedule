document.addEventListener("DOMContentLoaded", function () {
  var reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  var progress = document.createElement("div");
  progress.className = "guide-scroll-progress";
  progress.setAttribute("aria-hidden", "true");
  document.body.appendChild(progress);

  var groups = [
    [".guide-facts p", "scale"],
    [".guide-copy section", "up"],
    [".guide-aside", "right"],
    [".guide-related h2", "left"],
    [".guide-related-list a", "up"],
    [".guide-install-inner", "scale"],
  ];

  groups.forEach(function (group) {
    Array.from(document.querySelectorAll(group[0])).forEach(function (item, index) {
      item.classList.add("guide-motion");
      if (group[1] !== "up") item.dataset.motion = group[1];
      item.style.setProperty("--guide-delay", Math.min(index * 75, 300) + "ms");
    });
  });

  var motionItems = Array.from(document.querySelectorAll(".guide-motion"));
  if (!("IntersectionObserver" in window) || reducedMotion) {
    motionItems.forEach(function (item) { item.classList.add("is-visible"); });
  } else {
    var revealObserver = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (!entry.isIntersecting) return;
        entry.target.classList.add("is-visible");
        revealObserver.unobserve(entry.target);
      });
    }, { rootMargin: "0px 0px -7%", threshold: .08 });

    motionItems.forEach(function (item) { revealObserver.observe(item); });
  }

  var sectionLinks = Array.from(document.querySelectorAll(".guide-aside a[href^='#']"));
  var sections = sectionLinks.map(function (link) {
    return document.querySelector(link.getAttribute("href"));
  }).filter(Boolean);

  if ("IntersectionObserver" in window && sections.length) {
    var sectionObserver = new IntersectionObserver(function (entries) {
      var visible = entries.filter(function (entry) { return entry.isIntersecting; })
        .sort(function (a, b) { return b.intersectionRatio - a.intersectionRatio; });
      if (!visible.length) return;
      var activeId = "#" + visible[0].target.id;
      sectionLinks.forEach(function (link) {
        link.classList.toggle("is-active", link.getAttribute("href") === activeId);
      });
    }, { rootMargin: "-18% 0px -62%", threshold: [0, .15, .5] });

    sections.forEach(function (section) { sectionObserver.observe(section); });
  }

  var ticking = false;
  function updateScrollProgress() {
    var scrollable = Math.max(document.documentElement.scrollHeight - window.innerHeight, 1);
    var ratio = Math.min(Math.max(window.scrollY / scrollable, 0), 1);
    progress.style.setProperty("--guide-scroll", ratio.toFixed(4));
    ticking = false;
  }

  window.addEventListener("scroll", function () {
    if (ticking) return;
    ticking = true;
    window.requestAnimationFrame(updateScrollProgress);
  }, { passive: true });
  updateScrollProgress();

  var mediaFrame = document.querySelector(".guide-media-frame");
  if (mediaFrame && !reducedMotion && window.matchMedia("(pointer: fine)").matches) {
    mediaFrame.addEventListener("pointermove", function (event) {
      var rect = mediaFrame.getBoundingClientRect();
      var x = (event.clientX - rect.left) / rect.width - .5;
      var y = (event.clientY - rect.top) / rect.height - .5;
      mediaFrame.style.setProperty("--guide-tilt-x", (-y * 2.6).toFixed(2) + "deg");
      mediaFrame.style.setProperty("--guide-tilt-y", (x * 3.4).toFixed(2) + "deg");
    });

    mediaFrame.addEventListener("pointerleave", function () {
      mediaFrame.style.setProperty("--guide-tilt-x", "0deg");
      mediaFrame.style.setProperty("--guide-tilt-y", "0deg");
    });
  }
});
