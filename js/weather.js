// Temperaturen an Gipfeln und Talorten von Open-Meteo (kostenlos für nicht-kommerzielle Nutzung).
// Jeder Ort wird mit seiner echten Höhe abgefragt, dadurch unterscheiden sich Gipfel und Tal.
// Weit draußen stehen stattdessen Symbole in einem gleichmäßigen Raster.
import { labelText, temperatureColor, OVERVIEW_ZOOM } from './layers.js';
import { addWeatherImages, weatherImage } from './weather-icons.js';

const LAYERS = ['gipfel', 'orte'];
const MAX_PER_LAYER = { gipfel: 30, orte: 12 }; // jeder Ort zählt beim Dienst als eine Abfrage
const MAX_GRID = 40;
const RELOAD_AFTER_MS = 60 * 60 * 1000;
const LOCALE = 'de-AT';

const featureName = ({ properties: p }) => p['name:de'] ?? p.name;

// Rasterpunkte im Bild, die nächsten zur Mitte zuerst: Schlüssel -> { lat, lng, elevation }.
// Das Raster ist fest auf der Erde verankert, so springen die Symbole beim Schieben nicht.
function gridPoints(map) {
  const { clientWidth: width, clientHeight: height } = map.getCanvas();
  // Abstand am Rechner 128 bis 256 Bildpunkte, am Handy 90 bis 181
  const level = Math.floor(map.getZoom() + (width < 640 ? 0.5 : 0)) + 2;
  const n = 2 ** level;
  const centre = maplibregl.MercatorCoordinate.fromLngLat(map.getCenter());
  const [column, row] = [Math.floor(centre.x * n), Math.floor(centre.y * n)];
  const found = [];
  for (let y = Math.max(0, row - 8); y <= Math.min(n - 1, row + 8); y++) {
    for (let i = column - 8; i <= column + 8; i++) {
      const [mx, my] = [(i + 0.5) / n, (y + 0.5) / n];
      const { lng, lat } = new maplibregl.MercatorCoordinate(mx, my).toLngLat();
      const pixel = map.project([lng, lat]);
      if (pixel.x < 0 || pixel.y < 0 || pixel.x > width || pixel.y > height) continue;
      const x = ((i % n) + n) % n; // über die Datumsgrenze hinweg
      found.push({
        key: `raster/${level}/${x}/${y}`,
        distance: Math.hypot(mx - centre.x, my - centre.y),
        point: { lat, lng: ((lng + 540) % 360) - 180, elevation: null },
      });
    }
  }
  found.sort((a, b) => a.distance - b.distance);
  return new Map(found.slice(0, MAX_GRID).map(({ key, point }) => [key, point]));
}

export function setupWeather(map, { slider, timeLabel, mini, status }) {
  addWeatherImages(map);
  let enabled = false;
  let lightMap = false;
  let request;
  let grid; // Rasterpunkte im Bild, solange weit herausgezoomt ist
  let drawnView = '';
  const cache = new Map(); // Name -> { loaded, times, temperature, freezing, code, isDay }

  const isFresh = (key) => Date.now() - (cache.get(key)?.loaded ?? 0) < RELOAD_AFTER_MS;

  const collectMissing = () => {
    if (grid) return new Map([...grid].filter(([key]) => !isFresh(key)));
    const missing = new Map();
    for (const layer of LAYERS) {
      const seen = new Set();
      const centre = map.getCenter();
      const nearestFirst = map.queryRenderedFeatures({ layers: [layer] })
        .map((feature) => ({ feature, distance: centre.distanceTo(new maplibregl.LngLat(...feature.geometry.coordinates)) }))
        .sort((a, b) => a.distance - b.distance);
      for (const { feature } of nearestFirst) {
        const name = featureName(feature);
        if (seen.has(name) || seen.size >= MAX_PER_LAYER[layer]) continue;
        const [lng, lat] = feature.geometry.coordinates;
        const elevation = feature.properties.ele ?? (map.getTerrain() && map.queryTerrainElevation([lng, lat]));
        seen.add(name);
        if (isFresh(name)) continue;
        // Ohne Höhenangabe nimmt der Dienst sein eigenes Geländemodell.
        missing.set(name, { lat, lng, elevation: elevation || null });
      }
    }
    return missing;
  };

  const fetchForecasts = async (missing, signal) => {
    // Orte mit und ohne bekannte Höhe getrennt abfragen: Die Höhenliste muss vollständig sein.
    const entries = [...missing];
    const groups = [entries.filter(([, p]) => p.elevation), entries.filter(([, p]) => !p.elevation)];
    await Promise.all(groups.filter((g) => g.length).map(async (group) => {
      const params = new URLSearchParams({
        latitude: group.map(([, p]) => p.lat.toFixed(4)).join(),
        longitude: group.map(([, p]) => p.lng.toFixed(4)).join(),
        hourly: 'temperature_2m,freezing_level_height,weather_code,is_day',
        forecast_days: 4,
        timeformat: 'unixtime',
      });
      if (group[0][1].elevation) params.set('elevation', group.map(([, p]) => Math.round(p.elevation)).join());
      const response = await fetch(`https://api.open-meteo.com/v1/forecast?${params}`, { signal });
      if (!response.ok) throw new Error(`Wetter ${response.status}`);
      const forecasts = [await response.json()].flat();
      forecasts.forEach(({ hourly }, index) => cache.set(group[index][0], {
        loaded: Date.now(),
        times: hourly.time,
        temperature: hourly.temperature_2m,
        freezing: hourly.freezing_level_height,
        code: hourly.weather_code,
        isDay: hourly.is_day,
      }));
    }));
  };

  const selectedTime = () => {
    const hour = 3600;
    return Math.floor(Date.now() / 1000 / hour) * hour + slider.valueAsNumber * hour;
  };

  const drawGrid = (time) => {
    const features = [];
    for (const [key, { lng, lat }] of grid) {
      const forecast = cache.get(key);
      const i = forecast ? forecast.times.indexOf(time) : -1;
      if (i < 0 || forecast.temperature[i] == null) continue;
      const degrees = Math.round(forecast.temperature[i]) || 0;
      features.push({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [lng, lat] },
        properties: {
          label: `${degrees}°`,
          color: temperatureColor(degrees, lightMap),
          image: weatherImage(forecast.code[i], forecast.isDay[i], forecast.temperature[i]),
        },
      });
    }
    map.getSource('wetter-weit').setData({ type: 'FeatureCollection', features });
    if (features.length) status.textContent = 'Grober Überblick. Für Gipfel und Tal näher heranzoomen.';
  };

  const draw = () => {
    const time = selectedTime();
    const temperatures = {};
    const images = {};
    const freezing = [];
    for (const [name, forecast] of cache) {
      if (name.startsWith('raster/')) continue;
      const i = forecast.times.indexOf(time);
      if (i < 0 || forecast.temperature[i] == null) continue;
      temperatures[name] = Math.round(forecast.temperature[i]) || 0; // "|| 0" macht aus -0 eine 0
      images[name] = weatherImage(forecast.code[i], forecast.isDay[i], forecast.temperature[i]);
      if (forecast.freezing[i] != null) freezing.push(forecast.freezing[i]);
    }
    for (const layer of LAYERS) {
      map.setLayoutProperty(layer, 'text-field', labelText(enabled ? { temperatures, images } : null, lightMap));
    }
    const label = new Date(time * 1000).toLocaleString(LOCALE, {
      weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
    });
    timeLabel.textContent = mini.textContent = slider.valueAsNumber === 0 ? 'Jetzt' : label;
    slider.setAttribute('aria-valuetext', timeLabel.textContent);
    if (grid) drawGrid(time);
    else if (freezing.length) {
      freezing.sort((a, b) => a - b);
      const median = freezing[Math.floor(freezing.length / 2)];
      status.textContent = `Nullgradgrenze etwa ${(Math.round(median / 100) * 100).toLocaleString(LOCALE)} m`;
    }
  };

  const load = async () => {
    if (!enabled) return;
    request?.abort();
    const current = (request = new AbortController());
    grid = map.getZoom() < OVERVIEW_ZOOM ? gridPoints(map) : null;
    const view = grid ? [...grid.keys()].join() : 'nah';
    if (view !== drawnView) { // schon Bekanntes sofort zeigen
      drawnView = view;
      draw();
    }
    const missing = collectMissing();
    if (!missing.size) return;
    try {
      if (!cache.size) status.textContent = 'Lädt …';
      await fetchForecasts(missing, current.signal);
    } catch {
      if (!current.signal.aborted) status.textContent = 'Das Wetter ist gerade nicht erreichbar.';
      return;
    }
    if (!current.signal.aborted && enabled) draw();
  };

  // Erst laden, wenn die Karte stillsteht. Das Zeichnen löst wieder "idle" aus, aber dann
  // fehlt nichts mehr und load() tut nichts.
  map.on('idle', load);

  let frame;
  slider.addEventListener('input', () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(draw);
  });

  return {
    // light: dunkle Schriftfarben für die helle Topo-Karte
    setEnabled(on, light) {
      if (on === enabled && light === lightMap) return;
      enabled = on;
      lightMap = light;
      draw();
      if (on) map.triggerRepaint();
      else request?.abort();
    },
  };
}
