/* Paints the saved look before the app starts, so there is no flash of the wrong theme.
 * Reads the cache that web/src/theme/store.ts writes ("pghl.look": preferences + the generated CSS of both
 * modes). A plain blocking script because the admin app's Content-Security-Policy allows no inline scripts. */
(function () {
  // The chosen app language before anything is painted, so the browser does not take the page for German and offer to translate it.
  try {
    var lang = localStorage.getItem('pghl.lang');
    if (lang === 'de' || lang === 'en' || lang === 'es') document.documentElement.lang = lang;
  } catch (e) {}
  try {
    var r = document.documentElement;
    var raw = localStorage.getItem('pghl.look');
    var o = raw ? JSON.parse(raw) : null;
    var p = o && o.p;
    var legacy = localStorage.getItem('pghl.theme');
    var mode = p ? p.mode : legacy === 'dark' || legacy === 'light' ? legacy : 'system';
    var dark = mode === 'dark' || (mode !== 'light' && !!window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches);
    if (!p) {
      if (mode !== 'system') r.setAttribute('data-theme', mode);
      return;
    }
    r.setAttribute('data-theme', dark ? 'dark' : 'light');
    r.setAttribute('data-theme-id', p.theme);
    r.setAttribute('data-dept-mode', p.dept);
    r.setAttribute('data-dept-tint', p.dept_tint ? '1' : '0');
    r.setAttribute('data-sidebar', p.sidebar);
    // Raum-Modus (xr/detect.ts decided when the look was cached): roomier density, the glass tokens are in the cached CSS.
    r.setAttribute('data-spatial', o.spatial ? '1' : '0');
    r.setAttribute('data-density', o.spatial ? 'comfortable' : p.density);
    r.setAttribute('data-font', p.font);
    r.setAttribute('data-icons', p.icons);
    // Stil & Fenster (web/src/theme/look.ts): an older cache has none of these – the standard look.
    r.setAttribute('data-surface', p.surface || 'standard');
    r.setAttribute('data-side-style', p.side_style || 'solid');
    r.setAttribute('data-header', p.header || 'solid');
    // glass without an own background brings the aurora (look.ts backdropOf)
    r.setAttribute('data-backdrop', p.surface === 'glass' && (p.backdrop || 'plain') === 'plain' ? 'aurora' : p.backdrop || 'plain');
    var css = o.css && (dark ? o.css.dark : o.css.light);
    if (css) {
      var s = document.createElement('style');
      s.id = 'pghl-theme';
      s.textContent = css;
      document.head.appendChild(s);
    }
    var side = o.side && (dark ? o.side.dark : o.side.light);
    var meta = document.querySelector('meta[name="theme-color"]');
    if (side && meta) meta.setAttribute('content', side);
  } catch (e) {
    /* storage blocked or damaged cache: the app applies the look once it is up */
  }
})();

/* Compact display on computers: the whole app is drawn at 80 % (CSS zoom on <html>), the way a browser zoomed to 80 %
 * looks, so a laptop at 100 % shows as much as a big screen. Phones, tablets and touch screens keep 100 %, and
 * Einstellungen → Darstellung → "Größe am Computer" switches it off ("pghl.ui-scale" = "normal", per browser).
 * CSS zoom makes the browser report positions in screen pixels (getBoundingClientRect, mouse and touch coordinates,
 * innerWidth) while lengths the app sets are zoomed once more. So these are given back in the page's own pixels, as
 * with browser zoom, and menus, drag & drop and drawing stay where they belong. vh/vw units: vite.config.ts divides
 * them by --uiz. ES5 like the rest of this file. */
(function () {
  var COMPACT = 0.8;
  var KEY = 'pghl.ui-scale';
  var Z = 1;
  var r = document.documentElement;
  var mm = null;
  function pref() {
    try {
      return localStorage.getItem(KEY) === 'normal' ? 'normal' : 'compact';
    } catch (e) {
      return 'compact';
    }
  }
  function wanted() {
    if (pref() === 'normal') return 1;
    return mm && mm.matches ? COMPACT : 1;
  }
  function apply(initial) {
    var z = wanted();
    var changed = z !== Z;
    Z = z;
    if (r.style) {
      r.style.zoom = z === 1 ? '' : String(z);
      if (r.style.setProperty) r.style.setProperty('--uiz', String(z));
    }
    r.setAttribute('data-ui-scale', z === 1 ? 'normal' : 'compact');
    // pages that measured themselves (boards, canvas, the docked assistant) measure again
    if (changed && !initial && typeof Event === 'function') window.dispatchEvent(new Event('resize'));
  }
  function div(get) {
    return function () {
      var v = get.call(this);
      return Z === 1 || typeof v !== 'number' ? v : v / Z;
    };
  }
  function getters(proto, names) {
    if (!proto) return;
    for (var i = 0; i < names.length; i++) {
      var d = Object.getOwnPropertyDescriptor(proto, names[i]);
      if (d && d.get && d.configurable) Object.defineProperty(proto, names[i], { get: div(d.get), set: d.set, configurable: true, enumerable: d.enumerable });
    }
  }
  function rect(b) {
    return Z === 1 ? b : new DOMRect(b.x / Z, b.y / Z, b.width / Z, b.height / Z);
  }
  function rects(list) {
    if (Z === 1) return list;
    var a = [];
    for (var i = 0; i < list.length; i++) a.push(rect(list[i]));
    a.item = function (n) {
      return a[n] || null;
    };
    return a;
  }
  function patchRects(proto) {
    if (!proto || !proto.getBoundingClientRect) return;
    var one = proto.getBoundingClientRect;
    var all = proto.getClientRects;
    proto.getBoundingClientRect = function () {
      return rect(one.call(this));
    };
    if (all)
      proto.getClientRects = function () {
        return rects(all.call(this));
      };
  }
  function patchPoint(proto, name) {
    var f = proto && proto[name];
    if (!f) return;
    proto[name] = function (x, y) {
      return f.call(this, x * Z, y * Z);
    };
  }
  try {
    if (typeof Element === 'undefined' || typeof DOMRect === 'undefined' || !window.matchMedia) return;
    mm = window.matchMedia('(min-width: 900px) and (pointer: fine)');
    patchRects(Element.prototype);
    // the root element's clientWidth/clientHeight are the window's size, also in screen pixels (other elements' are not)
    var cn = ['clientWidth', 'clientHeight'];
    for (var c = 0; c < cn.length; c++)
      (function (name) {
        var d = Object.getOwnPropertyDescriptor(Element.prototype, name);
        if (!d || !d.get || !d.configurable) return;
        Object.defineProperty(Element.prototype, name, {
          get: function () {
            var v = d.get.call(this);
            return Z === 1 || this !== document.documentElement ? v : Math.round(v / Z);
          },
          configurable: true,
          enumerable: d.enumerable,
        });
      })(cn[c]);
    if (typeof Range !== 'undefined') patchRects(Range.prototype);
    getters(MouseEvent.prototype, ['clientX', 'clientY', 'pageX', 'pageY', 'x', 'y', 'offsetX', 'offsetY', 'movementX', 'movementY']);
    if (typeof Touch !== 'undefined') getters(Touch.prototype, ['clientX', 'clientY', 'pageX', 'pageY']);
    if (typeof VisualViewport !== 'undefined') getters(VisualViewport.prototype, ['width', 'height', 'offsetLeft', 'offsetTop', 'pageLeft', 'pageTop']);
    var win = ['innerWidth', 'innerHeight', 'scrollX', 'scrollY', 'pageXOffset', 'pageYOffset'];
    for (var i = 0; i < win.length; i++) {
      var d = Object.getOwnPropertyDescriptor(window, win[i]) || (typeof Window !== 'undefined' && Object.getOwnPropertyDescriptor(Window.prototype, win[i]));
      if (d && d.get && d.configurable !== false) Object.defineProperty(window, win[i], { get: div(d.get), set: d.set, configurable: true, enumerable: true });
    }
    var scrolls = ['scrollTo', 'scroll', 'scrollBy'];
    for (var j = 0; j < scrolls.length; j++)
      (function (name) {
        var f = window[name];
        if (!f) return;
        window[name] = function (a, b) {
          if (Z === 1) return f.apply(window, arguments);
          if (a && typeof a === 'object') {
            var o = {};
            for (var k in a) o[k] = a[k];
            if (typeof o.top === 'number') o.top *= Z;
            if (typeof o.left === 'number') o.left *= Z;
            return f.call(window, o);
          }
          return f.call(window, a * Z, b * Z);
        };
      })(scrolls[j]);
    patchPoint(Document.prototype, 'elementFromPoint');
    patchPoint(Document.prototype, 'elementsFromPoint');
    patchPoint(Document.prototype, 'caretRangeFromPoint');
    patchPoint(Document.prototype, 'caretPositionFromPoint');
    apply(true);
    if (mm.addEventListener) mm.addEventListener('change', function () { apply(false); });
    else if (mm.addListener) mm.addListener(function () { apply(false); });
    window.addEventListener('storage', function (e) {
      if (e.key === KEY) apply(false);
    });
    window.pghlUiScale = {
      zoom: function () {
        return Z;
      },
      pref: pref,
      set: function (v) {
        try {
          if (v === 'normal') localStorage.setItem(KEY, 'normal');
          else localStorage.removeItem(KEY);
        } catch (e) {}
        apply(false);
      },
    };
  } catch (e) {
    /* an old browser without these APIs: the app at 100 % */
  }
})();
