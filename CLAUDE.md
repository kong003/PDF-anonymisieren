# PDF anonymisieren: Entscheidungen für Agents

Offline-Tool zum Schwärzen von PDFs. Auslöser: PDF24 bietet für den Bleistift kein dokumentiertes Einrasten in Winkeln.

## Aufbau
- `src/index.html` Oberfläche mit Platzhaltern, `src/app.js` Logik, `build.js` baut alles in **eine** Datei.
- `index.html` im Hauptordner ist das **Build-Ergebnis** und wird eingecheckt (Download für Nutzer). Nie direkt bearbeiten.
- `test/test.py` testet die gebaute Datei in Chromium. Vor jedem Commit: `npm run build && python3 test/test.py`.
- Bei jeder App-Änderung die Version in `package.json` (und `package-lock.json`) erhöhen. Sie erscheint in der Statuszeile.

## Entscheidungen
- **Einzelne HTML-Datei statt .exe**: portabel, keine Installation, keine Warnung wegen unsignierter Programme.
- **Alle Seiten werden standardmäßig zu Bildern.** Unveränderte Seiten können über gemeinsame Ressourcen Inhalte geschwärzter Seiten mitnehmen. Die Option „Text erhalten“ ist deshalb aus und mit Hinweis versehen.
- `isolate()` entfernt vor dem Kopieren Verweise (Links, Formularbäume usw.), weil pdf-lib sonst komplette Originalseiten mitkopiert. Nicht entfernen, der Test prüft das.
- Schwarz wird **vor** der JPEG-Kompression gezeichnet und nie als PDF-Objekt darübergelegt.
- pdf.js 3.11.174, weil es als klassisches Skript unter `file://` läuft. `isEvalSupported: false` ist wegen CVE-2024-4367 Pflicht.
- Schriften und CMaps sind eingebettet. Fehlende Schriften würden sonst im gespeicherten Bild fehlen.
- Die CSP sperrt Netzwerkzugriffe. Keine CDN-Links einbauen.
- Markierungen liegen in PDF-Punkten der gedrehten Seitenansicht (Skalierung 1), unabhängig vom Zoom.
- Der Bleistift ist auf Wunsch des Nutzers nirgends abgerundet: eingerastete Striche mit `lineCap = 'butt'`, Freihand mit quadratischer Spitze (`paintSquare`). Keine runden Enden einführen.
- Keine Strichvorschau am Mauszeiger, nur das Fadenkreuz (auf Wunsch des Nutzers in 1.2.2 ersatzlos entfernt).
- Eigenes Fadenkreuz als SVG-Cursor (rein schwarz, weißer Rand auf Wunsch in 1.2.4 entfernt): Das Systemfadenkreuz von Windows invertiert seine Farbe über Text, das stört den Nutzer. Nicht auf `cursor: crosshair` zurückstellen.
- Touch scrollt, gezeichnet wird mit Maus oder Stift.

- Funktionsumfang außer dem Einrasten orientiert sich auf Wunsch des Nutzers an „PDF schwärzen“ von PDF24 (seit 1.1.0: Suche mit „Alle Treffer schwärzen“, Markierungsliste, Vollbild).
- Suche: Trefferbreiten stammen aus den Zeichenbreiten der eingebetteten Schrift (`fontExtraProperties`), sonst Schätzung per `measureText`. Seiten ohne Text werden ausdrücklich gemeldet, damit Scans nicht als durchsucht gelten.
- Suchtreffer werden als ein gemeinsamer Verlaufsschritt eingefügt.
- Anzeige: Seiten werden in ganzen Gerätepixeln angelegt und unter 2× Pixeldichte doppelt so fein gerendert (Nutzer meldete unscharfe Darstellung). Obergrenze 32 MP je Seite. Speichern standardmäßig mit 300 dpi.
- Seitenzahl (seit 1.3.0): zeigt die Seite in der Fenstermitte. Nach einem Sprung bleibt die Zielseite stehen (`pinned`), bis gescrollt wird, weil letzte oder kleine Seiten nicht bis zur Mitte kommen.
- „Speichern unter“ (seit 1.2.0) nutzt `showSaveFilePicker`. Der Dialog muss **vor** `build()` öffnen, sonst fehlt die Nutzeraktivierung. Browser ohne diese API nutzen den Download, dort ist nur eine Schaltfläche sichtbar.

## Bekannte Grenzen
- Keine Texterkennung (OCR): Scans lassen sich nicht durchsuchen.
- Kennwortgeschützte PDFs lassen sich öffnen, werden aber immer vollständig zu Bildern.
- Nur in Chromium automatisch getestet.
