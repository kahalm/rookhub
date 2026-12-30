# Endless Puzzle Sync (auth + anon)

> Ausgelagert aus `CLAUDE.md` am 2026-10-11 (Abschnitt „REST API → Endless Puzzle Sync (auth + anon)“). Neue Doku zu diesem Bereich gehört HIERHER, nicht in die CLAUDE.md.

| Methode | Endpoint | Auth | Zweck |
|---------|----------|------|-------|
| GET | `/api/endless/progress` | Auth | Progress + Sessions laden (single call) |
| GET | `/api/endless/history?page=&pageSize=&archived=` | Auth | Paginierte Session-History (archived: bool-Filter) |
| GET | `/api/endless/sessions/{id}` | Auth | Lauf-Detail inkl. einzelner Puzzle-Versuche (History-Detailansicht) |
| PUT | `/api/endless/progress` | Auth | Config + Highscore + Active Game upsert |
| POST | `/api/endless/archive` | Auth | Sessions archivieren/unarchivieren |
| GET | `/api/endless/progress/anonymous?sessionId=` | Anon+RL | Anonymer Progress |
| PUT | `/api/endless/progress/anonymous` | Anon+RL | Anonymer Progress speichern. Eigener Deckel `activeGameState` ≤ 64 K Zeichen (`SaveAnonymousProgressDto.MaxActiveGameStateLength`; Konto: 1 Mio.). Gesamtdeckel `MaxAnonymousProgressRowsTotal` = 10 000 anonyme Zeilen: darüber keine NEUE Session-Id (400 `{ reason: "anonymousStorageFull" }` + Warnung `EndlessAnonymousStorageFull`), bestehende speichern weiter |
| POST | `/api/endless/sessions` | Auth | Session aufzeichnen. `puzzles` ≤ 500 (`RecordEndlessSessionDto.MaxPuzzles`), `lichessId` ≤ 20; je Puzzle ein `EndlessPuzzleAttempt`-Log + Summen-Event `EndlessSessionCompleted` |
| POST | `/api/endless/sessions/anonymous` | Anon+RL | Anonyme Session aufzeichnen (gleiche Deckel; geloggt NUR das Summen-Event, keine Einzel-Puzzle-Events — sonst ~1000 erfundene ES-Dokumente je Aufruf). Gesamtdeckel `MaxAnonymousSessionRowsTotal` = 50 000 anonyme Läufe (der Trim auf 50 gilt nur je Session-Id), darüber 400 `anonymousStorageFull` |
| POST | `/api/endless/sessions/bulk` | Auth | Bulk-Import (localStorage-Migration) |
| POST | `/api/endless/sessions/bulk/anonymous` | Anon+RL | Bulk-Import anonym (gleicher Gesamtdeckel; ein Paket, das nicht mehr passt, wird ganz abgewiesen) |
| POST | `/api/endless/claim-session` | Auth | Anonyme Daten auf User übertragen |

Die Schreibwege mit Konto (`PUT progress`, `POST archive`, `POST sessions`, `POST sessions/bulk`, `POST claim-session`) sind
während einer Admin-Impersonation gesperrt (`[DenyWhileImpersonating]`, 403 `{ message }`; F3-007): die Endless-Schlüssel im
Browser sind geräteweit, der Abgleich hätte Läufe und Highscore des Admins ins Zielkonto geschoben (und umgekehrt).

## Spielstand offline (Client, G3-002)

Der Spielstand-PUT (`/progress` bzw. `/progress/anonymous`) geht offline oder bei einem Fehler über die
Offline-Warteschlange (`OfflineQueueService.enqueueLatest`: nur der LETZTE Stand je URL bleibt vorgemerkt, auch das
`null` eines beendeten Laufs); ein direkt angekommener PUT verwirft ältere vorgemerkte (`drop`). Überlappende PUTs
(GF-R3): beide Wege tragen den Sendezeitpunkt — `drop(…, sentAt)` verwirft nur Einträge mit `ts <= sentAt`,
`enqueueLatest(…, sentAt)` merkt nichts vor, wenn schon ein jüngerer Stand liegt, und der Flush sendet keinen Eintrag,
der seit seinem Schnappschuss verworfen wurde. Vorgemerkt wird nur bei vorübergehenden Fehlern (`isTransientHttpStatus`: Netz/0, 408,
429, 5xx — dieselbe Grenze wie der Flush); ein 4xx (z. B. 403 während einer Impersonation) verfällt (GF-R4). Während
einer Impersonation geht der PUT ohnehin nicht hinaus (F3-007). Beim Abgleich
(`EndlessRunStore.syncFromServer`) ersetzt der Server-`activeGameState` den lokalen nur, wenn KEIN Stand mehr in der
Warteschlange wartet (`EndlessStorageService.hasPendingProgress`) — sonst ist der lokale jünger (offline weitergespielt
oder beendet), und der Nachlauf bringt ihn hinauf. Wird die Seite verlassen, während ein PUT noch zurückgehalten ist oder
läuft, merkt `pagehide` den letzten Stand in der Warteschlange vor. Ohne vorgemerkten Stand gilt wie bisher der Server (Gerätewechsel).

## „Uhr auf 0 setzen“ (1.129.0)

`EndlessRunStore.restartPuzzleClock` (nur klassischer Lauf, vor dem Fehlzug) zieht die verworfene Puzzle-Zeit von der Sitzung ab
und sichert Live-Stand UND Spielstand: `resume` nimmt den höheren der beiden.

## Endlos auf Zeit (1.049.0)

Schalter „Auf Zeit (Zeitrennen)“ im Start-Bildschirm des Endlos-Modus (Nutzerwunsch: ein Puzzle-Sprint gegen die Uhr).
Derselbe Lauf-Ablauf wie Endless (Kette, Spielstand, Fortsetzen, Offline-Warteschlange), mit drei Unterschieden:

- **Lineare Kette statt adaptiver Kurve**: Puzzle *n* (0-basiert) liegt bei `Start-Elo + n × 40`
  (`TIMED_RATING_STEP`, `timedRatingAt` in `endless-prefetch.util.ts`), egal ob das vorige gelöst wurde — die Folge
  steht beim Start fest, wie beim Vorbild. Erster Block 60 Puzzles (`TIMED_FIRST_BLOCK`), Nachladen im Hintergrund,
  sobald ≤ 15 übrig sind. Die Kette kommt immer vom Server (der Offline-Vorrat folgt der klassischen Kurve); offline
  startet kein Lauf auf Zeit (`endless.timed.offline`), ein schon geladener läuft offline weiter.
- **Uhr**: Zeitlimit frei wählbar, Vorschläge 3 und 5 min, frei 1–30 min (Server: `[Range(60, 1800)]`). Gezählt wird
  dieselbe Sitzungszeit wie bisher (nur sichtbare Tab-Zeit, `VisibilityStopwatch`), ab dem ersten Puzzle (das Laden der
  Kette kostet keine Zeit); bei 0 endet der Lauf (`EndlessRunStore.expire` → Ergebnis „Zeit abgelaufen“).
- **Fehler wie beim Vorbild**: drei Leben = Ende nach drei Fehlern (wie im klassischen Endless). Ein Fehlzug,
  Zurücksetzen oder Aufgeben beendet das Puzzle sofort, nach 0,9 s kommt das nächste; gelöst → nach 0,45 s weiter
  (keine Durchsicht, keine Lösezeit-Nachfrage, kein Weiterspielen gegen Stockfish).
- **Start-Elo** eigenes Feld `timedStartElo` (Vorgabe 600) — die klassische `startElo` und damit die Schwellen T1/T2
  bleiben unberührt. Schalter, Zeit und Start-Elo stehen in der lokalen Endless-Konfiguration (nur am Gerät; der
  Server-Fortschritt kennt die Felder nicht).

Zeitlimit und Start-Elo des LAUFS reisen im Spielstand mit (`activeGameState.timeLimitSeconds/timedStartElo`), ein
Fortsetzen auf einem anderen Gerät nimmt also die Uhr des Laufs, nicht die dortige Einstellung.

### Bronstein-Delay als Art der Zeitgutschrift (1.092.0)

Die Zeitgutschrift je gelöstem Puzzle (1.065.0) hat eine wählbare Art (`config.timeIncrementMode`, Umschalter „Fester
Bonus | Bronstein-Delay“ unter der Gutschrift, nur bei Gutschrift > 0):

- `bonus` (Standard, Altbestand): jedes gelöste Puzzle bringt fest +N s (`timedAllowance` = Limit + N × gelöst).
- `delay` (Bronstein): jedes gelöste Puzzle gibt die dafür verbrauchte Zeit zurück, höchstens N s
  (`incrementCredit`, gemessen mit der Puzzle-Stoppuhr ab dem Setup-Zug, ganze Sekunden abgerundet) — die Uhr steigt nie
  über den Stand vor dem Puzzle. Falsche Puzzles geben nichts zurück (dieselbe Einheit wie beim Bonus). Die Summe der
  Rückgaben steht im Spielstand (`activeGameState.timeIncrementMode` + `timeCreditSeconds`), ein Fortsetzen übernimmt sie.

Server: `EndlessSessions.TimeIncrementMode` (varchar 10, Vorgabe `bonus`, Migration `EndlessTimeIncrementMode`,
idempotent), im Rumpf von `POST /api/endless/sessions` (+ anonym/bulk) als `timeIncrementMode`; unbekannt/fehlend oder
ohne Gutschrift → `bonus` (`Models/TimeIncrementMode.Normalize`, nie 400). `timedBests` gruppieren je (Zeitlimit,
Gutschrift, Art) — Bonus- und Bronstein-Läufe werden nie verglichen; Zeitangabe „3 min mit Bronstein 5 s“. Die Uhr
selbst rechnet nur der Client (der Server prüft keine Zeiten); die Bestenliste `#endlessruns` zählt nur Läufe und ist
von der Art unberührt.

**Zeitgutschrift je gelöstem Puzzle** (1.065.0, Nutzerwunsch „pro Puzzle gibst du 5 Sekunden zur Zeit“, präzisiert: nur
für RICHTIG gelöste): Konfiguration `timeIncrementSeconds` (Vorschläge 0/2/5/10 s, frei 0–60, fehlt → 5,
`clampTimeIncrement`). Die Uhr eines Laufs ist `Zeitlimit + Gutschrift × gelöste Puzzles` (`timedAllowance`,
`EndlessRunStore.timeAllowance`); ein falsches Puzzle (Fehlzug, Zurücksetzen, Aufgeben) bringt nichts, ebenso ein nach
Lebensverlust doch gelöstes. Weil die Gutschrift an `solved` hängt, braucht der Spielstand nur das Feld
`activeGameState.timeIncrementSeconds` (fehlt bei Ständen älterer Builds → 0, die Uhr läuft wie damals). Gespeichert in
`EndlessSessions.TimeIncrementSeconds` (`int NOT NULL DEFAULT 0`, nur bei Läufen auf Zeit gesetzt, `[Range(0, 60)]`);
`DurationSeconds` eines Laufs auf Zeit ist höchstens die gesamte Zeit samt Gutschrift. Bestwerte gelten je
(Zeitlimit, Gutschrift): `timedBests[].timeIncrementSeconds`, `mergeTimedBests`/`findTimedBest` (fehlend = 0). Anzeige
„3 min + 5 s“ (`timedLabel`, Schlüssel `endless.timed.minutesInc`). Die lineare Kette (`timedRatingAt`) bleibt unberührt.

**Speicherung, nicht vermischt**: `POST /api/endless/sessions` (auch anonym/bulk) nimmt `timeLimitSeconds` an (Spalte
`EndlessSessions.TimeLimitSeconds`, `null` = klassischer Lauf). `GET /api/endless/progress` liefert in `sessions` NUR
klassische Läufe (Grundlage der adaptiven Kurve und von „erster Lauf“) und daneben `timedBests`:
`[{ timeLimitSeconds, timeIncrementSeconds, bestSolved, bestMaxRating, runs }]` über alle nicht archivierten Läufe auf Zeit je Zeitlimit und Gutschrift.
Der Highscore (`progress.highscore`) wird von Läufen auf Zeit nicht berührt. Am Gerät führt `EndlessProfile.timedBests`
die Bestwerte zusätzlich (localStorage `rookhub_endless_timed_bests`, sofort und offline; beim Abgleich je Feld das
Maximum, `mergeTimedBests`). Gewertet wird wie beim Vorbild die Zahl der gelösten Puzzles. Der Verlauf
(`/api/endless/history`) zeigt beide Arten, Läufe auf Zeit mit dem Abzeichen „3 min auf Zeit“; Bestenliste
(„#endlessruns“) und Trainingszeit zählen sie als normale Endlos-Läufe mit.

**„Fehler nachspielen“ mit offenem Puzzle** (1.086.0, Nutzerwunsch): Zusätzlich zu den verfehlten Puzzles kommt das
EINE Puzzle, das beim Laufende auf dem Brett stand, aber weder gelöst noch verfehlt war, ans ENDE der Übungsrunde
(`endlessMistakeIds`; nicht, wenn es schon als Fehler drinsteht oder im Lauf gelöst wurde). Erkannt wird es so:
`EndlessRunStore.openPuzzle` (gesetzt in `enterPuzzle`, geleert, sobald das Puzzle ein Ergebnis hat) → bei `finish()`
als `recorder.unfinished` (Uhr abgelaufen); bei einem archivierten offenen Lauf aus `activeGameState.openPuzzleId`
(steht nur im Spielstand, solange die Fortsetz-Position = `chainIndex` ist, also das Puzzle ohne Ergebnis auf dem Brett
war; `openPuzzleOfActiveGame`). Kein Versuch (nicht in `PuzzleAttemptsJson`, kein Log), sondern
`EndlessSessions.UnfinishedPuzzleId` (`int NULL`, `POST …/sessions` Feld `unfinishedPuzzleId`, `[Range(1, …)]`);
`GET /api/endless/sessions/{id}` liefert `unfinishedPuzzle` (Rating/Lichess-Id aus dem Bestand) → der Rückblick im
Verlauf zeigt es als „nicht beendet“ und der Knopf erscheint auch ohne Fehler.

**Recherche zum Vorbild** (Stand 29.11.2026; offizielle Zahlen veröffentlicht der Anbieter nicht):
- Regeln „jedes Puzzle schwerer“, „drei Fehler und du bist raus“, 3- und 5-Minuten-Modus:
  https://www.chess.com/news/view/new-puzzle-rush-chess, https://support.chess.com/en/articles/8608686-how-do-puzzles-work
- Erfahrungswerte zur Steigerung (Forum): Puzzle 30 ≈ 1700, Puzzle 45 ≈ 2500 —
  https://www.chess.com/forum/view/for-beginners/puzzle-rush-survivor-and-normal-puzzle-rating-discussion;
  erste Puzzles eines Laufs mit Rating 737 / 784 / 1178 —
  https://www.chess.com/forum/view/general/puzzle-rush-puzzle-ratings.
  Daraus: Start sehr leicht (~500–700), danach ~40–55 Punkte je Puzzle → 40 als gerader Schritt.
- Gegenprobe Lichess „Puzzle Storm“ (Quelltext `modules/storm/src/main/StormSelector.scala`): Stufen 1050–2499 in
  137 Puzzles, ~20 Punkte je Puzzle am Anfang, ~7 am Ende — deutlich flacher als das Vorbild.

## Lauf teilen per Link (1.087.0)

„Lauf teilen“ im Start-Bildschirm (neben dem Zahnrad) und am Lauf-Ende (nicht in der History-Ansicht) erzeugt einen
Link mit den Einstellungen des Laufs — kein Server-Objekt, alles steht in der Adresse (`features/puzzles/endless-share-link.ts`).
Am Handy geht er über das Teilen-Blatt, sonst in die Zwischenablage (wie `GameActionsService.shareLink`).

Format Version 1: `/puzzles/endless?ev=1&elo=1200&themes=fork,pin&depth=16[&t1=…&t2=…][&time=300&inc=5][&visualmode=2]`

| Parameter | Bedeutung |
|---|---|
| `ev` | Format-Version (1); ohne `ev` gilt das alte Teil-Format `?themes=`/`?tags=`/`?elo=` (überschreibt nur Genanntes) |
| `elo` | Start-Rating; bei `time` das Start-Rating auf Zeit (`timedStartElo`) |
| `themes` | Themen, kommagetrennt; fehlt = alle Themen. „Schwächste Themen“ wird nie übertragen — der Link trägt die Themen, die beim Absender gerade im Feld stehen |
| `time`, `inc` | Lauf auf Zeit: Zeitlimit / Gutschrift je gelöstem Puzzle in Sekunden (geklemmt wie im Start-Bildschirm); fehlt `time` = klassisch |
| `incmode` | Lauf auf Zeit: `delay` = Bronstein-Delay (1.092.0); fehlt = fester Bonus |
| `depth` | Stockfish-Tiefe 1–24 |
| `t1`, `t2` | nur klassisch und nur von Hand gesetzte Ketten-Schwellen; fehlen = automatisch aus dem Verlauf des Empfängers |
| `visualmode` | Visualisierung 1–4 (nur wenn eingeschaltet; liest `parseShareViewParams`) |

Mit `ev` beschreibt der Link den Lauf ganz: was fehlt, gilt als „aus“/„automatisch“ (eigene Themen, „schwächste Themen“
und eigene Schwellen des Empfängers gelten für diesen Aufruf nicht). Ungültige Einzelwerte fallen still weg. Der Empfänger
landet im Start-Bildschirm mit Hinweis „Einstellungen aus einem geteilten Link“ und startet mit einem Klick (Endless
braucht keine Anmeldung). Wie bei `?themes`/`?elo` übersteht die Vorbelegung den Server-Abgleich (`urlConfigOverrides`)
und wird mit dem Start des Laufs gespeichert.

Dieselben Puzzles bekommen beide NICHT: die Kette würfelt der Server je Lauf (`POST /api/puzzles/random-batch`), der Seed
ist nur eine Lauf-Kennung. Gleiche Folge ginge über die am Server gespeicherten `chainPuzzleIds` eines Laufs (Replay) —
offen.
