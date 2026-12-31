// Caches the static shell so BYTESTEIN starts instantly. API calls are never cached.
const CACHE = 'bytestein-v18';
self.addEventListener('install', (e) => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || /\/(api|oauth|tts)\//.test(url.pathname)) return;
  if (url.pathname.includes('/vendor/')) {
    e.respondWith(caches.open(CACHE).then(async (c) => (await c.match(e.request)) || fetch(e.request).then((r) => { if (r.ok) c.put(e.request, r.clone()); return r; })));
    return;
  }
  // app code: network first so updates arrive immediately, cache as offline fallback
  // cache: 'no-cache' asks GitHub each time, so a new version shows up on the very next reload
  e.respondWith(fetch(e.request.mode === 'navigate' ? e.request.url : e.request, { cache: 'no-cache' }).then((r) => { if (r.ok) { const cl = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, cl)); } return r; }).catch(() => caches.match(e.request)));
});
