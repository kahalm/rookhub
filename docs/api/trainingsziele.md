# Trainingsziele (auth)

> Ausgelagert aus `CLAUDE.md` am 2026-10-11 (Abschnitt „REST API → Trainingsziele (auth)“). Neue Doku zu diesem Bereich gehört HIERHER, nicht in die CLAUDE.md.

Tagesziele Puzzles/Buch-Kurs/**Chessable** (in Minuten) + wöchentliches Spielen-Ziel (Anzahl Rapid-/Classical-Partien pro ISO-Woche) + Wochenziel (volle Tage); effektives Ziel = persönlicher Override > zuletzt aktualisierte Gruppen-Vorlage > keins. Tracker aggregiert je UTC-Tag die verbrachte Zeit (Pro-Einzelpuzzle-Clamp 1800 s, Chessable-Häppchen-Clamp 3600 s) für Puzzles/Buch/Chessable + die Partienzahl für Spielen und markiert Tage none/partial/full (**Tagesstatus aus Puzzles + Buch + Chessable** — Spielen ist ein Wochenziel). Kategorien-Quellen: Puzzles = PuzzleAttempt + EndlessSession + BookPuzzleAttempt; Buch/Kurs = **alle CourseAttempts** (Quelle courseBook, `CourseProgress`; `Book.Kind` spielt keine Rolle; Thema aus den Buch-Themen-Tags `Book.Themes`, bei mehreren Tags gleichmäßig aufgeteilt, leer = Taktik; **jeder** Kurs-Versuch zählt, nicht nur die Erstlösung); **Chessable = ChessableActivity** (aktive Trainingszeit, von der RepCheck-Extension via `POST /api/extension/training-activity` gemeldet). **Woodpecker = WoodpeckerAttempt** (eigene Quelle `woodpecker`/`WoodpeckerSeconds` seit 1.008.0, `WoodpeckerProgress`): fest Taktik, Deckel 1800 s je Versuch; ein Zyklus-1-Versuch, den `WoodpeckerService.ImportCourseAttemptsAsync` aus einem Kurs-Versuch übernommen hat (gleiches Konto, gleiche Aufgabe, gleiches `AttemptedAt`), zählt NICHT noch einmal — seine Zeit steckt schon in courseBook. Logik hinter der Fassade `TrainingGoalService` (Oberfläche für Controller, Bot-Statistik, ClubHub, Spielzeit-Abgleich, Extension) in `Services/Social/TrainingGoals/` (Codereview N9-008): `TrainingGoalStore` (Ziel-Auflösung + Vorlagen), `ChessableActivityLog`, `ManualActivityLog`, `ActivityTimerStore` (Vorlagen + Timer); je Quelle eine Abfrage + reine Zusammenführung (`PuzzleProgress`, `CourseProgress`, `ChessableProgress`, `WoodpeckerProgress`, `PlayProgress`, `ManualProgress`, gebündelt in `TrainingAggregation`, Deckel in `TrainingCaps`), reine Projektion auf Tracker/Tagesreihe/Heute samt Wochenanfang Montag in `TrainingDayProjection`; Admin-Vorlage je Gruppe siehe Gruppen-Tabelle.

**Manuelle Offline-Aktivitäten** (selbst gemeldet, korrigierbar): `ManualActivities` (`/api/training-goals/manual` GET/POST/PUT/DELETE) speist **dieselben bestehenden Kategorien** — kein neues Ziel-Feld. Mapping je `ManualActivityKind`: **OtbGame** → Spielen (+Amount Partien/Tag, Cap 50), **OfflinePuzzle** → Puzzles (Amount Min), **OfflineStudy** + **Coaching** → Buch/Kurs (Amount Min), **Blitz**/**Rapid**/**Classical** (4/5/6 in der Datenbank, 1.162.0) → Spielzeit-Quelle der Kategorie (Amount Min, zählt nicht in „Spielen“); Minuten-Arten via `PerSessionCapSeconds` (4 h) gedeckelt. Tage mit ≥1 manuellem Eintrag liefern `TrackerDayDto.HasManual=true` (Tracker-Marker „manuell").

Spielen-Tracking: `PlayTimeService` (typed HttpClient) holt Lichess exakt (createdAt/lastMoveAt) + chess.com Best-Effort (PGN-Header UTCDate/UTCTime↔EndDate/EndTime) öffentlich ohne Login; `PlayTimeSyncService` (BackgroundService, `PlayTime:IntervalHours`=6) + manueller `/sync-play`-Button. Die gespielte ZEIT ist davon getrennt, siehe „Spielzeit“ unten. Gezählt: Lichess `speed` rapid+classical, chess.com `time_class` rapid (keine eigene classical-Live-Klasse); Bullet/Blitz/Korrespondenz zählen nicht.

| Methode | Endpoint | Auth | Zweck |
|---------|----------|------|-------|
| GET | `/api/training-goals` | Auth | Effektives Ziel (`source` personal/group/none, ggf. `groupName`) |
| PUT | `/api/training-goals` | Auth | Persönlichen Override setzen (PuzzleMinutes/BookMinutes 0–600, PlayGames 0–200 Partien/Woche, WeeklyDaysTarget 0–7) |
| DELETE | `/api/training-goals` | Auth | Override entfernen → Rückfall auf Gruppen-Vorlage |
| GET | `/api/training-goals/today` | Auth | Heutiger Fortschritt Puzzles/Buch (Tag) + Spielen-Partien (Woche) + Tagesstatus + Wochenstand (X/Y Tage) |
| GET | `/api/training-goals/tracker?weeks=27` | Auth | Tagesreihe (nur Tage mit Aktivität) für die Tracker-Heatmap; je Tag auch PlayGames (informativ) |
| GET | `/api/training-goals/daily-series` | Auth | Vollständige Tagesreihe (ganze Historie, **ungedeckelt** durch das 53-Wochen-Fenster), je Tag bySource+byTheme — Basis für die client-seitig umschaltbare Perioden-Aufschlüsselung (Tag/Woche/Monat/Jahr/Gesamt mit Durchschalten) |
| POST | `/api/training-goals/sync-play` | Auth | Gespielte Rapid-/Classical-Partien (Lichess/chess.com) des eigenen Users sofort synchronisieren. Je Plattform höchstens alle 5 min (`PlayTimeService.ManualSyncCooldown`; sonst `synced: false` + `retryAfterSeconds`), dazu Rate-Limit `sync-play` (3/min je Konto) gegen parallele Anfragen; der Hintergrund-Sync ist ausgenommen (Codereview F5-002) |
| GET | `/api/training-goals/online-games` | Auth | Schalter „Online-Partien als Trainingszeit zählen“: `{ count, linked, loading }` (`linked` = Name im Profil, `loading` = das laufende Jahr wird noch geholt) |
| PUT | `/api/training-goals/online-games` | Auth | `{ count }` setzen; wirkt auch auf vergangene Tage |
| GET | `/api/training-goals/manual?take=200` | Auth | Eigene manuell eingetragene Offline-Aktivitäten (neueste zuerst) |
| POST | `/api/training-goals/manual` | Auth | Manuelle Offline-Aktivität anlegen `{ date (yyyy-MM-dd, nicht Zukunft), kind, amount, note? }` — `kind` ∈ OtbGame/OfflinePuzzle/OfflineStudy/Coaching/Blitz/Rapid/Classical; `amount` = Partienzahl (OtbGame, 1–50) bzw. Minuten (sonst, 1–600), serverseitig geklemmt. 400 bei ungültigem/Zukunfts-Datum |
| PUT | `/api/training-goals/manual/{id}` | Auth | Eigene manuelle Aktivität ändern (404 wenn nicht vorhanden/nicht eigene) |
| DELETE | `/api/training-goals/manual/{id}` | Auth | Eigene manuelle Aktivität löschen (404 wenn nicht vorhanden/nicht eigene) |
| POST | `/api/training-goals/timer/start?replace=` | Auth | Offline-Timer starten (`{ presetId }` oder `{ label, kind, theme? }`). Läuft schon einer: ohne `replace=true` 409 `{ message, timer }` mit dem laufenden Timer (F5-008; vorher wurde er still verworfen), mit `replace=true` ersetzt — ohne Eintrag. Die Dashboard-Kachel schickt `replace` nur nach der Rückfrage „Es läuft bereits ein Timer …“ und zeigt bei 409 den laufenden Timer; ein Poll-Fehler behält den letzten Zustand. |

## Partien am Brett (1.159.0, alle Quellen seit 1.160.0)

Alle eigenen klassischen Brettpartien zählen als Trainingszeit: Quelle `classicalSeconds` („Klassisch“, bis 1.161.0 eigene Quelle „Partien am Brett“; Thema „Sonstiges“), am Tag der
PARTIE, in Tagesziel, Verlauf, Tagesstatus, Serie und Jahresrückblick. Gerechnet wird bei jedem Abruf (`BoardGameTimes`), es gibt
keine zweite Ablage — löschen, korrigieren und neu einlesen wirken von selbst, Altes zählt rückwirkend. Dieselbe Liste liefert die
PARTIENZAHL „Am Brett“ des Jahresrückblicks (`kind`: `league`/`tournament`). Das Spielen-Ziel (`playGames`) bleibt unberührt.

- **Gespeicherte Partien** (`SavedGames` des Nutzers), gleich aus welcher Quelle — nie Online: nicht chess.com/lichess, kein
  PGN-Import mit Online-Kopf (`SavedGameKinds`). Ein Stapel in LeagueHub zählt nicht beim Hochladenden.
- **Gespielte Runden ohne gespeicherte Partie** (`OfficialBoardGames`): Ligapartien mit der FIDE-Id des Profils (`LeagueGames`) und die
  Partien der Spielerkarte (`PlayerTournamentResults.GamesJson`) von Turnieren mit Bedenkzeitklasse Standard, pauschal am Rundentag.
  Spielfrei und kampflos nie. Ohne bekannten Rundentag weder Zeit noch Zahl. Ein Turnier, das als Liga geführt wird, nur über die Liga.
- **Eigene**: Seite über `SavedGameOwnership` (festgelegte Seite, FIDE-Id, Vor- und Nachname). Sonst `notOwn`.
- **Klassisch** = Grundzeit + 60 × Inkrement über 60 Minuten. Die Bedenkzeit kommt der Reihe nach aus der Partie, dem Turnier
  (`TournamentTimeControls`, Liga-Nummer oder chess-results-Link), dem Turniernamen („Blitz“, „Rapid“, „Schnell…“ = nicht
  klassisch), einem eigenen Turnier, das an dem Tag lief. Sonst `notClassical`.
- **Beleg**: unbekannte Bedenkzeit genügt nur beim Partieformular und bei einer zugeordneten Runde. Jede andere Partie muss am Brett
  gespielt sein (Vereinspartie oder PGN-Kopf nach der Regel der Lasche „Am Brett“) UND eines davon haben: klassische Bedenkzeit an
  Partie oder Turnier, chess-results-Nummer, zugeordnete Ligarunde, Name eines Turniers oder Mannschaftsbewerbs, eigenes klassisches
  Turnier (bis 10 Tage) an diesem Tag. Sonst `unproven`; die Dauer lässt sich von Hand eintragen, dann zählt sie. Simultan ist kein Beleg.
- **Zuordnung zur Runde**: Gegner (Nachname, ein Lesefehler erlaubt) und Farbe müssen passen. Mit Datum: gleiches Turnier (auch
  verlegt) oder höchstens 3 Tage Abstand. Die gespeicherte Partie hat Vorrang, die Runde zählt dann nicht noch einmal.
- **Tag**: `PlayedAt`, sonst Spieltag der zugeordneten Vereinspartie, sonst die EINE Runde, bei der Gegner, Farbe, Ergebnis und
  Turniername (gemeinsames Wort oder Abkürzung wie „SSM 26“, Jahr darf nicht widersprechen) passen. Die Partie selbst wird nicht
  geändert. Nicht eindeutig: `noDate`; in der Zukunft `future`.
- **Doppelte**: gleiche Vereinspartie, gleiche Runde, gleiche erste 24 Halbzüge (bei nicht widersprechendem Datum) oder gleicher Tag,
  gleiche Seite und gleicher Gegner zählen einmal (`duplicate` + `duplicateOf`). Vorrang: eigene Angabe, Uhr, Formular, älterer Eintrag.
- **Dauer aus der Uhr** (`BoardGameDuration`): verbrauchte Zeit beider Seiten = Grundzeit + Inkremente + Zugabe nach der
  Zeitkontrolle − letzte notierte Restzeit, auf Minuten gerundet. Brauchbar nur, wenn die Bedenkzeit bekannt ist und je Seite
  mindestens 5 Zeiten stehen, die letzte höchstens 5 Züge vor Schluss, die verbrauchte Zeit nie zurückgeht (3 min Toleranz)
  und um die Zeitkontrolle keine Lücke über 5 Züge klafft. Züge nach der letzten Notiz zählen nicht mit.
- **Sonst pauschal 4 Stunden.**
- **Eigene Angabe** (`SavedGames.TrainingMinutes`): 1–720 Minuten schlägt alles (auch bei nicht klassisch oder doppelt),
  0 = nicht mitzählen (die Partie bleibt in der Partienzahl), `null` = automatisch. Nur Datum und eigene Seite bleiben Pflicht.
- **Deckel** 12 h je Partie (`PerBoardGameCapSeconds`); die Deckel der anderen Quellen gelten hier nicht und bleiben, wie sie waren.
- **Nicht erkennbar**: hat jemand dieselbe Partie zusätzlich von Hand als Training in Minuten eingetragen, zählen beide.
  „Partie am Brett“ von Hand (`OtbGame`) trägt nur die Zahl, keine Zeit.

Endpunkte: `docs/api/gespeicherte-partien.md`. Der Verlauf der Trainingsziele nennt Partien ohne Datum mit Link zum Nachtragen.

Die Partien der Spielerkarte brauchen einen Crawler, der `games` liefert, und Kartenfassung 5 (`docs/api/turnierverlauf.md`).

## Spielzeit: Blitz, Schnellschach, Klassisch (1.162.0)

Drei Quellen (`blitzSeconds`, `rapidSeconds`, `classicalSeconds`, Thema „Sonstiges“), überall wie die anderen: Tagesziel, Verlauf,
Trainingstage, Serie, Jahresrückblick. Gespeist aus Online-Partien, Handeinträgen und bei Klassisch den Partien am Brett (oben).

- **Kategorie** nennt die Plattform: Blitz = Blitz, Bullet, UltraBullet; Schnellschach = Rapid; Klassisch = Lichess `classical`
  (chess.com hat keine eigene Klasse). Gewertet und ungewertet, auch Varianten. Fernpartien nie.
- **Dauer** = Partiebeginn bis Partieende: chess.com `UTCDate/UTCTime` bis `EndDate/EndTime` (sonst `end_time`), Lichess `createdAt`
  bis `lastMoveAt`. Fehlende, leere oder negative Dauer zählt nicht, höchstens 4 h je Partie. Tag = UTC-Tag des Beginns.
- **Ablage** `OnlineGameTimes`: Sekunden und Partien je Konto, Plattform, Tag und Kategorie. Geschrieben wird die Summe einer
  Abruf-Einheit (`Batch`: chess.com Monatsarchiv, Lichess Tag), nie ein Zuwachs — ein wiederholter Abruf zählt nichts doppelt.
  Liefert die Plattform weniger Partien als gespeichert, bleibt der gespeicherte Stand.
- **Nachholen** (`PlayTimeService.GameTimes.cs`): beim ersten Lauf das laufende Jahr ab 1. Jänner, für jedes Konto mit verknüpftem
  Namen, auch ohne Spielen-Ziel. Monat für Monat bzw. Seite für Seite (150 Partien) mit Pause; der Fortschritt steht nach jedem Stück in
  `PlayTimeSyncs.TimeNext`. Der Hintergrunddienst prüft alle 10 min, was offen ist; nach einem Fehler frühestens 30 min später weiter (eine Zeitüberschreitung
  bei chess.com fragt er sofort einmal nach),
  nach „zu viele Anfragen“ pausiert die Plattform für den ganzen Lauf. Danach liest jeder Lauf nur das Ende neu (chess.com Vormonat und
  laufender Monat, Lichess ab gestern), ebenso der Knopf „Spielzeit aktualisieren“.
- **Fertig** ist das Nachholen, wenn `PlayTimeSyncs.TimeBackfilledAt` gesetzt ist (eine Zeile je Plattform; `TimeFrom` = ab wann
  erfasst, `TimeAccount` = für welchen Namen, `TimeError` = letzter Fehler). Ein anderer Benutzername im Profil beginnt von vorn.
- **Schalter** „Online-Partien als Trainingszeit zählen“ (`UserProfiles.CountOnlineGames`, Vorgabe an): gilt nur für Online-Partien
  und wirkt beim Rechnen, also auch rückwirkend; geholt wird trotzdem.
- Das Wochenziel „Spielen“ und die Partienzahlen sind davon unberührt.
- **Nicht erkennbar**: eine online gespielte Partie, die zusätzlich von Hand eingetragen ist, zählt doppelt. Gelöscht wird nichts von selbst.

## Trainerstunden (1.160.0)

Die Dauer der eigenen aufgezeichneten Trainerstunden (`TrainingLessons.DurationSec`, `docs/api/trainingsvideos.md`) zählt am Datum der
Stunde: Quelle `lessonSeconds`, Thema „Sonstiges“, überall wie die Partien am Brett (`LessonProgress`, bei jedem Abruf gerechnet).

- Nur Stunden des eigenen Kontos, auch bei einem Admin. Ohne Dauer zählt eine Stunde nicht. Gemeint ist die Stunde, nicht das Ansehen.
- Privater und allgemeiner Teil derselben Aufnahme zählen einmal (je Datum und je Videodatei).
- Steht am selben Tag ein Eintrag „Coaching“ von Hand, zählt nur das Größere von beiden. Andere Einträge bleiben.
- Deckel 6 h je Aufnahme.

## Real Chess Training (1.161.0)

Die aktive Rechenzeit verbundener Konten bei RCT: Quelle `rctSeconds`, Thema Taktik (wie ein Kalkulationsbuch ohne eigene Themen), am
UTC-Tag der Buchung, überall wie die übrigen Quellen (`RctProgress`). Deckel 10 h je Tag. Die Tabelle im Verlauf zeigt die Spalte
nur, wenn dort Zeit angefallen ist. Meldung der Tage: `docs/api/rct-anmeldung.md`.
