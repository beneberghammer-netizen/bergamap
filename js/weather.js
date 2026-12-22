// Temperaturen an Gipfeln und Talorten von Open-Meteo (kostenlos für nicht-kommerzielle Nutzung).
// Jeder Ort wird mit seiner echten Höhe abgefragt, dadurch unterscheiden sich Gipfel und Tal.
import { labelText } from './layers.js';

const LAYERS = ['gipfel', 'orte'];
const MAX_PER_LAYER = { gipfel: 30, orte: 12 }; // jeder Ort zählt beim Dienst als eine Abfrage
const RELOAD_AFTER_MS = 60 * 60 * 1000;
const LOCALE = 'de-AT';

const featureName = ({ properties: p }) => p['name:de'] ?? p.name;

export function setupWeather(map, { slider, timeLabel, status }) {
  let enabled = false;
  let lightMap = false;
  let request;
  const cache = new Map(); // Name -> { loaded, times, temperature, freezing }

  const collectMissing = () => {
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
        const known = cache.get(name);
        if (known && Date.now() - known.loaded < RELOAD_AFTER_MS) continue;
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
        hourly: 'temperature_2m,freezing_level_height',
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
      }));
    }));
  };

  const selectedTime = () => {
    const hour = 3600;
    return Math.floor(Date.now() / 1000 / hour) * hour + slider.valueAsNumber * hour;
  };

  const draw = () => {
    const time = selectedTime();
    const temperatures = {};
    const freezing = [];
    for (const [name, forecast] of cache) {
      const i = forecast.times.indexOf(time);
      if (i < 0 || forecast.temperature[i] == null) continue;
      temperatures[name] = Math.round(forecast.temperature[i]) || 0; // "|| 0" macht aus -0 eine 0
      if (forecast.freezing[i] != null) freezing.push(forecast.freezing[i]);
    }
    for (const layer of LAYERS) {
      map.setLayoutProperty(layer, 'text-field', labelText(enabled ? temperatures : null, lightMap));
    }
    const label = new Date(time * 1000).toLocaleString(LOCALE, {
      weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
    });
    timeLabel.textContent = slider.valueAsNumber === 0 ? 'Jetzt' : label;
    slider.setAttribute('aria-valuetext', timeLabel.textContent);
    if (freezing.length) {
      freezing.sort((a, b) => a - b);
      const median = freezing[Math.floor(freezing.length / 2)];
      status.textContent = `Nullgradgrenze etwa ${(Math.round(median / 100) * 100).toLocaleString(LOCALE)} m`;
    }
  };

  const load = async () => {
    if (!enabled) return;
    request?.abort();
    const current = (request = new AbortController());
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
