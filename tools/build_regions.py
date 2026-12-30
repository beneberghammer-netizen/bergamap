"""Baut data/regions.json (Namen der Gebirgsgruppen und Täler) aus OpenStreetMap-Daten (ODbL).

Aufruf: python3 tools/build_regions.py gruppen.json taeler.json
Beide Dateien kommen von der Overpass-API, [bbox:43.5,5,48.4,16.6], jeweils mit "out body geom":
  gruppen: relation["region:type"="mountain_area"][name]; nwr[natural=mountain_range][name];
  taeler:  way[natural=valley][name]; relation[natural=valley][name];
"""
import json, math, re, sys
from pathlib import Path

# Sammelbegriffe, die mehrere der anderen Gruppen umfassen
UMBRELLA = {'Alpes du Dauphiné', 'Alpi Graie', 'Prealpi Venete', 'Alpen', 'Ostalpen', 'Westalpen', 'Rätische Alpen', 'Schweizer Alpen', 'Nordtiroler Kalkalpen', 'Dinarsko gorje',
            'Prealpi Lombarde', 'Lepontinische Alpen', 'Graian Alps', 'Westliche Dolomiten', 'Östliche Dolomiten', 'Dolomiten'}
KM = 111.32

name_of = lambda e: e['tags'].get('name:de', e['tags']['name']).split(';')[0].strip()

def lines(e):
    if e['type'] == 'way':
        return [[(p['lon'], p['lat']) for p in e.get('geometry', []) if p]]
    return [[(p['lon'], p['lat']) for p in m['geometry'] if p] for m in e.get('members', []) if m.get('geometry') and m['type'] == 'way']

def flat(p, lat):  # Grad -> Kilometer
    return p[0] * KM * math.cos(math.radians(lat)), p[1] * KM

def dist(a, b):
    lat = (a[1] + b[1]) / 2
    return math.dist(flat(a, lat), flat(b, lat))

def thin(line, km=0.7):
    """Weniger Stützpunkte, Enden bleiben genau: sonst hätte der Umriss Lücken."""
    out = [line[0]]
    for p in line[1:-1]:
        if abs(p[0] - out[-1][0]) * 76 + abs(p[1] - out[-1][1]) * KM > km: out.append(p)
    return out + [line[-1]]

def clearance(x, y, segs, best):
    """Abstand zum Umriss in Kilometern, 0 wenn außerhalb oder schlechter als best."""
    inside = False
    for (xa, ya), (xb, yb) in segs:
        if (ya > y) != (yb > y) and x < (xb - xa) * (y - ya) / (yb - ya) + xa: inside = not inside
    if not inside: return 0
    d = 1e9
    for (xa, ya), (xb, yb) in segs:
        dx, dy = xb - xa, yb - ya
        L = dx * dx + dy * dy
        t = max(0, min(1, ((x - xa) * dx + (y - ya) * dy) / L)) if L else 0
        d = min(d, math.hypot(x - xa - t * dx, y - ya - t * dy))
        if d <= best: return 0
    return d

def label_point(e):
    """Punkt in der Fläche mit dem größten Abstand zum Rand, dazu die Größe in Kilometern."""
    if e['type'] == 'node':
        return (e['lon'], e['lat']), 0
    parts = lines(e)
    pts = [p for l in parts for p in l]
    parts = [thin(l) for l in parts]
    if len(pts) < 3:
        return None, 0
    w, s, o, n = min(p[0] for p in pts), min(p[1] for p in pts), max(p[0] for p in pts), max(p[1] for p in pts)
    lat = (s + n) / 2
    size = math.dist(flat((w, s), lat), flat((o, n), lat))
    segs = [(flat(a, lat), flat(b, lat)) for l in parts for a, b in zip(l, l[1:])]
    # Erst grob, dann rund um die beste Stelle feiner suchen
    best, where = 0, None
    x0, y0, x1, y1 = *flat((w, s), lat), *flat((o, n), lat)
    for step in range(3):
        for i in range(8):
            for j in range(8):
                x, y = x0 + (x1 - x0) * (i + .5) / 8, y0 + (y1 - y0) * (j + .5) / 8
                d = clearance(x, y, segs, best)
                if d > best: best, where = d, (x, y)
        if not where: break
        rx, ry = (x1 - x0) / 6, (y1 - y0) / 6
        x0, x1, y0, y1 = where[0] - rx, where[0] + rx, where[1] - ry, where[1] + ry
    if where: where = where[0] / KM / math.cos(math.radians(lat)), where[1] / KM
    return where or ((w + o) / 2, (s + n) / 2), size

def stitch(parts):
    parts = [list(p) for p in parts if len(p) > 1]
    line = parts.pop(0)
    while parts:
        for k, p in enumerate(parts):
            if p[0] == line[-1]: line += p[1:]
            elif p[-1] == line[-1]: line += p[-2::-1]
            elif p[-1] == line[0]: line = p[:-1] + line
            elif p[0] == line[0]: line = p[:0:-1] + line
            else: continue
            parts.pop(k); break
        else:
            break
    return line

def smooth(line, km):
    """Gleichmäßige Stützpunkte, danach gemittelt: Schrift braucht sanfte Kurven."""
    out, rest = [line[0]], km
    for a, b in zip(line, line[1:]):
        d = dist(a, b)
        while d >= rest and d > 0:
            t = rest / d
            a = (a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t)
            out.append(a); d -= rest; rest = km
        rest -= d
    if dist(out[-1], line[-1]) > km / 3: out.append(line[-1])
    for _ in range(2):
        out = [out[0]] + [tuple((p[i] + 2 * q[i] + r[i]) / 4 for i in (0, 1)) for p, q, r in zip(out, out[1:], out[2:])] + [out[-1]]
    return out

groups = json.load(open(sys.argv[1]))['elements']
valleys = json.load(open(sys.argv[2]))['elements']
features = []
def add(kind, name, geometry, size):
    features.append({'type': 'Feature', 'properties': {'art': kind, 'name': name, 'km': round(size)}, 'geometry': geometry})
point = lambda p: {'type': 'Point', 'coordinates': [round(p[0], 3), round(p[1], 3)]}

main, sub = [], []
for e in groups:
    name, ref = name_of(e), e['tags'].get('ref:aveo', '')
    if (name in UMBRELLA and ref != '52') or ';' in ref: continue
    where, size = label_point(e)
    if not where or size > 220 or not (5 < where[0] < 16.6 and 43.6 < where[1] < 48.2): continue
    official = bool(ref) or e['tags'].get('region:type') == 'mountain_area'
    big = bool(ref) and '.' not in ref or not ref and official and size > 45
    (main if big else sub).append({'name': name, 'ref': ref, 'at': where, 'size': size, 'official': official})

def keep(items, apart):
    chosen = []
    for g in sorted(items, key=lambda g: (not g['ref'], not g['official'], -g['size'])):
        if all(dist(g['at'], c['at']) > apart and g['name'] != c['name'] for c in chosen): chosen.append(g)
    return chosen
main = keep(main, 9)
# Große Gruppen ohne Untergruppen bleiben auch beim Heranzoomen beschriftet
refs = {g['ref'].split('.')[0] for g in sub if '.' in g['ref']}
alone = [g for g in main if not g['ref'] or g['ref'] not in refs]
sub = keep(alone + [g for g in sub if g['size'] > 6 or g['ref'] or g['size'] == 0], 5)
for g in main: add('gruppe', g['name'], point(g['at']), g['size'])
for g in sub: add('untergruppe', g['name'], point(g['at']), g['size'])

chosen = []
for e in valleys:
    parts = [l for l in lines(e) if len(l) > 1]
    if not parts: continue
    line = stitch(parts)
    if line[0] == line[-1]: continue
    size = sum(dist(a, b) for a, b in zip(line, line[1:]))
    if size >= 5 and line[0][1] < 48.0: chosen.append((size, name_of(e), line))
chosen.sort(key=lambda c: -c[0])
done = []
for size, name, line in chosen:
    middle = line[len(line) // 2]
    if any(n == name and min(dist(middle, p) for p in l[::3] + [l[-1]]) < 8 for n, l in done): continue
    done.append((name, line))
    curve = smooth(line, max(0.8, size / 24))
    add('tal', name, {'type': 'LineString', 'coordinates': [[round(x, 3), round(y, 3)] for x, y in curve]}, size)

target = Path(__file__).parent.parent / 'data' / 'regions.json'
target.write_text(json.dumps({'type': 'FeatureCollection', 'features': features}, ensure_ascii=False, separators=(',', ':')))
print(target.stat().st_size // 1024, 'KB', {k: sum(f['properties']['art'] == k for f in features) for k in ('gruppe', 'untergruppe', 'tal')})
