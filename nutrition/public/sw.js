// Nutrition service worker: keeps a copy of the app files so the home-screen app opens with no signal
// (in a restaurant with bad signal). Network first, cache as fallback. Data always comes from Supabase.
const CACHE = 'nutrition-v1';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) =>
  e.waitUntil(
    (async () => {
      for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
      await self.clients.claim();
    })(),
  ),
);
self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  e.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      const key = req.mode === 'navigate' ? './' : req;
      try {
        const res = await fetch(req, req.mode === 'navigate' ? { cache: 'no-cache' } : undefined);
        if (res.ok) cache.put(key, res.clone()).catch(() => {});
        return res;
      } catch (err) {
        const hit = (await cache.match(key)) || (await cache.match('./'));
        if (hit) return hit;
        throw err;
      }
    })(),
  );
});
