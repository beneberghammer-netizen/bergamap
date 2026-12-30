// Kartenebenen von unten nach oben. Welche davon sichtbar ist, entscheidet main.js.
import { NO_WEATHER } from './weather-icons.js';

// Reihenfolge zählt: Was weiter hinten steht, liegt oben.
export const PHOTO_LAYERS = [
  'satellit', 'luftbild-fr', 'luftbild-ch', 'luftbild-bz', 'luftbild-at', 'luftbild-by',
];

// Weiter draußen als diese Zoomstufe: Orte und Wetterraster statt Gipfelnamen
export const OVERVIEW_ZOOM = 10.5;

const NAME = ['coalesce', ['get', 'name:de'], ['get', 'name']];

export const temperatureColor = (degrees, lightMap) => (degrees <= 0
  ? (lightMap ? '#0b62a8' : '#8fd3ff')
  : (lightMap ? '#b04a00' : '#ffc078'));

// Beschriftung: Name, Höhe und, falls bekannt, Wetter.
// weather: { temperatures: { Name: Grad }, images: { Name: Symbol } } oder null
export const labelText = (weather, lightMap = false) => labelParts(weather?.temperatures, weather?.images, lightMap);
const labelParts = (temperatures, images, lightMap) => [
  'format',
  NAME, {},
  ['case', ['has', 'ele'], ['concat', '\n', ['to-string', ['round', ['get', 'ele']]], ' m'], ''],
  { 'font-scale': 0.8 },
  ...(temperatures
    ? [
        ['case', ['has', NAME, ['literal', temperatures]], '\n', ''], {},
        ['image', ['coalesce', ['get', NAME, ['literal', images]], NO_WEATHER]], { 'vertical-align': 'center' },
        ['case', ['has', NAME, ['literal', temperatures]],
          ['concat', ' ', ['to-string', ['get', NAME, ['literal', temperatures]]], '°'], ''],
        {
          'font-scale': 1.25,
          'vertical-align': 'center',
          'text-color': [
            'case',
            ['<=', ['coalesce', ['get', NAME, ['literal', temperatures]], 0], 0], temperatureColor(0, lightMap),
            temperatureColor(1, lightMap),
          ],
        },
      ]
    : []),
];

// Namen von Gebirgsgruppen und Tälern: eigene Farben, damit man sie nicht mit Orten verwechselt
export const REGION_LAYERS = {
  taeler: { photo: '#bfe4ff', topo: '#1c5f91' },
  gruppen: { photo: '#ffe3b0', topo: '#7a4614' },
  untergruppen: { photo: '#ffe3b0', topo: '#7a4614' },
};
const GROUPS_SPLIT_ZOOM = 9.4; // ab hier Untergruppen statt der großen Gruppen

const hidden = { visibility: 'none' };
const groupNames = (id, kind, zooms, size) => ({
  id,
  type: 'symbol',
  source: 'regionen',
  ...zooms,
  filter: ['==', ['get', 'art'], kind],
  layout: {
    ...hidden,
    'text-field': ['get', 'name'],
    'text-font': ['Noto Sans Bold'],
    'text-transform': 'uppercase',
    'text-letter-spacing': 0.16,
    'text-line-height': 1.35,
    'text-max-width': 8,
    'text-size': size,
    'text-padding': 5,
    'text-variable-anchor': ['center', 'top', 'bottom'], // weicht dem Wettersymbol aus
    'text-radial-offset': 1.1,
    'symbol-sort-key': ['-', 0, ['get', 'km']], // große Gruppen zuerst
  },
  paint: { 'text-halo-width': 1.4 },
});
const raster = (id, paint = {}) => ({ id, type: 'raster', source: id, layout: hidden, paint });

// Eigene Topo-Karte für 3D. Flächen und Wege liegen auf dem Gelände, alles andere
// (Lifte, Namen, Höhenlinien) wird räumlich gezeichnet und verzerrt deshalb nicht.
const topoFill = (id, sourceLayer, classes, color) => ({
  id: `topo3d-${id}`,
  type: 'fill',
  source: 'osm',
  'source-layer': sourceLayer,
  ...(classes && { filter: ['in', ['get', 'class'], ['literal', classes]] }),
  layout: hidden,
  paint: { 'fill-color': color, 'fill-antialias': false },
});
const topoLine = (id, sourceLayer, classes, color, widths, source = 'osm') => ({
  id: `topo3d-${id}`,
  type: 'line',
  source,
  'source-layer': sourceLayer,
  ...(classes && { filter: ['in', ['get', 'class'], ['literal', classes]] }),
  layout: { ...hidden, 'line-cap': 'round', 'line-join': 'round' },
  paint: { 'line-color': color, 'line-width': ['interpolate', ['exponential', 1.5], ['zoom'], ...widths] },
});
const MAIN_ROADS = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary'];
const SMALL_ROADS = ['minor', 'service'];

const topo3d = [
  { id: 'topo3d-grund', type: 'background', layout: hidden, paint: { 'background-color': '#f1eee3' } },
  topoFill('fels', 'landcover', ['rock', 'sand'], '#dcd8d0'),
  topoFill('wiese', 'landcover', ['grass', 'farmland'], '#e4ebcb'),
  topoFill('wald', 'landcover', ['wood'], '#bdd4a5'),
  topoFill('eis', 'landcover', ['ice'], '#e2f2fa'),
  topoFill('siedlung', 'landuse', ['residential', 'commercial', 'industrial'], '#e3dad3'),
  {
    id: 'topo3d-schummerung',
    type: 'hillshade',
    source: 'schummerung',
    layout: hidden,
    paint: {
      'hillshade-exaggeration': 0.3,
      'hillshade-shadow-color': '#5a5648',
      'hillshade-highlight-color': '#ffffff',
      'hillshade-accent-color': '#6b6656',
    },
  },
  topoFill('wasser', 'water', null, '#8fc3e0'),
  topoLine('bach', 'waterway', null, '#6aaed6', [11, 0.6, 14, 1.2, 18, 4]),
  topoFill('haus', 'building', null, '#8d7f78'),
  topoLine('weg-rand', 'transportation', ['path', 'track'], '#f7f4ea', [12, 1.5, 14, 3, 18, 7], 'wege'),
  topoLine('forstweg', 'transportation', ['track'], '#8a6233', [12, 0.6, 14, 1.4, 18, 4], 'wege'),
  topoLine('steig', 'transportation', ['path'], '#c2410c', [12, 0.6, 14, 1.4, 18, 3.5], 'wege'),
  topoLine('strasse-rand', 'transportation', [...MAIN_ROADS, ...SMALL_ROADS], '#8b8378', [9, 0.5, 14, 4, 18, 16]),
  topoLine('strasse-klein', 'transportation', SMALL_ROADS, '#ffffff', [12, 0.5, 14, 2.6, 18, 13]),
  topoLine('strasse', 'transportation', MAIN_ROADS, '#ffd27a', [9, 0.8, 14, 3, 18, 14]),
  topoLine('bahn', 'transportation', ['rail'], '#5b5b63', [10, 0.6, 14, 1.8, 18, 4]),
];

// Straßen und Wege auf dem Luftbild: dunkler Rand, damit sie auf Schnee, Fels und Wald lesbar
// bleiben. Türkis sind Straßen, Orange alle Wege: breit der Forstweg, schmal der Steig.
// Durchscheinend, von Weitem mehr als aus der Nähe: Das Luftbild bleibt die Hauptsache.
const seeThrough = (far, near) => ['interpolate', ['linear'], ['zoom'], 12, far, 15, near];
const photoLine = (id, source, classes, color, widths, opacity = 1) => ({
  id,
  type: 'line',
  source,
  'source-layer': 'transportation',
  filter: ['all', ['in', ['get', 'class'], ['literal', classes]], ['!=', ['get', 'brunnel'], 'tunnel']],
  layout: { ...hidden, 'line-cap': 'round', 'line-join': 'round' },
  paint: { 'line-opacity': opacity, 'line-color': color, 'line-width': ['interpolate', ['exponential', 1.5], ['zoom'], ...widths] },
});
const bySize = (main, small) => ['match', ['get', 'class'], 'minor', small, main];
const ofPath = (path, track) => ['match', ['get', 'class'], 'path', path, track];
const EDGE = '#1d2b30';
const ROAD = '#4fe0d2';
const PATH = '#ffa94d';
const photoPaths = [
  photoLine('weg-rand', 'wege', ['path', 'track'], EDGE, [12, ofPath(1.8, 2.5), 14, ofPath(3.2, 5), 18, ofPath(7, 12)], seeThrough(0.2, 0.45)),
  photoLine('weg-zufahrt-rand', 'wege', ['service'], EDGE, [12, 2.2, 14, 4.4, 18, 11], seeThrough(0.2, 0.45)),
  photoLine('weg-strasse-rand', 'osm', [...MAIN_ROADS, 'minor'], EDGE, [8, 1.6, 12, bySize(3.4, 2.2), 14, bySize(6.4, 4.4), 18, bySize(17, 13)], seeThrough(0.2, 0.45)),
  photoLine('weg-steig', 'wege', ['path'], PATH, [12, 0.9, 14, 1.6, 18, 4], seeThrough(0.5, 0.8)),
  photoLine('weg-forst', 'wege', ['track'], PATH, [12, 1.5, 14, 3.2, 18, 8.5], seeThrough(0.5, 0.8)),
  photoLine('weg-zufahrt', 'wege', ['service'], ROAD, [12, 1.2, 14, 2.6, 18, 8], seeThrough(0.5, 0.8)),
  photoLine('weg-strasse', 'osm', [...MAIN_ROADS, 'minor'], ROAD, [8, 0.8, 12, bySize(2.2, 1.2), 14, bySize(4.4, 2.6), 18, bySize(14, 10)], seeThrough(0.5, 0.8)),
];
// Lifte in der flachen Ansicht; in 3D hängt lifts.js sie als Seile in die Luft.
const flatLifts = [
  photoLine('lift-2d-rand', 'osm', ['aerialway'], '#ffffff', [11, 2, 14, 4.5, 18, 7]),
  photoLine('lift-2d', 'osm', ['aerialway'], '#b5172e', [11, 1, 14, 2.2, 18, 3.5]),
];
export const FLAT_LIFT_LAYERS = flatLifts.map(({ id }) => id);
export const PHOTO_PATH_LAYERS = photoPaths.map(({ id }) => id);
export const TOPO_PATH_LAYERS = ['topo3d-weg-rand', 'topo3d-forstweg', 'topo3d-steig'];

export const TOPO_3D_LAYERS = [...topo3d.map(({ id }) => id), 'huetten'];
export const LABEL_LAYERS = ['gipfel', 'orte', 'orte-weit', 'wetter-weit', 'huetten', 'parkplaetze', 'weg-namen', 'hoehenlinien-zahlen'];

export const layers = [
  { id: 'hintergrund', type: 'background', paint: { 'background-color': '#dfe6ea' } },
  // Weit draußen genügt der Satellit: einheitliche Farben und viel weniger zu laden.
  ...PHOTO_LAYERS.map((id) => ({ ...raster(id), minzoom: id === 'satellit' ? 0 : 8 })),
  raster('topo'),
  ...topo3d,
  raster('hangneigung', { 'raster-opacity': 0.5 }),
  ...photoPaths,
  ...flatLifts,
  {
    // Nur für die flache 2D-Ansicht; in 3D zeichnet terrain-contours.js die Linien.
    id: 'hoehenlinien',
    type: 'line',
    source: 'hoehenlinien',
    'source-layer': 'contours',
    layout: { ...hidden, 'line-join': 'round' },
    paint: {
      'line-color': '#fff',
      'line-opacity': ['match', ['get', 'level'], 1, 0.65, 0.35],
      'line-width': ['match', ['get', 'level'], 1, 1.1, 0.7],
    },
  },
  {
    id: 'hoehenlinien-zahlen',
    type: 'symbol',
    source: 'hoehenlinien-zahlen',
    'source-layer': 'contours',
    layout: {
      ...hidden,
      'symbol-placement': 'line',
      'symbol-spacing': 600,
      'text-rotation-alignment': 'viewport', // Zahlen immer aufrecht
      'text-pitch-alignment': 'viewport',
      'text-field': ['to-string', ['get', 'ele']],
      'text-font': ['Noto Sans Regular'],
      'text-size': 11,
    },
    paint: { 'text-color': '#fff', 'text-halo-color': 'rgba(20,35,45,.8)', 'text-halo-width': 1.2 },
  },
  {
    id: 'weg-namen',
    type: 'symbol',
    source: 'osm',
    'source-layer': 'transportation_name',
    minzoom: 14,
    filter: ['in', ['get', 'class'], ['literal', ['path', 'track']]],
    layout: {
      ...hidden,
      'symbol-placement': 'line',
      'symbol-spacing': 500,
      'text-field': NAME,
      'text-font': ['Noto Sans Regular'],
      'text-size': 11,
    },
    paint: { 'text-halo-width': 1.4 },
  },
  {
    id: 'parkplaetze',
    type: 'symbol',
    source: 'wege',
    'source-layer': 'poi',
    minzoom: 12,
    filter: ['==', ['get', 'subclass'], 'parking'],
    layout: {
      ...hidden,
      'icon-image': 'parkplatz',
      'icon-size': ['interpolate', ['linear'], ['zoom'], 12, 0.7, 15, 1],
      'icon-padding': 4,
      'text-field': ['step', ['zoom'], '', 14, NAME],
      'text-font': ['Noto Sans Regular'],
      'text-size': 11,
      'text-anchor': 'top',
      'text-offset': [0, 0.9],
      'text-max-width': 8,
      'text-optional': true,
      // Bei Platzmangel zuerst die mit Namen, das sind meist die öffentlichen
      'symbol-sort-key': ['+', ['case', ['has', 'name'], 0, 1000], ['coalesce', ['get', 'rank'], 99]],
    },
    paint: { 'text-halo-width': 1.4 },
  },
  {
    id: 'huetten',
    type: 'symbol',
    source: 'wege',
    'source-layer': 'poi',
    minzoom: 12,
    filter: ['in', ['get', 'subclass'], ['literal', ['alpine_hut', 'wilderness_hut']]],
    layout: {
      ...hidden,
      'icon-image': 'huette',
      'icon-anchor': 'bottom',
      'text-field': NAME,
      'text-font': ['Noto Sans Regular'],
      'text-size': 12,
      'text-anchor': 'top',
      'text-offset': [0, 0.2],
      'text-max-width': 8,
      'text-optional': true,
    },
    paint: { 'text-halo-width': 1.6 },
  },
  {
    // Der Name läuft am Tal entlang. Weit draußen nur lange Täler.
    id: 'taeler',
    type: 'symbol',
    source: 'regionen',
    minzoom: 8.5,
    maxzoom: 13.5,
    filter: ['all', ['==', ['get', 'art'], 'tal'],
      ['>=', ['get', 'km'], ['step', ['zoom'], 38, 9, 24, 10, 12, 11, 5]]],
    layout: {
      ...hidden,
      'symbol-placement': 'line',
      'symbol-spacing': 420,
      'text-field': ['get', 'name'],
      'text-font': ['Noto Sans Italic'],
      'text-pitch-alignment': 'viewport', // flach aufs Gelände gelegt wäre die Schrift schräg kaum lesbar
      'text-letter-spacing': 0.1,
      'text-size': ['interpolate', ['linear'], ['get', 'km'], 5, 12.5, 40, 15],
      'text-max-angle': 32,
      'text-padding': 4,
      'symbol-sort-key': ['-', 0, ['get', 'km']],
    },
    paint: { 'text-halo-width': 1.5 },
  },
  {
    id: 'orte-weit',
    type: 'symbol',
    source: 'osm',
    'source-layer': 'place',
    maxzoom: OVERVIEW_ZOOM,
    // rank: je kleiner, desto wichtiger. Weit draußen nur große Städte, sonst verliert man den Überblick.
    filter: ['all', ['in', ['get', 'class'], ['literal', ['city', 'town']]],
      ['<=', ['coalesce', ['get', 'rank'], 99], ['step', ['zoom'], 7, 7, 10, 8, 12, 9, 99]]],
    layout: {
      ...hidden,
      'text-field': NAME,
      'text-font': ['Noto Sans Regular'],
      'text-size': ['step', ['coalesce', ['get', 'rank'], 99], 17, 5, 15, 9, 12.5],
      'text-padding': 6,
      'text-variable-anchor': ['center', 'top', 'bottom', 'left', 'right'], // weicht dem Wettersymbol aus
      'text-radial-offset': 1.6,
      'symbol-sort-key': ['coalesce', ['get', 'rank'], 99],
    },
    paint: { 'text-halo-width': 1.6 },
  },
  // Über den Orten: Die Städte können ausweichen, der Name einer Gruppe gehört in ihre Mitte.
  groupNames('gruppen', 'gruppe', { minzoom: 6.8, maxzoom: GROUPS_SPLIT_ZOOM },
    ['interpolate', ['linear'], ['zoom'], 7, 10.5, 9.4, 14.5]),
  groupNames('untergruppen', 'untergruppe', { minzoom: GROUPS_SPLIT_ZOOM, maxzoom: 12 },
    ['interpolate', ['linear'], ['zoom'], 9.4, 12.5, 12, 16]),
  {
    // Steht über den Orten: Wird es eng, bleibt das Wetter und der Ortsname rückt.
    id: 'wetter-weit',
    type: 'symbol',
    source: 'wetter-weit',
    maxzoom: OVERVIEW_ZOOM,
    layout: {
      ...hidden,
      'text-field': [
        'format',
        ['image', ['get', 'image']], { 'vertical-align': 'center' },
        ['concat', ' ', ['get', 'label']], { 'vertical-align': 'center', 'text-color': ['get', 'color'] },
      ],
      'text-font': ['Noto Sans Bold'],
      'text-size': 17,
      'text-padding': 8,
    },
    paint: { 'text-halo-width': 1.6 },
  },
  {
    // Talorte: auf der 3D-Topo-Karte immer, auf dem Luftbild nur mit Wetter
    id: 'orte',
    type: 'symbol',
    minzoom: OVERVIEW_ZOOM,
    source: 'osm',
    'source-layer': 'place',
    filter: ['in', ['get', 'class'], ['literal', ['city', 'town', 'village']]],
    layout: {
      ...hidden,
      'text-field': labelText(null),
      'text-font': ['Noto Sans Regular'],
      'text-size': 12,
      'text-padding': 12,
      'symbol-sort-key': ['coalesce', ['get', 'rank'], 99],
    },
    paint: { 'text-color': '#fff', 'text-halo-color': 'rgba(15,28,38,.85)', 'text-halo-width': 1.6 },
  },
  {
    // Das Symbol steht mit dem Fuß am Gipfel und schaut immer zur Kamera:
    // unten die Linie (Bild "gipfel-linie"), darüber der Name.
    id: 'gipfel',
    type: 'symbol',
    minzoom: OVERVIEW_ZOOM,
    source: 'osm',
    'source-layer': 'mountain_peak',
    filter: ['all', ['has', 'name'], ['in', ['get', 'class'], ['literal', ['peak', 'volcano']]]],
    layout: {
      ...hidden,
      'icon-image': 'gipfel-linie',
      'icon-anchor': 'bottom',
      'text-field': labelText(null),
      'text-font': ['Noto Sans Bold'],
      'text-size': 13,
      'text-anchor': 'bottom',
      'text-offset': [0, -4.1],
      'text-max-width': 9,
      'text-padding': 6,
      'symbol-sort-key': ['-', 0, ['coalesce', ['get', 'ele'], 0]], // höhere Gipfel zuerst
    },
    paint: { 'text-color': '#fff', 'text-halo-color': 'rgba(15,28,38,.85)', 'text-halo-width': 1.6 },
  },
];

// Senkrechte Linie mit Punkt am Gipfel, doppelt aufgelöst für scharfe Bildschirme.
export function peakLineImage() {
  const [width, height] = [16, 108];
  const ctx = new OffscreenCanvas(width, height).getContext('2d');
  const x = width / 2;
  for (const [color, line, dot] of [['rgba(15,28,38,.75)', 6, 7], ['#fff', 2.5, 4.5]]) {
    ctx.strokeStyle = ctx.fillStyle = color;
    ctx.lineWidth = line;
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height - 8);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, height - 8, dot, 0, 2 * Math.PI);
    ctx.fill();
  }
  return ctx.getImageData(0, 0, width, height);
}

export function parkingImage() {
  const ctx = new OffscreenCanvas(40, 40).getContext('2d');
  ctx.lineWidth = 3;
  ctx.strokeStyle = '#fff';
  ctx.fillStyle = '#1f62c9';
  ctx.beginPath();
  ctx.roundRect(3, 3, 34, 34, 8);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#fff';
  ctx.font = 'bold 26px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('P', 20.5, 29.5);
  return ctx.getImageData(0, 0, 40, 40);
}

export function hutImage() {
  const ctx = new OffscreenCanvas(36, 34).getContext('2d');
  ctx.lineWidth = 5;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#fff';
  ctx.fillStyle = '#7a2e12';
  ctx.beginPath();
  for (const [x, y] of [[18, 4], [33, 17], [28, 17], [28, 31], [8, 31], [8, 17], [3, 17]]) ctx.lineTo(x, y);
  ctx.closePath();
  ctx.stroke();
  ctx.fill();
  return ctx.getImageData(0, 0, 36, 34);
}
