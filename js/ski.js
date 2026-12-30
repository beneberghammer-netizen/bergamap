// Skirouten der Alpenvereine für Österreich, Bayern und Südtirol.
// Lizenz CC BY-ND 4.0: Die Daten werden unverändert von der Quelle geladen und nur zum Zeichnen
// umgerechnet. Keine veränderte Kopie ins Projekt legen. Nicht enthalten und nicht erlaubt sind
// die Risikofarben von Skitourenguru: https://wiki.skitourenguru.com/de/articles/a0083.html
const SOURCE = 'skirouten';
const LAYERS = ['skirouten-rand', 'skirouten'];
// Fester Stand, damit sich Daten und Lizenz nicht unbemerkt ändern. sw.js hebt ihn auf dem Gerät auf.
const DATA = 'https://raw.githubusercontent.com/skitourenguru/Routes/e0bb9fd4e90ec9e49ba614f81b44e5b26fef4df6/Austria/Austria_';
const ATTRIBUTION = 'Skirouten © <a href="https://github.com/skitourenguru/Routes">ÖAV, DAV, AVS – '
  + 'Ski Touring Routes for Austria, Germany and South Tyrol</a>, '
  + '<a href="https://creativecommons.org/licenses/by-nd/4.0/">CC BY-ND 4.0</a>';
const TAP_PX = 10;
const MAX_LISTED = 5;
// SAC-Skala, Stelle = Wert im Datensatz; 0 heißt unbekannt
const GRADES = [null, 'L', 'L+', 'WS−', 'WS', 'WS+', 'ZS−', 'ZS', 'ZS+', 'S−', 'S', 'S+', 'SS−', 'SS', 'SS+', 'AS−', 'AS', 'AS+', 'EX'];

export function setupSki(map, beforeLayer, { status, canTap }) {
  const idleText = status.textContent;
  const popup = new maplibregl.Popup({ closeButton: false, className: 'ski-popup', offset: 8, maxWidth: '280px' });
  let enabled = false;
  let loading = false;
  let loaded = false;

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

  function load() {
    if (loading || loaded) return;
    loading = true;
    status.textContent = 'Wird geladen …';
    const worker = new Worker('js/ski-worker.js');
    const finish = (text) => { loading = false; status.textContent = text; worker.terminate(); };
    const fail = (error) => {
      console.warn(error);
      finish('Laden hat nicht geklappt. Aus- und wieder einschalten.');
    };
    worker.onerror = fail;
    worker.onmessage = ({ data: { blob, error } }) => {
      if (error) { fail(error); return; }
      loaded = true;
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
    const routes = [...new Map(hits.map((route) => [route.join('|'), route])).values()];
    if (!routes.length) return;

    const list = document.createElement('ul');
    for (const [start, stop, name, grade] of routes.slice(0, MAX_LISTED)) {
      const item = document.createElement('li');
      const title = document.createElement('strong');
      title.textContent = stop ?? 'Skitour';
      const details = document.createElement('span');
      details.textContent = [start && `ab ${start}`, name, GRADES[grade] && `Schwierigkeit ${GRADES[grade]}`]
        .filter(Boolean).join(' · ');
      item.append(title, details);
      list.append(item);
    }
    if (routes.length > MAX_LISTED) {
      const more = document.createElement('li');
      more.textContent = `und ${routes.length - MAX_LISTED} weitere`;
      list.append(more);
    }
    popup.setLngLat(lngLat).setDOMContent(list).addTo(map);
  });

  return {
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
