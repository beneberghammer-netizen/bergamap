// Strecke auswerten und darstellen: Zahlen und Höhenprofil. Für eigene Touren und Skitouren.
import { terrainAt } from './dem.js';
import { slopeClasses } from './slope.js';

export const SAMPLE_M = 15;
const MAX_SAMPLES = 2500;
export const FLAT_COLOR = '#1769d2';
// Aufstiegszeit nach der üblichen Faustregel: größerer Wert ganz, kleinerer halb
const CLIMB_M_PER_H = 400;
const WALK_KM_PER_H = 4;
const NOISE_M = 4; // kleinere Auf und Abs sind Messrauschen und zählen nicht als Höhenmeter

export const colorFor = (slope) => slopeClasses.findLast(({ from }) => slope >= from)?.color ?? FLAT_COLOR;
export const toLngLat = ([lng, lat]) => new maplibregl.LngLat(lng, lat);

// Gleichmäßig verteilte Orte entlang der Route: [{ position, distance }]
export function sampleRoute(points) {
  const positions = points.map(toLngLat);
  const lengths = positions.slice(1).map((p, i) => positions[i].distanceTo(p));
  const step = Math.max(SAMPLE_M, lengths.reduce((a, b) => a + b, 0) / MAX_SAMPLES);
  const samples = [{ position: positions[0], distance: 0 }];
  let distance = 0;
  lengths.forEach((length, i) => {
    const count = Math.max(1, Math.ceil(length / step));
    for (let s = 1; s <= count; s++) {
      const t = s / count;
      const [a, b] = [positions[i], positions[i + 1]];
      samples.push({
        position: new maplibregl.LngLat(a.lng + (b.lng - a.lng) * t, a.lat + (b.lat - a.lat) * t),
        distance: distance + length * t,
      });
    }
    distance += length;
  });
  return samples;
}

export async function withTerrain(samples) {
  const terrain = await Promise.all(samples.map(({ position }) => terrainAt(position)));
  samples.forEach((sample, i) => Object.assign(sample, terrain[i]));
  return samples;
}

export const kilometres = (metres) => `${(metres / 1000).toLocaleString('de-DE', { maximumFractionDigits: 1 })} km`;

export function analyse(samples) {
  let [up, down, climbDistance, steepDistance] = [0, 0, 0, 0];
  let reference = samples[0].elevation;
  for (let i = 1; i < samples.length; i++) {
    const length = samples[i].distance - samples[i - 1].distance;
    const rise = samples[i].elevation - samples[i - 1].elevation;
    if (rise > -0.05 * length) climbDistance += length; // steigend oder fast eben
    if (samples[i].slope >= 30) steepDistance += length;
    const change = samples[i].elevation - reference;
    if (Math.abs(change) >= NOISE_M || i === samples.length - 1) {
      if (change > 0) up += change;
      else down -= change;
      reference = samples[i].elevation;
    }
  }
  const [vertical, horizontal] = [up / CLIMB_M_PER_H, climbDistance / 1000 / WALK_KM_PER_H];
  return {
    distance: samples.at(-1).distance,
    up,
    down,
    hours: Math.max(vertical, horizontal) + Math.min(vertical, horizontal) / 2,
    steepest: Math.max(...samples.map(({ slope }) => slope)),
    steepDistance,
    highest: Math.max(...samples.map(({ elevation }) => elevation)),
  };
}

export function duration(hours) {
  const minutes = Math.round((hours * 60) / 5) * 5;
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')} h`;
}

export function showStats(list, result) {
  const entries = [
    ['Strecke', kilometres(result.distance)],
    ['Aufstieg', `${Math.round(result.up)} Hm`],
    ['Abstieg', `${Math.round(result.down)} Hm`],
    ['Aufstiegszeit', duration(result.hours)],
    ['Höchster Punkt', `${Math.round(result.highest)} m`],
    ['Steilste Stelle', `${Math.round(result.steepest)}°`],
  ];
  list.replaceChildren(...entries.map(([label, value]) => {
    const item = document.createElement('div');
    const term = document.createElement('dt');
    const description = document.createElement('dd');
    term.textContent = label;
    description.textContent = value;
    item.append(term, description);
    return item;
  }));
}

export function drawProfile(profile, samples) {
  if (samples.length < 2) { profile.replaceChildren(); return; }
  const [width, height] = [300, 90];
  const total = samples.at(-1).distance || 1;
  const heights = samples.map(({ elevation }) => elevation);
  const low = Math.min(...heights);
  const range = Math.max(50, Math.max(...heights) - low);
  const x = (s) => (s.distance / total) * width;
  const y = (s) => height - 6 - ((s.elevation - low) / range) * (height - 14);
  const make = (tag, attributes) => {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    return node;
  };
  // Gleichfarbige Nachbarn zu einem Stück zusammenfassen
  const pieces = [];
  for (let i = 1; i < samples.length; i++) {
    const color = colorFor(samples[i].slope);
    if (pieces.at(-1)?.color !== color) pieces.push({ color, items: [samples[i - 1]] });
    pieces.at(-1).items.push(samples[i]);
  }
  profile.replaceChildren(
    ...pieces.flatMap(({ color, items }) => {
      const line = items.map((s) => `${x(s).toFixed(1)},${y(s).toFixed(1)}`).join(' ');
      const area = `${x(items[0]).toFixed(1)},${height} ${line} ${x(items.at(-1)).toFixed(1)},${height}`;
      return [
        make('polygon', { points: area, fill: color, opacity: 0.3 }),
        make('polyline', { points: line, fill: 'none', stroke: color, 'stroke-width': 2 }),
      ];
    }),
  );
}
