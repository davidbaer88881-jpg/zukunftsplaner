// Zukunftsplaner Service Worker
const CACHE = 'zp-v11';
const SHELL = ['./', './index.html', './manifest.json?v=3', './app-icon-192.png', './app-icon-512.png', './app-icon-180.png'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).catch(() => {})); self.skipWaiting(); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return; // Daten & Bilder nie cachen
  e.respondWith(fetch(e.request).then(r => { const c = r.clone(); caches.open(CACHE).then(x => x.put(e.request, c)); return r; }).catch(() => caches.match(e.request).then(r => r || caches.match('./index.html'))));
});
self.addEventListener('push', e => {
  let d = {}; try { d = e.data.json(); } catch { d = { title: 'Zukunftsplaner', body: e.data?.text() || '' }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Zukunftsplaner', {
    body: d.body || '', icon: 'app-icon-192.png', badge: 'app-icon-192.png', tag: d.tag, renotify: true, data: { url: d.url || './' },
  }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || './', self.registration.scope).href;
  const tab = url.split('#')[1];
  e.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    for (const c of list) if (c.url.startsWith(self.registration.scope)) { c.focus(); if (tab) c.postMessage({ tab }); return; }
    return clients.openWindow(url);
  }));
});
