// Kartenebenen von unten nach oben. Welche davon sichtbar ist, entscheidet main.js.

// Reihenfolge zählt: Was weiter hinten steht, liegt oben.
export const PHOTO_LAYERS = [
  'satellit', 'luftbild-fr', 'luftbild-ch', 'luftbild-bz', 'luftbild-at', 'luftbild-by',
];

const NAME = ['coalesce', ['get', 'name:de'], ['get', 'name']];

// Beschriftung: Name, Höhe und, falls bekannt, Temperatur. temperatures: { Name: Grad } oder null
export const labelText = (temperatures, lightMap = false) => [
  'format',
  NAME, {},
  ['case', ['has', 'ele'], ['concat', '\n', ['to-string', ['round', ['get', 'ele']]], ' m'], ''],
  { 'font-scale': 0.8 },
  ...(temperatures
    ? [
        ['case', ['has', NAME, ['literal', temperatures]],
          ['concat', '\n', ['to-string', ['get', NAME, ['literal', temperatures]]], '°'], ''],
        {
          'font-scale': 1.25,
          'text-color': [
            'case',
            ['<=', ['coalesce', ['get', NAME, ['literal', temperatures]], 0], 0], lightMap ? '#0b62a8' : '#8fd3ff',
            lightMap ? '#b04a00' : '#ffc078',
          ],
        },
      ]
    : []),
];

const hidden = { visibility: 'none' };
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
const topoLine = (id, sourceLayer, classes, color, widths) => ({
  id: `topo3d-${id}`,
  type: 'line',
  source: 'osm',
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
  topoLine('weg-rand', 'transportation', ['path', 'track'], 'rgba(255,255,255,.75)', [12, 1.5, 14, 3, 18, 7]),
  topoLine('forstweg', 'transportation', ['track'], '#8a6233', [12, 0.6, 14, 1.4, 18, 4]),
  topoLine('steig', 'transportation', ['path'], '#c2410c', [12, 0.6, 14, 1.4, 18, 3.5]),
  topoLine('strasse-rand', 'transportation', [...MAIN_ROADS, ...SMALL_ROADS], '#8b8378', [9, 0.5, 14, 4, 18, 16]),
  topoLine('strasse-klein', 'transportation', SMALL_ROADS, '#ffffff', [12, 0.5, 14, 2.6, 18, 13]),
  topoLine('strasse', 'transportation', MAIN_ROADS, '#ffd27a', [9, 0.8, 14, 3, 18, 14]),
  topoLine('bahn', 'transportation', ['rail'], '#5b5b63', [10, 0.6, 14, 1.8, 18, 4]),
];

// Wege auf dem Luftbild: dunkler Rand, damit sie auf Schnee, Fels und Wald lesbar bleiben.
// Farben bewusst weder wie die Hangneigung noch wie Höhenlinien oder die eigene Tour.
const photoPath = (id, classes, color, widths, dash) => ({
  id,
  type: 'line',
  source: 'osm',
  'source-layer': 'transportation',
  minzoom: 11,
  filter: ['in', ['get', 'class'], ['literal', classes]],
  layout: { ...hidden, 'line-cap': dash ? 'butt' : 'round', 'line-join': 'round' },
  paint: {
    'line-color': color,
    'line-width': ['interpolate', ['exponential', 1.5], ['zoom'], ...widths],
    ...(dash && { 'line-dasharray': dash }),
  },
});
const photoPaths = [
  photoPath('weg-rand', ['path', 'track'], 'rgba(25,12,30,.55)', [12, 1.8, 14, 4, 18, 9]),
  photoPath('weg-forst', ['track'], '#4fe0d2', [12, 1.1, 14, 2.3, 18, 5]),
  photoPath('weg-steig', ['path'], '#ff8ad8', [12, 0.9, 14, 2, 18, 5], [3, 1]),
];
// Lifte in der flachen Ansicht; in 3D hängt lifts.js sie als Seile in die Luft.
const flatLifts = [
  photoPath('lift-2d-rand', ['aerialway'], '#ffffff', [11, 2, 14, 4.5, 18, 7]),
  photoPath('lift-2d', ['aerialway'], '#b5172e', [11, 1, 14, 2.2, 18, 3.5]),
];
export const FLAT_LIFT_LAYERS = flatLifts.map(({ id }) => id);
export const PHOTO_PATH_LAYERS = photoPaths.map(({ id }) => id);
export const TOPO_PATH_LAYERS = ['topo3d-weg-rand', 'topo3d-forstweg', 'topo3d-steig'];

export const TOPO_3D_LAYERS = [...topo3d.map(({ id }) => id), 'huetten'];
export const LABEL_LAYERS = ['gipfel', 'orte', 'huetten', 'weg-namen', 'hoehenlinien-zahlen'];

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
      'line-opacity': ['match', ['get', 'level'], 1, 0.85, 0.45],
      'line-width': ['match', ['get', 'level'], 1, 1.6, 0.8],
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
    id: 'huetten',
    type: 'symbol',
    source: 'osm',
    'source-layer': 'poi',
    minzoom: 13,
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
    // Talorte: auf der 3D-Topo-Karte immer, auf dem Luftbild nur mit Wetter
    id: 'orte',
    type: 'symbol',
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
