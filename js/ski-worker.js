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

    // Ein Stück Spur gehört oft zu mehreren Touren.
    const routesOf = new Map();
    for (const { properties: { segments: ids, start, stop, name, mdiff } } of routes.features) {
      for (const id of new Set((ids ?? '').split(',').map(Number))) {
        if (!routesOf.has(id)) routesOf.set(id, []);
        routesOf.get(id).push([start, stop, name, mdiff]);
      }
    }

    const { forward } = proj4(AUSTRIA, 'WGS84');
    const round = (degrees) => Math.round(degrees * 1e6) / 1e6; // rund 10 cm
    const features = segments.features
      .filter(({ properties, geometry }) => geometry && routesOf.has(Number(properties.id)))
      .map(({ properties, geometry }) => ({
        type: 'Feature',
        properties: { routes: JSON.stringify(routesOf.get(Number(properties.id))) },
        geometry: {
          type: 'LineString',
          coordinates: geometry.coordinates.map(([x, y]) => forward([x, y]).map(round)),
        },
      }));
    postMessage({ blob: new Blob([JSON.stringify({ type: 'FeatureCollection', features })], { type: 'application/json' }) });
  } catch (error) {
    postMessage({ error: String(error) });
  }
};
