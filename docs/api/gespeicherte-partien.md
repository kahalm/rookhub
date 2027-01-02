# Gespeicherte Partien (auth + öffentlicher Teilen-Link)

> Ausgelagert aus `CLAUDE.md` am 2026-10-11 (Abschnitt „REST API → Gespeicherte Partien (auth + öffentlicher Teilen-Link)“). Neue Doku zu diesem Bereich gehört HIERHER, nicht in die CLAUDE.md.

Bereich „Partien" (`/games`): zeigt die über die RepCheck-Extension von chess.com/lichess gespeicherten Partien (dazu eingelesene Formulare und hochgeladene PGNs). Das ⋮-Menü der Partieseite bietet seit 0.553.0 „PGN kopieren" und „PGN herunterladen" — für JEDEN Betrachter, auch auf dem Teilen-Link (das PGN liegt dort ohnehin im Browser). Seit 0.592.0 dazu „Im Analysebrett öffnen" (ganzes PGN per Router-State, „Zurück" führt auf die Partie); das Analysebrett nimmt eine Partie außerdem über `?pgn=` an (für Sprünge von LeagueHub, der Router-State kommt über Seitengrenzen nicht an) und lässt das PGN nach einem Sprung im PGN-Feld stehen. Nachspielen als eigene SEITE `/games/{id}` (seit 0.513.0 dieselbe Komponente wie der Teilen-Link `/g/{token}`, `data.mode = 'own'`; vorher ein PGN-Viewer-Dialog — der Nutzer wollte eine Seite), „In Analyse öffnen" (PGN via Router-State an `/analysis`), Löschen, und Teilen über einen eindeutigen öffentlichen Link `/g/{shareToken}` (kein Login). Logik in `SavedGameService` (Fassade seit der Zerlegung Z13: `SavedGameImport` — Speichern/Upload/vom Server angelegt, `SavedGameCorrection` — Korrigieren, `SavedGameAnalysisLink` — Analyse/Kurve/Vereinspartien, `SavedGameSharing` — Teilen-Link, `SavedGamePgn` — PGN-Bau; seit W7b `SavedGameListing` — Liste samt Nachträgen und Übersichts-Abfrage der Erweiterung); Menü-Key `games` (Default `Registered`).

| Methode | Endpoint | Auth | Zweck |
|---------|----------|------|-------|
| GET | `/api/games?take=200` | Auth | Eigene gespeicherte Partien (neueste zuerst, ohne PGN). **Reihenfolge** (1.081.1) = das Datum der Spalte „Datum“: `PlayedAt`, sonst `CreatedAt`, absteigend, gleiches Datum → höhere Id zuerst; sortiert wird auf dem Server VOR dem Deckel `take` (vorher nur `CreatedAt` = Einlesedatum — eine heute importierte Partie von 2019 stand oben). Die Seite sortiert nicht um und hat keine wählbare Sortierung, also auch keinen gemerkten Anzeige-Zustand dafür. Seit 0.515.0 je Partie `analysis` = Stand der VERKNÜPFTEN Analyse (`status`, `analyzed`/`total`, `accuracyWhite`/`accuracyBlack` bei `done`) oder `null` — EINE gruppierte Zählung über alle verknüpften Ids, kein Abruf je Partie; fertige Analysen ohne abgelegte Genauigkeit (vor 0.515.0) werden dabei nachgerechnet (`AccuracyBackfillPerCall` = 10 je Aufruf). **`&q=`** = Freitextsuche über ALLE eigenen Partien (`SavedGameSearch`): Wörter UND-verknüpft (höchstens 8, Eingabe ≤ 200 Zeichen), je Wort Weiß, Schwarz, Quelle, Klassifizierer-Spalten, Tags (LIKE, maskiert) oder die PGN-Kopfzeilen Event/Site/Opening/Variation/ECO (regulärer Ausdruck, am Textanfang verankert, endet an der ersten Zugzeile; Züge und Kommentare nicht). Abgeleitete Klassifizierer (Blitz …) stehen nicht in der Spalte und werden nicht gefunden. Die Liste kennt kein Paging: `take` deckelt auch die Treffer (Seite: 500, dann Hinweis „Suche eingrenzen“) **`&kind=`** (0.949.0) = Lasche `all` (Vorgabe, auch für Unbekanntes) / `online` / `otb`, UND-verknüpft mit `q`, `take` deckelt innerhalb der Lasche (Regel unten, „Laschen der Partienliste“). **`&mine=true`** (0.954.0) = nur Partien, in denen der Kontoinhaber selbst spielt (Regel unten, „Nur meine Partien“), UND-verknüpft mit `q` und `kind`. Seit 0.954.0 je Partie zusätzlich **`summary`** `{ status: done\|requested\|running, link }` oder `null` (Regel unten, „Zusammenfassung in der Liste“), **`event`** (Turnier, „Turnier in der Liste“) und `clubGameId` |
| GET | `/api/games/kind-counts` | Auth | Zahl der eigenen Partien je Lasche `{ all, online, otb }` über das ganze Konto, OHNE Suche (0.949.0, Beschriftung der Laschen auf `/games`); drei `COUNT` + eine `DISTINCT`-Abfrage der Bedenkzeiten. `?mine=true` (0.954.0) zählt nur die eigenen Partien — dieselbe Menge wie die Liste mit `mine=true` |
| GET | `/api/games/shared/{token}` | AllowAnonymous | Öffentliche Sicht einer geteilten Partie inkl. PGN (ohne Besitzer-Daten). Literal-Route VOR `{id}`. Seit 0.526.3 `ownGameId` = die Partie-Id, NUR wenn der angemeldete Aufrufer der Besitzer ist — die Seite leitet dann auf `/games/{id}` um (eigener Link = dieselbe Ansicht wie aus „Partien") |
| GET | `/api/games/shared/{token}/evals` | AllowAnonymous | Bewertungen der geteilten Partie für Kurve/Genauigkeit/Zug-Klassen (`GameEvalsDto`). Anonym NUR die vom Besitzer verknüpfte Analyse; angemeldet ersatzweise die EIGENE mit gleichem PGN. Globaler IP-Limiter wie `GET shared/{token}` |
| GET | `/api/games/shared/{token}/summary` | AllowAnonymous | Nur der fertige Text der Zusammenfassung (0.934.0), `docs/api/partie-zusammenfassung.md`; 404 unbekannter Link |
| POST | `/api/games/shared/{token}/analyze` | Auth | „Partie analysieren" auf der geteilten Partie — jeder Angemeldete. Antwort `GameAnalyzeResultDto { analysis, reason?, reused }`, Absage 400 `{ reason, message }` wie `POST /api/game-analyses/guess` |
| GET | `/api/games/{id}` | Auth | Detail einer eigenen Partie inkl. PGN (Nachspielen/Analysieren) |
| GET | `/api/games/{id}/evals?book=0` | Auth | Bewertungen einer eigenen Partie (Nachspiel-Dialog). **`?book=0` (0.664.0) lässt die Buchzüge weg** — sie brauchen das Stellungs-Set der Repertoires, das nach 5 min Leerlauf neu gebaut wird (gemessen 2–4 s bei 13 MB PGN, Prod 05.10., sonst ~5 ms) und hielt die Antwort auf. Die Seite fragt erst `?book=0`, dann einmal ohne Parameter und trägt `bookPlies` nach (gilt ebenso für `…/shared/{token}/evals`) |
| POST | `/api/games/{id}/analyze` | Auth | „Partie analysieren" an einer eigenen Partie (Liste + Nachspiel-Dialog). Rumpf optional `{ lang }` (0.540.0, auch beim Teilen-Link, gemerkt nur beim Besitzer als `SavedGame.ReviewLanguage`) — darin entstehen danach Erklärungen und Roasts |
| GET | `/api/games/board-time` | Auth | Alle eigenen Brettpartien als Trainingszeit (1.159.0, neueste zuerst; `gameId: null` = gespielte Runde ohne gespeicherte Partie): `[{ gameId?, kind?, white, black, date?, seconds, origin: clock/flat/own, reason?, duplicateOf?, autoSeconds, autoOrigin }]`; Regeln in `docs/api/trainingsziele.md`, Abschnitt „Partien am Brett“ |
| GET | `/api/games/{id}/board-time` | Auth | Dasselbe für eine Partie; 204 = Online-Partie oder fremd |
| PUT | `/api/games/{id}/board-time` | Auth | Dauer selbst setzen `{ minutes }`: 1–720, 0 = nicht mitzählen, `null` = wieder automatisch |
| GET | `/api/games/{id}/mistakes` | Auth | Stand des Fehler-Trainings dieser Partie (`total`/`solved`/`open`/`solvedPlies`); 404, solange nie trainiert |
| POST | `/api/games/{id}/mistakes` | Auth | Fortschritt melden `{ total, solved[] }` — die in DIESEM Durchlauf SELBST gefundenen Halbzüge. **Additiv und idempotent**: der Server vereinigt sie mit dem Stand, ein zweiter Durchlauf nimmt nichts weg, dieselbe Meldung zweimal ändert nichts. `total` wird auf ≥ gefundene und ≤ 600 geklemmt, Halbzüge außerhalb der Partie fallen weg (`GameMistakeProgressService`). `/api/games` trägt den Stand je Partie als `mistakes` mit; die Übersicht zeigt seit 0.526.3 nur „Fehler nachgespielt" (die Zahlen im Tooltip) |
| DELETE | `/api/games/{id}` | Auth | Eigene Partie löschen; ihre gespeicherte Analyse (`LineStudy`) geht mit, außer eine andere eigene Partie hat dieselben Züge. In Kurse oder Repertoires Übernommenes und Analysen anderer Konten bleiben |
| DELETE | `/api/games/{id}/share` | Auth | Teilen-Link widerrufen (Codereview A2-006, 25.10.2026): neues Token, der alte `/g/`-Link samt Roast-/Trainings-/Analyse-Links daran ist tot, ebenso der anonyme Link der Zusammenfassung (`AnonShareToken` wird gelöscht, 0.984.0) → 200 `{ shareToken }` (das neue, unveröffentlichte); 404 fremd/fehlend. Frontend: Partieliste ⋮ „Teilen-Link widerrufen". Das Token entsteht weiter beim Anlegen (Spalte nicht nullable — „lazy“ bräuchte eine Migration, offen) |
| POST | `/api/games/{id}/summary/anon-share` | Auth | „Anonym teilen“ der Zusammenfassung (0.984.0): legt das Token des anonymen Links bei Bedarf an → `{ token, summaryAvailable }`; 404 fremd/fehlend. Lesewege `GET /api/games/anon/{token}` und `…/summary` (ohne Anmeldung, ohne Namen) → `docs/api/partie-zusammenfassung.md`, „Teilen aus der Zusammenfassung + anonymer Link“ |
| — | Klassifizierer (0.661.0) | — | `GET /api/games` und Detail tragen je Partie `classifier1`/`classifier2` (GELTENDER Wert) plus `classifier1Set`/`classifier2Set` (nur vom Nutzer gesetzt). Online-Partien (chess.com/lichess): Seite + Modus, abgeleitet in `GameClassifier` (Modus = Grundzeit + 40 × Inkrement: < 180 s Bullet, < 480 Blitz, < 1500 Rapid, sonst Classical, `1/86400` Daily; ohne Bedenkzeit leer). Ligapartien: Liga + Jahrgang, vom Nutzer gesetzt über `PUT /api/games/{id}` (`classifier1`/`classifier2`: `null` = unverändert, leer = zurücknehmen, ≤ 80 Zeichen; Spalten `SavedGames.Classifier1/2`). `/games` zeigt sie als Chips und filtert je Klassifizierer (clientseitig, `classifier.util.ts`); der Editor schlägt Werte aus den eigenen Partien und den Jahrgang aus dem Datum vor (ab August 2026/27) |
| — | Tags (0.662.0) | — | `tags[]` je Partie in Liste und Detail (nur Besitzer); `PUT /api/games/{id}` mit `tags` (`null` = unverändert, sonst die ganze neue Liste). `GameTags`: höchstens 10 je Partie, je ≤ 30 Zeichen, ohne Doppelte (Groß-/Kleinschreibung egal), Spalte `SavedGames.Tags` zeilengetrennt. `/games`: Chips + Tag-Filter, der Editor schlägt vergebene Tags vor (`tags.util.ts`) |
| — | Klassifizierer der Vereinspartien (0.666.0) | — | `LeagueClubGames.Classifier1/2` (Liga/Jahrgang) — NIE in einer Vereins-DTO ausgeben (Liga + Saison + Gegner machten die „Schwaz“-Seite im Spielplan wieder auffindbar). Sie gehen nur in die Kopie nach „Meine Partien": `ImportPgnAsync` setzt `SavedGame.Classifier1/2` aus der verbundenen Vereinspartie, `LinkClubCopiesAsync` trägt nach (`??=`, überschreibt nichts; ein Lauf sieht alle offenen Kopien an, in Portionen). Befüllt per Skript `scripts/club-classify-backfill.py` (Gegner-FIDE gegen Spielpläne, nur eindeutige Treffer) |
| POST | `/api/games/import` | Auth | **PGN hochladen** (0.553.0, Knopf „PGN hochladen" auf `/games`: Datei wählen ODER einfügen) `{ pgn, ownerSide? }` → `{ imported, duplicates, truncated, analysesNotSaved, ids[], failed[{ index, white, black, reason }] }`. `ownerSide` (`white`/`black`, sonst ignoriert; 0.644.0, „Partie analysieren" nach dem Maia-Sparring) wird die festgelegte Seite jeder NEU angelegten Partie — eine Dublette bleibt, wie sie ist. Ein alleinstehendes Punkte-Token (chess.js schreibt „4. ... Bc5") ist ein Zugnummern-Rest, kein Zug (`PgnParser.IsDotsOnly`, 0.644.0 — vorher `illegal`). Jede Partie des Textes wird eine eigene Partie mit Quelle `pgn`: HAUPTVARIANTE samt Kommentaren und allen Kopfdaten (Elo, Bedenkzeit, FEN …), denn Analyse/Kurve/Fehler-Training arbeiten auf einer Zugfolge. Varianten, Symbole und Kommentare werden die eigene Analyse der Partie (`ohne-engine-analysieren.md`), auch bei einer Dublette; was nicht hineinpasst, zählt `analysesNotSaved`. Eine Partie, deren Hauptvariante nicht bis zum Ende legal ist, wird NICHT gekürzt angelegt (`reason` `illegal`/`noMoves`/`tooLong`/`badFen`; `tooLong` = über 600 Halbzüge, gezählt vor dem Nachspielen). Zweimal hochgeladen = einmal da: `ExternalId` = Hash über Seven-Tag-Kopfdaten, FEN und Züge (`SavedGameService.ImportKey`, eindeutig je Nutzer). Deckel `MaxImportGames` 200 (`truncated`), `MaxImportChars` 5 Mio. (400 `tooLarge`; leer → 400 `empty`). Der Dialog schließt bei vollem Erfolg (genau eine neue Partie → gleich geöffnet) und bleibt sonst offen mit der Liste der nicht übernommenen. Einzeilig eingefügte PGNs (Köpfe und Züge in EINER Zeile) werden vor dem Lesen umbrochen (`PgnParser.BreakInlineHeaders`); eine Partie ohne Züge kommt mit Grund `noMoves` zurück (1.245.3) |
| GET | `/api/games/{id}/explanations?lang=` | Auth | „Warum war das ein Fehler?" (0.534.0): gespeicherte Erklärungen der verknüpften Analyse in der Sprache (`{ available, canGenerate, running, language, items[{ ply, class, text, master? }] }`; `master` = der mitgegebene Meisterkommentar, 0.542.0: `{ libraryGameId, white, black, event, year, annotator, text }`) |
| POST | `/api/games/{id}/explanations?lang=` | Auth | Erzeugen anstoßen (Hintergrund, nur Besitzer). 503 `notConfigured` ohne Modell auf eigener Hardware, 404 fremde Partie, 409 ohne fertige verknüpfte Analyse, 429 `{ reason: "tooManyRunning", maxRunning: 2 }` bei zwei laufenden Aufträgen des Kontos (dasselbe Paar Analyse/Sprache noch einmal = „läuft schon", kein 429; Codereview A6-005) |
| GET | `/api/games/shared/{token}/explanations?lang=` | AllowAnonymous | Dasselbe lesend für den Teilen-Link (`canGenerate` immer false) |
| GET | `/api/games/{id}/roasts?lang=` | Auth | „Roast my game" (0.535.0): die gewürfelten Kommentare der eigenen Partie `{ available, hasAnalysis, items[{ id, shared, style, language, text, createdAt }] }`; 404 fremde Partie |
| POST | `/api/games/{id}/roasts?style=&lang=` | Auth | Würfeln (ersetzt den vorigen Text desselben Stils; `style` ∈ friendly/cheeky/russian). Absagen mit `reason`: 503 notConfigured, 404 notFound, 409 noAnalysis, 400 invalidStyle, 429 dailyLimit (`MaxPerDay` 60), 502 failed |
| POST / DELETE | `/api/games/{id}/roasts/share?style=&lang=` | Auth | „Partie mit diesem Roast teilen" (0.742.0): gibt den Roast frei (`GameRoast.SharedAt`) → `{ roastId }` bzw. nimmt die Freigabe zurück (204); 404 fremde Partie / unbekannter Roast |
| GET | `/api/games/shared/{token}/roasts/{roastId}` | Anonym | Der freigegebene Roast hinter `/g/{token}?roast={roastId}` (Figurenbuchstaben der Sprache); 404, wenn er nicht zu DIESER Partie gehört oder nicht (mehr) freigegeben ist |
| GET | `/api/games/{id}/similar` | Auth | „Ähnliche Meisterpartien" (0.544.0, `SimilarGamesService`): `{ opening?, sharedPlies, sharedLine?, items[{ game (wie die Bestandssuche, inPool/requested/gameAnalysisId), sharedPlies, lastSharedMove?, masterMove?, gameMove? }] }` — kommentierte Partien des Rohbestands mit der LÄNGSTEN gemeinsamen Zugfolge (binär gesucht über `OpeningLine`, dort die besten nach Note, aufgefüllt aus flacheren Stufen bis 5, mindestens 4 gemeinsame Halbzüge); 404 fremde Partie. Bewusst über die Zugfolge, nicht über den Kommentar-Index: eine eigene Partie hat keine Kommentare, und der Index hängt an Zugnummern (siehe `MasterComments`) |
| GET | `/api/games/shared/{token}/similar` | AllowAnonymous | Dasselbe für den Teilen-Link (Kopfdaten ohne Züge, derselbe Zuschnitt wie die anonyme Bestandssuche; anonym trägt nur `inPool`) |
| GET | `/api/library-games/{id}/view?lang=` | Auth | „Anschauen" einer Meisterpartie (0.567.0, `LibraryGameService.ViewAsync`) → `{ id, pgn, language, languages }`: PGN aus der HAUPTVARIANTE und den Kommentar-Sätzen in `lang` (`CommentSetService.ForLibraryAsync`: dieselbe Regel wie beim Nachspielen, fehlende Halbzüge aus der Quelle, Quell-Sätze entstehen beim ersten Bedarf), nicht das rohe Quell-PGN (zwei Sprachen hintereinander, ChessBase-Figurenschrift). Nur angemeldet wie das Anfordern; 404 unbekannt/aussortiert/nicht nachspielbar |
| GET | `/api/games/{id}/recap` | Auth | „Kurz erzählt" (0.541.0): die Nacherzählung der eigenen Partie `{ available, hasAnalysis, text?, language?, createdAt?, pending }`. Fehlt sie bei fertiger Analyse (Analyse von vor 0.541.0, gescheiterter Lauf), stößt schon dieser Abruf sie im Hintergrund an (`pending: true`, die Seite fragt alle 15 s nach, höchstens achtmal); ein Text einer älteren Fassung kommt zurück und wird dabei ersetzt (`text` UND `pending`); 404 fremde Partie. Der Teilen-Link bekommt denselben Text als `recap` in `GET /api/games/shared/{token}` |

**Nur meine Partien** (0.954.0, Wunsch 2026-11-10: unter den Partien stehen viele Vereinspartien der eigenen Mannschaft,
die man nur hochgeladen hat; `Services/Games/SavedGameOwnership.cs`). Eine Partie ist EIGENE, wenn eine Regel trifft,
der Reihe nach; im Zweifel NICHT:
1. `SavedGames.OwnerSide` = `white`/`black` (selbst festgelegt oder beim Einlesen bestimmt).
2. Die verbundene Vereinspartie trägt die FIDE-ID des Profils (`UserProfiles.FideId`) auf einer Seite (`WhiteFide`,
   `WhiteRealFide`, `BlackFide`, `BlackRealFide`).
3. Weiß oder Schwarz ist ein Online-Konto des Profils (`ChessComUsername`, `LichessUsername`, ab 3 Zeichen; je Quelle egal),
   genau oder als ganzes Wort im Namen („Rapid Chess • kahalm“), Groß-/Kleinschreibung egal. Online-Partien anderer Leute
   (zugeschaut und gespeichert) fallen damit heraus.
4. Weiß oder Schwarz enthält Vor- UND Nachname des Profils (`FirstName`/`LastName`) als Wörter, beliebige Reihenfolge, mit
   oder ohne Komma, Initialen („M.“) übergangen, Umlaute gleichgesetzt (ü = ue = u, ß = ss, Akzente weg). Ein Tippfehler
   im Nachnamen (eine Ersetzung, ein Zeichen mehr/weniger oder zwei vertauschte Nachbarn, Nachname ab 6 Zeichen) zählt
   nur bei genau stimmendem Vornamen („Obercshmid, Patrik“). Nur der Nachname („Oberschmid“) oder nur der Vorname reicht nicht.

Gerechnet wird in C# über die schlanken Spalten ALLER Partien der Lasche (Namen, `OwnerSide`, FIDE-IDs per `LEFT JOIN`,
kein PGN), danach filtert die Datenbank per `Id IN (…)` — Suche, `take` und Zählung sehen dieselbe Menge. Ohne Profilnamen
und Konten bleibt nur Regel 1–2.

**Eigene Seite in der Liste**: `mySide` = `white`/`black` nach denselben vier Regeln (`SavedGameOwnership.SideOf`), `null`, wenn keine
oder beide Seiten passen. Die Liste setzt den eigenen Namen fett und startet „Fehler“ mit `/games/{id}?train=<Seite>`.

**Zusammenfassung in der Liste** (0.954.0, `OwnGameSummaries.ListStatesAsync`; Wunsch 2026-11-10 „zeig an, wenn es eine
fertige gibt oder eine angefragt wurde“). Drei Abfragen je Seite (eigene Zusammenfassungen, Vereins-Zusammenfassungen der
verbundenen Partien, Vereine des Nutzers), keine je Partie. Vorrang: (1) eigene Zusammenfassung mit Text oder offener
Anforderung → `{ status, link: "/games/{id}/summary" }` (offene Neuanforderung schlägt einen alten Text: `requested`/
`running`); (2) sonst die der verbundenen Vereinspartie mit Text oder offener Anforderung → `link: "/club-games/{id}/summary"`
— NUR, wenn der Nutzer die Vereinspartie sehen darf (dieselben Rechte wie `GET /api/league/club/games/{id}/summary`: Admin,
oder `league.view` UND Mitglied des Vereins der Partie); für fremde Vereine nichts. Eine gescheiterte Anforderung ohne Text
zeigt nichts (Neuversuch auf der Partieseite). „Veraltet“ (`stale`, Partie seit dem Text geändert) steht bewusst NICHT in
der Liste: dafür bräuchte jede Zeile ihr PGN, und die Zusammenfassungsseite sagt es selbst. Dieselbe Vorrangregel gilt auf
der Partieseite (`GET /api/games/{id}/summary`, `docs/api/partie-zusammenfassung.md`).

**Turnier in der Liste** (0.954.0, `Services/Games/SavedGameEventLabel.cs`): `event` z. B. „TMM Landesliga 2025/2026 · R5“.
Quelle der Reihe nach: verbundene Vereinspartie mit Liga (`LeagueTournaments.Name` über `LeagueTnr`, Runde `LeagueRound`),
sonst deren `Event`, sonst der PGN-Kopf `[Event]` (+ `[Round]`, gelesen aus den ersten 2 000 Zeichen). Nur echte Werte
(nicht leer, „?“, „-“). Online-Partien (chess.com/lichess) bekommen keins. Gelesen wird bei jedem Abruf: korrigierte
PGN-Köpfe oder eine nachträgliche Liga-Zuordnung erscheinen ohne weiteres Zutun. Zwei Abfragen je Seite.

**Laschen der Partienliste** (0.949.0, Wunsch 2026-11-10 „allgemeine saved games, online games, otb games“,
`Services/Games/SavedGameKinds.cs`). Alles läuft in der Datenbank, damit Suche, `take` und Zählung dieselbe Menge sehen:
* **Online** = Quelle `chess.com` oder `lichess`. Die Quelle entscheidet allein: eine mit einer Vereinspartie verbundene
  Online-Partie bleibt Online (und ist NICHT „Am Brett“); ein PGN-Import mit lichess-Adresse im Kopf ist nicht Online.
* **Am Brett (`otb`)** = keine Online-Quelle UND eines davon: (a) `LeagueClubGameId` gesetzt (jede Quelle, auch `rookhub`),
  (b) Quelle `scoresheet`, (c) Quelle `pgn` und der Kopf deutet auf eine Brettpartie — **alle** drei Bedingungen:
  1. `[Event]` oder `[Site]` trägt einen echten Wert (mindestens ein Buchstabe/eine Ziffer; „?“, „-“, leer zählen nicht),
  2. weder `[Event]`, `[Site]` noch `[Link]` nennt eine Plattform/Adresse/Online-Partie (`https?:`, `www.`, chess.com,
     lichess, chess24, playchess, chesstempo, playok, online, offline, internet, rated, casual, live chess —
     Groß-/Kleinschreibung egal; „iChessOne offline game“ ist eine App-Partie). **Ausnahmen** (Fix 0.956.1, 143
     Brettpartien bekamen chess-results-Links als Site): (i) eine Kopfzeile, deren Wert eine Turnier-/Wertungsseite ist
     (chess-results.com samt Unterseiten s1/s2…, fide.com samt ratings.fide.com; Adresse am Wertanfang, mit/ohne
     `https://`/`www.`), zählt nie als Online-Hinweis; (ii) **lichess-Studie mit Turnier-Event**: Site/Link ist nur
     `lichess.org` bzw. `lichess.org/study/…` oder `/broadcast/…` UND `[Event]` trägt einen Turniernamen (ganzes Wort
     Open/Liga/Cup oder Turnier, Tournament, Meisterschaft, Championship, Pokal, Festival, Memorial, Olympia(d),
     Masters, Mannschaft, Bundes-/Landesliga, Stadtmst, Staatsmeister) UND sonst kein Online-Hinweis im Kopf. Bewusst
     ausgeschlossen bleiben: eine Partie-Adresse `lichess.org/<id>` in Site ODER Link (echte Online-Partie, auch mit
     Turnier-Event), lichess-Arena/Swiss/Titled (kein Turnierwort), „Rated …“/„Lichess Open“ (Online-Wort im Event),
     Bullet/Blitz/Rapid (Bedingung 3), chess.com/chess24 usw. sowie schach-tirol-/chessbase-Seiten (nicht eindeutig
     Turnierseiten; bleiben Online-Hinweis). Muster `TournamentSiteValue`, `LichessStudyValue`, `TournamentEventPattern`,
     `OnlineHeadIgnoringStudyPattern`,
  3. die Bedenkzeit (`SavedGames.TimeControl`, beim Import aus `[TimeControl]`) ist leer/unverständlich (`-`,
     `40/7200:3600`) ODER klassisch nach `GameClassifier.Mode` (Grundzeit + 40 × Inkrement ≥ 1500 s). Bullet, Blitz,
     Schnellschach und Fernschach (`1/86400`) schließen aus. Geprüft wird in C# über die wenigen VERSCHIEDENEN Werte
     des Kontos, gefiltert per `NOT IN`.
  Kopfzeilen werden wie bei der Suche nur bis zur ersten Zugzeile gelesen (regulärer Ausdruck am Textanfang, InMemory
  .NET = MariaDB PCRE2, `SavedGameKindsSqlTests`); ein `[Event …]` in einem Kommentar zählt nicht. Bewusst
  konservativ: im Zweifel nicht „Am Brett“ (ein ChessBase-Export mit nur „?“ bleibt unter „Alle“).
* Quelle `rookhub` (Analysebrett) ohne Verbindung und PGN-Importe ohne Brett-Hinweis stehen nur unter **Alle**.
* Stand Prod 10.11.2026 (UserId 5, 135 Partien, nachgerechnet per Lese-SQL): Online 41, Am Brett 86 (63 verbundene PGN
  + 7 Formulare + 16 PGN mit Brett-Kopf), nur unter Alle 8 (1 `rookhub`; 7 PGN: dreimal Event/Site nur „?“, dreimal
  „iChessOne offline game“, einmal ein lichess-Bullet mit Adresse im Kopf). Nach dem Fix 0.956.1 (Lese-SQL 10.11.2026 abends, 196
  Partien): Am Brett 111 → 149 (+28 mit chess-results-Site, +10 lichess-Studien Graz Open 2024/Hallein Open 2024 B; eigene
  per Namensregel etwa 52 → 82); weiter nicht „Am Brett“: dreimal „iChessOne offline game“, das lichess-Bullet. Frontend: `docs/frontend/partienliste-laschen.md`.

**Eigene Analyse** (`hasAnalysisTree` in Liste und Detail, `SavedGameAnalysisMarks`): zur Partie gibt es einen Analyse-Baum mit eigener
Arbeit (`LineStudy.HasOwnWork`). Verbunden sind beide nur über die Kennung aus Ausgangsstellung und Zügen (`LineStudyKey`); nur Partien,
deren Zugzahl zu einer Kennung passt, werden dafür nachgespielt, das Ergebnis bleibt zehn Minuten im Speicher. Die Liste zeigt dann den
Chip „Eigene Analyse“, das ⋮ „PGN mit Analyse herunterladen“. Teilen-Links tragen weder das Zeichen noch die Analyse: ihr PGN ist
weiter nur die gespielte Partie. Die Partieseite zeigt die Analyse in der Zugliste: `docs/frontend/live-engine-eigene-zuege-auf-der-partieseite.md`.

**Elo im Kopf** (0.737.0, Wunsch 2026-10-10): Partieseite und Teilen-Link zeigen „Name (Elo n)", der og:title des Teilen-Links
ebenso. Fehlt einer Kopie mit `LeagueClubGameId` die Wertung (PGN-Kopf), liefert `SavedGameSharing.WithLeagueEloAsync` sie beim
LESEN aus `LeaguePlayers` (FIDE der Seite, bei „Schwaz" die interne; Liga der zugeordneten Paarung zuerst, sonst jüngste
Meldeliste, `EloI ?? EloN`) — nichts wird gespeichert, ein späteres Aktualisieren der Meldeliste wirkt sofort.

**Spielertitel** (1.009.0, Wunsch 2026-11-23: „Oberschmid, Patrik – IM Grötz, Harald“ im Kopf von Partie 186,
`Services/Games/PlayerTitles.cs`). Detail (`GET /api/games/{id}`), Teilen-Link (`GET /api/games/shared/{token}`) und Liste
(`GET /api/games`) tragen `whiteTitle`/`blackTitle` (`GM`, `IM`, `WGM`, `FM`, `WIM`, `CM`, `WFM`, `WCM` oder `null`), die
Link-Vorschau von `/g/` stellt ihn im og:title und auf der Karte vor den Namen. Ermittelt beim LESEN, nichts wird gespeichert,
Namen bleiben, wie sie sind. Je Seite der Reihe nach:
1. PGN-Kopf `[WhiteTitle]`/`[BlackTitle]` mit einem FIDE-Titel (nur der Kopf bis zur ersten Zugzeile, höchstens 2 000 Zeichen).
2. Bekannte FIDE-ID — `[WhiteFideId]`/`[BlackFideId]`, sonst die der verbundenen Vereinspartie (`WhiteFide ?? WhiteRealFide`)
   — und der Titel der Liga-Meldelisten (`LeaguePlayers.Title`) dieser ID (über die Saisonen der höchste: FM, später IM → IM).
   Eine bekannte ID ist verbindlich: ohne Titel dazu bleibt die Seite ohne, auch wenn ein Namensvetter einen trägt.
3. Sonst der Name (`LeagueRosterIndex.MatchFullName`): ALLE Namensteile gleich — Reihenfolge, Komma, akademische Titel
   („Mag.“, „Dr.“, „DI“ …), Schachtitel im Namen, Akzente und Umlaut-Schreibweisen egal, mindestens zwei Namensteile — und
   genau EIN Ligaspieler (mit FIDE-ID) trägt ihn. Gegenprobe im Megabase-Verzeichnis: kennt es denselben Namen unter einer
   ANDEREN FIDE-ID, gilt der Treffer nicht. Steht eine Elo im PGN, darf sie höchstens 300 neben der Spanne der Meldelisten liegen.
   „Grötz, H.“ oder nur „Grötz“ ergeben nichts.
Nur FIDE-Titel: nationale (`MK`, `WMK`, `NM`), Arena- (`AGM` …) und Plattform-Titel (`LM`, `BOT`) nie. Steht der Titel schon im
Namen („FM Humer, Wolfgang“), kommt er nicht noch einmal. Online-Partien (chess.com/lichess) bekommen keinen (Kontonamen). Der
Index der Meldelisten wird im `IMemoryCache` gehalten (Schlüssel Anzahl + höchste Id von `LeaguePlayers`, 10 min), je Seite
der Liste eine Abfrage für die Vereinspartien und eine für die Megabase-Gegenprobe. `LeagueGames.HomeTitle/AwayTitle` bringen
keine zusätzlichen Titel (Prod 23.11.: jede betitelte ID dort steht auch in `LeaguePlayers`), die Spielervorbereitung hat
keine Titel. Stand Prod 23.11.2026 (nachgerechnet gegen die Lesedaten): 33 der 236 Partien bekommen einen Titel (37 Seiten),
Partie 186 „IM“ bei Grötz (FIDE 1605607 über die Vereinspartie 48, ebenso eindeutig über den Namen). Vereinspartien
(`/club-games/:id`) zeigen noch keinen Titel.

**Deckel je Konto** (Codereview 2026-09-29, A6-007): höchstens `SavedGameService.MaxGamesPerUser` (5 000) Partien
und `MaxPgnCharsPerUser` (100 Mio. Zeichen PGN, Summe) je Konto, alle Quellen zusammen. `POST /api/games/import`
meldet jede neue Partie darüber in `failed` mit `reason: "quota"` (HTTP 200); `PUT /api/games/{id}` antwortet bei
wachsendem PGN über dem Zeichendeckel 400 `{ reason: "quota" }` (Kürzen geht immer); `POST /api/extension/games`
400 am Zähldeckel. Züge der Extension höchstens 16 Zeichen (`MaxSanLength`, sonst 400 „Invalid move.") und seit A6-013 legal ab
der Grundstellung (`SavedGamePgn.LegalSans` wie die Korrektur, sonst 400 „Illegal move … at ply n."); gespeichert wird die
kanonische Schreibweise, „…“-Platzhalter der alten DOM-Auslese fallen weg.

**„Warum war das ein Fehler?" (0.534.0, `GameMoveExplanationService`).** Zu jedem Fehler der verknüpften Analyse
(Ungenauigkeit/Fehler/grober Fehler/verpasste Chance, die schwersten `MaxPerGame` = 15) schreibt das Sprachmodell auf
EIGENER Hardware ein, zwei Sätze — NUR mit `IClaudeJsonClient.IsLocal` (Spark), über Claude liefe es auf Kosten. Regeln:
* **Fakten statt Rechnen:** `GameMistakes.Find` (Server-SPIEGEL von `classify`/`CLASS_LIMITS`/Miss-Regel in
  `game-review.util.ts`, literale Grenzwerte in `GameMoveExplanationTests`/`GameMistakesTests` ↔ `game-review.util.spec.ts`;
  seit 2026-11-15 ohne Züge aus ohnehin verlorener Stellung — vor dem Zug ≤ −4,00 für den Ziehenden,
  `GameMistakes.LostAnywayPawns`, siehe `docs/frontend/partie-rueckblick.md`) liefert je Fehler
  Stellung, gespielten Zug, Bestzug + Engine-Linie (SAN, Rochade König-schlägt-Turm aufgelöst), Widerlegung (Linie der
  NÄCHSTEN Stellung) und Bewertung vorher/nachher. Das Modell soll erklären, nicht rechnen.
* **Der GRUND, nicht die Bewertung** (0.572.0, `Services/Games/ExplanationFacts.cs`, gemeldet 2026-09-28 an Prod-Partie 34): mit
  Gewinnchance und SAN-Linien begründete das Modell jeden Fehler mit genau dem („ein Fehler, weil er seine Gewinnchancen
  senkt") und erfand Material („starker Bauernvorteil", wo eine Figur fiel). Jetzt bekommt es GEPRÜFTE Fakten: `Situation`
  (die Lage in Worten aus Sicht des LESERS, Stufen ab 2,5 / 1 / 0,4 Bauern: „from clearly worse to lost", „still winning,
  but gave away part of the advantage", „the opponent's move made the win even easier"), `FirstMoveAttacks` (was der erste
  Zug der Antwort bzw. der besseren Linie angreift, ohne Bauern/König) und `LineEvents` (Schach im ersten Zug, Matt,
  Umwandlung, Materialbilanz am Ende — nur, wenn die RICHTIGE Seite vorne liegt: in der Antwort-Linie der Gegner, in der
  besseren der Ziehende; einzelne Schlagfälle bewusst nicht, das Modell verwechselte damit die Seiten). **Die Bilanz der
  Antwort-Linie zählt ab der Stellung VOR dem Fehler, samt dem gespielten Zug** (`LineEvents(…, lead: PlayedSan)`, 0.585.1):
  ab der Stellung danach war ein Zurückschlagen ein Gewinn — Prod-Partie 35, 22.Txc4 dxc4 stand als „Black ends up ahead by
  5", das Modell schrieb „du gewinnst sofort einen Turm". Ohne solche Fakten
  sagt der Auftrag „positional, name the moves, do not invent reasons". Der Auftrag verbietet die Bewertung als Grund, Zahlen
  nur als „+5.8 → +4.4". **Schon verloren = keine Erklärung** (`AlreadyLost`: vorher UND nachher Stufe −3, Wunsch „von −4
  auf −6 muss das nicht kommentiert werden"). **Fassung** `GameMoveExplanation.Revision` (`CurrentRevision` = 2 seit 0.585.1): ältere
  Texte zeigt `GetAsync` nicht, `GenerateAsync` räumt sie weg — wer den Auftrag spürbar ändert, erhöht die Zahl.
* **Meisterkommentar zur SELBEN Stellung** (0.542.0, `Services/Games/MasterComments.cs`): vor dem Schreiben sucht der Dienst
  im Rohbestand kommentierte Partien mit GENAU derselben Zugfolge bis zur Stellung vor dem Fehler (`LibraryGame.OpeningLine`,
  Präfix-Suche, 40 beste nach Note) und gibt den treffendsten Kommentar dem Modell mit: (1) Meister spielte denselben Zug
  und der Kommentator urteilt dazu, (2) der Kommentar nennt den gespielten Zug (meist als Variante, auch in den Buchstaben
  seiner Sprache), (3) Meister spielte den Bestzug, (4) Kommentar zur Stellung davor (≥ 40 Zeichen). Aufgeräumt: Markup,
  ChessBase-Symbolzeichen (kommen als hebräische Buchstaben), Zugketten über drei Tokens → „…", unter 25 Buchstaben Prosa
  = kein Kommentar. Das Modell darf Ideen übernehmen, Züge NUR aus den Engine-Linien; nennt der Text einen Zug aus dem
  Kommentar, fragt der zweite Versuch OHNE Kommentar nach (die Quelle wird dann nicht vermerkt). Gespeichert
  `MasterLibraryGameId` + `MasterText`, die Seite zeigt die Quelle unter der Erklärung (Wortlaut zum Aufklappen).
  **Bewusst KEINE Vektorsuche**: am 2026-09-26 auf Prod gemessen fand der Kommentar-Index zu Erklärungstexten vor allem
  Kommentare mit denselben Zugnummern/Zügen aus ANDEREN Stellungen („23...Qh4 lässt die Grundreihe ungeschützt" →
  „23. Qc2: Under time pressure …") — dem Modell mitgegeben, vermischte es zwei Partien. Preis: Treffer fast nur in der
  Eröffnung (Amateurpartien verlassen den Meisterbestand meist zwischen Halbzug 6 und 16; gesucht wird bis
  `LibraryGameReader.OpeningPlies`, ab dem ersten Halbzug ohne Treffer gar nicht mehr).
* **Figurenbuchstaben beim LESEN** (0.541.1, gilt für Erklärungen, Roasts und „Kurz erzählt"): gespeichert wird in
  englischer SAN (so stehen die Züge in den Fakten, und nur so prüft `MentionsOnly`), `PieceLetters.Convert(text, "en", lang)`
  setzt beim Ausliefern die Buchstaben der Sprache („Sf3"). NIE umgestellt speichern: ein zweites Umstellen machte im
  Französischen/Spanischen/Italienischen aus dem König („R") einen Turm. Qwen auf der Spark stellt sie selbst nie um.
* **Kein erfundener Zug** (`IsGrounded`): jeder Figuren-/Schlag-/Rochadezug im Text muss in diesen Linien stehen (bloße
  Felder wie „e4" zählen nicht — vom Feldnamen im Satz nicht zu unterscheiden); sonst eine Nachfrage, dann verworfen.
* **Speicher an der ANALYSE** (`GameMoveExplanations`), gilt für alle Betrachter; ERZEUGEN nur der Besitzer, im Hintergrund
  (`Task.Run` mit eigenem Scope, `GameExplanationJobs` gegen Doppelstarts; ein Neustart verwirft das Laufende, der nächste
  Klick erzeugt nur das Fehlende), 4 Anfragen parallel.
* **Aus der Sicht des BESITZERS** (0.540.0, `GameMoveExplanation.Viewpoint`): „you" ist immer er — auch bei den Fehlern
  seines Gegners („your opponent", wie er sie nutzt). Vorher schrieb das Modell jeden Fehler an den, der ihn gemacht hatte
  („Your move 14. Nb5" an Weiß, obwohl der Besitzer Schwarz war). Die Seite kommt aus `SavedGameService.DetermineOwnerSide`
  (festgelegt > Plattform-Name), unbekannt = leer = neutral in der dritten Person. Die Fakten nennen deshalb die FARBEN statt
  „the player", die letzte Zeile (`Perspective`) sagt, wer der Leser ist. `GetAsync` liefert nur Texte der AKTUELLEN Sicht
  (legt der Besitzer später eine andere Seite fest, erscheint der Knopf wieder), `GenerateAsync` räumt die der alten weg.
  Migration `ExplanationViewpoint` hat alle Texte von vorher gelöscht.
* **Entstehen von selbst** (0.540.0, `GameReviewTexts` + `IGameReviewTextScheduler`): die Pumpe (`GameAnalysisService`)
  stößt nach dem ersten Durchgang (`Done`) und nach der Vertiefung (`RefinedAt`) je EINMAL an — seit 0.541.0 zuerst die
  Nacherzählung („Kurz erzählt", unten), dann die Erklärungen, dann die drei Roasts (nur fehlende, `GameRoast.Automatic`, nicht im Tagesdeckel). Nach der Vertiefung werden die Erklärungen in
  JEDER vorhandenen Sprache neu geschrieben (Bestzug/Klasse können sich verschieben). Nur für die mit dem BESITZER der
  Analyse verknüpfte Partie. Sprache: `SavedGame.ReviewLanguage` (die Seite schickt `{ lang }` mit „Partie analysieren"),
  sonst die jüngste gemerkte des Nutzers, sonst `en`. Die Pumpe kennt nur die Schnittstelle — die Texte hängen über
  `GameRoastService` → `SavedGameService` wieder an ihr (Zyklus), deshalb löst der Auslöser sie in einem eigenen Scope auf.
* **Sperrzeiten der Spark** (0.546.0, `Services/QuietHours.cs`, Wunsch des Nutzers: „gleiches zeitfenster" wie die
  Übersetzungen): `TextLlm:QuietHours` (Vorgabe `Mon-Thu 08:00-17:00; Fri 08:00-14:00`, Ende ausschließlich, LEER = nie
  gesperrt) in `TextLlm:TimeZone` (Vorgabe `Europe/Vienna` — der Server läuft in UTC, die Sommerzeit verschöbe sonst die
  Fenster). **Sie gilt NUR für die Hintergrund- und Massenläufe, nicht für Aufträge auf Zuruf** (0.585.0, Wunsch des
  Nutzers: „Spark steht unter Tag durchaus für On-demand-Aufträge zur Verfügung — nur nicht für die Patchläufe"). Gesperrt:
  die automatischen Texte nach einer Analyse — der `GameReviewTextScheduler` stellt, was die Pumpe in der Sperrzeit
  anstößt, ZURÜCK (je Analyse einmal, „vertieft" gewinnt beim Zusammenführen) und lässt es nach dem Ende los; ein
  Wartender je Prozess, schläft höchstens 10 min am Stück, ein Neustart verliert die Liste —, der Kurs-Übersetzungsdienst
  (0.548.0, `CourseTranslationWorker`: Aufträge warten, ein Lauf bricht beim Beginn ab und kommt zurück in die Schlange;
  auch ANGEFORDERTE Kurs-Übersetzungen — ein Kurs ist Stunden Arbeit) und der Bibliothekslauf (hält die Fenster außerhalb
  der App über die Schaltuhr `.jobs/spark-uebersetzung.sh` ein). FREI: „Fehler erklären lassen" (`POST …/explanations`),
  „Roast my game" (`POST …/roasts`) und die Nacherzählung beim Öffnen einer Partie (`GET …/recap` → `ScheduleRecap`, läuft
  sofort) — die DTOs tragen dafür kein `quietUntil` mehr, `quietHours` gibt es als Absage nicht mehr. Puzzle-Tipps hingen
  nie an der Sperrzeit. Eine unlesbare Angabe wirft beim Start (`FormatException`) statt still „nie gesperrt" zu bedeuten.
  Die Seite zeigt „wieder ab Fr., 14:00" nur noch bei der Kurs-Übersetzung (`quiet-hours.util.ts`).
* Frontend: `GameReviewComponent` lädt die Erklärungen, sobald die Analyse `done` ist (und bei Sprachwechsel), zeigt den
  Text unter dem Abzeichen des aktuellen Zugs, den Knopf „Fehler erklären lassen" nur mit `canGenerate`, keine Erklärung
  vorhanden und Fehlern in der Partie; fragt alle 5 s nach, solange es läuft; im Fehler-Training aus (nennt den besseren Zug).

**„Roast my game" (0.535.0, `GameRoastService`).** Ein frecher Kommentar zur EIGENEN Partie, ⋮-Menü von `/games/:id`
und der Partienliste (`GameRoastDialogComponent`), nur über das Modell auf eigener Hardware (`IsLocal`) und nur mit fertiger
Analyse. Drei Stile (Wunsch des Nutzers): `friendly`, `cheeky`, `russian` — der gnadenlose sowjetische Trainer, derb, mit
Kraftausdrücken, hinterfragt offen die geistige Kapazität („free for all"); die EINE Grenze im Auftrag: keine Angriffe auf
Herkunft, Nationalität, Religion, Geschlecht, Sexualität, Behinderung — der Text wird geteilt. Fakten: Kopfdaten, Ergebnis
aus Sicht des Spielers (`OwnerSide`), Genauigkeit je Seite, die fünf schlimmsten eigenen Züge mit besserem Zug und
Widerlegung (`GameMistakes`, gespielte und nicht gespielte Antwort getrennt wie bei „Kurz erzählt“); genannte Züge müssen in der Partie oder diesen Linien stehen
(`GameMoveExplanationService.MentionsOnly`, eine Nachfrage). Synchron (ein Aufruf, Sekunden), je Partie/Sprache/Stil ein
Text („Neu würfeln" ersetzt), `MaxPerDay` 60 je Nutzer. Nichts wird automatisch veröffentlicht: Kopieren (mit Partie-Link)
bzw. Teilen-Blatt des Geräts. **„Partie mit diesem Roast teilen" (0.742.0)** gibt GENAU diesen Text frei (`SharedAt`) und
teilt/kopiert `/g/{token}?roast={id}`: die geteilte Seite zeigt den Roast statt „Kurz erzählt" über der Partie, die
Link-Vorschau (`OgMetaService`, Query `roast`) nimmt ihn als Beschreibung; der eigene Link leitet mit `roast` (und `train`)
auf `/games/:id` weiter. Neu würfeln setzt `SharedAt` zurück — ein geteilter Link zeigt nie still einen anderen Text.

**„Kurz erzählt" (0.541.0, `GameRecapService`).** Die Partie in zwei, drei Sätzen für die Link-Vorschau
(og:description von `/g/{token}` statt „1-0 · lichess · replay the game on RookHub") und oben auf der Partieseite —
geschrieben vom Modell auf eigener Hardware (`IsLocal`), im Muster des Roasts. Regeln:
* **Fakten aus der Kurve** (`Course`): die Lage NACH jedem Halbzug in fünf Stufen aus der Gewinnchance von Weiß
  (≥ 80 gewinnt, ≥ 60 besser, > 40 ausgeglichen, gespiegelt), zu Abschnitten zusammengefasst („after 13.Nxe5: Black is
  winning"); ein Abschnitt aus EINEM Halbzug zwischen zwei gleichen fällt weg (Schlagen vor dem Zurückschlagen), mehr als
  `MaxCourseSegments` (8) = Anfang + die letzten. Dazu Kopfdaten, Eröffnungsname aus `[Opening]` bzw. chess.coms
  `[ECOUrl]`, die ersten zehn Halbzüge, Genauigkeit, die drei schwersten Fehler/Misses beider Seiten mit NUMMERIERTEM
  Bestzug und Antwort (`Numbered`), das Ende (Matt auf dem Brett > `[Termination]` außer „Normal" > nur das Ergebnis).
* **Antwort nur, wenn sie gespielt wurde** (`GameFacts.Reply`, auch im Roast): „answered by …“ nennt nur die Züge der Widerlegung,
  die wirklich aufs Brett kamen; ging die Partie anders weiter, stehen der gespielte Zug und getrennt davon „the strongest
  reply, NOT played, was …“ da. Vorher erzählte das Modell die Engine-Linie als Partieverlauf. Ältere Texte werden beim
  Öffnen ersetzt (nächster Punkt).
* **Fassungsnummer, Ersetzen beim Öffnen** (`GameRecap.Version`, Migration `GameRecapVersion`; Entscheidung des Betreibers
  01.01.2027): `GameRecapService.CurrentVersion` steht für Fakten + Auftrag, Bestand von vorher = 0. Macht eine Änderung
  gespeicherte Texte falsch, Nummer erhöhen und die Liste im Doc-Kommentar ergänzen. Ein älterer Text wird NUR ersetzt, wenn
  der angemeldete Besitzer seine Partie öffnet (`GET /api/games/{id}/recap`), nie in einem Massenlauf, nie durch
  `GET /api/games/shared/{token}` oder die Link-Vorschau — die lesen nur (`GameRecapVersionTests`). Bis der neue da ist,
  bleibt der alte stehen; ersetzt wird in der Sprache des gezeigten Textes.
  **Was die Kosten deckelt:** nur das Modell auf eigener Hardware (`IsLocal`, kein Anthropic-Schlüssel), höchstens
  `TextLlm:MaxConcurrent` Anfragen zugleich, je Partie und Sprache ein laufender Auftrag (`GameExplanationJobs`), je Auftrag
  höchstens zwei Modellaufrufe, nach einem Fehlschlag 6 h Pause (`GameRecapFailures`), nach Erfolg keiner mehr bis zur nächsten
  Fassung. Einen Tagesdeckel je Nutzer gibt es für Nacherzählungen nicht.
* **Ergebnis mit Halbgeviertstrich** — „1–0“, „½–½“ setzt erst das Lesen (`GameRecapService.Shown`), die Rochade bleibt „0-0“.
* **Dritte Person mit Namen** — den Text liest, wer den Link bekommt. Genannte Züge müssen in der Partie oder den
  Engine-Linien stehen (`MentionsOnly`, eine Nachfrage, sonst kein Text). Gespeichert in englischer SAN; die
  Figurenbuchstaben der Sprache setzt erst das Lesen (`CurrentAsync` → `PieceLetters.Convert`, Regel unten bei den Erklärungen).
* **Speicher je Partie und Sprache** (`GameRecaps`, geht mit der Partie). Gezeigt wird überall DERSELBE Text
  (`GameRecapService.CurrentAsync`): der in der Sprache der Partie (`SavedGame.ReviewLanguage`), sonst der jüngste.
* **Entsteht von selbst**: `GameReviewTexts` schreibt ihn als ERSTES nach der Analyse (ein Aufruf, und wer gleich teilt,
  hat ihn schon), nach der Vertiefung in jeder vorhandenen Sprache neu (`replace`). Für ältere Analysen stößt
  `GET /api/games/{id}/recap` ihn an (`IGameReviewTextScheduler.ScheduleRecap` → `WriteRecapAsync`). Doppelt gleichzeitig
  verhindert `GameExplanationJobs` mit dem Schlüssel (Partie-Id, `recap:<lang>`). Kein Knopf, kein Tagesdeckel.
* **Ergebnis nachgetragen** (0.819.0, Wunsch 2026-10-21): ändert „Korrigieren" (`UpdateAsync`) nur das Ergebnis, wird die
  Nacherzählung gelöscht (sie nennt das Ergebnis, „…with an open result"); Analyse und Fehler-Training bleiben. Beim
  nächsten Öffnen schreibt `GET …/recap` sie neu. Andere Züge löschen wie bisher alles (`MovesChangedAsync`).
* **Alte Analyse beenden** (1.106.1, Prod 05.12.2026, Partie 3118): ändern sich die Züge, fällt nicht nur der Verweis —
  die abgehängte Analyse wird beendet (`SavedGameCorrection.RetireSupersededAnalysisAsync`), sonst stand ihre Vertiefung als
  ältere VOR der neuen. Nur eigene `Origin = SavedGame` desselben Besitzers, auf die keine andere gespeicherte Partie zeigt und
  die noch rechnet oder vertieft: Status `Failed` (= abgebrochen), `LastError` „Durch Zugkorrektur der Partie ersetzt",
  offene Aufträge (wartend wie laufend, laufende per `Interrupt`) gelöscht, `AnalysisJobId` der Stellungen `NULL`; gerechnete
  Stellungen und der Stellungs-Cache bleiben. Fertige Analysen und Vereins-/Liga-Analysen bleiben unberührt. Bewusst KEIN
  Filter „ohne Partie-Verweis → nicht vertiefen" in der Auswahl: Gäste auf `/g/…` rechnen eigene `SavedGame`-Analysen
  ohne Verweis.
* **Vorschaubild mit Kurve** (`OgImageService.RenderBoard(fen, flip, curve)`): mit FERTIGER Analyse rückt das Brett nach
  links, rechts die Kurve wie `EvalGraphComponent` (Lichess-Fläche von der Mittellinie, monotone kubische Glättung,
  linear bis ±10 Bauern, Matt am Rand; Lücken übernehmen den Wert davor), weiter ohne Schrift. Weil das Bild
  `immutable` gecacht ist und Discord & Co. Bilder nach der ADRESSE merken, trägt og:image dann `?v={analysisId}-{refined}`
  (`OgMetaService.CurveVersion`). Eine halbe Kurve (Analyse läuft) kommt nicht ins Bild.

**Karte des Trainingslinks** (0.745.0, Wunsch 2026-10-10: „beim Trainlink eine schöne Karte mit der Evalkurve … Verbessere dich —
spiele deine Fehler neu"): `/g/{token}?train=white|black` (Fehler-Training teilen, 0.741.0) bekommt og:title „Verbessere dich — spiele
deine Fehler neu", eine Beschreibung mit der Zahl der Fehler und das Bild `/api/og/img/train/{side}-{token}.png` (`?v=` wie bei der
Partie). `OgImageService.TrainCard`: Brett links (gedreht bei Schwarz), rechts „Verbessere dich" / „Spiele deine Fehler neu" /
„Die Fehler von …" über der Kurve, die Fehler der Seite als rote Punkte (`OgMetaService.TrainMarks`: ≥ 10 Prozentpunkte
Gewinnchance aus Sicht des Ziehenden, Lichess-Formel). **Seit 0.821.0 (Wunsch 2026-10-21)** zählt `TrainMarks` wie das
Training selbst (`collectMistakes`): mehr als 5 Punkte (`TrainedLossAbove`, also auch Ungenauigkeiten), nicht der Bestzug,
nicht aus ohnehin verlorener Stellung (vor dem Zug ≤ −4,00, `GameMistakes.LostAnyway`, 2026-11-15),
fehlende nächste Stellung → Bewertung des gespielten Kandidaten — vorher „4 Fehler" in der Vorschau bei 6 im Training. Und
die Karte ist ENGLISCH (og:title „Improve your chess — replay your mistakes", Beschreibung „n mistakes by … — find the better
moves now.", Bild „Improve your chess" / „Replay your mistakes" / „Mistakes by …"); die Bild-Adresse trägt `l=en`, damit
Messenger die alte deutsche Karte nicht weiter aus ihrem Zwischenspeicher zeigen. **Das Bild ist damit nicht mehr schriftfrei**: die Schrift ist EINGEBETTET
(`Assets/fonts/DejaVuSans*.ttf`, Lizenz daneben) — das API-Image hat kein fontconfig. Neue Texte auf Bildern nur mit dieser Schrift.

**Bewertungskurve aus der EIGENEN Analyse (0.512.0).** „Partie analysieren" (`/g/…`, Liste, Nachspiel-Dialog)
wirft die Partie über denselben Weg wie die Punktepartie-Seite ein (`GameAnalysisService.CreateForGuessAsync`:
Haus-Engine, fünf Linien, gemeinsamer Deckel — aber **Tiefe 30** statt 20, `GameAnalysisDefaults.SavedGameTargetDepth`
(0.514.2 mit 30 eingeführt, 0.518.0 auf 25 — auf 30 brauchte eine Partie mit 47 Stellungen eine halbe Stunde —, seit 0.555.2 wieder 30, weil
das inzwischen die Vertiefung im Hintergrund ist, siehe „Zwei Durchgänge"): hier ist die Bewertung das Ergebnis, und ein Opfer, das die Engine erst zwei Züge später versteht,
stünde bei 20 als Fehler in der Kurve; eine schon vorhandene Analyse wird trotzdem wiederverwendet, auch eine
flachere), aber mit eigenem Ursprung
**`GameAnalysisOrigin.SavedGame`** — die Analyse gehört zur Partie und steht NICHT in „Eigene Analysen"
(`GameAnalysisService.ListAsync` lässt sie weg, für `/guess` UND `/analysis/games`). Regeln in `SavedGameService`:
* **Verknüpfung** `SavedGame.GameAnalysisId` (kein FK — die Analyse darf gelöscht werden; jeder Leser prüft,
  ob es sie noch gibt, und antwortet sonst `none`). Gesetzt NUR, wenn der BESITZER klickt; ein Gast bekommt
  seine eigene Analyse, die öffentliche Kurve bleibt die des Teilenden.
* **Mehrfach klicken = einmal rechnen** (`AnalyzeCoreAsync`): (1) die verknüpfte, solange nicht `Failed` —
  gleich, wer klickt; (2) sonst eine eigene des Aufrufers mit EXAKT gleichem `Pgn` (auch eine über `/guess`
  eingeworfene), neueste nicht gescheiterte, beim Besitzer verknüpft; (3) erst dann anlegen. Zwei Klicks binnen
  Millisekunden fängt der Client (Knopf gesperrt, solange der Aufruf läuft).
* **Perspektive**: die Kandidatenlisten stehen aus Sicht der Seite am Zug; `GameEvalsDto` liefert ALLES aus
  WEISS-Sicht (`Services/Games/GameEvals.cs`, gedreht mit derselben FEN-Regel wie beim Einlesen). `cp/mate` = bester
  Kandidat, `played*` = Kandidat des Partiezugs (fehlt er unter den fünf → `null`), `second*` = zweiter (seit
  0.514.0 im Client für Great/Brilliant, siehe `src/frontend/CLAUDE.md`), `candidates` = alle (seit 0.519.0,
  für die gleichwertigen Züge in „Eigene Fehler nachspielen"). `final` = gespielter Kandidat der LETZTEN Zeile (für die Endstellung gibt es
  keine Zeile). Nicht gerechnete und aufgegebene (`[]`) Zeilen fehlen in `plies` — der Client lässt dort eine Lücke.
* Weder die Partie noch die Analyse bringen beim Nachfragen ihr PGN mit: der Rückfall (b) vergleicht per
  Unterabfrage in SQL (`QueryTranslationTests.GespeichertePartie_…` prüft die Übersetzung gegen MariaDB).
* Frontend: `features/games/game-review.util.ts` (Formeln), `game-review.component.ts` (lädt, fragt alle 10 s
  nach, solange `pending`/`running`), `shared/pgn-viewer/eval-graph.component.ts` (SVG-Kurve). Siehe
  `src/frontend/CLAUDE.md`.
* **Zwei Durchgänge** (0.523.0, gewünscht 2026-09-24): „Partie analysieren" (`Origin.SavedGame`) rechnet ERST schnell
  (`SavedGameFastDepth` 20, `SavedGameFastMultiPv` 1 — Kurve, Genauigkeit und Fehler stehen nach Minuten, Status `done`),
  DANN im Hintergrund die Vertiefung (`GameAnalysis.RefineDepth` = `SavedGameTargetDepth` 30 seit 0.555.2, vorher 25, `RefineMultiPv` 5): jede
  Stellung wird neu gerechnet und ERSETZT (`GameAnalysisPosition.Refined`), am Ende `RefinedAt` + Genauigkeit neu.
  Regeln: (1) Vertiefungs-Aufträge sind `AnalysisJob.Background` — `PickNextForEngineAsync` nimmt sie erst, wenn kein
  normaler wartet (die warme Hashtabelle zählt nur innerhalb derselben Stufe); (2) je Partie höchstens
  so viele Aufträge offen, wie der Engine-Besitzer Hintergrund-Engines hat (`RefineJobCap`: mindestens `MaxOpenRefineJobsPerGame` = 8, höchstens `MaxOpenJobsPerGame` = 32; bis 0.567.2 fest 8 — bei 16 Engines lag die Hälfte brach);
  (3) vertieft wird erst, wenn KEINE Partie des Nutzers mehr im ersten Durchgang steckt, dann die älteste
  (`IsOwnersRefineTurnAsync`) — seit 0.647.0 mit Schwanz: haben die älteren Vertiefungen ZUSAMMEN weniger unvertiefte
  Stellungen als Engines da sind (`UnrefinedPliesOfOlderGamesAsync`, `TailMayAdvance`), fängt die nächste schon an
  (Anlass 04.10.2026: Analyse 5540 hing eine Stunde an ihrer letzten Stellung, die geteilte Partie dahinter bekam
  keinen Auftrag, 15 von 16 Engines rechneten Meisterpartien); (4) scheitert die Vertiefung einer Stellung, bleibt das
  erste Ergebnis; (5) Zeitgrenze je Stellung (0.647.0, `RefineMaxSecondsPerPosition` = 900 s `AnalysisJob.SecondsSpent`
  über alle Läufe, Warten zählt nicht): danach übernimmt `IngestFinishedAsync` das Erreichte (`ResultJson` bei
  `ReachedDepth`), wenn es tiefer ist als der erste Durchgang, sonst bleibt der erste — der Lauf wird angehalten
  (`AnalysisJobService.Interrupt`) und der Auftrag entfernt. Anlass derselbe: Tiefe 26 nach elf Minuten, zweimal
  von einem schnellen Durchgang verdrängt, jedes Mal von vorn. `GameEvalsDto`
  meldet `Refining`/`Refined`, der Client fragt dann einmal je Minute nach. Punktepartie und von Hand eingereihte Partien
  bleiben bei einem Durchgang (`RefineDepth` null), Altbestand ebenso.
* **Fehleranalyse läuft** (1.138.0, Wunsch 2026-12-11): nach der Vertiefung rechnen die Zugvergleiche je Fehler
  (`ClubMistakeComparisons`, Vereinspartien und eigene Partien mit angeforderter Zusammenfassung) als versteckte Aufträge.
  `GameEvalsDto.MistakeComparisons`/`MistakeComparisonsDone`/`MistakeComparisonsFailed` zählen die Vergleiche der Analyse
  (nur bei `done`, eine gruppierte Zählung über den Index `GameAnalysisId, Ply`); der Rückblick zeigt solange
  „Fehleranalyse läuft — x von y Fehlern fertig“ (gescheiterte zählen als erledigt) und fragt wie bei der Vertiefung einmal
  je Minute nach. An der EIGENEN Partie (`jobsLink`) verlinkt er auf `/analysis/jobs?analysis=<GameAnalysisId>` (nur die
  offenen Aufträge dieser Analyse, siehe `docs/api/hintergrund-analyseauftraege.md`). Sind alle erledigt, meldet er
  `comparisonsSettled`: die Partieseite lädt die Vergleiche, der Rückblick die Erklärungen neu.
* **Buchzüge** (0.522.0): `GameEvalsDto.BookPlies` = die Halbzüge, deren Stellung DANACH in einem für die Erweiterung
  markierten Repertoire (`UseForExtension`, alle Arten, Zugumstellungen) des AUFRUFERS steht, vor der Abweichung —
  `RepertoireAnalyzeService.BookPliesAsync` (dasselbe gecachte Positions-Set wie die Extension-Abweichungsanalyse).
  In der EIGENEN Partie zählen nur Linien der gespielten Farbe (`DetermineOwnerSide`); ist die Seite unbekannt oder die
  Partie fremd (geteilt), zählen beide.
  Anonym leer — ein Teilen-Link darf nicht verraten, was der Teilende vorbereitet hat. Der Client zeigt die Klasse
  „book" (schlägt jede andere, Grundklasse + Genauigkeit bleiben), der Fehler-Trainer überspringt Buchzüge.
* **Meister-Buchzüge** (0.978.0, Wunsch 2026-11-15, Partie 234: 3.Ld3 in der Französischen als „Ungenauigkeit“):
  `GameAnalysis.MasterBookPlies` (Halbzüge durch Komma; leer = geprüft, keiner; `null` = noch nicht geprüft) →
  `GameEvalsDto.MasterBookPlies`, für alle Betrachter (auch Teilen-Links), ohne Explorer-Abfrage beim Seitenaufruf.
  `Services/Games/GameMasterBook.cs` fragt den LOKALEN Explorer (`RepertoireExplorerService.BatchStatsAsync`, also mit
  dessen Arbeits- und Dauerspeicher; nie online) mit den Schwellen und der Abbruchregel des Zusammenfassungs-Bots
  (`formulare-bot/lib/opening_book.py`): Theorie = ≥ 2 Meisterpartien mit dem Zug, oder 1 Meisterpartie und ≥ 5 bei
  Lichess ab 2200 (Blitz/Schnell/Klassisch; nur gefragt, wenn die Meister nicht reichen); Schluss beim ersten Zug ohne
  Vorgänger (keine Meisterpartie und < 5 bei Lichess), spätestens nach Halbzug 30; nur Partien ab der Grundstellung.
  Anders als der Bot ab dem ERSTEN Zug. **„Meisterpartie“ = beide Spieler ab Elo 2200** (Regelstand 2, 0.981.0,
  Entscheidung 2026-11-15 „ja nur partien ab 2200 zählen“, der Bot zählt schon so): die lokale Meisterdatenbank (Lumbra)
  nimmt Partien nach dem Elo-SCHNITT ab 2200 auf, ein Spieler darf darunter liegen. Die Zugstatistik kennt keinen
  Elo-Filter; für Züge mit weniger als 30 Partien (`RecountBelow`) zählt `GameMasterBook` deshalb über die Partienliste der
  Stellung NACH dem Zug nach (`IMasterBookSource.MasterGamesAsync` → `LocalExplorerClient.FetchGamesAsync(…, top: 15)`,
  die 15 bestbewerteten; fehlender Elo-Wert = darunter) und nimmt `min(Statistik, gezählt)`. Ab 30 Partien wird nicht
  nachgezählt. Gibt es mehr Partien als sichtbar (16–29), ist die Zahl eine Untergrenze — Irrtum nur in die vorsichtige
  Richtung (kein Buchzug); anders als der Bot, der in diesem Fall nichts mehr aussagt, gilt hier „keine Meisterpartie“,
  sonst bliebe die Analyse für immer ungeprüft. Fällt das Nachzählen aus → keine Aussage, später erneut. Anlass: Analyse
  28449 (1.e4 e6 2.d4 d5 3.Ld3 …), 7…Le7 hat 2 Partien, keine mit beiden ab 2200 — Buch jetzt bis 7.0-0 (Halbzüge 0–12)
  statt bis 8…Tb8 (0–15), wie in der Zusammenfassung. Wirkung: jeder Buchzug ohne Fehler heißt „Book“ (Zeichen `K` der
  Klassen-Kette, 0.979.0), eine Ungenauigkeit dort ist kein Fehler (`GameMistakes.Classify(…, masterBacked)`;
  `GameMistakes.Find`, `GameMistakeSelection`, Erklärungen, Zusammenfassung/Roast und `OgMetaService.TrainMarks` folgen),
  Fehler und grobe Fehler bleiben.
  Gerechnet vom Erntelauf `MoveClassHarvestWorker.HarvestBooksAsync` (je Minute höchstens 25 fertige Analysen ohne
  Buchzüge ODER mit älterem Regelstand `GameAnalysis.MasterBookVersion` < `GameMasterBook.Version`, jüngste zuerst; ändern
  sich die Buchzüge, danach die Klassen dieser Analyse neu). Ein neuer Regelstand setzt nichts zurück: die abgelegten
  Buchzüge gelten, bis die Analyse neu bestimmt ist (Spalte `MasterBookVersion`, Migration
  `GameAnalysisMasterBookVersion`; `null` = Stand 1). Zusätzliche Explorer-Last: höchstens eine Partienlisten-Abfrage je
  Zug unter 30 Partien, meist 3–6 je Partie am Ende der Theorie — Takt und Batchgröße bleiben. Explorer nicht eingerichtet/erreichbar oder Zeit um
  (8 s je Datenbank) → nichts ablegen, nach drei solchen Analysen in Folge hört der Schritt auf und der nächste Takt versucht es wieder; die Klassen stehen
  bis dahin wie ohne Buch. Die Fehler-Erklärungen sehen selbst nach, falls die Buchzüge beim Start noch fehlen.
  Tests: `GameMasterBookTests` (Explorer als Tabelle) ↔ `game-review.util.spec.ts`.
* **Computer-Linien** (0.521.0): `GameEvalCandidateDto.Pv` = die Variante der Engine je Kandidat (UCI ROH vom
  Broker, Rochade ggf. König-schlägt-Turm — der Client spielt sie nach, `normalizeCastlingUci`), abgelegt in
  `CandidatesJson` als `"pv":[…]` (`BrokerCandidates.MaxPvPlies` 16), gelesen mit `BrokerCandidates.PvsFromJson`.
  Die Wertung (`FromJson`) ignoriert das Feld. Analysen von vor 0.521.0 haben keine Varianten — die Partieseite
  zeigt dort je Kandidat nur den Zug mit Bewertung; wer Linien will, lässt neu rechnen (Restart).
* **Restdauer DIESER Partie** (0.517.0, `GameEvalsDto.EtaMinutes`, `GameEvals.EtaMinutes`): solange die Analyse
  läuft, aus den `AnalyzedAt` der jüngsten 12 gerechneten Stellungen (seit 0.521.2 über `AnalysisPace`: nur der
  zusammenhängende Lauf, eine Pause > 15 min davor zählt nicht) — gemessen vom ältesten davon bis JETZT
  (hängt die Engine, wächst die Schätzung), mindestens 60 s Spanne (die Pumpe liefert oft mehrere im selben
  Takt), nie unter 1 min; unter zwei Ergebnissen `null`. Die Wartezeit vor dem ersten Ergebnis zählt nicht.
  Bewusst NICHT `GET /api/game-analyses/throughput`: das ist das Tempo aller Analysen EINES Nutzers und braucht
  Anmeldung — `/g/` ist öffentlich. Die Schreibweise („11 min", „3 h 20 min") teilen sich beide über
  `shared/eta.util.ts`.
* **Zug-Klassen am Server** (0.854.0, Wunsch 2026-10-27: „die Bewertungen in einem eigenen Lauf ernten, damit große Listen
  nicht alles live rechnen — mit Versionsnummer“): `GameAnalysis.MoveClasses` = ein Zeichen je Halbzug (B !!, G !, S best,
  E excellent, O good, I ?!, M ?, X miss, P ??, K Meister-Buchzug (seit Regelstand 5), `-` nicht bewertbar; ohne das „Book“
  aus dem Repertoire, das hängt am Betrachter) plus
  `MoveClassesVersion`. `Services/Games/GameMoveClasses.cs` ist der SPIEGEL von `reviewGame`/`specialClass`,
  `MoveTactics.cs` der von `move-tactics.util.ts`, beide über das kleine Brett `TacticsBoard.cs` (Gera.Chess hat keine
  Angreifer-Abfrage). Gerechnet beim Fertigwerden und nach der Vertiefung (`GameAnalysisPump`, neben der Genauigkeit) und
  vom Erntelauf `MoveClassHarvestWorker` (jede Minute höchstens 200 fertige Analysen ohne oder mit älterem Regelstand,
  jüngste zuerst, pausierbar; eine werfende Analyse wird mit Warnung übersprungen und ohne Klassen auf dem aktuellen
  Regelstand vermerkt, R4-007). **Regeln ändern = `GameMoveClasses.Version` hochzählen und den Client im selben Commit
  mitziehen** — der Erntelauf rechnet dann den Bestand neu. Regelstände: 1 = 0.853.0; 2 = 2026-11-09 (User-Entscheidung,
  Vereinspartie 241: löst der Zug eine Gabel auf — vorher hingen ≥ 2 eigene Figuren, danach weniger —, ist die schon vorher
  hängende Figur kein Opfer: 9.Ld3 nein, 7…Sxe4 ja; eine allein hängende, bewusst stehen gelassene bleibt Opfer, 228: 24.O-O „!!“);
  3 = 2026-11-15 (Wunsch an Partie 234: stand der Ziehende vor dem Zug bei −4,00 oder schlechter, ist der Zug kein Fehler
  mehr, sondern „good“ — `GameMistakes.LostAnywayPawns` ↔ `LOST_ANYWAY_PAWNS`); 4 = 2026-11-15 (Meister-Buchzüge: eine
  Ungenauigkeit an einem Theoriezug ist „good“, siehe unten); 5 = 2026-11-15 (0.979.0, „manche Züge als Buchzüge markiert und
  manche als beste Züge — das ist komisch“: JEDER Meister-Buchzug, der kein Fehler oder grober Fehler ist, steht als `K` in der
  Kette — auch best/excellent/good, „!!“ und „!“; ein Fehler/grober Fehler und ein „Miss“ darüber bleiben. Die Grundklasse für
  Miss/Great des nächsten Zugs bleibt die der Engine. Leser der Kette: „!!“-Marker in LeagueHub (`PliesOf(…, 'B')` — ein „!!“ in
  der Theorie erscheint dort also nicht mehr, wie auf der Partieseite), die Fehlerauswahl (I/M/P/X, unberührt) und der
  Zusammenfassungs-Bot, der die Spalte direkt liest und nur B/G/I/M/P kennt: ein `K` ist dort „ohne Zugzeichen“); 6 = 2026-11-26
  (Vereinspartie 268, 19…Dc8 hieß „!!“): DECKT die gezogene Figur eine Figur, die schon vorher auf ihrem Feld hing, und steht
  diese danach nicht schlechter (nicht mehr Angreifer, nicht weniger Verteidiger), ist sie kein Opfer — auch ohne Gabel; nur
  stehen gelassen bleibt sie eines (228: 24.O-O). Parität beim Port an 300 Prod-Analysen Zeichen für Zeichen geprüft
  (111 „!!“, 917 „!“, 76 Miss; C# ~12 ms je Partie, der Client ~90 ms); fest abgesichert durch `GameMoveClassesTests`
  (Vereinspartie 228 als Fixture, chess.com-Markierungen literal), `MoveTacticsTests` ↔ `move-tactics.util.spec.ts`,
  `TacticsBoardTests`. Erster Abnehmer: LeagueHubs „!!“-Marker (`club/games/reviews`).
* **Genauigkeit je Seite liegt AN DER ANALYSE** (0.515.0, `GameAnalysis.AccuracyWhite/AccuracyBlack`,
  `Services/Games/GameAccuracy.cs` = Server-SPIEGEL der Client-Formeln mit denselben LITERALEN Testwerten in
  `GameAccuracyTests` ↔ `game-review.util.spec.ts`): gerechnet in `PumpOneAsync` beim Übergang auf `Done`, damit die
  Partienliste sie zeigen kann, ohne je Partie die Stellungen zu laden (sie fragt während einer Rechnung alle 10 s).
  Die Liste zeigt statt des Analysieren-Knopfs den Fortschritt in %, fertig die beiden Genauigkeiten neben
  Ergebnis/Zugzahl, gescheitert wieder den Knopf. `GET /api/game-analyses?includeSavedGames=true` nimmt die
  `SavedGame`-Analysen mit — die Seite „Partie-Analysen" zeigt sie (Fortschritt), die Punktepartie-Seite nicht.

Akzeptiert sowohl JWT (User-Login) als auch ApiToken (`Authorization: Bearer rkh_…`). Bei ApiToken muss `scope=extension` sein (sonst 403); ein Token mit Scope `engine` erreicht ausschließlich `/api/external-engine/*` (`PatScopeFenceMiddleware.AllowedPrefixesByScope`, siehe „Eigener Engine-Broker“). Policy-Scheme im Auth-Stack routet das Bearer-Format automatisch zum passenden Handler.

CORS (Codereview A10-007): keine `ExtensionPolicy` mehr — sie öffnete die Extension-Endpunkte für Skripte auf chess.com, lichess.org und chessable.com, für das entfallene Userscript. Die RepCheck-Extension ruft RookHub nur aus ihrem Background-Worker (`rookhub-fetch`, host_permissions, CORS-frei; Content-Scripts fetchen nur chess.com/lichess/chessable). Die Default-Policy (`http://localhost:4200` + `http://localhost:8085`, ohne `AllowCredentials`) gibt es nur in Development (`Startup/CorsSetup.cs`, `CorsSetupTests`).

**Glocke „Analyse fertig" (0.904.0):** „Partie analysieren" (auch als Gast auf `/g/{token}` und über die Erweiterung) merkt
den Nutzer vor; ist die Analyse samt Vertiefung durch, kommt eine Glocke mit Link auf seine Partie. Schon fertige Analysen
melden nichts. Einzelheiten: `docs/api/benachrichtigungen-glocke.md`, Abschnitt „Analyse fertig".

## Verweise auf Vereinspartien (0.924.0, „eine Partie, eine Analyse“)

Ein Eintrag mit `LeagueClubGameId` ist ein Verweis: `/games/:id` zeigt die Züge der Vereinspartie und deren Hauptanalyse. Persönlich bleiben, weil
sie an der `SavedGame`-Id hängen: festgelegte Seite, Teilen-Link, ausgeblendete Fehler, eigene Linien, eigene Zusammenfassungen.

- „Partie analysieren“ an einem Verweis rechnet keine eigene Analyse mehr, sondern nimmt die der Vereinspartie (fehlt sie: wird sofort angelegt, `Expedited` — ohne Sperrzeiten, Stufe `Waiting`, seit 1.051.5 nicht mehr `Interactive`). Sie
  verknüpft alle Einträge ohne Analyse.
- Eine Korrektur der Vereinspartie geht in jeden Verweis; der Verweis bleibt auf derselben Analyse (die nur die geänderten Stellungen neu rechnet). Wer die
  Vereinspartie nicht korrigieren darf und seinen Eintrag ändert, löst die Verbindung wie bisher (eigene Fassung).
- Lesen über `/games/:id` braucht keine Mitgliedschaft in der Vereinsgruppe; `/club-games/:id` bleibt Vereinsmitgliedern vorbehalten.
- Bestand: `GET /api/admin/club-game-references` (Probelauf) und `POST …/apply` stellen Kopien auf Verweise um (`ClubGameReferences`). Gibt es die Vereinsanalyse
  noch nicht fertig, wartet der Eintrag (`waiting`); gehört die alte Analyse nur diesem Eintrag und stammt aus „Partie analysieren“, wird sie gelöscht.


## Teilen-Link → volle Seite (2026-11-22)

`GET /api/share-links/target?kind=g|ga|cg|s|lp|tl|r&token=…&id=…` (`[Authorize]`, `ShareLinkTargetController` → `ShareLinkTargets`):
sagt einem ANGEMELDETEN, wohin derselbe Inhalt auf dem normalen Weg führt → `{ path }` (z. B. `/club-games/241`, ohne Unterseite).
Prüfungen wie auf der normalen Seite: `g`/`ga` nur der Besitzer (auch Admins nicht — `/games/{id}` zeigt nur eigene), `cg`/`s`
`league.view` + Mitglied des Vereins der Partie (Admin jeder Verein; `s` = Liga-Link `/s/{token}/club-games/{id}`, die Id steht dort
schon in der Adresse), `lp` (LeagueHub `/partie/{token}`, seit 2026-11-22) wie `s` für die Vereinspartie hinter der versiegelten Marke — auch nach Ablauf —, `tl` Konto der Stunde oder Admin, seit 2026-11-22
auch bei abgelaufenem oder widerrufenem Link (normaler Zugriff; `TrainingLessonShares.LessonOfAnyAsync`, nur für diesen Weg), `r` der Besitzer. Alles andere — unbekannter, widerrufener
oder abgelaufener Link, kein Zugriff, unbekannte Art — ist dasselbe 404 ohne Rumpf, also keine Id an Unberechtigte; Gäste 401.
Oberfläche: `docs/frontend/routing.md`, Abschnitt „Teilen-Link → volle Seite“.

## Lichess-Partien: Kopfdaten vom Server (1.132.0)

Lichess zeigt Partien seit Dezember 2026 auch unter `/game/{id}[/white|/black]`. RepCheck ≤ 1.75.0 erkannte die Adresse nicht
und schickte bei „Partie speichern“ keine Id, Ergebnis `*`, keine Wertungen und den Seitentitel als Namen („Rapid Chess • kahalm“,
Prod-Partie 3120 am 09.12.2026). Seitdem gilt bei `source = lichess` in `SavedGameImport.SaveAsync`:

- Fehlt `externalId`, liest der Server die Partie-Id aus `sourceUrl` (`LichessGameIds.FromUrl`, alte und neue Adresse; Analysebrett,
  Studie, Übertragung → keine Id, N8-001 bleibt).
- Namen verlieren den Vorspann bis zum letzten „•“ (`LichessGameIds.CleanName`).
- Fehlen Ergebnis, eine Wertung oder ein Name, fragt der Server einmal `GET https://lichess.org/game/export/{id}?moves=false`
  (`ILichessGameHeaders`, 8 s, best effort, ohne Anmeldung). Lichess-Namen ersetzen die gesendeten; Ergebnis, Wertungen,
  Bedenkzeit und Datum füllen nur Lücken.
- Dublette auch für eine früher OHNE Id gespeicherte Partie desselben Kontos, deren Link auf dieselbe Partie zeigt — sie wird
  geheilt und bekommt die Id, statt dass eine zweite entsteht. Heilen ersetzt `*` durch ein Ergebnis; ein Save ohne Ergebnis
  löscht ein gespeichertes nie.

**Heilen ergänzt nur** (`SavedGameHealing`, alle Quellen): ein erneutes „Partie speichern“ bringt weitere Züge, das Ergebnis statt
`*`, je Seite eine fehlende Wertung und leere Kopfdaten (Name, Bedenkzeit, Datum, Link). Was dasteht, bleibt: Namen, Turnier, Ort,
Runde, Datum, Ergebnis, Wertungen, weitere Kopfzeilen, die Einleitung und die Kommentare zu den Zügen samt `[%clk]`/`[%cal]`.
Ausnahme: ein Seitentitel im Namen („… • Name“) weicht dem Namen. Bringt der Save nichts Neues, bleibt das PGN unverändert.
Auch die Korrektur einer Vereinspartie lässt die Kommentare ihrer Kopien am selben Halbzug stehen (Uhren kommen von der
Vereinspartie; Kommentare hinter einem kürzeren Partieende stehen am letzten Zug), und das Korrekturformular behält
Einleitung und ein unvollständiges Datum (`2019.??.??`).

**Reparatur des Bestands (Admin):** `GET /api/admin/saved-games/lichess-repair?max=200&afterId=` (Probelauf, fragt Lichess, ändert nichts)
→ `{ applied, candidates, heal, items[], lastId }` — höchstens `max` Partien je Aufruf, `afterId` = `lastId` des vorigen Laufs geht
dahinter weiter (`lastId` null = fertig) —, je Partie `action` `heal`/`unchanged`/`unreachable`/`no-id`/`edited`;
`POST /api/admin/saved-games/lichess-repair/apply` ergänzt (nicht aus einer Impersonation). Kandidaten: `Source = lichess` mit
Ergebnis `*`, fehlender Wertung oder „•“ im Namen; neu gebaut wird nur ein PGN aus „Partie speichern“ ohne Kommentare.
Die Zusammenfassung durch Claude wird dabei NICHT neu erzeugt.
