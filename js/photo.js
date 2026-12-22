// Luftbilder mehrerer Länder übereinanderlegen.
// Manche Dienste liefern außerhalb ihrer Grenze weiße Flächen. Das Protokoll `ohne-weiss://`
// macht sie durchsichtig, damit das Nachbarland darunter sichtbar bleibt.

const WHITE = 250;
const isWhite = (data, i) => data[i] >= WHITE && data[i + 1] >= WHITE && data[i + 2] >= WHITE;

// Füllt nur weiße Flächen, die am Kachelrand beginnen: Schnee mitten im Bild bleibt erhalten.
function clearWhiteFromEdges({ data, width, height }) {
  const stack = [];
  const visit = (x, y) => {
    if (x < 0 || y < 0 || x >= width || y >= height) return;
    const i = (y * width + x) * 4;
    if (data[i + 3] === 0 || !isWhite(data, i)) return;
    data[i + 3] = 0;
    stack.push(x, y);
  };
  for (let i = 0; i < width; i++) { visit(i, 0); visit(i, height - 1); }
  for (let i = 0; i < height; i++) { visit(0, i); visit(width - 1, i); }
  const found = stack.length > 0;
  while (stack.length) {
    const y = stack.pop();
    const x = stack.pop();
    visit(x + 1, y); visit(x - 1, y); visit(x, y + 1); visit(x, y - 1);
  }
  return found;
}

export function registerPhotoProtocol(maplibregl) {
  maplibregl.addProtocol('ohne-weiss', async ({ url }, { signal }) => {
    const response = await fetch(url.replace('ohne-weiss://', 'https://'), { signal });
    if (response.status === 404) return { data: await createImageBitmap(new ImageData(1, 1)) };
    if (!response.ok) throw new Error(`Luftbild ${response.status}`);

    const bitmap = await createImageBitmap(await response.blob());
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bitmap, 0, 0);
    const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
    return { data: clearWhiteFromEdges(image) ? await createImageBitmap(image) : bitmap };
  });
}
