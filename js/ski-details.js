// Beschreibung einer Skitour. Die Alpenvereine liefern Verlauf, Namen und teils die Schwierigkeit;
// alles andere rechnet die Karte aus Verlauf und Höhendaten aus.
import { analyse, duration, drawProfile, kilometres, sampleRoute, showStats, withTerrain } from './route-stats.js';

const STEEP = 30;
const DIRECTIONS = ['Nord', 'Nordost', 'Ost', 'Südost', 'Süd', 'Südwest', 'West', 'Nordwest'];
// SAC-Skala, Stelle = Wert im Datensatz; 0 heißt unbekannt
const GRADES = [null, 'L', 'L+', 'WS−', 'WS', 'WS+', 'ZS−', 'ZS', 'ZS+', 'S−', 'S', 'S+', 'SS−', 'SS', 'SS+', 'AS−', 'AS', 'AS+', 'EX'];
const GRADE_NAMES = { L: 'leicht', WS: 'wenig schwierig', ZS: 'ziemlich schwierig', S: 'schwierig', SS: 'sehr schwierig', AS: 'außerordentlich schwierig', EX: 'extrem schwierig' };
const TRAVERSE = 3;
const TYPES = {
  1: 'Endet an einem Ort ohne Zufahrt, meist einer Hütte.',
  2: 'Beginnt an einem Ort ohne Zufahrt, meist einer Hütte. Der Weg dorthin ist nicht mitgerechnet.',
};

export function gradeText(grade) {
  const short = GRADES[grade];
  return short ? `${short}, ${GRADE_NAMES[short.replace(/[+−]/, '')]}` : null;
}

const apart = ([aLng, aLat], [bLng, bLat]) => Math.hypot((aLng - bLng) * Math.cos((aLat * Math.PI) / 180), aLat - bLat);

// Stücke aneinanderhängen. Jedes kann in beide Richtungen gespeichert sein.
export function joinPieces(pieces, lines, places) {
  const parts = pieces.map((id) => {
    const [begin, end, caution, foot] = places.get(id);
    const line = [];
    for (let i = begin; i < end; i += 2) line.push([lines[i], lines[i + 1]]);
    return { line, caution, foot };
  });
  if (parts.length > 1) {
    const next = parts[1].line;
    const gap = (point) => Math.min(apart(point, next[0]), apart(point, next.at(-1)));
    if (gap(parts[0].line[0]) < gap(parts[0].line.at(-1))) parts[0].line.reverse();
  }
  for (let i = 1; i < parts.length; i++) {
    const last = parts[i - 1].line.at(-1);
    if (apart(last, parts[i].line.at(-1)) < apart(last, parts[i].line[0])) parts[i].line.reverse();
  }
  return parts;
}

const lengthOf = (line) => line.slice(1).reduce((sum, point, i) =>
  sum + new maplibregl.LngLat(...line[i]).distanceTo(new maplibregl.LngLat(...point)), 0);
// Lieber keine Beschreibung als eine falsche: Nur Touren, die klar von einem Start zu einem Ziel hinaufführen.
const MAX_GAP_M = 20;
const MAX_BELOW_TOP_M = 30;
export function isClearTour(tour, parts) {
  const gaps = parts.slice(1).map(({ line }, i) =>
    new maplibregl.LngLat(...parts[i].line.at(-1)).distanceTo(new maplibregl.LngLat(...line[0])));
  return Boolean(tour.start && tour.stop) && !tour.twin && tour.type !== TRAVERSE
    && new Set(tour.pieces).size === tour.pieces.length && gaps.every((gap) => gap <= MAX_GAP_M);
}
export function isClearClimb(samples, { up, down, highest }) {
  return samples.every(({ elevation, slope }) => Number.isFinite(elevation) && Number.isFinite(slope))
    && up >= 100 && highest - samples.at(-1).elevation <= MAX_BELOW_TOP_M && down <= Math.max(50, up * 0.1);
}

const roundTo = (value, step) => Math.round(value / step) * step;
const metres = (value) => `${value.toLocaleString('de-DE')} m`;

// Wo die Spur in steilen Hängen liegt: Höhen und die häufigsten Hangrichtungen
function steepText(samples) {
  const steep = samples.filter(({ slope }) => slope >= STEEP);
  if (steep.length < 2) return null; // „nirgends steil“ klänge nach „sicher“
  const counts = DIRECTIONS.map(() => 0);
  for (const { azimuth } of steep) counts[Math.round(azimuth / 45) % 8]++;
  const main = counts.map((count, i) => [count, DIRECTIONS[i]]).sort(([a], [b]) => b - a)
    .filter(([count], i) => i < 2 && count >= steep.length * 0.25).map(([, name]) => name);
  const heights = steep.map(({ elevation }) => elevation);
  const [low, high] = [Math.min(...heights), Math.max(...heights)].map((h) => roundTo(h, 50));
  const where = low === high ? `bei etwa ${metres(low)}` : `zwischen etwa ${metres(low)} und ${metres(high)}`;
  const facing = main.length ? `, meist in Hängen Richtung ${main.join(' und ')}` : ', in wechselnden Hangrichtungen';
  return `Steile Abschnitte ab 30° liegen ${where}${facing}.`;
}

function describe(tour, parts, samples, result) {
  const from = tour.start ? `${tour.start} (${metres(roundTo(samples[0].elevation, 10))})` : metres(roundTo(samples[0].elevation, 10));
  const steepest = samples.reduce((a, b) => (b.slope > a.slope ? b : a));
  const caution = parts.filter((part) => part.caution).reduce((sum, { line }) => sum + lengthOf(line), 0);
  const foot = parts.filter((part) => part.foot).reduce((sum, { line }) => sum + lengthOf(line), 0);
  return [
    `Von ${from} geht es über ${kilometres(result.distance)} und ${Math.round(result.up).toLocaleString('de-DE')} Höhenmeter bis auf ${metres(Math.round(result.highest))}. `
      + `Rechne für den Aufstieg mit etwa ${duration(result.hours)} ohne Pausen.`,
    TYPES[tour.type],
    steepText(samples),
    steepest.slope >= STEEP && (`Am steilsten ist es mit rund ${Math.round(steepest.slope)}° bei etwa ${metres(roundTo(steepest.elevation, 10))}.`),
    tour.depot > 0 && `Skidepot etwa ${metres(Math.round(tour.depot))} vor dem Ziel, den Rest gehst du zu Fuß.`,
    tour.depot === -1 && 'Das Ziel ist mit Ski erreichbar.',
    foot >= 10 && `Etwa ${metres(Math.max(10, roundTo(foot, 10)))} sind als Fußstrecke eingetragen.`,
    caution >= 10 && `Auf etwa ${metres(Math.max(10, roundTo(caution, 10)))} ist besondere Vorsicht eingetragen.`,
  ].filter(Boolean);
}

export function setupSkiDetails(map, { title, mini, route, text, stats, profile, note, search }) {
  let run = 0;
  let samples = [];
  const cursor = new maplibregl.Marker({ element: Object.assign(document.createElement('div'), { className: 'tour-cursor' }) });
  const idleNote = note.textContent;
  const showUnclear = () => {
    samples = [];
    text.replaceChildren(paragraph('Zu dieser Tour gibt es keine Beschreibung, weil die Daten nicht eindeutig sind.'));
    note.hidden = true;
  };

  profile.addEventListener('pointermove', (event) => {
    if (samples.length < 2) return;
    const { left, width } = profile.getBoundingClientRect();
    const target = ((event.clientX - left) / width) * samples.at(-1).distance;
    const sample = samples.find(({ distance }) => distance >= target) ?? samples.at(-1);
    cursor.setLngLat(sample.position).addTo(map);
    note.textContent = `Bei ${kilometres(sample.distance)}: ${Math.round(sample.elevation)} m, Hang ${Math.round(sample.slope)}°`;
  });
  const leave = () => { cursor.remove(); note.textContent = idleNote; };
  profile.addEventListener('pointerleave', leave);

  return {
    clear() { run++; samples = []; leave(); },
    async show(tour, parts) {
      const current = ++run;
      leave();
      samples = [];
      const name = tour.stop ?? 'Skitour';
      title.textContent = name;
      mini.textContent = name;
      route.textContent = [tour.name, `Schwierigkeit: ${gradeText(tour.grade) ?? 'nicht angegeben'}`].filter(Boolean).join(' · ');
      text.replaceChildren(paragraph('Wird berechnet …'));
      stats.replaceChildren();
      profile.replaceChildren();
      note.hidden = false;
      search.href = `https://www.google.com/search?q=${encodeURIComponent(['Skitour', tour.stop, tour.start && `ab ${tour.start}`].filter(Boolean).join(' '))}`;
      if (!isClearTour(tour, parts)) { showUnclear(); return; }
      try {
        const next = await withTerrain(sampleRoute(parts.flatMap(({ line }) => line)));
        if (current !== run) return;
        const result = analyse(next);
        if (!isClearClimb(next, result)) { showUnclear(); return; }
        samples = next;
        mini.textContent = `${name} · ${Math.round(result.up)} Hm · ${duration(result.hours)}`;
        text.replaceChildren(...describe(tour, parts, samples, result).map(paragraph));
        showStats(stats, result);
        drawProfile(profile, samples);
      } catch (error) {
        if (current !== run) return;
        console.warn(error);
        text.replaceChildren(paragraph('Die Höhendaten konnten nicht geladen werden. Tippe die Tour noch einmal an.'));
      }
    },
  };
}

function paragraph(content) {
  const node = document.createElement('p');
  node.textContent = content;
  return node;
}
