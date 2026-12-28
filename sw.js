// Offline support: caches the app itself (never your email or calendar data).
const VERSION = 'dash-v13';
const SHELL = ['./', 'index.html', 'css/styles.css', 'css/styles.css?v=12', 'css/voice.css', 'css/voice.css?v=12', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png',
  'js/app.js', 'js/app.js?v=12', 'js/store.js', 'js/classifier.js', 'js/quickadd.js', 'js/ics.js', 'js/sync.js', 'js/samples.js', 'js/reminders.js',
  'js/integrations/google.js', 'js/integrations/microsoft.js', 'js/integrations/icsfeed.js', 'js/integrations/apple.js', 'js/integrations/browser.js', 'js/cloudsync.js', 'js/finance.js', 'js/flower.js', 'js/voice.js', 'js/assistant.js'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL.map((url) => new Request(url, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
// Network first so updates show right away; fall back to the cache when offline.
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(fetch(e.request, { cache: 'no-cache' }).then((res) => {
    if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(e.request, copy)); }
    return res;
  }).catch(() => caches.match(e.request, { ignoreSearch: true }).then((r) => r || caches.match('index.html'))));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then((list) => (list[0] ? list[0].focus() : self.clients.openWindow('./'))));
});
