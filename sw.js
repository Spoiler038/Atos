/* Service Worker: кешируем оболочку, остальное — network-first */
const CACHE_VERSION = 'kcrm-v168';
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

  if (
    url.hostname.includes('script.google.com') ||
    url.hostname.includes('googleusercontent.com') ||
    url.hostname.includes('ntfy.sh')
  ) {
    return;
  }

  if (req.mode === 'navigate') {
  event.respondWith(
    fetch(req, { cache: 'reload' }).then(res => {   // ← добавить cache: 'reload'
      const copy = res.clone();
      caches.open(CACHE_VERSION).then(c => c.put(req, copy));
      return res;
    }).catch(() => caches.match('./index.html'))
  );
  return;
}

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

/* ===== PUSH ===== */
self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (e) {
    data = { title: 'Конный клуб', body: event.data ? event.data.text() : '' };
  }

  // Парсим метаданные из url (Способ A — воркер не трогаем)
  let silent = data.silent === true || data.dataOnly === true;
  let evt = data.event || 'default';
  let lessonId = data.lessonId || '';
  let version = data.version || 0;
  try {
    const u = new URL(data.url || './', self.location.origin);
    if (u.searchParams.get('s') === '1') silent = true;
    if (u.searchParams.get('e')) evt = u.searchParams.get('e');
    if (u.searchParams.get('l')) lessonId = u.searchParams.get('l');
    if (u.searchParams.get('v')) version = Number(u.searchParams.get('v')) || 0;
  } catch (e) {}

  const title = data.title || 'Конный клуб';
  const body = data.body || data.message || '';
  const url = data.url || './';

   // ДИАГНОСТИКА:
  console.log('push data:', data, 'silent:', silent, 'evt:', evt, 's:', (() => { try { return new URL(url, self.location.origin).searchParams.get('s'); } catch (e) { return 'err'; } })(), 'title:', title, 'body:', body);

  // 1. Всегда уведомляем открытые окна (рефреш интерфейса)
  const notifyClients = self.clients
    .matchAll({ type: 'window', includeUncontrolled: true })
    .then(clients => {
      clients.forEach(client => {
        client.postMessage({
          type: 'PUSH_RECEIVED',
          event: evt,
          lessonId: lessonId,
          version: version
        });
      });
    });

  // 2. Silent/data-only — баннер не показываем, только рефреш
  if (silent) {
    event.waitUntil(notifyClients);
    return;
  }

  // 3. Обычный видимый пуш
  event.waitUntil(Promise.all([
    notifyClients,
    self.registration.showNotification(title, {
      body: body,
      icon: './icons/android/icon-192x192.png',
      badge: './icons/android/icon-72x72.png',
      vibrate: [200, 100, 200],
      data: { url: url },
      actions: [{ action: 'open', title: 'Открыть' }]
    })
  ]));
});

/* ===== NOTIFICATION CLICK ===== */
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const urlToOpen = (event.notification.data && event.notification.data.url) || './';

  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(clientList => {
      const appClient = clientList.find(c => c.url.includes(self.location.origin));
      if (appClient && 'focus' in appClient) {
        appClient.postMessage({ type: 'NOTIFICATION_CLICK', data: event.notification.data });
        return appClient.focus();
      }
      return self.clients.openWindow(urlToOpen);
    })
  );
});

/* ===== СООБЩЕНИЯ ОТ СТРАНИЦЫ ===== */
self.addEventListener('message', event => {
  if (!event.data) return;

  if (event.data.action === 'skipWaiting') {
    self.skipWaiting();
    return;
  }

  if (event.data.action === 'UPDATE_SPLASH' && event.data.url) {
    const url = event.data.url;
    event.waitUntil(
      caches.open(CACHE_VERSION).then(cache =>
        fetch(url, { cache: 'no-store' }).then(res => {
          if (res && res.status === 200) {
            return cache.put('./icons/splash.png', res.clone());
          }
        }).catch(() => {})
      ).then(() => {
        return self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(clients => {
          clients.forEach(c => c.postMessage({ type: 'SPLASH_UPDATED', url }));
        });
      })
    );
    return;
  }

  if (event.data.action === 'RESET_SPLASH') {
    event.waitUntil(
      caches.open(CACHE_VERSION).then(cache =>
        cache.delete('./icons/splash.png').then(() =>
          fetch('./icons/splash.png', { cache: 'no-store' }).then(res => {
            if (res && res.status === 200) return cache.put('./icons/splash.png', res.clone());
          }).catch(() => {})
        )
      ).then(() => {
        return self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(clients => {
          clients.forEach(c => c.postMessage({ type: 'SPLASH_RESET' }));
        });
      })
    );
    return;
  }
});
