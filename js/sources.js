// Alle externen Kartendaten an einer Stelle: Adresse, Zoomgrenzen, Quellenangabe.

export const ALPS = [[4.8, 43.4], [16.6, 49.2]]; // Suchgebiet [Südwest, Nordost]
export const DEM_URL = 'https://tiles.mapterhorn.com/{z}/{x}/{y}.webp';
export const GLYPHS_URL = 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf';

const DEM_ATTRIBUTION = '<a href="https://mapterhorn.com/attribution">© Mapterhorn</a>';

export const createSources = (contourUrl, contourLabelUrl) => ({
  // Unterste Schicht für alles ohne eigenes Luftbild: Satellit mit 10 m Auflösung.
  satellit: {
    type: 'raster',
    tiles: ['https://tiles.maps.eox.at/wmts/1.0.0/s2cloudless_3857/default/g/{z}/{y}/{x}.jpg'],
    tileSize: 256,
    maxzoom: 14,
    attribution:
      '<a href="https://s2maps.eu">Sentinel-2 cloudless</a> by EOX (Copernicus Sentinel data 2016, CC BY 4.0)',
  },
  'luftbild-fr': {
    type: 'raster',
    tiles: [
      'ohne-weiss://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0' +
      '&LAYER=HR.ORTHOIMAGERY.ORTHOPHOTOS&STYLE=normal&TILEMATRIXSET=PM&FORMAT=image/jpeg' +
      '&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}',
    ],
    tileSize: 256,
    maxzoom: 19,
    bounds: [2, 42.3, 7.75, 49.2],
    attribution: '© <a href="https://geoservices.ign.fr">IGN</a>',
  },
  'luftbild-ch': {
    type: 'raster',
    tiles: ['ohne-weiss://wmts.geo.admin.ch/1.0.0/ch.swisstopo.swissimage/default/current/3857/{z}/{x}/{y}.jpeg'],
    tileSize: 256,
    maxzoom: 20,
    bounds: [5.9, 45.8, 10.55, 47.85],
    attribution: '© <a href="https://www.swisstopo.admin.ch">swisstopo</a>',
  },
  'luftbild-bz': {
    type: 'raster',
    tiles: ['https://geoservices.buergernetz.bz.it/mapproxy/root/wmts/p_bz-Orthoimagery:Aerial-2023-RGB/EPSG_3857/{z}/{x}/{y}.png'],
    tileSize: 256,
    maxzoom: 19,
    bounds: [10.36, 46.2, 12.5, 47.13],
    attribution: '© <a href="https://geokatalog.buergernetz.bz.it">Autonome Provinz Bozen</a>',
  },
  'luftbild-at': {
    type: 'raster',
    tiles: ['ohne-weiss://mapsneu.wien.gv.at/basemap/bmaporthofoto30cm/normal/google3857/{z}/{y}/{x}.jpeg'],
    tileSize: 256,
    maxzoom: 19,
    bounds: [9.5, 46.35, 17.2, 49.05],
    attribution: '© <a href="https://basemap.at">basemap.at</a>',
  },
  'luftbild-by': {
    type: 'raster',
    tiles: ['https://wmtsod1.bayernwolke.de/wmts/by_dop/smerc/{z}/{x}/{y}'],
    tileSize: 256,
    maxzoom: 19,
    bounds: [8.9, 47.2, 13.9, 50.6],
    attribution: '© <a href="https://geodaten.bayern.de">Bayerische Vermessungsverwaltung</a>',
  },
  topo: {
    type: 'raster',
    tiles: ['a', 'b', 'c'].map((s) => `https://${s}.tile.opentopomap.org/{z}/{x}/{y}.png`),
    tileSize: 256,
    maxzoom: 17,
    attribution:
      '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>, SRTM, ' +
      '© <a href="https://opentopomap.org">OpenTopoMap</a> (CC-BY-SA)',
  },
  gelaende: {
    type: 'raster-dem',
    tiles: [DEM_URL],
    encoding: 'terrarium',
    tileSize: 512,
    maxzoom: 15,
    attribution: DEM_ATTRIBUTION,
  },
  // Gleiche Daten wie das Gelände; MapLibre verlangt für die Schummerung eine eigene Quelle.
  schummerung: {
    type: 'raster-dem',
    tiles: [DEM_URL],
    encoding: 'terrarium',
    tileSize: 512,
    maxzoom: 13,
    attribution: DEM_ATTRIBUTION,
  },
  hangneigung: {
    type: 'raster',
    tiles: ['slope://{z}/{x}/{y}'],
    tileSize: 512,
    minzoom: 10, // weiter draußen mittelt sich die Steilheit weg
    maxzoom: 14,
    attribution: DEM_ATTRIBUTION,
  },
  hoehenlinien: { type: 'vector', tiles: [contourUrl], minzoom: 11, maxzoom: 15 },
  'hoehenlinien-zahlen': { type: 'vector', tiles: [contourLabelUrl], minzoom: 11, maxzoom: 14 },
  // Gipfel aus OpenStreetMap; die Quellenangabe kommt mit den Daten.
  osm: { type: 'vector', url: 'https://tiles.openfreemap.org/planet' },
  // Gebirgsgruppen und Täler, erzeugt mit tools/build_regions.py
  regionen: {
    type: 'geojson',
    data: 'data/regions.json',
    attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
  },
  // Wetterraster für weit draußen, gefüllt von weather.js
  'wetter-weit': { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
  // Dieselben Daten, aber mit vollständigen Wegen auch beim Rauszoomen (path-tiles.js)
  wege: { type: 'vector', tiles: ['wege://{z}/{x}/{y}'], minzoom: 12, maxzoom: 14 },
});
