// Der Kartendienst lässt Wege, Hütten und Parkplätze beim Rauszoomen weg, dann sieht man nur Bruchstücke.
// Vollständig sind sie erst in Zoomstufe 14. Für weiter draußen werden deshalb die
// Kacheln der Stufe 14 geholt und ihr Inhalt zu einer größeren Kachel zusammengesetzt.
// Aufbau der Kacheln: Mapbox Vector Tile 2, also Protobuf mit einer Liste von Ebenen.

const PLANET_URL = 'https://tiles.openfreemap.org/planet';
// Ebene → gewünschte Unterklassen, null: alle
const LAYERS = { transportation: null, poi: ['parking', 'alpine_hut', 'wilderness_hut'] };
export const FULL_ZOOM = 14;
export const EXTENT = 4096;

function readVarint(bytes, at) {
  let value = 0;
  for (let factor = 1; ; factor *= 128) {
    const byte = bytes[at++];
    value += (byte & 127) * factor;
    if (byte < 128) return [value, at];
  }
}
function varint(value) {
  const out = [];
  for (; value > 127; value = Math.floor(value / 128)) out.push((value % 128) + 128);
  out.push(value);
  return out;
}
const unzigzag = (n) => (n % 2 ? -(n + 1) / 2 : n / 2);
const zigzag = (n) => (n < 0 ? -2 * n - 1 : 2 * n);

// Liefert [Feldnummer, Inhalt]. Inhalt ist eine Zahl oder ein Ausschnitt der Bytes.
function* fields(bytes) {
  for (let at = 0; at < bytes.length;) {
    let key, value;
    [key, at] = readVarint(bytes, at);
    const type = key & 7;
    if (type === 0) [value, at] = readVarint(bytes, at);
    else {
      let length = type === 5 ? 4 : 8;
      if (type === 2) [length, at] = readVarint(bytes, at);
      value = bytes.subarray(at, at += length);
    }
    yield [key >> 3, value];
  }
}

function join(parts) {
  const out = new Uint8Array(parts.reduce((sum, { length }) => sum + length, 0));
  let at = 0;
  for (const part of parts) { out.set(part, at); at += part.length; }
  return out;
}
const field = (number, bytes) => join([varint(number * 8 + 2), varint(bytes.length), bytes]);
const numberField = (number, value) => [...varint(number * 8), ...varint(value)];

// Linien stehen als Schritte vom letzten Punkt. Nur der allererste muss verschoben werden.
function moved(geometry, dx, dy) {
  let at, command, x, y;
  [command, at] = readVarint(geometry, 0);
  [x, at] = readVarint(geometry, at);
  [y, at] = readVarint(geometry, at);
  return join([varint(command), varint(zigzag(unzigzag(x) + dx)), varint(zigzag(unzigzag(y) + dy)), geometry.subarray(at)]);
}

// Nummern der Eigenschaften eines Eintrags: abwechselnd Name und Wert
function readTags(bytes) {
  const tags = [];
  for (let at = 0, index; at < bytes.length;) {
    [index, at] = readVarint(bytes, at);
    tags.push(index);
  }
  return tags;
}

const decoder = new TextDecoder();

function mergeLayer(children, size, layerName, subclasses) {
  const keys = [];
  const values = [];
  const features = [];
  for (const { bytes, column, row } of children) {
    for (const [number, layer] of fields(bytes)) {
      if (number !== 3) continue;
      const parts = [...fields(layer)];
      if (decoder.decode(parts.find(([n]) => n === 1)[1]) !== layerName) continue;
      const ownKeys = parts.filter(([n]) => n === 3).map(([, content]) => content);
      const ownValues = parts.filter(([n]) => n === 4).map(([, content]) => content);
      const [firstKey, firstValue] = [keys.length, values.length];
      keys.push(...ownKeys.map((content) => field(3, content)));
      values.push(...ownValues.map((content) => field(4, content)));

      const subclass = ownKeys.findIndex((key) => decoder.decode(key) === 'subclass');
      const wanted = new Set(subclasses && ownValues.flatMap((value, index) => {
        const [type, text] = fields(value).next().value;
        return type === 1 && subclasses.includes(decoder.decode(text)) ? [index] : [];
      }));
      for (const [n, content] of parts) {
        if (n !== 2) continue;
        const feature = [...fields(content)];
        const tags = readTags(feature.find(([part]) => part === 2)?.[1] ?? []);
        if (subclasses && !tags.some((tag, i) => i % 2 && tags[i - 1] === subclass && wanted.has(tag))) continue;
        features.push(field(2, join(feature.flatMap(([part, data]) => {
          if (part === 2) return [field(2, tags.flatMap((tag, i) => varint(tag + (i % 2 ? firstValue : firstKey))))];
          if (part === 3) return [numberField(3, data)];
          if (part === 4) return [field(4, moved(data, column * EXTENT, row * EXTENT))];
          return [];
        }))));
      }
    }
  }
  if (!features.length) return new Uint8Array();
  return field(3, join([
    numberField(15, 2), field(1, new TextEncoder().encode(layerName)),
    ...features, ...keys, ...values, numberField(5, EXTENT * size),
  ]));
}

let template; // Adresse mit dem aktuellen Datum, einmal pro Besuch
const tileTemplate = () => (template ??= fetch(PLANET_URL)
  .then((response) => response.json()).then(({ tiles }) => tiles[0])
  .catch((error) => { template = undefined; throw error; }));

// Kachel der Stufe 14, oder null, wo es keine gibt: etwa unterwegs außerhalb des Gespeicherten
async function fullTile(x, y, signal) {
  const address = await tileTemplate();
  const response = await fetch(
    address.replace('{z}', FULL_ZOOM).replace('{x}', x).replace('{y}', y), { signal },
  );
  return response.ok ? new Uint8Array(await response.arrayBuffer()) : null;
}

export async function pathTile({ url }, { signal }) {
  const [z, x, y] = url.match(/\d+/g).map(Number);
  const size = 2 ** (FULL_ZOOM - z);
  const children = await Promise.all(Array.from({ length: size * size }, async (_, i) => {
    const [column, row] = [i % size, Math.floor(i / size)];
    return { bytes: await fullTile(x * size + column, y * size + row, signal), column, row };
  }));
  const found = children.filter(({ bytes }) => bytes);
  if (!found.length) throw new Error('Wege nicht erreichbar');
  return { data: join(Object.entries(LAYERS).map(([name, only]) => mergeLayer(found, size, name, only))).buffer };
}

// Alle Wege einer Kachel der Stufe 14 als [{ properties, lines: [[[x, y], …], …] }] in
// Kachelpunkten von 0 bis EXTENT, mit etwas Überstand am Rand. Für die Routenberechnung.
export async function readPaths(x, y, signal) {
  const bytes = await fullTile(x, y, signal);
  if (!bytes) return null;
  const paths = [];
  for (const [number, layer] of fields(bytes)) {
    if (number !== 3) continue;
    const parts = [...fields(layer)];
    if (decoder.decode(parts.find(([n]) => n === 1)[1]) !== 'transportation') continue;
    const keys = parts.filter(([n]) => n === 3).map(([, content]) => decoder.decode(content));
    const values = parts.filter(([n]) => n === 4).map(([, content]) => {
      const [type, value] = fields(content).next().value;
      return type === 1 ? decoder.decode(value) : value;
    });
    for (const [n, content] of parts) {
      if (n !== 2) continue;
      const feature = new Map(fields(content));
      if (feature.get(3) !== 2) continue; // nur Linien
      const properties = {};
      const tags = readTags(feature.get(2) ?? []);
      for (let i = 0; i < tags.length; i += 2) properties[keys[tags[i]]] = values[tags[i + 1]];
      const steps = readTags(feature.get(4));
      const lines = [];
      for (let i = 0, px = 0, py = 0; i < steps.length;) {
        const [command, count] = [steps[i] & 7, steps[i] >> 3];
        i++;
        for (let c = 0; c < count && command !== 7; c++, i += 2) {
          px += unzigzag(steps[i]);
          py += unzigzag(steps[i + 1]);
          if (command === 1) lines.push([]);
          lines.at(-1).push([px, py]);
        }
      }
      paths.push({ properties, lines });
    }
  }
  return paths;
}
