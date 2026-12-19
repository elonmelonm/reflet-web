'use strict';
// La page ne s'ouvre plus sans Internet (ADR 0019). Ce fichier remplace celui des anciennes visites, efface leur copie
// puis se retire. Ne pas le supprimer du site : sans lui, ces navigateurs garderaient l'ancienne page.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (ev) => ev.waitUntil((async () => {
  for (const key of await caches.keys()) if (key.startsWith('reflet-page-')) await caches.delete(key);
  await self.clients.claim(); // l'ancienne page ouverte se recharge, sauf pendant un partage
  await self.registration.unregister();
})()));
