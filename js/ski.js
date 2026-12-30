// Skirouten der Alpenvereine für Österreich, Bayern und Südtirol.
// Lizenz CC BY-ND 4.0: Die Daten werden unverändert von der Quelle geladen und nur zum Zeichnen
// umgerechnet. Keine veränderte Kopie ins Projekt legen. Nicht enthalten und nicht erlaubt sind
// die Risikofarben von Skitourenguru: https://wiki.skitourenguru.com/de/articles/a0083.html
import { gradeText, joinPieces } from './ski-details.js';

const SOURCE = 'skirouten';
const CHOSEN = 'skitour-gewaehlt';
const LAYERS = ['skirouten-rand', 'skirouten'];
// Fester Stand, damit sich Daten und Lizenz nicht unbemerkt ändern. sw.js hebt ihn auf dem Gerät auf.
const DATA = 'https://raw.githubusercontent.com/skitourenguru/Routes/e0bb9fd4e90ec9e49ba614f81b44e5b26fef4df6/Austria/Austria_';
const ATTRIBUTION = 'Skirouten © <a href="https://github.com/skitourenguru/Routes">ÖAV, DAV, AVS – '
  + 'Ski Touring Routes for Austria, Germany and South Tyrol</a>, '
  + '<a href="https://creativecommons.org/licenses/by-nd/4.0/">CC BY-ND 4.0</a>';
const TAP_PX = 10;
const MAX_LISTED = 5;
export function setupSki(map, beforeLayer, { status, canTap, onSelect }) {
  const idleText = status.textContent;
  const popup = new maplibregl.Popup({ closeButton: false, className: 'ski-popup', offset: 8, maxWidth: '280px', padding: { top: 72, right: 0, bottom: 100, left: 0 } }); // nicht unter Suche und Leiste
  let enabled = false;
  let loading = false;
  let data = null; // Touren und ihre Verläufe, sobald geladen

  map.addSource(SOURCE, { type: 'geojson', data: { type: 'FeatureCollection', features: [] }, attribution: ATTRIBUTION });
  for (const [id, widths, opacity] of [
    [LAYERS[0], [9, 1.6, 12, 3.2, 14, 5, 18, 9], 0.45],
    [LAYERS[1], [9, 0.8, 12, 1.7, 14, 2.8, 18, 5], 0.95],
  ]) {
    map.addLayer({
      id, type: 'line', source: SOURCE, minzoom: 9,
      layout: { visibility: 'none', 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-opacity': opacity, 'line-width': ['interpolate', ['linear'], ['zoom'], ...widths] },
    }, beforeLayer);
  }

  map.addSource(CHOSEN, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });
  for (const [id, color, width] of [[`${CHOSEN}-rand`, '#ffffff', 8], [CHOSEN, '#7a3fe0', 4.5]]) {
    map.addLayer({
      id, type: 'line', source: CHOSEN,
      layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': color, 'line-width': width },
    }, beforeLayer);
  }
  const highlight = (parts) => map.getSource(CHOSEN).setData({
    type: 'FeatureCollection',
    features: parts.map(({ line }) => ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: line } })),
  });
  function choose(tour) {
    popup.remove();
    const parts = joinPieces(tour.pieces, data.lines, data.places);
    highlight(parts);
    onSelect(tour, parts);
  }

  function load() {
    if (loading || data) return;
    loading = true;
    status.textContent = 'Wird geladen …';
    const worker = new Worker('js/ski-worker.js');
    const finish = (text) => { loading = false; status.textContent = text; worker.terminate(); };
    const fail = (error) => {
      console.warn(error);
      finish('Laden hat nicht geklappt. Aus- und wieder einschalten.');
    };
    worker.onerror = fail;
    worker.onmessage = ({ data: { blob, error, ...rest } }) => {
      if (error) { fail(error); return; }
      data = rest;
      map.getSource(SOURCE).setData(URL.createObjectURL(blob));
      finish(idleText);
    };
    worker.postMessage({ segmentsUrl: `${DATA}Segments.geojson`, routesUrl: `${DATA}Compositions.geojson` });
  }

  map.on('click', ({ point, lngLat }) => {
    if (!enabled || !canTap(point)) return;
    const box = [[point.x - TAP_PX, point.y - TAP_PX], [point.x + TAP_PX, point.y + TAP_PX]];
    const hits = map.queryRenderedFeatures(box, { layers: [LAYERS[1]] })
      .flatMap(({ properties }) => JSON.parse(properties.routes));
    const tours = [...new Set(hits)].map((index) => data.tours[index]);
    if (!tours.length) return;
    if (tours.length === 1) { choose(tours[0]); return; }

    const list = document.createElement('ul');
    for (const tour of tours.slice(0, MAX_LISTED)) {
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      const title = document.createElement('strong');
      title.textContent = tour.stop ?? 'Skitour';
      const details = document.createElement('span');
      details.textContent = [tour.start && `ab ${tour.start}`, tour.name, gradeText(tour.grade)].filter(Boolean).join(' · ');
      button.append(title, details);
      button.addEventListener('click', () => choose(tour));
      item.append(button);
      list.append(item);
    }
    if (tours.length > MAX_LISTED) {
      const more = document.createElement('li');
      more.textContent = `und ${tours.length - MAX_LISTED} weitere`;
      list.append(more);
    }
    popup.setLngLat(lngLat).setDOMContent(list).addTo(map);
  });

  return {
    clearSelection: () => highlight([]),
    setEnabled(on, lightMap) {
      map.setPaintProperty(LAYERS[0], 'line-color', lightMap ? '#ffffff' : '#1c1433');
      map.setPaintProperty(LAYERS[1], 'line-color', lightMap ? '#6a35c9' : '#c3a5ff');
      if (on) load();
      if (on === enabled) return;
      enabled = on;
      popup.remove();
      for (const id of LAYERS) map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
    },
  };
}
