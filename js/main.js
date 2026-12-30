import { DEM_URL, GLYPHS_URL, createSources } from './sources.js';
import {
  layers, PHOTO_LAYERS, PHOTO_PATH_LAYERS, FLAT_LIFT_LAYERS, TOPO_3D_LAYERS, TOPO_PATH_LAYERS, LABEL_LAYERS, REGION_LAYERS,
  peakLineImage, hutImage, parkingImage,
} from './layers.js';
import { startView } from './places.js';
import { registerSlope, slopeClasses } from './slope.js';
import { registerPhotoProtocol } from './photo.js';
import { setupTerrainContours } from './terrain-contours.js';
import { setupTrackpad } from './gestures.js';
import { setupCamera } from './camera.js';
import { setupLifts } from './lifts.js';
import { setupTour } from './tour.js';
import { setupPicker } from './picker.js';
import { addClearButton } from './fields.js';
import { setupSki } from './ski.js';
import { setupSkiDetails } from './ski-details.js';
import { setupHazard, MIN_ZOOM as HAZARD_ZOOM } from './hazard.js';
import { hazardClasses } from './hazard-rules.js';
import { setupAvalanche } from './avalanche.js';
import { setupOffline } from './offline.js';
import { pathTile } from './path-tiles.js';
import { setupWeather } from './weather.js';
import { setupSearch } from './search.js';

registerSlope(maplibregl);
registerPhotoProtocol(maplibregl);
maplibregl.addProtocol('wege', pathTile);
// OSM-Kacheln über die Seite statt über den Hintergrundprozess laden: Nur so kommen sie in
// jedem Browser sicher am Offline-Speicher (sw.js) vorbei.
maplibregl.addProtocol('seite', async ({ url }, { signal }) => {
  const response = await fetch(url.replace('seite://', 'https://'), { signal });
  if (!response.ok) throw new Error(`Kachel ${response.status}`);
  return { data: await response.arrayBuffer() };
});

// Ab Zoomstufe: [Abstand der feinen Linien, Abstand der kräftigen Linien] in Metern
const CONTOUR_INTERVALS = { 11: [200, 1000], 12: [100, 500], 13: [50, 250], 14: [20, 100] };

const contours = new mlcontour.DemSource({ url: DEM_URL, encoding: 'terrarium', maxzoom: 14, minzoom: 10, sparse: true, worker: true });
contours.setupMaplibre(maplibregl);
const contourUrl = contours.contourProtocolUrl({ thresholds: CONTOUR_INTERVALS });
// Für die Zahlen genügen die kräftigen Linien, das spart viel Rechenzeit.
const contourLabelUrl = contours.contourProtocolUrl({
  thresholds: Object.fromEntries(Object.entries(CONTOUR_INTERVALS).map(([zoom, [, major]]) => [zoom, [major]])),
});

const TERRAIN = { source: 'gelaende', exaggeration: 1 };
const { center, zoom, pitch, bearing } = startView;

// Handys haben wenig Grafikspeicher. Wird er zu voll, startet Safari die Seite neu.
const saveMemory = matchMedia('(pointer: coarse), (max-width: 640px)').matches;

const map = new maplibregl.Map({
  container: 'map',
  center, zoom, pitch, bearing,
  minZoom: 1,
  maxZoom: 19,
  maxPitch: 80,
  centerClampedToGround: false, // camera.js führt die Höhe nach, ohne dass das Bild springt
  // iPhones haben 3: gut doppelt so viele Bildpunkte wie bei 2, aber kaum sichtbar schärfer
  pixelRatio: Math.min(window.devicePixelRatio, 2),
  // Kacheln außerhalb des Bilds; Nachladen geht schnell, sw.js hat sie noch.
  maxTileCacheSize: saveMemory ? 12 : null,
  attributionControl: { compact: true },
  transformRequest: (url, type) => (type === 'Tile' && url.startsWith('https://tiles.openfreemap.org/')
    ? { url: url.replace('https://', 'seite://') } : undefined),
  hash: true, // Kartenausschnitt steht in der Adresse und übersteht ein Neuladen
  style: {
    version: 8,
    projection: { type: 'globe' }, // weit draußen Kugel, beim Hineinzoomen automatisch flach
    glyphs: GLYPHS_URL,
    sources: createSources(contourUrl, contourLabelUrl),
    layers,
    terrain: TERRAIN,
    sky: {
      'sky-color': '#7fb2d9',
      'horizon-color': '#e6eff5',
      'fog-color': '#e6eff5',
      'sky-horizon-blend': 0.6,
      'horizon-fog-blend': 0.5,
      'fog-ground-blend': 0.85,
      'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 5, 1, 7, 0],
    },
  },
});

const terrainContours = setupTerrainContours(map);

map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }));
map.addControl(new maplibregl.GeolocateControl({
  positionOptions: { enableHighAccuracy: true },
  trackUserLocation: true,
}));
map.addControl(new maplibregl.ScaleControl());

// ---- Ansicht: ein Zustand, daraus folgt alles Sichtbare ----

// panel: welches Fenster offen ist. Tour, Wetter und Lawine laufen auch ohne Fenster weiter.
// tall: am Handy ganz aufgezogen; sonst bleibt nur ein Streifen, damit man die Karte sieht.
const state = { panel: null, tall: true, base: 'luftbild', slope: false, weather: false, avalanche: false, tour: false, paths: true, parking: true, ski: false, hazard: false, contours: true, threeD: true };
const phone = matchMedia('(max-width: 640px)');
const sheets = document.querySelector('.sheets');
const baseButtons = document.querySelectorAll('[data-base]');
const legend = document.getElementById('legend');
const legendClasses = document.getElementById('legend-classes');
const legendNote = document.getElementById('legend-note');
const slopeButton = document.getElementById('toggle-slope');
const panelButtons = document.querySelectorAll('[data-panel]');
const pathButton = document.getElementById('toggle-paths');
const parkingButton = document.getElementById('toggle-parking');
const hazardButton = document.getElementById('toggle-hazard');
const skiButton = document.getElementById('toggle-ski');
const contourButton = document.getElementById('toggle-contours');
const button3d = document.getElementById('toggle-3d');

const weather = setupWeather(map, {
  slider: document.getElementById('weather-time'),
  timeLabel: document.getElementById('weather-label'),
  mini: document.getElementById('weather-mini'),
  status: document.getElementById('weather-status'),
});

let lifts;
let tour;
let offline;
let avalanche;
let ski;
let hazard;
let skiDetails;
let ready = false; // vorher reagieren nur die Knöpfe, die Karte zieht nach dem Laden nach

// Knöpfe, Fenster und Legende. Braucht die Karte nicht und reagiert deshalb schon beim Laden.
function renderControls({ topo2d, topo3d, hazardOn }) {
  // Legende passend zur Karte. Die fertige 2D-Topo-Karte hat eigene Zeichen.
  const key = document.querySelector('#toggle-paths .key');
  key.hidden = topo2d;
  key.classList.toggle('topo', topo3d);
  document.querySelector('#toggle-ski .key').classList.toggle('topo', state.base === 'topo');

  for (const button of baseButtons) {
    button.setAttribute('aria-pressed', button.dataset.base === state.base);
  }
  slopeButton.setAttribute('aria-pressed', state.slope);
  for (const button of panelButtons) {
    const { panel } = button.dataset;
    button.setAttribute('aria-expanded', state.panel === panel);
    button.classList.toggle('running', Boolean(state[panel])); // Punkt am Symbol: läuft im Hintergrund
    document.getElementById(panel).hidden = state.panel !== panel;
  }
  document.getElementById('skitour').hidden = state.panel !== 'skitour'; // öffnet sich von der Karte aus
  const small = phone.matches && !state.tall;
  sheets.classList.toggle('small', small);
  for (const button of document.querySelectorAll('.fold:not(.close)')) {
    button.setAttribute('aria-label', small ? 'Aufziehen' : phone.matches ? 'Verkleinern' : 'Einklappen');
  }
  pathButton.setAttribute('aria-pressed', state.paths);
  pathButton.disabled = topo2d; // dort sind die Wege fest im Kartenbild
  parkingButton.setAttribute('aria-pressed', state.parking);
  hazardButton.setAttribute('aria-pressed', state.hazard);
  skiButton.setAttribute('aria-pressed', state.ski);
  contourButton.setAttribute('aria-pressed', state.contours);
  contourButton.disabled = topo2d;
  button3d.setAttribute('aria-pressed', state.threeD);

  legend.hidden = !state.slope && !hazardOn;
  legend.setAttribute('aria-label', hazardOn ? 'Legende gefährdete Hänge' : 'Legende Hangneigung');
  legendClasses.replaceChildren(...(hazardOn ? hazardClasses : slopeClasses).map(({ color, label }) => {
    const item = document.createElement('li');
    item.style.setProperty('--color', color);
    item.textContent = label;
    return item;
  }));
  legendNote.hidden = !hazardOn;
  updateLegendNote();
}

function render() {
  const photo = state.base === 'luftbild';
  // Topo gibt es zweimal: fertige Karte für 2D (mit eigenen Linien und Namen), eigene Karte für 3D.
  const topo3d = !photo && state.threeD;
  const topo2d = !photo && !state.threeD;
  const hazardOn = state.avalanche && state.hazard;
  renderControls({ topo2d, topo3d, hazardOn });
  if (!ready) return;
  const visible = {
    ...Object.fromEntries(PHOTO_LAYERS.map((id) => [id, photo])),
    ...Object.fromEntries(TOPO_3D_LAYERS.map((id) => [id, topo3d])),
    ...Object.fromEntries(PHOTO_PATH_LAYERS.map((id) => [id, photo && state.paths])),
    ...Object.fromEntries(TOPO_PATH_LAYERS.map((id) => [id, topo3d && state.paths])),
    ...Object.fromEntries(FLAT_LIFT_LAYERS.map((id) => [id, photo && !state.threeD && state.paths])),
    'weg-namen': !topo2d && state.paths,
    parkplaetze: !topo2d && state.parking,
    huetten: topo3d || (photo && state.paths),
    topo: topo2d,
    hangneigung: state.slope,
    hoehenlinien: !topo2d && state.contours && !(state.threeD && terrainContours?.active),
    'hoehenlinien-zahlen': !topo2d && state.contours,
    gipfel: !topo2d || state.weather,
    orte: topo3d || state.weather,
    'orte-weit': !topo2d, // die fertige Topo-Karte hat eigene Ortsnamen
    'wetter-weit': state.weather,
    ...Object.fromEntries(Object.keys(REGION_LAYERS).map((id) => [id, !topo2d])),
  };
  for (const [id, on] of Object.entries(visible)) {
    map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
  }

  for (const id of LABEL_LAYERS) {
    map.setPaintProperty(id, 'text-color', photo ? '#fff' : '#17242d');
    map.setPaintProperty(id, 'text-halo-color', photo ? 'rgba(15,28,38,.85)' : 'rgba(255,255,255,.9)');
  }
  for (const [id, colors] of Object.entries(REGION_LAYERS)) {
    map.setPaintProperty(id, 'text-color', photo ? colors.photo : colors.topo);
    map.setPaintProperty(id, 'text-halo-color', photo ? 'rgba(15,28,38,.8)' : 'rgba(255,255,255,.9)');
  }
  map.setPaintProperty('hoehenlinien', 'line-color', photo ? '#fff' : '#8a5a2b');
  lifts.setVisible(state.threeD && state.paths);
  tour.setEnabled(state.tour, state.panel !== 'avalanche'); // dort wählt ein Klick die Region
  // Eingefärbte Hänge oder Hangneigung: Regionen zarter, sonst mischen sich zwei Farbskalen.
  avalanche.setEnabled(state.avalanche, state.panel === 'avalanche', hazardOn ? 0 : state.slope ? 0.12 : 0.34);
  hazard.setEnabled(hazardOn);
  ski.setEnabled(state.ski, !photo);
  if (state.panel !== 'skitour') { ski.clearSelection(); skiDetails.clear(); }
  offline.setEnabled(state.panel === 'offline');

  weather.setEnabled(state.weather, !photo);
  updateTerrainContours();
}

function updateLegendNote() {
  legendNote.textContent = map.getZoom() < HAZARD_ZOOM ? 'Zoom näher heran, um die Hänge zu sehen.' : 'Ohne Farbe heißt nicht sicher.';
}
map.on('zoom', updateLegendNote);

function updateTerrainContours() {
  const level = Math.min(Math.floor(map.getZoom()), 14);
  const on = state.contours && state.threeD;
  // Von Weitem zarter, in groben Schritten, damit nicht jedes Bild beim Zoomen etwas ändert
  const strength = Math.round(Math.min(1, Math.max(0.45, 1 - (14 - map.getZoom()) * 0.2)) * 20) / 20;
  // Auf der hellen Topo-Karte kräftiger: Dort verdecken die Linien kein Bild.
  const color = state.base === 'luftbild' ? [1, 1, 1, strength] : [0.54, 0.35, 0.17, strength * 1.45];
  terrainContours?.set(on ? CONTOUR_INTERVALS[level] : null, color);
}
map.on('zoom', updateTerrainContours);

map.once('style.load', () => {
  ready = true;
  if (!state.threeD) { // schon beim Laden auf 2D getippt
    map.setTerrain(null);
    map.jumpTo({ pitch: 0, bearing: 0 });
  }
  map.addImage('gipfel-linie', peakLineImage(), { pixelRatio: 2 });
  map.addImage('parkplatz', parkingImage(), { pixelRatio: 2 });
  map.addImage('huette', hutImage(), { pixelRatio: 2 });
  lifts = setupLifts(map, 'hoehenlinien-zahlen');
  const tourElement = (id) => document.getElementById(`tour-${id}`);
  tour = setupTour(map, {
    name: tourElement('name'), stats: tourElement('stats'), profile: tourElement('profile'),
    hint: tourElement('hint'), undo: tourElement('undo'), clear: tourElement('clear'),
    save: tourElement('save'), open: tourElement('open'), file: tourElement('file'),
    follow: tourElement('follow'), variants: tourElement('variants'),
    summary: tourElement('summary'), steep: tourElement('steep'), more: tourElement('more'), details: tourElement('details'),
    mini: tourElement('mini'), stops: tourElement('stops'), add: tourElement('add'),
  }, 'hoehenlinien-zahlen', {
    pick: setupPicker(map, {
      box: document.getElementById('pick'), label: document.getElementById('pick-label'),
      confirm: document.getElementById('pick-confirm'), cancel: document.getElementById('pick-cancel'),
    }),
    onRoute: () => resize(false), // Route steht: Platz für die Karte
  });
  addClearButton(tourElement('name'), () => tourElement('name').dispatchEvent(new Event('change')));
  hazard = setupHazard(map, 'weg-rand');
  avalanche = setupAvalanche(map, {
    status: document.getElementById('avalanche-status'), content: document.getElementById('avalanche-report'),
    onChange: (current) => hazard.update(current),
  }, 'weg-rand');
  const skiElement = (id) => document.getElementById(`skitour-${id}`);
  skiDetails = setupSkiDetails(map, {
    title: skiElement('title'), mini: skiElement('mini'), route: skiElement('route'), text: skiElement('text'),
    stats: skiElement('stats'), profile: skiElement('profile'), note: skiElement('note'), search: skiElement('search'),
  });
  ski = setupSki(map, 'hoehenlinien-zahlen', {
    status: document.getElementById('ski-status'),
    onSelect(tour, parts) {
      state.panel = 'skitour';
      state.tall = true;
      render();
      skiDetails.show(tour, parts);
    },
    // Lawinenbericht, Fadenkreuz und die eigene Tour gehen beim Tippen vor.
    canTap: (point) => state.panel !== 'avalanche' && !document.body.classList.contains('picking') && !tour.covers(point),
  });
  const offlineElement = (id) => document.getElementById(`offline-${id}`);
  offline = setupOffline(map, {
    size: offlineElement('size'), sizeLabel: offlineElement('size-label'), sharp: offlineElement('sharp'),
    estimate: offlineElement('estimate'), start: offlineElement('start'), progress: offlineElement('progress'),
    status: offlineElement('status'), list: offlineElement('list'),
  }, 'hoehenlinien-zahlen');
  render();
});
// Am Handy verdecken die Quellenangaben sonst die halbe Karte; der i-Knopf öffnet sie.
if (matchMedia('(max-width: 640px)').matches) {
  const collapse = () => {
    document.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show');
  };
  map.once('style.load', collapse);
  map.once('idle', collapse);
}
map.once('idle', render); // jetzt steht fest, ob die 3D-Höhenlinien funktionieren

for (const button of baseButtons) {
  button.addEventListener('click', () => { state.base = button.dataset.base; render(); });
}
// Hangneigung und gefährdete Hänge färben beide die Hänge, deshalb nur eins von beiden.
slopeButton.addEventListener('click', () => { state.slope = !state.slope; if (state.slope) state.hazard = false; render(); });
// Klick klappt auf. Klick auf das offene Fenster schließt es und beendet Tour, Wetter oder Lawine.
for (const button of panelButtons) {
  button.addEventListener('click', () => {
    const { panel } = button.dataset;
    const open = state.panel !== panel;
    state.panel = open ? panel : null;
    state.tall = true;
    if (panel in state) state[panel] = open;
    render();
  });
}
// Maßstab und Quellenangabe rücken am Handy über den eingeklappten Streifen
new ResizeObserver(() => {
  const strip = sheets.classList.contains('small') ? sheets.offsetHeight + 8 : 0;
  document.documentElement.style.setProperty('--strip', `${strip}px`);
}).observe(sheets);
const resize = (tall) => { if (state.tall !== tall) { state.tall = tall; render(); } };
const fold = () => { state.panel = null; render(); };
for (const button of document.querySelectorAll('.fold')) {
  button.addEventListener('click', () => (phone.matches && !button.classList.contains('close') ? resize(!state.tall) : fold()));
}

// Ein Tipp auf den Titel im Streifen zieht das Fenster auf
sheets.addEventListener('click', ({ target }) => {
  if (phone.matches && !state.tall && target.closest('header') && !target.closest('button')) resize(true);
});

// Am Handy: Fenster am Kopf hoch- und runterziehen, der Streifen lässt sich überall greifen.
let grab = null;
sheets.addEventListener('pointerdown', ({ target, clientY }) => {
  const handle = state.tall ? target.closest('header') : target.closest('.sheet');
  grab = phone.matches && handle && !target.closest('input') ? clientY : null;
});
addEventListener('pointerup', ({ clientY }) => {
  const pulled = grab === null ? 0 : clientY - grab;
  grab = null;
  if (pulled < -24) resize(true);
  else if (pulled > 24) (state.tall && state.panel !== 'layers' ? resize(false) : fold());
});
addEventListener('pointercancel', () => { grab = null; });

// Wer die Karte bewegt, will sie sehen. Nur echte Gesten haben ein originalEvent.
for (const type of ['dragstart', 'zoomstart', 'rotatestart', 'pitchstart']) {
  map.on(type, ({ originalEvent }) => {
    if (!originalEvent || !phone.matches || !state.panel || !state.tall) return;
    if (state.panel === 'layers') fold();
    else resize(false);
  });
}
map.on('click', () => { if (state.panel === 'avalanche') resize(true); }); // Bericht der angetippten Region
phone.addEventListener('change', render);
pathButton.addEventListener('click', () => { state.paths = !state.paths; render(); });
parkingButton.addEventListener('click', () => { state.parking = !state.parking; render(); });
hazardButton.addEventListener('click', () => { state.hazard = !state.hazard; if (state.hazard) state.slope = false; render(); });
skiButton.addEventListener('click', () => { state.ski = !state.ski; render(); });
contourButton.addEventListener('click', () => { state.contours = !state.contours; render(); });
button3d.addEventListener('click', () => {
  state.threeD = !state.threeD;
  if (ready) {
    map.setTerrain(state.threeD ? TERRAIN : null);
    map.easeTo(state.threeD ? { pitch: 65 } : { pitch: 0, bearing: 0 });
  }
  render();
});

// Weniger Nachrutschen: Bei flachem Blick legt die Karte sonst nach dem Loslassen Kilometer zurück.
map.dragPan.enable({ linearity: 0.3, maxSpeed: 500, deceleration: 3500 });
setupTrackpad(map, () => state.threeD);
setupCamera(map, TERRAIN.source);

// Glaseffekt am Handy nur bei ruhiger Karte (css/style.css)
let still;
map.on('movestart', () => { clearTimeout(still); document.body.classList.add('moving'); });
map.on('moveend', () => {
  clearTimeout(still);
  still = setTimeout(() => document.body.classList.remove('moving'), 200);
});

// MapLibre malt jedes Geländestück erst in ein Bild mit 2048 Punkten Kantenlänge, bis zu 30 Stück.
// 1024 brauchen nur ein Viertel des Speichers und passen zur Auflösung am Handy. Eine offizielle
// Einstellung gibt es nicht; ändert sich das Innere der Bibliothek, bleibt es beim Alten.
if (saveMemory) {
  map.on('terrain', () => {
    const pool = map.painter.renderToTexture?.pool;
    if (!map.terrain || !pool || pool._objects?.length !== 0) return;
    map.terrain.qualityFactor = 1;
    pool._tileSize = map.terrain.tileManager.tileSize;
  });
}

// ---- Hinweis beim Öffnen ----

const notice = document.getElementById('notice');
notice.addEventListener('cancel', (event) => event.preventDefault()); // erst lesen, dann bestätigen
notice.showModal();
document.getElementById('open-notice').addEventListener('click', () => {
  notice.querySelector('details').open = true;
  notice.showModal();
});

// ---- Suche ----

let marker;
addClearButton(document.getElementById('search'), () => marker?.remove());
setupSearch({
  input: document.getElementById('search'),
  list: document.getElementById('results'),
  onSelect(place) {
    marker?.remove();
    marker = new maplibregl.Marker({ color: '#f2a03d' }).setLngLat(place.center).addTo(map);
    map.flyTo({
      center: place.center,
      zoom: place.zoom,
      pitch: state.threeD ? place.pitch ?? 60 : 0,
      bearing: state.threeD ? place.bearing ?? map.getBearing() : 0,
    });
  },
});

// ---- Höhe unter dem Mauszeiger ----

const readout = document.getElementById('readout');
map.on('mousemove', ({ lngLat }) => {
  const elevation = map.getTerrain() ? map.queryTerrainElevation(lngLat) : null;
  readout.hidden = elevation == null;
  if (elevation != null) readout.textContent = `${Math.round(elevation)} m`;
});
map.on('mouseout', () => { readout.hidden = true; });

window.map = map; // zum Ausprobieren in der Browser-Konsole
