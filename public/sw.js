/* ArcaNoe Service Worker - Progressive Web App */
const CACHE_NAME = 'ai-note-v6';

const STATIC_ASSETS = [
  '/',
  '/index.html',
  '/style.css',
  '/app.js',
  '/dialogs.js',
  '/recordings.css',
  '/recordings.js',
  '/dashboard.css',
  '/dashboard.js',
  '/graph.js',
  '/pwa.js',
  '/editor.js',
  '/editor-visual.js',
  '/editor-visual.css',
  '/gsap.min.js',
  '/theme.js',
  '/favicon.svg',
  '/icon-192.png',
  '/icon-512.png',
  '/manifest.json'
];

// Install: Pre-cache static assets
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(STATIC_ASSETS);
    }).then(() => self.skipWaiting())
  );
});

// Activate: Bersihkan cache versi lama
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key))
      );
    }).then(() => self.clients.claim())
  );
});

// Fetch: Network-First dengan Cache Fallback
self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);

  // Jangan cache non-GET request (POST, PUT, DELETE)
  if (req.method !== 'GET') {
    return;
  }

  // Jangan intercept streaming audio, HTTP Range request, atau halaman Catatan Cepat
  if (
    url.pathname.startsWith('/api/recordings/audio') ||
    req.headers.has('range') ||
    url.pathname === '/cepat' ||
    url.pathname === '/cepat.html' ||
    url.pathname === '/cepat.css' ||
    url.pathname === '/cepat.js'
  ) {
    return;
  }

  // API calls: Coba network dulu, fallback ke cache jika offline
  if (url.pathname.startsWith('/api/')) {
    event.respondWith(
      fetch(req)
        .then((networkRes) => {
          if (networkRes && networkRes.status === 200) {
            const clone = networkRes.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, clone));
          }
          return networkRes;
        })
        .catch(() => caches.match(req))
    );
    return;
  }

  // Static Assets: Network-first agar perubahan file selalu ter-update
  event.respondWith(
    fetch(req)
      .then((networkRes) => {
        if (networkRes && networkRes.status === 200) {
          const clone = networkRes.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, clone));
        }
        return networkRes;
      })
      .catch(() => {
        return caches.match(req).then((cached) => {
          if (cached) return cached;
          if (req.mode === 'navigate') {
            return caches.match('/index.html');
          }
          return new Response('Offline', { status: 503, statusText: 'Offline' });
        });
      })
  );
});

