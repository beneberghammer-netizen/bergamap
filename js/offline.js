// Kartenausschnitte für unterwegs speichern. Ausgeliefert werden sie von sw.js.
import { createSources, DEM_URL, GLYPHS_URL } from './sources.js';
import { PHOTO_LAYERS } from './layers.js';

const STORAGE_KEY = 'offline-bereiche';
const PARALLEL = 8; // mehr wäre unfair gegenüber den freien Diensten
const RETRIES = 2;
const MAX_MB = 400;
const PLANET_URL = 'https://tiles.openfreemap.org/planet';

const cacheName = (id) => `bereich-${id}`;
const tileKey = (url) => url.replace(/(openfreemap\.org\/planet)\/[^/]+\//, '$1/'); // wie in sw.js
const megabytes = (bytes) => `${Math.max(1, Math.round(bytes / 1e6))} MB`;

function boundsAround({ lng, lat }, km) {
  const north = km / 2 / 111.32;
  const east = north / Math.cos((lat * Math.PI) / 180);
  return [lng - east, lat - north, lng + east, lat + north];
}

function tilesIn([west, south, east, north], z, margin) {
  const count = 2 ** z;
  const column = (lng) => Math.floor(((lng + 180) / 360) * count);
  const row = (lat) => Math.floor((0.5 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / (2 * Math.PI)) * count);
  const clamp = (v) => Math.min(count - 1, Math.max(0, v));
  const tiles = [];
  for (let x = clamp(column(west) - margin); x <= clamp(column(east) + margin); x++) {
    for (let y = clamp(row(north) - margin); y <= clamp(row(south) + margin); y++) tiles.push([z, x, y]);
  }
  return tiles;
}

const overlaps = (a, b) => !b || (a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1]);

// Alle Kacheln eines Bereichs. kb: gemessene Durchschnittsgröße, nur für die Schätzung.
function listTiles(bounds, sharp, osmUrl) {
  const sources = createSources('', '');
  const layers = [
    ...PHOTO_LAYERS.map((id) => ({
      url: sources[id].tiles[0].replace('ohne-weiss://', 'https://'),
      within: sources[id].bounds,
      from: id === 'satellit' ? 4 : 8,
      to: id === 'satellit' ? 12 : sharp ? 17 : 16,
      kb: id === 'satellit' ? 15 : 18,
    })),
    { url: DEM_URL, from: 4, to: 14, kb: 150, margin: () => 1 }, // Steilheit braucht die Nachbarn
    { url: osmUrl, from: 4, to: 14, kb: 200, margin: () => 0 }, // liegen entpackt im Speicher,
  ];
  const tiles = [];
  for (const { url, within, from, to, kb, margin = (z) => (z <= 11 ? 1 : 0) } of layers) {
    if (!overlaps(bounds, within)) continue;
    for (let z = from; z <= to; z++) {
      for (const [, x, y] of tilesIn(bounds, z, margin(z))) {
        tiles.push({ url: url.replace('{z}', z).replace('{x}', x).replace('{y}', y), kb });
      }
    }
  }
  return tiles;
}

// Programm, Schriften und Lifte, damit die Karte auch ohne Netz startet
async function saveApp() {
  const used = performance.getEntriesByType('resource').map(({ name }) => name.split('?')[0])
    .filter((url) => url.startsWith(location.origin) || url.startsWith('https://unpkg.com/'));
  const fonts = ['Noto Sans Regular', 'Noto Sans Bold', 'Noto Sans Italic'].flatMap((font) =>
    ['0-255', '256-511', '8192-8447'].map((range) =>
      GLYPHS_URL.replace('{fontstack}', encodeURIComponent(font)).replace('{range}', range)));
  const urls = new Set([location.pathname, 'manifest.webmanifest', 'data/lifts.json', 'data/regions.json', 'js/hazard-worker.js', PLANET_URL, ...fonts, ...used]);
  const responses = await Promise.all([...urls].map((url) => fetch(url)));
  if (responses.some(({ ok }) => !ok)) throw new Error('App unvollständig');
}

async function fetchTile(url, signal) {
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(url, { signal, cache: 'no-store' }); // sw.js soll sie nicht zusätzlich merken
      if (response.ok) return response;
      if (response.status < 500 && response.status !== 429) return null; // hier gibt es keine Kachel
      throw new Error(`Kachel ${response.status}`);
    } catch (error) {
      if (signal.aborted || attempt >= RETRIES) throw error;
      await new Promise((resolve) => { setTimeout(resolve, 1000 * 2 ** attempt); });
    }
  }
}

export function setupOffline(map, elements, beforeLayer) {
  const { size, sizeLabel, sharp, estimate, start, progress, status, list } = elements;
  const supported = 'serviceWorker' in navigator && 'caches' in window;
  let enabled = false;
  let running; // AbortController während des Speicherns
  let areas = [];
  try { areas = JSON.parse(localStorage.getItem(STORAGE_KEY)) ?? []; } catch { /* nichts gespeichert */ }

  const store = () => localStorage.setItem(STORAGE_KEY, JSON.stringify(areas));

  map.addSource('offline', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  map.addLayer({
    id: 'offline-rahmen', type: 'line', source: 'offline',
    layout: { 'line-join': 'round' },
    paint: { 'line-color': ['get', 'color'], 'line-width': 3 },
  }, beforeLayer);

  const currentBounds = () => boundsAround(map.getCenter(), size.valueAsNumber);

  function drawFrames() {
    const square = ([w, s, e, n], color) => ({
      type: 'Feature',
      properties: { color },
      geometry: { type: 'LineString', coordinates: [[w, s], [e, s], [e, n], [w, n], [w, s]] },
    });
    map.getSource('offline').setData({
      type: 'FeatureCollection',
      features: enabled
        ? [...areas.map(({ bounds }) => square(bounds, '#2fbf71')), ...(running ? [] : [square(currentBounds(), '#f2a03d')])]
        : [],
    });
  }

  // So zoomen, dass der ganze Rahmen in den Teil der Karte passt, den das Fenster frei lässt.
  // Mit padding liegt auch die Kartenmitte, also der Rahmen, in diesem freien Teil.
  function frameInView() {
    const panel = start.closest('.sheet').getBoundingClientRect();
    const { width, height } = map.getContainer().getBoundingClientRect();
    const phone = panel.width > width / 2;
    const padding = phone
      ? { top: 70, right: 0, bottom: height - panel.top, left: 0 }
      : { top: 0, right: 0, bottom: 0, left: panel.right };
    const free = Math.min(width - padding.left, height - padding.top - padding.bottom) * 0.75;
    const metresPerPixel = (size.valueAsNumber * 1000) / Math.max(free, 80);
    const equator = 40075016 * Math.cos((map.getCenter().lat * Math.PI) / 180);
    map.easeTo({ zoom: Math.log2(equator / (512 * metresPerPixel)), pitch: 0, bearing: 0, padding, duration: 500 });
  }

  function drawEstimate() {
    sizeLabel.textContent = `${size.value} × ${size.value} km`;
    const mb = listTiles(currentBounds(), sharp.checked, PLANET_URL).reduce((sum, { kb }) => sum + kb, 0) / 1000;
    const tooBig = mb > MAX_MB;
    estimate.textContent = tooBig ? 'Zu groß, bitte kleiner wählen.' : `Etwa ${Math.round(mb / 5) * 5 || 5} MB`;
    start.disabled = !supported || (tooBig && !running);
    start.textContent = running ? 'Abbrechen' : 'Ausschnitt speichern';
    size.disabled = sharp.disabled = Boolean(running);
    progress.hidden = !running;
  }

  function drawList() {
    list.replaceChildren(...areas.map((area) => {
      const item = document.createElement('li');
      const show = document.createElement('button');
      const remove = document.createElement('button');
      show.type = remove.type = 'button';
      show.textContent = `${area.name}, ${area.done ? megabytes(area.bytes) : 'unvollständig'}`;
      remove.textContent = 'Löschen';
      remove.setAttribute('aria-label', `${area.name} löschen`);
      remove.disabled = Boolean(running);
      show.addEventListener('click', () => map.fitBounds(area.bounds, { padding: 40, pitch: map.getPitch(), bearing: map.getBearing() }));
      remove.addEventListener('click', async () => {
        if (!confirm(`„${area.name}“ vom Gerät löschen?`)) return;
        await removeArea(area);
        status.textContent = 'Gelöscht.';
      });
      item.append(show, remove);
      return item;
    }));
  }

  async function removeArea(area) {
    await caches.delete(cacheName(area.id));
    areas = areas.filter(({ id }) => id !== area.id);
    store();
    drawList();
    drawFrames();
  }

  // Benannt nach dem Gipfel, der dem Mittelpunkt am nächsten liegt
  function nameFor(centre) {
    const [nearest] = map.queryRenderedFeatures({ layers: ['gipfel'] })
      .map(({ properties, geometry }) => ({
        name: properties['name:de'] ?? properties.name,
        distance: centre.distanceTo(new maplibregl.LngLat(...geometry.coordinates)),
      }))
      .sort((a, b) => a.distance - b.distance);
    return nearest?.name ?? `${centre.lat.toFixed(2)}° N, ${centre.lng.toFixed(2)}° O`;
  }

  async function save() {
    const bounds = currentBounds();
    const controller = new AbortController();
    const { signal } = controller;
    const area = { id: Date.now(), name: `${nameFor(map.getCenter())} (${size.value} km)`, bounds, bytes: 0, done: false };
    running = controller;
    areas.push(area);
    let screenLock;
    let failed = 0;
    let finished = 0;
    try {
      store();
      drawEstimate(); drawList(); drawFrames();
      status.textContent = 'Wird vorbereitet …';
      // Ohne diese Zusage darf der Browser Gespeichertes bei Platzmangel wegwerfen.
      navigator.storage?.persist?.().catch(() => {});
      screenLock = await navigator.wakeLock?.request('screen').catch(() => undefined);
      await connected.catch(() => { connected = connect(); return connected; });
      await saveApp();
      const planet = await (await fetch(PLANET_URL, { signal })).json();
      const tiles = listTiles(bounds, sharp.checked, planet.tiles[0]);
      const cache = await caches.open(cacheName(area.id));
      progress.max = tiles.length;

      const queue = tiles.values(); // alle Arbeiter nehmen sich reihum die nächste Kachel
      const worker = async () => {
        for (const { url } of queue) {
          signal.throwIfAborted();
          try {
            const response = await fetchTile(url, signal);
            if (response) {
              const blob = await response.blob();
              const put = () => cache.put(tileKey(url), new Response(blob, { headers: { 'Content-Type': blob.type } }));
              await put().catch(async (error) => {
                if (error.name !== 'QuotaExceededError') throw error;
                await caches.delete('zuletzt'); // bloß angesehene Kacheln machen Platz für den Ausschnitt
                await put();
              });
              area.bytes += blob.size;
            }
          } catch (error) {
            // Voller Speicher betrifft alle weiteren Kacheln, eine einzelne Störung nur diese.
            if (signal.aborted || error.name === 'QuotaExceededError') throw error;
            failed++;
          }
          progress.value = ++finished;
          status.textContent = `${Math.floor((finished / tiles.length) * 100)} % gespeichert, ${megabytes(area.bytes)}. Seite offen lassen.`;
        }
      };
      await Promise.all(Array.from({ length: PARALLEL }, worker));
      if (failed > tiles.length / 20) throw new Error('zu viele Lücken');
      area.done = true;
      status.textContent = failed
        ? `Gespeichert, ${failed} von ${tiles.length} Kacheln fehlen.`
        : 'Gespeichert. Dieser Ausschnitt geht jetzt auch ohne Netz.';
    } catch (error) {
      const cancelled = signal.aborted;
      controller.abort();
      await removeArea(area);
      status.textContent = cancelled ? 'Abgebrochen.'
        : error.name === 'QuotaExceededError' ? 'Der Speicher auf dem Gerät reicht nicht.'
          : 'Speichern hat nicht geklappt. Prüf die Verbindung und versuch es nochmal.';
    } finally {
      running = undefined;
      progress.value = 0;
      screenLock?.release().catch(() => {});
      store();
      drawEstimate(); drawList(); drawFrames();
    }
  }

  // Fertig, sobald sw.js diese Seite wirklich bedient. Scheitert statt ewig zu warten.
  const connect = async () => {
    await navigator.serviceWorker.register('sw.js');
    if (navigator.serviceWorker.controller) return;
    await new Promise((resolve, reject) => {
      navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true });
      setTimeout(reject, 10000, new Error('Offline-Speicher startet nicht'));
    });
  };
  let connected = supported && connect();
  if (supported) connected.catch((error) => console.warn(error));
  else status.textContent = 'Dieser Browser kann keine Karten speichern.';

  // Browser räumen manchmal selbst auf; dann den Eintrag nicht weiter versprechen.
  if (supported) {
    Promise.all(areas.map(({ id }) => caches.has(cacheName(id)))).then((present) => {
      const kept = areas.filter((_, i) => present[i]);
      if (kept.length < areas.length) {
        areas = kept;
        store();
        status.textContent = 'Der Browser hat gespeicherte Karten gelöscht. Bitte neu speichern.';
      }
      drawList();
    });
  }

  start.addEventListener('click', () => { if (running) running.abort(); else save(); });
  for (const input of [size, sharp]) input.addEventListener('input', () => { drawEstimate(); drawFrames(); });
  size.addEventListener('change', frameInView);
  map.on('move', () => { if (enabled && !running) drawFrames(); });
  map.on('moveend', () => { if (enabled) drawEstimate(); });

  return {
    setEnabled(on) {
      if (on === enabled) return;
      enabled = on;
      if (on) {
        drawEstimate();
        drawList();
        requestAnimationFrame(frameInView); // erst dann ist das Fenster ausgeklappt und messbar
      } else map.easeTo({ padding: { top: 0, right: 0, bottom: 0, left: 0 }, duration: 300 });
      drawFrames();
    },
  };
}
