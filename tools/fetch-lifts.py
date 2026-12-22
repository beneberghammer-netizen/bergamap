"""Holt alle Lifte der Alpen einmalig aus OpenStreetMap (Overpass) nach data/lifts.json.

Aufruf: python3 tools/fetch-lifts.py
Format: [[Art, Name, [Länge, Breite, Länge, Breite, ...]], ...]
Daten: © OpenStreetMap-Mitwirkende, ODbL
"""
import concurrent.futures, json, pathlib, time, urllib.parse, urllib.request

# In Streifen, damit eine einzelne Abfrage den freien Server nicht überlastet (S, W, N, O)
BOXES = [(43.4, w, 49.2, w + 2) for w in range(4, 17, 2)]
KINDS = "cable_car|gondola|mixed_lift|chair_lift|drag_lift|t-bar|j-bar|platter|rope_tow"
SERVERS = ["https://overpass-api.de/api/interpreter", "https://overpass.private.coffee/api/interpreter"]


def fetch(job):
    index, box = job
    query = f'[out:json][timeout:45];way["aerialway"~"^({KINDS})$"]({",".join(map(str, box))});out tags geom;'
    for attempt in range(8):
        request = urllib.request.Request(
            SERVERS[(index + attempt) % len(SERVERS)],
            urllib.parse.urlencode({"data": query}).encode(),
            {"User-Agent": "tourenkarte-lift-import/1.0"},
        )
        try:
            with urllib.request.urlopen(request, timeout=50) as response:
                ways = json.load(response)["elements"]
            print(box, len(ways), flush=True)
            return ways
        except (OSError, ValueError) as error:  # überlastet, Zeitüberschreitung oder leere Antwort
            print(box, "neuer Versuch:", error, flush=True)
            time.sleep(4)
    raise SystemExit(f"Keine Antwort für {box}")


lifts = {}
# Höchstens zwei Abfragen gleichzeitig, also etwa eine pro Server
with concurrent.futures.ThreadPoolExecutor(2) as pool:
    for ways in pool.map(fetch, enumerate(BOXES)):
        for way in ways:
            line = [round(v, 5) for p in way["geometry"] for v in (p["lon"], p["lat"])]
            if len(line) >= 4:
                lifts[way["id"]] = [way["tags"]["aerialway"], way["tags"].get("name", ""), line]

target = pathlib.Path(__file__).parent.parent / "data" / "lifts.json"
target.write_text(json.dumps(list(lifts.values()), ensure_ascii=False, separators=(",", ":")))
print(len(lifts), "Lifte,", target.stat().st_size // 1024, "KB")
