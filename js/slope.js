// Hangneigung, im Browser aus den Höhenkacheln berechnet.
import { SIZE, loadHeights, metresPerPixel, slopeRadius } from './dem.js';

// Übliche Stufen für Skitouren: gilt ab `from` Grad bis zur nächsten Stufe, darunter durchsichtig.
export const slopeClasses = [
  { from: 30, color: '#ffe100', label: '30–35°' },
  { from: 35, color: '#ff8c00', label: '35–40°' },
  { from: 40, color: '#e3203a', label: '40–45°' },
  { from: 45, color: '#7a0c20', label: 'über 45°' },
];

const steps = slopeClasses
  .map(({ from, color }) => {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
    // Ein Bildpunkt als eine Zahl (Reihenfolge im Speicher: rot, grün, blau, Deckkraft)
    return { tan: Math.tan((from * Math.PI) / 180), pixel: ((255 << 24) | (b << 16) | (g << 8) | r) >>> 0 };
  })
  .reverse();

function paintSlope(heights, z, y) {
  const image = new ImageData(SIZE, SIZE);
  const pixels = new Uint32Array(image.data.buffer);
  const metres = metresPerPixel(z, y);
  const r = slopeRadius(metres);

  for (let row = 0; row < SIZE; row++) {
    const up = Math.max(0, row - r);
    const down = Math.min(SIZE - 1, row + r);
    for (let col = 0; col < SIZE; col++) {
      const left = Math.max(0, col - r);
      const right = Math.min(SIZE - 1, col + r);
      const dx = (heights[row * SIZE + right] - heights[row * SIZE + left]) / ((right - left) * metres);
      const dy = (heights[down * SIZE + col] - heights[up * SIZE + col]) / ((down - up) * metres);
      const tan = Math.sqrt(dx * dx + dy * dy);
      for (const step of steps) {
        if (tan >= step.tan) { pixels[row * SIZE + col] = step.pixel; break; }
      }
    }
  }
  return createImageBitmap(image);
}

// Macht Adressen wie slope://13/4365/2860 für MapLibre ladbar.
export function registerSlope(maplibregl) {
  maplibregl.addProtocol('slope', async ({ url }, { signal }) => {
    const [z, x, y] = url.replace('slope://', '').split('/').map(Number);
    const tile = await loadHeights(z, x, y, signal);
    const image = await paintSlope(tile.heights, tile.z, tile.y);
    if (tile.z === z) return { data: image };
    // Gröbere Kachel: nur den passenden Ausschnitt vergrößern
    const parts = 2 ** (z - tile.z);
    const part = SIZE / parts;
    return {
      data: await createImageBitmap(image, (x % parts) * part, (y % parts) * part, part, part, {
        resizeWidth: SIZE, resizeHeight: SIZE, resizeQuality: 'pixelated',
      }),
    };
  });
}
