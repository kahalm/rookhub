# Repertoires (auth)

> Ausgelagert aus `CLAUDE.md` am 2026-10-11 (Abschnitt „REST API → Repertoires (auth)“). Neue Doku zu diesem Bereich gehört HIERHER, nicht in die CLAUDE.md.

| Methode | Endpoint | Zweck |
|---------|----------|-------|
| GET | `/api/repertoires` | Alle eigenen Repertoires |
| POST | `/api/repertoires` | Neues Repertoire (`kind`: none/opening/middlegame/endgame) |
| GET | `/api/repertoires/{id}` | Repertoire mit Dateien |
| PUT | `/api/repertoires/{id}` | Metadaten ändern; `ownEditsLocked` = „Eigene Änderungen sperren“: Dateien von Hand hochladen (`POST …/files`) oder löschen (`DELETE …/files/{fileId}`) antwortet dann 409 `own_edits_locked`, Kurs-Aktualisierungen laufen weiter; allein geschickt ändert es `updatedAt` nicht. `color` = `w`, `b` oder `auto` (auch im `POST`): Trainingsfarbe des ganzen Repertoires, siehe „Farbe festlegen“ |
| PUT | `/api/repertoires/{id}/write-target` | „Schreiben in“: `{ color: "none" \| "w" \| "b" \| "both" }` (`writeTarget` in Liste und Detail, nur bei eigenen). Je Nutzer und Farbe höchstens ein Ziel, das bisherige verliert nur diese Farbe; `updatedAt` bleibt. Fremd/geteilt 404, „Prep: …“ 400 `write_target_prep`, gesperrt 409 `own_edits_locked`; Sperren nimmt das Ziel weg. Ist das Repertoire auf die andere Farbe festgelegt: 409 `repertoire_color`. 204 |
| GET | `/api/repertoires/{id}/detected-colors` | `{ white, black }`: wie viele Kapitel als Weiß bzw. Schwarz erkannt sind (aus dem Stellungsindex, ohne selbst festgelegte und ohne reine Info-Kapitel; ohne fertigen Index 0/0). Für den Hinweis im Dialog. 404 ohne Lesezugriff |
| DELETE, POST | `/api/repertoires/{id}/own-lines`, `…/own-lines/restore` | Eigene Züge entfernen und „Rückgängig“ → `schreib-repertoire.md` |
| GET, PUT | `/api/repertoires/{id}/own-lines/note` | Zeichen, Bewertung und Kommentar an einem eigenen Zug → `schreib-repertoire.md` |
| POST | `/api/repertoires/{id}/own-lines` | Eigene Linie speichern: `{ moves: ["e4","e5"], color: "w" \| "b", chapter? }` → `{ result: "added" \| "extended" \| "unchanged", lineKey }`. Nur Besitzer (404), nicht gesperrt (409 `own_edits_locked`), Schreibziel der Farbe (409 `not_write_target`), 1–200 legale Halbzüge ab der Grundstellung (400 `invalid_moves`). Geschrieben wird nur die eigene Datei `eigene-zuege.pgn`. Schon Hauptlinienanfang einer Linie der Farbe → `unchanged`; verlängert eine eigene Linie → ersetzt sie, Lernstand und Flashcard-Markierungen aller Nutzer ziehen um (Stufe bleibt, sofort fällig; ein Stand unter dem neuen Schlüssel gewinnt nur, wenn ihn eine andere Linie trägt). Kapitel mit der anderen Farbe → eigenes Kapitel „… (Weiß)“/„… (Schwarz)“ |
| DELETE | `/api/repertoires/{id}` | Löschen |
| POST | `/api/repertoires/{id}/files` | PGN hochladen (multipart, max 10 MB); `?splitLines=true` (1.174.0) zerlegt jede Partie mit Varianten in eine Partie je Linie (`PgnTreeMerger.ToLines`, siehe „Linien aus Baum“ unten), Antwort dann mit `lines`/`splitGames`/`droppedLines` |
| GET | `/api/repertoires/{id}/files/{fileId}` | PGN herunterladen |
| DELETE | `/api/repertoires/{id}/files/{fileId}` | Datei löschen |
| GET | `/api/repertoires/{id}/pgn` | Alle PGNs kombiniert; `?format=tree` (1.172.0) = ohne interne Marker zu einem Zugbaum je Startstellung zusammengeführt (`PgnTreeMerger`, „Als Baum herunterladen“), ungültiges Format 400 |
| POST | `/api/repertoires/{id}/convert-to-course` | „Repertoire → Kurs umwandeln": legt aus dem kombinierten Repertoire-PGN einen persönlichen Kurs an (`CourseRepertoireConversionService.ConvertRepertoireToCourseAsync` → `CourseService.UploadPersonalCourseAsync`). Nur bei Puzzle-PGN im Chessable-Stil (FEN + Trainingsmarker); reines Eröffnungs-Repertoire → 400, leeres Repertoire → 400 mit `code = "repertoire_empty"`. Nur der Besitzer (verschiebt/löscht das Original, außer es enthält eigene Linien: dann bleibt es und die Antwort trägt `repertoireKept: true`, siehe `schreib-repertoire.md`) |
| POST | `/api/repertoires/{id}/share` | „Repertoire mit ausgewählten Personen teilen" (Batch) `{ recipientUserIds[] }` — nur der Besitzer; Empfänger müssen befreundet sein (Admin an alle). Antwort `{ shared, skipped[] }` (Gründe `self`/`not_found`/`not_friends`/`duplicate`); Notification `repertoire_shared`. Empfänger sehen/öffnen/downloaden/trainieren es (eigener SR-Fortschritt), können es NICHT bearbeiten/löschen/weiterteilen. Sie sehen auch die Videos, die der Besitzer dazu gesichert hat (`video-archiv.md`). 403 wenn nicht Besitzer |
| GET | `/api/repertoires/{id}/shares` | Mit welchen Nutzern ist dieses eigene Repertoire geteilt (für den Teilen-Dialog); 403 wenn nicht Besitzer |
| DELETE | `/api/repertoires/{id}/share/{recipientId}` | Freigabe für einen Empfänger zurücknehmen (idempotent); 403 wenn nicht Besitzer |
| GET | `/api/repertoires/reprocess/status` | Aufbereitungs-Status der eigenen Repertoires (Admin: aller User): `{ currentVersion, total, stale, reprocessableLocally, fromCache, refetchable, needsReimport }` wie bei Kursen (`fromCache` ⊆ `reprocessableLocally` = Chessable-Repertoires mit `[ChessableOid]`), dazu `running, runTotal, runDone` des eigenen laufenden Laufs (Banner „Update läuft – noch N von M“, fragt alle 3 s nach; Lauf im Speicher des `ReprocessLauncher`, ein Neustart beendet ihn). Ohne PGN-Text gerechnet: der Marker steht gespeichert in `RepertoireFiles.HasChessableOid` (Setter von `PgnContent`; bis 1.056.x SQL-`LIKE` über alle Texte, Prod bis 14,7 s). Literal-Route vor `{id}` |
| POST | `/api/repertoires/reprocess` | Bereitet veraltete eigene Repertoires auf: Chessable-Repertoires mit `[ChessableOid]` bekommen je Datei die Zugtexte aus dem Linien-Cache (`StaleAction.Cache`, ausgeblendete Partien bleiben), dann wie alle übrigen den Versions-Mark; Chessable-Platzhalter und HTML-Reste in Kommentaren werden auch ohne Cache-Treffer im gespeicherten Text aufgelöst (`ChessableCommentText.CleanStoredPgn`, Pipeline 22; scheitert ein Repertoire, bleibt nur dieses veraltet). Angehängte Linien (RepCheck) und zusätzlich hochgeladene Dateien heben die Version eines veralteten Repertoires NICHT, nur Ersetzen bzw. die erste Datei; Chessable ohne oids wird als Re-Fetch-Job eingereiht (mit Bearer bzw. als Admin aus dem Kurs-Cache). `?localOnly=true` („Aus Cache") lässt nur den Re-Fetch aus. Läuft im Hintergrund, antwortet 202 (`{ started }`; `false` = es lief schon einer, je Nutzer höchstens EIN Lauf); Ergebnis im Log (`reprocessed, rebuiltFromCache, cacheLinesReplaced, enqueued, skipped, failed`) |
| GET | `/api/repertoires/{id:int}/flashcards` | PERSISTENT als Flashcard markierte Linien `{ lineKeys }` — Besitzer UND Freigabe-Empfänger, jeweils EIGENER Satz (404 ohne Lese-Zugriff) |
| POST/DELETE | `/api/repertoires/{id:int}/flashcards/{lineKey}` | Flashcard-Markierung einer Linie setzen/entfernen (idempotent) → `{ marked }`; LineKey = Frontend-Linien-Hash (`repertoire-line-key.util.ts`, wie SR — Re-Import mit geänderter Zugfolge lässt Markierungen ins Leere laufen, gewollt). Frontend: Checkboxen der Linienliste + „(n)"-Knopf → `/repertoires/:id/flashcards?marked=1` |
| GET | `/api/repertoires/{id:int}/training/config` | Trainer-Einstellungen dieses Repertoires für den anfragenden Nutzer: `{ effective[9], user[9], repertoire[9]?, source, lineOrder? }` — die effektiven SR-Intervalle (Override des Repertoires > global je Nutzer > Vorgabe) samt beider Ebenen und die gewählte Reihenfolge der Linien (`lineOrder`, `null` = nichts gewählt; siehe „Trainer: Reihenfolge der Linien“), seit 0.999.3 dazu `hasOpponent` (das Repertoire hat einen gespeicherten Gegner — nur dann steht `opponent` zur Wahl). Besitzer UND Freigabe-Empfänger; 404 ohne Lesezugriff |
| PUT | `/api/repertoires/{id:int}/training/line-order` | Reihenfolge der Linien im Trainer setzen `{ order }` (0.996.0) — je Nutzer UND Repertoire, auch für ein geteiltes fremdes; `order` ∈ `leastTrained`/`mostTrained`/`random`/`repertoire`/`frequency`/`opponent` (`RepertoireLineOrders.All`; `opponent` nur für ein Repertoire mit gespeichertem Gegner). 204; 400 `{ message: "Line order is not available for this repertoire." }` bei jedem anderen Wert, 404 ohne Lesezugriff |
| PUT | `/api/repertoires/{id:int}/training/skipped-chapters` | Kapitel, die der Trainer beim Lernen auslässt `{ chapters: [Name] }` — je Nutzer UND Repertoire (Besitzer ODER Freigabe-Empfänger), ersetzt die Liste, leer = alle lernen. Gelesen mit `GET …/training/config` (`skippedChapters`, `null` = keine). 204; 400 (über 1000 Kapitel, Name über 1000 Zeichen); 404 ohne Lesezugriff |
| PUT | `/api/repertoires/{id}/training/chapter-colors` | Eigene Trainingsfarbe je Kapitel (Client: offline und bei 5xx über die Offline-Warteschlange; solange etwas wartet, gilt der Stand am Gerät; vorgemerkt wird nach einem Fehler die jetzige Wahl dieser Kapitel, nicht die gescheiterte) `{ colors: { Kapitel: "w"\|"b"\|"auto" } }` (1.020.2) — je Nutzer und Repertoire (Besitzer ODER Freigabe-Empfänger, Spalte `RepertoireTrainingPrefs.ChapterColorsJson`), übergebene Kapitel überschreiben, die übrigen bleiben; verwirft das Positions-Set der Erweiterungs-Prüfung (`RepertoireAnalyzeService` vergleicht je Farbe); gelesen mit `GET …/training/config` (`chapterColors`). 404 ohne Zugriff, 400 bei anderer Farbe, Name > 200 Zeichen, > 1000 Kapitel. Client: `repertoire-color.util.ts` schreibt weiter lokal und meldet jede Festlegung an den `RepertoireTrainingService` (`setChapterColorSink`); Trainer und Linienliste arbeiten beim Öffnen den Konto-Stand ein (`mergeChapterColorsFromServer`: Konto gewinnt, nur am Gerät Bekanntes geht hoch). `auto` = zurück auf „Automatisch“: bleibt als Wert im Konto stehen, damit ein anderes Gerät seine alte Festlegung verwirft statt sie wieder hochzuladen |
| POST | `/api/repertoires/{id:int}/training/reset-lines` | Trainingsfortschritt einzelner Linien löschen `{ lineKeys }` → `{ deleted }` (Linienliste, Kapitelmenü „Fortschritt zurücksetzen“, mit Rückfrage). Nur die eigenen Zustände; Besitzer und Freigabe-Empfänger. Leere Liste = 400, NICHT „ganzer Kurs“ wie bei `make-due` — den ganzen Fortschritt löscht nur `DELETE …/training/reset`. 404 ohne Lesezugriff |
| GET | `/api/repertoires/shared-lines` | „Meine Teilen-Links" (Codereview A2-006, 25.10.2026): eigene öffentliche Linien-Links `[{ id, shareToken, title, repertoireName, repertoireId, createdAt }]`, neueste zuerst (`repertoireId` null = aus RepCheck). Frontend: Karte `profile/shared-links-card.component.ts` im Profil |
| DELETE | `/api/repertoires/shared-lines/{lineId:int}` | Linien-Link widerrufen → 204, danach `/l/{token}` 404; 404 für fremde/fehlende. Erneutes Teilen derselben Linie gibt einen NEUEN Link. Löschen eines Repertoires räumt dessen `/l/`-Links mit ab (vorher überlebten sie) |
| POST | `/api/repertoires/{id:int}/share-line` | Öffentlichen Nur-Ansehen-Link `/l/{token}` anlegen (nur Besitzer) `{ pgn, title?, chapter? }` → `{ shareToken, expiresAt }`. `chapter: true` (0.915.0) = ganzes Kapitel, je Linie eine Partie im PGN, Deckel 512 KB statt 32 KB; die öffentliche Seite zeigt dann eine Linienauswahl (Pfeil hoch/runter). **Ablauf (0.915.0): 30 Tage** (`SharedLineService.Lifetime`); dieselbe Linie/dasselbe Kapitel erneut teilen gibt denselben Token und verlängert auf 30 Tage ab jetzt (auch einen abgelaufenen). Links von vor 0.915.0 haben `ExpiresAt = null` und laufen nicht ab |
| GET | `/api/repertoires/shared-line/{token}` | Öffentlich (ohne Anmeldung): `{ title, repertoireName, pgn, createdAt, expiresAt, isChapter }`; 404 bei unbekanntem ODER abgelaufenem Token |
| POST | `/api/repertoires/position-lookup` | „In welchen Repertoires?" `{ fen }` → `{ repertoires, pendingRepertoires }`: Repertoire → Kapitel → Linie aus dem DAUERHAFTEN Stellungsindex (seit 1.106.0; `RepertoirePositionLookupService` → Tabellen `RepertoireIndexPositions`/`RepertoireIndexLines`/`RepertoireIndexStates`, eigene + geteilte Repertoires). Nur die STELLUNG zählt (Schlüssel `RepertoireReach.Key`: Brett, Zugrecht, Rochade — ohne e.p.-Feld; gespeichert als 64-Bit-Hash), Hauptlinien UND Varianten, jede Zugumstellung; je Linie bis 20 000 Stellungen, je Repertoire bis 3 Mio. Zeilen. Eine übergroße Linie verliert nur ihre eigenen überzähligen Stellungen, die folgenden Linien bleiben vollständig, die eigene Datei kommt zuerst (Fassung 5; Einzelheiten: „Obergrenzen beim Nachspielen“ unten). Gültig ist der Index eines Repertoires, solange `Repertoire.UpdatedAt` dem Stand beim Aufbau gleicht (alle PGN-Schreiber setzen es) und `RepertoirePositionIndexer.CurrentVersion` passt (Fassung 4 gilt weiter, wenn der Stand nicht gekürzt war). Fehlt er oder ist er veraltet: kleine Repertoires (≤ 512 KB, 1,5 s Budget, einzeln höchstens 10 s) baut die Anfrage selbst, die übrigen zählen als `pendingRepertoires` und kommen beim `RepertoirePositionIndexWorker` (alle 5 s, 20 s je Takt, Nachfüll-Lauf nach dem Deploy) zuerst dran; das Panel fragt dann alle 5 s still nach (höchstens 12-mal). Bis 1.105.0 baute die Suche den Index je Konto im Speicher (alle PGNs laden + nachspielen, 10 min Cache, Deckel 1 Mio. Einträge) — Prod 214 MB je Konto → 30-s-DB-Timeout → 500 „Search failed“. Antwortzeit jetzt Millisekunden; der Client bricht nach 20 s ab und meldet wie bei 504/408 „dauert zu lange“ statt „fehlgeschlagen“. Kein eigenes Rate-Limit: liest nur den Index, und das Panel lädt bei jedem Schritt durch eine Partie neu. **Begrenzt seit 1.138.3:** die Übersicht trägt je Repertoire nur die ersten 20 Linien (nach Linien-Index) plus `lineCount`, dazu `totalLines` und `readableRepertoires` (Panel: „In allen N Repertoires“ bzw. „N von M Repertoires“); mit `{ fen, repertoireId, skip, take }` kommt nur dieses Repertoire seitenweise (`take` ≤ 500, `0` = alle, Filterbrett der Detailseite). Grund: die Grundstellung steht bei Chessable-Exporten (eigene `[FEN]`) in JEDER Linie — Prod Konto 5: 63 089 Linien in 189 Repertoires, 7,7 MB JSON, alles aufgeklappt gezeichnet = 827 000 DOM-Knoten, 16 s Hänger, danach 0,5 s je Change-Detection. Ab vier Treffer-Repertoires bleibt das Panel zugeklappt; „Weitere Linien zeigen“ lädt 100 je Klick. Optional für „Linien dieser Stellung“ im Gesamtbaum: `color` (`w`\|`b`) lässt nur Linien dieser Trainingsfarbe übrig, `include`/`exclude` nur die dort gewählten Repertoires (gilt, sobald eine der Listen gesetzt ist, auch leer; `readableRepertoires` zählt dann nur diese). Ohne die Felder bleibt alles wie zuvor. Umbenennen, Art, Farbe oder Freigabe ändern den Index nicht: ein gültiger Stand bleibt gültig (`RepertoireIndexStates.SourceUpdatedAt` zieht mit). Lässt sich ein Repertoire nicht indizieren, ruht es 15 Minuten, die übrigen laufen weiter |
| POST | `/api/repertoires/merged-tree` | Gesamtbaum über mehrere Repertoires `{ fen, color: "w"\|"b", include?[], exclude?[] }` → `{ known, moves[{ san, uci, lineCount, transposition, variationOnly, repertoires[{ id, lineCount, transposition }], marks[{ sign?, evaluation?, repertoireIds[] }] }], repertoires[{ id, name, shared, prep, writeTarget, selected, pending, mainlineCount }] }`, je Zug zusätzlich `own` und `ownFile`. Details im Abschnitt „Gesamtbaum“ |
| POST | `/api/repertoires/position-comments` | Kommentare zur Stellung im Gesamtbaum `{ fen, color: "w"\|"b", include?[], exclude?[] }` → `{ pendingRepertoires, truncated, comments[{ text, moveBefore?, moveAfter?, kind, places[{ repertoireId, repertoireName, shared, chapter, lineName, gameIndex, ply, lineCount, kind }] }] }`, `kind` ∈ `chapter`/`info`/`variation`. Policy `repertoire-scan`. Details im Abschnitt „Gesamtbaum“ |
| POST | `/api/position-evaluations/lookup` | Bekannte Bewertungen für den Gesamtbaum `{ fens[] }` (höchstens 100) → `[{ fen, cp?, mate?, depth, source: "analysis"\|"lichess"\|"browser", engine? }]`, aus Sicht von Weiß; Stellungen ohne Wert fehlen. 400 bei unlesbarer FEN |
| PUT | `/api/position-evaluations` | Im Browser gerechnete Bewertung merken `{ fen, cp \| mate, depth, engine }` → 204; nur eine tiefere ersetzt die gespeicherte |
| POST | `/api/repertoires/position-tree` | Baummodus derselben Suche `{ fen, maxDepth }` → je Repertoire ein über Linien UND Varianten zusammengeführter Zugbaum ab JEDEM Vorkommen der Stellung (auch über eine andere Zugfolge; Test `LookupAndTree_TranspositionFromTheGame_FindsTheLine` mit 1.d4 d5 2.c4 e6 3.Nf3 Nf6 4.g3 gegen 1.d4 d5 2.Nf3 Nf6 3.c4 e6 4.g3) `{ repertoires[{ …, occurrences, truncated, moves[] }], truncated, paths[{ color, moves[] }] }` (`paths` = je Farbe die kürzeste Zugfolge aus der Grundstellung, für „Im Gesamtbaum öffnen“; `TreeRoutes`). Deckel (Codereview N7-001): Policy `repertoire-scan` (120/min je Konto, gemeinsam mit `similar-positions`; dazu höchstens 2 gleichzeitige Scans je Konto, 1 wartet, neuester zuerst — sonst 429); Zeitbudget 8 s je Anfrage (`TreeBudget`), danach der bisherige Stand mit `truncated: true` der ANTWORT; `truncated` je Repertoire heißt nur Knoten-Obergrenze (`MaxTreeNodes` 1500 je Repertoire, seit 1.138.3 zusätzlich `MaxTreeNodesTotal` 10 000 je Antwort — danach je weiteres Repertoire nur `MinTreeNodesPerRepertoire` 30; ab vier Repertoires zugeklappt); das Panel bestellt eine überholte Anfrage ab; der Durchlauf endet mit der abgebrochenen Anfrage |
| POST | `/api/repertoires/similar-positions` | Ähnlichkeitssuche (`RepertoireSimilarityService`, Metrik `PositionSimilarity`) `{ fen, preset?, minScore?, limit?, includeMirrored?, sameSideToMove?, repertoireIds?, move?, onlyWithMove? }` → `{ matches[], preset, minScore, limit, compared, move, onlyWithMove, truncated }`. Deckel wie `position-tree` (Policy `repertoire-scan`, Zeitbudget 8 s `Budget`, dann `truncated: true` mit den Treffern des schon verglichenen Teils). Der Brett-Walk (`RepertoireLineSource.WalkPositions`) hört nach `MaxPositionsPerLine` (400) je Linie auf, statt die Linie ohne Meldung zu Ende zu spielen |
| GET | `/api/explorer/position?fen=&source=&database=&ratings=&speeds=` | **Eröffnungs-Explorer des Analysebretts** (0.504.0, `ExplorerController`, nur angemeldet): Zugstatistik EINER Stellung `{ status, retryAfterSeconds?, source, database, total, white, draws, black, opening?, eco?, moves[{ uci, san, games, white, draws, black, averageRating?, opening?, eco? }] }`; `status` ∈ `ok`/`tokenMissing`/`tokenInvalid`/`rateLimited`/`failed` (immer 200), keine FEN / unbekannte Auswahl → 400. `ratings`/`speeds` als Komma-Liste. Dieselbe Datenstrecke wie der Lochfinder (`RepertoireExplorerService.PositionAsync`). `recent=true` zählt nur die letzten fünf Jahrgänge (Meister, `since=JJJJ`) bzw. die letzten zwölf Monate (Lichess, `since=JJJJ-MM`), für den Trend im Gesamtbaum: eigener Speicherschlüssel (`…recent|`, 30 statt 90 Tage gültig), online ein eigener Topf je Konto (`Explorer:TrendPerAccountPerMinute`, Vorgabe 10; gespeicherte Stellungen zählen nicht) und nur, solange die Lichess-Leitung mehr als 5 freie Anfragen hat; sonst `status: rateLimited`, nie 429 |
| GET | `/api/explorer/games?fen=&source=&database=&ratings=&speeds=` | Eine Handvoll Partien (≤ 5), die die Stellung erreicht haben (0.505.0): Meister = die bestbewerteten, Lichess = bestbewertete + jüngste, ohne Doppelte `{ status, retryAfterSeconds?, games[{ id, white, whiteRating?, black, blackRating?, winner?, date?, speed?, url?, path? }] }`. `top=` (0.981.0, nur `database=masters`): statt der fünf bis zu 15 der bestbewerteten Partien (wer nach Elo nachzählt, braucht mehr als fünf — so zählt `GameMasterBook`); ohne den Parameter bleibt die Antwort wie bisher. `path` (0.980.0) = seiteninterner Pfad der Ansicht „Meisterpartie“ `/explorer/game/masters/<id>`, nur bei LOKALEN Meisterpartien (dort fehlt `url`); die Explorer-Tabelle des Analysebretts verlinkt ihn, die Partie-Zusammenfassung nimmt ihn als Linkziel an (`docs/api/partie-zusammenfassung.md`, „Links auf Meisterpartien“). Der Client fragt die Stellung NACH einem Zug = die Partien mit diesem Zug. Nur Arbeitsspeicher (1 h), kein DB-Speicher. `url` fehlt bei LOKALEN Meisterpartien (Lumbra — die Kennung gibt es auf lichess.org nicht) |
| GET | `/api/explorer/master-games/{id}` | **Eine Meisterpartie des lokalen Explorers** (0.980.0, `ExplorerMasterGameController`, **ohne Anmeldung**, Policy `anonymous-tournament`) → `{ id, pgn }` (PGN mit Kopfzeilen, vom lila-openingexplorer `masters/pgn/{id}`). `id` = genau 8 Zeichen `A–Z a–z 0–9`, sonst 400 ohne Anfrage an den Explorer; unbekannt 404; Explorer nicht eingerichtet/erreichbar 503. Ein Tag im Arbeitsspeicher. Ansicht dazu: `/explorer/game/masters/:id` (`?ply=`). |
| GET | `/api/explorer/paths?fen=&maxPlies=20&source=local` | **Zugfolgen zu einer Stellung** (0.723.0, `ExplorerPathFinder`, LeagueHub-Zugeditor): die häufigsten Wege von der Grundstellung zu `fen` (Brett + Seite am Zug, Rochade/e.p. egal) NUR aus dem LOKALEN Explorer → `{ opening?{ eco, name }, games, paths[{ moves (SAN), uci, estGames, share }], searched, queries, cached, truncated, failed, otherSideGames }`, höchstens 10 nach `estGames`; `cached` (0.727.3) = Antworten aus dem Speicher statt vom Explorer (nur Information); `otherSideGames` (0.724.1) = Partien derselben Stellung mit der ANDEREN Seite am Zug, nur gefragt bei weniger als 1000 Partien oder ohne Zugfolge (sonst `null`). 400 `reason` ∈ `noLocalExplorer`/`invalidFen`/`onlyLocal`; Rate-Limit `explorer-paths` (10/min je Konto). Regeln unter „LeagueHub — Aufstellungen je Runde + erste Züge" |
| GET | `/api/repertoires/explorer/sources` | Welche Explorer-Quellen es gibt `{ online, local, localRatings[], localSpeeds[] }` — `local` nur mit `LichessExplorer:LocalUrl` (0.503.0) |
| POST | `/api/repertoires/{id:int}/explorer-analysis` | **Lochfinder + Linien-Häufigkeiten** (0.502.0) `{ color?, chapterColors, database, ratings[], speeds[], thresholdPercent, includeHoles, includeLineFrequencies }` (+ `source`: `online`/`local`, 0.503.0) → `{ complete, positionsAnalyzed, positionsPending, rateLimited, retryAfterSeconds?, tokenMissing, tokenInvalid, fetchFailed, holes[], lineFrequencies? }`. Antwortet nach ~20 s Abfragezeit mit dem bisherigen Stand (`complete: false`) — der Client fragt erneut, das Abgefragte liegt im Speicher. Lesend: Besitzer ODER Freigabe-Empfänger (sonst 404); ungültige Auswahl → 400. Siehe „Lochfinder" unten |


**Deckel je Konto für die Online-Quelle** (Codereview N7-003): `GET /api/explorer/position`, `GET /api/explorer/games` und
`POST …/explorer-analysis` zählen bei Quelle `online` (auch leer = Vorgabe) gemeinsam gegen `Explorer:OnlinePerAccountPerMinute`
(Vorgabe 30) je Konto und Minute (`ExplorerOnlineQuota`, Singleton) — die Lichess-Leitung ist global, ein Konto konnte sie
sonst dauerhaft belegen. Darüber 429 wie bei jeder Policy (`{ message, code: "rate_limited", retryAfterSeconds }` +
`Retry-After`, Log über `RateLimitRejectionHandler` mit Policy `explorer-online`). `source=local` hat seit R4-018 einen
eigenen, weiteren Topf (`Explorer:LocalPerAccountPerMinute`, Vorgabe 300, Policy `explorer-local`), und `LocalExplorerClient`
schickt prozessweit höchstens 16 Abfragen zugleich an den lokalen Explorer (`MaxConcurrent`; wer länger als 30 s auf einen
Platz wartet, bekommt `null` wie bei „nicht erreichbar") — die Platte des lokalen Explorers teilen sich alle Konten.
## Farbe festlegen

Spalte `Repertoires.Color` (`w`/`b`, leer = automatisch). Es gilt überall dieselbe Rangfolge, die genauere Angabe gewinnt:

1. Kapitel, vom Nutzer selbst gesetzt (`RepertoireTrainingPrefs.ChapterColorsJson`, je Nutzer)
2. Repertoire, vom Besitzer gesetzt (für alle Leser)
3. erkannt: Mehrheit der `[ChessableColor]`-Köpfe, sonst die Seite des letzten Halbzugs

- Eine gesetzte Farbe schlägt auch `[ChessableColor]` und gilt für Info-, Partien- und Übungskapitel mit. Auf „Automatisch“ zählt ein Kapitel ohne Kopf
  in Prüfung und Buchzügen für beide Farben, der Trainer rät weiter.
- Gerechnet wird in `RepertoireChapterColors`, im Browser in `chapterColorsOf` (gleiche Regel, Tests auf beiden Seiten mit denselben
  Werten). Der Stellungsindex speichert nur die erkannte Farbe, die gesetzte kommt in `RepertoireColorFilter` dazu.
- Umstellen lässt `updatedAt` stehen (sonst würde neu indiziert) und verwirft die Zwischenspeicher von Besitzer und Lesern. Als Schreibziel
  bleibt nur die gesetzte Farbe; fällt dabei eines weg, meldet es die Übersicht.
- „Prep: …“ bekommt beim Anlegen und Ersetzen die Farbe seiner Linien (`TrainingLinesService.CreateRepertoireAsync`). Beim Ersetzen gehen
  die eigenen Kapitelfarben des Nutzers auf `auto` zurück.
- `GET …/training/config` liefert `repertoireColor`, Liste und Einzelansicht `color`.

## Neues Repertoire aus Auswahl (0.809.0)

Wunsch 2026-10-19: „mehrere kapitel oder/und lines markieren und ein neues repertoir daraus machen". Linienliste →
⋮ der Leiste → „Neues Repertoire aus Auswahl…" öffnet `CreateSubsetDialogComponent`: Kapitel ankreuzen (= alle seine
Linien, dreistufig) und/oder einzelne Linien; vorgewählt sind die als Flashcard **markierten** Linien (die Markierung
selbst bleibt unberührt). Reine Client-Sache, kein neuer Endpunkt: `POST /api/repertoires` (Name, Beschreibung
„Auswahl von n Linien aus …", **privat**, `kind` und `useForExtension` wie die Quelle) + `POST /api/repertoires/{id}/files`
mit `auswahl.pgn` = die ORIGINALabschnitte (`viewerService.rawGames`, `repertoire-subset.util.ts`, Repertoire-Reihenfolge,
jeder einmal; Varianten, Kommentare, `[FEN]` und interne Marker `[%alt]`/`[%info]` bleiben). Die effektiven
Kapitelfarben der Quelle (auch automatisch erkannte) werden als lokale Overrides fürs neue Repertoire gesetzt. Geht auch
aus einem nur geteilten Repertoire (die Kopie gehört dann dem Nutzer). Während des Einlesens großer Repertoires gesperrt.

## Großes PGN parallel lesen (0.810.0)

Repertoire 16 auf Prod (4,9 MB, 817 Abschnitte) zählte beim Öffnen ~5 s hoch; ~80 % der Zeit ist chess.js (jeder Zug wird
gespielt). `shared/pgn-viewer/pgn-parse-pool.ts` → `parsePgnTextParallel`: Abschnitte in Stapeln (`BATCH` 20) an bis zu 4 Web
Worker (`pgn-parse.worker.ts`, Kerne − 1), Ergebnis in Textreihenfolge, Züge bekommen danach wieder den `Move`-Prototyp
von chess.js. Rückfall auf die Portionen im Hauptthread (`parsePgnTextWithSourceAsync`): ohne `Worker`, unter
`MIN_GAMES_FOR_WORKERS` (120) Abschnitten oder wenn kein Worker startet; scheitert ein Worker unterwegs, liest der
Hauptthread dessen Stapel. Genutzt von der Detailseite (`RepertoireViewerService.loadPgnAsync`) und dem Trainer. Gebündelt
über `webWorkerTsConfig` (`tsconfig.worker.json`, nur Projekt `app`); CSP `worker-src 'self'` reicht. Gemessen in Chrome
(16 Kerne): 2 348 ms → 721 ms.

## Baum: Pfeile + Ziehen auf dem Brett (0.834.0)

Wunsch 2026-10-25: alle Fortsetzungen im Baum als Pfeile, Pfeilgröße = Häufigkeit auf Lichess, im Brett-Vollbild immer an,
Figuren ziehen folgt den Linien. Rein Frontend: `repertoire-tree-arrows.util.ts` (`treeArrows`: Breite
`ARROW_MIN`…`ARROW_MAX` = 3…18 nach √(Partien/max) aus der schon geladenen Baum-Beliebtheit `treePopularity`, SAN über
`canonSan` abgeglichen; ohne Explorer-Daten `ARROW_UNIFORM` 9). `BoardArrow.lineWidth` → chessground `modifiers.lineWidth`.
`ChessBoardComponent` meldet `fullscreenChange` (nur eigenes Brett-Vollbild) und hat `resync()` für abgewiesene Züge.
Detailseite: Brett im Baum spielbar, `onTreeBoardMove` → `treeService.selectChild`; Schalter in localStorage
`rh.repertoire.treeArrows`.
Zurück (0.835.0): im Brett-Vollbild Knopf `.tree-fs-back` (über `ng-content select="[boardFsOverlay]"` der Brett-Komponente in deren Vollbild-Teilbaum), dazu Pfeil links im Baum → `treeBack()` = `treeService.goUp()`.
Eigene Züge (0.837.1): ist in der Baum-Stellung die Seite des Repertoires am Zug (Brett-Ausrichtung = Kapitelfarben), richtet sich die Pfeilbreite nach der Linienzahl je Zug (`TreeChild.count`), nicht nach Lichess (`treeArrows(…, ownMove)`).

## Trainer: Fehler stehen lassen, Fehlerzähler, Tipp, Überspringen (0.886.0)

Wünsche des Users 07.11.: „bei einem falschen zug lass die stellung stehen", „wenn ich einen falschen zug mache schreib wie
oft der schon falsch war", „hintfunktion", „button skip line", „beim playable move … länger stehen lassen", „link zur
chessable line".

- `GET /api/repertoires/{id:int}/training/chessable-misses` (Lesezugriff wie das PGN, sonst 404) → `{ "<oid>": [{ mid, mode,
  count, last }] }`: aus `ChessableSessionMoves.MovesJson` (`wrong[]` je `mid` und `practiceMode`, über alle Durchläufe
  summiert, `last` = zuletzt falsch gespielter Zug wie mitgeschnitten), nur oids, die im PGN des Repertoires als
  `[ChessableOid]` stehen, nur Linien mit Fehlern; EINE Abfrage je Repertoire (`ChessableLineHistory.MissesByOidAsync`). Der
  Trainer lädt das einmal (nur wenn das PGN `[ChessableOid` enthält) und rechnet `mid` mit Farbe und Startseite der Linie in
  den Halbzug um (`repertoire-trainer-misses.util.ts`): 2·mid (+1 Schwarz, −1 wenn die Linie mit Schwarz beginnt).
- Nach einem Fehlzug zeigt der Trainer „Hier auf Chessable schon n× falsch — zuletzt mit 7…Sc6" (nur Einträge der eigenen
  Farbe) und „Diese Linie in RookHub: bisher n× falsch" (`lapses` der SR-Karte — RookHub speichert Fehler je LINIE, nicht je
  Zug); ohne Daten nichts. Der falsche Zug bleibt rot stehen, Brett gesperrt; „Nochmal"/Tippen/Leertaste/Enter nimmt ihn
  zurück (der Fehler bleibt offen wie vorher: „Mausrutscher" verzeiht, ein Neuversuch zählt ihn).
- `POST …/training/line-review` hat `hinted` (bool): fehlerfrei, aber mit Tipp → die Karte rückt NICHT vor (Stufe bleibt,
  mindestens 1; weder `Reps` noch `Lapses`), fällig nach dem Intervall ihrer Stufe (`ScheduleLevel(…, hinted)`, Spiegel
  `applySrReview(…, hinted)` für offline). Ein Fehler in der Linie schlägt den Tipp (Stufe 1). Begründung: das SR-Modell
  kennt nur richtig/falsch; „falsch" hätte die Karte auf Stufe 1 geworfen und als Fehlversuch gezählt — der Tipp soll aber
  ausdrücklich kein Fehler sein, nur kein Fortschritt.
- Tipp (💡, Taste H, nur Abfragen, auch `?opponent=`): Stufe 1 grünes Startfeld, Stufe 2 grüner Pfeil, Stufe 3 spielt den
  Zug und rückt weiter (ohne „richtig"-Zähler). Sitzungszähler `hints`, nicht `wrong`.
- „Linie überspringen" (Taste S): ohne SR-Bewertung zur nächsten Linie der Warteschlange (im Gegner-Modus ist die
  Warteschlange die Gegner-Reihenfolge); hatte die Linie schon einen Fehler (auch einen noch offenen), geht `correct: false`
  raus. Im „Linie fertig"-Kasten = „Weiter".
- „Linie pausieren" (Taste P, 0.889.0): wie Überspringen (keine Bewertung, ein schon gemachter Fehler geht als
  `correct: false` raus), dazu `POST …/training/pause { lineKeys: [key], paused: true }` und die Linie verlässt die
  Warteschlange (Gegner-Modus: nächste in Gegner-Reihenfolge). Snackbar „Rückgängig" → `paused: false`, Linie wieder an die
  aktuelle Stelle. Lokal sofort gespiegelt (Offline-Kopie, `applyPause`), offline/bei Fehler über die Offline-Queue; eine
  Bewertungsantwort dreht die lokale Pause nicht zurück. Pausierte Linien fehlen in Abfragen, Lernen UND der
  Gegner-Reihenfolge; nur eine ausdrücklich gewählte (`?line=` bzw. Gegner-Einstieg) erscheint, mit Hinweis „pausiert"
  (dann kein Pausieren-Knopf). „Überspringen" lässt Pool/Pause unverändert — die Linie kommt in der nächsten Runde wieder.
- Nachbetrachtung (0.890.0): im „Linie fertig"-Kasten (`LINE_DONE`, alle Modi) durch die gespielte Linie klicken —
  `TrainerSessionState.reviewPly` (0 … `currentPly`), Brett/letzter Zug/Formen/Kommentar über `viewFen`/`viewLastMove`/
  `annotationShapes`/`reviewComment`; ◀ ▶-Knöpfe, ←/→/Pos1/Ende (nur dort, lösen kein „Weiter" aus), Klick auf einen Zug.
  Schalter „Engine" (`rookhub_rep_train_review_engine`, Vorgabe aus) → `TrainerReviewEngine` nutzt den
  `AnalysisEngineService` des Analysebretts (MultiPV 1; Bewertungsleiste quer + beste Linie), startet/stoppt bei jedem
  Zustandswechsel über `syncReviewEngine`; offline deaktiviert. „Im Analysebrett öffnen" = `/analysis?fen=&moves=<UCI>&orientation=`
  im neuen Tab. Die SR-Bewertung geht wie bisher beim Linienende raus; Durchklicken ändert nichts.
- Geduldeter Zug (`[%alt]`) steht 3,5 s (`TOLERATED_HOLD_MS`) mit „Auch spielbar — jetzt den Hauptzug.", Klick/Leertaste/
  Enter überspringt.
- Linien mit `[ChessableOid]` zeigen hinter dem Linienlabel einen Textlink „Chessable" (`https://www.chessable.com/variation/<oid>/`).

## Trainer: Lernen in Portionen (#88)

„Lernen einstellen“ (⋮ des Trainers und Statuszeile im Lern-Modus, `LearnSettingsDialogComponent`): `rookhub_rep_train_learn` =
`{ size, even, passes, whole, onlyNew, read }`, gilt für alle Repertoires und wandert mit dem Konto. Vorgabe `size` 1 = Zug für Zug, drei Durchgänge.

- Ab `size` 2 mit `read` (Vorgabe): Phase `READ`, die Leseansicht zeigt den Text bis zum Ende der Portion, `playPortion()` (Hauptknopf, Leertaste, R)
  beginnt das Spielen; „L“ zeigt dabei den gesuchten Zug. Bei `size` 1 wartet der gezeigte Zug auf „Weiter“.
- Ohne `read` führt der Trainer die Züge der Portion der Reihe nach vor (Kommentare halten an). Danach `passes`-mal aus dem Gedächtnis spielen, dann die nächste
  Portion. Bei mehreren Portionen mit `whole` zum Schluss einmal alles am Stück; erst danach kommt sie in den Übungspool.
- `learnPortions(moves, size, even)` zählt eigene Züge. Gleichmäßig bei 7: 8 → 4 + 4, 9 → 5 + 4, 15 → 5 + 5 + 5; sonst 9 → 7 + 2.
- Beim Spielen aus dem Gedächtnis (`TrainerSession.fromMemory`, auch in den Wiederholungen Zug für Zug) stehen der gesuchte Zug und sein
  Kommentar nicht da. Ein falscher Zug zeigt den richtigen noch einmal.
- `onlyNew` (Vorgabe aus): die Linie beginnt mit dem Gegnerzug vor dem ersten eigenen Zug, den noch keine gelernte Linie (im Pool) dieses
  Repertoires in derselben Stellung enthält (`LearnedMoves`, auch über Zugumstellungen); Wiederholungen und Schlussrunde bleiben in
  diesem Teil. Sind alle eigenen Züge bekannt, bleibt der letzte. Eine Linie, die schon im Pool ist, wird ganz gelernt. Abfragen
  fragt weiter die ganze Linie.
- Neue Werte beginnen die laufende Linie von vorn.
- **Zug zurück** (Leiste unter dem Brett, Taste ←; `TrainerSteps`, `TrainerSession.stepBack`): zum vorigen Halt, also zum vorigen eigenen Zug oder zum Kommentar der Antwort. Beim
  Ansehen bleibt der Zug dann stehen, bis man weitertippt; aus dem Gedächtnis wird er noch einmal gespielt.
- **Was ist neu** (`LearnedMoves.novelty`): Vergleich je Farbe und Stellung mit den Linien im Pool, auch über Zugumstellungen; einmal je Linie bestimmt.
- **Alternativen** (`LineBranches`, `app-line-branches`): beim Lernen der Weg über die Verzweigungen bis zum gezeigten Zug (`path`) und die Züge der letzten, je mit Zahl der Linien und
  der gelernten. Ein Klick zeigt die Stellung (`TrainerPeek`): die Sitzung ruht und geht danach dort weiter. „Diese Linie lernen“
  (`TrainerSession.jumpTo`) zieht eine noch nicht gelernte Linie mit diesem Zug vor, die laufende kommt danach von vorn.
- **Entscheidungen** (`/repertoires/:id/decisions`, `decisions/`): Stellungen, in denen das Repertoire mehrere eigene Züge hat, zum Vergleichen und Festlegen.
  Gespeichert je Nutzer und Repertoire (`RepertoireTrainingPrefs.DecisionsJson`, auch in der Offline-Kopie): `PUT …/training/decisions`
  `{ choices: { "w|Brett Zugrecht Rochade": "UCI" oder mehrere mit Leerzeichen (höchstens 8) }, lines: { Schlüssel: bool } }`, gelesen mit `decisions` aus `GET …/training/config`. Leer = alle lernen, mehrere = jeder davon gilt,
  `lines` = Ausnahmen für einzelne Linien. 404 ohne Lesezugriff, 400 ungültig (höchstens 1000 Stellungen, 5000 Linien).
  Ohne Entscheidung ändert sich nichts. Mit Entscheidung ruht beim Lernen UND Abfragen jede Linie mit einem abgewählten Zug, der Lernstand bleibt.
  Ausnahme (`DecisionScope`): Entsteht eine spätere Stellung der Linie auch nach dem gewählten Zug (das Repertoire zeigt es, oder die beiden Züge lassen sich
  binnen zwei Zügen tauschen) und kommt danach noch ein eigener Zug, beginnt die Linie dort (`enterAt`). Ein ausdrücklich gewähltes Kapitel, eine Linie,
  Stellung oder ein Gegner geht vor. Empfehlung (`Fork.recommended`): die anderen Züge heißen im Titel „Alternative“ mit Zugnummer, sonst steht nur einer im Quickstarter.
- **Kapitel zum Lernen** (`LearnChaptersDialogComponent`, `learn-chapters.ts`): Knopf in der Kopfleiste beim Lernen, unter 1120 px im ⋮. Gespeichert sind die
  AUSGELASSENEN Kapitel je Nutzer und Repertoire (`RepertoireTrainingPrefs.SkippedChaptersJson`, auch in der Offline-Kopie): ein neues Kapitel wird
  gelernt. Schnellwahl „Nur/Ohne Quickstarter“, wenn Kapitel so heißen. Gilt nur fürs Lernen; schon Gelerntes wird weiter abgefragt. `?chapter=`, `?line=`,
  `?position=` und ein Gegner gehen vor. Die Alternativen und ihr Lernstand zählen nur, was gerade gelernt wird (`learnScope`);
  eigene Züge von außerhalb (Kapitel ausgelassen, Linie ruht) stehen als `outside` dahinter, Gegnerzüge nicht.
- **Gleiche Linie in zwei Kapiteln** (Kurzfassung und ausführlich): ein Lernstand, je Sitzung einmal, beim Lernen und beim Abfragen (`uniqueLines`,
  Zugfolge und Farbe). Pausieren gilt deshalb für beide Stellen.
- **Züge in Kommentaren** (`LineComments`, `app-comment-parts`): zerlegt wie in der Leseansicht (`splitLineComment`); ein Klick zeigt die Stellung über
  `TrainerPeek.showCommentMove`, die Sitzung ruht so lange.
- **Leseansicht** (`TrainerReading`): beim Lernen jederzeit, solange stehen die Timer; `TrainerSession.resume` macht dort weiter. Nach der gelernten
  Linie von selbst, beim Abfragen nur auf Knopfdruck bei fertiger Linie.

Tasten des Trainers (`repertoire-trainer-keys.ts`): Leertaste/Enter weiter, H Tipp, S überspringen, P pausieren, K Kommentare, nach einem Fehlzug
M Mausrutscher und L Lösung zeigen, R Leseansicht, beim Lernen ← Zug zurück und → weiter, bei fertiger Linie ←/→/Pos1/Ende blättern, E Engine, A Analysebrett.

## Trainer: Reihenfolge der Linien (0.996.0)

Wunsch des Users 19.11.: „wenn ich ein repo reviewe und er hat lines die schon 1 mal trainiert wurden und welche die noch
0 mal waren, die mit 0mal als erstes bringen … aka sortiere nach zeit die das braucht bis es wieder kommt wenn ich es löse“
und „beim train auch einstellbar … irgendwo im menu für das repo umstellbar: reihenfolge. random, nach reihenfolge im repo,
wenig trainerte zuerst, viel trainierte zuerst“.

**Eine Einstellung je Nutzer UND Repertoire**, sechs Werte (`LINE_ORDERS` in `repertoire-line-order.ts` ↔
`RepertoireLineOrders.All`, handgespiegelt mit literalen Tests auf beiden Seiten; der sechste, `opponent`, seit 0.999.3
und nur für Repertoires mit gespeichertem Gegner — siehe „Trainer gegen den gespeicherten Gegner“ unten):

| Wert | Name | Regel |
|---|---|---|
| `leastTrained` | Wenig trainierte zuerst — **Vorgabe** | kürzeste Wiederkehr zuerst: Sortierschlüssel ist das Intervall, das die Linie bekäme, WENN sie jetzt richtig gelöst wird = Intervall der Stufe `min(Stufe + 1, 9)` aus den EFFEKTIVEN Intervallen (`hoursUntilReturnIfSolved`, Spiegel von `ScheduleLevel`). Mit den Vorgabe-Intervallen also Stufe 0 vor 1 vor 2 …; bei frei eingestellten Intervallen entscheidet die Zeit, nicht die Stufennummer. Kein Zustand = Stufe 0 |
| `mostTrained` | Viel trainierte zuerst | die Umkehrung |
| `random` | Zufällig | gemischt (das Verhalten der Abfrage bis 0.995.0) — auch im Lernen-Modus |
| `repertoire` | Reihenfolge im Repertoire | wie im PGN |
| `frequency` | Häufigste zuerst | absteigend nach Linien-Häufigkeit (Lichess-Explorer, `TrainerFrequencyLoader`), Linien ohne Wert zuletzt — der frühere Geräte-Schalter. OHNE Häufigkeiten (offline, kein Token, Abruf gescheitert) gilt die Vorgabe |
| `opponent` | Nach dem Gegner | in der Reihenfolge des GESPEICHERTEN Gegners (wahrscheinlichste zuerst, was er nicht kennt dahinter in Repertoire-Reihenfolge). Nur wählbar, wenn das Repertoire einen gespeicherten Gegner hat (`GET …/training/config` → `hasOpponent`; der Server lehnt den Wert sonst mit 400 ab); OHNE Gegner-Sitzung (offline, Gegner inzwischen entfernt) gilt die Vorgabe |

- **Gleichstand** (gleiche Wiederkehr bzw. Häufigkeit): beim Abfragen zufällig oder in Repertoire-Reihenfolge, „Bei Gleichstand“ im selben
  Dialog (`rookhub_rep_train_ties`, für alle Repertoires, wandert mit dem Konto; Vorgabe zufällig).
  Die Sortierung ist stabil. Eine reine Funktion: `orderLines(lines, rule)` in `repertoire-trainer-queue.util.ts`.
- **Geltung**: Abfragen (fällige Pool-Linien) und Lernen (ungelernte Linien: `leastTrained`/`mostTrained` ergeben dort die
  Repertoire-Reihenfolge). „Beim Lernen: Wie im Repertoire“ im selben Dialog nimmt das Lernen aus (`orderApplies`,
  `rookhub_rep_train_learn_order`, gespeichert wie der Gleichstand; Vorgabe „Wie beim Abfragen“). **Unberührt**: die
  AUSDRÜCKLICHE Gegner-Sitzung (`?opponent=`, Reihenfolge des Gegners ohne Fälligkeit) und eine ausdrücklich gewählte
  Einzellinie (`?line=`). Gegen den GESPEICHERTEN Gegner eines „Prep: …“ gilt die Einstellung seit 0.999.3 (Abschnitt unten).
- **Jeder Neuaufbau** geht durch dieselbe Stelle (`buildQueue` → `ordered`): Start, Moduswechsel, „Erneut trainieren“,
  „Alle jetzt fällig machen“/„Alle in den Pool“, Zurücksetzen, Wechsel der Reihenfolge. `extendQueue` gibt es nur in der
  ausdrücklichen Gegner-Sitzung, `continueQueue` nur gegen den gespeicherten Gegner. Nach „Übungszyklen“ → Speichern holt der Trainer die Intervalle neu; sie gelten ab dem nächsten Aufbau.
- **Speicherung**: Tabelle `RepertoireTrainingPrefs` (UserId + RepertoireId eindeutig, `LineOrder`), gelesen mit
  `GET …/training/config` (`lineOrder`, `null` = nichts gewählt — die Vorgabe wird NICHT gespeichert), geschrieben mit
  `PUT …/training/line-order`. Besitzer und Freigabe-Empfänger haben je ihre eigene Zeile (wie der SR-Fortschritt). Der
  Server prüft den Wert gegen die Liste (400) und reiht selbst nichts — Linien, Fälligkeit und Häufigkeiten liegen im Frontend.
  Der Trainer holt die Konfiguration seit 0.996.0 beim Öffnen mit (ein Abruf: effektive Intervalle + Reihenfolge; ein Ausfall
  hält ihn nicht auf → Werte der Offline-Kopie bzw. Vorgaben).
- **Alter Schalter „Häufigste zuerst“** (Gerät, `rookhub_rep_train_freq_order`): wird nur noch gelesen. Ist er an und für
  das Repertoire nichts gewählt, gilt `frequency` weiter (`effectiveLineOrder`); jede Wahl für das Repertoire schlägt ihn.
- **Offline**: die Offline-Kopie trägt `lineOrder` (beim Herunterladen, beim Online-Öffnen des Trainers und beim Speichern
  im Dialog nachgezogen); fehlend/unbekannt = Vorgabe, `frequency` = Vorgabe (keine Häufigkeiten). Umstellen geht offline
  nicht (kein Knopf) — die Wahl liegt am Server.
- **Oberfläche**: EIN Dialog `TrainOrderDialogComponent` (`openTrainOrderDialog`) — (a) Knopf mit der geltenden Reihenfolge in
  der Kopfleiste des Trainers (wo der Umschalter saß; die Wahl baut die Sitzung neu auf, ein laufender Häufigkeits-Abruf wird
  abgebrochen), (b) „Reihenfolge im Training“ im ⋮ der Linienleiste der Detailseite, (c) erster Eintrag im ⋮ der
  Repertoire-Karte (auch geteilte Repertoires). Speichern scheitert → Snackbar, Dialog bleibt offen. Gestaltung: `docs/DESIGN.md` 5.6/8.1.
- **Kein zweiter Ort** reiht fällige Repertoire-Linien: kein Backend-Endpunkt gibt eine Reihenfolge vor
  (`GET …/training/lines` liefert Zustände ungeordnet), es gibt keine Abfrage über mehrere Repertoires und keinen
  Dashboard-Einstieg mit eigener Warteschlange; der Abweichungs-Trainer (`/repertoires/deviations`) hat kein SR.

## Trainer gegen den gespeicherten Gegner eines „Prep: …"-Repertoires (0.999.3)

Wunsch des Users 19.11. (Repertoire „Prep: …“ mit `OpponentJson`): „wenn ich bei …/repertoires/308/train auf review gehe
bringt er immer alle lines. sollte hier nur die fälligen bringen. einzige ausnahme: nicht trainierte sind auch fällig.“
Bis 0.999.2 war der Trainer eines solchen Repertoires (ohne `?opponent=` in der Adresse, `useStoredOpponent`) dieselbe
Sitzung wie von der Spielerkarte: ALLE Linien der Farbe in der Reihenfolge des Gegners, unabhängig von Fälligkeit und
Modus — und die Reihenfolge-Einstellung wirkte dort nicht. Seit 0.999.3 sind es zwei Sitzungsarten:

| | Abfragen | Lernen | Reihenfolge | Knopf „Reihenfolge“ |
|---|---|---|---|---|
| **gespeicherter Gegner** (Prep-Repertoire über „Trainieren“, `/repertoires/:id/train` ohne `?opponent=`) | nur FÄLLIGE (`isStateDue`) und noch NIE TRAINIERTE (kein Zustand bzw. nicht im Pool) Linien der Farbe, nie pausierte — `isStateDueOrUntrained` | alle Linien der Farbe (zum Durchgehen) | die gewählte (`orderLines`), Vorgabe `leastTrained`; bei Gleichstand von `leastTrained`/`mostTrained` die Reihenfolge des Gegners statt Zufall/PGN (untrainierte zuerst, darin die wahrscheinlichsten; dann Stufe 1 nach Wahrscheinlichkeit …) | ja, mit sechs Werten |
| **ausdrücklicher Gegner** (`?opponent=` von der Spielerkarte: Linie anklicken, „Alle trainieren“) — unverändert | alle Linien der Farbe | alle Linien der Farbe | die des Gegners; mit `?line=` ab dieser Linie | nein |
| **ohne Gegner** — unverändert | fällige Pool-Linien | ungelernte Linien | die gewählte | ja, fünf Werte |

- **Einstiegslinie** (`?line=`) in der Sitzung gegen den gespeicherten Gegner: kommt immer und zuerst (auch nicht fällig oder
  pausiert), danach ALLE übrigen Linien der Regel in der gewählten Reihenfolge — es wird nichts „ab der Linie“ abgeschnitten
  (das macht nur die ausdrückliche Sitzung). Reine Funktion: `storedOpponentLines` in `repertoire-trainer-queue.util.ts`.
- **Reihung des Gegners lädt noch / Abruf gescheitert** (`opponentRank` null): Gleichstand in Repertoire-Reihenfolge, Hinweis
  `opponentFailed`; ohne Einstiegslinie wartet der Trainer auf die Reihung (wie bisher). Kommt sie nach, während die
  Einstiegslinie läuft, wird nur der Rest neu gereiht — die laufende Linie springt nicht (`continueQueue`: alles bis zur
  laufenden Linie bleibt, schon Gespieltes kommt nicht noch einmal; `extendQueue` bleibt der ausdrücklichen Sitzung).
- **Nichts fällig und nichts neu** → Leerzustand wie beim normalen Abfragen („Gerade nichts fällig. Nächste Wiederholung in …“,
  die nächste Fälligkeit nur der Linien DIESER Sitzung) mit EINER Aktion **„Alle Linien üben“**: bringt einmalig alle Linien
  der Farbe ohne Fälligkeitsfilter — eine ausdrückliche Wiederholung NUR in der Sitzung (`practiceAll`), am Server wird
  nichts fällig gemacht (anders als „Alle jetzt fällig machen“). Gibt es gar keine Linie (alle pausiert), fehlt der Knopf.
- **Ende der Sitzung**: war sie aufs Fällige beschränkt, sagt der Abschluss „Alle n fälligen und neuen Linien gegen diesen
  Gegner durch.“ und der Knopf heißt „Alle Linien üben“; nach einem Durchgang über alle Linien wie bisher „Alle n Linien
  gegen diesen Gegner durch.“ + „Von vorn“. Beide Knöpfe sind dieselbe Aktion (`restart()`): einmal alle Linien. Die
  ausdrückliche Wiederholung endet mit dem Moduswechsel.
- **`frequency`** gegen den gespeicherten Gegner: nach der Reihung des Gegners werden die Häufigkeiten geholt (Ladeansicht mit
  „Überspringen“ wie sonst; läuft schon eine Einstiegslinie, im Hintergrund — danach wird nur der Rest neu gereiht).
- **Hinweis unter der Kopfleiste** passt zur geltenden Reihenfolge: „Reihenfolge nach Gegner …“ (`opponentOrder`) nur bei
  `opponent` bzw. in der ausdrücklichen Sitzung; bei `leastTrained`/`mostTrained` „Gegen diesen Gegner: nur die Kapitel deiner
  Farbe … Bei gleichem Trainingsstand kommt zuerst, was er am wahrscheinlichsten spielt.“ (`opponentPrepTies`), sonst nur
  die Farbe (`opponentPrep`). Die Hinweise an der Stellung (`opponentNote`) bleiben in beiden Sitzungsarten.
- **Alter Geräte-Schalter „Häufigste zuerst“** zählt gegen den gespeicherten Gegner nicht (er hatte in der Gegner-Sitzung nie
  Wirkung); nichts gewählt = `leastTrained`. Eine seit 0.996.0 für ein Prep-Repertoire gewählte Reihenfolge wirkt jetzt.
- **Offline** gibt es keine Gegner-Sitzung (die Reihung käme vom Server, `useStoredOpponent` läuft nur nach einem
  geglückten Online-Abruf): die Offline-Kopie eines Prep-Repertoires wird normal abgefragt — fällige Pool-Linien,
  untrainierte über „Lernen“ —, ein gewähltes `opponent` fällt dort auf die Vorgabe. Unverändert seit 0.894.0.
- **Server**: `GET …/training/config` liefert `hasOpponent` (gültiges `OpponentJson`), `PUT …/training/line-order` nimmt
  `opponent` nur mit gespeichertem Gegner an (`RepertoireLineOrders.IsValidFor`; 400 „Line order is not available for this
  repertoire.“ — derselbe Rumpf wie bei einem unbekannten Wert). Ein gespeichertes `opponent` bleibt stehen, wenn der
  Gegner später fehlt; das Frontend fällt dann auf die Vorgabe (`effectiveLineOrder(…, hasOpponent)`).

## Lernstand je Stellung und Zug

Der Trainer bewertet und plant je Nutzer, Stellung und eigenem Zug (Issue #7, `RepertoirePositionStates`), über alle Repertoires. Ein Fehler
wirft nur seine Stellung zurück, und eine verlängerte Linie behält ihren Lernstand bis zum neuen Zug. Gespielt wird weiter die ganze Linie.

- **Stand einer Linie** = Stufe ihrer schwächsten, Fälligkeit ihrer frühesten Stellung. Kennt der Nutzer jeden eigenen Zug, gilt sie als
  gelernt, auch aus einem anderen Repertoire. Pause bleibt bei der Linie. Der Trainer rechnet das selbst (`PositionBook`), der Server
  in `RepertoirePositionTraining`; beide halten dieselbe Regel.
- **Bewerten**: `POST …/training/review` mit `positions` (alle eigenen Züge, höchstens 300): `wrong` → Stufe 1, `correct` rückt nur vor, was
  neu oder fällig ist, `hinted` hält die Stufe, `keep` legt nur einen fehlenden Stand an (`level`/`dueAt` = bisheriger). Ohne `positions`
  (ältere Oberfläche) zählt allein die Linie. Deren eigener Stand (`RepertoireCardStates`) läuft immer nach der alten Regel mit.
- **`ByPosition`** an der Linie = jede ihrer Stellungen hat einen Stand; dann zählen Übersicht und Linienliste danach (`positionLevel`,
  `positionDueAt`). `POST …/training/by-position` meldet Linien, die der Trainer beim Laden so vorfindet.
- `GET …/training/positions` liefert die Stände der Stellungen dieses Repertoires; ohne sie (Ausfall, alte Offline-Kopie) zählt die Linie.
- **In einer Sitzung** entfällt eine Linie, wenn alles, was in ihr fällig war, schon in einer anderen vorkam.
- **Zug aus einem anderen eigenen Repertoire** derselben Farbe ist kein Fehler (`GET …/training/move-elsewhere?fen=&after=`): Hinweis mit dem
  Namen, gefragt wird weiter. Ohne Netz bleibt er einer. Ein Zug aus einer anderen Linie desselben Repertoires bleibt ein Fehler.
- **„Abgefragt wird“** im Dialog „Reihenfolge im Training“ (`rookhub_rep_train_ask`, Vorgabe „Ganze Linie“): bei „Nur die Stellung“ spielt das
  Brett den Weg bis zur fälligen Stellung vor und hört danach auf.

- **Übernahme** aus dem Stand der Linien (`RepertoirePositionTakeover`, `RepertoirePositionTakeoverWorker`): alle 15 min die Repertoires, die seit dem letzten
  Lauf trainiert wurden und seit einer Stunde ruhen. Was scheitert, ruht 30 min, nach jedem weiteren Fehler doppelt so lang, höchstens einen
  Tag; die übrigen laufen weiter. Farbe und Linien wie im Trainer: Hauptlinie, ohne Info-Linien.
- **Im Trainer Bewertetes** (`FromCardKey` leer) fasst die Übernahme nicht mehr an.
- **Bester Stand gewinnt.** Stufe, Fälligkeit und letztes Training kommen zusammen von der Linie mit der höchsten Stufe.
- **Nach unten** geht ein Stand nur mit der Linie, von der er kommt (`FromRepertoireId`, `FromCardKey`). Gibt es sie nicht mehr
  (verlängert, neu importiert, Repertoire gelöscht), bleibt er, bis ein besserer kommt.
- **Zurücksetzen** löscht die Stände aller Stellungen dieser Linien, auch wenn andere Repertoires sie enthalten; was andere Linien des Nutzers zu denselben Stellungen wissen, holt der nächste
  Lauf zurück. Pause bleibt allein bei der Linie.

## Drei Schalter je Repertoire (Issue #1)

Unabhängig voneinander, im Bearbeiten-Dialog unter „Verwenden für“, neu angelegt alle an:

| Feld | Oberfläche | Wirkung |
|---|---|---|
| `useForReview` | Wiederholen | Die Übersicht zeigt die Zahl fälliger Linien. Aus = keine Zahl; Lernstand und Training bleiben. |
| `useForExtension` | RepCheck | Abgleich in der Browser-Erweiterung und das Zeichen „in deinem Repertoire“ in der Partie-Analyse |
| `useForPreparation` | Gegnervorbereitung | Trainingslinien und Abweichungen gegen einen Gegner (`TrainingLinesService`) |

`POST /api/repertoires` ohne `useForPreparation` übernimmt `useForExtension`; `PUT` ohne ein Feld lässt es, wie es ist. Bestand: die Vorbereitung hat
bei der Migration den Wert von `UseForExtension` bekommen, Wiederholen war überall an.

`GET /api/repertoires` liefert dazu `dueCount` (`null` = Wiederholen aus) und `lineColor` (`w`/`b`/`both`/`null`, festgelegte Farbe vor den
Kapitelfarben). `dueCount` zählt Linien im Pool, nicht pausiert, fällig, und nur, wenn es die Linie noch gibt: `RepertoireIndexLines.LineKey` ist der
Schlüssel des Lernstands. Bestehende Indizes bekommen ihn mit der Fassung 2 der Zeichen im Hintergrund, bis dahin zählt jeder Stand. Eine
Linie mit `ByPosition` ist fällig, sobald eine ihrer Stellungen es ist. Nicht berücksichtigt sind Linien, die eine Entscheidung zwischen mehreren
eigenen Zügen ruhen lässt; der Trainer fragt dann weniger ab.

Die Übersicht gliedert danach: „Wiederholen“, „Alternativen“ (nicht wiederholen, aber RepCheck oder Vorbereitung), „Mit mir geteilt“,
„Ablage“ (alles aus, zugeklappt; Suche und Farbfilter klappen sie auf).

## Bereich „Letzte Woche" (0.888.0)

`GET /api/repertoires` liefert je Eintrag `lastTrainedAt` = jüngstes `RepertoireCardState.LastReviewedAt` DES AUFRUFERS (eine
gruppierte Abfrage, `RepertoireService.FillLastTrainedAsync`), `null` = nie trainiert. Die Liste zeigt ganz oben
„Letzte Woche": Repertoires mit Aktivität (max(lastTrainedAt, createdAt)) in den letzten 7 Tagen, jüngste zuerst, höchstens 8
(`recentRepertoires` in `repertoire-list.component.ts`); die Karten stehen zusätzlich in ihrem eigentlichen Bereich.

**Mehrere Stellungen auf einmal** (`RepertoireBoardContinuations`, 0.987.0, kein eigener Endpunkt): das Trainer-Notizbuch
fragt für alle Eröffnungsstellungen in EINEM Lauf über die eigenen Linien (geteilte zählen nicht), ob das Figurenfeld
vorkommt und welche Züge das Repertoire dort spielt (Hauptzug + abzweigende Varianten), Zeitbudget 4 s — Details in
`docs/api/trainingsvideos.md`, „Trainer-Notizbuch“.

## Gesamtbaum

`POST /api/repertoires/merged-tree` (`MergedTreeService`): alle Fortsetzungen EINER Stellung über die gewählten Repertoires einer
Farbe, mit Herkunft je Zug. Der Dienst bildet alle legalen Züge und schlägt die Folgestellungen im dauerhaften Stellungsindex
nach (derselbe wie bei `position-lookup`), kein PGN wird gelesen. Ein Zug steht also im Baum, sobald die Stellung DANACH in einer
Linie vorkommt, egal über welche Zugfolge.

- **Farbe**: `color` ist die trainierte Seite, nicht die Seite am Zug. Die erkannte Kapitelfarbe steht je Linie im Index
  (`RepertoireIndexLines.Color`, Regel `RepertoireChapterColors`); die eigene Festlegung des ANFRAGENDEN Nutzers geht vor. Kapitel
  nur aus Info-Linien (Einleitung, Modellpartien) übernehmen die Farbe der übrigen Kapitel samt eigener Festlegungen, wenn alle dieselbe haben; in
  gemischten Repertoires und ohne andere Kapitel zählen sie für beide.
- **Auswahl**: Vorgabe sind die eigenen Repertoires; geteilte und Gegner-Vorbereitungen (`PrepHistoryService.IsPreparation`) sind
  abgewählt. `include`/`exclude` (je höchstens 2000 Ids) nennen nur die Abweichungen davon, neue Repertoires sind so von selbst
  dabei. Ids ohne Lesezugriff bleiben ohne Wirkung. `repertoires` nennt alle lesbaren, auch die abgewählten.
- **`only`** (höchstens 2000 Ids, auch bei `position-lookup` und `position-comments`): genau diese Repertoires, `include`, `exclude` und
  das Schreibziel zählen dann nicht.
- **Schreibziel**: `writeTarget` je Repertoire, `own`/`ownFile` je Zug, das Ziel der Farbe ist immer ausgewählt
  (`schreib-repertoire.md`, „Im Gesamtbaum“).
- **`lineCount`** zählt die Linien mit der Stellung nach dem Zug und kann nach einem Zug deshalb größer sein als davor.
- **`mainlineCount`** je Repertoire: Linien der Farbe, in deren HAUPTLINIE die angefragte Stellung selbst vorkommt (Grundstellung:
  alle Linien der Farbe, gezählt über `RepertoireIndexLines`). 0 bei abgewählten und bei `pending`. Obergrenze: pausierte und
  Info-Linien kennt der Index nicht.
- **`transposition`**: keine Linie enthält Stellung und Folgestellung zusammen. Stehen beide auf verschiedenen Ästen derselben
  Linie, gilt der Zug als geschrieben. **`variationOnly`**: die Folgestellung steht in keiner Hauptlinie.
- **Grundstellung**: steht nur bei Linien mit eigenem `[FEN]` im Index, deshalb dort immer `known: true` und nie `transposition`.
- **`pending`**: gewählt, aber der Index wird noch aufgebaut (kleine Repertoires baut die Anfrage selbst, `RepertoireIndexReadiness`).
- **Kommentare** (`position-comments`, `PositionCommentService`): die Linien nennt der Stellungsindex wie bei `position-lookup`, also
  auch bei Zugumstellung; gelesen wird das PGN nur dieser Linien. Ein Kommentar nach einem Zug gehört zur Stellung nach dem Zug,
  einer vor dem ersten Zug zur Startstellung, einer am Anfang einer Variante zur Stellung, aus der sie abzweigt
  (dort ohne Buchstaben und Ziffern fällt er weg, etwa „•“). Reihenfolge: Kapitel, Einleitungen und Info-Linien, Nebenvarianten. Gleiche
  Texte stehen einmal mit allen Fundstellen, je Kapitel eine: die erste Linie der besten Art (`gameIndex`, `ply`) und `lineCount`. `[%…]` fällt weg,
  `;`-Kommentare liest der Dienst nicht. Höchstens 300 Linien, 3 s und 500 000 Züge (`ReplayBudget`) je Anfrage, danach `truncated`; die Linien verteilen sich auf
  die Repertoires (kleine zuerst), Linien mit anderem Anfang zählen in der Grundstellung nicht mit.
- **Zeichen** (`marks` je Zug von `merged-tree`): je Urteil ein Eintrag mit den Ids der Repertoires, Farbe und Auswahl wie bei den
  Zügen. `sign` ist eines der sechs Zugzeichen, `evaluation` eine Bewertung von „=“ bis „+−“; gelesen werden NAGs (`$1`–`$6`,
  `$10`–`$21`) und ausgeschriebene Zeichen. Sie stehen im Stellungsindex (`RepertoireIndexMarks`, `RepertoireMarkIndex`) mit eigener
  Fassung `RepertoireIndexStates.MarksVersion`: fehlen nur die Zeichen, bleibt der Index gültig und die Züge stehen so lange ohne sie
  da; `RepertoirePositionIndexWorker` trägt sie nach, ohne die Zeilen je Stellung anzufassen. Auch ein Neuaufbau schreibt sie erst, wenn
  die Stellungen gelten; scheitern sie, ruht nur der Nachtrag 15 min.
- Fehler: 400 `{ message, code }` mit `invalid_fen` bzw. `invalid_color`. Matt und Patt liefern eine leere Zugliste. Kein eigenes
  Rate-Limit, wie `position-lookup`.

**Seite** `/repertoires/tree` (`features/repertoire/merged-tree/`), Knopf „Gesamtbaum“ in der Übersicht und auf der
Startseiten-Kachel „Repertoires“, Eintrag im ☰-Menü unter Training (Menürecht `repertoires`):

- **Zugpfad** in der Adresse (`?moves=e4,c5`, SAN ohne Schachzeichen). Er wird Zug für Zug nachgespielt und beim ersten ungültigen
  gekürzt. Jeder Zug ist ein Verlaufseintrag; ein Farbwechsel ersetzt den aktuellen und behält die Stellung.
- **Farbe und Auswahl** je Nutzer unter `repertoire.mergedTree` (`{ color, include, exclude }`, siehe
  `anzeige-zustand-einer-seite-je-nutzer.md`). `?color=` geht beim Öffnen vor. Ließ sich der Stand nicht lesen, wird in dieser
  Sitzung nichts gespeichert und die Seite sagt es. Ids gelöschter Repertoires fallen beim nächsten Speichern heraus.
- **Baum eines einzelnen Repertoires**: `?only=12` zeigt nur dieses, dorthin führt „Baum“ auf der Repertoire-Seite (offline bleibt der Baum der Seite; Farbe aus den
  Kapitelfarben, bei gemischten die häufigere). Im Fenster „Repertoires“ lassen sich weitere dazunehmen, sie stehen dahinter in der
  Adresse (`?only=12,34`). Farbe und Auswahl gelten nur für den Aufruf, `repertoire.mergedTree` behält die des Gesamtbaums. Das
  Schreibziel zählt erst mit, wenn dorthin gespeichert wurde. Training und der Weg zurück behalten `only`.
  Beginnt keine Linie in der Grundstellung (Stellungssammlung), zeigt die Repertoire-Seite weiter ihren eigenen Baum, denn der
  Gesamtbaum fängt dort an. Alte Links mit `?mode=tree` leiten um.
- **Teilen** (`TreeShareService`), solange genau ein Repertoire gewählt und kein Entwurf offen ist: dieselben drei Wege wie auf der
  Repertoire-Seite („Teilen aus den Ansichten“). Das PGN lädt erst, wenn das Menü aufgeht.
- **Sortierung** der Züge: „Linien“ (Reihenfolge des Servers, Vorgabe), „Beliebtheit“ (Partien aus der Zugstatistik; Züge ohne
  Partien am Ende, ohne Statistik nach Linien) oder „Bewertung“ (bester Zug für die Seite am Zug zuerst, Züge ohne Wert am Ende; schaltet die
  Bewertungen ein, ohne sie gilt wieder „Linien“). Umsortiert wird im Browser, die Wahl liegt je Gerät in `rh.repertoire.treeSort`.
- **Statistik von einem Spieler** (nur mit Recht `prep.view`): Prozent, Balken und Datenbankzüge kommen aus den Partien eines Spielers des
  Partiebestands (`GET /api/prep/player/{id}/tree`): als Gegner (Vorgabe) mit der Farbe, die der eigenen gegenübersteht, als Vorbild mit der
  eigenen. „Züge von/gegen“ folgt daraus, „Ab hier trainieren“ hängt nicht davon ab. Brett- und Online-Partien zusammen,
  online nur gesicherte Konten. Vorgabe letzte 10 Jahre, umschaltbar auf alle. Gezählt wird bis Halbzug 30, ab dort sagt es ein Satz.
  Sind nur seine jüngsten Bestandspartien geladen (`limited`), steht das unter der Spielerzeile und am Ende der Partienliste.
  Der Spieler steht im Anzeige-Zustand `repertoire.mergedTree` (`player`: `id`, `name`, `allYears`, `role` = `opponent`/`model`; ohne `role` = Gegner), nie in
  der Adresse. Ein neu gewählter Spieler beginnt als Gegner.
- **Zahl der Partien** steht unter dem Anteil jedes Zugs, bei einem gewählten Spieler dahinter das Jahr seiner letzten Partie mit dem Zug
  (`last`; der Explorer liefert keins).
- **Bewertung** je Zug (`TreeEvaluationService`, Schalter je Gerät in `rh.repertoire.treeEvaluation`, Vorgabe aus). Zuerst zählt der tiefere von zwei Werten, bei
  gleicher Tiefe die Partie-Analyse: fertige Partie-Analysen aller Konten (Stockfish, ab Tiefe 20, nie Lc0 oder Knotenziel; es geht nur die Zahl heraus, nicht die Partie) und
  Werte aus dem Lichess-Download (Datei `LichessEvals__File` mit allen Stellungen ab Tiefe 20, `LichessEvaluationFile`; oder eine Auswahl in
  `PositionEvaluations` ohne Konto; beides schreibt `tools/lichess-evals`, ohne sie fehlt nichts; hängt die Ablage der Datei, kommt nach 2 s
  „kein Wert“ und eine Minute Pause),
  danach der Wert, den dieses Konto früher gerechnet hat, auch wenn er tiefer ist (kleineres Netz; `PositionEvaluations`, höchstens 20 000, älteste fallen weg), sonst Stockfish 18 lite im
  Browser. Was aus einer Analyse oder von Lichess kommt, rechnet er nicht nach. Den Rest rechnet er
  auf Tiefe 20, dann 24, dann 28, je Zug und Durchgang höchstens 60 s, und nur solange die Seite sichtbar ist. Kein Abruf bei Lichess: das wären je Stellung bis zu zehn Anfragen, und Lichess verweist für viele Stellungen auf den Download.
  Nachgeschlagen wird erst, wenn die Stellung 400 ms steht (`POST /api/position-evaluations/lookup`, Rate-Limit `position-evaluation-lookup`,
  30/min je Konto); nach einer Absage rechnet der Browser selbst.
- **Engine-Ansicht** (`TreeEngineService`, Schalter `rh.repertoire.treeEngine`, Vorgabe aus, wandert mit dem Konto): die Live-Engine der
  Partieseite (`LiveEngineSession`, `app-live-engine-panel` mit `external`) für die Stellung auf dem Brett, mit Engine und Tiefe des
  Analysebretts (`stored-engine.ts`), auch einer externen. Ein Klick auf einen Zug einer Linie führt im Baum bis dorthin; was er davon
  nicht kennt, wird Entwurf. Es rechnet immer nur eine Engine: solange die Ansicht an ist, zeigt „Bewertung“ nur schon bekannte Werte.
  Sie hält an, wenn man sie nicht sieht (anderer Reiter, offene Partie, verdeckter Tab), und endet beim Verlassen der Seite.
- **Kommentare zur Stellung** (`PositionCommentsComponent`): breit eine Zeile, die erst beim Aufklappen fragt, am Handy oben im Reiter
  „Linien“. Auch in der Grundstellung, nicht bei offenem Entwurf. Fehlen Repertoires (`pendingRepertoires`), fragt sie wie die Linien nach.
  Kurse schreiben Sätze um die Züge herum (`4. g3 {, und das zählt, wenn Schwarz} 4... d5`). Beginnt oder endet ein Text mitten im Satz,
  stehen deshalb der Zug davor (`moveBefore`) und der folgende (`moveAfter`) mit dabei, sonst nicht.
  Was nur aus Satzzeichen besteht („,“, „•“), fehlt; „!?“ und „±“ bleiben.
  Eine Fundstelle nennt ihre Linie und öffnet sie im Repertoire an dieser Stelle (`?line=&ply=`, wie „Ansehen“ der Stellungssuche).
- **Datenbankzüge** (Knopf unter dem Brett, je Gerät in `rh.repertoire.treeDatabaseMoves`, Vorgabe aus): Züge aus der Zugstatistik, die
  keine gewählte Repertoire-Linie kennt, ab dem Grenzwert der Explorer-Einstellungen. Nach „Linien“ stehen sie am Ende, nach
  „Beliebtheit“ zwischen den eigenen. Sie lassen sich spielen, auch auf dem Brett.
- **⚙ an der Statistikzeile** öffnet die Explorer-Einstellungen (Quelle, Datenbank, Elo, Tempo, Grenzwert). Es ist dieselbe Auswahl je
  Gerät wie im Lochfinder, im Trainer und am Analysebrett (`rookhub_explorer_settings`).
- **Antworten** merkt sich die Seite je Stellung, Farbe und Auswahl, unvollständige (`pending`) nicht: dafür fragt sie alle 5 s
  nach, höchstens 12-mal je Stellung.
- **„Ab hier trainieren“** (Knopf unter dem Baum) bietet im Menü „Stellungen üben“ und „Linien wiederholen“, die zuletzt benutzte
  Art zuerst (je Gerät in `rh.repertoire.treeTrainMode`). „Stellungen üben“ braucht an der Stellung einen Zug, der nicht nur in
  einer Variante steht, „Linien wiederholen“ eine Hauptlinie; was fehlt, steht nicht im Menü, ohne beides fehlt der Knopf, ebenso
  während eine neue Stellung lädt.
- **„Stellungen üben“** ist die Seite `/repertoires/tree/train?moves=…&color=…` mit derselben Farbe und Auswahl. Sie fragt nur
  `merged-tree` ab (nie `training/*`), schreibt also keinen Lernstand und sagt das. Richtig ist jeder Zug der Auswahl außer
  nur-Varianten; der Gegner zieht zuerst die noch nicht gespielten Folgen. Am Ende: Fragen, Fehler, die falschen Stellungen und
  „Nochmal üben“. Ist ein gewähltes Repertoire noch `pending`, steht ein Hinweis auf den unvollständigen Baum auf der Seite.
- **„Linien wiederholen“** öffnet den Trainer mit
  `/repertoires/:id/train?position=<FEN>&color=w|b&next=<Id,Id…>&moves=<Zugpfad>`; `moves` und `only` reicht der Trainer nur durch, damit
  „Zurück zum Gesamtbaum“ wieder an derselben Stelle aufgeht. Angeboten werden die gewählten Repertoires mit `mainlineCount` > 0:
  bei einem startet der Trainer direkt, bei mehreren fragt ein Fenster, mit welchem, die übrigen stehen in `next`. Die Zahl dort
  heißt „bis zu N Linien“ (Obergrenze, siehe `mainlineCount`). 
- **„Alle durchgehen“** (`PositionLinesDialogComponent`) zeigt die Treffer von `position-lookup` nacheinander in der Leseansicht und lädt fehlende
  Linien je Repertoire mit `skip`/`take` nach.
- **„Linien dieser Stellung“** ist das Panel „In welchen Repertoires?“ mit `color`, `include` und `exclude`; an der Grundstellung
  fehlt es, weil der Index sie für normale Linien nicht kennt.

## Partien prüfen (Issue #91)

Seite `/repertoires/check` (`features/repertoire/game-check/`): wo verlassen die eigenen Partien das Repertoire? Geprüft wird auf
Knopfdruck. `RepertoireGameCheckController`, Dienst `RepertoireGameCheckService`:

| Methode | Route | Beschreibung |
|---|---|---|
| POST | `/api/repertoires/game-check` | `{ from, speeds?, online?, include?, exclude? }` → `{ checked, inRepertoire, truncated, withoutDate, unreadable, withoutRepertoire, pending, online[], spots[] }`; Policy `RepertoireScanPolicy` |
| PUT | `/api/repertoires/game-check/hidden` | `{ color, fen, uci, hidden }` → 204, darf mehrfach kommen |

- **Partien**: eigene gespeicherte ab `from` (Tag einschließlich, UTC), die jüngsten 500 (`truncated`), je 80 Halbzüge. Eigene Seite
  wie in der Partienliste (`SavedGameOwnership`). Bedenkzeit `bullet|blitz|rapid|classical|daily|unknown` aus `TimeControl`, bei
  Online-Partien sonst aus dem Klassifizierer. Partien ohne Datum, aus einer eigenen Startstellung oder ohne erkennbare Seite
  werden gezählt, nicht geprüft; eine doppelt gespeicherte zählt einmal.
- **Von Lichess und chess.com** (`online: true`, Schalter auf der Seite, Vorgabe aus): `OnlineGameFetcher` holt die Partien der beiden
  Konten aus dem Profil, je Plattform höchstens die 200 jüngsten, bei chess.com höchstens 12 Monatsarchive; keine Varianten. Gespeichert
  wird nichts, das Ergebnis bleibt 10 Minuten im Speicher des Servers. Nach einem 429 fragt eine Minute lang niemand die Plattform,
  bei Lichess läuft nur ein Abruf zugleich. Je Plattform steht unter `online` der `status` (`ok`, `noName`, `notFound`, `limited`,
  `failed`) mit `count` und `truncated`; scheitert eine, wird der Rest trotzdem geprüft. Eine schon gespeicherte Partie (gleiche Quelle und
  `ExternalId`) bleibt die gespeicherte, eine nur geholte hat `url` statt `id`.
- **Repertoires**: Auswahl des Gesamtbaums, je Partie die gespielte Farbe (`RepertoireSelection`, `RepertoireColorFilter`). Ohne
  Linien dieser Farbe → `withoutRepertoire`.
- **Es zählt die Stellung**: die Abweichung ist der erste Zug nach der LETZTEN Stellung, die im Repertoire steht. Eine Zugumstellung
  ist deshalb keine. Eine Stellung nur aus einer Variante gilt als bekannt, ihr Zug steht aber nie unter `expected`; am eigenen Zug
  geht das Schreibziel vor wie in „Stellungen üben“.
- **`kind`**: `own` = selbst abgewichen, `opponent` = der Gegner zog etwas, das fehlt, `end` = das Repertoire hört auf. Gleiche
  Stellen (Farbe, Stellung, Zug) stehen einmal da, die häufigste zuerst, mit den jüngsten 10 Partien samt Halbzug (`ply`).
- **Ausblenden** gilt für Farbe, Stellung und Zug (`RepertoireGameCheckHides`, höchstens 2000 je Konto, die älteste fällt weg). Die
  Antwort enthält Ausgeblendete mit `hidden: true`.
- **„Diese Stellen wiederholen“** ist „Stellungen üben“ unter `/repertoires/check/train`: nur die Stellungen der sichtbaren eigenen
  Abweichungen, beide Farben, ohne Fortsetzung und ohne Lernstand. Das Ergebnis liegt nur im Speicher der App: nach dem Neuladen
  geht es zurück zur Prüfung.
- Datum, Bedenkzeiten und den Schalter merkt sich die Anzeige je Nutzer (`repertoire.gameCheck`), beim ersten Mal 30 Tage zurück und alles außer Bullet.

## Partien als Wiederholung (Issue #91)

Seite `/repertoires/check/counted` (`game-check/counted-games.component.ts`), erreichbar aus „Partien prüfen“. Freiwillig, Vorgabe aus. Was in einer
eigenen Partie gespielt wurde, ändert den Lernstand der Stellung (`RepertoirePositionStates`), als wäre sie zum Zeitpunkt der Partie abgefragt worden.
`RepertoireCountedGamesController`, Dienst `RepertoireCountedGamesService`:

| Methode | Route | Beschreibung |
|---|---|---|
| GET/PUT | `/api/repertoires/counted-games/settings` | `{ enabled, speeds, online, excluded }` → Einstellung samt `since` und wählbaren `repertoires` |
| POST | `/api/repertoires/counted-games/run` | gleich werten → `{ games, pending, online[] }`; Policy `RepertoireScanPolicy` |
| GET | `/api/repertoires/counted-games?skip=` | gewertete Partien, jüngste zuerst, je 20 → `{ total, games[] }` |
| PUT | `/api/repertoires/counted-games/{id}` | `{ counted }`: „Nicht werten“ / „Doch werten“ → die Partie, `kept` = unverändert gebliebene Stellungen |

| In der Partie | Wertung |
|---|---|
| gelernter Zug gespielt | richtig: fällig (zum Zeitpunkt der Partie) → eine Stufe vor, sonst unverändert |
| anderer Zug | nur diese Stellung auf Stufe 1, auch wenn sie nicht fällig war |
| Zug führt in eine Stellung aus einem eigenen oder trainierten Repertoire derselben Farbe, auch nur aus einer Variante | keine |
| Abweichung ist unter „Partien prüfen“ ausgeblendet | keine |
| Stellung nie gelernt, Linie pausiert, Repertoire abgewählt oder „Wiederholen“ aus | keine |
| Stellung nach der Partie schon geübt | keine: der jüngere Stand gilt |

- **Welche Partien**: eigene gespeicherte, auch Turnierpartien, ab dem Tag des Einschaltens (`Since`, UTC), höchstens 90 Tage zurück. Vorgabe ohne Bullet und ohne
  Fernpartien. Mit `online` auch die von Lichess und chess.com, ohne sie zu speichern (`OnlineGameFetcher`). Aus- und wieder Einschalten setzt den Tag neu.
- **Jede zählt einmal** (`RepertoireCountedGames`, `GameKey` = Quelle und fremde Kennung, sonst die der gespeicherten Partie), auch wenn man sie nach dem
  Werten speichert.
- **`RepertoireCountedGamesWorker`** alle 30 min, die Plattformen je Konto höchstens alle 3 h, je Lauf 100 Partien, die ältesten zuerst. Fehlt einem Repertoire der
  Stellungsindex, wartet der ganze Lauf (`pending`): sonst sähe ein Zug daraus wie ein Fehler aus.
- **Rücknahme** stellt Stufe, Fälligkeit und Zähler von davor her. Eine seither geübte Stellung bleibt, wie sie ist.
- Gewertet wird die Stellung, nicht die Linie: Übersicht und Linienliste zeigen die Änderung bei Linien mit `ByPosition`, bei den übrigen, sobald der Trainer sie
  das nächste Mal geladen hat.

## Stellungssuche: nur die Stellung zählt (1.050.0)

Wunsch 29.11. („Überall, wo man Stellungen in seinem Repertoire suchen kann, soll nur die Stellung (FEN) zählen, nicht die
Zugfolge"). Geprüft und vereinheitlicht — alle Suchen nutzen EINEN Schlüssel, `RepertoireReach.Key` (Brett + Zugrecht +
Rochade, ohne e.p.-Feld und Zähler; Client-Spiegel `normalizeFen` in `position-filter.util.ts`):

| Stelle | Vorher | Jetzt |
|---|---|---|
| „In welchen Repertoires?" unter dem Brett (Partie, geteilte Partie, Analyse) — `position-lookup` | Stellung, aber Index je Linie nach 400 Stellungen gekappt | Stellung, Deckel 20 000 je Linie / 3 Mio. je Repertoire (dauerhafter Index seit 1.106.0) |
| Baummodus desselben Panels — `position-tree` | Stellung (jedes Vorkommen, Varianten inklusive) | unverändert, eigene Kopie des Schlüssels durch `RepertoireReach.Key` ersetzt |
| Erweiterung `analyze-game` + Buchzüge im Partie-Rückblick (`RepertoireAnalyzeService`) | Stellung MIT e.p.-Feld (`NormalizeFen`, 4 Felder): Gera.Chess setzt es nach jedem Doppelschritt, eine Zugumstellung mit Doppelschritt als letztem Zug (1.d4 e6 2.c4 d5 statt 1.d4 d5 2.c4 e6) fehlte | `PositionKey` = `RepertoireReach.Key` |
| Filterbrett der Repertoire-Detailseite (Linienansicht) | Stellung, aber nur Hauptlinien (der Client-Parser wirft Varianten weg) | lokal wie bisher, dazu die Treffer von `position-lookup` für DIESES Repertoire (`mergeServerMatches`; Variantentreffer ohne Sprung, offline bleibt es beim lokalen) |
| Lochfinder / „Häufigste zuerst", Trainingslinien, Abweichungen, Zugumstellungen der Vorbereitung | Stellung (`RepertoireReach.Key`) | unverändert |
| Linien-Schlüssel im Trainer (`?line=`, LineKeyResolver) | Zugfolge — das ist die IDENTITÄT einer Linie, keine Stellungssuche | unverändert |

## Teilen aus den Ansichten (1.105.0)

Knopf „Teilen“ (`features/repertoire/share/`) auf der Detailseite (gewählte Linie oder Baum), im Baum eines Repertoires und im Trainer (Kasten „Linie
fertig“). Was geteilt wird, beschreibt ein `RepertoireShareTarget`: Zugbaum + aktuelle Stelle. Linie = Originaltext mit
Varianten (`repertoireDownloadPgn`, Marker raus) plus Kommentare der Hauptlinie (der Baum-Leser `parsePgnTree` übernimmt
keinen Kommentartext); Baum = alle Linien durch die Stellung zusammengeführt, höchstens 2 500 Knoten (Raumgrenze 3 000).
Passen nicht alle Linien hinein (`missingLines`), nennt „Gemeinsam analysieren“ ihre Zahl; Link und PGN tragen trotzdem alle.
- **Gemeinsam analysieren** → `RoomLauncherService.open` (Raum mit Baum, Leiter am aktuellen Zug), Name
  „Repertoire · Linie · Zug“.
- **Link kopieren** → als Besitzer `POST …/share-line` (Linie; im Baum mit mehreren Linien `chapter: true`), sonst bzw.
  bei 404/400 und offline ein Analysebrett-Link `/analysis?fen=&moves=&orientation=&title=&sub=` (bei 400, also zu groß,
  sagt das ein Hinweis dazu).
- **PGN kopieren** → `treeToPgn` des Baums (`Event` = Repertoire · Linie), mit `missingLines` je Linie eine Partie.

## Linien aus Baum beim Upload (1.174.0)

Schalter „Varianten in einzelne Linien aufteilen“ unter der Ablage in „Dateien bearbeiten“ (Standard aus, gilt für die Uploads dieser Ansicht). Server: `PgnTreeMerger.ToLines` (`Services/Repertoires/PgnTreeMerger.Lines.cs`) liest jede Partie mit demselben Baum wie der Baum-Download (`ToTree`) ein und schreibt je Weg Wurzel → Blatt eine Partie: Kommentare, NAGs, `[%cal]`/`[%csl]` an ihren Zügen, Einleitung vor der ersten Linie, Kopfzeilen der Quelle inkl. `[SetUp]`/`[FEN]`; `[White]` = Linienname (Abzweigungen, z. B. „3. Qf3 4. d3“, Hauptlinie = Quell-`[White]` bzw. „Main line“), `[Black]` = Kapitel (Quell-`[Black]`, sonst `[White]`, `[Event]`, „Game n“), `[Round]` = „Partie.Linie“. Partien ohne Varianten und Musterpartien bleiben wörtlich. Doppelte Linien und reine Präfixe einer anderen Linie derselben Startstellung fallen dateiweit weg (wie beim Chessly-Kurs-Import). Wird die Datei dadurch größer als 10 MB, lehnt der Upload mit 400 ab; geprüft wird schon beim Schreiben, gespeichert ist dann nichts. Eine Partie mit Varianten, deren längste Linie über 1000 Halbzüge hat (`PgnTreeMerger.MaxSplitPlies` = `PgnMoveTree.MaxLinePlies`), ergibt ebenfalls 400 mit der Nummer der Partie; Partien ohne Varianten bleiben wörtlich, wie lang sie auch sind. Dasselbe gilt ab 2 Mio. Zügen im Baum (`PgnTreeMerger.MaxTreeMoves`, gleiche Züge an gleicher Stelle zählen einmal; 10 MB Zugtext in üblicher Schreibweise sind rund 1,8 Mio.), auch für die Baum-Downloads. Ob eine Linie doppelt oder Anfang einer anderen ist, entscheidet ein gemeinsamer Baum aller Linien (`LineTrie`), der Speicher wächst also mit der Datei. Tests: `PgnTreeMergerLinesTests`, `PgnTreeMergerLinesScaleTests`, `RepertoireServiceTests.UploadFile_SplitLines_*`.

## Obergrenzen beim Nachspielen

Stellungsindex, Stellungs-Set der Erweiterung, Lochfinder und Trainingslinien spielen die Linien Zug für Zug nach; ein Zug kostet umso mehr, je länger die Partie auf dem Brett schon ist. Deshalb gibt es zwei gemeinsame Grenzen:

* **Tiefe** `PgnMoveTree.MaxLinePlies` = 1000 Halbzüge ab der Startstellung (Varianten zählen ab ihrer Abzweigung weiter). Der Rest dieser Zugfolge fällt beim Lesen weg, die Linie selbst bleibt, damit `gameIndex` in Client und Server gleich zählt (`ParsedSection.Shortened`). Die längste bekannte Turnierpartie hat 538 Halbzüge. Es zählt die Tiefe, nicht die Zahl der Züge: ein Kapitel mit tausenden Varianten ist nicht betroffen. Auch `AnalyzeGame` vergleicht höchstens so viele Halbzüge.
* **Arbeit** `ReplayBudget` = 5 Mio. Einheiten je Index, Set bzw. Auswertung (ein Zug = 1 + eine je 100 Halbzüge davor). Am Deckel gibt es im Index die Namen aller Linien, aber keine weiteren Stellungen, im Set `RepertoireTruncated`, im Lochfinder 400 (fehlende Stellungen sähen sonst wie Löcher aus), in den Trainingslinien nur die Linien davor.

Dazu Grenzen für Gleichzeitiges, weil einzelne große Bestände trotz der Deckel länger rechnen: Lochfinder und Trainingslinien bauen je Konto höchstens 2 Stellungsgraphen zugleich, weitere Anfragen warten (`RepertoireGraphGate`); Umwandlungen Baum ↔ Linien (Upload mit `splitLines`, Baum-Download von Repertoire, Kurs und Erweiterung) laufen im ganzen Prozess höchstens 2 zugleich, nach 15 s Warten 429 mit `code: "pgn_conversion_busy"` (`PgnConversionGate`); das Stellungs-Set der Erweiterung hat einen eigenen Platz für große Aufbauten (`PositionSetBuildGate`, siehe `extension-api.md`).

Ein gekürzter Index wird trotzdem als vollständig mit `Truncated = true` gespeichert, sonst nähme der Hintergrunddienst dasselbe Repertoire in jedem Takt neu. Tests: `RepertoireLineLimitTests`, `RepertoirePositionIndexTests`, `PgnMoveTreeTests`.

## Baum je Kapitel (1.175.0)

Die Baum-Downloads (`GET /api/repertoires/{id}/pgn?format=tree`, `GET /api/courses/{bookId}/pgn?format=tree`, `GET /api/extension/course-pgn?format=tree`) nehmen `scope=course` (Standard: ein Baum je Startstellung für alles) oder `scope=chapter` (je Kapitel = `[Black]` ein eigener Baum, `[White]` = Kapitelname, gleiche Kapitel mit mehreren Startstellungen als „Kapitel (n)“); anderer Wert → 400. Die Oberfläche fragt vor „Als Baum herunterladen“ nach dem Umfang (`shared/tree-scope-dialog`). RepCheck schickt bisher kein `scope` (bleibt beim ganzen Kurs).
