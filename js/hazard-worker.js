// Berechnet die Kacheln der gefährdeten Hänge im Hintergrund, damit die Karte flüssig bleibt.
import { SIZE, loadHeights, metresPerPixel, slopeRadius } from './dem.js';
import { contains } from './avalanche.js';
import {
  BINS, BIN_M, SECTORS, REACHES, MAX_REACH, UNKNOWN, NONE, classify, hazardClasses, levelTable,
} from './hazard-rules.js';

const CELL = 16; // Region alle 16 Bildpunkte bestimmen, das genügt
let regions = [];

const pixelOf = [0];
for (const { value, color } of hazardClasses) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
  pixelOf[value] = ((255 << 24) | (b << 16) | (g << 8) | r) >>> 0;
}

const cache = new Map();
function heightTile(z, x, y) {
  const key = `${z}/${x}/${y}`;
  let tile = cache.get(key);
  if (!tile) {
    tile = loadHeights(z, x, y);
    tile.catch(() => cache.delete(key));
    if (cache.size >= 60) cache.delete(cache.keys().next().value); // je Kachel 1 MB
    cache.set(key, tile);
  }
  return tile;
}

// Höhe an einem Bildpunkt der gewünschten Kachel, auch wenn nur eine gröbere geladen ist
function reader(tile, z, x, y) {
  if (tile.z === z) return (col, row) => tile.heights[row * SIZE + col];
  const parts = 2 ** (z - tile.z);
  const at = (c, r) => tile.heights[Math.min(SIZE - 1, Math.max(0, r)) * SIZE + Math.min(SIZE - 1, Math.max(0, c))];
  return (col, row) => {
    const px = ((x % parts) * SIZE + col + 0.5) / parts - 0.5;
    const py = ((y % parts) * SIZE + row + 0.5) / parts - 0.5;
    const [c, r] = [Math.floor(px), Math.floor(py)];
    const [fx, fy] = [px - c, py - r];
    return (at(c, r) * (1 - fx) + at(c + 1, r) * fx) * (1 - fy) + (at(c, r + 1) * (1 - fx) + at(c + 1, r + 1) * fx) * fy;
  };
}

// Kachel mit Rand aus den Nachbarn, damit an den Kachelgrenzen keine Kanten entstehen
async function paddedHeights(z, x, y, pad) {
  const width = SIZE + 2 * pad;
  const heights = new Float32Array(width * width);
  const offsets = [-1, 0, 1];
  const middle = reader(await heightTile(z, x, y), z, x, y);
  await Promise.all(offsets.flatMap((dy) => offsets.map(async (dx) => {
    const own = dx === 0 && dy === 0;
    const read = own ? middle : await heightTile(z, x + dx, y + dy).then((t) => reader(t, z, x + dx, y + dy), () => null);
    const [fromCol, toCol] = [Math.max(0, pad + dx * SIZE), Math.min(width, pad + (dx + 1) * SIZE)];
    const [fromRow, toRow] = [Math.max(0, pad + dy * SIZE), Math.min(width, pad + (dy + 1) * SIZE)];
    const clamp = (v) => Math.min(SIZE - 1, Math.max(0, v));
    for (let row = fromRow; row < toRow; row++) {
      for (let col = fromCol; col < toCol; col++) {
        heights[row * width + col] = read
          ? read(col - pad - dx * SIZE, row - pad - dy * SIZE)
          : middle(clamp(col - pad), clamp(row - pad));
      }
    }
  })));
  return { heights, width };
}

// Größter Wert im Umkreis (Quadrat), erst waagrecht, dann senkrecht
function maxFilter(values, width, radius) {
  const pass = (source, step, line) => {
    const target = new Float32Array(source.length);
    const queue = new Int32Array(width);
    for (let l = 0; l < width; l++) {
      let [head, tail] = [0, 0];
      const at = (i) => source[l * line + i * step];
      for (let i = 0; i < width + radius; i++) {
        if (i < width) {
          while (tail > head && at(queue[tail - 1]) <= at(i)) tail--;
          queue[tail++] = i;
        }
        const centre = i - radius;
        if (centre < 0) continue;
        while (queue[head] < centre - radius) head++;
        target[l * line + centre * step] = at(queue[head]);
      }
    }
    return target;
  };
  return pass(pass(values, 1, width), width, 1);
}

const toLngLat = (z, px, py) => [
  (px / 2 ** z) * 360 - 180,
  (Math.atan(Math.sinh(Math.PI * (1 - (2 * py) / 2 ** z))) * 180) / Math.PI,
];

function regionGrid(z, x, y) {
  const [west, north] = toLngLat(z, x, y);
  const [east, south] = toLngLat(z, x + 1, y + 1);
  const near = regions.filter(({ box: [w, s, e, n] }) => w <= east && e >= west && s <= north && n >= south);
  const cells = SIZE / CELL;
  return Array.from({ length: cells * cells }, (_, i) => {
    const point = toLngLat(z, x + ((i % cells) + 0.5) / cells, y + (Math.floor(i / cells) + 0.5) / cells);
    return near.find(({ geometry }) => contains(geometry, point));
  });
}

async function paint(z, x, y) {
  const metres = metresPerPixel(z, y);
  const r = slopeRadius(metres);
  const pad = Math.ceil(MAX_REACH / metres) + r;
  const { heights, width } = await paddedHeights(z, x, y, pad);
  const slopes = new Float32Array(width * width);
  const sectors = new Uint8Array(width * width);
  for (let row = r; row < width - r; row++) {
    for (let col = r; col < width - r; col++) {
      const i = row * width + col;
      const dx = (heights[i + r] - heights[i - r]) / (2 * r * metres);
      const dy = (heights[i + r * width] - heights[i - r * width]) / (2 * r * metres);
      slopes[i] = (Math.atan(Math.sqrt(dx * dx + dy * dy)) * 180) / Math.PI;
      // Richtung, in die der Hang abfällt: 0 = Nord, im Uhrzeigersinn
      sectors[i] = Math.floor(((Math.atan2(-dx, dy) * 180) / Math.PI + 360) % 360 / 10) % SECTORS;
    }
  }
  const steepest = Object.fromEntries(REACHES.map((reach) => [reach, maxFilter(slopes, width, Math.round(reach / metres))]));

  const grid = regionGrid(z, x, y);
  const image = new ImageData(SIZE, SIZE);
  const pixels = new Uint32Array(image.data.buffer);
  const within = {};
  for (let row = 0; row < SIZE; row++) {
    for (let col = 0; col < SIZE; col++) {
      const i = (row + pad) * width + col + pad;
      const region = grid[Math.floor(row / CELL) * (SIZE / CELL) + Math.floor(col / CELL)];
      let hazard;
      if (region) {
        const bin = Math.min(BINS - 1, Math.max(0, Math.floor(heights[i] / BIN_M)));
        for (const reach of REACHES) within[reach] = steepest[reach][i];
        hazard = classify(region.table[bin * SECTORS + sectors[i]], slopes[i], within);
      } else hazard = slopes[i] >= 30 ? UNKNOWN : NONE;
      pixels[row * SIZE + col] = pixelOf[hazard];
    }
  }
  return createImageBitmap(image);
}

function boxOf(geometry) {
  const points = geometry.coordinates.flat(geometry.type === 'Polygon' ? 1 : 2);
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [lng, lat] of points) {
    box[0] = Math.min(box[0], lng); box[1] = Math.min(box[1], lat);
    box[2] = Math.max(box[2], lng); box[3] = Math.max(box[3], lat);
  }
  return box;
}

onmessage = async ({ data: { id, tile, conditions } }) => {
  if (conditions) {
    regions = conditions.map(({ geometry, ratings, problems }) => ({
      geometry, box: boxOf(geometry), table: levelTable(ratings, problems),
    }));
    return;
  }
  try {
    const image = await paint(...tile);
    postMessage({ id, image }, [image]);
  } catch (error) {
    postMessage({ id, error: String(error) });
  }
};
