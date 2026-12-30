# Kommentar-Parser vergleichen (`tools/comment-compare`)

Vergleicht zwei Fassungen des Parsers für klickbare Züge
(`src/frontend/app/src/app/features/puzzles/comment-variation.util.ts`) über den Bestand der Buch-Aufgaben. Jede neue
Regel dort wird einzeln so gemessen: was wird neu klickbar, was geht verloren, was steht an einer anderen Stellung.

**Bestand und Ergebnisse enthalten Buchtexte. Sie gehören nie ins Repo**, sondern nach
`/srv/media/claude-sessions/kommentar-parser/<datum>/`.

## Bestand holen

JSON-Lines-Dateien, eine Zeile je Aufgabe aus `BookPuzzles`: `id`, `bookId`, `fen`,
`moves`, `comment`, `mc` (`MoveComments`) und `startPly`; nur Aufgaben mit Zügen und Kommentar. In Teilen von einigen Tausend Ids lesen, nur lesend, einmal je
Runde. Für die Arbeit an einer Regel reicht jede achte Aufgabe in einem eigenen Ordner; der volle Bestand kommt am Ende.

## Vergleichen

```bash
npm --prefix src/frontend/app ci            # esbuild und chess.js kommen von dort
node tools/comment-compare/compare.mjs --data <ordner> --out <ergebnis> [--old HEAD] [--new work] [--jobs 3] [--cache <ordner>]
```

`--old`/`--new`: `work` (Arbeitskopie), ein Git-Stand oder ein Ordner mit einer Kopie von `src/app`-Dateien. `--cache` merkt
sich die Ergebnisse der alten Fassung (dann ist `msOld` 0; für einen Laufzeitvergleich weglassen).

| Kennzahl in `<ergebnis>.stats.json` | Bedeutung |
|---|---|
| `gained` / `lost` | Züge, die neu klickbar bzw. nicht mehr klickbar sind |
| `moved` | Zug bleibt klickbar, zeigt aber eine andere Stellung |
| `…Fits` / `…NotFits` | davon passt die Zugnummer im Text zur gezeigten Stellung bzw. passt nicht |
| `oldNumberedNotFits` / `newNumberedNotFits` | alle klickbaren Züge mit unpassender Nummer (viele Bücher zählen selbst anders) |
| `lineLost` / `lineLeft` | Zug stand in der Lösungslinie und ist jetzt Text bzw. steht an anderer Stellung |
| `lineGained` / `lineEntered` | Zug der Lösungslinie ist neu klickbar bzw. steht jetzt dort statt daneben |

`lineLost` und `lineLeft` bei jeder Regel ansehen: einzelne richtige Züge verschwinden in den Summen sonst. Die Null von „0-0“
zählt nicht als Zugnummer; Zahlen aus Läufen vor dem 27.12.2026 abends enthalten diesen Fehler noch.

## Von Hand prüfen

```bash
node tools/comment-compare/show.mjs --diff <ergebnis>.jsonl --sample 25 --seed 1 --brief   # Zufallsauswahl
node tools/comment-compare/show.mjs --diff <ergebnis>.jsonl --ids 123,456 --context 80      # bestimmte Aufgaben
node tools/comment-compare/show.mjs --data <ordner> --ids 123 --old HEAD                    # auch ohne Vergleichslauf
```

`alt`/`neu` nennen je Zug den Vorgänger (`#3` = dritter Zug des Kommentars, `P5` = Linie nach fünf Halbzügen, `~` = nach
Nullzug) und den gespielten Zug mit der Nummer der Stellung. `--lost` und `--moved` zeigen nur diese Änderungen.

Eine Regel bleibt nur, wenn mindestens 25 zufällige Änderungen am Brett klar mehr richtig als falsch machen. Ergebnisse,
auch verworfene, stehen in `docs/todo-archiv.md` (g1, a15).
