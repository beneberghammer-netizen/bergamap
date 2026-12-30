// Lawinenlagebericht der amtlichen Warndienste: Gefahrenstufen auf der Karte, Bericht zum Nachlesen.
// Die Texte werden unverändert gezeigt. Bereitgestellt über avalanche.report (CC BY 4.0), Regionsgrenzen (EAWS): CC0.

const BULLETIN_URL = 'https://static.avalanche.report/eaws_bulletins/{date}/{date}-{region}{lang}.json';
const REGION_URL = 'https://regions.avalanches.org/micro-regions/{region}_micro-regions.geojson.json';
const FRESH_MS = 30 * 60 * 1000;
const RETRY_MS = 4 * 60 * 1000; // ohne gültigen Bericht öfter nachsehen, etwa kurz nach 17 Uhr
const MIN_ZOOM = 7; // weiter draußen wären es alle Alpenländer auf einmal

// Warndienste mit ihrem Gebiet [West, Süd, Ost, Nord]
const SERVICES = {
  'AT-02': [12.6, 46.3, 15.1, 47.2], 'AT-03': [14.4, 47.4, 16.4, 48.2], 'AT-04': [13.4, 47.4, 14.8, 48.1],
  'AT-05': [12, 46.9, 14, 47.9], 'AT-06': [13.5, 46.6, 16.2, 47.9], 'AT-07': [10, 46.6, 13, 47.8],
  'AT-08': [9.5, 46.8, 10.3, 47.6], 'DE-BY': [9.9, 47.2, 13.1, 47.9], 'IT-32-BZ': [10.3, 46.2, 12.5, 47.1],
  'IT-32-TN': [10.4, 45.6, 12, 46.6], 'IT-21': [6.6, 44, 8.7, 46.5], 'IT-23': [6.8, 45.4, 8, 46],
  'IT-25': [8.5, 44.6, 10.9, 46.7], 'IT-34': [10.7, 45.5, 12.8, 46.7], 'IT-36': [12.3, 45.9, 13.8, 46.7],
  SI: [13.3, 45.4, 16.1, 46.7], CH: [5.9, 45.8, 10.5, 47.9], FR: [5.4, 43.6, 7.8, 46.5],
};

// Europäische Gefahrenskala
const LEVELS = {
  low: [1, 'gering', '#ccff66'], moderate: [2, 'mäßig', '#ffff00'], considerable: [3, 'erheblich', '#ff9900'],
  high: [4, 'groß', '#ff0000'], very_high: [5, 'sehr groß', '#7a0000'],
};
const NO_LEVEL = [0, 'nicht beurteilt', '#9aa7ad'];
const levelOf = (value) => LEVELS[value] ?? NO_LEVEL;

// [Name, allgemeine Erklärung]. Die Erklärungen sind keine Aussage über die aktuelle Lage.
const PROBLEMS = {
  new_snow: ['Neuschnee', 'Frischer Schnee belastet die alte Decke und ist mit ihr noch schlecht verbunden.'],
  wind_slab: ['Triebschnee', 'Wind hat Schnee verfrachtet und zu gebundenen Paketen gepresst. Darunter liegt oft eine lockere Schicht, auf der sie abrutschen.'],
  persistent_weak_layers: ['Altschnee', 'Tief in der Decke liegt eine schwache Schicht, etwa kantige Kristalle oder eingeschneiter Reif. Sie hält sich oft wochenlang und ist von außen nicht zu sehen.'],
  wet_snow: ['Nassschnee', 'Wärme, Sonne oder Regen durchfeuchten die Decke, und sie verliert ihren Halt. Die Gefahr steigt meist im Tagesverlauf.'],
  gliding_snow: ['Gleitschnee', 'Die ganze Decke rutscht auf glattem Boden wie Gras ab. Das passiert von selbst und zu jeder Tageszeit. Nicht unter Gleitschneerissen aufhalten.'],
  cornices: ['Wechten', 'Überhängender Schnee am Grat kann abbrechen, oft weiter hinten als gedacht.'],
  no_distinct_avalanche_problem: ['Kein ausgeprägtes Problem', 'Die Warndienste nennen kein einzelnes Hauptproblem. Lawinen sind trotzdem möglich.'],
  favourable_situation: ['Günstige Situation', 'Es gibt kein vorherrschendes Problem. Lawinen sind trotzdem möglich.'],
};
// Die zehn Gefahrenmuster des Lawinenwarndienstes Tirol
const PATTERNS = {
  DP1: 'Bodennahe Schwachschicht vom Frühwinter', DP2: 'Gleitschnee', DP3: 'Regen',
  DP4: 'Kalt auf warm, warm auf kalt', DP5: 'Schnee nach langer Kälteperiode', DP6: 'Lockerer Schnee und Wind',
  DP7: 'Schneearm neben schneereich', DP8: 'Eingeschneiter Oberflächenreif', DP9: 'Eingeschneiter Graupel',
  DP10: 'Frühjahrssituation',
};
const SIZES = ['', 'klein', 'mittel', 'groß', 'sehr groß', 'extrem groß'];
const FREQUENCY = { none: 'keine oder fast keine', few: 'wenige', some: 'einige', many: 'viele' };
const STABILITY = { good: 'stabil', fair: 'mittel', poor: 'schwach', very_poor: 'sehr schwach' };
const DAYTIME = { earlier: 'Früher am Tag', later: 'Später am Tag' };
const ASPECTS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const ASPECT_NAMES = { NE: 'NO', E: 'O', SE: 'SO' };

const element = (tag, text, className) => {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
};

// Manche Berichte enthalten HTML. Nur den Text übernehmen, Absätze und Listen als Zeilen.
function plainText(html) {
  const page = new DOMParser().parseFromString(html ?? '', 'text/html');
  page.querySelectorAll('br').forEach((node) => node.replaceWith('\n'));
  page.querySelectorAll('li').forEach((node) => { node.prepend('• '); node.append('\n'); });
  page.querySelectorAll('p, h1, h2, h3, h4').forEach((node) => node.append('\n'));
  return page.body.textContent.split('\n').map((line) => line.trim()).filter(Boolean);
}

const height = (value) => (value === 'treeline' ? 'der Waldgrenze' : `${value} m`);
function elevationText({ lowerBound, upperBound } = {}) {
  if (lowerBound && upperBound) return `zwischen ${height(lowerBound)} und ${height(upperBound)}`;
  if (lowerBound) return `oberhalb ${lowerBound === 'treeline' ? '' : 'von '}${height(lowerBound)}`;
  if (upperBound) return `unterhalb ${upperBound === 'treeline' ? '' : 'von '}${height(upperBound)}`;
  return 'in allen Höhen';
}

const when = (iso) => new Date(iso).toLocaleString('de-DE', {
  weekday: 'short', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Vienna',
});
const dateIn = (days) => new Date(Date.now() + days * 86400000).toLocaleDateString('sv-SE', { timeZone: 'Europe/Vienna' });
const hourNow = () => Number(new Date().toLocaleString('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone: 'Europe/Vienna' }));

async function fetchJson(url) {
  const response = await fetch(url, { cache: 'no-cache' }); // immer nachfragen, ob es eine neuere Fassung gibt
  if (response.status === 404 || response.status === 403) return null;
  if (!response.ok) throw new Error(`Lawinendaten ${response.status}`);
  return response.json();
}

async function fetchDay(region, date) {
  const url = BULLETIN_URL.replaceAll('{date}', date).replace('{region}', region);
  const data = await fetchJson(url.replace('{lang}', '.de')) ?? await fetchJson(url.replace('{lang}', ''));
  return data?.bulletins ?? [];
}

const expired = ({ validTime }) => new Date(validTime.endTime) <= Date.now();
const started = ({ validTime }) => new Date(validTime.startTime) <= Date.now();

// Neue Berichte gelten meist ab 17 Uhr für den nächsten Tag. Abgelaufene nie zeigen.
async function fetchBulletins(region) {
  const days = hourNow() >= 17 ? [dateIn(1), dateIn(0)] : [dateIn(0), dateIn(1)];
  const byRegion = new Map();
  for (const day of days) {
    for (const bulletin of await fetchDay(region, day)) {
      if (expired(bulletin)) continue;
      for (const { regionID, name } of bulletin.regions) {
        const known = byRegion.get(regionID);
        if (!known || (!started(known.bulletin) && started(bulletin))) byRegion.set(regionID, { bulletin, name });
      }
    }
    if (byRegion.size && [...byRegion.values()].every(({ bulletin }) => started(bulletin))) break;
  }
  return byRegion;
}

async function fetchShapes(region) {
  const today = dateIn(0);
  const shapes = await fetchJson(REGION_URL.replace('{region}', region));
  return (shapes?.features ?? []).filter(({ properties: { start_date: from, end_date: to } }) =>
    (!from || from <= today) && (!to || to > today));
}

const highest = ({ dangerRatings = [] }) => dangerRatings
  .map(({ mainValue }) => levelOf(mainValue)).reduce((a, b) => (b[0] > a[0] ? b : a), NO_LEVEL);

export function contains({ type, coordinates }, [x, y]) {
  const inRing = (ring) => ring.reduce((inside, [x1, y1], i) => {
    const [x2, y2] = ring[(i || ring.length) - 1];
    return (y1 > y) !== (y2 > y) && x < ((x2 - x1) * (y - y1)) / (y2 - y1) + x1 ? !inside : inside;
  }, false);
  const polygons = type === 'Polygon' ? [coordinates] : coordinates;
  return polygons.some(([outer, ...holes]) => inRing(outer) && !holes.some(inRing));
}

// Windrose: betroffene Himmelsrichtungen gefüllt
function rose(aspects) {
  const make = (tag, attributes) => {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    return node;
  };
  const names = ASPECTS.filter((a) => aspects.includes(a)).map((a) => ASPECT_NAMES[a] ?? a);
  const svg = make('svg', { viewBox: '-50 -50 100 100', role: 'img', class: 'rose', 'aria-label': `Hangrichtungen: ${names.join(', ')}` });
  const point = (degrees) => {
    const angle = (degrees * Math.PI) / 180;
    return `${(Math.sin(angle) * 34).toFixed(1)} ${(-Math.cos(angle) * 34).toFixed(1)}`;
  };
  ASPECTS.forEach((aspect, i) => svg.append(make('path', {
    d: `M0 0L${point(i * 45 - 22.5)}A34 34 0 0 1 ${point(i * 45 + 22.5)}Z`,
    class: aspects.includes(aspect) ? 'on' : '',
  })));
  for (const [text, x, y] of [['N', 0, -38], ['O', 43, 4], ['S', 0, 47], ['W', -43, 4]]) {
    const label = make('text', { x, y });
    label.textContent = text;
    svg.append(label);
  }
  return svg;
}

function details(title, open, ...content) {
  const node = element('details');
  node.open = open;
  node.append(element('summary', title), ...content.flat());
  return node;
}
const paragraphs = (html) => plainText(html).map((line) => element('p', line));

function problemCard(problem) {
  const [name, explanation] = PROBLEMS[problem.problemType] ?? [problem.problemType, ''];
  const card = element('article', null, 'problem');
  const text = element('div');
  text.append(element('h4', name));
  const facts = [
    DAYTIME[problem.validTimePeriod],
    problem.elevation && elevationText(problem.elevation),
    problem.avalancheSize && `Lawinengröße: ${SIZES[problem.avalancheSize]}`,
    FREQUENCY[problem.frequency] && `Gefahrenstellen: ${FREQUENCY[problem.frequency]}`,
    STABILITY[problem.snowpackStability] && `Schneedeckenstabilität: ${STABILITY[problem.snowpackStability]}`,
  ].filter(Boolean);
  text.append(...facts.map((fact) => element('p', fact[0].toUpperCase() + fact.slice(1))));
  card.append(text);
  if (problem.aspects?.length) card.append(rose(problem.aspects));
  card.append(...paragraphs(problem.comment));
  if (explanation) card.append(element('p', `Allgemein erklärt: ${explanation}`, 'explain'));
  return card;
}

function report({ bulletin, name }, id) {
  const { avalancheActivity: activity, snowpackStructure: snowpack, weatherForecast: weather } = bulletin;
  const top = highest(bulletin);
  const nodes = [element('h3', name ?? `Region ${id}`)];

  const danger = element('div', null, 'danger');
  const badge = element('b', top[0] || '?');
  badge.style.setProperty('--level', top[2]);
  if (top[0] >= 4) badge.style.color = '#fff';
  const ratings = element('div');
  ratings.append(element('strong', `Gefahrenstufe ${top[0] || ''} ${top[1]}`.replace('  ', ' ')));
  for (const { mainValue, elevation, validTimePeriod } of bulletin.dangerRatings ?? []) {
    const [number, label] = levelOf(mainValue);
    ratings.append(element('p', [DAYTIME[validTimePeriod], `${number || '–'} ${label} ${elevationText(elevation)}`].filter(Boolean).join(': ')));
  }
  danger.append(badge, ratings);
  nodes.push(danger);
  if (activity?.highlights) nodes.push(...paragraphs(activity.highlights).map((p) => { p.className = 'highlight'; return p; }));

  const problems = bulletin.avalancheProblems ?? [];
  if (problems.length) nodes.push(details('Lawinenprobleme', true, problems.map(problemCard)));
  const patterns = (bulletin.customData?.LWD_Tyrol?.dangerPatterns ?? []).map((code) => PATTERNS[code]).filter(Boolean);
  const layers = [...paragraphs(snowpack?.highlights), ...paragraphs(snowpack?.comment)];
  if (patterns.length) layers.unshift(element('p', `Gefahrenmuster: ${patterns.join('; ')}`, 'explain'));
  if (layers.length) nodes.push(details('Schneedecke und Schichten', false, layers));
  if (activity?.comment) nodes.push(details('Gefahrenbeurteilung', false, paragraphs(activity.comment)));
  const forecast = [...paragraphs(weather?.highlights), ...paragraphs(weather?.comment)];
  if (forecast.length) nodes.push(details('Wetter', false, forecast));
  const tendency = (bulletin.tendency ?? []).flatMap(({ highlights, comment }) => [...paragraphs(highlights), ...paragraphs(comment)]);
  if (tendency.length) nodes.push(details('Tendenz', false, tendency));

  const source = element('p', `Gültig ${when(bulletin.validTime.startTime)} bis ${when(bulletin.validTime.endTime)} Uhr. ` +
    `Ausgegeben ${when(bulletin.publicationTime)} Uhr. Quelle: `);
  const provider = bulletin.source?.provider;
  const link = element('a', provider?.name ?? 'avalanche.report');
  link.href = /^https:\/\//.test(provider?.website ?? '') ? provider.website : 'https://avalanche.report';
  link.target = '_blank';
  link.rel = 'noopener';
  source.append(link);
  nodes.push(source);
  return nodes;
}

export function setupAvalanche(map, { status, content, onChange = () => {} }, beforeLayer) {
  let enabled = false;
  let selectable = false;
  let selected;
  let selectedAt; // Stelle, für die der Bericht gewählt wurde
  let shown; // was gerade im Fenster steht, damit Aufgeklapptes beim Nachladen offen bleibt
  const services = new Map(); // Region → { time, shapes, bulletins } oder { time, failed }
  const loading = new Set();

  map.addSource('lawine', {
    type: 'geojson',
    data: { type: 'FeatureCollection', features: [] },
    attribution: 'Lawinenberichte: © Lawinenwarndienste, über <a href="https://avalanche.report">avalanche.report</a> (CC BY 4.0)',
  });
  const hidden = { visibility: 'none' };
  map.addLayer({
    id: 'lawine-flaeche', type: 'fill', source: 'lawine', layout: hidden,
    paint: { 'fill-color': ['get', 'color'], 'fill-opacity': 0.34 },
  }, beforeLayer);
  map.addLayer({
    id: 'lawine-rand', type: 'line', source: 'lawine', layout: { ...hidden, 'line-join': 'round' },
    paint: {
      'line-color': ['case', ['get', 'selected'], '#ffffff', 'rgba(20,30,36,.7)'],
      'line-width': ['case', ['get', 'selected'], 4, 1.2],
    },
  }, beforeLayer);

  const entryFor = (id) => {
    for (const { bulletins } of services.values()) {
      const entry = bulletins?.get(id);
      if (entry && !expired(entry.bulletin)) return entry;
    }
    return undefined;
  };
  const shapes = () => [...services.values()].flatMap((service) => service.shapes ?? []);
  const regionAt = ({ lng, lat }) => shapes().find(({ geometry }) => contains(geometry, [lng, lat]))?.properties.id;

  function selectAt(lngLat) {
    const region = regionAt(lngLat);
    if (region) [selected, selectedAt] = [region, lngLat];
    return region;
  }
  // Ist die gewählte Stelle aus dem Bild geschoben, gilt der Bericht für die neue Kartenmitte.
  // Sonst läse man den Bericht einer Region, die gar nicht mehr zu sehen ist.
  function followMap() {
    if (!selectedAt || map.getBounds().contains(selectedAt)) return;
    if (!selectAt(map.getCenter())) selected = selectedAt = undefined;
  }

  // Alles, was hazard.js zum Einfärben der Hänge braucht. Regionen ohne gültigen Bericht fehlen.
  function conditions() {
    const known = shapes().flatMap(({ geometry, properties: { id } }) => {
      const entry = entryFor(id);
      return entry ? [{ id, geometry, bulletin: entry.bulletin }] : [];
    });
    return {
      key: known.map(({ id, bulletin }) => `${id} ${bulletin.bulletinID} ${bulletin.publicationTime}`).join('|'),
      conditions: known.map(({ geometry, bulletin: { dangerRatings = [], avalancheProblems = [] } }) => ({
        geometry,
        ratings: dangerRatings.map(({ mainValue, elevation }) => ({ level: levelOf(mainValue)[0], elevation })),
        problems: avalancheProblems.map(({ problemType, aspects, elevation }) => ({ problemType, aspects, elevation })),
      })),
    };
  }

  function draw() {
    onChange(conditions());
    map.getSource('lawine').setData({
      type: 'FeatureCollection',
      features: shapes().map(({ geometry, properties: { id } }) => {
        const entry = entryFor(id);
        return {
          type: 'Feature',
          geometry,
          properties: { color: (entry ? highest(entry.bulletin) : NO_LEVEL)[2], selected: id === selected },
        };
      }),
    });

    const entry = selected && entryFor(selected);
    const key = entry && `${selected} ${entry.bulletin.bulletinID} ${entry.bulletin.publicationTime}`;
    if (key !== shown || !entry) {
      content.replaceChildren(...(entry ? report(entry, selected) : []));
      if (key !== shown) content.closest('.sheet').scrollTop = 0;
      shown = key;
    }
    const failed = [...services.values()].some((service) => service.failed);
    status.textContent = entry ? 'Tipp auf eine Region, um ihren Bericht zu lesen.'
      : loading.size ? 'Berichte werden geladen …'
        : failed ? 'Die Lawinenberichte sind gerade nicht erreichbar.'
          : map.getZoom() < MIN_ZOOM ? 'Zoom näher heran, um die Berichte zu sehen.'
            : selected ? 'Für diese Region gibt es gerade keinen gültigen Bericht.'
              : 'Tipp auf eine farbige Region. Hier in der Mitte gibt es keinen Bericht.';
  }

  async function loadService(region) {
    loading.add(region);
    const known = services.get(region);
    try {
      const [regionShapes, bulletins] = await Promise.all([known?.shapes ?? fetchShapes(region), fetchBulletins(region)]);
      services.set(region, { time: Date.now(), shapes: regionShapes, bulletins });
    } catch {
      services.set(region, { ...known, time: Date.now() - FRESH_MS + 60000, failed: true }); // in 1 min nochmal
    }
    loading.delete(region);
    if (!enabled) return;
    if (!selected) selectAt(map.getCenter());
    draw();
  }

  const stale = (region) => {
    const { time = 0, bulletins } = services.get(region) ?? {};
    const valid = bulletins && [...bulletins.values()].some(({ bulletin }) => !expired(bulletin));
    return Date.now() - time > (bulletins && !valid ? RETRY_MS : FRESH_MS);
  };

  function loadVisible() {
    if (!enabled) return;
    followMap();
    if (!selected) selectAt(map.getCenter());
    if (map.getZoom() >= MIN_ZOOM) {
      const { lng, lat } = map.getCenter();
      const reach = Math.max(0.15, 250 / 2 ** map.getZoom()); // Grad; ungefähr der sichtbare Ausschnitt
      for (const [region, [west, south, east, north]] of Object.entries(SERVICES)) {
        const near = lng + reach > west && lng - reach < east && lat + reach > south && lat - reach < north;
        if (near && stale(region) && !loading.has(region)) loadService(region);
      }
    }
    draw();
  }
  map.on('moveend', loadVisible);
  setInterval(loadVisible, 5 * 60 * 1000); // abgelaufene Berichte verschwinden auch ohne Bewegung
  // Wieder hervorgeholt: Das Handy hält die Uhr an, solange die Karte im Hintergrund liegt.
  document.addEventListener('visibilitychange', () => { if (!document.hidden) loadVisible(); });
  addEventListener('pageshow', loadVisible);
  map.on('click', ({ lngLat }) => {
    if (!enabled || !selectable) return;
    selectAt(lngLat);
    draw();
  });

  return {
    // open: Fenster ist ausgeklappt, dann wählt ein Tipp auf die Karte die Region.
    // strength: Deckkraft der Regionen, damit sich nicht zwei Farbskalen mischen
    setEnabled(on, open, strength) {
      map.setPaintProperty('lawine-flaeche', 'fill-opacity', strength);
      selectable = open;
      if (on === enabled) return;
      enabled = on;
      for (const id of ['lawine-flaeche', 'lawine-rand']) map.setLayoutProperty(id, 'visibility', on ? 'visible' : 'none');
      if (on) { selected = selectedAt = undefined; loadVisible(); }
    },
  };
}
