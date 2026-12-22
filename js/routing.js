// Routen zwischen zwei Punkten entlang vorhandener Wege, mit Varianten zur Auswahl.
// Die erste kommt vom freien Dienst BRouter: Er kennt die Schwierigkeit der Wege. Dabei gehen
// nur die beiden Koordinaten an brouter.de. Weitere berechnet path-graph.js auf dem Gerät,
// ohne Netz auch die erste. Dort fehlt die Angabe zur Schwierigkeit.
import { suggestRoutes } from './path-graph.js';

const PROFILE = 'hiking-mountain'; // erlaubt auch anspruchsvolle Bergwege
const TIMEOUT_MS = 15000;
const PATIENCE_MS = 5000; // so lange warten, wenn es schon eigene Vorschläge gibt
const MAX_ROUTES = 3;
const SAME_PLACE_M = 25;
const MAX_SHARED = 0.7;

const cache = new Map(); // Abschnitt → { routes: [{ line, graded }], chosen }
const key = (from, to) => [...from.slice(0, 2), ...to.slice(0, 2)].map((v) => v.toFixed(5)).join(',');
const distance = ([a, b], [c, d]) => new maplibregl.LngLat(a, b).distanceTo(new maplibregl.LngLat(c, d));

async function askService(from, to) {
  const lonlats = [from, to].map(([lng, lat]) => `${lng.toFixed(5)},${lat.toFixed(5)}`).join('|');
  const query = new URLSearchParams({ lonlats, profile: PROFILE, alternativeidx: 0, format: 'geojson' });
  const response = await fetch(`https://brouter.de/brouter?${query}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  // 4xx: hier gibt es keinen Weg. Alles andere ist eine Störung und darf später nochmal versucht werden.
  if (response.status >= 400 && response.status < 500 && response.status !== 429) return null;
  if (!response.ok) throw new Error(`BRouter ${response.status}`);
  const line = (await response.json()).features[0].geometry.coordinates
    .map(([lng, lat]) => [Number(lng.toFixed(6)), Number(lat.toFixed(6))]);
  // Liegt der nächste Weg weiter weg als das Ziel selbst, ist der direkte Weg sinnvoller.
  if (distance(from, line[0]) + distance(line.at(-1), to) >= distance(from, to)) return null;
  return line;
}

// Abstand eines Punkts von einer Linie in Metern
export function distanceToLine([lng, lat], line) {
  const [sx, sy] = [111320 * Math.cos((lat * Math.PI) / 180), 111320];
  let nearest = Infinity;
  for (let i = 1; i < line.length; i++) {
    const [ax, ay] = [(line[i - 1][0] - lng) * sx, (line[i - 1][1] - lat) * sy];
    const [dx, dy] = [(line[i][0] - lng) * sx - ax, (line[i][1] - lat) * sy - ay];
    const t = Math.min(1, Math.max(0, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
    nearest = Math.min(nearest, Math.hypot(ax + dx * t, ay + dy * t));
  }
  return nearest;
}

// Welcher Anteil von line verläuft auf other?
function sharedPart(line, other) {
  let [shared, total] = [0, 0];
  for (let i = 1; i < line.length; i++) {
    const length = distance(line[i - 1], line[i]);
    total += length;
    if (distanceToLine(line[i], other) < SAME_PLACE_M) shared += length;
  }
  return shared / (total || 1);
}

async function findRoutes(from, to) {
  const service = askService(from, to);
  service.catch(() => {}); // wird unten ausgewertet
  let own = [];
  let ownFailed = false;
  try { own = await suggestRoutes(from, to) ?? []; } catch { ownFailed = true; }

  let first = null;
  try {
    const giveUp = () => new Promise((_, reject) => {
      setTimeout(reject, PATIENCE_MS, new Error('BRouter zu langsam'));
    });
    first = await (own.length ? Promise.race([service, giveUp()]) : service);
  } catch (error) {
    if (!own.length && (ownFailed || navigator.onLine)) throw error;
  }
  const routes = first ? [{ line: first, graded: true }] : [];
  for (const line of own) {
    if (routes.length < MAX_ROUTES && routes.every((other) => sharedPart(line, other.line) <= MAX_SHARED)) {
      routes.push({ line, graded: false });
    }
  }
  return { routes, chosen: 0 };
}

// Gewählte Route von from nach to: { line, graded }, oder undefined, wenn kein Weg passt
export async function pathBetween(from, to) {
  const id = key(from, to);
  if (!cache.has(id)) cache.set(id, await findRoutes(from, to));
  const { routes, chosen } = cache.get(id);
  return routes[chosen];
}

export const variantsBetween = (from, to) => cache.get(key(from, to)) ?? { routes: [], chosen: 0 };
export function chooseVariant(from, to, index) {
  cache.get(key(from, to)).chosen = index;
}

// Schon berechnete Abschnitte mit der Tour merken, damit ein Neuladen nichts neu anfragt.
export const cachedLegs = (points) => points.slice(1)
  .map((to, i) => key(points[i], to))
  .filter((id) => cache.get(id)?.routes.length)
  .map((id) => {
    const { routes, chosen } = cache.get(id);
    return [id, { routes: routes.map(({ line, graded }) => ({ line, graded })), chosen }];
  });
export function restoreLegs(legs) {
  for (const [id, leg] of legs) if (Array.isArray(leg?.routes)) cache.set(id, leg); // ältere Form: neu berechnen
}
