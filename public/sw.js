'use strict';
const CACHE='lgy-v8-4-public-ready';
const ASSETS=['/','/styles.css','/app.js','/manifest.webmanifest','/favicon.ico','/assets/logo-lgy.webp','/assets/apple-touch-icon.png','/assets/android-chrome-192.png','/assets/android-chrome-512.png','/assets/maskable-icon-512.png'];
self.addEventListener('install',event=>{self.skipWaiting();event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(ASSETS)))});
self.addEventListener('activate',event=>event.waitUntil(Promise.all([self.clients.claim(),caches.keys().then(keys=>Promise.all(keys.filter(key=>key!==CACHE).map(key=>caches.delete(key))))])));
self.addEventListener('fetch',event=>{
  const url=new URL(event.request.url);
  if(event.request.method!=='GET'||url.origin!==self.location.origin||url.pathname.startsWith('/api/')||url.pathname.includes('/admin')||url.pathname.startsWith('/paiement/')||url.pathname.startsWith('/compte')||url.pathname.startsWith('/commande'))return;
  event.respondWith(fetch(event.request).then(response=>{if(response.ok){const copy=response.clone();caches.open(CACHE).then(cache=>cache.put(event.request,copy))}return response}).catch(()=>caches.match(event.request)));
});
