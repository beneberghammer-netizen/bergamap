// Trackpad-Gesten in der 3D-Ansicht:
//   zwei Finger links/rechts = drehen, zwei Finger hoch/runter = neigen, zusammenziehen = zoomen.
// In 2D verschiebt das Wischen die Karte. Ein Mausrad zoomt wie gewohnt.
// Touchscreens (iPhone) behandelt MapLibre selbst.

const ROTATE_PER_PIXEL = 0.25;
const TILT_PER_PIXEL = 0.15;
const TWIST_THRESHOLD = 6; // Grad; darunter gilt die Geste als reines Zoomen

// Trackpads melden feine Pixelwerte, Mausräder grobe Stufen.
const isTrackpad = (event) =>
  event.deltaMode === 0 && (event.deltaX !== 0 || event.wheelDeltaY === event.deltaY * -3);

// macOS sendet nach dem Loslassen weiter Wischereignisse, die gleichmäßig schwächer werden.
// Eine Kennzeichnung dafür gibt es im Browser nicht, also erkennen wir sie am Muster: Finger
// schwanken, Nachlauf nimmt nur ab. Liefert den Faktor (1 = Finger, gegen 0 = Nachlauf).
export function createMomentumFilter() {
  let last = 0;
  let lastTime = -Infinity;
  let falling = 0;
  return (size, time) => {
    if (time - lastTime > 100 || size > last * 1.05) falling = 0;
    else if (size < last) falling++;
    last = size;
    lastTime = time;
    return falling <= 3 ? 1 : 0.5 ** (falling - 3);
  };
}

export function setupTrackpad(map, is3d) {
  const container = map.getCanvasContainer();

  const momentum = createMomentumFilter();
  let quietUntil = 0; // nach dem Zoomen kurz nicht drehen, bis die Finger weg sind

  container.addEventListener('wheel', (event) => {
    if (event.ctrlKey) quietUntil = event.timeStamp + 250;
    if (event.ctrlKey || !isTrackpad(event)) return; // Zusammenziehen und Mausrad: MapLibre zoomt
    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.timeStamp < quietUntil) {
      quietUntil = event.timeStamp + 100;
      return;
    }
    const factor = momentum(Math.hypot(event.deltaX, event.deltaY), event.timeStamp);
    if (factor < 0.05) return;
    let deltaX = event.deltaX * factor;
    let deltaY = event.deltaY * factor;
    if (!is3d()) return map.panBy([deltaX, deltaY], { animate: false });

    // Kleine Abweichungen von der Hauptrichtung ignorieren
    if (Math.abs(deltaX) > 2 * Math.abs(deltaY)) deltaY = 0;
    else if (Math.abs(deltaY) > 2 * Math.abs(deltaX)) deltaX = 0;
    map.jumpTo({
      elevation: map.transform.elevation, // sonst springt die Höhe, sobald neue Daten da sind
      bearing: map.getBearing() - deltaX * ROTATE_PER_PIXEL,
      pitch: Math.min(map.getMaxPitch(), Math.max(0, map.getPitch() + deltaY * TILT_PER_PIXEL)),
    });
  }, { capture: true, passive: false });

  // Safari meldet Zusammenziehen und Drehen mit zwei Fingern als eigene Ereignisse.
  if (!('GestureEvent' in window) || navigator.maxTouchPoints > 0) return;
  let start;
  container.addEventListener('gesturestart', (event) => {
    event.preventDefault();
    start = { zoom: map.getZoom(), bearing: map.getBearing() };
  });
  container.addEventListener('gesturechange', (event) => {
    event.preventDefault();
    const twist = Math.sign(event.rotation) * Math.max(0, Math.abs(event.rotation) - TWIST_THRESHOLD);
    map.jumpTo({ elevation: map.transform.elevation, zoom: start.zoom + Math.log2(event.scale), bearing: start.bearing - twist });
  });
  container.addEventListener('gestureend', (event) => event.preventDefault());
}
