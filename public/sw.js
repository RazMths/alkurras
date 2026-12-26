/* AlKurras | الكُرّاس — Offline Service Worker */
const scope = self.registration.scope;
const cachePrefix = `alkurras:${scope}:`;
const cacheName = `${cachePrefix}v1`;
const appShell = [
  '',
  'index.html',
  'manifest.webmanifest',
  'icons/icon.svg',
  'icons/infinite-maze-spiral.svg',
  'icons/icon-192.png',
  'icons/icon-512.png',
].map((path) => new URL(path, scope).href);

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(cacheName).then((cache) => cache.addAll(appShell)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(
      keys
        .filter((key) => key.startsWith(cachePrefix) && key !== cacheName)
        .map((key) => caches.delete(key))
    ))
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET' || !request.url.startsWith(scope)) return;

  event.respondWith((async () => {
    const cache = await caches.open(cacheName);
    if (request.mode === 'navigate') {
      try {
        const response = await fetch(request);
        if (response.ok) await cache.put(request, response.clone());
        return response;
      } catch {
        return (await cache.match(request)) ?? (await cache.match(appShell[1])) ?? Response.error();
      }
    }

    const response = (await cache.match(request)) ?? (await fetch(request));
    if (response.ok && response.type === 'basic') {
      await cache.put(request, response.clone());
    }
    return response;
  })());
});
