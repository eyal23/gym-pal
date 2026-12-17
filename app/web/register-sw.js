// Registers sw.js and reloads once so the page runs with the headers the worker adds.
(function () {
  if (!('serviceWorker' in navigator)) return;
  var base = document.currentScript.src.replace(/register-sw\.js.*$/, '');
  navigator.serviceWorker.register(base + 'sw.js', { scope: base }).then(function (reg) {
    if (window.crossOriginIsolated) return;
    if (sessionStorage.getItem('gympal-sw-reload')) return; // avoid a reload loop
    sessionStorage.setItem('gympal-sw-reload', '1');
    var go = function () { window.location.reload(); };
    if (reg.active && navigator.serviceWorker.controller) go();
    else navigator.serviceWorker.addEventListener('controllerchange', go);
  });

  // The home-screen app can stay open for days. Each time it comes back to the front, check
  // whether a newer version is published and, if so, reload into it (unless a form is being typed in).
  var current = function () {
    var s = document.querySelector('script[src*="/entry-"]');
    return s ? s.getAttribute('src') : null;
  };
  var checking = false;
  var check = function () {
    if (checking || document.visibilityState !== 'visible' || !navigator.onLine) return;
    checking = true;
    fetch(base, { cache: 'no-cache' })
      .then(function (r) { return r.ok ? r.text() : ''; })
      .then(function (html) {
        var m = html.match(/src="([^"]*\/entry-[^"]*)"/);
        var mine = current();
        if (m && mine && m[1] !== mine) {
          var el = document.activeElement;
          if (!el || (el.tagName !== 'INPUT' && el.tagName !== 'TEXTAREA')) window.location.reload();
        }
      })
      .catch(function () {})
      .finally(function () { checking = false; });
  };
  document.addEventListener('visibilitychange', check);
  window.addEventListener('focus', check);
})();
