# Woodpecker-Training (auth, 0.773.0)

> Neue Doku zu diesem Bereich gehört HIERHER, nicht in die CLAUDE.md.

Die Woodpecker-Methode (Axel Smith / Hans Tikkanen, „The Woodpecker Method“, Quality Chess 2018, Instructions
S. 26–29) über einen oder mehrere **Kurse** (`Book` mit Quiz-Linien). Menüpunkt `woodpecker` (Training), Seiten
`/woodpecker` (Übersicht) und `/woodpecker/:planId/solve` (Löser — seit 0.882.0 der Kurs-Löser `BookPuzzleComponent` mit der
Strategie `BookWoodpeckerMode`: dieselbe Oberfläche wie im Kurs, Plan-Kopf in der Kontext-Karte, Spielweise je Plan
`woodpecker:<id>` mit Kurs-Grundwahl, Kommentar-Sprache wie im Kurs). Der Nutzer stellt **nichts** ein außer der Art („4 Wochen
sammeln“ oder „Fester Satz“, siehe unten), den Kursen und dem (rückdatierbaren) Beginn — die Regeln stehen fest in `Services/Courses/WoodpeckerRules.cs`:

| Regel | Wert |
|---|---|
| Zyklus 1 | 28 Tage; jede bearbeitete Aufgabe kommt in den **Satz** |
| Pause zwischen Zyklen | mindestens 24 h nach Ende des vorigen (`next-cycle` vorher → 409) |
| Zieltage je Zyklus | halbiert, aufgerundet: 28, 14, 7, 4, 2, 1, 1 |
| Reihenfolge | Zyklus 1: Kurse in Plan-Reihenfolge, je Kurs Lesereihenfolge (`ChapterOrder.InReadingOrder`); ab Zyklus 2 je Zyklus gemischt, aber vom Start an **fest** (siehe unten) |
| Wertung | je Zyklus zählt nur der **erste** Versuch an einer Aufgabe (Unique `(PlanId, Cycle, BookPuzzleId)`) |
| Abgeschlossen | ein Zyklus ab 2 in ≤ 24 h erledigt, sonst nach Zyklus 7 |

**Zyklus 1 endet** auf Knopfdruck (`finish-set`) oder sobald alle Aufgaben der Kurse im Satz sind. Ab Zyklus 2
endet ein Zyklus, wenn jede Aufgabe des Satzes bearbeitet ist.

**Fester Satz (1.126.0, Wunsch 08.12.2026:** „ich will ein woodpecker anfangen und dann wähle ich ganze bücher oder kapitel …
der erste zyklus ist dann nicht fix 4 wochen sondern halt bis ich die puzzle durch habe“). Zweite Art neben „4 Wochen sammeln“
(`Plan.FixedSetSize` gesetzt, DTO `mode: "fixed"`; Code `WoodpeckerService.FixedSet.cs`).
- **Anlegen** mit `sources: [{ bookId, chapters }]` (`chapters: null` = ganzer Kurs, sonst Kapitelnamen, „“ = ohne Kapitel). Der
  ganze Satz wird sofort kopiert: in eine unveränderliche **Aufgabensammlung** (`WoodpeckerCollections`, nicht die E-Book-
  Sammlungen) und in `WoodpeckerSetItems`. Doppelt gewählt = einmal. Leer, unbekanntes Kapitel oder über 10 000 Aufgaben → 400.
  Später im Kurs Dazugekommenes gehört nicht dazu.
- **Zyklus 1 ohne Frist** (`targetDays`/`deadline` null): kein Tagessoll, kein Zeitplan, kein Verlängern. Endet, wenn alles
  bearbeitet ist, oder jederzeit ab einer Aufgabe über `finish-set` — dann schrumpft der Satz (nicht die Sammlung) auf das
  Bearbeitete. Die Oberfläche sendet vorher vorgemerkte Versuche (`WoodpeckerFinishService`).
- **Zyklus 2 ff.**: `WoodpeckerRules.FixedTargetDays` = echte Dauer von Zyklus 1 / 2^(n−1), aufgerundet, mindestens 1 Tag. Nur
  Zyklus 1 zählt; Verlängern späterer Zyklen ändert nichts. Zeit im Archiv zählt nicht (`WoodpeckerCycles.PausedSeconds`).
- **Voraussichtliches Ende** nur ab 10 Aufgaben und 2 begonnenen Tagen.
- **Gelöschte Aufgaben** fallen aus Satz und Sammlung; war es die letzte offene, endet der Zyklus mit dem letzten Versuch.
  Aufgaben aus Kursen **ohne Zugang** ruhen: `next` meldet `resting: true` ohne Aufgabe, der Zyklus endet nicht von selbst,
  bleibt aber beendbar (Zyklus 1 jederzeit, später nach der Frist).
- **E-Books** im Dialog: Suche → `POST /api/ebooks/{id}/course?keepExisting=true` legt den persönlichen Kurs an bzw. nimmt den
  vorhandenen unverändert (kein Abgleich, der Linien eines laufenden Trainings entfernen könnte).

**Sammlungen und Herausforderungen (1.128.0, Wunsch 08.12.2026:** „diese sammlungen (auch welche die ich selbst gemacht habe) kann
ich mit anderenen personen teilen und sie herausfordern“). Code: `WoodpeckerService.Collections.cs`, `WoodpeckerChallengeService`,
`WoodpeckerChallengeController`; Oberfläche `woodpecker-together.component.ts` unter den Trainings.
- **Sammlung** = benannter Aufgabensatz. Jeder feste Satz legt eine an; „Nur Sammlung speichern“ ohne Training; ein gesammelter Satz
  wird nach Zyklus 1 über das ⋮-Menü zur Sammlung. Höchstens 200 gespeicherte je Nutzer.
- **Einladen nur unter Freunden**, Rate-Limit `user-social`, Glocke `woodpecker_challenge_received`/`_accepted`. Nach Ablehnen oder
  Aussteigen 24 h keine neue Einladung auf dieselbe Sammlung. Endet die Freundschaft, verschwindet eine offene Einladung; ein
  laufender Vergleich bleibt, bis jemand aussteigt. Kein Sonderweg für KidHub: wer keine Freunde hat, bekommt keine Einladung.
- **Die Aufgaben sind mit geteilt** (Wunsch 08.12.2026: „egal ob der andre den kurs hat oder nicht“). Annehmen legt eine eigene Sammlung
  und ein Training mit `isShared` an; `WoodpeckerLineAccess` gibt darin genau die Satzaufgaben frei (Löser, Statistik, Recaps, „Ab hier
  gelöst“, Neustart). `CourseAccess` ist unverändert: Kurs, Kursliste, übrige Aufgaben und Exporte bleiben zu. Kalkulationsbücher
  bleiben ausgeschlossen. Links aus der Statistik öffnen nur die einzelne Aufgabe (`?single=1`).
- **Vor der Annahme** sieht der Eingeladene Titel, Absender und Anzahl. Der Titel ist ein eigenes Feld, weil Sammlungsnamen oft
  Kursnamen enthalten.
- **Weiterteilen nur aus eigenem Recht:** Der Absender braucht beim Einladen Kurszugang zu JEDER Aufgabe (`canShare`, sonst 400); bei der
  Annahme zählt nur, was er dann noch öffnen darf. Aussteigen oder das Ende der Freundschaft nehmen ein begonnenes Training nicht weg.
- `GET /api/book-puzzles/{id}` (einzelne Linie per Id) bleibt für gewöhnliche Bücher offen (`BookAccess`); Aufgaben aus eigenen Partien öffnen sich
  dem Empfänger mit der Annahme, ohne Spieler und Herkunft (`OwnGamePuzzles`), auch in den Rückblicken und in der Statistik (`label` leer).
- **Nichts startet ungefragt:** aktives Training ohne `archiveCurrent` → 409 `woodpecker_active_exists`.
- **Vergleich** nur für angenommene Teilnehmer, nur Zyklen: „140 von 500“, Quote, Zeit, dazu gegen mich auf den im selben Zyklus von
  beiden bearbeiteten Aufgaben. Der Absender tritt mit seinem Training aus der Sammlung an (auch einem früheren) oder mit dem nächsten.
- **`inChallenge`** am Training (1.129.0): verknüpft mit einer Herausforderung mit mindestens einem weiteren angenommenen Teilnehmer
  (der Absender zählt ab der Einladung). Der Löser bietet dann im Zyklus kein „Uhr auf 0 setzen“ an; Recaps sind nicht Teil des Vergleichs.
- **Löschen:** Sammlung → offene Einladungen verfallen, Trainings bleiben. Absender steigt aus → ebenso. Konto → eigene
  Herausforderungen, Teilnahmen und Glocken-Einträge weg (`PuzzleDataEraser`). Einen Datenexport gibt es nicht.

| Methode | Endpoint | Zweck |
|---|---|---|
| GET / POST | `/api/woodpecker/collections` | Liste (`count`, `playable`, `canShare`) / speichern `{ name?, sources }` oder `{ name?, planId }` |
| PUT / DELETE | `/api/woodpecker/collections/{id}` | umbenennen `{ name }` / löschen |
| POST | `/api/woodpecker` | `{ collectionId, archiveCurrent }` startet eine eigene Sammlung |
| POST | `/api/woodpecker/collections/{id}/invite` | `{ title, userIds[] }` → `{ sent, skipped }` |
| GET | `/api/woodpecker/challenges` | `{ invites[], running[] }` |
| GET | `/api/woodpecker/challenges/{id}` | Vergleich; `pending` nur für den Absender |
| POST | `/api/woodpecker/challenges/{id}/accept` | `?archiveCurrent=` → `plan` |
| POST | `/api/woodpecker/challenges/{id}/decline` | ablehnen |
| POST | `/api/woodpecker/challenges/{id}/save` | nur die Sammlung übernehmen, ohne Training und Vergleich |
| POST | `/api/woodpecker/challenges/{id}/leave` | aussteigen |

**Recaps (1.127.0, Wunsch 08.12.2026:** „fertige woodpecker immer wieder mal trainieren … führt er dann nicht als zyklus sondern
als R1/2/3“). Jedes fertige Training (`completedAt`, beide Arten, auch archiviert) lässt sich bis zu 100-mal wiederholen, neben dem
aktiven Training und ohne etwas zu archivieren. Eigene Tabellen (`WoodpeckerRecaps`, `WoodpeckerRecapAttempts`, Code
`WoodpeckerService.Recaps.cs`): Zyklen, Statistik, Satz und „fertig“ bleiben unberührt.
- Ganzer Satz, je Runde gemischt und fest (`ShuffleKey` mit 1000 + Nummer), erster Versuch zählt, keine Frist oder Pause.
- Höchstens eine offene Runde je Training. Vorzeitig beendet bleibt „x von y“ stehen; ohne Versuch wird sie verworfen und ihre
  Nummer wieder frei.
- Ein Versuch trägt die Runde in der Adresse; ein verspäteter Offline-Versuch landet auch in einer beendeten Runde.
- Zugang wie bei Zyklen (R3-003, `resting`). „Ab hier gelöst“ gilt, lässt sich im Recap aber nicht ändern.
- Trainingszeit zählt mit (`WoodpeckerProgress`). Löser: `/woodpecker/:planId/recap/:recapId`; Tabelle im Statistik-Fenster.

| Methode | Endpoint | Zweck |
|---|---|---|
| GET | `/api/woodpecker/{id}/recaps` | Runden, neueste zuerst, mit `versusCycle` (letzter Zyklus) und `versusPrevious` auf denselben Aufgaben |
| POST | `/api/woodpecker/{id}/recaps` | Runde beginnen bzw. die offene behalten → `plan`; nicht fertig, leer oder 100 Runden → 409 |
| GET | `/api/woodpecker/{id}/recaps/{recapId}/next` | wie `next` |
| POST | `/api/woodpecker/{id}/recaps/{recapId}/attempts` | `{ bookPuzzleId, solved, timeSeconds, hintsUsed? }` → `plan` |
| POST | `/api/woodpecker/{id}/recaps/{recapId}/finish` | beenden bzw. verwerfen → `plan` |

**Vertauschte Farben (1.225.0, Issue 36).** Ein Zyklus lässt sich mit vertauschten Farben lösen: Brett oben/unten gespiegelt,
Figurenfarben und Seite am Zug getauscht, die Linien a–h bleiben. Ab Werk aus; Zyklus 1 ist immer normal.
- **Wahl beim Start:** `next-cycle` mit `{ swapColors }`, gespeichert in `WoodpeckerCycles.ColorsSwapped`. Danach fest, auf allen Geräten
  gleich. Fehlt der Wert (Dashboard-Kachel, alte App), gilt die Vorbelegung `nextSwapColors` des Plans.
- **Vorbelegung:** `swapEverySecond` am Plan (`PUT …/swap-colors`) = Zyklen 2, 4, 6 (`WoodpeckerRules.SwapPreset`). Ändert keinen
  begonnenen Zyklus.
- **Der Server liefert immer das Original**; gespiegelt wird im Löser (`swap-colors.util.ts`, `BookSwapView`): FEN mit
  Rochaderechten und en passant, Lösungszüge, geduldete Nebenzüge, Pfeile und Markierungen, reine Textarbeit, also auch ohne
  legale Stellung. Versuche, Satz, Reihenfolge, Statistik, Herausforderung und Offline-Warteschlange kennen nur die Aufgabe selbst.
- **Freier Text wird nie umgeschrieben und steht nie neben dem gespiegelten Brett.** Kommentare zeigt der Löser nach der Wertung
  auf Knopfdruck zusammen mit der Originalstellung. Hat irgendein Lösungszug einen lehrreichen Kommentar, bleibt er dafür stehen
  (`hasInstructiveMoveComment`; sonst nur beim Abschlusskommentar) — Einleitung, Floskeln und Partieangaben halten das Auto-Weiter
  nicht an, im Brett-Vollbild läuft es wie immer. Vorberechnete Tipps und „Warum diese Aufgabe“ entfallen im getauschten Zyklus; Tipps
  entstehen dort aus der Stellung auf dem Brett.
- **Normal bleiben** Quizfragen und Erklärlinien (sie bestehen aus Text zum Brett) sowie Recaps.
- „Letztes Puzzle“, Teilen, Merken und Aufgabenblatt nehmen das Original; „Analyse“ und der gemeinsame Raum das, was auf dem Brett steht
  (Untertitel „Farben vertauscht“).

**Feste Reihenfolge ab Zyklus 2 (1.013.0, Wunsch 25.11.2026).** Bis 1.012 zog jedes `GET next` zufällig neu
(`Random.Shared`) — Neu laden, später weitermachen oder ein anderes Gerät brachten jedes Mal eine andere Aufgabe. Jetzt
bekommt jede Aufgabe des Satzes je Zyklus einen Sortierschlüssel `WoodpeckerRules.ShuffleKey(planId, zyklus, bookPuzzleId)`
(eigenes SplitMix64, unabhängig von der .NET-Version); `next` = die offene Aufgabe (zugänglicher Kurs, in diesem Zyklus
ohne Versuch) mit dem kleinsten Schlüssel, bei Gleichstand die kleinere Id. Folgen:
- dieselbe Aufgabe, bis ein Versuch gemeldet ist; danach die nächste der festen Reihenfolge;
- jeder Zyklus ist anders gemischt; nichts wird gespeichert (keine Migration), auch vor 1.013.0 begonnene Zyklen laufen
  ab dem Update in fester Reihenfolge weiter (die eine gerade angezeigte Aufgabe kann dabei einmal wechseln);
- fällt eine Aufgabe weg (Kurs gerade nicht zugänglich, Satz geändert) oder kommt eine dazu, behalten die übrigen ihre
  Reihenfolge — der Schlüssel hängt nur an der Aufgabe selbst, nicht an ihrer Stelle in einer Liste.
Der Schlüssel darf sich nie ändern, sonst springt jeder laufende Zyklus um (Test mit literalen Werten).

**Frist um, Zyklus nicht fertig → fragen (1.007.0, Nutzerwunsch 22.11.2026).** Bis 1.006 endete Zyklus 1 still an der
Frist (`FinishedAt` = Frist) und ab Zyklus 2 lief ein überzogener Zyklus unbegrenzt weiter. Jetzt meldet der Plan
`deadlinePassed: true` (Status bleibt `solving`; Zyklus 1 nur mit mindestens einer Aufgabe im Satz) samt
`suggestedExtensionDays` (`WoodpeckerRules.SuggestExtensionDays`: offene Aufgaben ÷ bisheriges Tempo des Zyklus
= bearbeitet ÷ verstrichene Tage (mind. 1), aufgerundet, 1–28; ohne Versuch die Zieldauer; offen = Zyklus 1: Kursaufgaben
außerhalb des Satzes, sonst Satz − bearbeitet). Die App fragt beim Öffnen der Übersicht und des Lösers (einmal je
Sitzung, Plan und Frist; „Später“ → Knopf „Verlängern oder abschließen“ auf der Karte):
- **Verlängern** (`extend`, `{ days }` 1–28): `WoodpeckerCycles.ExtendedUntil` = spätere von jetzt und bisheriger Frist +
  Tage. `deadline` im DTO ist ab dann die verlängerte Frist (Tagesziel, Zeitplan, Balken rechnen damit), `targetDays`
  bleibt die Buchzahl, der nächste Zyklus halbiert nach der Buchzahl. In Zyklus 1 reicht der Kurs-Import bis zur neuen Frist.
- **Abschließen** (`finish-cycle`; Zyklus 1 wie `finish-set`, ab Zyklus 2 erst nach der Frist, sonst 409): offene Aufgaben
  bekommen keinen Versuch. `FinishedAt` = Frist bzw. der letzte Versuch nach der Frist (nie später als jetzt) — die Tage
  bis zur Entscheidung zählen nicht als Zyklusdauer, die Pause läuft ab dort. Zyklus 7 abgeschlossen → Methode fertig;
  „an einem Tag geschafft“ gilt nur für vollständige Zyklen.
Bis zur Entscheidung läuft der Zyklus weiter und Versuche zählen (auch aus der Offline-Warteschlange). Offline speichert
das Fenster nichts (Hinweis, Fenster bleibt offen); die Entscheidung steht nur auf dem Server.

**Kurs-Versuche zählen in Zyklus 1 mit** (`WoodpeckerService.ImportCourseAttemptsAsync`): bei jedem Lesen werden die
`CourseAttempts` des Nutzers an den Plan-Kursen zwischen Beginn und Frist übernommen (je Aufgabe der erste, zeitlich
geordnet, ohne Erklärlinien). Wer schon im normalen Kurs-Löser gearbeitet hat, datiert den Beginn zurück und hat
diese Aufgaben im Satz. Umgekehrt schreibt der Woodpecker-Löser KEINE `CourseAttempts` (Kursfortschritt bleibt unberührt).

| Methode | Endpoint | Zweck |
|---|---|---|
| GET | `/api/woodpecker` | eigene Trainings, neueste zuerst (`WoodpeckerPlanDto[]`) |
| POST | `/api/woodpecker` | `{ bookIds[], startedAt?, archiveCurrent? }` bzw. `{ sources[], … }` = fester Satz (1.126.0) — Kurse in Reihenfolge, Beginn UTC (leer = jetzt, Zukunft → 400). Kurs ohne Zugriff (`CourseAccess.CanAccessAsync`) → 404, Kalkulationsbuch → 400. Schon ein nicht archiviertes Training → 409 `woodpecker_active_exists`, außer `archiveCurrent: true` (0.958.0, siehe „Ein Training, Archiv“) |
| GET | `/api/woodpecker/{id}` | ein Training (fremdes → 404) |
| DELETE | `/api/woodpecker/{id}` | löschen samt Zyklen, Satz, Versuchen (auch archivierte) |
| POST | `/api/woodpecker/{id}/archive` | ins Archiv legen (jederzeit, auch mitten im Zyklus; schon archiviert = unverändert) → `plan` (0.958.0) |
| POST | `/api/woodpecker/{id}/unarchive` | wiederherstellen — nur ohne anderes nicht archiviertes Training, sonst 409 `woodpecker_active_exists` (0.958.0) |
| PUT | `/api/woodpecker/{id}/start` | `{ startedAt }` — Beginn des laufenden Zyklus verschieben: nicht in die Zukunft, nicht hinter dessen ersten Versuch, nicht vor das Ende des vorigen. Die Oberfläche bietet es nur in Zyklus 1 an |
| POST | `/api/woodpecker/{id}/finish-set` | Zyklus 1 vorzeitig beenden (Satz leer → 400) |
| POST | `/api/woodpecker/{id}/extend` | `{ days }` (1–28, sonst 400) — laufenden Zyklus verlängern (1.007.0); Zyklus beendet/Training fertig → 409 |
| POST | `/api/woodpecker/{id}/finish-cycle` | laufenden Zyklus abschließen, Offenes bleibt unbearbeitet (1.007.0); ab Zyklus 2 vor der Frist → 409, Zyklus 1 mit leerem Satz → 400 |
| POST | `/api/woodpecker/{id}/next-cycle` | nächsten Zyklus beginnen (Pause < 24 h oder Zyklus läuft → 409); Rumpf optional `{ swapColors? }` = mit vertauschten Farben (1.225.0) |
| PUT | `/api/woodpecker/{id}/swap-colors` | `{ everySecond }` — jeden zweiten Zyklus mit vertauschten Farben vorbelegen (1.225.0); archiviert → 409 |
| GET | `/api/woodpecker/{id}/next` | `{ puzzle: BookPuzzleDto \| null, plan }` — `null`, wenn der Zyklus erledigt ist; `?lang=` übersetzt die Kommentare wie `GET /api/courses/{id}/next` (0.882.0). Nur aus Kursen, auf die das Konto JETZT Zugriff hat (R3-003: ein Kurs ohne Zugang ruht, die übrigen laufen weiter); ein Kalkulationsbuch kommt ohne Lösung |
| GET | `/api/woodpecker/{id}/stats` | ausführliche Statistik (`WoodpeckerStatsDto`, 0.957.0; `?utcOffsetMinutes=`), fremdes → 404 — siehe unten |
| POST | `/api/woodpecker/{id}/attempts` | `{ bookPuzzleId, solved, timeSeconds, hintsUsed?, cycle? }` → `plan` (`cycle` ≠ laufender Zyklus → 409, damit ein verspäteter Offline-Versuch nicht im nächsten zählt; `hintsUsed` 0–3, geklemmt über `AttemptRecording`, fehlt = 0; 0.956.0); Aufgabe nicht im Plan (Zyklus 1: nicht in den Kursen, ab 2: nicht im Satz) oder Kurs ohne Zugang (R3-003) → 404; zweiter Versuch im selben Zyklus ändert nichts |

**Zeitzone des Betrachters (`?utcOffsetMinutes=`, 0.993.0):** JEDER Endpunkt, der einen Plan zurückgibt (Liste,
Einzelplan, Anlegen, `archive`, `unarchive`, `start`, `finish-set`, `extend`, `finish-cycle`, `next-cycle`, `swap-colors`, `next`, `attempts`), nimmt wie `stats`
`?utcOffsetMinutes=` — Minuten östlich von UTC (`-getTimezoneOffset()`), auf ±14 h geklemmt
(`WoodpeckerStatsCalculator.ViewerOffset`). Damit zählt **`WoodpeckerPlanDto.todayAttempted`** die gewerteten Versuche des
LAUFENDEN Zyklus seit der lokalen Mitternacht (`LocalDayStartUtc`; eine Zählabfrage in `BuildDtoAsync`, keine Migration);
ohne Angabe gilt der UTC-Tag. Die Oberfläche schickt den Wert bei allen diesen Aufrufen mit (`WoodpeckerService.tz()`,
literal geprüft in `woodpecker.service.spec.ts`). Nur der nachgesendete Versuch der Offline-Warteschlange trägt ihn
nicht — dessen Antwort zeigt niemand an. Am Tag einer Zeitumstellung kann die Grenze um eine Stunde danebenliegen
(gerechnet wird mit dem Abstand von jetzt).

**Tagesziel ohne Statistik-Fenster (0.993.0,** Wunsch 18.11.2026: „oben auch ohne Statistik visualisieren, wenn ich heute
das notwendige Minimum erledigt habe (sowohl im Dashboard als auch wenn ich drinnen bin)“, „grüne Checkmark oder so“):
`woodpeckerDailyGoal(plan)` in `features/woodpecker/woodpecker-stats.util.ts` (rein, getestet), gezeigt vom geteilten
Baustein `features/woodpecker/woodpecker-daily-goal.component` an DREI Stellen — Dashboard-Kachel (eigene Zeile unter
der Frist), Löser-Kopf (am Ende der Zyklus-Zeile, dahinter seit 0.994.0 der Zeitplan) und Statistik-Fenster (Je-Tag-Zeile).

| Größe | Formel |
|---|---|
| Tage bis zur Frist | Kalendertage von heute bis zum Fristtag, beide mitgezählt (≥ 1) = `⌈(Frist − lokale Mitternacht heute) / 24 h⌉`, über Kalendertage gerechnet (`calendarDaysUntil`: eine Zeitumstellung zählt keinen Tag dazu); endet die Frist genau um Mitternacht, zählt ihr Tag nicht |
| **Soll heute** | `⌈(offen jetzt + heute bearbeitet) / Tage bis zur Frist⌉`, offen = `setSize − attempted`. „offen + heute“ ist der Stand von heute früh — das Soll bleibt deshalb über den Tag FEST |
| erreicht | `heute ≥ Soll` (oder nichts mehr offen) → grüner Haken `check_circle` + „Tagesziel erreicht“ + „n von Soll“; sonst leise „Heute: n von Soll“ |
| nur mit Soll | Status `solving`, Zyklus ≥ 2, Frist nicht vorbei. Zyklus 1 (der Satz wächst, kein Soll): nur „Heute: n“. Pause, bereit, abgeschlossen, archiviert, Frist überschritten: nichts |
| „heute“ | `plan.todayAttempted`; im Fenster der `days[]`-Eintrag von `/stats` (derselbe Zeitzonen-Parameter). Fehlt das Feld (älterer Server hinter neuem Frontend): KEINE Anzeige statt „0 von n“ |

**Entscheidung (18.11.2026, löst die Formel aus 0.992.0 ab):** „nötig je Tag = ⌈offen / Resttage⌉“ sank mit jeder gelösten
Aufgabe und konnte nie „erreicht“ sein; das Fenster zeigt seither dasselbe feste Tagessoll wie Kachel und Löser-Kopf —
es gibt nur noch EINE Soll-Zahl.

**Zeitplan — Anteil des Satzes passend zum Tag des Zyklus (0.994.0,** Wunsch 18.11.2026: „neben x pro Tag für fertig auch
noch ein Checkmark, wenn ich % der Gesamtpuzzles passend zum aktuellen Tag hab (und in Statistik oben ausgewiesen: noch
x Puzzle bis z. B. 55 % erfüllt)“): `woodpeckerSchedule(plan)` in `features/woodpecker/woodpecker-stats.util.ts` (rein,
getestet) — NUR im Frontend gerechnet, der Plan liefert seit jeher alles Nötige (`setSize`, `attempted`, `startedAt`,
`deadline` des laufenden Zyklus); keine API-Änderung. Gezeigt vom geteilten Baustein
`features/woodpecker/woodpecker-schedule.component` an denselben drei Stellen wie das Tagesziel, jeweils direkt
dahinter bzw. darunter. Vom Tagesziel unabhängig: das eine fragt „heute genug?“, das andere „insgesamt dort, wo ich
heute stehen soll?“.

| Größe | Formel |
|---|---|
| Tag k | begonnene lokale Kalendertage seit Zyklusbeginn, der Tag des Beginns ist Tag 1 (`calendarDaysSince`), höchstens D |
| Tage D | Kalendertage vom Tag des Beginns bis zum Fristtag, beide mitgezählt (`calendarDaysUntil` ab dem Beginn; endet die Frist genau um Mitternacht, zählt ihr Tag nicht). Dieselbe Zählung wie beim Tagesziel: an jedem Tag vor der Frist gilt `D = k − 1 + Tage bis zur Frist`. Ein Zyklus über 14 × 24 h ab Mitternacht (rückdatierter Beginn) hat 14 Tage, einer ab mittags berührt 15 (erster und letzter Tag sind halbe) |
| **Soll bis Ende heute** | `⌈setSize × k / D⌉`; Soll-Anteil `k / D` (höchstens 1), angezeigt gerundet in Prozentpunkten |
| im Zeitplan | `attempted ≥ Soll` → grüner Haken `check_circle` + „Im Zeitplan“ + Soll-Anteil; sonst neutral „Zeitplan: noch x bis n %“ mit `x = Soll − attempted` |
| aktueller Stand | `attempted / setSize`, gerundet wie der Soll-Anteil (100 % erst, wenn nichts mehr offen ist) — nur im Fenster, nur wenn erreicht: „57 % erreicht (aktuell 61 %)“ |
| letzter Tag / nach der Frist | Soll = der ganze Satz (100 %), „noch x“ = offene Aufgaben; nach der Frist ohne Tagesangabe. Bleibt — anders als das Tagesziel — nach der Frist stehen |
| nur ab Zyklus 2 | Status `solving`, Zyklus ≥ 2. Zyklus 1 (der Satz wächst, es gibt keinen Anteil), Pause, bereit, abgeschlossen, archiviert oder unbrauchbare Daten (Beginn, Frist, Satz): nichts |
| im Fenster | mit dem Stand aus `/stats` (`planWithStats`), wie alle Zahlen der Übersicht |

**Statistik je Zyklus** (`WoodpeckerCycleDto`): `attempted`, `solved`, `timeSeconds` und seit 0.956.0 `hinted` (Versuche
mit mindestens einem Tipp, gelöst oder nicht) und `solvedWithHint` (davon gelöst). **Entscheidung:** gelöst mit Tipp
bleibt GELÖST (zählt in `solved` und in der Quote), wird aber getrennt ausgewiesen — „sauber gelöst“ = `solved −
solvedWithHint`. Gewertet ist wie immer nur der erste Versuch je Aufgabe und Zyklus; ein späterer Versuch mit Tipp ändert
nichts. Versuche von vor 0.956 stehen auf `HintsUsed = 0`. Kurs-Versuche, die in Zyklus 1 übernommen werden, bringen
ihr `CourseAttempt.HintsUsed` mit.

**Statistik auf der Lösen-Seite = Fenster** (0.992.0, Wunsch 18.11.2026: „ganz oben bisherige Zeit, Zeit für
die gleichen Puzzles in den vorherigen Zyklen, bisherige % richtig verglichen mit vorher, Puzzles/Tag nötig (offene
Puzzle / Resttage), Anzahl heute“ + „als modales Overlay, das aktuelle Puzzle währenddessen pausieren“). Vorher
(0.956.0–0.958.1) ein aufklappbarer Block in der Kontext-Karte mit gemerktem Zustand `rh.woodpecker.statsOpen` — beides
entfällt. Die Kontext-Karte hat nur noch den Knopf „Statistik“ (Ausgabe `woodpeckerStats`); der Buch-Löser öffnet
`features/woodpecker/woodpecker-stats-dialog.component` (`BookPuzzleComponent.openWoodpeckerStats`).
Seit 1.099.0 (Wunsch 04.12.2026) auch aus der Übersicht `/woodpecker`: Knopf „Statistik“ je Karte mit Versuchen (aktiv
und im Archiv) öffnet dasselbe Fenster ohne Pause-Hinweis; die Adresse trägt solange `?stats=<planId>`, ein direkter Link
`/woodpecker?stats=<planId>` öffnet es nach dem Laden (fremde/unbekannte Id → Parameter wird entfernt).
Seit 1.125.0 auch aus der Dashboard-Kachel (ohne Adress-Parameter; Code des Fensters lädt erst beim Klick).

**Pause:** solange das Fenster offen ist, steht die Lösezeit der Aufgabe — in der angezeigten Uhr und im gemeldeten
`timeSeconds` (`POST …/attempts`). Technik: `VisibilityStopwatch.hold()/release()` (zählt nur „Tab sichtbar UND nicht
angehalten“), `SolverTimer.pause()/resume()`, `SolverAssistBase.pauseTimer()/resumeTimer()` + `timerPaused`. Der Halt
gehört der Uhr, nicht dem Lauf: lädt hinter dem Fenster die nächste Aufgabe (Auto-Weiter), beginnt deren Uhr angehalten.
Das Brett ist währenddessen unkenntlich (`.board-paused` → Blur) — Pausieren ist keine Gratis-Denkzeit. Mit angehalten
werden der Countdown bis zum Verdecken im Visualisierungsmodus (`VizController.setCountdownPaused`) und der
2-s-Countdown zur nächsten Aufgabe (`SecondsCountdown.paused`): die nächste Aufgabe lädt erst nach dem Schließen.

**Übersicht ganz oben** (`woodpeckerOverview` in `features/woodpecker/woodpecker-stats.util.ts`, rein und getestet;
Quelle `GET …/stats` + Frist aus dem Plan):

| Zeile | Formel |
|---|---|
| Zeit — „Bisher“ | `timeSeconds` des laufenden Zyklus |
| Zeit — „Zyklus k“ (jeder frühere, jüngster zuerst) | `cycles[k].sameAsNow.secondsThen` = dieselben Aufgaben damals (Schnittmenge, siehe unten); Zyklen ohne gemeinsame Aufgabe fehlen |
| Richtig — „Bisher“ / „Zyklus k“ | `solved / attempted` bzw. `sameAsNow.ratePctThen` (Prozentpunkte, `pct`-Pipe) |
| Schnittmenge kleiner als jetzt bearbeitet | zusätzlich ein Satz je Zyklus mit `count`, `secondsNow`, `ratePctNow` — die Jetzt-Werte auf genau diesen Aufgaben, damit nie Gesamtzeit gegen eine Teilmenge steht (normal ist `count` = bearbeitet: der Satz ist ab Zyklus 2 fest) |
| Je Tag (ab Zyklus 2, seit 0.993.0) | das **Tagesziel** (siehe oben, Baustein `app-woodpecker-daily-goal`): „Heute: n von Soll“ bzw. grüner Haken + „Tagesziel erreicht“, dahinter klein die Herleitung „(offen + heute, verteilt auf d Tage)“ bzw. am letzten Tag „(…, heute ist der letzte Tag)“. Bis 0.992.0 stand hier „Nötig je Tag: ⌈offen / Resttage⌉ · Heute: n“. Frist vorbei → „Frist überschritten“ + offen + „Heute: n“ |
| Zeitplan (ab Zyklus 2, seit 0.994.0) | eigene Zeile unter „Je Tag“ (Baustein `app-woodpecker-schedule`, ausführlich): „Zeitplan (Tag k von D): noch x Aufgaben bis n %“ bzw. Haken + „n % erreicht (aktuell m %)“; nach der Frist „Zeitplan: noch x Aufgaben bis 100 %“. Formeln siehe oben |
| Heute | `days[]`-Eintrag mit dem lokalen Datum des Geräts (`attempted`); kein Eintrag = heute noch nichts = 0 |
| Zyklus 1 | kein Soll (der Satz wächst): das bisherige Tempo `attempted / begonnene Kalendertage` + „Heute: n“; keine Vergleichsspalten |

Alle Zahlen des Fensters kommen aus EINEM Serverstand: `planWithStats` legt die Werte des laufenden Zyklus aus `/stats`
über den Plan aus dem Löser (der kann eine Meldung hinterher sein); nur Frist und `availableCount` stammen aus dem Plan.

**Abschnitt „Dieser Zyklus“** (bis 0.992.0 die Zeilen in der Kontext-Karte; `woodpeckerCycleStats`):

| Kennzahl | Formel |
|---|---|
| Gelöst | `solved` von `attempted` (ohne Quote — die steht oben); „ohne Tipp“ = `solved − solvedWithHint`, „mit Tipp“ = `hinted` (beides nur, wenn `hinted > 0`) |
| Ø | `timeSeconds / attempted` (Uhrform `formatSecondsClock`) |
| Restzeit (ab 2) | `offen × Ø` — reine Lösezeit |
| Tempo | `attempted / begonnene lokale Kalendertage seit Zyklusbeginn` (heute zählt ganz; „gerade begonnen“ mit 5 Aufgaben = 5/Tag) |
| voraussichtlich fertig (ab 2) | `jetzt + offen / Tempo` Tage; „rechtzeitig“, wenn ≤ Frist, sonst mit Frist daneben; ohne Versuch keins |
| Zyklus 1 | „bei diesem Tempo ≈ N Aufgaben im Satz bis zur Frist“ = `attempted + Tempo × Resttage (anteilig)`, höchstens `availableCount` |

Der Vorzyklus als eigene Zeile („Zyklus 1: 75 % gelöst, Ø 1:30“) ist entfallen: die Übersicht vergleicht auf denselben
Aufgaben, die Verlaufstabelle zeigt die ganzen Zyklen.

### Ausführliche Statistik (`GET /api/woodpecker/{id}/stats`, 0.957.0)

Wunsch 10.11.: „momentan hast du 1 h für 50 Puzzle gebraucht, die gleichen Puzzle haben letztes Mal 2 h gebraucht“ +
Tipp-Auswertung. Eigener Abruf (NICHT in `BuildDtoAsync`, das bei jedem Versuch und in Liste/Dashboard läuft); fremder Plan
→ 404. `?utcOffsetMinutes=` (Minuten östlich von UTC, ±14 h geklemmt) legt die Tageszeilen fest. Der Dienst
(`WoodpeckerService.GetStatsAsync`) zieht wie `GET` erst nach (Frist, Kurs-Import), lädt dann ALLE Versuche des Plans in
einer Abfrage und die Satz-Ids; gerechnet wird rein und statisch in `Services/Courses/WoodpeckerStatsCalculator.cs`
(Tests mit literalen Zahlen: `WoodpeckerStatsCalculatorTests`, MariaDB: `WoodpeckerSqlTests.Stats_…`). Keine Migration.

| Feld | Formel |
|---|---|
| `cycles[]` | je Zyklus `attempted`, `solved`, `solvedClean` (gelöst ohne Tipp), `hinted`, `timeSeconds`, `ratePct` (Prozentpunkte), `avgSeconds`, `daysUsed` = (Ende bzw. jetzt − Beginn) in Tagen, `hintsTrackedCount` (Versuche ab Tipp-Stichtag) |
| `cycles[k].sameAsNow` (k < N) | **Schnittmenge** über `BookPuzzleId`: Aufgaben, die im laufenden Zyklus N bearbeitet sind UND in k einen Versuch haben — `count`, `secondsNow`/`secondsThen`, `solvedNow`/`solvedThen`, `hintedNow`/`hintedThen`, Quoten, `timeRatio` = secondsNow / secondsThen (0,5 = halbe Zeit), `speedFactor` = secondsThen / secondsNow. Aufgaben nur in einem der beiden zählen nicht |
| `changes` (gegen N−1) | je gemeinsamer Aufgabe: `improved` (damals verfehlt → jetzt gelöst), `worsened`, `bothSolved`, `bothMissed`; `faster`/`slower`/`sameTime`; `muchFaster`/`muchSlower` (≥ 60 s Unterschied); `savedSeconds`/`lostSeconds` (Summen der Differenzen); `bucketsNow`/`bucketsThen` (Zeitstufen auf denselben Aufgaben; seit 1.099.0 nicht mehr angezeigt, siehe `sameBucketsByCycle`) |
| `sameBucketsByCycle[]` (ab Zyklus 2, 1.099.0) | Zeitstufen auf DENSELBEN Aufgaben in JEDEM Zyklus, aufsteigend (der laufende zuletzt). Grundmenge = die im laufenden Zyklus N bearbeiteten Aufgaben; je Zyklus k `fast`/`medium`/`slow` ihrer damaligen Zeiten, `missing` = Aufgaben der Grundmenge ohne Versuch in k (z. B. Zyklus vorzeitig abgeschlossen). Jede Spalte summiert so auf dieselbe Zahl, nichts fällt still heraus. Leer in Zyklus 1 / ohne Versuch in N |
| `forecast` (gegen N−1, ab 10 gemeinsamen Aufgaben) | r = `timeRatio` der Schnittmenge; Rest = Σ über die OFFENEN Aufgaben des Satzes von r × Zeit in N−1 (offen ohne Versuch in N−1: Ø jetzt); gesamt = bisher + Rest (≈ r × Gesamtzeit N−1); `goalReached` = r ≤ 0,5 (Buchziel „halbe Zeit“). Genauer als „offen × Ø“, weil die offenen Aufgaben die schweren sein können |
| `days[]` | laufender Zyklus je lokalem Tag: Aufgaben, gelöst, Zeit |
| `timeBuckets` | laufender Zyklus: schnell < 30 s, mittel 30–120 s, lang > 120 s |
| `hints` | laufender Zyklus, NUR Versuche ab Stichtag (`tracked`; ältere = `untracked`): gelöst mit 0/1/2/3 Tipps, verfehlt ohne/mit Tipp |
| `hintChanges` (gegen N−1) | nur gemeinsame Aufgaben, deren BEIDE Versuche ab Stichtag liegen: `more`/`fewer`/`same` Tipps, `sumNow`/`sumThen` (Summe der Stufen); sonst `null` |
| `slowest[]` | die 10 langsamsten Aufgaben von N (Zeit jetzt + in N−1), nur Bezeichnung (Titel, sonst Kapitel; leer bei Aufgaben aus eigenen Partien des Absenders eines geteilten Satzes) — nie Stellung/Lösung |
| `alwaysMissedCount` / `alwaysMissed[]` | Aufgaben mit Versuchen in ≥ 2 Zyklen, in keinem gelöst (Liste höchstens 10) |

**Tipp-Stichtag** (`hintsTrackedSince`, Konstante `WoodpeckerStatsCalculator.HintsTrackedSince` = 10.11.2026 17:34 UTC,
Prod-Deploy von 0.956.0): `HintsUsed` gibt es erst seitdem; ältere Versuche stehen auf 0, auch die in Zyklus 1 aus
Kurs-Versuchen übernommenen. Sie zählen in keiner Tipp-Auswertung; die Oberfläche sagt „Tipps werden erst seit … gezählt“
und zeigt in der Verlaufstabelle „ohne Tipp“ nur für Zyklen, deren Versuche ALLE Tipp-Daten haben (sonst „–“).

**Entscheidung „Rest ≈“:** die Zeile „Dieser Zyklus“ bleibt bei `offen × Ø`; die genauere Hochrechnung steht im
Abschnitt „Hochrechnung“ mit ihrer Grundlage („aus dem Vergleich mit Zyklus N−1“) — zwei klar benannte Zahlen.

**Oberfläche** (`features/woodpecker/woodpecker-stats-panel.component`, Inhalt des Statistik-Fensters): entsteht mit dem
Fenster, lädt dann sofort und bei einem neuen Planstand (`planId:Zyklus:bearbeitet`) entprellt 800 ms neu. Reihenfolge:
Übersicht (siehe oben) → Dieser Zyklus → Dieselben Aufgaben (gemeinsame Zahl · Anteil der Zeit · Faktor · gelöst
jetzt/damals; die Zeiten und Quoten selbst stehen in der Übersicht) → Wechsel je Aufgabe → Zeitstufen auf denselben
Aufgaben, eine Spalte je Zyklus der Reihe nach (1.099.0, Wunsch 04.12.2026; vorher nur jetzt/Vorzyklus; Zeilenbeschriftung
klebt beim waagerechten Scrollen, Zeile „ohne Versuch“ nur bei Lücken) → Hochrechnung (bleibt bewusst beim Vergleich mit
N−1, die Überschrift nennt den Zyklus) → Tipps → Verlauf (Tabelle je ganzem Zyklus; die Spalte „dieselben wie jetzt“ ist in die Übersicht
gewandert) bzw. in Zyklus 1 „Je Tag“ (jüngste 14) + Zeitstufen → Sorgenkinder (Link „ansehen“ = `/puzzles/book/:id`).
Ohne Versuch im Zyklus: Übersicht (mit „–“, dem Tagesziel „Heute: 0 von Soll“ und dem Zeitplan) + ein Leersatz.

`WoodpeckerPlanDto.status`: `solving` (Zyklus läuft), `break` (Pause bis `nextCycleAt`), `ready`, `completed`, seit 0.958.0
`archived` (geht allem vor; `completedAt` bleibt daneben erhalten) und `archivedAt`.

**Ein Training, Archiv** (0.958.0, Nutzerentscheidung 10.11.: „soll nur ein Woodpecker geben – für einen neuen muss ein
alter archiviert werden“): je Nutzer höchstens EIN nicht archiviertes Training (`WoodpeckerPlans.ArchivedAt IS NULL`) —
egal ob laufend, in Pause, bereit oder abgeschlossen. Erzwungen im `WoodpeckerService`, nicht nur in der Oberfläche:

| Fall | Antwort |
|---|---|
| `POST /api/woodpecker` mit vorhandenem nicht archiviertem Training | 409 `woodpecker_active_exists` |
| dasselbe mit `archiveCurrent: true` | ALLE bisherigen nicht archivierten bekommen `ArchivedAt = jetzt`, das neue wird angelegt — Sperre auf die Nutzerzeile (`SELECT … FOR UPDATE`), Prüfen, Archivieren und Anlegen in EINER Transaktion in der Execution-Strategy |
| `unarchive` neben einem aktiven | 409 `woodpecker_active_exists` |
| `next`, `attempts`, `next-cycle`, `finish-set`, `extend`, `finish-cycle`, `start`, `swap-colors` auf ein archiviertes | 409 `woodpecker_archived` |
| `GET`, Liste, `DELETE`, `archive` auf ein archiviertes | wie bisher |

Ein archiviertes Training ist eingefroren: `RefreshAsync` lässt es aus (keine Frist von Zyklus 1 wird nachgezogen, kein
Kurs-Versuch mehr übernommen). Beim Archivieren wird vorher einmal nachgezogen — eingefroren ist der Stand von da.
Wiederherstellen macht es wieder aktiv; danach gelten die Fristen wie zuvor (eine inzwischen abgelaufene Frist löst
die Frage „verlängern oder abschließen?“ aus, seit 1.007.0). **Altbestand** mit mehreren nicht archivierten je Nutzer (vor 0.958.0
möglich; Prod 10.11.: 3 Pläne bei 3 Nutzern, also keiner) bleibt lauffähig: die Liste zeigt alle, Anlegen ist bis zum
Archivieren gesperrt (der Dialog archiviert alle mit), die Dashboard-Kachel nimmt `activeWoodpeckerPlan`. Die Migration
`WoodpeckerPlanArchivedAt` legt nur die Spalte an und archiviert nichts.

**Dashboard-Kachel** (0.955.0): das Dashboard ruft `GET /api/woodpecker` getrennt vom übrigen Laden ab (nur mit
Menüpunkt `woodpecker`) und zeigt das laufende Training (`activeWoodpeckerPlan` in `woodpecker.service.ts`: nicht
abgeschlossen und nicht archiviert, jüngster Zeitpunkt aus Anlage, Beginn und Ende des aktuellen Zyklus). Seit 0.958.0
startet der Knopf „Zyklus N starten“ im Zustand `ready` den Zyklus direkt (`next-cycle`) und springt in den Löser; ein
409 (Pause läuft doch noch, archiviert) kommt als Snackbar, danach lädt die Kachel die Liste neu (`planChange` ans
Dashboard). Der Plan liegt im Zwischenstand
des Dashboards (`woodpeckerPlan`); ohne laufendes Training bleibt die Kachel unsichtbar. Gestaltung: DESIGN 8.1.

**Client** (`book-woodpecker-mode.ts`): ein Versuch wird je Aufgabe einmal gemeldet; offline oder bei Netz-/408/429/5xx-
Fehler geht der POST in die Offline-Warteschlange (gleicher Body) und gilt weiter als gemeldet — „Nochmal“ oder „Ganze
Partie“ → „Zurück zum Puzzle“ melden nichts mehr. „Weiter“ wartet auf eine laufende Meldung, damit `GET next` nicht vor
dem POST ankommt. Liefert `next` (Zyklus 1: Ausschluss erst über den gespeicherten Versuch) eine Aufgabe, deren Versuch
noch in der Warteschlange liegt, gilt sie als gemeldet (Hinweis „schon gewertet“). Damit „Weiter“ nicht bis zum
nächsten App-Start dieselbe Aufgabe bringt, sendet die Warteschlange online Vorgemerktes selbst nach (5 s, dann 15 s,
60 s; GL-FE1-01).

**Daten** (`Models/WoodpeckerPlan.cs`, `Data/Configurations/WoodpeckerConfigurations.cs`): `WoodpeckerPlans` (UserId
Cascade, `ArchivedAt` seit 0.958.0), `WoodpeckerPlanBooks` (Position), `WoodpeckerCycles` (Number, StartedAt, FinishedAt), `WoodpeckerSetItems`
(Position) und `WoodpeckerAttempts` (Cycle, Solved, TimeSeconds, HintsUsed seit 0.956.0, AttemptedAt). Satz und Versuche tragen `BookId` (Cascade — Kurs löschen nimmt sie mit)
und einen Restrict-FK auf `BookPuzzle`, abgeräumt in `BookPuzzleDependents`. Die Kontolöschung lässt die Pläne stehen
(keine PII, `ProfileServiceTests.DeletionExempt`).

## „✔“-Lösungsende (1.097.4)

Die Woodpecker-Bücher schließen die Lösung in der Hauptlinie mit „✔“ ab; was danach in der importierten Linie steht,
ist die Partiefortsetzung („many ways to win, among them the moves in the game“). Der Buch-Löser
(`features/puzzles/solve-mark.util.ts` → `BasePuzzleSolver.solveEnd`) wertet die Aufgabe deshalb nach dem eigenen Zug
mit Marke als gelöst. Marke = Kommentar zu einem Löserzug, vor dessen erstem „✔“ nur Bewertungszeichen stehen
(„✔ …“, „+- ✔“); „Or 21.Qxd3 Qe1+ ✔“ beschreibt eine Nebenvariante und zählt nicht. Daten bleiben unverändert (kein
Kürzen der Linien).

**Rest der Linie (1.113.0, Wunsch 07.12.2026):** am „✔“ stoppt die Uhr und der Versuch wird einmal gespeichert
(`onSolveMark`; bei über 5 min Lösezeit erst nach der üblichen Nachfrage). Danach fragt der Löser die übrigen Züge weiter
ab (`restPhase`, Zustand bleibt AWAITING/THINKING), mit Kommentaren und Spoilerschutz wie beim Lösen.
- Visualisierung (Stufen 1–4, Trainingsmodus) endet am „✔“: das Brett fährt auf die echte Stellung, verdeckte Figuren
  werden sichtbar, gezogen wird normal (`vizLevel` = wirksame Stufe, im Rest 0). `visualizationMode` bleibt: nächste
  Aufgabe, Zurücksetzen und gemeldete Spielweise richten sich weiter danach.
- Ohne Folgen: ein anderer Zug wird kurz gezeigt und zurückgenommen, Tipps zählen nicht in `hintsUsed`; Mausrutscher, Zurücksetzen und Aufgeben gibt es nicht. Ein anderes Matt
  beendet den Rest.
- „Rest zeigen“ (Karte) = `showRest` (1.123.0): spielt die übrigen Züge ab der erreichten Stelle vor, Tempo und Baustein
  wie „Aufgeben“ (`playReviewFrom`), danach Durchsicht am Linienende, kein Auto-Weiter; ◀ ▶ hält an. „Rest überspringen“
  (Brett-Vollbild) = `skipRest`: kein Abspielen, weiter nach dem Countdown. „Nächstes Puzzle“ = `restNext`,
  ebenso die Leertaste (1.123.0, `AdvanceKey`; einmal je Druck, nicht hinter Dialogen/Menüs, im leeren Feld „Zug eingeben“
  schon; Tagespuzzle und Einzel-Puzzle nicht). Enter bleibt im Rest Knöpfen und Zug-Eingabe. Ein
  Wechsel der Visualisierungsstufe gilt ab der nächsten Aufgabe.
- Zu Ende gespielt: normales Ende (Auto-Weiter bzw. Halt beim Abschlusskommentar). Besteht der Rest nur aus einem
  Gegnerzug, bleibt der Löser stehen, damit der ✔-Kommentar lesbar ist.
- Alle drei Tipps zu einem Zug VOR dem „✔“: am „✔“ als nicht gelöst gewertet, der Rest läuft trotzdem, Ende
  „Correct (kind of)“.

## Mausrutscher verzeiht (1.124.0)

Nur im Woodpecker: „Mausrutscher“ direkt nach dem ersten Fehlzug verwirft den Fehlversuch, die Aufgabe ist wieder
unbelastet (Uhr läuft durch, genommene Tipps bleiben). Dafür hält der Löser die Meldung zurück (`slipHold`), auch wenn die
Bewertung kein „Zurück zur Lösung“ erlaubt. Gemeldet wird sie, mit der Zeit des Fehlzugs, beim Weiterziehen,
„falsch abgebogen“-Tipp, Aufgeben, Zurücksetzen, Verlassen; beim Neuladen/Schließen (`pagehide`) über die
Offline-Warteschlange. Einmal je Plan, Zyklus und Aufgabe, auf dem Gerät gemerkt (`rookhub_woodpecker_slips`), also auch
nach Zurücksetzen oder Neuladen verbraucht. Danach zählt ein Fehlzug normal; verlassen ohne Lösen = kein Versuch.
Der Server ist unbeteiligt: er sieht nur die eine endgültige Meldung.

## „Ab hier gelöst“ (eigener Lösungspunkt, 1.114.0)

Der Nutzer legt je Aufgabe selbst fest, ab welchem Zug sie gelöst ist: **eigene Angabe > „✔“ > ganze Linie**. Ab dem Punkt
gilt dasselbe wie am „✔“ (oben). Tabelle `WoodpeckerSolvePoints` je Nutzer und Aufgabe — gilt in allen seinen Plänen und
Zyklen, nicht im normalen Buch-/Kurs-Löser. `GET next` liefert `solvePoint` (Halbzüge ab Linienbeginn). `LineKey`
(Fingerabdruck aus StartPly, FEN, Zügen): nach einer Änderung der Linie wird die Angabe ignoriert.

- **Bedienung:** Zeile unter der Status-Karte, erst nach der Wertung und nur in der Durchsicht der Lösung. Eigene
  Löserzüge; der letzte heißt „Ganze Linie“ und überstimmt ein „✔“.
- `PUT /api/woodpecker/{planId}/solve-points/{bookPuzzleId}` — `{ moveCount | null, attempt | null }` →
  `{ plan, attemptSolved }`. 404 fremder Plan/Aufgabe/kein Kurszugang, 400 falscher Halbzug, 409 archiviert oder im
  laufenden Zyklus noch nicht versucht.
- **Umwertung:** nur der in diesem Durchgang gemeldete Fehlversuch der offenen Aufgabe. Kam der erste gewertete Fehler
  (auch Aufgeben/Zurücksetzen) NACH dem Punkt, wird der Datensatz auf gelöst gestellt, mit Zeit und Tipps bis zum Punkt;
  alle drei Tipps zu einem Zug davor → bleibt nicht gelöst. Verschieben/Zurücksetzen wertet neu; das ursprüngliche
  Ergebnis steht in `FailedTimeSeconds`/`FailedHintsUsed`. Der Server ändert nur einen Versuch des laufenden Zyklus mit
  den gemeldeten Werten (nicht den eines anderen Geräts); ein von Haus aus gelöster Versuch bleibt gelöst. Statistik,
  Fortschritt, Sorgenkinder und Trainingszeit rechnen live aus `WoodpeckerAttempts` und ziehen mit.
- **Offline:** liegt der Versuch noch in der Warteschlange, geht der Punkt hinter ihm hinein (`enqueueLatest` je Aufgabe).
