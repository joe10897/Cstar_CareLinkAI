/* Copyright (c) 2026 Simon C.-Y. Wong. All rights reserved. */
const CACHE_NAME = 'petpulse-shell-v3';
const PRECACHE_URLS = [
  '/',
  '/manifest.webmanifest',
  '/favicon.png',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
  '/widgets/care-summary-template.json',
  '/widgets/care-summary-data.json',
  '/widgets/fgs-quick-template.json',
  '/widgets/fgs-quick-data.json',
];

const WIDGET_STATE_CACHE_KEY = '/widgets/live-state.json';

async function readWidgetData() {
  try {
    const cache = await caches.open(CACHE_NAME);
    const cached = await cache.match(WIDGET_STATE_CACHE_KEY);
    if (cached) return await cached.json();
    const res = await fetch('/widgets/care-summary-data.json');
    if (res && res.ok) return await res.json();
  } catch {
    // ignore fallback errors
  }
  return {
    petName: '咪寶 (Miso)',
    conditionLabel: '布偶貓 · IRIS 第 2 期照護基線',
    waterMl: 180,
    waterTargetMl: 250,
    waterPct: 72,
    fgsScore: 2,
    fgsStatusText: '2/10 微幅緊繃觀察',
  };
}

async function writeWidgetData(nextData) {
  try {
    const cache = await caches.open(CACHE_NAME);
    await cache.put(
      WIDGET_STATE_CACHE_KEY,
      new Response(JSON.stringify(nextData), {
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      })
    );
  } catch {
    // ignore storage errors
  }
}

async function renderOsWidgetByTag(tag, overrideData) {
  if (!('widgets' in self) || !self.widgets) return;
  try {
    const widget = await self.widgets.getByTag(tag);
    if (!widget) return;
    const templateUrl = widget.definition.msAcTemplate;
    const templateRes = await fetch(templateUrl);
    const template = await templateRes.text();
    const dataObj = overrideData || (await readWidgetData());
    await widget.update({
      template,
      data: JSON.stringify(dataObj),
    });
  } catch {
    // Windows Widgets runtime may be absent on non-Windows OS
  }
}

async function updateAllOsWidgets(overrideData) {
  await Promise.all([
    renderOsWidgetByTag('petpulse-care-summary', overrideData),
    renderOsWidgetByTag('petpulse-fgs-quick', overrideData),
  ]);
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_URLS)).catch(() => undefined)
  );
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith('petpulse-shell-') && key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => updateAllOsWidgets())
  );
  self.clients.claim();
});

self.addEventListener('message', (event) => {
  const msg = event.data;
  if (!msg || typeof msg !== 'object') return;
  if (msg.type === 'SYNC_WIDGET_STATE' && msg.payload) {
    event.waitUntil(
      writeWidgetData(msg.payload).then(() => updateAllOsWidgets(msg.payload))
    );
  }
});

self.addEventListener('widgetinstall', (event) => {
  event.waitUntil(renderOsWidgetByTag(event.widget.definition.tag));
});

self.addEventListener('widgetresume', (event) => {
  event.waitUntil(renderOsWidgetByTag(event.widget.definition.tag));
});

self.addEventListener('widgetclick', (event) => {
  const action = event.action || event.verb;
  if (action === 'openCameraFgs') {
    event.waitUntil(self.clients.openWindow('/app/fgs-scan?camera=1&source=widget'));
    return;
  }
  if (action === 'addWater50') {
    event.waitUntil(
      (async () => {
        const prev = await readWidgetData();
        const waterTargetMl = Number(prev.waterTargetMl || 250);
        const waterMl = Math.min(400, Number(prev.waterMl || 0) + 50);
        const waterPct = Math.min(100, Math.round((waterMl / Math.max(1, waterTargetMl)) * 100));
        const next = { ...prev, waterMl, waterPct, updatedAt: new Date().toISOString() };
        await writeWidgetData(next);
        await updateAllOsWidgets(next);
        const allClients = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        allClients.forEach((client) => {
          client.postMessage({ type: 'WIDGET_ADD_WATER', amount: 50, waterMl });
        });
      })()
    );
  }
});

function isStaticAsset(url) {
  return (
    url.pathname.startsWith('/assets/') ||
    url.pathname.startsWith('/icons/') ||
    url.pathname.startsWith('/images/') ||
    /\.(?:js|css|png|jpg|jpeg|webp|svg|woff2)$/i.test(url.pathname)
  );
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname === '/sw.js') return;

  if (request.mode === 'navigate') {
    if (
      url.pathname === '/deck' ||
      url.pathname.startsWith('/deck/') ||
      url.pathname === '/deck.html' ||
      url.pathname.startsWith('/PetPulse')
    ) {
      event.respondWith(
        fetch(request)
          .then((response) => {
            if (response && response.ok && !response.redirected) {
              const copy = response.clone();
              caches.open(CACHE_NAME).then((cache) => cache.put('/deck/', copy)).catch(() => undefined);
            }
            return response;
          })
          .catch(() => caches.match('/deck/').then((cached) => cached || Response.error()))
      );
      return;
    }

    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response && response.ok) {
            const copy = response.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put('/', copy)).catch(() => undefined);
          }
          return response;
        })
        .catch(() => caches.match('/').then((cached) => cached || Response.error()))
    );
    return;
  }

  if (isStaticAsset(url)) {
    event.respondWith(
      caches.open(CACHE_NAME).then((cache) =>
        cache.match(request).then((cached) => {
          const networkFetch = fetch(request)
            .then((response) => {
              if (response && response.ok) {
                cache.put(request, response.clone()).catch(() => undefined);
              }
              return response;
            })
            .catch(() => cached);
          return cached || networkFetch;
        })
      )
    );
  }
});
