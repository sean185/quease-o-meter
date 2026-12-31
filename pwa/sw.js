const APP_VERSION = 'v89';
const CACHE_NAME = `queaseometer-pwa-${APP_VERSION}`;
const STATIC_DATA_CACHE = 'queaseometer-static-v1';
const MAP_TILE_CACHE = 'queaseometer-tiles-v1';
const MAP_TILE_MAX_ENTRIES = 300;
const META_URL = './__pwa_meta.json';

// Core app shell & JS modules — precached on install so every version is atomic
const CORE_ASSETS = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './dsp.js',
  './analysis.js',
  './storage.js',
  './zip-export.js',
  './worker.js',
  './manifest.webmanifest'
];

// Large immutable/slow-changing data & icon assets — lazy-cached in STATIC_DATA_CACHE
// (persists across APP_VERSION bumps, saving ~400 KB per SW update).
const STATIC_DATA_RE = /\/(sg-infra\.json|sample-journey\.json|icon-192\.png|icon-512\.png|icon-maskable\.png|manifest-dev\.webmanifest)$/;

// Cross-origin CORS map tiles (OneMap, OSM, Carto) cached offline up to 300 tiles (~4-6 MB)
const MAP_TILE_RE = /^https:\/\/(www\.onemap\.gov\.sg\/maps\/tiles\/|tile\.openstreetmap\.org\/|basemaps\.cartocdn\.com\/)/;

async function trimTileCache(cache) {
  try {
    const keys = await cache.keys();
    if (keys.length > MAP_TILE_MAX_ENTRIES) {
      const excess = keys.length - MAP_TILE_MAX_ENTRIES;
      await Promise.all(keys.slice(0, excess).map((k) => cache.delete(k)));
    }
  } catch { /* ignore */ }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => Promise.all([
        ...CORE_ASSETS.map((url) =>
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
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys
          .filter((k) => k !== CACHE_NAME && k !== STATIC_DATA_CACHE && k !== MAP_TILE_CACHE)
          .map((k) => caches.delete(k))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);

  // Offline map tile cache (cache-first, CORS 200 only so canvas crossOrigin='anonymous' stays valid)
  if (MAP_TILE_RE.test(event.request.url)) {
    event.respondWith(
      caches.open(MAP_TILE_CACHE).then((cache) =>
        cache.match(event.request).then((cached) => {
          if (cached) return cached;
          return fetch(event.request).then((resp) => {
            if (resp && resp.status === 200 && resp.type === 'cors') {
              cache.put(event.request, resp.clone()).then(() => trimTileCache(cache));
            }
            return resp;
          });
        })
      )
    );
    return;
  }

  if (url.origin !== self.location.origin) return;

  // Virtual metadata written by install() does not exist on the origin server.
  if (url.pathname.endsWith('/__pwa_meta.json')) {
    event.respondWith(
      caches.open(CACHE_NAME)
        .then((cache) => cache.match(META_URL))
        .then((resp) => resp || new Response(
          JSON.stringify({ version: APP_VERSION, cached_at_iso: null }),
          { headers: { 'Content-Type': 'application/json' } }
        ))
    );
    return;
  }

  // Large static data & icons: cache-first in persistent STATIC_DATA_CACHE
  if (STATIC_DATA_RE.test(url.pathname)) {
    event.respondWith(
      caches.open(STATIC_DATA_CACHE).then((cache) =>
        cache.match(event.request, { ignoreSearch: true }).then((cached) => {
          if (cached) return cached;
          return fetch(event.request).then((resp) => {
            if (resp && resp.status === 200) {
              cache.put(event.request, resp.clone());
            }
            return resp;
          });
        })
      )
    );
    return;
  }

  // Core app shell & ES modules: network-first with HTTP revalidation (`no-cache`)
  // so JS modules never split-version, falling back cleanly to SW cache when offline.
  event.respondWith(
    fetch(new Request(event.request, { cache: 'no-cache' }))
      .then((resp) => {
        if (resp && resp.status === 200) {
          const copy = resp.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
        }
        return resp;
      })
      .catch(() => caches.open(CACHE_NAME)
        .then((cache) => cache.match(event.request, { ignoreSearch: true }))
        .then((c) => c || (event.request.mode === 'navigate' ? caches.match('./index.html') : undefined)))
  );
});
