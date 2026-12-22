// Routen entlang der Wege, berechnet auf dem Gerät. Aus den Kartenkacheln entsteht ein Netz aus
// Punkten und Verbindungen, darin wird der günstigste Weg gesucht, danach bewusst andere.
import { EXTENT, FULL_ZOOM, readPaths } from './path-tiles.js';
import { loadHeights, SIZE } from './dem.js';

const MAX_TILES = 90; // etwa 15 × 15 km, darüber wird es am Handy zu viel
const HEIGHT_ZOOM = 12;
const WORLD = 2 ** FULL_ZOOM * EXTENT;
const SNAP = 3; // Kachelpunkte, gut 1 m: so nah beieinander ist es derselbe Ort
const CELL = 64;
const CLIMB = 6; // 1 Höhenmeter kostet so viel wie 6 m Strecke
const DESCENT = 1.5;
const MAX_ROUTES = 3;
const USED_AGAIN = 1.7; // schon Vorgeschlagenes wird teurer, damit die Suche ausweicht
const MAX_DETOUR = 1.8; // länger als das 1,8-Fache des besten Wegs ist kein sinnvoller Vorschlag
const MAX_SHARED = 0.7;

// Große Straßen nur, wenn es nicht anders geht
const ROAD_COST = { path: 1, track: 1, service: 1.1, minor: 1.2, tertiary: 1.6, secondary: 2.2, primary: 3 };

const toWorld = ([lng, lat]) => {
  const { x, y } = maplibregl.MercatorCoordinate.fromLngLat([lng, lat]);
  return [x * WORLD, y * WORLD];
};
const toLngLat = ([x, y]) => {
  const { lng, lat } = new maplibregl.MercatorCoordinate(x / WORLD, y / WORLD).toLngLat();
  return [Number(lng.toFixed(6)), Number(lat.toFixed(6))];
};

// Teil der Strecke a–b, der in der Kachel liegt. Der Überstand steht auch in der Nachbarkachel.
function clip([ax, ay], [bx, by]) {
  let [from, to] = [0, 1];
  for (const [start, delta] of [[ax, bx - ax], [ay, by - ay]]) {
    if (delta === 0) {
      if (start < 0 || start > EXTENT) return null;
      continue;
    }
    const [t1, t2] = [-start / delta, (EXTENT - start) / delta];
    from = Math.max(from, Math.min(t1, t2));
    to = Math.min(to, Math.max(t1, t2));
  }
  if (from >= to) return null;
  const at = (t) => [ax + (bx - ax) * t, ay + (by - ay) * t];
  return [at(from), at(to)];
}

class PathGraph {
  constructor(metres) {
    this.metres = metres; // Länge eines Kachelpunkts
    this.points = [];
    this.links = []; // je Punkt: [{ to, edge }]
    this.edges = []; // { a, b, length, factor }
    this.grid = new Map();
  }

  // Punkt an diesem Ort: ein vorhandener, wenn einer nah genug liegt
  node(x, y) {
    const [cx, cy] = [Math.floor(x / SNAP), Math.floor(y / SNAP)];
    for (let i = -1; i <= 1; i++) {
      for (let j = -1; j <= 1; j++) {
        const id = this.grid.get((cx + i) * 2 ** 26 + cy + j);
        if (id !== undefined && Math.hypot(this.points[id][0] - x, this.points[id][1] - y) <= SNAP) return id;
      }
    }
    const id = this.points.push([x, y]) - 1;
    this.links.push([]);
    this.grid.set(cx * 2 ** 26 + cy, id);
    return id;
  }

  connect(a, b, factor) {
    if (a === b || this.links[a].some(({ to }) => to === b)) return;
    const [[ax, ay], [bx, by]] = [this.points[a], this.points[b]];
    const edge = this.edges.push({ a, b, length: Math.hypot(ax - bx, ay - by) * this.metres, factor }) - 1;
    this.links[a].push({ to: b, edge });
    this.links[b].push({ to: a, edge });
  }

  // Strecken eintragen und dort teilen, wo ein anderer Weg kreuzt oder einmündet. In den
  // Kacheln fehlt an geraden Stellen oft der gemeinsame Punkt. Brücken und Tunnel kreuzen nicht.
  build(segments) {
    const cells = new Map();
    segments.forEach((segment, index) => {
      const [[ax, ay], [bx, by]] = segment.ends;
      segment.cuts = [0, 1];
      for (let i = Math.floor((Math.min(ax, bx) - SNAP) / CELL); i <= (Math.max(ax, bx) + SNAP) / CELL; i++) {
        for (let j = Math.floor((Math.min(ay, by) - SNAP) / CELL); j <= (Math.max(ay, by) + SNAP) / CELL; j++) {
          const key = i * 2 ** 26 + j;
          if (!cells.has(key)) cells.set(key, []);
          cells.get(key).push(index);
        }
      }
    });
    for (const members of cells.values()) {
      for (let i = 0; i < members.length; i++) {
        for (let j = i + 1; j < members.length; j++) this.cross(segments[members[i]], segments[members[j]]);
      }
    }
    for (const { ends: [[ax, ay], [bx, by]], cuts, factor } of segments) {
      const ids = cuts.sort((s, t) => s - t).map((t) => this.node(ax + (bx - ax) * t, ay + (by - ay) * t));
      for (let i = 1; i < ids.length; i++) this.connect(ids[i - 1], ids[i], factor);
    }
  }

  cross(first, second) {
    if (first.line === second.line) return;
    // Endpunkte, die auf dem anderen Weg liegen
    for (const [one, other] of [[first, second], [second, first]]) {
      const [[ax, ay], [bx, by]] = one.ends;
      const [dx, dy] = [bx - ax, by - ay];
      const square = dx * dx + dy * dy;
      if (!square) continue;
      for (const [x, y] of other.ends) {
        const t = ((x - ax) * dx + (y - ay) * dy) / square;
        if (t > 0 && t < 1 && Math.hypot(ax + dx * t - x, ay + dy * t - y) <= SNAP) one.cuts.push(t);
      }
    }
    if (first.bridge || second.bridge) return;
    const [[ax, ay], [bx, by]] = first.ends;
    const [[cx, cy], [dx, dy]] = second.ends;
    const cross = (bx - ax) * (dy - cy) - (by - ay) * (dx - cx);
    if (!cross) return;
    const t = ((cx - ax) * (dy - cy) - (cy - ay) * (dx - cx)) / cross;
    const u = ((cx - ax) * (by - ay) - (cy - ay) * (bx - ax)) / cross;
    if (t > 0 && t < 1 && u > 0 && u < 1) {
      first.cuts.push(t);
      second.cuts.push(u);
    }
  }

  // Zu jedem Punkt die Nummer des zusammenhängenden Netzes, in dem er liegt
  networks() {
    const network = new Int32Array(this.points.length).fill(-1);
    for (let first = 0; first < network.length; first++) {
      if (network[first] >= 0) continue;
      const open = [first];
      network[first] = first;
      while (open.length) {
        for (const { to } of this.links[open.pop()]) {
          if (network[to] < 0) { network[to] = first; open.push(to); }
        }
      }
    }
    return network;
  }

  // Start und Ziel auf die nächsten Wege setzen, und zwar auf solche, die zusammenhängen.
  attach(places) {
    const network = this.networks();
    const nearest = places.map(([x, y]) => {
      const found = new Map();
      for (const { a, b, factor } of this.edges) {
        const [[ax, ay], [bx, by]] = [this.points[a], this.points[b]];
        const square = (bx - ax) ** 2 + (by - ay) ** 2 || 1;
        const t = Math.min(1, Math.max(0, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / square));
        const place = [ax + (bx - ax) * t, ay + (by - ay) * t];
        const metres = Math.hypot(place[0] - x, place[1] - y) * this.metres;
        if (metres < (found.get(network[a])?.metres ?? Infinity)) found.set(network[a], { metres, place, a, b, factor });
      }
      return found;
    });
    let best;
    for (const [id, start] of nearest[0]) {
      const goal = nearest[1].get(id);
      if (goal && start.metres + goal.metres < (best?.metres ?? Infinity)) {
        best = { metres: start.metres + goal.metres, ends: [start, goal] };
      }
    }
    if (!best) return null;
    const ids = best.ends.map(({ place, a, b, factor }) => {
      const id = this.node(...place);
      this.connect(a, id, factor);
      this.connect(id, b, factor);
      return id;
    });
    return { ids, metres: best.metres };
  }

  // A*: günstigster Weg. penalty: Aufschlag je Verbindung
  search(start, goal, heights, penalty) {
    const [gx, gy] = this.points[goal];
    const rest = (id) => Math.hypot(this.points[id][0] - gx, this.points[id][1] - gy) * this.metres;
    const cost = new Map([[start, 0]]);
    const via = new Map();
    const done = new Set();
    const heap = [[rest(start), start]];
    const push = (item) => {
      let i = heap.push(item) - 1;
      for (let up; i > 0 && heap[up = (i - 1) >> 1][0] > heap[i][0]; i = up) [heap[i], heap[up]] = [heap[up], heap[i]];
    };
    const pop = () => {
      const top = heap[0];
      const last = heap.pop();
      if (heap.length) {
        heap[0] = last;
        for (let i = 0; ;) {
          let small = i;
          for (const child of [2 * i + 1, 2 * i + 2]) if (child < heap.length && heap[child][0] < heap[small][0]) small = child;
          if (small === i) break;
          [heap[i], heap[small]] = [heap[small], heap[i]];
          i = small;
        }
      }
      return top;
    };
    while (heap.length) {
      const [, id] = pop();
      if (id === goal) break;
      if (done.has(id)) continue;
      done.add(id);
      for (const { to, edge } of this.links[id]) {
        const { length, factor } = this.edges[edge];
        const rise = heights[to] - heights[id];
        const effort = length * factor + (rise > 0 ? rise * CLIMB : -rise * DESCENT);
        const total = cost.get(id) + effort * (penalty.get(edge) ?? 1);
        if (total < (cost.get(to) ?? Infinity)) {
          cost.set(to, total);
          via.set(to, { from: id, edge, effort });
          push([total + rest(to), to]);
        }
      }
    }
    if (!via.has(goal)) return null;
    const route = { nodes: [goal], edges: [], effort: 0, length: 0 };
    for (let id = goal; id !== start;) {
      const { from, edge, effort } = via.get(id);
      route.nodes.unshift(from);
      route.edges.push(edge);
      route.effort += effort;
      route.length += this.edges[edge].length;
      id = from;
    }
    return route;
  }
}

async function heightsFor(points) {
  const scale = 2 ** HEIGHT_ZOOM / WORLD;
  const tiles = new Map();
  const places = points.map(([x, y]) => {
    const [tx, ty] = [x * scale, y * scale];
    const key = `${Math.floor(tx)}/${Math.floor(ty)}`;
    if (!tiles.has(key)) tiles.set(key, loadHeights(HEIGHT_ZOOM, Math.floor(tx), Math.floor(ty)));
    return { tx, ty, key };
  });
  const loaded = new Map(await Promise.all([...tiles].map(async ([key, tile]) => [key, await tile])));
  return places.map(({ tx, ty, key }) => {
    const { heights, z, x, y } = loaded.get(key);
    const zoomed = 2 ** (z - HEIGHT_ZOOM);
    // Zwischen den Bildpunkten mitteln, sonst zählen Treppenstufen als Anstieg
    const at = (v, tile) => Math.min(SIZE - 1.001, Math.max(0, (v * zoomed - tile) * SIZE - 0.5));
    const [px, py] = [at(tx, x), at(ty, y)];
    const [col, row] = [Math.floor(px), Math.floor(py)];
    const mix = (r) => heights[r * SIZE + col] * (1 - px + col) + heights[r * SIZE + col + 1] * (px - col);
    return mix(row) * (1 - py + row) + mix(row + 1) * (py - row);
  });
}

const tileCache = new Map();
function cachedPaths(x, y) {
  const key = `${x}/${y}`;
  if (!tileCache.has(key)) {
    if (tileCache.size >= 200) tileCache.delete(tileCache.keys().next().value);
    const paths = readPaths(x, y);
    paths.catch(() => tileCache.delete(key));
    tileCache.set(key, paths);
  }
  return tileCache.get(key);
}

// Bis zu drei deutlich verschiedene Routen als Linien aus [Länge, Breite], beste zuerst.
// null: Gebiet zu groß, leere Liste: hier passt kein Weg.
export async function suggestRoutes(from, to) {
  const [start, goal] = [toWorld(from), toWorld(to)];
  const metres = (40075016.686 * Math.cos((from[1] * Math.PI) / 180)) / WORLD;
  const direct = Math.hypot(start[0] - goal[0], start[1] - goal[1]) * metres;
  const margin = Math.max(1500, direct * 0.35) / metres;
  const range = (axis) => {
    const ends = [Math.min(start[axis], goal[axis]) - margin, Math.max(start[axis], goal[axis]) + margin];
    const [first, last] = ends.map((v) => Math.floor(v / EXTENT));
    return Array.from({ length: last - first + 1 }, (_, i) => first + i);
  };
  const [columns, rows] = [range(0), range(1)];
  if (columns.length * rows.length > MAX_TILES) return null;

  const segments = [];
  let line = 0;
  let missing = 0;
  await Promise.all(columns.flatMap((x) => rows.map(async (y) => {
    const paths = await cachedPaths(x, y);
    if (!paths) { missing++; return; }
    for (const { properties, lines } of paths) {
      const factor = ROAD_COST[properties.class];
      if (!factor || properties.foot === 'no' || (properties.access === 'no' && !properties.foot)) continue;
      for (const points of lines) {
        line++;
        for (let i = 1; i < points.length; i++) {
          const inside = clip(points[i - 1], points[i]);
          if (!inside) continue;
          const ends = inside.map(([px, py]) => [x * EXTENT + px, y * EXTENT + py]);
          segments.push({ ends, line, factor, bridge: Boolean(properties.brunnel) && properties.brunnel !== 'ford' });
        }
      }
    }
  })));
  if (missing === columns.length * rows.length) throw new Error('Wege nicht erreichbar');

  const graph = new PathGraph(metres);
  graph.build(segments);
  const attached = graph.attach([start, goal]);
  // Liegt der nächste Weg weiter weg als das Ziel selbst, ist der direkte Weg sinnvoller.
  if (!attached || attached.ids[0] === attached.ids[1] || attached.metres >= direct) return [];
  const heights = await heightsFor(graph.points);

  const routes = [];
  const penalty = new Map();
  for (let attempt = 0; attempt < 8 && routes.length < MAX_ROUTES; attempt++) {
    const route = graph.search(...attached.ids, heights, penalty);
    if (!route) break;
    for (const edge of route.edges) penalty.set(edge, (penalty.get(edge) ?? 1) * USED_AGAIN);
    const shared = (other) => route.edges.reduce(
      (sum, edge) => sum + (other.used.has(edge) ? graph.edges[edge].length : 0), 0) / Math.min(route.length, other.length);
    if (routes.length && route.effort > routes[0].effort * MAX_DETOUR) continue;
    if (routes.some((other) => shared(other) > MAX_SHARED)) continue;
    routes.push({ ...route, used: new Set(route.edges) });
  }
  return routes.sort((r, s) => r.effort - s.effort)
    .map(({ nodes }) => nodes.map((id) => toLngLat(graph.points[id])));
}
