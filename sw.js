/* Change VERSION with every release: that is what makes installed apps update. */
const PREFIX = 'sarrafi-ledger-', VERSION = PREFIX + 'v45';
const FILES = ['./', 'app.css', 'core.js', 'i18n.js', 'sync.js', 'pdf.js', 'paper.js', 'app.js', 'manifest.webmanifest', 'fonts/Vazirmatn.woff2', 'icons/danial-180.png', 'icons/danial-192.png', 'icons/danial-512.png', 'icons/danial-mask-512.png', 'icons/letterhead.png', 'icons/bar.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))));
});

// Other apps can share this address, so only this app's own old caches are removed.
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith(PREFIX) && k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('message', e => { if (e.data === 'activate') self.skipWaiting(); });

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(caches.open(VERSION).then(async c => {
    const hit = await c.match(e.request.mode === 'navigate' ? './' : e.request, { ignoreSearch: true });
    return hit || fetch(e.request);
  }));
});
