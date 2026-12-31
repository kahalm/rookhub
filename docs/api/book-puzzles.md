# Book-Puzzles (offen + Admin)

> Ausgelagert aus `CLAUDE.md` am 2026-10-11 (Abschnitt „REST API → Book-Puzzles (offen + Admin)“). Neue Doku zu diesem Bereich gehört HIERHER, nicht in die CLAUDE.md.

| Methode | Endpoint | Auth | Zweck |
|---------|----------|------|-------|
| GET | `/api/book-puzzles/{id}?share=` | AllowAnonymous | Puzzle by ID. Aufgaben aus eigenen Partien nur mit Leserecht, Teilen-Token o. Ä., sonst **404** (siehe „Aufgaben aus eigenen Partien“). `canBrowseBook` sagt, ob `/next` und `/random` dem Aufrufer offenstehen; bei `false` bietet der Löser kein „nächstes“ an |
| POST | `/api/book-puzzles/{id}/share-link` | Auth | Token für den Teilen-Link einer Aufgabe aus eigenen Partien → `{ token }`; nur mit Leserecht am Buch, sonst 404 |
| GET | `/api/book-puzzles/{id}/next` | AllowAnonymous | Nächstes Puzzle im selben Buch (Loop am Ende) — **buch-gegatet** (`BookAccess`); **Kalkulationsbücher → 404** (Solver-Weg, liefert `Moves`) |
| GET | `/api/book-puzzles/{id}/random` | AllowAnonymous | Zufälliges Puzzle aus demselben Buch — **buch-gegatet** (`BookAccess`); **Kalkulationsbücher → 404** |
| POST | `/api/book-puzzles/{id}/attempt` | Auth | Lösungsversuch erfassen `{ solved, timeSeconds, hintsUsed, mode, startToken? }` (Tagespuzzle); Sichtbarkeit wie `GET {id}` (`?share=`). Am HEUTIGEN Tagespuzzle zählt die Serverzeit, nicht `timeSeconds` (siehe „Tageswertung mit Serverzeit“) |
| POST | `/api/book-puzzles/{id}/flag-hints` | Auth | Tipps als „dumm/schlecht" markieren/aufheben `{ flagged }` — jeder eingeloggte User (Review-Flag `BookPuzzle.HintsFlagged`; 404 wenn das Puzzle fehlt oder nicht sichtbar ist) |
| POST | `/api/book-puzzles/{id}/attempt/anonymous` | Anon (`anonymous-write`) | Anonymer Versuch (Session-ID, je Session/Puzzle dedupliziert). Nur für Puzzles aus anonym lesbaren Büchern (`BookAccess`) oder je zugeordnete Tagespuzzles, sonst **404**. Der Bot-Webhook anonymer Solves ist entprellt (`AnonymousSolveNotifyThrottle`: höchstens einer je Puzzle und 30 s, der Rest als EINE Nachmeldung am Fensterende — sie liest die Löser frisch) — sonst trieb ein Skript mit frischen Session-Ids Zähler, Aggregationen und Discord-Edits hoch (A2-003) |
| GET | `/api/book-puzzles/{id}/results?since=&date=` | AllowAnonymous | Solver-Liste (je User; Discord-ID/-Name NUR für den signierten Bot und Eingeloggte, siehe „Discord-Verknüpfung in den Ergebnis-Endpunkten“) + Versuchs-/Lösungszähler + `anonymousSolvedCount`. Löser-Status: nur wer im **ersten** Versuch löste, gilt als Löser. Ohne Bot-Signatur nur für Puzzles aus lesbaren Büchern (`BookAccess`) oder je zugeordnete Tagespuzzles, sonst **404** (auch unbekannte Id) — sonst waren die Löser privater Buchlinien per Id-Aufzählung abrufbar (A2-002) |
| POST | `/api/book-puzzles/{id}/track?share=` | AllowAnonymous (`anonymous-write`) | „Track solves" eines per Link geteilten Puzzles: erfasst den **Erstversuch** des Besuchers (eingeloggt via Token, sonst `{ solved, sessionId }`) in `SharedPuzzleAttempts` (Unique `(BookPuzzleId, IdentityKey)` → nur 1. Versuch zählt; `solved=false` = Fehlzug/Aufgeben/Reset) und liefert `{ solved, failed }` |
| GET | `/api/book-puzzles/{id}/track-counts?share=` | AllowAnonymous | Aktuelle „Track solves"-Zähler `{ solved, failed }`; 404, wenn die Aufgabe für den Aufrufer nicht sichtbar ist (wie `track`) |
| GET | `/api/book-puzzles/daily/leaderboard?month=yyyy-MM` | AllowAnonymous (Discord-Felder nur Bot-signiert/eingeloggt) | Monats-Wertung des Tagespuzzles (für den Bot): je User Punkte (10 je Erstversuch-Lösung + Tages-Rang-Bonus 5/3/1), `solved`, `golds`; absteigend nach Punkten. Default = laufender UTC-Monat. Literal-Route **vor** `daily/{date}` |
| GET | `/api/book-puzzles/daily/hall-of-fame?top=5` | AllowAnonymous (Discord-Felder nur Bot-signiert/eingeloggt) | All-time-Bestenlisten: meiste gelöste Dailies, meiste 🥇 (Tage als schnellster Erstversuch-Löser), schnellste je gelöste Lösung. `top` 1–25 |
| GET | `/api/book-puzzles/daily/{date}` | AllowAnonymous | Tagespuzzle für UTC-Datum (`yyyyMMdd` oder `today`); für Angemeldete am heutigen Tag mit `startToken` (A2-014); legt on-demand eine persistierte Zuordnung in `DailyPuzzles` an — aber NUR für heute/gestern (ältere Daten: gespeicherte Zuordnung oder 404; verhindert anonyme Write-Amplification per Datums-Enumeration) |
| GET | `/api/book-puzzles/by-line-id?lineId=xxx` | AllowAnonymous | Lookup für schach-bot; Aufgaben aus eigenen Partien nur mit Leserecht, sonst 404 |
| GET | `/api/book-puzzles/books` | AllowAnonymous | Buch-Liste mit Counts — nur **lesbare** Bücher (`BookAccess`) |
| POST | `/api/admin/book-puzzles/import` | Admin | Bulk-Import aus JSON |
| POST | `/api/admin/book-puzzles/daily/{date}/regenerate` | Admin | Tagespuzzle eines UTC-Datums neu generieren: Datum/Link bleibt, bisheriges Puzzle wird `Retired=true` gesetzt (nie wieder in Daily/Random/Blind), neues aus dem forDaily-Pool zugeordnet |
| POST | `/api/admin/book-puzzles/{id}/regenerate-hints` | Admin | Tipps eines einzelnen Buch-Puzzles synchron (neu) generieren (force). 400 ohne `Anthropic:TextApiKey`, 404 wenn Puzzle/keine Tipps; sonst die generierten Tipps |
| POST | `/api/admin/books/{bookId}/generate-hints?force=` | Admin | Tipps für ein ganzes Buch im Hintergrund erzeugen (eigene Tipp-Queue `HintTaskQueue`, ungedeckelt); `force` regeneriert auch vorhandene, sonst nur fehlende/veraltete. Fehlt nach einem Lauf eine Sprache, bleibt das Puzzle offen (`HintsVersion` negativ = Zahl der Läufe) und der nächste holt nur sie nach, höchstens dreimal; eine vorhandene Sprache geht nie verloren. Antwort `{ queued }` |

**Discord-Verknüpfung in den Ergebnis-Endpunkten (S4-001, `Authorization/BotRequestSignature.cs`)**: die vier
anonym erreichbaren Ergebnis-Endpunkte (`/api/book-puzzles/{id}/results`, `daily/leaderboard`, `daily/hall-of-fame`,
`/api/weekly-posts/{id}/results`) liefern `discordId`/`discordUsername` nur noch an den **signierten Bot** und an
**eingeloggte** Nutzer (die Wochenpost-Bestenliste der App zeigt `discordUsername || name`); anonym stehen sie auf
`null` — sonst war die Zuordnung RookHub-Konto ↔ Discord-Konto samt Lösezeiten für jeden Unangemeldeten per
Aufzählung abrufbar (aus demselben Grund gibt es keine anonyme Profil-Sicht mehr, A2-008). Bot-Vertrag (== schach-bot `puzzle/rookhub.py` `_bot_auth_headers`):
`X-Bot-Timestamp` = Unix-Sekunden, `X-Bot-Signature: sha256=<hex(HMAC_SHA256(SchachBot:StatsSecret, "<ts>.<path>"))>`,
`path` = `Request.Path` OHNE Query (eine Signatur taugt nicht für eine andere Puzzle-ID), ±300 s — dieselbe
Prüfung wie `player-progress` (dort ist die Discord-ID das signierte Objekt). Header mitgeschickt, aber falsch
(oder Secret serverseitig leer) → **401**; der Bot holt dann einmal unsigniert nach und warnt. Kein Header →
gewöhnlicher Aufruf. Die DTOs sind je Abruf frisch gebaut (`RemoveDiscordLinks()` mutiert sie) — wer hier einmal
eine Antwort cacht, muss vorher kopieren.

**Zugriff auf die offenen Buch-Endpoints (`Services/Courses/BookAccess.cs`, seit 0.317.1)**: EINE Regel für
`{id}/next`, `{id}/random`, `/random?bookId=`, `/books` und (ohne Bot-Signatur, Tagespuzzles ausgenommen) `{id}/results`. Anonym sichtbar ist ein Buch nur, wenn ein Admin
es bewusst geöffnet hat — `Book.IsPublic` (öffentlicher Kurs) oder Mitgliedschaft in einem offenen Pool
(`ForDaily`/`ForRandom`/`ForBlind`); eingeloggte sehen zusätzlich eigene (`OwnerUserId`), per `CourseShare`
geteilte und über `BookGroupAccess` (inkl. „Everyone") freigegebene Bücher; Admins alles. Altbestand ohne
`Book`-Zeile bleibt ungegatet (dort kann keine Freigabe hängen). **Bewusst weiter offen**: `GET
/api/book-puzzles/{id}` (Einzel-Puzzle per Id) für Linien gewöhnlicher Bücher — Basis für Teilen-Links, Tagespuzzle, OG-Vorschau und
den Bot-Lookup per LineId; Aufgaben aus eigenen Partien siehe nächster Abschnitt. Bewusst NICHT identisch mit `CourseService.CanAccessAsync`: die Pool-Flags öffnen nur
Einzel-Puzzles/Zufallsziehungen, nicht den strukturierten Kurs (Kapitel/Fortschritt/Offline-Export). Folge für
den schach-bot: sein `/kurs`-Katalog (`/books` + `?bookId=`) enthält nur noch Pool-/öffentliche Bücher.

## Aufgaben aus eigenen Partien (`Services/Courses/OwnGamePuzzles.cs`)

Der Kurs „Persönliche Taktiken“ und die Taktik-Ernte (`tactics-…`) tragen in Titel, Kapitel und Kommentar Spieler, Partie und
gespielten Zug. `OwnGamePuzzles.ViewAsync` entscheidet je Aufrufer:

| Sicht | Wann | Was kommt |
|---|---|---|
| `Full` | Leserecht am Buch (`BookAccess`) | alles |
| `TaskOnly` | gültiges Teilen-Token, Challenge an den Aufrufer, angenommener Woodpecker-Satz, je zugeordnetes Tagespuzzle | Stellung, Züge, Wertung — ohne Titel, Kapitel, Runde, Kommentare, Tipps, Schlagworte, Buch-/Dateinamen, `sourceGame`, `why` |
| `Linked` | Linie eines gewöhnlichen Buchs ohne Leserecht | wie immer, aber ohne `sourceGame`/`why`; `lineId`/`bookFileName` leer, wenn der interne Dateiname eine Kontonummer trägt |
| `None` | sonst | 404, wie eine unbekannte Id |

- **Teilen-Link:** `/puzzles/book/{id}-{token}`. Das Token (22 Zeichen) ist ein HMAC über die Id mit einem aus `Jwt:Key` abgeleiteten Schlüssel
  (`BookPuzzleShareLinks`, `JwtTokens.DerivedKey`),
  keine Tabelle: je Aufgabe immer derselbe Link, einzeln nicht widerrufbar, ungültig mit dem Löschen der Aufgabe oder einem neuen
  `Jwt:Key`. Der Teilen-Dialog holt es über `POST {id}/share-link`, wenn die Aufgabe `needsShareLink` trägt; Linien gewöhnlicher Bücher
  teilt er weiter über `/puzzles/book/{id}`. Im Browser zerlegt `features/puzzles/book-share-ref.ts` die Adresse und reicht das Token als
  `?share=` weiter (Laden, Versuch, „Track solves“, Zähler). Die Link-Vorschau gilt ebenso nur mit Token.
- **Dieselbe Pforte** nutzen Versuch, `track`, `track-counts`, `flag-hints`, Favoriten (`POST /api/favorites` 404, `GET` lässt nicht mehr
  Lesbares weg) und Challenges (der Absender braucht Leserecht; der Empfänger sieht weder Titel noch Themen). Die Wochenpost zeigt
  eine Aufgabe weiter, bei nicht öffentlichem Buch ohne Verweis auf die Partie.
- Wer eine neue Stelle baut, die eine einzelne Linie ausliefert, fragt `ViewAsync` und schneidet mit `Apply` zu.

## Tagespuzzle im Löser (`/puzzles/daily/:date`)

Der Buch-Löser im Modus `BookDailyMode`: Datumsleiste (zurück/vor, keine Zukunft) statt Buch-Navigation. Nach Lösen oder
Fehlversuch läuft KEIN Auto-Weiter-Countdown (auch nicht im Brett-Vollbild) — die Lösung bleibt stehen. Der Knopf
„Nächstes Puzzle“ der Status-Karte führt auf Klick zu den Zufallspuzzles (`/puzzles`, wie „Puzzles lösen“ auf der
Startseite; 1.013.1). Enter/Leertaste lösen beim Tagespuzzle bewusst nichts aus (kein versehentliches Verlassen).

## Tagespuzzle: lange Pause, Löser nur vom Tag selbst

`Services/Courses/DailyPuzzleRotation.cs`, benutzt von Zuordnung und Neuziehen durch den Admin:

- **Pause**: nach einem Termin kommt ein Puzzle `MinRepeatDays` = 730 Tage nicht wieder. Unter den ausgeruhten zieht der
  Zufall aus denen mit den WENIGSTEN bisherigen Terminen in `DailyPuzzles` (nie gezogene zuerst). Die Rundenregel von
  1.193.0 allein ließ am Rundenwechsel und nach einem neuen Buch im Pool Wiederholungen nach wenigen Tagen zu. Stand
  23.12.2026: Pool 3 967 Aufgaben aus vier Büchern (je 913–1 047, jedes trägt die Pause auch allein).
- **Pool zu klein**: ist kein Puzzle ausgeruht, kommt das am längsten zurückliegende dran (kein Zufall).
- **Löser** (`{id}/results`, Bot-Webhook): war das Puzzle je Tagespuzzle, zählen nur Versuche an diesem UTC-Tag (jüngster
  Termin, 0 bis 24 Uhr) — dieselbe Tagesgrenze wie Tageswertung und Bestenlisten. Löser aus dem Buch und Nachlöser an
  späteren Tagen zählen nicht (bis 1.200.1 zählten Nachlöser mit); ihr Versuch wird gespeichert, der Webhook geht wie
  bisher hinaus, trägt aber den Stand des Tages. `date=yyyyMMdd` wählt einen älteren Termin (404, wenn das Puzzle an dem
  Tag nicht dran war); `since` engt nur weiter ein. Nie als Tagespuzzle gezogene Puzzles zeigen alle Löser. Pfade und
  JSON-Felder sind unverändert (Vertrag mit dem Schach-Bot).
- **Anonyme**: je (Puzzle, Session) gibt es nur eine Zeile (Unique-Index). Löst dieselbe Session das Puzzle am Tag eines
  neuen Termins wieder, wandert die Zeile dorthin und der alte Termin verliert sie; an jedem anderen Tag bleibt sie stehen.
  Beim Anmelden (`claim-session`) ersetzt ein eigener Versuch von einem anderen Tag den anonymen Solve des Tages nicht.

## Tipps gegen das Brett prüfen (1.007.7)

`HintGenerationService` gibt dem Modell nicht mehr Start-FEN + Vorspiel, sondern die Stellung des Lösers
(`Services/Puzzles/HintBoardCheck.cs`: Vorspiel bis `StartPly` nachgespielt, FEN, Seite am Zug, Figurenliste je Seite,
fehlende Figurenarten, Anweisung „nur diese Figuren nennen“). Befund 23.11.2026: 43 von 6035 Buch-Puzzles nannten
Figuren, die nicht auf dem Brett stehen (Buch 32: Grundstellung + 30 Halbzüge, das Modell sah getauschte Damen).
Jeder erzeugte Satz (alle drei Stufen, de/en/hr) wird danach geprüft: nennt ein Tipp eine Figurenart, die keine Seite
hat, oder eine Figur mit klarer Seitenangabe („deine“, „gegnerische“, „weiße“, „your“, „opponent's“, „tvoja“ …), die
diese Seite nicht hat, wird er verworfen und mit Rückmeldung neu angefragt (`MaxAttempts` = 3 je Sprache, gilt auch
für Feldangaben in Stufe 1/2). Ausnahmen wie im Analyse-Skript: Umwandlung („zur Dame“, „promote to a queen“,
Umwandlungen in der Lösung), Rand-/Turm-/Springerbauer, Damenflügel/„queenside“. Ist das Vorspiel nicht
nachspielbar (illegale Buch-FEN), bleibt es beim alten Prompt ohne Brettprüfung. `CurrentHintsVersion` ist bewusst
NICHT erhöht — ein Neuerzeugen der Bestandstipps entscheidet der User.

## Tageswertung mit Serverzeit (A2-014, Entscheidung 25.10.2026)

Bis 0.839 rankte die Monatswertung nach der Zeit, die der Browser meldete — `timeSeconds: 0` per Hand gab jeden Tag 🥇.
Jetzt gilt die Serveruhr:

- **Startmarke**: `GET daily/{date}` liefert Angemeldeten am HEUTIGEN Tag `startToken` (`Services/Puzzles/DailyStartTokens.cs`):
  Nutzer + Datum + Startzeit, versiegelt mit dem DataProtection-Schlüsselbund (Zweck `RookHub.Daily.Start.v1`, HMAC-SHA256
  innen). KEINE Tabelle: die Startzeit ist je (Nutzer, Tag) die früheste ausgegebene (Prozess-Cache, 2 Tage) — Neuladen
  setzt die Uhr nicht zurück; nach einem API-Neustart beginnt sie beim nächsten Laden neu (bewusst hingenommen).
- **Ergebnis**: der Client schickt die Marke mit (`RecordBookAttemptDto.StartToken`, auch im Offline-Body). Am heutigen
  Tagespuzzle speichert `BookPuzzleService.RecordAttemptAsync` als `TimeSeconds` die Serversekunden seit der Marke minus die
  schon gespeicherten Versuche des Tages — die Summe bis zum ersten Solve (Regel der Wertung) ist so die Serverzeit seit dem
  ersten Öffnen.
- **Ohne Rang**: fehlt die Marke, ist sie fremd/manipuliert/von gestern oder liegt die Serverzeit unter
  `DailyStartTokens.MinRankedSeconds` (2 s), wird eine LÖSUNG mit `TimeSeconds = 0` gespeichert = „ohne gewertete Zeit“: sie
  zählt als gelöst (10/5 Punkte, `solved`), aber ohne Tages-Rang, 🥇 und „schnellste Lösung“ (`DailyLeaderboardService`,
  `DailyScoreRow.Ranked`); die Löser-Liste (`{id}/results`) zeigt dann keine Zeit (der Bot blendet 0 aus). Das gilt auch für
  Altbestand mit 0 s. Andere Buch-Puzzles und vergangene Tagespuzzles speichern weiter die Browserzeit.
- **Anonym**: keine Marke — anonyme Lösungen werden ohnehin nicht gerankt.
