// Sitzt zwischen Karte und Internet und liefert gespeicherte Dateien, wenn das Netz fehlt.
// Gespeicherte Bereiche (Caches "bereich-…") legt js/offline.js an.

const APP_CACHE = 'app';
const SLOW_NETWORK_MS = 4000; // bei einem Balken Empfang nicht ewig warten
const TILE_HOSTS = [
  'tiles.maps.eox.at', 'data.geopf.fr', 'wmts.geo.admin.ch', 'geoservices.buergernetz.bz.it',
  'mapsneu.wien.gv.at', 'wmtsod1.bayernwolke.de', 'tiles.mapterhorn.com', 'tiles.openfreemap.org',
];

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  const { hostname, pathname, origin } = url;
  if (hostname === 'unpkg.com' || pathname.startsWith('/fonts/')) event.respondWith(unchanging(event));
  else if (origin === self.location.origin || request.url === 'https://tiles.openfreemap.org/planet') {
    event.respondWith(newestFirst(event, origin + pathname));
  } else if (TILE_HOSTS.includes(hostname)) event.respondWith(tile(request));
});

// OpenFreeMap schreibt ein wechselndes Datum in die Adresse. Ohne das Datum bleibt
// Gespeichertes auch nach einem Update auffindbar. Gleiche Regel wie in js/offline.js.
const tileKey = (url) => url.replace(/(openfreemap\.org\/planet)\/[^/]+\//, '$1/');

async function tile(request) {
  const saved = await caches.match(tileKey(request.url), { ignoreVary: true });
  if (saved) return saved;
  try {
    return await fetch(request);
  } catch {
    return new Response(null, { status: 504 });
  }
}

const store = (event, key, response) => {
  if (!response.ok) return;
  const copy = response.clone();
  event.waitUntil(caches.open(APP_CACHE).then((cache) => cache.put(key, copy)));
};
const stored = (key) => caches.open(APP_CACHE).then((cache) => cache.match(key, { ignoreVary: true }));

async function unchanging(event) {
  const saved = await stored(event.request.url);
  if (saved) return saved;
  const response = await fetch(event.request);
  store(event, event.request.url, response);
  return response;
}

async function newestFirst(event, key) {
  const network = fetch(event.request).then((response) => {
    store(event, key, response);
    return response;
  });
  const saved = await stored(key);
  if (!saved) return network;
  const timeout = new Promise((resolve) => { setTimeout(resolve, SLOW_NETWORK_MS, saved); });
  return Promise.race([network.catch(() => saved), timeout]);
}
