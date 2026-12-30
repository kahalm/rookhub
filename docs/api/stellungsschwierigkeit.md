# Schwierigkeit einer Stellung (auth, Issue #46)

Wie leicht geht die Seite am Zug fehl? `POST /api/position-character`

```
{ fen, lines: [{ uci, cp | mate }] }     Linien der Engine des Aufrufers, beste zuerst, Sicht von Weiß, 2 bis 5
                                         (1 nur, wenn es nur einen legalen Zug gibt)
→ { level: "easy" | "medium" | "hard" | null, expectedLoss, uncovered, gapSecond, gapFourth, elo, missing: [uci] }
```

- **Rechnung** (`PositionCharacter`, rein): Σ Wahrscheinlichkeit des Zuges laut Maia × Verlust an Gewinnchance (0..1, Lichess-Kurve wie
  `TacticHarvest.WinChance`). Züge ohne eigene Linie zählen wie die letzte Linie, der Wert ist also eine Untergrenze; ihr Anteil steht in
  `uncovered`. Ein offensichtlicher einziger Zug hat dadurch einen großen Abstand (`gapSecond`), aber keine hohe Schwierigkeit.
- **Maia** läuft auf dem Server (`MaiaService`, 65–90 ms je Aufruf), Stärke fest 1600. Ist es aus oder fehlt das Modell, sind `level` und
  `expectedLoss` leer. Unbrauchbare Stellung oder Linien → 400. Rate-Limit `position-character`: 40/min je Konto, für beide Endpunkte
  zusammen (Maia rechnet für alle Konten nacheinander).
- **Stufen**: mittel ab 1 %, schwer ab 4 %. Angezeigt als „Fehlergefahr: gering / mittel / hoch“ (in Code und Antwort weiter `easy`/`medium`/`hard`):
  der Wert sagt, wie oft ein Fehler folgt, nicht, wie schwer ein guter Plan zu finden ist.
- **Nachrechnen**: `missing` nennt bis zu zwei naheliegende Züge (Maia ab 5 %) ohne Bewertung. Wer sie einzeln rechnet und dieselbe
  Anfrage mit `extra: [{ uci, cp | mate }]` wiederholt, bekommt den genaueren Wert; `gapSecond`/`gapFourth` ändern sich dadurch nicht.

## Beide Seiten

`POST /api/position-character/line` `{ positions: [{ fen, lines, extra? }] }` (2 bis 10 Stellungen der Hauptvariante, beide Seiten müssen
vorkommen, sonst 400) → `{ white: { level, expectedLoss }, black: { … } }`, beide `null` ohne Maia. Je Seite das Mittel der Stellungen, in
denen sie am Zug ist, mit denselben Stufen. Bewusst kein Gesamturteil und keine Differenz, siehe Messung.

## Messung

1 500 Stellungen aus Lichess-Partien (Januar 2013, ohne Bullet, höchstens eine je Partie, Halbzug 12 bis 89), Stockfish 18 lite mit 300 000 Knoten (mittlere Tiefe 15).
„Fehler“ = der gespielte Zug verlor mindestens 10 Prozentpunkte Gewinnchance (10 % aller Stellungen).

| Linien | leicht | mittel | schwer | AUC |
|---|---|---|---|---|
| 5 | 1 % | 6 % | 30 % | 0,84 |
| 3 | 2 % | 10 % | 33 % | 0,81 |
| 3 + bis zu 2 nachgerechnet (Gesamtbaum) | 2 % | 5 % | 31 % | 0,85 |
| 2 | 5 % | 12 % | 36 % | 0,73 |

Zum Vergleich mit fünf Linien: Abstand 1.–4. Zug 0,72, Abstand 1.–2. Zug 0,66. Die eigene Elo der Spieler statt fest 1600 ändert nichts (0,84).
Einschränkung: Linien und Verlust stammen von derselben Engine.

**Beide Seiten**: 399 Partien, je sechs Stellungen der Hauptvariante mit fünf Linien (100 000 Knoten, mittlere Tiefe 12), dagegen die
Fehler der Partie. Mindestens ein Fehler in den nächsten drei eigenen Zügen: leicht 13 %, mittel 35 %, schwer 59 %. Der Unterschied der beiden Werte sagt
dagegen kaum, wer mehr verdirbt: Rangkorrelation 0,11, bei klarem Unterschied (ab 2 Punkten) 61 % richtig (66 Fälle), auch mit 2, 4, 8 oder 10 Halbzügen nicht besser.

## Anzeige

Gesamtbaum, Engine-Ansicht (`PositionDifficultyComponent`): eine Zeile unter den Linien, ab Tiefe 14 (Lc0: 10 000 Knoten), eine Anfrage je
Stellung, dazu eine zweite nach dem Nachrechnen. Darunter „Beide Seiten vergleichen“: rechnet erst auf Klick sechs Halbzüge (`SIDES_PLIES`). Für
beides hat der Baustein einen eigenen Stockfish, der mit der Leiste endet. Jede Zeile hat ihr „i“. Ohne Wert verschwinden beide Zeilen.
