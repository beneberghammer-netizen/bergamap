// Sitzt zwischen Karte und Internet und liefert gespeicherte Dateien, wenn das Netz fehlt.
// Gespeicherte Bereiche (Caches "bereich-…") legt js/offline.js an.

const APP_CACHE = 'app';
const REPORT_CACHE = 'lawine';
const REPORT_HOSTS = ['static.avalanche.report', 'regions.avalanches.org'];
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
  if (hostname === 'unpkg.com' || hostname === 'raw.githubusercontent.com' || pathname.startsWith('/fonts/')) event.respondWith(unchanging(event));
  else if (origin === self.location.origin || request.url === 'https://tiles.openfreemap.org/planet') {
    event.respondWith(newestFirst(event, origin + pathname));
  } else if (REPORT_HOSTS.includes(hostname)) event.respondWith(newestFirst(event, request.url, REPORT_CACHE));
  else if (TILE_HOSTS.includes(hostname)) event.respondWith(tile(request));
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

const store = (event, key, response, name = APP_CACHE) => {
  if (!response.ok) return;
  const copy = response.clone();
  event.waitUntil(caches.open(name).then((cache) => cache.put(key, copy).then(() => dropOldReports(name, cache))));
};
// Zu Hause geladene Lawinenberichte bleiben unterwegs lesbar, bis sie veraltet sind.
async function dropOldReports(name, cache) {
  if (name !== REPORT_CACHE) return;
  const oldest = new Date(Date.now() - 2 * 86400000).toISOString().slice(0, 10);
  for (const request of await cache.keys()) {
    const [, date] = request.url.match(/eaws_bulletins\/([\d-]{10})\//) ?? [];
    if (date && date < oldest) await cache.delete(request);
  }
}
const stored = (key, name = APP_CACHE) => caches.open(name).then((cache) => cache.match(key, { ignoreVary: true }));

async function unchanging(event) {
  const saved = await stored(event.request.url);
  if (saved) return saved;
  const response = await fetch(event.request);
  store(event, event.request.url, response);
  return response;
}

// GitHub erlaubt Browsern, Dateien 10 Minuten ungefragt wiederzuverwenden. Nach einem Update träfe
// so die neue Seite auf altes Programm und neue Schalter blieben tot. Deshalb immer nachfragen.
function fetchFresh(request) {
  if (new URL(request.url).origin !== self.location.origin) return fetch(request);
  // Seitenaufrufe lassen sich nicht mit Optionen wiederholen, nur über ihre Adresse.
  if (request.mode === 'navigate') return fetch(request.url, { cache: 'no-cache', redirect: 'manual' });
  return fetch(request, { cache: 'no-cache' });
}

async function newestFirst(event, key, name) {
  const network = fetchFresh(event.request).then((response) => {
    store(event, key, response, name);
    return response;
  });
  const saved = await stored(key, name);
  if (!saved) return network;
  const timeout = new Promise((resolve) => { setTimeout(resolve, SLOW_NETWORK_MS, saved); });
  return Promise.race([network.catch(() => saved), timeout]);
}
