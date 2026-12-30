# Bergamap

## 👉 [Karte öffnen](https://beneberghammer-netizen.github.io/bergamap/)

3D-Karte der Alpen mit freien Luftbildern und Höhendaten. Am iPhone in Safari öffnen, dann „Teilen“ und „Zum Home-Bildschirm“.

## Für die Entwicklung

Nur am eigenen Mac starten: `python3 -m http.server 5173 --bind 127.0.0.1`, dann im Browser `localhost:5173` eingeben.

- `js/sources.js`: Kartendaten und Region
- `js/layers.js`: Aussehen der Ebenen (Höhenlinien, Gipfelnamen)
- `data/regions.json`: Namen der Gebirgsgruppen und Täler, erzeugt mit `tools/build_regions.py`
- `js/path-tiles.js`: Wege, Hütten und Parkplätze auch beim Rauszoomen vollständig
- `js/slope.js`: Hangneigung mit Farbstufen
- `js/terrain-contours.js`: Höhenlinien in 3D (an die MapLibre-Version gebunden)
- `js/photo.js`: Luftbilder der Länder überlagern
- `js/tour.js`: Tourenplaner mit Höhenprofil und GPX
- `js/stops.js`: Felder für Start, Zwischenstopps und Ziel, `js/picker.js`: Fadenkreuz auf der Karte
- `js/avalanche.js`: Lawinenlagebericht der Warndienste
- `js/ski.js`: Skirouten der Alpenvereine (CC BY-ND 4.0, unverändert von der Quelle), `js/ski-worker.js` rechnet sie um, `js/ski-details.js` macht daraus die Tourbeschreibung
- `js/route-stats.js`: Zahlen und Höhenprofil einer Strecke
- `js/hazard.js`: Gefährdete Hänge aus Lagebericht und Gelände, Regeln in `js/hazard-rules.js`, Berechnung in `js/hazard-worker.js`
- `js/offline.js`: Ausschnitte speichern, `sw.js` liefert sie ohne Netz aus; merkt sich auch zuletzt angesehene Kacheln
- `js/routing.js`: Route entlang von Wegen mit Varianten (BRouter und eigene)
- `js/path-graph.js`: Wegnetz aus den Kacheln, Routensuche auf dem Gerät
- `js/dem.js`: Höhe und Steilheit an einem Ort
- `js/lines3d.js`: Linien im Raum (Lifte, Touren)
- `js/lifts.js`: Lifte als Seile in 3D (`data/lifts.json`, erneuern mit `python3 tools/fetch-lifts.py`)
- `js/weather.js`: Temperaturen (Open-Meteo, nur nicht-kommerziell kostenlos)
- `js/weather-icons.js`: Wettersymbole
- `js/camera.js`: hält die Kamera in 3D ruhig und stoppt sie vor dem Gelände
- `js/gestures.js`: Trackpad-Gesten am Mac
- `js/search.js`: Suche (Photon von Komoot)
- `js/places.js`: Vorschläge in der leeren Suche
- `js/main.js`: Karte und Bedienung

Nächste Stufe: KI-Tourenplaner.
