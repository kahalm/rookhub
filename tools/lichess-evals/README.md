# Stellungsbewertungen aus dem Lichess-Download

Holt für ausgewählte Stellungen die tiefste Bewertung aus https://database.lichess.org/#evals (CC0, 22,6 GB gepackt, Stockfish) nach
`PositionEvaluations`. Die Datei läuft als Strom durch und wird nicht abgelegt. **Ohne `--schreiben` wird nur gezählt.**

Das Werkzeug braucht nur .NET 10, keine Datenbank und keine API. Es kann auf einem anderen Rechner laufen als der Server.

## Ablauf

**1. Gesuchte Stellungen zählen.** Die Partien der Spielervorbereitung (`PrepGames`) haben keinen Stellungsindex, das Werkzeug spielt
ihre ersten 30 Halbzüge nach. Es liest nur; `-q` hält das Ergebnis nicht im Speicher:

```bash
mariadb -N -B -q rookhub -e "SELECT Moves FROM PrepGames" | dotnet run -c Release --project tools/lichess-evals -- --partien - --bestand-nach bestand.tsv
```

Wer statt dessen nur den kommentierten Rohbestand (rund 130 000 Partien) zählen will, bekommt dieselbe Form `Schlüssel⇥Partien` direkt aus der
Datenbank. Repertoire-Stellungen sind freiwillig und zählen bei jeder Schwelle mit:

```bash
mariadb -N -B -q rookhub -e "SELECT KeyHash, COUNT(DISTINCT LibraryGameId) n FROM LibraryGamePositions GROUP BY KeyHash HAVING n >= 2" > bestand.tsv
mariadb -N -B -q rookhub -e "SELECT DISTINCT KeyHash FROM RepertoireIndexPositions" > repertoire.tsv
```

**2. Treffer zählen**, erst mit einer Stichprobe, dann ganz. Strg+C beendet den Lauf und zeigt den Stand bis dahin.

```bash
dotnet run -c Release --project tools/lichess-evals -- --bestand bestand.tsv --repertoire repertoire.tsv --max-mb 300
dotnet run -c Release --project tools/lichess-evals -- --bestand bestand.tsv --repertoire repertoire.tsv
```

Bei langsamer Leitung in Teilen: `--ab-mb 2000 --max-mb 4020` liest nur diesen Abschnitt (die Datei besteht aus rund 6 MB großen, einzeln
entpackbaren Rahmen). Die 20 MB Überlappung sind nötig, damit an der Grenze keine Zeile fehlt. Jeder Teil schreibt sein eigenes SQL;
eingespielt gewinnt auch über die Teile hinweg der tiefste Wert.

**3. Schreiben** mit der gewählten Schwelle, danach einspielen:

```bash
dotnet run -c Release --project tools/lichess-evals -- --bestand bestand.tsv --repertoire repertoire.tsv --mindestens 5 --schreiben bewertungen.sql
mariadb rookhub < bewertungen.sql
```

Alle Angaben: Aufruf ohne Argumente.

## Alles in einer Datei (so läuft es auf dem Server)

Statt einer Auswahl in der Datenbank alle Stellungen des Downloads ab Tiefe 20 in einer sortierten Datei: 12 Byte je Stellung, rund 5 GB
für 400 Mio. RookHub liest sie nur (`LichessEvaluationFile`), im Speicher liegen rund 10 MB. Sie darf auf einer langsamen Platte liegen und
darf fehlen: dann rechnet der Browser wie sonst.

```bash
curl -L -C - -O https://database.lichess.org/lichess_db_eval.jsonl.zst
dotnet run -c Release --project tools/lichess-evals -- --alles-nach lichess-bewertungen.bin --quelle lichess_db_eval.jsonl.zst
```

Ohne `--quelle` kommt der Download als Strom. Neben dem Ziel entstehen Zwischendateien in der Größe des Ergebnisses. Danach den Ordner nur
lesend in den API-Container einhängen und `LichessEvals__File` auf die Datei setzen. Eine neue Fassung ersetzt die alte unter demselben
Namen und gilt nach einer Minute, ohne Neustart. Der Pfad muss ein eingehängter **Ordner** sein: eine einzeln eingehängte Datei
bliebe nach dem Ersetzen die alte.

## Fertige Bewertungen weitergeben

Endet der Name hinter `--schreiben` auf `.tsv` oder `.tsv.gz`, entsteht statt SQL eine reine Datentabelle. Der Empfänger macht daraus selbst
SQL und spart sich den Download; mit seinem eigenen `--bestand` bleiben nur die Stellungen, die bei ihm oft genug vorkommen:

```bash
dotnet run -c Release --project tools/lichess-evals -- --quelle bewertungen.tsv.gz --bestand bestand.tsv --mindestens 5 --schreiben bewertungen.sql
```

Zum Weitergeben ohne `--repertoire` rechnen: sonst stehen auch Stellungen darin, die nur in Repertoires vorkommen.

## Regeln

- **Schlüssel** wie `EvaluationKey` in der API: Brett, Zugrecht, Rochade, dazu das En-passant-Feld, wenn ein Bauer dort schlagen kann (dann ist
  es eine andere Stellung mit eigenem Wert; `--bestand` kennt solche Stellungen nicht). `LichessEvalsTests` hält beide Seiten mit literalen Werten fest. Zeilen mit Chess960-Rochade werden übergangen.
- **Wert**: erste Variante der tiefsten Bewertung, bei gleicher Tiefe die mit mehr Knoten, aus Sicht von Weiß. Lichess nennt die
  Sicht nicht; geprüft an 41 075 Bewertungen mit mehreren Varianten: bei 41 064 steht die für die Seite am Zug beste vorn, wenn
  man die Zahlen aus Sicht von Weiß liest.
- **Tiefe**: geschrieben wird ab 20 (`--tiefe`), so tief rechnet auch der Browser im ersten Durchgang.
- **Einspielen** ist wiederholbar: ein vorhandener Wert wird nur durch einen tieferen ersetzt, Werte der Konten bleiben unberührt.
  Die Zeilen haben kein `UserId` und `Source` = 1 (`PositionEvaluationSource.Lichess`). Der Gesamtbaum zeigt von
  Partie-Analyse und Lichess den tieferen Wert, beide vor dem, was der Browser rechnet.
- Bricht der Download ab, setzt er an derselben Stelle fort. Ändert Lichess die Datei unterwegs, endet der Lauf mit einer Meldung.

## Wahl der Schwelle

Die Schwelle hängt vom Bestand des Servers ab und gehört dort gezählt. Gemessen am 25.12.2026 mit der ganzen Datei an 16,46 Mio.
`PrepGames` eines Testbestands (erste 30 Halbzüge) und 54 014 Repertoire-Stellungen; ein größerer Bestand hat eher mehr Stellungen:

| mindestens x Partien | gesucht | gefunden, ab Tiefe 20 | Quote | Tabelle |
|---|---|---|---|---|
| 2 | 26 017 053 | ~9,85 Mio. | ~38 % | ~1,3 GB |
| 5 | 5 170 566 | 4 185 156 | 81 % | 565 MB |
| 10 | 2 356 026 | 2 197 083 | 93 % | 297 MB |
| 20 | 1 169 650 | 1 145 229 | 98 % | 155 MB |
| 50 | 499 067 | 493 251 | 99 % | 67 MB |

Zeile 2 ist hochgerechnet: von den Stellungen mit 2 bis 4 Partien war nur jede zehnte dabei. Tabelle mit 135 Byte je Zeile, gemessen
130 bei 4,9 Mio. Zeilen. Von den Repertoire-Stellungen allein waren 48 914 (91 %) in der Datei.

**Dauer:** 16,46 Mio. Partien zählen 6 min mit fünf Kernen, dazu 4 GB Platz für Zwischendateien neben `bestand.tsv`. Download: 422 Mio. Zeilen in 3:00 h mit einem Kern, gebremst vom Download (rund 2 MB/s); von der Platte schaffte die Stichprobe
270 000 bis 300 000 Zeilen/s. Speicher 240 MB bei 9 Mio. gesuchten Stellungen, 545 MB bei 26 Mio. Einspielen von 4,9 Mio. Zeilen: 2,5 min.
