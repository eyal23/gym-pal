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
})();
