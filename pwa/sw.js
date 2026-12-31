const APP_VERSION = 'v65';
const CACHE_NAME = `queaseometer-pwa-${APP_VERSION}`;
const META_URL = './__pwa_meta.json';
const ASSETS = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './dsp.js',
  './analysis.js',
  './storage.js',
  './zip-export.js',
  './sg-infra.json',
  './sample-journey.json',
  './manifest.webmanifest',
  './manifest-dev.webmanifest',
  './icon-512.png',
  './icon-192.png',
  './icon-maskable.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => Promise.all([
        ...ASSETS.map((url) =>
          fetch(new Request(url, { cache: 'no-cache' }))
            .then((resp) => (resp && resp.ok ? cache.put(url, resp) : null))
            .catch(() => null)
        ),
        cache.put(
          META_URL,
          new Response(JSON.stringify({ version: APP_VERSION, cached_at_iso: new Date().toISOString() }), {
            headers: { 'Content-Type': 'application/json' }
          })
        )
      ]))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  // Virtual metadata written by install() does not exist on the origin server;
  // serve directly from cache so every startup doesn't trigger a doomed 404.
  if (url.pathname.endsWith('/__pwa_meta.json')) {
    event.respondWith(
      caches.match(META_URL).then((resp) => resp || new Response(
        JSON.stringify({ version: APP_VERSION, cached_at_iso: null }),
        { headers: { 'Content-Type': 'application/json' } }
      ))
    );
    return;
  }

  // Network-first with HTTP revalidation (`no-cache`) so JS modules never split-version,
  // falling back cleanly to Service Worker cache when offline in the car.
  event.respondWith(
    fetch(new Request(event.request, { cache: 'no-cache' }))
      .then((resp) => {
        if (resp && resp.status === 200) {
          const copy = resp.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
        }
        return resp;
      })
      .catch(() => caches.match(event.request, { ignoreSearch: true })
        .then((c) => c || (event.request.mode === 'navigate' ? caches.match('./index.html') : undefined)))
  );
});
