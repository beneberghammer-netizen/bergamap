// Wettersymbole für die Karte, gezeichnet in doppelter Auflösung. Die Nummern sind die
// Wettercodes der WMO, wie Open-Meteo sie liefert.
const [WIDTH, HEIGHT] = [52, 44];
const EDGE = 'rgba(15,28,38,.8)'; // dunkler Rand, damit es auf Schnee und heller Topo-Karte lesbar ist
const SUN = '#ffd23f';
const MOON = '#e8edf5';
const CLOUD = '#f4f7f9';
const GREY = '#b9c5cd';

function shape(ctx, fill, draw) {
  ctx.beginPath();
  draw();
  ctx.lineWidth = 4;
  ctx.lineJoin = 'round';
  ctx.strokeStyle = EDGE;
  ctx.stroke();
  ctx.fillStyle = fill;
  ctx.fill();
}
function strokes(ctx, color, width, lines) {
  for (const [style, size] of [[EDGE, width + 3.5], [color, width]]) {
    ctx.strokeStyle = style;
    ctx.lineWidth = size;
    ctx.lineCap = ctx.lineJoin = 'round';
    ctx.beginPath();
    for (const [start, ...rest] of lines) {
      ctx.moveTo(...start);
      for (const point of rest) ctx.lineTo(...point);
    }
    ctx.stroke();
  }
}
const sun = (ctx, x, y, r) => {
  strokes(ctx, SUN, 3, Array.from({ length: 8 }, (_, i) => {
    const [c, s] = [Math.cos((i * Math.PI) / 4), Math.sin((i * Math.PI) / 4)];
    return [[x + c * r * 1.45, y + s * r * 1.45], [x + c * r * 1.8, y + s * r * 1.8]];
  }));
  shape(ctx, SUN, () => ctx.arc(x, y, r, 0, 2 * Math.PI));
};
const moon = (ctx, x, y, r) => shape(ctx, MOON, () => {
  ctx.arc(x, y, r, 0.15 * Math.PI, 1.35 * Math.PI);
  ctx.quadraticCurveTo(x - r * 0.35, y + r * 0.45, x + r * 0.89, y + r * 0.45);
});
const cloud = (ctx, y, fill) => shape(ctx, fill, () => {
  ctx.moveTo(13, y);
  ctx.arc(13, y - 8, 8, Math.PI / 2, 1.4 * Math.PI);
  ctx.arc(24, y - 14, 11, 1.05 * Math.PI, 1.85 * Math.PI);
  ctx.arc(38, y - 8, 8, 1.45 * Math.PI, Math.PI / 2);
  ctx.closePath();
});

const DRAWINGS = {
  sonne: (ctx) => sun(ctx, 26, 22, 10),
  mond: (ctx) => moon(ctx, 26, 21, 14),
  'wolkig-tag': (ctx) => { sun(ctx, 35, 15, 8); cloud(ctx, 40, CLOUD); },
  'wolkig-nacht': (ctx) => { moon(ctx, 37, 13, 10); cloud(ctx, 40, CLOUD); },
  wolken: (ctx) => cloud(ctx, 35, GREY),
  nebel: (ctx) => strokes(ctx, CLOUD, 4, [[[10, 11], [42, 11]], [[6, 22], [38, 22]], [[12, 33], [46, 33]]]),
  regen: (ctx) => {
    strokes(ctx, '#5bb8ff', 3.5, [16, 26, 36].map((x) => [[x, 33], [x - 3, 40]]));
    cloud(ctx, 28, GREY);
  },
  schnee: (ctx) => {
    for (const [x, y] of [[14, 36], [26, 39], [38, 36]]) shape(ctx, '#fff', () => ctx.arc(x, y, 2.8, 0, 2 * Math.PI));
    cloud(ctx, 28, GREY);
  },
  gewitter: (ctx) => {
    cloud(ctx, 28, '#8d9ba6');
    shape(ctx, SUN, () => {
      for (const [x, y] of [[28, 20], [19, 32], [25, 32], [22, 42], [34, 28], [27, 28]]) ctx.lineTo(x, y);
      ctx.closePath();
    });
  },
};
const PREFIX = 'wetter-';
export const NO_WEATHER = `${PREFIX}leer`;

export function addWeatherImages(map) {
  for (const [name, draw] of Object.entries(DRAWINGS)) {
    const ctx = new OffscreenCanvas(WIDTH, HEIGHT).getContext('2d');
    draw(ctx);
    map.addImage(PREFIX + name, ctx.getImageData(0, 0, WIDTH, HEIGHT), { pixelRatio: 2 });
  }
  map.addImage(NO_WEATHER, { width: 1, height: 1, data: new Uint8Array(4) });
}

export function weatherImage(code, isDay, temperature) {
  let name;
  if (code == null) return NO_WEATHER;
  if (code <= 1) name = isDay ? 'sonne' : 'mond';
  else if (code === 2) name = isDay ? 'wolkig-tag' : 'wolkig-nacht';
  else if (code === 3) name = 'wolken';
  else if (code <= 48) name = 'nebel';
  else if (code >= 95) name = 'gewitter';
  else {
    const snow = (code >= 71 && code <= 77) || code === 85 || code === 86;
    const freezingRain = [56, 57, 66, 67].includes(code);
    // Der Code gilt für ein ganzes Rasterfeld. Am Gipfel schneit es, während es im Tal regnet:
    // deshalb nach der Temperatur auf der echten Höhe entscheiden.
    if (freezingRain) name = 'regen';
    else if (snow) name = temperature >= 3 ? 'regen' : 'schnee';
    else name = temperature <= 0 ? 'schnee' : 'regen';
  }
  return PREFIX + name;
}
