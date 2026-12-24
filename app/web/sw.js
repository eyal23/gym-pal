// Gym Pal service worker (web app only).
// 1. GitHub Pages can't send custom headers, but the offline database (expo-sqlite on web) needs a
//    cross-origin isolated page. This worker adds the COOP/COEP headers to every same-origin response.
// 2. It keeps a copy of the app files so the home-screen app still opens with no signal at the gym.
//    Network first, cache as fallback, so a new version shows up on the next launch with signal.
const CACHE = 'gympal-v2';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

function withIsolation(res) {
  if (!res || res.status === 0) return res;
  const headers = new Headers(res.headers);
  headers.set('Cross-Origin-Embedder-Policy', 'require-corp');
  headers.set('Cross-Origin-Opener-Policy', 'same-origin');
  headers.set('Cross-Origin-Resource-Policy', 'cross-origin');
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  if (req.cache === 'only-if-cached' && req.mode !== 'same-origin') return;
  // Static pages that aren't the app (the privacy policy) must not replace the cached app shell.
  if (url.pathname.includes('/privacy/')) return;
  // The pantry and nutrition apps are separate home-screen apps with their own workers.
  if (url.pathname.includes('/pantry/') || url.pathname.includes('/nutrition/')) return;
  e.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      try {
        // Pages lets browsers keep index.html for 10 minutes; the page itself must always be fresh
        // so a new version shows up right away. Built JS files have hashed names, so they can stay cached.
        const res = await fetch(req, req.mode === 'navigate' ? { cache: 'no-cache' } : undefined);
        if (res.ok) cache.put(req.mode === 'navigate' ? './' : req, res.clone()).catch(() => {});
        return withIsolation(res);
      } catch (err) {
        const hit = (await cache.match(req.mode === 'navigate' ? './' : req)) || (await cache.match('./'));
        if (hit) return withIsolation(hit);
        throw err;
      }
    })(),
  );
});
