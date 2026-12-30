// Kamera in der 3D-Ansicht: springt nicht und fährt nicht in den Berg.
//
// Springen: MapLibre misst den Abstand der Kamera ab der Geländehöhe in der Bildmitte. Ändert sich
// diese Höhe, weil die Mitte woanders liegt oder genauere Höhendaten ankommen, springt sonst das
// ganze Bild hoch oder runter. Hier bleibt stattdessen die Kamera stehen, und Mitte, Zoom und Höhe
// werden passend zu dem Punkt neu berechnet, auf den sie gerade schaut.
// Dafür muss die Karte mit centerClampedToGround: false angelegt sein.
//
// Berg: MapLibres eigener Schutz greift in der Kugelansicht nicht. Im Berg ist das Bild weiß, und es
// wird so viel geladen, dass ein iPhone die Seite neu startet. Deshalb hält blockTerrain vorher an.
const EARTH_M = 40075016.686;
const MIN_ZOOM = 9; // weiter draußen spielt die Geländehöhe keine Rolle
const STEPS = 160;
const TOLERANCE_M = 1;
const CLEARANCE_M = 15; // so hoch bleibt die Kamera mindestens über dem Boden
const AHEAD_M = 40; // und so weit vor ihr darf keine Wand sein

const cosLat = ({ lat }) => Math.cos((lat * Math.PI) / 180);

// Punkte auf dem Blickstrahl: `along(Meter ab der Kamera)`
function viewRay({ center, elevation, cameraToCenterDistance, worldSize, pitch, bearing }) {
  const [tilt, turn] = [(pitch * Math.PI) / 180, (bearing * Math.PI) / 180];
  const distance = (cameraToCenterDistance * EARTH_M * cosLat(center)) / worldSize;
  const from = maplibregl.MercatorCoordinate.fromLngLat(center);
  const unit = from.meterInMercatorCoordinateUnits();
  const along = (length) => {
    const ahead = (length - distance) * Math.sin(tilt) * unit;
    return {
      height: elevation + (distance - length) * Math.cos(tilt),
      lngLat: new maplibregl.MercatorCoordinate(from.x + ahead * Math.sin(turn), from.y - ahead * Math.cos(turn)).toLngLat(),
    };
  };
  return { distance, along };
}

export function setupCamera(map, demSource) {
  // Nach Suche oder Start zählt der Ort in der Bildmitte, bis alles geladen ist. Danach zählt die ruhige Kamera.
  let placed = false;
  let busy = false;
  let flying = false; // Flug der Karte selbst, zum Beispiel nach einer Suche
  let lastCenter = map.getCenter();

  // 0 liefert MapLibre auch, wenn für den Ort noch keine Höhendaten da sind.
  const heightAt = (lngLat) => map.terrain.getElevationForLngLatZoom(lngLat, map.transform.tileZoom) || null;
  // Meter über dem Boden, null = unbekannt
  const above = ({ lngLat, height }) => {
    const ground = heightAt(lngLat);
    return ground === null ? null : height - ground;
  };

  function move(options) {
    busy = true;
    map.jumpTo(options);
    busy = false;
  }

  // ---- Nicht in den Berg ----

  // Spielraum in Metern; unter 0 ist die Kamera zu nah am Gelände
  function room(view) {
    if (view.zoom < MIN_ZOOM) return Infinity;
    const { along } = viewRay(view);
    return Math.min((above(along(0)) ?? Infinity) - CLEARANCE_M, above(along(AHEAD_M)) ?? Infinity);
  }
  const snapshot = ({ center, zoom, elevation, pitch, bearing, cameraToCenterDistance, worldSize }) =>
    ({ center, zoom, elevation, pitch, bearing, cameraToCenterDistance, worldSize });

  // Steiler von oben schauen, bis die Kamera frei ist
  function lifted(view) {
    let { pitch } = view;
    while (pitch > 0 && room({ ...view, pitch }) < 0) pitch = Math.max(0, pitch - 1);
    return { pitch };
  }

  // MapLibre fragt das vor jeder Kamerabewegung und übernimmt die zurückgegebenen Werte.
  function blockTerrain(next) {
    if (busy || !map.terrain) return {};
    if (flying && !placed) return {}; // 3D gerade eingeschaltet, die Höhe stimmt erst gleich
    const wanted = snapshot(next);
    const space = room(wanted);
    if (space >= 0) return {};
    const now = snapshot(map.transform);
    if (space >= room(now)) return {}; // schon zu nah, aber es geht wieder hinaus
    const { distance } = viewRay(now);
    const shift = now.center.distanceTo(wanted.center);
    const turningOnly = shift < 0.01 && Math.abs(now.zoom - wanted.zoom) < 1e-6;
    if (flying || turningOnly || shift > 2 * distance) return lifted(wanted);
    // Zoomen oder Schieben gegen eine Wand: stehen bleiben. MapLibre merkt sich sonst den
    // gewünschten Ort, und man müsste ihn beim Zurückgehen erst wieder abarbeiten.
    delete map._requestedCameraState;
    const { center, zoom, elevation, pitch, bearing } = now;
    return { center, zoom, elevation, pitch, bearing };
  }
  map.transformCameraUpdate = blockTerrain;

  // ---- Nicht springen ----

  function settle() {
    if (busy || !map.terrain || map.isMoving() || map.getZoom() < MIN_ZOOM) return;
    const { center, zoom, elevation } = map.transform;
    const ground = heightAt(center);
    if (ground === null) return;
    if (Math.abs(ground - elevation) < TOLERANCE_M) return;
    if (!placed) {
      move({ center, zoom, elevation: ground });
      return;
    }

    // Den Blickstrahl entlanggehen, bis er ins Gelände trifft, dann genauer eingrenzen
    const { distance, along } = viewRay(map.transform);
    let near = distance * 0.02;
    let far = null;
    for (let i = 1; i <= STEPS && far === null; i++) {
      const length = distance * 0.02 * 150 ** (i / STEPS); // von ganz nah bis zum dreifachen Abstand
      const gap = above(along(length));
      if (gap === null) return; // Daten fehlen noch, später noch einmal
      if (i === 1 && gap <= 0) { // Kamera steckt schon im Berg: anheben statt noch näher heran
        move({ center, zoom, elevation: ground });
        return;
      }
      if (gap <= 0) far = length;
      else near = length;
    }
    if (far === null) return;
    for (let i = 0; i < 12; i++) {
      const middle = (near + far) / 2;
      if (above(along(middle)) > 0) near = middle;
      else far = middle;
    }
    const target = along(far);
    // Gleicher Kameraabstand in Metern; der Maßstab hängt auch leicht vom Breitengrad ab
    const latitude = Math.log2(cosLat(target.lngLat) / cosLat(center));
    move({ center: target.lngLat, zoom: zoom + Math.log2(distance / far) + latitude, elevation: target.height });
  }

  map.on('movestart', ({ originalEvent }) => {
    if (busy) return;
    flying = !originalEvent;
    if (originalEvent) placed = true;
  });
  map.on('moveend', ({ originalEvent }) => {
    if (busy) return;
    flying = false;
    const center = map.getCenter();
    const elsewhere = !originalEvent && center.distanceTo(lastCenter) > 1000;
    lastCenter = center;
    if (elsewhere) placed = false;
    settle();
  });
  map.on('terrain', () => {
    placed = false;
    if (!map.terrain) move({ elevation: 0 }); // die flache Karte liegt auf Höhe 0
  });
  map.on('sourcedata', ({ sourceId, tile }) => { if (tile && sourceId === demSource) settle(); });
  map.on('idle', () => {
    settle();
    placed = true;
    // Genauere Höhendaten können den Boden bis über die Kamera heben
    if (map.terrain && room(map.transform) < -CLEARANCE_M) map.easeTo({ ...lifted(snapshot(map.transform)), duration: 300 });
  });
}
