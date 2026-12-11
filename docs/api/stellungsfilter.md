# Stellungsfilter (`/api/guess-tree`) — der Eroeffnungsbaum der Punktepartie

> Ausgelagert aus `CLAUDE.md` am 2026-10-11 (Abschnitt „REST API → Stellungsfilter (`/api/guess-tree`) — der Eroeffnungsbaum der Punktepartie“). Neue Doku zu diesem Bereich gehört HIERHER, nicht in die CLAUDE.md.


Die Bestandssuche daneben beantwortet „ich weiss, wie die Partie heisst". Die andere Frage, die
man vor dem Ueben stellt, ist „was gibt es zu MEINER Eroeffnung?" — und das ist keine Textsuche.
Der Knopf „Nach Stellung filtern" oeffnet ein Brett in der Grundstellung und daneben den Baum:
je Zug, wie viele Partien ihn spielen; ein Klick geht hinein, die Liste darunter zeigt die Partien
zu dieser Stellung.

**Zwei Quellen, EIN Baum** (`onlyPlayable`): die freigegebenen `GameAnalysis`-Partien (sofort
spielbar) oder der ganze Rohbestand (`LibraryGame`, 130 000 Partien — von dort wird angefordert).
Der Umschalter ist der Punkt: ohne ihn fuehrt der Baum entweder in eine fast leere Auswahl oder
auf Partien, die man nicht spielen kann.

**Beide Seiten fuehren dieselbe normalisierte Zeile** (`OpeningLine`, die ersten 30 Halbzuege,
„e4 e5 Nf3"), und deshalb ist es ein Baum mit zwei Zaehlungen und nicht zwei Baeume. Bewertungs-
und Schachzeichen fallen beim Normalisieren weg: „Nf3+" und „Nf3" sind derselbe Zug, und ein Baum,
der sie trennt, hat zwei Aeste fuer eine Stellung. `GameAnalysis.OpeningLine` ist seit 0.474.0
eine eigene indizierte Spalte — der Baum fragt bei JEDEM Klick, und aus den Stellungszeilen
gerechnet waere das ein Selbst-Verbund ueber zehn Halbzuege. Nachgetragen wird sie mit
`tools/LibraryImport analysis-openings` (aus den Stellungszeilen, nicht aus dem PGN: dort steht
der Zug schon geprueft da).

| Methode | Endpoint | Auth | Zweck |
|---|---|---|---|
| GET | `/api/guess-tree?line=&onlyPlayable=` | **AllowAnonymous** + RL | Die Fortsetzungen nach `line` mit Partienzahl, haeufigste zuerst (hoechstens `MaxMoves` = 40), dazu `total` |

**Gezaehlt wird in der DATENBANK, und die Zahlen sind exakt** (0.475.2). Die erste Fassung holte
bis zu 20 000 Zeilen und zaehlte sie clientseitig. Der Deckel galt auf JEDER Ebene — nicht nur in
der Grundstellung, wie der Kommentar dort behauptete — und er war keine Stichprobe, sondern die
ersten 20 000 Zeilen nach Id, also nach Importreihenfolge. Am echten Bestand log damit alles bis zu
der Tiefe, ab der die Treffermenge unter den Deckel faellt: die Grundstellung meldete 20 000 statt
130 572 Partien, und die 9761 Partien, die dort bei `e4` standen, wurden nach dem Klick auf `e4`
wieder zu 20 000. Eine Zahl, die sich unter der Hand aendert, ist schlimmer als keine.

Jetzt zaehlt ein `GROUP BY` ueber `SUBSTRING_INDEX(SUBSTRING(OpeningLine, n), ' ', 1)`, die
Gesamtzahl ein `COUNT(*)`. Bewusst rohes SQL (`SqlQueryRaw`): `SUBSTRING_INDEX` uebersetzt kein
Anbieter einheitlich, und die InMemory-Datenbank der Tests kennt es nicht — dort laeuft der
clientseitige Weg weiter (`IsRelational()`-Weiche wie bei `LibraryGameService`). Der Praefix geht
als PARAMETER hinein.

**Dafuer braucht es einen ABDECKENDEN Index** (`IX_LibraryGames_Status_OpeningLine`,
`IX_GameAnalyses_IsPublic_OpeningLine`, Migration `OpeningTreeIndexes`). Mit dem Praefix-Index
allein waehlt MariaDB bei `LIKE 'e4 %'` — das ist die halbe Tabelle — den vollen Tabellenscan, und
der laeuft ueber die LONGTEXT-Spalte mit den PGNs. Gemessen auf Dev (130 572 Partien):

| Abfrage | ohne den Index | mit |
|---|---|---|
| Grundstellung | 15,8 s | 0,13 s |
| nach `1.e4` | 22,4 s | 0,25 s |

**Eine `OpeningLine` bekommt nur, wer in der GRUNDSTELLUNG anfaengt** (`LibraryGameReader.StartsFromInitialPosition`,
angewandt in `LibraryGameReader` und `GameAnalysisService.CreateAsync`). Eine Eroeffnungszeile
beschreibt einen Weg aus der Grundstellung; bei einer Vorgabepartie, einer Studie oder Chess960
stand der erste Zug der Partie damit als Fortsetzung an der WURZEL des Baums, wo es ihn gar nicht
gibt. Auf Prod war das ein `Kc6` (Partie 462, Stiller–Welz, Potsdam 1995) — ein Klick darauf konnte
nur mit „dieser Zug geht nicht" antworten. Solche Partien fallen aus dem Baum und bleiben ueber die
Namenssuche erreichbar; `openings` und `analysis-openings` RAEUMEN die Zeilen des Altbestands
entsprechend weg, bevor sie nachtragen.

**Ein Brett in einem DIALOG misst sich zu klein** (0.475.3, gilt app-weit). Material blendet einen
Dialog mit `transform: scale()` ein, und Chessground misst mit `getBoundingClientRect()` — das
liefert die SKALIERTE Groesse. Ein 300-px-Kasten misst waehrend der Einblendung 240, und diese 240
schreibt Chessground als feste Pixelzahl in sein inneres `cg-container`. Danach korrigiert es
nichts mehr: der ResizeObserver sieht die LAYOUT-Groesse des Wrappers, und die hat sich nie
geaendert. Sichtbar war das als Vollbild-Knopf sechzig Pixel neben dem Brett und einer gleich
grossen Luecke darunter. `ChessBoardComponent.fitToHost` misst deshalb nach (rAF, 200 ms, 500 ms),
vergleicht gegen das INNERE Element und duldet dabei Chessgrounds Rasterung auf ein Vielfaches von
acht (in einem 300-px-Kasten steht es richtigerweise auf 296) — ohne diese Schranke zeichnete jeder
Anlauf das Brett neu.

**Der Dialog laedt ohne Umbau nach** (`position-filter-dialog.component.ts`): der vorige Stand
bleibt stehen und wird nur abgeblendet, oben laeuft ein duenner Balken. Vorher setzte jeder Klick
beide Listen auf einen Spinner — der Dialog fiel auf halbe Hoehe zusammen und das Brett sprang
dabei in der Groesse, bei JEDEM Zug. Eine Antwort, deren `line`/`onlyPlayable` nicht mehr zum
angesehenen Stand passt, wird verworfen (wer schnell klickt, hat zwei Abfragen unterwegs). Die
Partieliste darunter nennt die Anzahl und blaettert (25 je Seite); auf schmalen Geraeten bekommt
das Brett 42 % der Breite statt aller — mit 300 px Brett blieben auf einem 400-px-Geraet genau zwei
Zuege sichtbar.

**Baum und Liste muessen DIESELBE Menge zaehlen** (0.475.7/.8). Der Stellungsfilter schickt
`byPosition=true` mit, die Namenssuche nicht. An diesem Schalter haengt, wer mitgezaehlt wird: eine Partie ohne `OpeningLine` (eigene
Ausgangsstellung) erreicht keine Stellung des Baums und darf in seiner Liste nicht auftauchen —
in der Namenssuche schon, denn dort ist sie zu finden und anzufordern. Und die Statusregel ist
in `GuessOpeningTree` dieselbe wie in `LibraryGameService` (weder `Rejected` noch `Duplicate`).
Ohne beides stand auf Prod „130 028 Partien erreichen diese Stellung“ ueber einer Liste mit
der Ueberschrift „Partien (130 544)“ — die 516 Partien ohne Zeile.

Bewusst ein eigener Schalter und nicht die Frage, ob `line` null ist: die Modellbindung von
ASP.NET macht aus einem leeren `?line=` ein `null`, und die Grundstellung ist genau dieser Fall.
Der erste Anlauf (0.475.7) unterschied daran und wirkte deshalb ueberall AUSSER an der Wurzel —
auf Prod nachgemessen: in der Spanischen stimmten die Zahlen, in der Grundstellung nicht.

Die beiden Listen nehmen denselben Filter entgegen: `GET /api/game-analyses/public?line=` und
`GET /api/library-games?line=`. Gesucht wird ueber ein PRAEFIX (`LIKE 'e4 e5 Nf3%'`) — der
Platzhalter steht hinten, also trifft es den Index.

**Das Brett fuehrt der Dialog selbst mit** (chess.js): der Baum liefert nur Zugnamen. Ein Zug, den
die Stellung nicht hergibt — eine Partie mit abweichender Ausgangsstellung kann so einen liefern —
verschiebt die Linie deshalb nicht, sondern sagt es.

## Nach STELLUNG statt nach Zugfolge (1.136.0) — FEN-Knopf und Sprung vom Analysebrett

Der Baum oben kennt nur Zugfolgen (`OpeningLine`, Praefix-Suche). Eine Stellung, die ueber eine andere Zugfolge
entsteht (Zugumstellung), fand er nicht, und eine FEN, die jemand einfuegt oder vom Analysebrett mitbringt, hat gar
keine Zugfolge. Seit 1.136.0 nehmen alle drei Abfragen zusaetzlich `fen=` (hat Vorrang vor `line`):

| Methode | Endpoint | Auth | Zweck |
|---|---|---|---|
| GET | `/api/guess-tree?fen=&onlyPlayable=` | **AllowAnonymous** + RL | Fortsetzungen aus der Stellung, Partien (nicht Fundstellen) gezaehlt; dazu `fen` (Schluessel) und im Rohbestand `indexPending` |
| GET | `/api/guess-tree/count?fen=` | **AllowAnonymous** + RL | `{ fen, playable, library }` — fuer „Zug raten“ auf dem Analysebrett |
| GET | `/api/game-analyses/public?fen=` | **AllowAnonymous** + RL | spielbare Partien durch die Stellung |
| GET | `/api/library-games?fen=&byPosition=true` | wie bisher | Rohbestand durch die Stellung (blaettert, sortiert wie die Namenssuche) |

Eine unbrauchbare FEN antwortet 400 (`DomainValidationException`).

**Schluessel** (`GuessPositionKey`): Brett + Zugrecht + Rochade, OHNE e.p.-Feld und Zaehler — wie `RepertoireReach.Key`
und `normalizeFen` im Frontend. Zusaetzlich gehaertet fuer fremde Eingabe: die Rochaderechte werden am Brett geprueft
(König/Turm auf dem Ausgangsfeld) und als „KQkq“ geordnet — ein Editor schreibt gern „KQkq“ ueber jede Stellung —, und
ohne genau einen König je Seite gilt die FEN als unbrauchbar. Hash: die ersten 8 Byte von SHA-256.

**Zwei Quellen, zwei Wege:**

- **„Nur gerechnete“** sucht in den Stellungszeilen der Analysen (`GameAnalysisPositions`, Index `Fen, Depth`) mit dem
  Praefix „Brett Zugrecht “ und vergleicht im Speicher genau (die Spalte vergleicht ohne Gross-/Kleinschreibung). Das
  deckt die GANZE Partie ab, nicht nur die Eroeffnung. Nur freigegebene UND fertig gerechnete Partien (`PublicReady`),
  wie die Liste darunter.
- **„Alle“** liest den Stellungsindex des Rohbestands, `LibraryGamePositions` (`KeyHash, LibraryGameId, Ply` als
  Primaerschluessel, dazu `NextSan` = der Zug danach): je Partie eine Zeile je Stellung der ersten 30 Halbzuege
  (`OpeningLine` nachgespielt mit Gera.Chess). Gezaehlt wird per `EXISTS`/`COUNT(DISTINCT)` in der Datenbank.

**Gepflegt im Hintergrund** (`LibraryPositionIndexWorker`, alle 20 s, je Takt hoechstens 15 s, pausierbar):
`LibraryGames.PositionsVersion` ≠ `LibraryPositionIndexer.CurrentVersion` heisst „neu indizieren“ (Index auf der Spalte).
Neue Partien stehen auf 0; wer `OpeningLine` aendert (`LibraryGameReader.RehashBareResult`, Werkzeug `openings`),
setzt 0. Regel geaendert → `CurrentVersion` erhoehen, dann baut der Dienst alles neu. Beim ersten Start nach dem Deploy
ist das der Nachfuell-Lauf ueber ~130 000 Partien; solange er laeuft, nennt der Baum `indexPending`, und der Dialog sagt,
dass die Zahlen noch wachsen. Migration `LibraryGamePositionIndex` idempotent (`IF NOT EXISTS`), nur leere Tabelle +
Spalte.

**Oberflaeche:** Im Dialog „Nach Stellung filtern“ setzt der Knopf `input` (unter dem Brett) eine FEN; ungueltige sagt
eine Zeile unter dem Feld. Mit FEN fragt der Dialog bei jedem Zug per FEN weiter (`restart_alt` fuehrt zur
Grundstellung und zum Zugfolgen-Baum zurueck). `/guess?fen=…[&scope=all]` oeffnet den Dialog gleich an dieser Stellung
(danach faellt der Parameter aus der Adresse). Auf dem Analysebrett steht im Kopf des Eroeffnungs-Explorers (auch
zugeklappt) „Zug raten“ mit den beiden Zahlen (`app-guess-position-link`, 400 ms Ruhezeit, je Stellung gemerkt); ohne
Spielbares, aber mit Treffern im Rohbestand, oeffnet der Sprung gleich mit „Alle“.

## Stellungssuche am Analysebrett: „In welchen Partien?“ / „In welchen Büchern?“ (1.139.0)

Neben „In welchen Repertoires?“ stehen am Analysebrett zwei weitere Knöpfe; jeder öffnet einen Reiter
(`features/analysis/position-lookup/`, `app-position-lookup-tabs`), jeder Reiter schließt mit ×, gezeichnet (und
gefragt) wird nur der gewählte. Beide fragen erst nach 350 ms Ruhe (Durchklicken) und bestellen überholte Anfragen ab.
In der Grundstellung fragen sie gar nicht, sondern sagen, warum (jede Partie, jedes Eröffnungsbuch).

| Methode | Endpoint | Auth | Zweck |
|---|---|---|---|
| GET | `/api/position-search/games?fen=&source=library\|mine&minElo=&maxElo=&fromYear=&toYear=&skip=&take=` | Auth | `{ source, total, totalCapped, hasMore, games[{ id, white, black, whiteElo, blackElo, result, event, year, ply, nextSan, path }] }`. `library` = Rohbestand über `LibraryGamePositions` (erste 30 Halbzüge, Zugumstellungen), ohne Aussortierte/Dubletten; Elo-Grenze gilt für BEIDE Spieler, Jahr über `PlayedYear`. Reihenfolge Id absteigend entlang des Primärschlüssels — nach Elo sortiert kostete 1.e4 (60 000 Partien) auf Dev 10,8 s statt 0,19 s. Gezählt bis 10 000 (`totalCapped`). `path` = `/guess/<analyse>` nur für gerechnete, freigegebene Partien, sonst `null` (Panel bietet „in der Punktepartie anfordern“ → `/guess?fen=…&scope=all`). `mine` = eigene `SavedGames` mit Analyse über deren `GameAnalysisPositions` (LIKE „Brett Seite …“ + genauer Vergleich), `path` = `/games/<id>`. Seite ≤ 50. Unbrauchbare FEN → 400 |
| GET | `/api/position-search/books?fen=` | Auth | `{ totalBooks, totalDiagrams, truncated, books[{ ebookId, title, author, year, hits, diagrams[{ diagramId, page, label }] }] }` — Bücher mit einem erkannten Diagramm dieser Stellung (`EbookDiagrams`, neuer Index `IX_EbookDiagrams_Fen`, Präfix „Brett “, genau verglichen; Zugrecht nur bei `SideKnown`). Nur sichtbare Bücher (`EbookAccess.Visible`, Gruppenfreigaben; `ebooks.manage` alle). Deckel 5 000 Fundstellen, 50 Bücher (meiste Treffer zuerst), 5 Fundstellen je Buch; Links in den Leser `/ebooks/:id?page=&diagram=` |

Lichess und Lichess-Meister fragt der Partien-Reiter über den vorhandenen Explorer (`/api/explorer/games`, Elo-Stufen und
Tempo wählbar, Links wie im Eröffnungsbuch auf `/explorer/game/lichess/:id` bzw. die lokale Meisterpartie). Vereins-/Liga-
partien (LeagueHub) haben noch keinen Stellungsindex und fehlen deshalb als Quelle.
