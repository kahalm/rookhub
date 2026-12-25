# Schwierigkeit einer Stellung (auth, Issue #46)

Wie leicht geht die Seite am Zug fehl? `POST /api/position-character`

```
{ fen, lines: [{ uci, cp | mate }] }     Linien der Engine des Aufrufers, beste zuerst, Sicht von Weiß, 2 bis 5
                                         (1 nur, wenn es nur einen legalen Zug gibt)
→ { level: "easy" | "medium" | "hard" | null, expectedLoss, uncovered, gapSecond, gapFourth, elo }
```

- **Rechnung** (`PositionCharacter`, rein): Σ Wahrscheinlichkeit des Zuges laut Maia × Verlust an Gewinnchance (0..1, Lichess-Kurve wie
  `TacticHarvest.WinChance`). Züge ohne eigene Linie zählen wie die letzte Linie, der Wert ist also eine Untergrenze; ihr Anteil steht in
  `uncovered`. Ein offensichtlicher einziger Zug hat dadurch einen großen Abstand (`gapSecond`), aber keine hohe Schwierigkeit.
- **Maia** läuft auf dem Server (`MaiaService`, 65–90 ms je Aufruf), Stärke fest 1600. Ist es aus oder fehlt das Modell, sind `level` und
  `expectedLoss` leer. Unbrauchbare Stellung oder Linien → 400.
- **Stufen**: mittel ab 1 %, schwer ab 4 %.
- **Nur die Seite am Zug.** Der Vergleich beider Seiten braucht die ganze Hauptvariante und fehlt noch (Issue #46, Stufe 2).

## Messung

1 500 Stellungen aus Lichess-Partien (Januar 2013, ohne Bullet, höchstens eine je Partie, Halbzug 12 bis 89), Stockfish 18 lite mit 300 000 Knoten (mittlere Tiefe 15).
„Fehler“ = der gespielte Zug verlor mindestens 10 Prozentpunkte Gewinnchance (10 % aller Stellungen).

| Linien | leicht | mittel | schwer | AUC |
|---|---|---|---|---|
| 5 | 1 % | 6 % | 30 % | 0,84 |
| 3 (Gesamtbaum) | 2 % | 10 % | 33 % | 0,81 |
| 2 | 5 % | 12 % | 36 % | 0,73 |

Zum Vergleich mit fünf Linien: Abstand 1.–4. Zug 0,72, Abstand 1.–2. Zug 0,66. Die eigene Elo der Spieler statt fest 1600 ändert nichts (0,84).
Einschränkung: Linien und Verlust stammen von derselben Engine.

## Anzeige

Gesamtbaum, Engine-Ansicht (`PositionDifficultyComponent`): eine Zeile unter den Linien, ab Tiefe 14 (Lc0: 10 000 Knoten), eine Anfrage je
Stellung. Das „i“ erklärt Herkunft und Stufen. Ohne Wert verschwindet die Zeile.
