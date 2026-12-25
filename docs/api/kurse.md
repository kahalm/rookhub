# Kurse (auth, gruppen-/admin-gated)

> Ausgelagert aus `CLAUDE.md` am 2026-10-11 (Abschnitt „REST API → Kurse (auth, gruppen-/admin-gated)“). Neue Doku zu diesem Bereich gehört HIERHER, nicht in die CLAUDE.md.

„Kurse" = importierte Bücher, die ein User puzzleweise durcharbeitet. Fortschritt pro Buch (gelöste Puzzles / gesamt), geteilt über beide Modi; der Modus bestimmt nur die Reihenfolge. Alles user-bezogen in der DB. **Sichtbarkeit**: Admins sehen alle Bücher; Nicht-Admins nur Bücher, die einer ihrer Gruppen via `BookGroupAccess` freigegeben sind. Zugriff wird je Buch in jedem Endpoint erzwungen (kein Zugriff → 404).

**`?lang=`** (0.547.0) an `/{bookId}/puzzles`, `/{bookId}/public`, `/{bookId}/next`, `/{bookId}/chapters` und
`GET /api/courses/{bookId:int}` liefert die Kurs-Uebersetzung, wo es eine aktuelle gibt (Kapitel/Titel als Label) —
Regeln unter „Anmerkungen in mehreren Sprachen" → KURSE. Ohne `lang` alles wie bisher.

Der `mode`-Parameter bei `/next` akzeptiert `sequential` (Buchreihenfolge, `after` = überspringen) oder `random` (zufällig, `exclude` vermeidet Wiederholung); `completed` wenn alle gelöst. **Random-Pool: jedes Puzzle nur EINMAL pro Durchgang** — neben den gelösten (CoursePuzzleResults) werden auch die seit dem letzten Reset GESCHEITERTEN ausgeschlossen (CourseAttempt mit `AttemptedAt >= CourseProgress.ResetAt`; `ResetAt==null` ⇒ alle bisherigen Versuche zählen). Erst `POST /reset` (rückt `ResetAt` vor + leert die gelöste Menge) bringt sie zurück. Im Solver-„abgeschlossen"-Panel gibt es dafür im Random-Modus einen „Von vorn"-Knopf. Sequential bleibt unverändert (nur gelöste raus).

| Methode | Endpoint | Auth | Zweck |
|---------|----------|------|-------|
| GET | `/api/courses` | Auth | Sichtbare Bücher als Kurse inkl. Fortschritt des Users (Admin: alle) |
| GET | `/api/courses/access` | Auth | `{ hasAccess }` — Basis für die Menü-Sichtbarkeit (Admin: true wenn Bücher existieren) |
| POST | `/api/courses` | Auth | „Neuen Kurs erstellen“: legt einen persönlichen Kurs an (eigenes Buch, nur für den Besitzer sichtbar). Multipart mit `name` und OPTIONALEM `file` (.pgn, max. 10 MB) — **ohne Datei entsteht ein LEERER Kurs**, der danach über die Detailseite Kapitel für Kapitel gefüllt wird (`ImportVersion` steht sofort auf der aktuellen Pipeline-Version, damit ein handgepflegtes Buch nicht im „Aktualisieren“-Banner hängt); ohne Datei ist `name` Pflicht (400), weil es keinen Dateinamen zum Ableiten gibt. MIT Datei gilt die alte Regel: Puzzle-PGN im Chessable-Stil, sonst 400 und kein Buch; ebenso bei Varianten tiefer als 64 Ebenen ineinander (dieselbe Grenze wie beim Repertoire-Upload). Linien mit mehr als 1000 Halbzügen zählen als ungültig (`PgnImportService.MaxMainlinePlies`, geprüft VOR dem Nachspielen — Codereview N3-003) |
| POST | `/api/courses/personal-tactics/from-game` | Auth | „Taktiken trainieren“ (0.968.0): die Empfohlenen Übungen einer Partie als Kapitel im Kurs „Persönliche Taktiken“ des Kontos anlegen bzw. das vorhandene öffnen. Body `{ kind, id?, token?, lang? }` → `{ bookId, chapterIndex, chapter, created, lines }`; Regeln unten („Persönliche Taktiken“). Literal-Route |
| GET | `/api/courses/{bookId}/chapters` | Auth | Kapitel des Buchs in Lesereihenfolge inkl. Fortschritt je Kapitel (`index`/`name`/`puzzleCount`/`solvedCount`/`progressPercent`); `name=null` = Sammel-„ohne Kapitel" |
| GET | `/api/courses/{bookId}/next?mode=&after=&exclude=&chapterIndex=` | Auth | Nächstes ungelöstes Puzzle (siehe `mode` oben); mit `chapterIndex` auf das Kapitel beschränkt (Pool + Fortschritt). **Kalkulationsbücher → 404** |
| POST | `/api/courses/{bookId}/results` | Auth | Lösungsversuch aufzeichnen (idempotent); validiert Puzzle↔Buch |
| GET | `/api/courses/{bookId}/puzzles` | Auth | Alle Puzzles eines (zugänglichen) Buchs am Stück — für Offline-Speichern. **Kalkulationsbücher → 404** (der Voll-Export enthielte `Moves`, also die Lösung; „öffentlich" heißt Kurs-Zugriff für JEDEN angemeldeten Nutzer). Frontend blendet Offline-Speichern/Durchsehen/Flashcards bei diesen Büchern aus |
| GET | `/api/courses/by-slug/{slug}` | **AllowAnonymous** | Kurz-Alias (`Book.PublicSlug`, nur öffentliche Bücher) → `{ bookId, isCalculation }`; 404 bei unbekanntem Alias. `isCalculation` entscheidet, ob `/{slug}` in den Kalkulations-Modus oder in den Solver springt (ein Kalkulationsbuch hat nur Info-Linien → der Solver meldete sofort „abgeschlossen") |
| GET | `/api/courses/by-slug/{slug}/{chapter}` | **AllowAnonymous** | `/{slug}/{kapitel}` → `{ bookId, isCalculation, chapter, chapterIndex }`. Der Kapitel-Teil der URL IST der Kapitelname (getrimmt, ohne Groß-/Kleinschreibungs-Unterschied; gesucht über ALLE Linien inkl. `IsInfoOnly`, sonst fände ein Kalkulationsbuch gar kein Kapitel); zurück kommt die Schreibweise aus dem Buch. `chapterIndex` = SOLVER-Index (`ChapterOrder`, nur Quiz-Linien) für `courses/:bookId/chapter/:index/:mode` — `null` bei Kalkulationsbüchern (dort filtert der Modus über den NAMEN) und bei reinen Info-Kapiteln. 404 bei unbekanntem Alias ODER Kapitel |
| GET | `/api/courses/stats` | Auth | Aggregierte Kurs-Puzzle-Statistik des Users (TotalAttempts/Solved/Accuracy/Streaks; **ohne Elo** — Kurs-Puzzles haben kein User-Elo). Quelle: `CourseAttempt`. Literal-Route vor `{bookId}` |
| GET | `/api/courses/history?page=&pageSize=` | Auth | Paginierte Kurs-Versuchs-History (neueste zuerst) inkl. Buch-Puzzle-Infos (LineId/Title/BookRating/Difficulty). Literal-Route vor `{bookId}` |
| GET | `/api/courses/stats/breakdown` | Auth | Aufschlüsselung der Kurs-Versuche nach Tag/Thema (aus `BookPuzzle.Tags`), Rating-Band (aus `BookPuzzle.BookRating`) und Aktivität (`PuzzleBreakdownDto`). Literal-Route vor `{bookId}` |
| POST | `/api/courses/{bookId}/reset` | Auth | Fortschritt des Kurses zurücksetzen |
| POST | `/api/courses/{bookId}/retry-failed` | Auth | „Mit den restlichen weiter“ (0.783.0): gescheiterte, ungelöste Linien wieder in den Topf (beide Modi), gelöste bleiben gelöst — setzt `CourseProgress.RetryFailedAt`; der Pool schließt nur Versuche nach `max(ResetAt, RetryFailedAt)` aus |
| PUT | `/api/courses/{bookId:int}/skip-info-lines` | Auth | Persönlich `{ skip }` (0.783.0): Info-Linien im sequenziellen Durchlauf überspringen (`CourseProgress.SkipInfoLines`, in `GET /{bookId}` als `skipInfoLines`); Schalter im ⋮-Menü der Kurs-Detailseite |
| GET | `/api/courses/{bookId:int}/ebook-refs` | Auth | Wo die Linien im E-Book stehen (0.792.0): `[{ lineId, ebookId, ebookTitle, diagramId, page, label }]`, nur sichtbare Bücher; Löser zeigt „Im Buch · S. n“ (öffnet `/ebooks/{id}?page=&diagram=`, legt das Diagramm aufs Brett) |
| POST | `/api/courses/{bookId:int}/ebook-refs` | Auth (Besitzer/Admin) | „Mit E-Book verknüpfen“ `{ ebookId? }` (0.792.0, `CourseEbookLinker`): Abgleich über die Figurenstellung der Linie bzw. nach ihrem ersten Zug; ohne `ebookId` das sichtbare Buch mit den meisten Treffern (≥ 3); ersetzt die Verweise auf dieses Buch (`CourseLineEbookRefs`). Robust gegen Neulesen (0.793.1): der Verweis speichert Buch, Figurenstellung und Seite, das Diagramm fällt beim Löschen auf `null` (SetNull) und wird nach dem Neulesen (`EbookDiagramWorker`) bzw. beim Abruf über die Stellung wiedergefunden (nächste Seite gewinnt) — `CourseEbookLinker.RelinkEbookAsync` |
| POST | `/api/courses/{bookId}/convert-to-repertoire` | Auth | „Kurs → Repertoire umwandeln": legt aus dem Kurs-PGN (`CourseRepertoireConversionService.ConvertCourseToRepertoireAsync` → `RepertoireService.CreateFromPgnAsync`, `UseForExtension=false`) ein neues Repertoire an; ein EIGENER Kurs wird dabei entfernt (Verschieben), ein geteilter bleibt. Videos zum Kurs zeigt das neue Repertoire nicht (`video-archiv.md`, „Umwandeln“). Zugriff wie andere Kurs-Endpoints (kein Zugriff → 404). **Kalkulationsbücher → 404** |
| GET | `/api/courses/reprocess/status` | Auth | Aufbereitungs-Status der verwaltbaren Kurse (Admin: alle; sonst eigene): `{ currentVersion, total, stale, reprocessableLocally, fromCache, refetchable, needsReimport }` (`fromCache` ⊆ `reprocessableLocally`), dazu `running, runTotal, runDone` des eigenen laufenden Laufs (1.057.0) — Basis fürs gemeinsame Aktualisieren-Banner. Quelle gefüllt / trägt `[ChessableOid]` steht gespeichert in `Books.SourceHasPgn`/`SourceHasChessableOid` (Setter von `BookSource.SourcePgn`, 1.058.0) statt IS NOT NULL/LIKE über den Text. Literal-Route vor `{bookId}` |
| POST | `/api/courses/reprocess` | Auth | Bereitet alle veralteten verwaltbaren Kurse neu auf: lokal in-place aus `Book.Source.SourcePgn` (Fortschritt/IDs bleiben), Chessable-Kurse mit `[ChessableOid]` vorher mit frischen Zugtexten aus dem Linien-Cache (`StaleAction.Cache`), Chessable-Altbestand ohne Quelle wird als Re-Fetch-Job eingereiht; sonst übersprungen. Chessable-Platzhalter (`@@StartSquare@@` …) und HTML-Reste in den Kommentaren löst der Lauf auch dort auf, wo der Linien-Cache nichts hat (`ChessableCommentText.CleanStoredPgn`, Pipeline 22; fehlt der ganze Kurs im Cache, bleibt er trotzdem veraltet). `?localOnly=true` („Aus Cache") lässt nur den Re-Fetch aus. Läuft im Hintergrund (`ReprocessLauncher`), antwortet sofort 202 `{ started }`; Ergebnis im Log (`reprocessed, updatedLines, rebuiltFromCache, cacheLinesReplaced, enqueued, skipped, failed`) |
| POST | `/api/courses/{bookId}/share` | Auth | „Kurs mit ausgewählten Personen teilen" (Batch) `{ recipientUserIds[] }` — nur der Besitzer eines persönlichen Kurses; Empfänger müssen befreundet sein (Admin an alle). Antwort `{ shared, skipped[] }` (übersprungen mit Grund `self`/`not_found`/`not_friends`/`duplicate`); legt je neuem Empfänger die Notification `course_shared` an. Empfänger sehen auch die Videos, die der Besitzer zu diesem Kurs gesichert hat (ebenso Mitglieder freigegebener Gruppen; `video-archiv.md`). 403 wenn nicht Besitzer |
| GET | `/api/courses/{bookId}/shares` | Auth | Mit welchen Nutzern ist dieser eigene Kurs geteilt (für den Teilen-Dialog); 403 wenn nicht Besitzer |
| DELETE | `/api/courses/{bookId}/share/{recipientId}` | Auth | Freigabe des eigenen Kurses für einen Empfänger zurücknehmen (idempotent); 403 wenn nicht Besitzer |
| POST | `/api/courses/{bookId}/link` | Auth | Kurs mit einem anderen (zugänglichen) Kurs verknüpfen (Buch↔Workbook) `{ linkedBookId }` — persönlich, symmetrisch, je Buch max. 1 Partner (ersetzt bestehende). 400 self-link, 404 unzugänglich |
| GET | `/api/courses/{bookId}/link` | Auth | Aktuell verknüpfter Partner-Kurs `{ linkedBookId, linkedDisplayName }` (leer wenn keiner) — für den Schnellwechsel im Solver. Literal-Route |
| DELETE | `/api/courses/{bookId}/link` | Auth | Verknüpfung dieses Kurses lösen (beide Richtungen, idempotent) |
| GET | `/api/courses/{bookId:int}/flashcards` | Auth | PERSISTENT als Flashcard markierte Linien des Users in diesem Kurs `{ lineIds }` (kein Zugriff → 404) |
| POST/DELETE | `/api/courses/{bookId:int}/flashcards/{lineId:int}` | Auth | Flashcard-Markierung setzen/entfernen (idempotent) → `{ marked }`; 404 wenn kein Kurs-Zugriff oder Linie nicht im Buch. Logik in `FlashcardMarkService`; Frontend: Checkboxen im Durchsehen + „Markierte (n)"-Knopf bzw. ⋮-Menü der Detailseite → `/courses/:bookId/flashcards?marked=1` |
| GET | `/api/courses/{bookId:int}/translations` | **AllowAnonymous** | Kurs-Übersetzungen (0.548.0, `CourseTranslationController`): `{ sourceLanguage, languages[{ language, linesTranslated, linesTotal, linesUntranslatable }], jobs[{ id, bookId, language, status, linesTotal, linesDone, linesFailed, automatic, requestedByMe, queuePosition, createdAt, startedAt, finishedAt, lastError }], quietUntil, myOpenJob?{ jobId, bookId, bookName, language, status }, available, canRequest }` — `status` klein (`queued/running/done/failed/cancelled`), `jobs` = offene (laufender zuerst, dann nach Platz), dahinter die 5 jüngsten erledigten; `queuePosition` nur bei `queued` (1 = der nächste). Lesbar wie der Kurs, anonym nur ein öffentlicher (sonst 404). Bestimmt beim ersten Abruf die Quellsprache |
| POST | `/api/courses/{bookId:int}/translations` | Auth | Übersetzung anfordern `{ language }` → **202** mit dem Auftrag (`jobs[]`-Form), **200** mit einem schon offenen für (Kurs, Sprache). 400 `{ reason, message }` mit `unsupported-language`/`same-language`/`nothing-to-translate`, **409** `user-limit` (+ `openJob`), **503** `not-configured`, 404 ohne Kurs-Zugang. In der Sperrzeit angenommen (wartet). Regeln unter „Anmerkungen in mehreren Sprachen" → KURSE |
| DELETE | `/api/courses/{bookId:int}/translations/{jobId:int}` | Auth | Auftrag zurückziehen: den eigenen WARTENDEN (Admin: jeden offenen, ein laufender bricht sofort ab) → 204; 403 fremder, 409 `not-waiting`, 404 unbekannt/kein Zugang |
| PUT | `/api/courses/{bookId:int}/comment-language` | Besitzer/Admin | Quellsprache der Kommentare korrigieren `{ language }` (nur die Form geprüft, `und` = nicht bestimmbar) → `{ sourceLanguage }`; 403 nicht Besitzer, 400 `invalid-language`. Vorhandene Übersetzungen bleiben gültig |
| GET | `/api/admin/course-translations` | `books.manage` | Warteschlange (laufender zuerst, dann in Dienst-Reihenfolge, mit `bookName`/`requestedByUsername`) + 50 jüngste erledigte, `quietUntil`, `available`, `autoLanguages`, `untranslatable` (aufgegebene Linien je Sprache, siehe `anmerkungen-in-mehreren-sprachen.md`) — nur Endpoint, keine Oberfläche |

**Code-Aufteilung (Zerlegung Z4, Codereview 2026-09-29):** `CourseController` spricht weiter nur mit
`Services/Courses/CourseService.cs` — der ist seit der Zerlegung eine Fassade und hält selbst nur noch Lesen
(Kapitel, Puzzles, öffentliche Kurz-Links) und Themen-Tags. Dahinter: `CourseListQuery` (Kursliste +
Menü-Sichtbarkeit aus EINER Buchmenge), `CourseSolverService` (next/results/info/reset, „Offene nochmal“,
„Info-Linien überspringen“, ✓/✗-Stand), `CourseScopeStatistics` (Buch-/Kapitelstatistik, reines Zählen in
`BuildScope`), `CoursePersonalService` (Pins, Verknüpfungen), `CourseSharingService` (Teilen),
`CourseCreationService` (persönliche Kurse anlegen/löschen), gemeinsame Zählregeln in `CourseProgressRules`
(`Percent`, `SolvedQuizResults`, `AttemptsSinceReset` …). PGN-Export: `CoursePgnExportService`.

**Ladezeit beim Öffnen (1.088.1):** EF übersetzt jede Abfrageform beim ersten Aufruf im Prozess; der Solver-Weg `/next`
hat gut ein Dutzend davon. Nach einem Neustart kostete der erste Kursaufruf auf Prod deshalb `/next` 5,4 s (SQL je < 10 ms).
`CourseQueryWarmup` (Hosted Service, `CourseWarmup:Enabled`/`DelaySeconds`) läuft 20 s nach dem Start alle Kurs-Abfragen
einmal lesend mit Nutzer 0 durch (`CourseSolverService.PickNextAsync` = lesender Teil von `/next`). Das Frontend holt das
ganze Buch fürs Offline-Speichern (`/puzzles`) und die E-Book-Verweise erst NACH der ersten `/next`-Antwort.

**Gerätekopie im Löser** (`features/puzzles/book-course-mode.ts`, `book-offline.util.ts`): Gäste spielen einen öffentlichen Kurs aus
einer Kopie im localStorage (`GET /{bookId}/public`, seitenweise), für Angemeldete ist sie der Offline-Vorrat (`/{bookId}/puzzles`).
- **Erneuert** wird sie beim Öffnen bzw. bei der nächsten Aufgabe, wenn sie älter als 24 Stunden ist, nur online und im
  Hintergrund. Zeitpunkt (`at`) und letzter Anlauf (`tryAt`) stehen im Vermerk `rookhub_book_lang_<Datei>` und gelten für alle Tabs;
  nach einem Anlauf ohne Ergebnis frühestens nach einer Stunde wieder. Geschrieben wird erst die ganze neue Fassung an die Stelle
  der alten (nie zwei Kopien); passt sie nicht in den Speicher, gilt die alte einen Tag weiter.
- Die gezeigte Aufgabe bleibt stehen, die neue Fassung gilt ab der nächsten. Ein Netz- oder Serverfehler lässt die alte Kopie
  liegen, **404/403** (kein Zugriff mehr) verwirft sie.
- **Fortschritt der Gäste** (`rookhub_course_local_solved_<bookId>`, Linien-Ids) bleibt in jedem Fall. Ein erneuter Import behält die
  Ids; bekommen Linien doch neue (gelöscht und wieder angelegt), überträgt ihn `renumberedLines` über Inhalt und `lineId`.

**Kapitelnamen** (Entscheidung User 25.10.): EINE Normalisierung `ChapterOrder.NormalizeChapter` (außen getrimmt,
leer/Whitespace → „ohne Kapitel" = `null`), SQL-Gegenstück `ChapterOrder.WhereChapter` (`TRIM(Chapter)`). Gilt für
Kapitelliste/Solver-Index (`/chapters`, `chapterIndex`), Kapitel-Modus und -Statistik, Detailseite, Kapitel im
`BookPuzzleDto`, Wochenpost aus Kapitel, PGN-Export und die Termin-Sperre der Kalk-Serie (`CalcVisibility.IsHidden`).
„ Kapitel A " und „Kapitel A" sind überall EIN Kapitel; die gespeicherten Namen bleiben unverändert (keine Migration).

## Hinweis „So kommen deine Kurse hierher“ (1.117.0)

`features/courses/course-import-hint.component.ts`, oben in `/courses`. Erscheint, wenn die Serverantwort keinen Kurs mit
`isOwned` enthält (freigegebene und geteilte zählen nicht), nicht offline und nicht bei Ladefehler. Wege nach Menüfreigabe:
`chessable` → RepCheck-Schritte und Hauptknopf zu `/chessable` (dort die Begründung, dann die Stores); `repertoires` →
PGN mit Eröffnungen; immer → PGN mit Aufgaben (Hochladen-Dialog, ohne `chessable` der Hauptknopf). Ein gültiger
`extension`-Token in `GET /api/profile/tokens` heißt „RepCheck verbunden“: nur der letzte Schritt, Hauptknopf öffnet
chessable.com. Die Sperr-Warnung vor dem Holen zeigt weiterhin RepCheck. Ausgeblendet: `rookhub_courses_hint_off_<userId>`.

## Persönliche Taktiken (0.968.0)

Wunsch 2026-11-14: am Ende der Zusammenfassung einer Partie (`docs/api/partie-zusammenfassung.md`; bis 0.972.x unter der Übersicht
„Empfohlene Übungen“, die seit 0.973.0 entfallen ist) der Knopf „Taktiken trainieren“ —
die Aufgaben der Partie als Kapitel in einem persönlichen Kurs, gelöst im normalen Kurs-Löser (sequenziell, Fortschritt und Statistik
wie jeder Kurs). `Services/Courses/PersonalTacticsCourse.cs`, `Controllers/Courses/PersonalTacticsController.cs`.

`POST /api/courses/personal-tactics/from-game`, Body `{ kind, id?, token?, lang? }` — die Partie auf demselben Weg, auf dem die Seite
ihre Übungen liest, mit derselben Zugriffsprüfung:

| `kind` | Felder | Zugriff (sonst 404) |
|---|---|---|
| `club` | `id` | `league.view` (403) + Verein der Partie über `LeagueClubResolver` (`?club=` wie `GET /api/league/club/games/{id}`) |
| `own` | `id` | Besitzer der Partie |
| `club-share` | `token`, `id` | Liga-Teilen-Link, Partie an einem Brett SEINER Begegnung |
| `club-link` | `token` | gültiger Link der Vereinspartie (`/cg/{token}`) |
| `own-share` | `token` | gültiger Teilen-Link der Partie (`/g/{token}`) |

Immer angemeldet (auch bei den Link-Wegen: der Kurs gehört dem Konto, das klickt). Antwort `{ bookId, chapterIndex, chapter, created,
lines }` — `chapterIndex` ist der Solver-Index für `courses/:bookId/chapter/:index/sequential` (`null` nur, wenn das Kapitel keine
abfragbare Linie mehr hat), `created = false` = das Kapitel gab es schon. 400 `{ message }` bei unbekanntem `kind` und bei einer
Partie ohne lösbare Aufgabe (dann entsteht auch kein Kurs).

- **Einzelne Aufgaben teilen**: nur über den Teilen-Link mit Token; der Empfänger sieht die Aufgabe ohne Spieler und Herkunft (`book-puzzles.md`, „Aufgaben aus eigenen Partien“).
- **Ein Kurs je Konto**: das Buch heißt intern `personal-tactics-u{userId}.pgn` (`Book.FileName`, eindeutiger Index) — erkannt am
  Dateinamen, nie am Anzeigenamen; Umbenennen verdoppelt nichts. `OwnerUserId` = das Konto (nur für es sichtbar, wie jeder
  persönliche Kurs — teilen, umbenennen, löschen wie dort), `Kind = Puzzle`, `Themes = tactics`, `Tags = personal,tactics`, kein
  Pool-Flag. Name beim ersten Anlegen aus `lang`: `de…` → „Persönliche Taktiken“, sonst „Personal tactics“. Einziges eigenes Feld: `BookPuzzles.Why` (1.001.0, unten).
- **Ein Kapitel je Partie**: die Linien tragen `LineId = {Datei}:{club|own}{PartieId}:{nn}` (eindeutiger Index). Gibt es Linien mit
  diesem Anfang, wird ihr Kapitel geöffnet (auch umbenannt) und NICHTS neu berechnet — das Kapitel hält fest, was beim ersten Klick
  empfohlen war, der Fortschritt bleibt. Gleichzeitige Klicks: der zweite stößt am Index an (`DbIdempotency`) und liest das Kapitel
  des ersten; dasselbe für das Buch. Löscht der Nutzer das Kapitel, legt der nächste Klick es neu an.
- **Kapitelname**: „Weiß – Schwarz (Jahr)“ (wie die Titel der Taktik-Ernte) aus den GESPEICHERTEN Namen der Partie — bei
  anonymisierten Vereinspartien also „Delmarko, Dietmar – Schwaz (2026)“, nie die internen Klarnamen und ohne Auflösung über die
  Ligarunde. Schon vergeben (zweite Partie derselben Spieler im selben Jahr) → „… · 2“. Neue Kapitel stehen am Ende (`Round` zählt weiter).
- **Linien** (Reihenfolge des Abschnitts, nur Lösbares): Lichess-Aufgabe → `Fen` vor dem Gegnerzug, `Moves` = Gegnerzug + Lösung,
  `StartPly = 0` (klassische Form wie die Taktik-Ernte), `BookRating` = Lichess-Wertung, `Title` = „19. · Lichess {LichessId}“;
  Buchdiagramm mit bestätigter Lösung → Diagrammstellung, `Moves` = Buchlinie, `Title` = „19. · {Buchtitel}, S. n“; wer löst,
  bestimmt `BookSolverLine` (0.973.1, siehe unten): `StartPly = -1` (Löser in der Diagrammstellung am Zug) oder `StartPly = 0`
  (erster Zug = Gegnerzug). „Beispiel im Buch“ ohne Lösung oder ohne bestimmbare Löserseite fehlt. `Tags` = Thema der Stelle + Themen der Aufgabe, `Source =
  game-exercise`, `SourceGame = club|own:{id}:{ply}` („Zur Partie“ im Löser) — nur, wenn der Nutzer die Partie auf ihrem eigenen Weg
  sieht (nicht über einen Teilen-Link). Keine Tipp-Generierung, keine Kommentare.
- **Der Löser spielt nie die Seite, die verliert** (0.973.1, Meldung 2026-11-14: „Alekhine: Move by Move“, S. 154 — Schwarz am Zug,
  Buchlinie 30…Ta8 31.Tb6 Txa7 32.Tb8#, der Löser sollte Schwarz spielen). Stockfish bestätigt nur den ERSTEN Zug der Buchlinie, und
  auch der beste Zug einer verlorenen Stellung ist „bestätigt“. Die Regel sitzt an einer Stelle, `Services/Puzzles/BookSolverLine.cs`
  (über `BookExercises.SolverLineOf` für alle Verbraucher der Buchdiagramm-Aufgaben): Linie endet **matt** → es gewinnt, wer den letzten
  Zug macht; ungerade Halbzugzahl = Seite am Zug löst (`StartPly = -1`), gerade = der erste Zug gehört dem Verlierer → klassische Form
  (`StartPly = 0`, `Fen` = Diagramm = Stellung vor dem Gegnerzug, `Moves` unverändert). Linie endet **nicht matt** → die Seite am Zug
  löst nur, wenn die Engine sie klar vorn sieht (`EngineEval` ≥ 200, dieselbe Schwelle wie die Motiv-Signatur); sonst ist die
  gewinnende Seite nicht sicher bestimmbar → keine Aufgabe (höchstens „Beispiel im Buch“). Nicht regelgerecht nachspielbare Linien
  (falsch gelesene Diagramme) fallen ebenfalls weg. Prod 14.11.: von 12 146 lösbaren Buchdiagrammen mit Signatur hatten 648 den
  Verlierer am Zug (jetzt mit Gegnerzug voran), 15 sind unspielbar, 0 unbestimmbar.
  Derselbe Baustein versorgt seit 0.975.0 den Modus „Lösen“ des E-Book-Lesers (`BookSolverLine.ForReader`, Felder
  `solvable`/`opponentFirst` je Diagramm — `docs/api/ebooks.md` → „Lösen: wer löst“).
- **Bestand** (`PersonalTacticsLineRepair`, Hosted Service, einmalig beim Start, Marke `SystemSettings` →
  `PersonalTactics.SolverSideRepair`): wendet dieselbe Regel auf vorhandene Linien mit `Source = game-exercise` und `StartPly = -1` an —
  Gegner setzt matt → `StartPly = 0` (Tipps der Linie geleert); unspielbar/unbestimmbar → `Retired` + `IsInfoOnly` (`Retired` allein
  nähme die Linie nur aus den Zufallstöpfen, erst `IsInfoOnly` aus Abfrage und Fortschritt); nichts wird gelöscht, andere Linien und
  alle Lernstände bleiben. Keine Migration, weil die Regel Schachlogik braucht (Linie nachspielen, Matt erkennen). Die Bewertung
  einer Linie ohne Matt wird am Buchdiagramm mit derselben Stellung und Linie nachgeschlagen.
- **„Warum diese Aufgabe“** (1.001.0, Wunsch 2026-11-22: „kannst du dort immer vermerken, warum du glaubst, dass die Linie relevant
  ist?“): jede Linie trägt in `BookPuzzles.Why` (varchar(600), Migration `AddBookPuzzleWhy`) einen SPRACHNEUTRALEN Vermerk als JSON,
  gebaut von `Services/Courses/PersonalTacticsWhy.cs` rein aus der Gruppe der Empfohlenen Übungen und der Aufgabe — nichts erfunden:
  Motivstelle (`ply`, `white` = Seite mit dem Motiv, `reason` = `missedTactic`/`allowedTactic`/`missedMate`/`playedMate`/`forcedMate`/
  `mateThreat`, `theme`, `mateIn`), der Partiezug, den der Satz nennt (`movePly` + `moveSan`; bei `allowedTactic` der zulassende Fehler
  DAVOR), die Art des Treffers (`match` = `strict`/`family`/`theme`, bei `theme` das aufgefüllte Thema `matchTheme`; `book` =
  Buchdiagramm), bei gleicher strenger Signatur von Gabel/Fesselung/Spieß die Figuren (`piece`, `targets` aus `fork|N|KQ` bzw.
  `pin|B|N>K`) und weitere Stellen mit demselben Bild (`also`, höchstens 8). Dafür trägt `GameExerciseGroupDto` seit 1.001.0 `Motif`
  (strenge Signatur), `MoveSan` und `PrevMoveSan`. `BookPuzzleDto.why` liefert ihn an den Löser; der Satz entsteht im Frontend
  (`features/puzzles/line-why.util.ts`, Schlüssel `book.why.*`, en/de/hr/hu), z. B. „Warum diese Aufgabe: Passt zu 21…Sb6 in der
  Partie: Schwarz hat dort das Motiv „Gabel“ verpasst. Diese Aufgabe hat dasselbe Muster: Springer gabelt König und Dame.“ Seite als
  Weiß/Schwarz, nicht „du“ (bei Vereinspartien ist der Nutzer oft keiner der beiden). Die Spielstärke steht nicht drin (das DTO trägt
  das Ziel-Rating nicht).
- **Bestand ohne Vermerk** (`PersonalTacticsWhyBackfill`, Hosted Service, einmalig, Marke `PersonalTactics.WhyBackfill`): je Partie aus
  der `LineId` (Besitzer aus dem Dateinamen, `club|own` + Id) die Linien mit dem Buchzugriff des Besitzers neu rechnen
  (`PersonalTacticsCourse.LinesAsync`, `ebooks.manage` über `PermissionResolver`) und einer vorhandenen Linie den Vermerk der Aufgabe mit
  gleicher `Fen`, gleichen `Moves` und gleicher Zugnummer im `Title` geben. Keine oder mehrdeutige Zuordnung → kein Vermerk (nichts
  raten); `StartPly` zählt nicht (die Löserseiten-Reparatur kann es umgestellt haben). Nur `Why` wird geschrieben, Lernstände bleiben.
- **Auswahl**: beim Klick serverseitig neu aus `GameExercises` (je Partie und Stelle fest gesät, derselbe Betrachter wie beim Anzeigen)
  — sie stimmt mit dem Abschnitt überein, solange sich der Aufgabenbestand zwischen Laden und Klick nicht ändert. Seit 0.976.0 findet
  die Auswahl mehr Stellen (Mattdrohung, Matt am Schluss, Grundreihe, hängende Figur) und füllt jede auf sechs lösbare Aufgaben auf;
  ein schon angelegtes Kapitel bleibt, wie es ist — die neue Auswahl greift nur beim ersten Klick einer Partie. Das Thema der Stelle
  steht vorn in den `Tags` der Linie (`fork`, `backRankMate`, `smotheredMate`, `hangingPiece`, sonst `mateInN`).
- **Aufbereitung**: kein Quell-PGN; `ImportVersion` steht auf der aktuellen Pipeline-Version und wird bei jedem Aufruf nachgezogen
  (wie beim Einfügen von Linien in handgepflegte Kurse). Ein „Aktualisieren“-Lauf fasst das Buch nie an (`StaleAction.Manual`); nach
  einer Erhöhung von `ImportPipeline.CurrentVersion` trüge es bis zum nächsten Klick das (!) der Kursliste.
