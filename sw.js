/* Service Worker: кешируем оболочку, остальное — network-first */
const CACHE_VERSION = 'kcrm-v35';
const PRECACHE = [
  './',
  './index.html',
  './manifest.json',
  './icons/android/icon-192x192.png',
  './icons/android/icon-512x512.png',
  './icons/android/icon-72x72.png',
  './icons/ios/icon-180x180.png',
  './icons/splash.png'
];

/* ===== INSTALL ===== */
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_VERSION)
      .then(cache => cache.addAll(PRECACHE).catch(() => {}))
      .then(() => self.skipWaiting())
  );
});

/* ===== ACTIVATE ===== */
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(keys.filter(k => k !== CACHE_VERSION).map(k => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

/* ===== FETCH ===== */
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // GAS и сторонние API — не кешируем
  if (
    url.hostname.includes('script.google.com') ||
    url.hostname.includes('googleusercontent.com') ||
    url.hostname.includes('ntfy.sh')
  ) {
    return;
  }

  // Навигационные запросы: network-first, офлайн — из кеша
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).then(res => {
        const copy = res.clone();
        caches.open(CACHE_VERSION).then(c => c.put(req, copy));
        return res;
      }).catch(() => caches.match('./index.html'))
    );
    return;
  }

  // Всё остальное — cache-first с фоновым обновлением
  event.respondWith(
    caches.match(req).then(cached => {
      const network = fetch(req).then(res => {
        if (res && res.status === 200) {
          const copy = res.clone();
          caches.open(CACHE_VERSION).then(c => c.put(req, copy));
        }
        return res;
      }).catch(() => cached);
      return cached || network;
    })
  );
});

/* ===== PUSH (приём уведомлений) ===== */
self.addEventListener('push', (event) => {
  const data = event.data ? event.data.json() : {};
  const title = data.title || 'Конный клуб';
  const body = data.body || data.message || '';
  const url = data.url || './';

  event.waitUntil(
    self.registration.showNotification(title, {
      body: body,
      icon: './icons/android/icon-192x192.png',
      badge: './icons/android/icon-72x72.png',
      vibrate: [200, 100, 200],
      data: { url: url },
      actions: [{ action: 'open', title: 'Открыть' }]
    })
  );

  // Отправляем сообщение во все открытые окна приложения
  self.clients.matchAll({ type: 'window' }).then(clients => {
    clients.forEach(client => {
      client.postMessage({ type: 'PUSH_RECEIVED', data });
    });
  });
});

/* ===== NOTIFICATION CLICK ===== */
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const urlToOpen = (event.notification.data && event.notification.data.url) || './';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(clientList => {
      // Ищем уже открытое окно приложения
      const appClient = clientList.find(c => c.url.includes(self.location.origin));
      if (appClient && 'focus' in appClient) {
        appClient.postMessage({ type: 'NOTIFICATION_CLICK', data: event.notification.data });
        return appClient.focus();
      }
      // Если окна нет — открываем новое
      return self.clients.openWindow(urlToOpen);
    })
  );
});

/* ===== СООБЩЕНИЯ ОТ СТРАНИЦЫ ===== */
self.addEventListener('message', event => {
  if (!event.data) return;
  if (event.data.action === 'skipWaiting') {
    self.skipWaiting();
  }
});
