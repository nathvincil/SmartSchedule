// Minimal, cookieless. No tracking, no third parties.
document.addEventListener("DOMContentLoaded", function () {
  var yr = document.getElementById("yr");
  var menuToggle = document.querySelector(".menu-toggle");
  var nav = document.getElementById("primary-nav");

  if (yr) yr.textContent = String(new Date().getFullYear());

  function closeMenu() {
    document.body.classList.remove("nav-open");
    if (menuToggle) {
      menuToggle.setAttribute("aria-expanded", "false");
      menuToggle.setAttribute("aria-label", "Open menu");
    }
  }

  if (menuToggle && nav) {
    menuToggle.addEventListener("click", function () {
      var open = !document.body.classList.contains("nav-open");
      document.body.classList.toggle("nav-open", open);
      menuToggle.setAttribute("aria-expanded", open ? "true" : "false");
      menuToggle.setAttribute("aria-label", open ? "Close menu" : "Open menu");
    });

    nav.addEventListener("click", function (event) {
      var target = event.target;
      if (target && target.closest && target.closest("a")) closeMenu();
    });

    document.addEventListener("keydown", function (event) {
      if (event.key === "Escape") closeMenu();
    });
  }

  document.querySelectorAll('a[href="#get"]').forEach(function (link) {
    link.addEventListener("click", function () {
      closeMenu();
    });
  });
});
