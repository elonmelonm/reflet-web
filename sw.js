'use strict';
// Ouverture hors ligne (ADR 0014). Garde une copie de la page, et rien d'autre : aucune donnée de partage ne passe ici.
// Les deux valeurs sont remplies par scripts/publier-page.sh : l'empreinte de chaque fichier, et celle de l'ensemble.
const FILES = {
  "index.html": "sha256-KxKkvkdOAIcQlC5G3cFmd3jgGquhDeYyUogTi4/lqWE=",
  "app.js": "sha256-KaJXdfM+r42AKxVePsuFUfO4qjj16GK87Z0VdLrkEtQ=",
  "style.css": "sha256-YdykBHTaw98kGFyXJKYSaJCKmhte24/GFPerv9+SiOQ=",
  "mona-sans.ttf": "sha256-/W55Y0ta6ASkWqx+LjwqMltBKR+6WQNPRzKwE1uEdbM=",
  "favicon.ico": "sha256-69TcE3jz7T9oLe1G6Y/ZBlx9mi2tsBjGfve7VF5XOHM=",
  "favicon.svg": "sha256-/uhzgzOH2o/DkMzOc8geEeT3ZsdkN7k+Z6pBZ/GtJzo=",
  "vendor/qrcode-1.4.4.js": "sha256-GK45n4EYK8nekW6cd7GV3yDMWNby1VpisIWimfG/F4A="
};
const VERSION = '39389d98a7b27de4';
const PREFIX = 'reflet-page-';
const CACHE = PREFIX + VERSION;

// Tout ou rien : un seul fichier absent ou différent de son empreinte, et l'ancienne copie reste en place.
self.addEventListener('install', (ev) => ev.waitUntil((async () => {
  const got = await Promise.all(Object.entries(FILES).map(async ([name, integrity]) => {
    const res = await fetch(name, { integrity, cache: 'reload', credentials: 'omit', redirect: 'error' });
    if (!res.ok) throw new Error('fichier indisponible');
    return [name, res];
  }));
  const cache = await caches.open(CACHE);
  await Promise.all(got.map(([name, res]) => cache.put(name, res)));
  await self.skipWaiting();
})()));

self.addEventListener('activate', (ev) => ev.waitUntil((async () => {
  for (const key of await caches.keys()) if (key.startsWith(PREFIX) && key !== CACHE) await caches.delete(key);
  await self.clients.claim();
})()));

self.addEventListener('fetch', (ev) => {
  const url = new URL(ev.request.url), root = new URL(self.registration.scope);
  if (ev.request.method !== 'GET' || url.origin !== root.origin || !url.pathname.startsWith(root.pathname)) return;
  const name = url.pathname.slice(root.pathname.length) || 'index.html';
  if (!Object.hasOwn(FILES, name)) return; // le navigateur s'en charge
  ev.respondWith(caches.open(CACHE).then((c) => c.match(name)).then((hit) => hit || fetch(ev.request)));
});
