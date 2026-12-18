/*
 * Future Self service worker (see VERSION below).
 * - Caches only the app shell listed below, under a cache named for this release (fix I4).
 *   Nothing else is cached: API responses and any other request go straight to the network (contract §2, A5).
 * - A new release waits until the page asks it to take over ("Update" banner), so no one is switched mid-action.
 * - Push: shows minimal notifications; re-subscribes when the browser rotates the subscription (fix I5).
 */
const VERSION = '0.8.0';
const CACHE = `future-self-shell-${VERSION}`;
const SHELL = [
  './', './index.html', './manifest.webmanifest',
  './src/styles.css', './src/app.js', './src/config.js', './src/api.js', './src/intent.js', './src/format.js',
  './src/views.js', './src/icons.js', './src/demo.js', './src/fakebackend.js', './src/fixtures.js',
  './src/importlib.js', './src/importprompt.js',
  './icons/icon-192.png', './icons/icon-512.png', './icons/maskable-512.png', './icons/apple-touch-icon.png'
];
const SHELL_URLS = new Set(SHELL.map(p => new URL(p, self.registration.scope).href));
const ROUTES = ['today', 'goals', 'tasks', 'decisions', 'inbox', 'notifications', 'reviews', 'rewards', 'chat'];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)));
});

self.addEventListener('activate', event => {
  event.waitUntil(Promise.all([
    caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('future-self-') && k !== CACHE).map(k => caches.delete(k)))),
    self.clients.claim()
  ]));
});

self.addEventListener('message', event => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || url.pathname.includes('/api/')) return;   // never touched, never cached
  if (req.mode === 'navigate') {
    // Network first so a deploy is seen at once; the cached shell only when offline.
    event.respondWith(fetch(req).catch(() => caches.match('./index.html', { ignoreSearch: true })));
    return;
  }
  const href = url.origin + url.pathname;
  if (!SHELL_URLS.has(href)) return;
  event.respondWith(caches.open(CACHE).then(c => c.match(href).then(hit => hit || fetch(req))));
});

self.addEventListener('push', event => {
  // Payloads are minimal by contract ("1 decision waiting"); record text never travels in a push (§13).
  let p = {};
  try { p = event.data ? event.data.json() : {}; } catch { p = {}; }
  if (!p || typeof p !== 'object') p = {};
  const title = 'Future Self';
  const body = typeof p.body === 'string' && /^(Your briefing is ready|\d{1,2} decisions? waiting|Your evening review is ready|Life OS test message)$/.test(p.body) ? p.body : 'You have an update.';
  const route = ROUTES.includes(p.route) ? p.route : 'today';
  event.waitUntil(self.registration.showNotification(title, {
    body, icon: './icons/icon-192.png', badge: './icons/icon-192.png',
    tag: typeof p.tag === 'string' ? p.tag.slice(0, 70) : undefined, data: { route }
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const route = ROUTES.includes(event.notification.data?.route) ? event.notification.data.route : 'today';
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(async list => {
    for (const client of list) {
      if ('focus' in client) { await client.focus(); if ('navigate' in client) await client.navigate(`./#${route}`); return; }
    }
    return self.clients.openWindow(`./#${route}`);
  }));
});

self.addEventListener('pushsubscriptionchange', event => {
  // The browser replaced the subscription: subscribe again with the same key and tell the gateway.
  const old = event.oldSubscription;
  event.waitUntil((async () => {
    // A removal or permission revocation must not re-enable the device.
    const sub = event.newSubscription;
    if (!sub) return;
    await fetch('./api/v1/push/subscriptions', {
      method: 'POST', credentials: 'omit', cache: 'no-store',
      headers: { 'Content-Type': 'application/json', 'X-LifeOS-Client': `pwa/${VERSION}` },
      body: JSON.stringify({ ...sub.toJSON(), replaces: old?.endpoint || null })
    }).catch(() => {});
  })());
});
