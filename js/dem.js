// Höhendaten laden und abfragen. Grundlage für Hangneigung und Tourenplaner.
import { DEM_URL } from './sources.js';

export const SIZE = 512;
const MIN_ZOOM = 10;
const QUERY_ZOOM = 14; // etwa 3 m pro Bildpunkt
const SLOPE_BASELINE_M = 10; // Messstrecke; kürzer = zappelig durch Felsblöcke und Rauschen

function decode(bitmap) {
  const ctx = new OffscreenCanvas(SIZE, SIZE).getContext('2d', { willReadFrequently: true });
  ctx.drawImage(bitmap, 0, 0);
  const { data } = ctx.getImageData(0, 0, SIZE, SIZE);
  const heights = new Float32Array(SIZE * SIZE);
  for (let i = 0, p = 0; i < heights.length; i++, p += 4) {
    heights[i] = data[p] * 256 + data[p + 1] + data[p + 2] / 256 - 32768;
  }
  return heights;
}

// Nicht überall gibt es die feinste Stufe (404), offline fehlt sie auch mal (504). Liefert dann die nächstgröbere samt ihrer Position.
export async function loadHeights(z, x, y, signal) {
  const response = await fetch(DEM_URL.replace('{z}', z).replace('{x}', x).replace('{y}', y), { signal });
  if ([404, 504].includes(response.status) && z > MIN_ZOOM) return loadHeights(z - 1, x >> 1, y >> 1, signal);
  if (!response.ok) throw new Error(`Höhenkachel ${response.status}`);
  const bitmap = await createImageBitmap(await response.blob(), {
    colorSpaceConversion: 'none',
    premultiplyAlpha: 'none',
  });
  return { heights: decode(bitmap), z, x, y };
}

// Breite eines Pixels in Metern; in Mercator hängt sie vom Breitengrad ab.
export function metresPerPixel(z, y) {
  const latitude = Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 0.5)) / 2 ** z)));
  return (40075016.686 * Math.cos(latitude)) / (2 ** z * SIZE);
}

export const slopeRadius = (metres) => Math.max(1, Math.round(SLOPE_BASELINE_M / 2 / metres));

const tiles = new Map();
function cachedTile(x, y) {
  const key = `${x}/${y}`;
  let tile = tiles.get(key);
  if (!tile) {
    tile = loadHeights(QUERY_ZOOM, x, y);
    tile.catch(() => tiles.delete(key));
    if (tiles.size >= 40) tiles.delete(tiles.keys().next().value); // je Kachel etwa 1 MB
    tiles.set(key, tile);
  }
  return tile;
}

// Höhe in Metern, Hangneigung in Grad und Hangrichtung (0 = Nord, 90 = Ost) an einem Ort
export async function terrainAt(lngLat) {
  const { x: worldX, y: worldY } = maplibregl.MercatorCoordinate.fromLngLat(lngLat);
  const count = 2 ** QUERY_ZOOM;
  const tile = await cachedTile(Math.floor(worldX * count), Math.floor(worldY * count));
  const scale = 2 ** tile.z;
  const px = (worldX * scale - tile.x) * SIZE - 0.5;
  const py = (worldY * scale - tile.y) * SIZE - 0.5;
  const clamp = (v) => Math.min(SIZE - 1, Math.max(0, v));
  const at = (col, row) => tile.heights[clamp(row) * SIZE + clamp(col)];

  const [col, row] = [Math.floor(px), Math.floor(py)];
  const [fx, fy] = [px - col, py - row];
  const elevation =
    (at(col, row) * (1 - fx) + at(col + 1, row) * fx) * (1 - fy) +
    (at(col, row + 1) * (1 - fx) + at(col + 1, row + 1) * fx) * fy;

  const metres = metresPerPixel(tile.z, tile.y);
  const r = slopeRadius(metres);
  const [c, w] = [clamp(Math.round(px)), clamp(Math.round(py))];
  const [left, right, up, down] = [clamp(c - r), clamp(c + r), clamp(w - r), clamp(w + r)];
  const dx = (at(right, w) - at(left, w)) / ((right - left) * metres);
  const dy = (at(c, down) - at(c, up)) / ((down - up) * metres);
  return {
    elevation,
    slope: (Math.atan(Math.hypot(dx, dy)) * 180) / Math.PI,
    azimuth: ((Math.atan2(-dx, dy) * 180) / Math.PI + 360) % 360, // dorthin fällt der Hang ab
  };
}
