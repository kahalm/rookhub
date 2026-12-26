# Endspieltrainer (`/endgames`, `features/endgames/`, 1.215.0)

Wunsch: Issue #37 (Übersicht), Stufe 1 = #30 „Grundmatts“. Der Nutzer hat die Figuren und beginnt, ein Bot spielt den blanken
König. Ohne Konto nutzbar, alles im Browser: kein Endpunkt, keine Migration. Am Server liegen nur der Menü-Schlüssel `endgames`
(Vorgabe „alle“) und der reservierte Kurs-Alias.

## Aufbau

| Datei | Aufgabe |
|---|---|
| `endgame-themes.ts` | Liste der Themen (`/endgames/:theme`); ein weiteres Grundmatt = ein Eintrag + Texte `endgames.themes.<id>` |
| `endgame-tables.ts` | Rückwärtsanalyse: Züge bis Matt für jede Stellung (rein, ohne chess.js) |
| `endgame-tables.worker.ts` / `.service.ts` | rechnet im Web Worker, je Thema einmal je Seitenbesuch; ohne Worker im Hauptthread |
| `endgame-start.ts` | zufällige Startstellung |
| `endgame-bot.ts` | Zugwahl des Bots |
| `endgame-game.ts` | eine Partie: Züge, Spielende, Zurücknehmen (ohne Angular) |
| `endgame-progress.ts` | Fortschritt je Thema im `localStorage` |
| `endgames.component.ts`, `endgame-play.component.*` | Übersicht und Übung |

## Tabelle: im Browser gerechnet statt mitgeliefert

* **Darstellung**: je Seite am Zug ein `Uint8Array`. Der weiße König steht durch Spiegeln im Dreieck a1–d1–d4 (10 statt 64
  Felder), zwei gleiche Türme sind sortiert. Speicher: Dame und Turm je 2 × 41 KB, zwei Türme 2 × 2,6 MB.
* **Rechenzeit** (gemessen 26.12.2026, Server unter Last ~35): Dame 145 ms, Turm 106 ms, zwei Türme 1,0–1,3 s. Im Chromium mit
  gedrosselter CPU, vom Tipp auf die Karte bis zum Brett: zwei Türme 1,4 s ungedrosselt, 4,9 s bei Faktor 4, 7,3 s bei Faktor 6;
  Dame und Turm um 1 s bei Faktor 4. Solange steht der Ladekreis mit „Endspiel wird durchgerechnet“.
* **Warum nicht mitliefern**: eine Tabelle für zwei Türme wäre ein Download von mehreren MB, müsste gebaut, versioniert und im
  Service Worker gehalten werden. Gerechnet wird offline, ohne Server und ohne Lichess.
* **Werte**: Weiß am Zug n = Matt in n; Schwarz am Zug 0 = matt, `DRAW` = Patt oder eine Figur geht verloren und der Rest reicht
  nicht. Schlägt der König einen von zwei Türmen, geht es mit der Turmtabelle weiter (`rr` braucht `r`).
* **Geprüft**: Höchstwerte Weiß am Zug Dame 10, Turm 16, zwei Türme 7. Für zwei Türme außerdem 24 000 Zufallsstellungen (alle
  Themen, beide Seiten) gegen den Zuggenerator von chess.js ohne Abweichung und drei Stellungen mit Matt in 7 gegen die
  Lichess-Endspieldatenbank (dtm 13 Halbzüge). Die Höchstwerte, Stichproben und die drei Stellungen stehen im Spec.

## Regeln

* **Startstellung**: Weiß am Zug, legal, kürzestes Matt mindestens 3 Züge, keine Figur ungedeckt neben dem schwarzen König.
  „Schwer“ stellt ihn auf d4, e4, d5 oder e5. Der Schalter gilt sofort, solange noch nicht gezogen wurde, sonst ab der nächsten.
* **Bot**: ein sofortiges Remis (letzte Figur schlagen, dreifache Wiederholung, 50 Züge) geht vor, sonst das längste Matt; unter
  gleich guten Zügen Zufall.
* **Ende**: Matt vor allem anderen, dann Patt, ungenügendes Material, dreifache Wiederholung, 50-Züge-Regel. Bei jedem Remis ist
  „Zug zurücknehmen“ der Primärknopf; beim Patt sind die dem König verwehrten Felder eingekreist (Text sagt dasselbe).
* **Zurücknehmen** geht samt Antwort des Bots zurück, nicht nach dem Matt, und wird gezählt und nach der Partie genannt. Eine
  solche Partie gilt als gelöst, zählt aber nicht als bestes Ergebnis (sonst wäre der Bestwert geschenkt).
* **Fortschritt**: `rookhub_endgames_<Konto-Id|0>`, bleibt beim Abmelden (es gibt keine Serverkopie). Scheitert das Speichern,
  steht das unter dem Ergebnis.

## Prüfen

`npx ng test app --watch=false --include='src/app/features/endgames/**/*.spec.ts'`; Ansicht: `tools/ui-sweep`, Bereich `endspiele`.
