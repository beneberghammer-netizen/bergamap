// Tourenplaner: Route aus Start, Ziel und Zwischenstopps, Auswertung und GPX.
import { terrainAt } from './dem.js';
import { add3dLines, onTerrainChange, hexToRgb } from './lines3d.js';
import { slopeClasses } from './slope.js';
import { MAX_STOPS, nameAt, setupStops, stopLabel } from './stops.js';
import {
  pathBetween, variantsBetween, chooseVariant, distanceToLine, cachedLegs, restoreLegs,
} from './routing.js';

const STORAGE_KEY = 'tour';
const SAMPLE_M = 15;
const MAX_SAMPLES = 2500;
const MAX_MARKERS = 60; // geladene GPX-Spuren haben oft tausende Punkte
const FLAT_COLOR = '#1769d2';
const VARIANT_COLOR = '#6b7a85';
// Aufstiegszeit nach der üblichen Faustregel: größerer Wert ganz, kleinerer halb
const CLIMB_M_PER_H = 400;
const WALK_KM_PER_H = 4;
const TAP_RADIUS = 18; // Bildpunkte: so nah an der Route bietet ein Tipp einen Zwischenstopp an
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

// Aus den Punkten die ganze Linie machen. Ein Punkt ist [Länge, Breite, folgen, Name]:
// `folgen` gilt für den Abschnitt zu diesem Punkt hin.
async function buildLine(points) {
  const line = [points[0]];
  const legs = [];
  let [missing, failed, ungraded] = [0, 0, 0];
  for (let i = 1; i < points.length; i++) { // nacheinander, um den freien Dienst zu schonen
    const legStart = line.length - 1;
    if (points[i][2]) {
      try {
        const route = await pathBetween(points[i - 1], points[i]);
        if (route) line.push(...route.line);
        else missing++;
        if (route && !route.graded) ungraded++;
      } catch { failed++; }
    }
    line.push(points[i]);
    legs.push(line.slice(legStart));
  }
  return { line, legs, missing, failed, ungraded };
}

async function withTerrain(samples) {
  const terrain = await Promise.all(samples.map(({ position }) => terrainAt(position)));
  samples.forEach((sample, i) => Object.assign(sample, terrain[i]));
  return samples;
}

const kilometres = (metres) => `${(metres / 1000).toLocaleString('de-DE', { maximumFractionDigits: 1 })} km`;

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

// pick(Bezeichnung, Ort) wählt einen Ort mit dem Fadenkreuz, onRoute meldet eine neu eingegebene Route.
export function setupTour(map, elements, beforeLayer, { pick, onRoute }) {
  const { name, stats, profile, hint, undo, clear, save, open, file, follow, variants, summary, mini, steep, more, details, stops: stopList, add } = elements;
  let enabled = false;
  let clickable = true;
  let stops = [null, null]; // Start, Zwischenstopps, Ziel; null = noch leer
  let points = []; // die ausgefüllten Stopps
  let legs = []; // gezeichnete Linie je Abschnitt
  let history = []; // frühere Stände für „Zurück“
  let samples = [];
  let markers = [];
  let others = []; // nicht gewählte Varianten: [{ index, samples }]
  let variantMarkers = [];
  let run = 0;
  let routeNote = '';
  let restored = false; // Tour vom letzten Besuch, noch unverändert

  map.addSource('tour', { type: 'geojson', attribution: 'Routen: © <a href="https://brouter.de">BRouter</a>', data: { type: 'FeatureCollection', features: [] } });
  for (const [id, color, width] of [['tour-rand', '#fff', 7], ['tour-2d', ['get', 'color'], 4]]) {
    map.addLayer({
      id, type: 'line', source: 'tour',
      layout: { visibility: 'none', 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': color, 'line-width': width },
    }, beforeLayer);
  }
  map.addSource('tour-varianten', { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  for (const [id, color, width] of [['tour-varianten-rand', '#fff', 5], ['tour-varianten', VARIANT_COLOR, 3]]) {
    map.addLayer({
      id, type: 'line', source: 'tour-varianten',
      layout: { visibility: 'none', 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': color, 'line-width': width },
    }, 'tour-rand');
  }
  const setVariantSegments = add3dLines(map, {
    id: 'tour-varianten-3d', before: beforeLayer, width: 3, casing: 5, lift: 0.014, minZoom: 9,
  });
  const setSegments = add3dLines(map, {
    id: 'tour-3d', before: beforeLayer, width: 4, casing: 7, lift: 0.015, minZoom: 9,
  });
  const popup = new maplibregl.Popup({ closeButton: false, className: 'tour-popup', offset: 10 });
  const cursor = new maplibregl.Marker({ element: Object.assign(document.createElement('div'), { className: 'tour-cursor' }) });

  const store = () => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        name: name.value, stops, follow: follow.checked, legs: cachedLegs(points),
      }));
    } catch { /* privater Modus: dann eben ohne Merken */ }
  };

  const draw = () => {
    const is3d = Boolean(map.getTerrain());
    for (const id of ['tour-varianten-rand', 'tour-varianten', 'tour-rand', 'tour-2d']) {
      map.setLayoutProperty(id, 'visibility', enabled && !is3d ? 'visible' : 'none');
    }
    draw3d();
  };

  const draw3d = () => {
    if (!enabled || !map.getTerrain()) { setSegments([]); setVariantSegments([]); return; }
    // Höhe des gerade gezeichneten Geländes, damit die Linie genau aufliegt
    const at = ({ position, elevation }) => [position, (map.queryTerrainElevation(position) || elevation) + 3];
    const placed = samples.map(at);
    setSegments(placed.slice(1).map((to, i) => ({
      from: placed[i], to, color: hexToRgb(colorFor(samples[i + 1].slope)),
    })));
    const color = hexToRgb(VARIANT_COLOR);
    setVariantSegments(others.flatMap((other) => {
      const line = other.samples.map(at);
      return line.slice(1).map((to, i) => ({ from: line[i], to, color }));
    }));
  };

  // show: danach die Karte auf die Eingabe ausrichten
  const change = (next, show = false) => {
    history = [...history.slice(-30), stops];
    restored = false;
    stops = next;
    return update(show);
  };
  const replace = (index, stop) => stops.map((old, i) => (i === index ? stop : old));
  const place = (index, { center, name: title }, show = true) =>
    change(replace(index, [...center, follow.checked, title]), show);

  const renderStops = setupStops(stopList, add, {
    set: (index, found) => place(index, found),
    clear: (index) => change(replace(index, null)),
    clearAll: () => change([null, null]),
    remove: (index) => change(stops.filter((_, i) => i !== index)),
    moveUp: (index) => change(stops.map((stop, i) => (i === index ? stops[i - 1] : i === index - 1 ? stops[index] : stop))),
    async pick(index) {
      const found = await pick(stopLabel(index, stops.length), stops[index]?.slice(0, 2));
      // Erst die fertige Route ins Bild holen, vorher bleibt der gewählte Ausschnitt stehen
      if (found) place(index, found, stops.every((stop, i) => stop || i === index));
    },
    locate(index) {
      hint.hidden = false;
      hint.textContent = 'Standort wird gesucht …';
      navigator.geolocation.getCurrentPosition(
        ({ coords }) => place(index, { center: [coords.longitude, coords.latitude], name: 'Mein Standort' }),
        () => {
          renderStops(stops);
          hint.textContent = 'Dein Standort ist nicht verfügbar. Erlaub ihn im Browser oder such den Ort.';
        },
        { enableHighAccuracy: true, timeout: 15000 },
      );
    },
  });
  add.addEventListener('click', () => {
    change([...stops.slice(0, -1), null, stops.at(-1)]);
    stopList.querySelectorAll('input')[stops.length - 2].focus();
  });

  // Karte auf die Route ausrichten, frei von Suche, Leiste und Fenster
  const showRoute = () => {
    const bounds = new maplibregl.LngLatBounds();
    (legs.length ? legs.flat() : points).forEach((position) => bounds.extend(position.slice(0, 2)));
    const small = matchMedia('(max-width: 640px)').matches;
    map.fitBounds(bounds, {
      padding: small ? { top: 110, bottom: 220, left: 40, right: 60 } : { top: 90, bottom: 70, left: 470, right: 80 },
      maxZoom: 14.5, pitch: map.getPitch(), bearing: map.getBearing(), duration: 900,
    });
  };

  // Stelle auf der Route unter dem Finger: { leg, lngLat }, oder undefined
  const routeAt = ({ x, y }) => {
    let best = { away: TAP_RADIUS };
    legs.forEach((line, leg) => {
      const pixels = line.map((position) => map.project(position.slice(0, 2)));
      for (let i = 1; i < line.length; i++) {
        const [a, b] = [pixels[i - 1], pixels[i]];
        const [dx, dy] = [b.x - a.x, b.y - a.y];
        const t = Math.min(1, Math.max(0, ((x - a.x) * dx + (y - a.y) * dy) / (dx * dx + dy * dy || 1)));
        const away = Math.hypot(a.x + dx * t - x, a.y + dy * t - y);
        if (away >= best.away) continue;
        const at = (axis) => line[i - 1][axis] + (line[i][axis] - line[i - 1][axis]) * t;
        best = { away, leg, lngLat: [at(0), at(1)] };
      }
    });
    return best.lngLat && best;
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
      else if (index < points.length - 1) element.classList.add('between');
      const marker = new maplibregl.Marker({ element, draggable: points.length <= MAX_MARKERS })
        .setLngLat(points[index].slice(0, 2)).addTo(map);
      marker.on('dragend', () => {
        const { lng, lat } = marker.getLngLat();
        change(replace(stops.indexOf(points[index]), [lng, lat, points[index][2], nameAt(map, { lng, lat })]));
      });
      element.addEventListener('click', (event) => event.stopPropagation()); // kein neuer Punkt
      return marker;
    });
  };

  // Varianten gibt es für den letzten Abschnitt, der Wegen folgt.
  const variantLeg = () => {
    for (let i = points.length - 1; i > 0; i--) {
      if (points[i][2]) return variantsBetween(points[i - 1], points[i]).routes.length > 1 ? [points[i - 1], points[i]] : null;
    }
    return null;
  };

  async function drawVariants(current) {
    const leg = variantLeg();
    const { routes, chosen } = leg ? variantsBetween(...leg) : { routes: [], chosen: 0 };
    const sampled = await Promise.all(routes.map(({ line }) => withTerrain(sampleRoute(line))));
    if (current !== run) return;
    others = sampled.map((items, index) => ({ index, samples: items })).filter(({ index }) => index !== chosen);
    map.getSource('tour-varianten').setData({
      type: 'FeatureCollection',
      features: others.map(({ samples: items }) => ({
        type: 'Feature', properties: {},
        geometry: { type: 'LineString', coordinates: items.map(({ position }) => position.toArray()) },
      })),
    });
    const pick = (index) => { chooseVariant(...leg, index); update(); };

    variants.replaceChildren(...sampled.map((items, index) => {
      const { distance, up } = analyse(items);
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('aria-pressed', index === chosen);
      const title = document.createElement('b');
      title.textContent = index + 1;
      button.setAttribute('aria-label', `Variante ${index + 1}: ${kilometres(distance)}, ${Math.round(up)} Höhenmeter`);
      const text = document.createElement('span');
      text.append(kilometres(distance), document.createElement('br'), `${Math.round(up)} Hm`);
      button.append(title, text);
      button.addEventListener('click', () => pick(index));
      return button;
    }));

    // Nummer dort auf die Karte, wo die Variante am weitesten von der gewählten Route weg ist
    variantMarkers.forEach((marker) => marker.remove());
    variantMarkers = !enabled ? [] : others.map(({ index, samples: items }) => {
      const main = routes[chosen].line;
      const step = Math.ceil(items.length / 60);
      const place = items.filter((_, i) => i % step === 0)
        .map(({ position }) => ({ position, away: distanceToLine(position.toArray(), main) }))
        .reduce((a, b) => (b.away > a.away ? b : a)).position;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'tour-variant';
      button.textContent = index + 1;
      button.setAttribute('aria-label', `Variante ${index + 1} wählen`);
      button.addEventListener('click', (event) => { event.stopPropagation(); pick(index); });
      return new maplibregl.Marker({ element: button }).setLngLat(place).addTo(map);
    });
  }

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
    undo.disabled = history.length === 0;
    clear.hidden = points.length === 0;
    save.disabled = !ready;
    stats.replaceChildren();
    summary.textContent = mini.textContent = '';
    steep.textContent = '';
    hint.hidden = false;
    if (!ready) {
      mini.textContent = 'Tour planen';
      hint.textContent = points.length
        ? `Jetzt fehlt noch ${stops[0] ? 'das Ziel' : 'der Start'}.`
        : 'Gib Start und Ziel ein oder wähl sie mit dem Symbol rechts im Feld auf der Karte.';
      return;
    }
    const result = analyse(samples);
    const minutes = Math.round((result.hours * 60) / 5) * 5;
    const time = `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')} h`;
    summary.textContent = mini.textContent = `${kilometres(result.distance)} · ${Math.round(result.up)} Hm · ${time}`;
    const entries = [
      ['Strecke', kilometres(result.distance)],
      ['Aufstieg', `${Math.round(result.up)} Hm`],
      ['Abstieg', `${Math.round(result.down)} Hm`],
      ['Aufstiegszeit', time],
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
    hint.textContent = (restored ? 'Das ist deine letzte Tour. ' : '') + routeNote;
    hint.hidden = !hint.textContent;
    steep.textContent = (result.steepDistance >= SAMPLE_M
      ? `${Math.round(result.steepDistance / 10) * 10} m der Route liegen in Hängen ab 30°. Hänge darüber sind nicht berücksichtigt.`
      : 'Kein Punkt der Route liegt in Hängen ab 30°. Hänge darüber sind nicht berücksichtigt.');
  };

  // Nach jeder Änderung: Route neu auswerten. `run` verwirft überholte Ergebnisse.
  async function update(show = false) {
    const current = ++run;
    points = stops.filter(Boolean);
    popup.remove();
    renderStops(stops);
    store();
    drawMarkers();
    cursor.remove();
    let next = [];
    legs = [];
    if (points.length > 1) {
      if (points.some(([, , on]) => on)) {
        hint.hidden = false;
        hint.textContent = 'Route wird berechnet …';
      }
      const { line, legs: built, missing, failed, ungraded } = await buildLine(points);
      if (current !== run) return;
      legs = built;
      routeNote = failed ? 'Der Routendienst antwortet gerade nicht, deshalb teils Luftlinie. '
        : missing ? 'Wo kein Weg passt, ist die Linie gerade. ' : '';
      if (ungraded) routeNote += 'Schwierigkeit unbekannt: Diese Variante kann ausgesetzte Steige enthalten. ';
      store();
      try {
        next = await withTerrain(sampleRoute(line));
      } catch {
        if (current === run) { hint.hidden = false; hint.textContent = 'Die Höhendaten sind gerade nicht erreichbar.'; }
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
    if (show) {
      showRoute();
      if (samples.length > 1 && stops.every(Boolean)) onRoute();
    }
    try { await drawVariants(current); } catch { /* ohne Höhendaten keine Varianten */ }
    if (current === run) draw();
  }

  map.on('click', ({ point }) => {
    if (!enabled || !clickable || stops.length >= MAX_STOPS) return;
    const hit = routeAt(point);
    if (!hit) return; // ein Tipp daneben ändert nichts
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = '+ Zwischenstopp hier';
    button.addEventListener('click', () => {
      const next = points[hit.leg + 1]; // folgt Wegen wie der Abschnitt, in dem er liegt
      const title = nameAt(map, { lng: hit.lngLat[0], lat: hit.lngLat[1] });
      change(stops.flatMap((stop) => (stop === next ? [[...hit.lngLat, next[2], title], stop] : [stop])));
    });
    popup.setLngLat(hit.lngLat).setDOMContent(button).addTo(map);
  });
  onTerrainChange(map, () => { if (enabled) draw3d(); });

  profile.addEventListener('pointermove', (event) => {
    if (samples.length < 2) return;
    const { left, width } = profile.getBoundingClientRect();
    const target = ((event.clientX - left) / width) * samples.at(-1).distance;
    const sample = samples.find(({ distance }) => distance >= target) ?? samples.at(-1);
    cursor.setLngLat(sample.position).addTo(map);
    profile.setAttribute('aria-label', `Höhenprofil, ${Math.round(sample.elevation)} m`);
    steep.textContent = `Bei ${kilometres(sample.distance)}: ` +
      `${Math.round(sample.elevation)} m, Hang ${Math.round(sample.slope)}°`;
  });
  profile.addEventListener('pointerleave', () => { cursor.remove(); drawStats(); });

  const showDetails = (on) => {
    details.hidden = !on;
    more.setAttribute('aria-expanded', on);
    more.textContent = on ? 'Weniger' : 'Mehr';
  };
  showDetails(true);
  more.addEventListener('click', () => showDetails(details.hidden));

  follow.addEventListener('change', store); // gilt ab dem nächsten Punkt
  undo.addEventListener('click', () => {
    stops = history.pop() ?? stops;
    update();
  });
  clear.addEventListener('click', () => {
    name.value = '';
    name.dispatchEvent(new Event('input'));
    change([null, null]); // „Zurück“ holt die Punkte wieder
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
      stops = tour.points.map((point) => [...point, false, 'Punkt aus GPX']);
      history = [];
      name.value = tour.name;
      name.dispatchEvent(new Event('input'));
      update(true);
    } catch {
      hint.hidden = false;
      hint.textContent = 'In dieser Datei habe ich keine Route gefunden.';
    }
  });

  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    // points: ältere Form ohne Namen und ohne leere Felder
    const known = saved?.stops ?? saved?.points?.map(([lng, lat, on]) => [lng, lat, on, 'Kartenpunkt']);
    if (Array.isArray(known)) {
      stops = known;
      while (stops.length < 2) stops.push(null);
      points = stops.filter(Boolean);
      restored = points.length > 0;
      follow.checked = saved.follow ?? true;
      restoreLegs(saved.legs ?? []);
      name.value = saved.name ?? '';
    }
  } catch { /* nichts Brauchbares gespeichert */ }

  renderStops(stops);

  return {
    setEnabled(on, takesClicks) {
      clickable = takesClicks;
      if (on !== enabled) {
        enabled = on;
        cursor.remove();
        popup.remove();
        if (on) update();
        else {
          drawMarkers();
          variantMarkers.forEach((marker) => marker.remove());
        }
      }
      draw(); // auch nach dem Umschalten zwischen 2D und 3D
    },
    covers: (point) => enabled && Boolean(routeAt(point)),
  };
}
