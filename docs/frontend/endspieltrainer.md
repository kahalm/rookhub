# Endspieltrainer (`/endgames`, `features/endgames/`, 1.215.0)

Wunsch: Issue #37 (Übersicht), Stufe 1 = #30 „Grundmatts“ (1.215.0), Stufe 2 = #31 Läuferpaar (1.216.0),
Stufe 3 = #32 Läufer + Springer (1.217.0). Der Nutzer hat die Figuren und beginnt, ein Bot spielt den blanken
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

* **Verfahren** (seit 1.216.0): je Stellung mit Schwarz am Zug ein Zähler der Königszüge, die noch nicht verlieren; bekommt eine
  Stellung ihren Wert, sinken die Zähler ihrer Vorgänger. Jede Stellung wird so einmal angefasst statt je Stufe neu geprüft. Für
  Dame, Turm und zwei Türme bitgleich mit der ersten Fassung.
* **Darstellung**: je Seite am Zug ein `Uint8Array`. Der weiße König steht durch Spiegeln im Dreieck a1–d1–d4 (10 statt 64
  Felder), zwei gleiche Türme sind sortiert. Speicher: Dame und Turm je 2 × 41 KB, zwei Türme, Läuferpaar und Läufer + Springer je 2 × 2,6 MB.
* **Rechenzeit** (gemessen 26.12.2026, Server unter Last ~35): Dame 145 ms, Turm 106 ms, zwei Türme 1,0–1,5 s, Läuferpaar 1,0 s, Läufer + Springer 2,8–4,1 s. Im Chromium mit
  gedrosselter CPU, vom Tipp auf die Karte bis zum Brett: zwei Türme 1,4 s ungedrosselt, 4,9 s bei Faktor 4, 7,3 s bei Faktor 6;
  Dame und Turm um 1 s bei Faktor 4; Läufer + Springer 1,5 s, 7,6 s (Faktor 4), 11 s (Faktor 6), deshalb steht dort ein Hinweis. Solange steht der Ladekreis mit „Endspiel wird durchgerechnet“.
* **Warum nicht mitliefern**: eine Tabelle für zwei Türme wäre ein Download von mehreren MB, müsste gebaut, versioniert und im
  Service Worker gehalten werden. Gerechnet wird offline, ohne Server und ohne Lichess.
* **Werte**: Weiß am Zug n = Matt in n; Schwarz am Zug 0 = matt, `DRAW` = Patt oder eine Figur geht verloren und der Rest reicht
  nicht. Schlägt der König einen von zwei Türmen, geht es mit der Turmtabelle weiter (`rr` braucht `r`).
* **Geprüft**: Höchstwerte Weiß am Zug Dame 10, Turm 16, zwei Türme 7, Läuferpaar 19, Läufer + Springer 33 (dazu vier
  Läuferpaar-Stellungen mit 19, 19, 10 und 5 und vier mit Läufer + Springer mit 33, 33, 17 und 5 Zügen über `/api/tablebase`,
  dtm stimmt). Für zwei Türme außerdem 24 000 Zufallsstellungen (alle
  Themen, beide Seiten) gegen den Zuggenerator von chess.js ohne Abweichung und drei Stellungen mit Matt in 7 gegen die
  Lichess-Endspieldatenbank (dtm 13 Halbzüge). Die Höchstwerte, Stichproben und die drei Stellungen stehen im Spec.

## Regeln

* **Startstellung**: Weiß am Zug, legal, kürzestes Matt mindestens 3 Züge, keine Figur ungedeckt neben dem schwarzen König.
  „Schwer“ stellt ihn auf d4, e4, d5 oder e5. Der Schalter gilt sofort, solange noch nicht gezogen wurde, sonst ab der nächsten.
  Beim Läuferpaar stehen die Läufer immer auf verschiedenen Feldfarben, und „schwer“ stellt zusätzlich den eigenen König mindestens
  drei Felder weg und die Läufer mindestens vier auseinander.
* **Rückmeldung je Zug**: verlängert ein eigener Zug das kürzeste Matt um mindestens 3 Züge (`ESCAPE_LOSS`), steht das unter der
  Lage („König entwischt: Matt in 12 statt in 9“, der Zug selbst zählt mit). Nach dem Matt steht der erste Zug mit Zeitverlust.
* **„Gesperrte Felder zeigen“**: Kreuze auf allen Feldern, die Weiß dem König gerade nimmt (auch hinter ihm auf der Linie), solange
  die Partie läuft. Form statt Farbe, damit es auf E-Ink lesbar ist.
* **Etappen** (Läufer + Springer, statt „schwer“), je mit eigenem Fortschritt (`bishop-knight-corner`, `-w`, `-free`): „Ecke“ = König
  am Rand in oder neben einer Ecke der Läuferfarbe, Matt in 3 bis 10; „W-Manöver“ = dasselbe in der falschen Ecke mit dem Springer
  höchstens drei Felder entfernt, Matt in 17 bis 24 (die Lehrbuchstellung Kf6, Le4, Sf7 gegen Kg8 ist laut Tabelle Matt in 19);
  „Freie Stellung“ = beliebig. Der Bot läuft von selbst in die falsche Ecke, weil das am längsten dauert.
* **Tipp** (nur mit Etappen): Kreise auf den zwei Ecken der Läuferfarbe und ein Pfeil auf das nächste Springerfeld. Der Pfeil ist der
  erste Springerzug im besten Spiel beider Seiten (`knightTarget`), kein fest verdrahtetes W.
* **50-Züge-Regel**: die verbleibenden Züge stehen bei Läufer + Springer immer da, sonst ab 25.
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
