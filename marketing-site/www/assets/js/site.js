// Neato_OS site: mobile menu + "one orange fill per viewport" guard. No dependencies.
(function () {
  'use strict';

  // Mobile menu
  var toggle = document.querySelector('.menu-toggle');
  var menu = document.getElementById('mobile-menu');
  if (toggle && menu) {
    var setOpen = function (open) {
      toggle.setAttribute('aria-expanded', String(open));
      menu.classList.toggle('open', open);
    };
    toggle.addEventListener('click', function () {
      setOpen(toggle.getAttribute('aria-expanded') !== 'true');
    });
    menu.addEventListener('click', function (e) {
      if (e.target.closest('a')) setOpen(false);
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && toggle.getAttribute('aria-expanded') === 'true') {
        setOpen(false);
        toggle.focus();
      }
    });
    window.matchMedia('(min-width: 961px)').addEventListener('change', function (mq) {
      if (mq.matches) setOpen(false);
    });
  }

  // Brand rule: never two orange fills in one viewport. While the closing
  // band's primary button is on screen, the nav button steps back to an outline.
  var navPrimary = document.getElementById('nav-primary');
  var ctaPrimary = document.getElementById('cta-primary');
  if (navPrimary && ctaPrimary && 'IntersectionObserver' in window) {
    new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        navPrimary.classList.toggle('is-quiet', entry.isIntersecting);
      });
    }, { threshold: 0 }).observe(ctaPrimary.closest('section'));
  }
})();
