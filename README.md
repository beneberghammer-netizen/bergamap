# Bergamap

## 👉 [Karte öffnen](https://beneberghammer-netizen.github.io/bergamap/)

3D-Karte der Alpen mit freien Luftbildern und Höhendaten. Am iPhone in Safari öffnen, dann „Teilen“ und „Zum Home-Bildschirm“.

## Für die Entwicklung

Nur am eigenen Mac starten: `python3 -m http.server 5173 --bind 127.0.0.1`, dann im Browser `localhost:5173` eingeben.

- `js/sources.js`: Kartendaten und Region
- `js/layers.js`: Aussehen der Ebenen (Höhenlinien, Gipfelnamen)
- `js/slope.js`: Hangneigung mit Farbstufen
- `js/terrain-contours.js`: Höhenlinien in 3D (an die MapLibre-Version gebunden)
- `js/photo.js`: Luftbilder der Länder überlagern
- `js/tour.js`: Tourenplaner mit Höhenprofil und GPX
- `js/offline.js`: Ausschnitte speichern, `sw.js` liefert sie ohne Netz aus
- `js/routing.js`: Route entlang von Wegen (BRouter)
- `js/dem.js`: Höhe und Steilheit an einem Ort
- `js/lines3d.js`: Linien im Raum (Lifte, Touren)
- `js/lifts.js`: Lifte als Seile in 3D (`data/lifts.json`, erneuern mit `python3 tools/fetch-lifts.py`)
- `js/weather.js`: Temperaturen (Open-Meteo, nur nicht-kommerziell kostenlos)
- `js/gestures.js`: Trackpad-Gesten am Mac
- `js/search.js`: Suche (Photon von Komoot)
- `js/places.js`: Vorschläge in der leeren Suche
- `js/main.js`: Karte und Bedienung

Nächste Stufen: Lawinenlagebericht, KI-Tourenplaner.
