// Suche über Photon (Komoot, OpenStreetMap-Daten). Der Suchtext geht an photon.komoot.io.
import { ALPS } from './sources.js';

const KINDS = {
  peak: 'Gipfel', saddle: 'Sattel', mountain_pass: 'Pass', glacier: 'Gletscher', water: 'See',
  alpine_hut: 'Hütte', wilderness_hut: 'Biwak', parking: 'Parkplatz', station: 'Bahnhof',
  city: 'Stadt', town: 'Stadt', village: 'Ort', hamlet: 'Weiler', locality: 'Flurname',
};

async function searchPlaces(text, signal) {
  const params = new URLSearchParams({ q: text, lang: 'de', limit: 12, bbox: ALPS.flat().join() });
  const response = await fetch(`https://photon.komoot.io/api/?${params}`, { signal });
  if (!response.ok) throw new Error(`Suche ${response.status}`);
  const { features } = await response.json();

  const results = features.map(({ geometry, properties: p }) => {
    const address = [p.street, p.housenumber].filter(Boolean).join(' ');
    const name = p.name ?? address;
    const detail = [KINDS[p.osm_value], p.name && address, p.city !== name && p.city, p.state];
    return {
      name,
      detail: detail.filter(Boolean).join(' · '),
      key: `${name}|${p.city}`,
      center: geometry.coordinates,
      zoom: ['city', 'town', 'village'].includes(p.osm_value) ? 13 : p.osm_value === 'peak' ? 14 : 16,
    };
  });
  // Hütten stehen oft mehrfach in den Daten (Gebäude, Gasthaus, Hütte): nur den ersten Treffer zeigen.
  return results
    .filter((r, i) => r.name && results.findIndex((o) => o.key === r.key) === i)
    .slice(0, 6);
}

// suggestions: Einträge, die schon im leeren Feld erscheinen, zum Beispiel „Mein Standort“
export function setupSearch({ input, list, onSelect, suggestions = [] }) {
  const field = input.closest('.search, .stop');
  let results = [];
  let active = -1;
  let timer;
  let request;

  const close = () => {
    list.hidden = true;
    active = -1;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  };

  const highlight = (index) => {
    active = index;
    [...list.children].forEach((item, i) => item.setAttribute('aria-selected', i === index));
    input.setAttribute('aria-activedescendant', `${list.id}-${index}`);
  };

  const choose = (result) => {
    clearTimeout(timer);
    request?.abort();
    input.value = result.name;
    close();
    input.blur();
    onSelect(result);
  };

  const show = (items, message) => {
    results = items;
    active = -1;
    input.removeAttribute('aria-activedescendant');
    list.replaceChildren(
      ...items.map((result, i) => {
        const item = document.createElement('li');
        item.id = `${list.id}-${i}`;
        item.role = 'option';
        const name = document.createElement('strong');
        name.textContent = result.name;
        const detail = document.createElement('span');
        detail.textContent = result.detail ?? 'Vorschlag';
        item.append(name, detail);
        item.addEventListener('pointerdown', (event) => event.preventDefault()); // Fokus behalten
        item.addEventListener('click', () => choose(result));
        return item;
      }),
    );
    if (message) {
      const item = document.createElement('li');
      item.className = 'message';
      item.textContent = message;
      list.append(item);
    }
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
  };

  const update = () => {
    clearTimeout(timer);
    request?.abort();
    const text = input.value.trim();
    if (text.length < 3) {
      // Ohne Fokus (Tipp auf das X) bliebe die Liste offen, weil kein `blur` mehr kommt
      if (suggestions.length && document.activeElement === input) show(suggestions);
      else { results = []; close(); }
      return;
    }
    timer = setTimeout(async () => {
      const current = (request = new AbortController());
      try {
        const found = await searchPlaces(text, current.signal);
        if (!current.signal.aborted) show(found, found.length ? '' : 'Nichts gefunden in den Alpen.');
      } catch {
        if (!current.signal.aborted) show([], 'Die Suche ist gerade nicht erreichbar.');
      }
    }, 300);
  };

  input.addEventListener('input', update);
  // Die Karte schluckt am Handy den Tipp, der sonst das Feld verlassen würde
  const leave = ({ target }) => {
    if (field.contains(target)) return;
    document.removeEventListener('pointerdown', leave, true); // auch falls das Feld inzwischen ersetzt wurde
    input.blur();
  };
  input.addEventListener('focus', () => {
    input.select();
    update();
    document.addEventListener('pointerdown', leave, true);
  });
  input.addEventListener('blur', () => {
    document.removeEventListener('pointerdown', leave, true);
    clearTimeout(timer);
    request?.abort();
    close();
  });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') input.blur();
    if (!results.length || list.hidden) return;
    if (event.key === 'ArrowDown') highlight((active + 1) % results.length);
    else if (event.key === 'ArrowUp') highlight((active <= 0 ? results.length : active) - 1);
    else if (event.key === 'Enter') choose(results[Math.max(active, 0)]);
    else return;
    event.preventDefault();
  });
}
