// Route zwischen zwei Punkten entlang vorhandener Wege. Rechnet der freie Dienst BRouter
// auf OpenStreetMap-Daten; dabei gehen nur die beiden Koordinaten an brouter.de.
const PROFILE = 'hiking-mountain'; // erlaubt auch anspruchsvolle Bergwege
const TIMEOUT_MS = 15000;

const cache = new Map();
const key = (from, to) => [...from.slice(0, 2), ...to.slice(0, 2)].map((v) => v.toFixed(5)).join(',');
const distance = ([a, b], [c, d]) => new maplibregl.LngLat(a, b).distanceTo(new maplibregl.LngLat(c, d));

async function fetchRoute(from, to) {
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

// Punkte zwischen from und to entlang der Wege, oder null, wenn kein Weg passt
export async function pathBetween(from, to) {
  const id = key(from, to);
  if (!cache.has(id)) cache.set(id, await fetchRoute(from, to));
  return cache.get(id);
}

// Schon berechnete Abschnitte mit der Tour merken, damit ein Neuladen nichts neu anfragt.
export const cachedLegs = (points) => points.slice(1)
  .map((to, i) => key(points[i], to))
  .filter((id) => cache.get(id))
  .map((id) => [id, cache.get(id)]);
export function restoreLegs(legs) {
  for (const [id, line] of legs) cache.set(id, line);
}
