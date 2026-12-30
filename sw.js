// Sitzt zwischen Karte und Internet und liefert gespeicherte Dateien, wenn das Netz fehlt.
// Gespeicherte Bereiche (Caches "bereich-…") legt js/offline.js an.

const APP_CACHE = 'app';
const REPORT_CACHE = 'lawine';
const RECENT_CACHE = 'zuletzt'; // angesehene Kacheln, die ältesten fliegen zuerst raus
const RECENT_MAX = 2000; // grob 100 MB
const RECENT_TRIM_EVERY = 100; // Aufräumen ist teuer, deshalb nicht bei jeder Kachel
const RECENT_FRESH_MS = 14 * 86400000; // danach zeigen und im Hintergrund erneuern
const SAVED_AT = 'x-gespeichert';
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
  else if (TILE_HOSTS.includes(hostname)) event.respondWith(tile(event));
});

// OpenFreeMap schreibt ein wechselndes Datum in die Adresse. Ohne das Datum bleibt
// Gespeichertes auch nach einem Update auffindbar. Gleiche Regel wie in js/offline.js.
const tileKey = (url) => url.replace(/(openfreemap\.org\/planet)\/[^/]+\//, '$1/');

async function tile(event) {
  const { request } = event;
  const key = tileKey(request.url);
  const saved = await caches.match(key, { ignoreVary: true }).catch(() => undefined);
  if (saved) {
    const since = Number(saved.headers.get(SAVED_AT)); // fehlt bei gespeicherten Bereichen, die bleiben
    if (since && Date.now() - since > RECENT_FRESH_MS) {
      event.waitUntil(fetch(request.url).then((response) => remember(key, response)).catch(() => {}));
    }
    return saved;
  }
  try {
    const response = await fetch(request);
    // no-store: js/offline.js legt die Kachel selbst in einen Bereich, doppelt wäre Verschwendung
    if (request.cache !== 'no-store' && response.status === 200) {
      event.waitUntil(remember(key, response.clone()).catch(() => {})); // voller Speicher ist kein Fehler
    }
    return response;
  } catch {
    return new Response(null, { status: 504 });
  }
}

let remembered = 0;
async function remember(key, response) {
  if (response.status !== 200) return;
  const blob = await response.blob();
  const cache = await caches.open(RECENT_CACHE);
  const headers = { 'Content-Type': response.headers.get('Content-Type') ?? blob.type, [SAVED_AT]: String(Date.now()) };
  await cache.put(key, new Response(blob, { headers }));
  if (remembered++ % RECENT_TRIM_EVERY) return;
  const keys = await cache.keys(); // älteste zuerst
  await Promise.all(keys.slice(0, Math.max(0, keys.length - RECENT_MAX)).map((old) => cache.delete(old)));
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
