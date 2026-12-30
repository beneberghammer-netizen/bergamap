// Rechnet die Skirouten im Hintergrund in Längen- und Breitengrade um, damit die Karte nicht stockt.
importScripts('https://unpkg.com/proj4@2.20.2/dist/proj4.js');

// EPSG:31287, MGI / Austria Lambert
const AUSTRIA = '+proj=lcc +lat_0=47.5 +lon_0=13.3333333333333 +lat_1=49 +lat_2=46 +x_0=400000 +y_0=400000'
  + ' +ellps=bessel +towgs84=577.326,90.129,463.919,5.137,1.474,5.297,2.4232 +units=m +no_defs';

onmessage = async ({ data: { segmentsUrl, routesUrl } }) => {
  try {
    const [segments, routes] = await Promise.all([segmentsUrl, routesUrl].map(async (url) => {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`Skirouten ${response.status}`);
      return response.json();
    }));

    // Ein Stück Spur gehört oft zu mehreren Touren. In der Karte steht nur deren Nummer.
    const routesOf = new Map();
    const tours = routes.features.map(({ properties: { segments: ids, start, stop, name, mdiff, msdd, type } }, index) => {
      const pieces = (ids ?? '').split(',').filter(Boolean).map(Number);
      for (const id of new Set(pieces)) {
        if (!routesOf.has(id)) routesOf.set(id, []);
        routesOf.get(id).push(index);
      }
      return { start, stop, name, grade: mdiff, depot: msdd, type, pieces };
    });

    // Zwei Touren mit gleichem Start, Ziel und Namen lassen sich nicht auseinanderhalten.
    const label = ({ start, stop, name }) => JSON.stringify([start, stop, name]);
    const seen = new Map();
    for (const tour of tours) seen.set(label(tour), (seen.get(label(tour)) ?? 0) + 1);
    for (const tour of tours) tour.twin = seen.get(label(tour)) > 1;

    const { forward } = proj4(AUSTRIA, 'WGS84');
    const round = (degrees) => Math.round(degrees * 1e6) / 1e6; // rund 10 cm
    const features = segments.features
      .filter(({ properties, geometry }) => geometry && routesOf.has(Number(properties.id)))
      .map(({ properties, geometry }) => ({
        type: 'Feature',
        properties: {
          id: Number(properties.id), caution: properties.caution, foot: properties.foot,
          routes: JSON.stringify(routesOf.get(Number(properties.id))),
        },
        geometry: {
          type: 'LineString',
          coordinates: geometry.coordinates.map(([x, y]) => forward([x, y]).map(round)),
        },
      }));
    // Verläufe für die Beschreibung, platzsparend als eine lange Zahlenreihe
    const lines = new Float32Array(features.reduce((sum, { geometry }) => sum + geometry.coordinates.length * 2, 0));
    const places = new Map(); // Stück -> [Anfang, Ende, Vorsicht, zu Fuß]
    let end = 0;
    for (const { properties: { id, caution, foot }, geometry } of features) {
      const begin = end;
      for (const point of geometry.coordinates) { lines.set(point, end); end += 2; }
      places.set(id, [begin, end, caution === 1, foot === 1]);
    }
    for (const { properties } of features) { delete properties.id; delete properties.caution; delete properties.foot; }
    postMessage({ tours, lines, places, blob: new Blob([JSON.stringify({ type: 'FeatureCollection', features })], { type: 'application/json' }) }, [lines.buffer]);
  } catch (error) {
    postMessage({ error: String(error) });
  }
};
