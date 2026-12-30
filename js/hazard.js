// Ebene „Gefährdete Hänge“: Lagebericht verschnitten mit Steilheit, Hangrichtung und Höhe.
// Regeln in hazard-rules.js, Berechnung in hazard-worker.js.
export const HAZARD_LAYER = 'gefahr';
export const MIN_ZOOM = 12; // weiter draußen mittelt sich die Steilheit weg, das sähe zu harmlos aus

export function setupHazard(map, beforeLayer) {
  const waiting = new Map();
  let worker;
  let nextId = 0;
  let version = 0;
  let shownKey;

  const start = () => {
    worker ??= new Worker('js/hazard-worker.js', { type: 'module' });
    worker.onmessage = ({ data: { id, image, error } }) => {
      const { resolve, reject } = waiting.get(id) ?? {};
      waiting.delete(id);
      if (error) reject?.(new Error(error));
      else resolve?.({ data: image });
    };
    worker.onerror = (event) => {
      console.warn('Gefährdete Hänge:', event.message);
      for (const { reject } of waiting.values()) reject(new Error('Berechnung nicht möglich'));
      waiting.clear();
    };
  };
  maplibregl.addProtocol('gefahr', ({ url }) => new Promise((resolve, reject) => {
    const id = nextId++;
    waiting.set(id, { resolve, reject });
    worker.postMessage({ id, tile: url.split('/').slice(-3).map(Number) });
  }));

  const tilesUrl = () => [`gefahr://${version}/{z}/{x}/{y}`];
  map.addSource(HAZARD_LAYER, { type: 'raster', tiles: tilesUrl(), tileSize: 512, minzoom: MIN_ZOOM, maxzoom: 13 });
  map.addLayer({
    id: HAZARD_LAYER, type: 'raster', source: HAZARD_LAYER,
    layout: { visibility: 'none' }, paint: { 'raster-opacity': 0.55, 'raster-fade-duration': 0 },
  }, beforeLayer);

  return {
    // conditions: Regionen mit gültigem Bericht; key ändert sich mit jedem neuen Bericht
    update({ key, conditions }) {
      if (key === shownKey) return;
      shownKey = key;
      start();
      worker.postMessage({ conditions });
      version++;
      map.getSource(HAZARD_LAYER).setTiles(tilesUrl());
    },
    setEnabled(on) {
      if (on) start();
      map.setLayoutProperty(HAZARD_LAYER, 'visibility', on ? 'visible' : 'none');
    },
  };
}
