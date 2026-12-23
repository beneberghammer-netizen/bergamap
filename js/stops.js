// Eingabefelder der Tour: Start, Zwischenstopps, Ziel. Jedes Feld lässt sich über die Suche,
// den eigenen Standort oder das Fadenkreuz auf der Karte füllen und mit dem X leeren.
import { addClearButton, iconButton } from './fields.js';
import { setupSearch } from './search.js';

export const MAX_STOPS = 10; // geladene GPX-Spuren haben mehr und werden nicht einzeln aufgelistet
const HERE = { name: 'Mein Standort', detail: 'Vom Gerät ermittelt', locate: true };

export const stopLabel = (index, count) =>
  (index === 0 ? 'Start' : index === count - 1 ? 'Ziel' : 'Zwischenstopp');

// Name für eine Stelle auf der Karte: der nächste beschriftete Ort, sonst die Höhe
export function nameAt(map, lngLat) {
  const REACH = 30; // Bildpunkte
  const { x, y } = map.project(lngLat);
  const layers = ['gipfel', 'huetten', 'parkplaetze', 'orte'].filter((id) => map.getLayer(id));
  const near = map.queryRenderedFeatures([[x - REACH, y - REACH], [x + REACH, y + REACH]], { layers })
    .filter(({ geometry }) => geometry.type === 'Point')
    .map(({ geometry, properties, layer }) => {
      const at = map.project(geometry.coordinates);
      const name = properties['name:de'] ?? properties.name ?? (layer.id === 'parkplaetze' ? 'Parkplatz' : null);
      return { name, away: Math.hypot(at.x - x, at.y - y) };
    })
    .filter(({ name, away }) => name && away <= REACH)
    .sort((a, b) => a.away - b.away);
  if (near.length) return near[0].name;
  const elevation = map.getTerrain() ? map.queryTerrainElevation(lngLat) : null;
  return elevation ? `Kartenpunkt, ${Math.round(elevation)} m` : 'Kartenpunkt';
}

// actions: set(index, place), clear(index), remove(index), moveUp(index), pick(index), locate(index)
export function setupStops(list, addButton, actions) {
  return function render(stops) {
    addButton.hidden = stops.length >= MAX_STOPS;
    if (stops.length > MAX_STOPS) {
      const item = document.createElement('li');
      item.className = 'stop';
      const text = document.createElement('span');
      text.textContent = `Geladene Spur mit ${stops.length} Punkten`;
      item.append(text, iconButton('clear', 'Geladene Spur entfernen', () => actions.clearAll()));
      return list.replaceChildren(item);
    }
    list.replaceChildren(...stops.map((stop, index) => {
      const label = stopLabel(index, stops.length);
      const between = label === 'Zwischenstopp';
      const item = document.createElement('li');
      item.className = `stop ${index === 0 ? 'start' : between ? 'between' : 'goal'}`;
      const field = document.createElement('div');
      field.className = 'field';
      const input = document.createElement('input');
      Object.assign(input, { type: 'text', placeholder: `${label} eingeben`, value: stop?.[3] ?? '', autocomplete: 'off', role: 'combobox' });
      input.setAttribute('enterkeyhint', 'search');
      input.setAttribute('aria-label', label);
      const results = document.createElement('ul');
      results.className = 'stop-results';
      results.id = `stopp-treffer-${index}`;
      results.hidden = true;
      results.setAttribute('role', 'listbox');
      results.setAttribute('aria-label', `Treffer für ${label}`);
      input.setAttribute('aria-controls', results.id);
      input.setAttribute('aria-expanded', 'false');
      // Angefangener Text ohne gewählten Treffer zählt nicht: Es bleibt, was vorher galt.
      input.addEventListener('blur', () => { input.value = stop?.[3] ?? ''; });
      field.append(input);
      if (between) field.append(iconButton('clear', 'Zwischenstopp entfernen', () => actions.remove(index)));
      else addClearButton(input, () => { if (stop) actions.clear(index); });
      field.append(iconButton('map', `${label} auf der Karte wählen`, () => { input.blur(); actions.pick(index); }));
      item.append(field);
      if (index > 0) item.append(iconButton('up', `${label} nach oben tauschen`, () => actions.moveUp(index)));
      item.append(results);
      setupSearch({
        input, list: results, suggestions: [HERE],
        onSelect: (place) => (place.locate ? actions.locate(index) : actions.set(index, place)),
      });
      return item;
    }));
  };
}
