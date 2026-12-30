// Gefährdete Hänge nach der Grafischen Reduktionsmethode (GRM), Merkblatt „Achtung Lawinen!“, SLF/SAC 2022:
// https://www.slf.ch (Kern-Ausbildungsteam Lawinenprävention Schneesport). Eigene Umsetzung, im Zweifel strenger.
export const NONE = 0;
export const LOW = 1;
export const RAISED = 2;
export const HIGH = 3;
export const UNKNOWN = 4;

export const hazardClasses = [
  { value: LOW, color: '#ffe66b', label: 'tief, ab 30°' },
  { value: RAISED, color: '#ff8c00', label: 'erhöht' },
  { value: HIGH, color: '#e3203a', label: 'hoch' },
  { value: UNKNOWN, color: '#8d99a0', label: 'kein Bericht' },
];

// Ab welcher Steilheit gilt welche Gefahr? own: am Punkt selbst (Bereich der Spur).
// reach: so weit zählt die steilste Stelle ringsum mit (ganzer Hang, bei „groß“ samt Auslauf),
// sofern der Punkt selbst mindestens `from` Grad steil ist.
const RULES = {
  1: { raised: 40, high: Infinity, reach: 0, from: 0 },
  2: { raised: 35, high: 40, reach: 0, from: 0 },
  3: { raised: 30, high: 35, reach: 60, from: 25 },
  4: { raised: 25, high: 30, reach: 150, from: 0 },
  5: { raised: 20, high: 20, reach: 150, from: 0 },
};
export const REACHES = [60, 150];
export const MAX_REACH = 150;

export function classify(level, slope, steepestWithin) {
  const rule = RULES[level];
  if (!rule) return slope >= 30 ? UNKNOWN : NONE;
  const relevant = rule.reach && slope >= rule.from ? Math.max(slope, steepestWithin[rule.reach]) : slope;
  if (relevant >= rule.high) return HIGH;
  if (relevant >= rule.raised) return RAISED;
  return slope >= 30 ? LOW : NONE;
}

// ---- Gefahrenstufe je Höhe und Hangrichtung ----

export const BIN_M = 50;
export const BINS = 100; // bis 5000 m
export const SECTORS = 36; // je 10 Grad
const HEIGHT_MARGIN_M = 100; // Grenzen im Bericht sind keine scharfen Linien
const ASPECT_MARGIN = 10;
const AZIMUTH = { N: 0, NE: 45, E: 90, SE: 135, S: 180, SW: 225, W: 270, NW: 315 };
// Hier hilft die Abstufung nach Richtung laut Merkblatt wenig oder gar nicht.
const NO_DISCOUNT = ['wet_snow', 'gliding_snow'];
const VAGUE = ['no_distinct_avalanche_problem', 'favourable_situation'];

// Die Waldgrenze steht nicht als Zahl im Bericht, deshalb großzügig.
const lower = (bound) => (bound === 'treeline' ? 1600 : Number(bound ?? -Infinity)) - HEIGHT_MARGIN_M;
const upper = (bound) => (bound === 'treeline' ? 2200 : Number(bound ?? Infinity)) + HEIGHT_MARGIN_M;
const covers = ({ lowerBound, upperBound } = {}, height) => height >= lower(lowerBound) && height <= upper(upperBound);

// ratings: [{ level, elevation }], problems: [{ problemType, aspects, elevation }] aus dem Lagebericht
export function levelTable(ratings, problems) {
  const table = new Uint8Array(BINS * SECTORS);
  const top = Math.max(0, ...ratings.map(({ level }) => level));
  const distinct = problems.filter(({ problemType }) => !VAGUE.includes(problemType));
  const discount = distinct.length > 0 && !distinct.some(({ problemType }) => NO_DISCOUNT.includes(problemType));
  for (let bin = 0; bin < BINS; bin++) {
    const height = (bin + 0.5) * BIN_M;
    const level = Math.max(0, ...ratings.filter(({ elevation }) => covers(elevation, height)).map((r) => r.level));
    for (let sector = 0; sector < SECTORS; sector++) {
      const azimuth = (sector + 0.5) * 10;
      const named = distinct.some(({ aspects, elevation }) => covers(elevation, height) && (!aspects?.length ||
        aspects.some((a) => Math.abs(((azimuth - AZIMUTH[a] + 540) % 360) - 180) <= 22.5 + ASPECT_MARGIN)));
      // Außerhalb der genannten Lagen eine Stufe tiefer. Nicht ab „groß“ und nicht doppelt,
      // wenn der Bericht die Höhe schon selbst niedriger einstuft.
      const lowerLevel = discount && !named && level === top && (level === 2 || level === 3);
      table[bin * SECTORS + sector] = lowerLevel ? level - 1 : level;
    }
  }
  return table;
}
