# PDF anonymisieren

Schwärzt PDFs im Browser, offline und ohne Installation. Der Bleistift kann in festen Winkeln einrasten, zum Beispiel horizontal.

## Benutzen

1. [`index.html`](index.html) herunterladen (auf der Dateiseite „Download raw file“).
2. Per Doppelklick in einem aktuellen Browser öffnen.
3. PDF hineinziehen, schwärzen, **Geschwärzt speichern**. Das Original bleibt unverändert.

| Funktion | Bedienung |
|---|---|
| Bleistift / Rechteck / Entfernen | `B` / `R` / `E` |
| Einrasten | Auswahl: aus, nur horizontal, horizontal + vertikal, 45°, 15° |
| Kurz zwischen Einrasten und Freihand wechseln | `Umschalt` halten |
| Alle Treffer eines Wortes schwärzen | Suche in der Seitenleiste, `Strg+F` |
| Markierungen prüfen | Liste in der Seitenleiste: anklicken springt hin, × entfernt, „Alle entfernen“ |
| Speichern | `Strg+S`, dann „Speichern unter …“ (Ordner und Name wählen) oder „In Downloads speichern“ |
| Zu einer Seite springen | Seitenzahl oben eintippen und `Enter`, oder mit ‹ › blättern |
| Vollbild | Schaltfläche oben |
| Rückgängig / Wiederholen | `Strg+Z` / `Strg+Y` |
| Zoom | `Strg` + Mausrad |

## Was beim Schwärzen passiert

- Jede Seite wird als Bild neu gespeichert, die Balken sind Teil des Bildes. Text, Metadaten, Lesezeichen und Anhänge des Originals entfallen.
- Danach prüft das Tool, dass die umgewandelten Seiten keine Textebene mehr haben.
- Optional bleiben Seiten ohne Schwärzung im Original erhalten und durchsuchbar. Sie können versteckte Daten mitnehmen, etwa gemeinsam genutzte Bilder. Für Vertrauliches diese Option auslassen.
- Die Datei verlässt den Rechner nicht: Eine Content Security Policy sperrt Netzwerkzugriffe.

Die Suche findet nur echten Text. Seiten ohne Textebene (Scans) meldet sie, sie müssen von Hand geschwärzt werden. Trennungen am Zeilenende erkennt sie.

Den Dialog „Speichern unter“ gibt es in Chrome und Edge. Andere Browser speichern unter dem gewählten Namen über ihren normalen Download.

Vor der Weitergabe das Ergebnis selbst durchsehen. Das Tool erkennt nicht, ob eine Stelle vergessen wurde. Auch der Dateiname kann Namen verraten.

## Entwickeln

```
npm ci
npm run build          # erzeugt index.html aus src/
python3 test/test.py   # End-to-End-Test
```
