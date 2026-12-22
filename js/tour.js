// Tourenplaner: Punkte auf die Karte klicken, Auswertung und GPX.
import { terrainAt } from './dem.js';
import { add3dLines, onTerrainChange, hexToRgb } from './lines3d.js';
import { slopeClasses } from './slope.js';
import { pathBetween, cachedLegs, restoreLegs } from './routing.js';

const STORAGE_KEY = 'tour';
const SAMPLE_M = 15;
const MAX_SAMPLES = 2500;
const MAX_MARKERS = 60; // geladene GPX-Spuren haben oft tausende Punkte
const FLAT_COLOR = '#1769d2';
// Aufstiegszeit nach der üblichen Faustregel: größerer Wert ganz, kleinerer halb
const CLIMB_M_PER_H = 400;
const WALK_KM_PER_H = 4;
const NOISE_M = 4; // kleinere Auf und Abs sind Messrauschen und zählen nicht als Höhenmeter

const colorFor = (slope) => slopeClasses.findLast(({ from }) => slope >= from)?.color ?? FLAT_COLOR;
const toLngLat = ([lng, lat]) => new maplibregl.LngLat(lng, lat);

// Gleichmäßig verteilte Orte entlang der Route: [{ position, distance }]
function sampleRoute(points) {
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

// Aus den geklickten Punkten die ganze Linie machen. Ein Punkt ist [Länge, Breite, folgen]:
// `folgen` gilt für den Abschnitt zu diesem Punkt hin.
async function buildLine(points) {
  const line = [points[0]];
  let [missing, failed] = [0, 0];
  for (let i = 1; i < points.length; i++) { // nacheinander, um den freien Dienst zu schonen
    if (points[i][2]) {
      try {
        const path = await pathBetween(points[i - 1], points[i]);
        if (path) line.push(...path);
        else missing++;
      } catch { failed++; }
    }
    line.push(points[i]);
  }
  return { line, missing, failed };
}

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

export function toGpx(name, samples) {
  const escape = (text) => text.replace(/[<>&"]/g, (c) => `&#${c.charCodeAt(0)};`);
  const points = samples.map(({ position, elevation }) =>
    `<trkpt lat="${position.lat.toFixed(6)}" lon="${position.lng.toFixed(6)}"><ele>${elevation.toFixed(1)}</ele></trkpt>`);
  return `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Bergamap" xmlns="http://www.topografix.com/GPX/1/1">
<trk><name>${escape(name)}</name><trkseg>
${points.join('\n')}
</trkseg></trk></gpx>
`;
}

export function fromGpx(text) {
  const xml = new DOMParser().parseFromString(text, 'application/xml');
  const read = (tag) => [...xml.getElementsByTagNameNS('*', tag)]
    .map((node) => [Number(node.getAttribute('lon')), Number(node.getAttribute('lat'))])
    .filter(([lng, lat]) => Number.isFinite(lng) && Number.isFinite(lat) && Math.abs(lat) <= 85);
  const points = read('trkpt').length ? read('trkpt') : read('rtept');
  if (points.length < 2) throw new Error('Keine Route in der Datei');
  return { name: xml.getElementsByTagNameNS('*', 'name')[0]?.textContent.trim() || 'Geladene Tour', points };
}

export function setupTour(map, elements, beforeLayer) {
  const { name, stats, profile, hint, undo, clear, save, open, file, follow } = elements;
  let enabled = false;
  let points = [];
  let samples = [];
  let markers = [];
  let run = 0;
  let routeNote = '';

  map.addSource('tour', { type: 'geojson', attribution: 'Routen: © <a href="https://brouter.de">BRouter</a>', data: { type: 'FeatureCollection', features: [] } });
  for (const [id, color, width] of [['tour-rand', '#fff', 7], ['tour-2d', ['get', 'color'], 4]]) {
    map.addLayer({
      id, type: 'line', source: 'tour',
      layout: { visibility: 'none', 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': color, 'line-width': width },
    }, beforeLayer);
  }
  const setSegments = add3dLines(map, {
    id: 'tour-3d', before: beforeLayer, width: 4, casing: 7, lift: 0.015, minZoom: 9,
  });
  const cursor = new maplibregl.Marker({ element: Object.assign(document.createElement('div'), { className: 'tour-cursor' }) });

  const store = () => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        name: name.value, points, follow: follow.checked, legs: cachedLegs(points),
      }));
    } catch { /* privater Modus: dann eben ohne Merken */ }
  };

  const draw = () => {
    const is3d = Boolean(map.getTerrain());
    for (const id of ['tour-rand', 'tour-2d']) {
      map.setLayoutProperty(id, 'visibility', enabled && !is3d ? 'visible' : 'none');
    }
    draw3d();
  };

  const draw3d = () => {
    if (!enabled || !map.getTerrain()) return setSegments([]);
    // Höhe des gerade gezeichneten Geländes, damit die Linie genau aufliegt
    const at = ({ position, elevation }) => [position, (map.queryTerrainElevation(position) || elevation) + 3];
    const placed = samples.map(at);
    setSegments(placed.slice(1).map((to, i) => ({
      from: placed[i], to, color: hexToRgb(colorFor(samples[i + 1].slope)),
    })));
  };

  const drawMarkers = () => {
    markers.forEach((marker) => marker.remove());
    markers = [];
    if (!enabled) return;
    const shown = points.length <= MAX_MARKERS ? points.map((_, i) => i) : [0, points.length - 1];
    markers = shown.map((index) => {
      const element = document.createElement('div');
      element.className = 'tour-point';
      if (index === 0) element.classList.add('start');
      const marker = new maplibregl.Marker({ element, draggable: points.length <= MAX_MARKERS })
        .setLngLat(points[index]).addTo(map);
      marker.on('dragend', () => {
        const { lng, lat } = marker.getLngLat();
        points[index] = [lng, lat, points[index][2]];
        update();
      });
      element.addEventListener('click', (event) => event.stopPropagation()); // kein neuer Punkt
      return marker;
    });
  };

  const drawProfile = () => {
    if (samples.length < 2) return profile.replaceChildren();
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
  };

  const drawStats = () => {
    const ready = samples.length > 1;
    undo.disabled = clear.disabled = points.length === 0;
    save.disabled = !ready;
    stats.replaceChildren();
    if (!ready) {
      hint.textContent = points.length
        ? 'Klick auf den nächsten Punkt deiner Route.'
        : 'Klick auf die Karte, um den Start zu setzen.';
      return;
    }
    const result = analyse(samples);
    const minutes = Math.round((result.hours * 60) / 5) * 5;
    const entries = [
      ['Strecke', `${(result.distance / 1000).toLocaleString('de-DE', { maximumFractionDigits: 1 })} km`],
      ['Aufstieg', `${Math.round(result.up)} Hm`],
      ['Abstieg', `${Math.round(result.down)} Hm`],
      ['Aufstiegszeit', `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')} h`],
      ['Höchster Punkt', `${Math.round(result.highest)} m`],
      ['Steilste Stelle', `${Math.round(result.steepest)}°`],
    ];
    for (const [label, value] of entries) {
      const item = document.createElement('div');
      const term = document.createElement('dt');
      const description = document.createElement('dd');
      term.textContent = label;
      description.textContent = value;
      item.append(term, description);
      stats.append(item);
    }
    hint.textContent = routeNote + (result.steepDistance >= SAMPLE_M
      ? `${Math.round(result.steepDistance / 10) * 10} m der Route liegen in Hängen ab 30°. Hänge darüber sind nicht berücksichtigt.`
      : 'Kein Punkt der Route liegt in Hängen ab 30°. Hänge darüber sind nicht berücksichtigt.');
  };

  // Nach jeder Änderung: Route neu auswerten. `run` verwirft überholte Ergebnisse.
  async function update() {
    const current = ++run;
    store();
    drawMarkers();
    cursor.remove();
    let next = [];
    if (points.length > 1) {
      if (points.some(([, , on]) => on)) hint.textContent = 'Route wird berechnet …';
      const { line, missing, failed } = await buildLine(points);
      if (current !== run) return;
      routeNote = failed ? 'Der Routendienst antwortet gerade nicht, deshalb teils Luftlinie. '
        : missing ? 'Wo kein Weg passt, ist die Linie gerade. ' : '';
      store();
      try {
        next = sampleRoute(line);
        const terrain = await Promise.all(next.map(({ position }) => terrainAt(position)));
        next.forEach((sample, i) => Object.assign(sample, terrain[i]));
      } catch {
        if (current === run) hint.textContent = 'Die Höhendaten sind gerade nicht erreichbar.';
        return;
      }
    }
    if (current !== run) return;
    samples = next;
    map.getSource('tour').setData({
      type: 'FeatureCollection',
      features: samples.slice(1).map((s, i) => ({
        type: 'Feature',
        properties: { color: colorFor(s.slope) },
        geometry: { type: 'LineString', coordinates: [samples[i].position.toArray(), s.position.toArray()] },
      })),
    });
    drawStats();
    drawProfile();
    draw();
  }

  map.on('click', ({ lngLat }) => {
    if (!enabled || points.length > MAX_MARKERS) return;
    points.push([lngLat.lng, lngLat.lat, follow.checked]);
    update();
  });
  onTerrainChange(map, () => { if (enabled) draw3d(); });

  profile.addEventListener('pointermove', (event) => {
    if (samples.length < 2) return;
    const { left, width } = profile.getBoundingClientRect();
    const target = ((event.clientX - left) / width) * samples.at(-1).distance;
    const sample = samples.find(({ distance }) => distance >= target) ?? samples.at(-1);
    cursor.setLngLat(sample.position).addTo(map);
    profile.setAttribute('aria-label', `Höhenprofil, ${Math.round(sample.elevation)} m`);
    hint.textContent = `Bei ${(sample.distance / 1000).toLocaleString('de-DE', { maximumFractionDigits: 1 })} km: ` +
      `${Math.round(sample.elevation)} m, Hang ${Math.round(sample.slope)}°`;
  });
  profile.addEventListener('pointerleave', () => { cursor.remove(); drawStats(); });

  follow.addEventListener('change', store); // gilt ab dem nächsten Punkt
  undo.addEventListener('click', () => { points.pop(); update(); });
  clear.addEventListener('click', () => {
    if (points.length > 2 && !confirm('Diese Tour löschen?')) return;
    points = [];
    name.value = '';
    update();
  });
  name.addEventListener('change', store);
  save.addEventListener('click', () => {
    const title = name.value.trim() || 'Meine Tour';
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([toGpx(title, samples)], { type: 'application/gpx+xml' }));
    link.download = `${title.replace(/[^\p{L}\p{N} _-]/gu, '')}.gpx`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
  });
  open.addEventListener('click', () => file.click());
  file.addEventListener('change', async () => {
    const [selected] = file.files;
    file.value = '';
    if (!selected) return;
    if (points.length > 2 && !confirm('Die geladene Tour ersetzt deine aktuelle. Fortfahren?')) return;
    try {
      const tour = fromGpx(await selected.text());
      points = tour.points;
      name.value = tour.name;
      const bounds = new maplibregl.LngLatBounds();
      points.forEach((point) => bounds.extend(point));
      map.fitBounds(bounds, { padding: 100, pitch: map.getPitch(), bearing: map.getBearing() });
      update();
    } catch {
      hint.textContent = 'In dieser Datei habe ich keine Route gefunden.';
    }
  });

  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (Array.isArray(saved?.points)) {
      points = saved.points;
      follow.checked = saved.follow ?? true;
      restoreLegs(saved.legs ?? []);
      name.value = saved.name ?? '';
    }
  } catch { /* nichts Brauchbares gespeichert */ }

  return {
    setEnabled(on) {
      if (on !== enabled) {
        enabled = on;
        map.getCanvas().style.cursor = on ? 'crosshair' : '';
        if (on) map.doubleClickZoom.disable();
        else map.doubleClickZoom.enable();
        cursor.remove();
        if (on) update();
        else drawMarkers();
      }
      draw(); // auch nach dem Umschalten zwischen 2D und 3D
    },
  };
}
