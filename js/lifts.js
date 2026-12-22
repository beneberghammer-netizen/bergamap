// Lifte und Seilbahnen als Seile in der Luft (nur 3D-Topo-Ansicht).
// Daten: data/lifts.json, erzeugt mit tools/fetch-lifts.py aus OpenStreetMap.
import { add3dLines, onTerrainChange, hexToRgb } from './lines3d.js';

export const LIFT_LAYER = 'lifte';
const MIN_ZOOM = 12; // darunter ist die Karte eine Kugel, und Lifte wären nur Striche
const MAX_LIFTS = 300;
const STATION_M = 5; // Seilhöhe an der Station
const CLEARANCE_M = { cable_car: 18, gondola: 14, mixed_lift: 12, chair_lift: 10 }; // sonst 5 m
const SAMPLE_M = 40;
const COLOR = hexToRgb('#b5172e');

// Straffes Seil: obere konvexe Hülle über [Strecke, Mindesthöhe]
export function ropeOver(points) {
  const rope = [];
  for (const p of points) {
    while (rope.length >= 2) {
      const [a, b] = rope.slice(-2);
      if ((b[1] - a[1]) * (p[0] - a[0]) > (p[1] - a[1]) * (b[0] - a[0])) break;
      rope.pop();
    }
    rope.push(p);
  }
  return rope;
}

// Punkte alle SAMPLE_M Meter entlang des Lifts: [Strecke, LngLat]
function samplePath(line) {
  const samples = [];
  let distance = 0;
  for (let i = 0; i + 3 < line.length; i += 2) {
    const from = new maplibregl.LngLat(line[i], line[i + 1]);
    const to = new maplibregl.LngLat(line[i + 2], line[i + 3]);
    const length = from.distanceTo(to);
    const count = Math.max(1, Math.ceil(length / SAMPLE_M));
    for (let s = i === 0 ? 0 : 1; s <= count; s++) {
      const t = s / count;
      samples.push([
        distance + length * t,
        new maplibregl.LngLat(from.lng + (to.lng - from.lng) * t, from.lat + (to.lat - from.lat) * t),
      ]);
    }
    distance += length;
  }
  return samples;
}

export function setupLifts(map, beforeLayer) {
  let lifts;
  let loading;
  let visible = false;
  const setSegments = add3dLines(map, {
    id: LIFT_LAYER, before: beforeLayer, width: 2.2, casing: 4.5, lift: 0.001, minZoom: MIN_ZOOM,
  });

  const load = () => {
    loading ??= fetch('data/lifts.json')
      .then((response) => {
        if (!response.ok) throw new Error(`Lifte ${response.status}`);
        return response.json();
      })
      .then((data) => {
        lifts = data.map(([kind, , line]) => ({
          clearance: CLEARANCE_M[kind] ?? 5,
          line,
          middle: new maplibregl.LngLat((line[0] + line.at(-2)) / 2, (line[1] + line.at(-1)) / 2),
        }));
        rebuild();
      })
      .catch((error) => { loading = undefined; console.warn(error); });
  };

  const ropePoints = (lift) => {
    lift.samples ??= samplePath(lift.line);
    const last = lift.samples.length - 1;
    const profile = [];
    for (const [i, [distance, position]] of lift.samples.entries()) {
      const ground = map.queryTerrainElevation(position);
      if (!ground) return null; // Gelände hier noch nicht geladen
      const clearance = i === 0 || i === last ? STATION_M : lift.clearance;
      profile.push([distance, ground + clearance, position]);
    }
    return ropeOver(profile);
  };

  function rebuild() {
    if (!visible || !lifts || !map.getTerrain() || map.getZoom() < MIN_ZOOM) return;
    const centre = map.getCenter();
    const radius = 40000 / 2 ** (map.getZoom() - MIN_ZOOM); // Meter; weiter weg nicht mehr erkennbar
    const near = lifts
      .map((lift) => ({ lift, distance: centre.distanceTo(lift.middle) }))
      .filter(({ distance }) => distance < Math.max(radius, 8000))
      .sort((a, b) => a.distance - b.distance)
      .slice(0, MAX_LIFTS);

    setSegments(near.flatMap(({ lift }) => {
      const points = ropePoints(lift)?.map(([, height, position]) => [position, height]) ?? [];
      return points.slice(1).map((to, i) => ({ from: points[i], to, color: COLOR }));
    }));
  }
  onTerrainChange(map, rebuild);

  return {
    setVisible(on) {
      map.setLayoutProperty(LIFT_LAYER, 'visibility', on ? 'visible' : 'none');
      if (on === visible) return;
      visible = on;
      if (on) { load(); rebuild(); }
    },
  };
}
