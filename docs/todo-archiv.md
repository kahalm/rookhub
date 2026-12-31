# Archiv der Todoliste

Ausgelagert am 2026-12-24 aus `TODO.md`, Stand Version **1.200.3** (Commit 8b080348d). Alle früheren Abschnitte stehen
hier im ursprünglichen Wortlaut, nur neu gruppiert und mit einer Überschriftenebene mehr. Was davon noch offen ist,
steht gekürzt in `TODO.md`; bei Widersprüchen gilt `TODO.md`. Haken und Zahlen im Wortlaut sind vom damaligen Tag.

Inhalt: Einzelheiten zu offenen und erledigten Punkten, dann die Liste der erledigten und hinfälligen Punkte, dann der
alte Wortlaut (A1 bis A66).

## Einzelheiten zu offenen Punkten

<a id="g1"></a>

### G1 · Klickbare Züge in Buch-Kommentaren: Parser-Runde vom 27.12.2026 (1.227.0)

**Bestand**: 172 647 Buch-Aufgaben mit Zügen und Kommentar (Prod, nur gelesen), 467 730 Absätze; Rohdaten und Ergebnisse
in `/srv/media/claude-sessions/kommentar-parser/bestand-2026-12-27/`. Vergleich mit `tools/comment-compare` (README dort).
Jede Regel einzeln an jeder achten Aufgabe (58 474 Absätze) gemessen und an 26 bis 32 zufälligen Änderungen am Brett
geprüft; „passt“ = die gezeigte Stellung hat die Zugnummer aus dem Text.

**Voller Bestand, vorher → nachher** (Endstand mit allen Regeln): 2 085 892 → 2 284 557 klickbare Züge; 230 459 neu, 31 794
weggefallen (2 869 davon passten zur Nummer), 119 137 an einer anderen Stellung (20 897 passen jetzt, 75 nicht mehr; diese
stehen in Büchern, die versetzt zählen). Klickbare Züge mit unpassender Nummer 72 200 → 57 377. Partiezüge der Lösungslinie:
42 047 neu klickbar, 19 525 stehen jetzt in der Linie statt daneben; 1 585 sind jetzt Text, 3 257 stehen daneben.
Rechenzeit des Parsers über den ganzen Bestand rund 10 500 → 3 200 s, also gut dreimal so schnell (Hauptlinie je Kommentar
nur einmal nachgespielt, mögliche Züge je Stellung gemerkt).

Gebaut (Zahlen je Regel aus der Teilmenge, gegen den Stand mit den Regeln davor):

| Regel | neu | weg | andere Stellung | Bemerkung |
|---|---|---|---|---|
| Nummer bindet hinter einer erwähnten Idee | 1 980 | 227 | 2 107 | 33260, 148183, 100671 |
| Zug vor der Aufgabenstellung bleibt Text | 385 | 791 | 87 | die weggefallenen standen fast alle falsch |
| „41…Kg7“, „30 ... g4“, „28. . .Rc5“ | 5 685 | 2 203 | 2 329 | nur in Reichweite der Linie |
| Antwort auf einen genannten Zug ist keine Drohung | 2 151 | 289 | 5 877 | Einleitungen |
| „7 Nc3“ ohne Punkt | 10 130 | 1 281 | 1 885 | nur, wenn der Text Weiß nie mit Punkt zählt |
| Antwort geht nur hinter einem früheren Zug | 2 062 | 0 | 163 | „2.exd5 … 2.e5 … 2...Qxd5“ |
| Nummernsprung gilt statt der Reihenfolge | 155 | 90 | 347 | 118771; 219 passen jetzt |
| „the e4 -square“, „on d2/d7“ | 7 | 34 | 3 | keine Züge mehr, „c5/a5“ bleibt |
| Eigene Zählung des Buchs als Versatz | 1 537 | 30 | 1 683 | 95986, 54043 |
| Klammer nennt den anderen Zug | 600 | 20 | 334 | „Kd8 (leading to … is 2 … Rf7)“ |

**Nachbesserung nach unabhängiger Prüfung.** Der erste Endstand verlor 4 246 Partiezüge der Linie an Text und stellte 4 731
neben die Linie (Kennzahlen `lineLost`/`lineLeft`; die Prüfung zählte 4 357 in 1 963 Absätzen). Dagegen gebaut, gemessen an der
Teilmenge gegen den Endstand ohne die jeweilige Regel und an 22 bis 29 Änderungen je Regel am Brett geprüft:

| Regel | Wirkung |
|---|---|
| Partie hinter der Vorgeschichte („… 4 Ba4 - The game goes on. 4...Nf6 5 0-0“) | 1 451 Züge neu, davon 964 der Linie; 227140, 231533 |
| Partiezug mit Nummer am Satzanfang führt in die Partie zurück („3 Bb5 3 Bc4 is the Italian. 3...Nf6“) | 2 713 an anderer Stellung, 1 782 davon zurück in der Linie; 227637 |
| Antwort ohne Prosa hinter ihrem Zug ist gespielt, die spätere Nummer die Alternative | 4 192 neu (1 563 passen), 1 763 an anderer Stellung |
| Nummer hinter dem Linienende wird bei echter Zugzahl nicht mehr frei gesucht | 1 539 weg (48 passten); 202841, 191231 |
| Buch zählt einen oder mehrere Züge versetzt, belegt durch vier Partiezüge in Folge | voller Bestand: rund 1 000 neu; 231357, 231348 |
| „4 0-0 Nxe4“: die Null der Rochade ist keine Zugnummer | mit der Regel „7 Nc3“ zusammen |

Neue Züge mit unpassender Nummer bei echter Zugzahl der FEN: 337 → 97, dazu rund 430 aus versetzt zählenden Büchern, die
richtig stehen. Die Züge, die weiter neben der Linie stehen, sind in der Stichprobe (40) meist echte Nebenvarianten.

Verworfen:
- Zurück in die Partie auch, wenn der Kommentar die Partie gar nicht erzählt oder „e.g.“ davorsteht: 8 von 14 falsch.
- Freie Suche hinter dem Linienende ganz ohne Ausnahme: „1.…“ bleibt suchbar, weil Lösungen oft ab 1 zählen.
- Zug mit unpassender Buch-Nummer samt Fortsetzung einfach weglassen: 3 545 weg (475 passten). Jetzt beginnt dort ein
  eigener Zweig an seiner Nummer.
- „7 Nc3“ auch hinter einem Buchstaben lesen: aus „Ng3 Nf4+“ wurde „3 Nf4+“. Nur freistehende Zahlen zählen.
- Antwort auf einen früheren Zug ohne Prüfung der Nummer: 181 neue Züge an falscher Stelle, mit Prüfung 7.
- Eigene Zählung auch, wenn dadurch eine Drohung entsteht: Partiezüge wurden als Drohung gezeigt (51665, 8869).

Bekannte Fälle: 14327, 119611, 120030, 80319 stimmten schon; 33260, 100671, 148183, 118771, 95986, 54043 stimmen jetzt.

Offen (selten, nicht gebaut):
- 94486: Plan der anderen Seite ohne Zugnummer („win the a-file with Ra3 or Ra5“).
- Ein Verb vor dem Feld („Reinforcing d4“) wird weiter als Zug gelesen; zu nah an „playing d4“.
- „2 Nf3 (2 f4 …) 2 ... Nc6“: mitten im Satz steht die Antwort hinter der letzten Alternative, wenn sie dort auch geht. Ebenso die Idee,
  dass ein Zweig-Ende nur „wartet“, wenn der nächste Zweig seinen letzten Zug ersetzt. Beides braucht die Klammern des
  Originals wie 98186 und 112971 (E13).
- Eine falsche Seite oder Zugzahl in der Aufgaben-FEN aus E-Books macht richtige Züge zu Text (245002, 212134).

<a id="g9"></a>

### G9 · Große Dateien, OnPush und HTTP-Aufrufe: nur beim Anfassen

- Zeilen am 24.12.2026, Frontend: `ebook-board` 1162, `puzzle-board` 1144, `live-boards` 1074, `book-puzzle` 1065,
  `game-review` 1046, `analysis` 1009, `repertoire-trainer` 999, `endless-puzzle` 954, `games-list` 918, `calculation`
  859, `endless-run.store` 817, `puzzle` 745, `reconstruct-detail` 677.
- Backend: `ClubService` 1018, `BookPuzzleService` 981, `TournamentHistoryService` 967, `EbookService` 959,
  `LeagueClubController` 871, `AnalysisJobService` 705, `WoodpeckerService` 705, `MoveComparisonService` 588.

<a id="m2"></a>

### M2 · Browser-Engine auf Stockfish 19

- Nachgestellt mit `3r3k/pbq1rpp1/1p2pNnp/2p1P2Q/2BP2R1/2P4R/P4PPP/6K1 b`: 19.0.2 bleibt nach Tiefe 15 ohne
  `bestmove`, 18.0.8 liefert nach etwa 1,5 s `b7f3`.
- Das Netz ist viel kleiner (wasm 1,8 statt 7,3 MB); die 44 Elo Zugewinn gelten nur für das volle Stockfish.
- Der Dateiname steht in `package.json`, `angular.json` (Z. 60, 282, 573), `analysis-engine.service.ts` Z. 157,
  `puzzles/stockfish.service.ts` Z. 43, `e2e/offline.spec.ts` Z. 113, `DeploymentConfigTests.cs` Z. 1050 und
  `tools/ui-sweep/stable.test.mjs` Z. 97.

<a id="r2"></a>

### R2 · Unerwartete Chessable-Antworten aus RepCheck prüfen

- **Anti-Crawling**: 403 oder HTML-Sperrseite, 429 nach allen Wiederholungen, Fehlertexte wie „banned“ oder „blocked“,
  plötzlich leere `{}`.
- **Harmlos**: geänderte Feldnamen, eine gesperrte Linie in einem Vorschau-Kurs. Dann
  `repcheck/extension/lib/chessable-crawl.js` erweitern und dem Nutzer grünes Licht geben.
- Gilt nur für die Extension, das Userscript prüft nicht.
- Stand 24.12.2026: 12 Meldungen seit 01.09., in den sechs neuesten nur fehlende Anmeldung und `BOOK_NOT_OWNED`, keine
  Sperre.

## Einzelheiten zu erledigten Punkten

Stand vor dem Bau; was daraus wurde, steht im nächsten Abschnitt.

<a id="k1"></a>

### K1 · Niederländischer Kalender: Spielort übernehmen

- Quelle ist `schaakkalender.nl/events/list.json` (rund 207 Termine). `city` ist oft leer (in der Fixture bei 5 von
  12) und nennt manchmal eine Online-Plattform („Tornelo.com“): leere Orte und Online-Termine auslassen.
- `address` fehlt in der Fixture und ist nur durch den Kommentar in `KnsbCalendarService` belegt: am echten Abruf
  prüfen.
- Vorhandene Orte und Handpins nicht überschreiben; der Test `RunAsync_NeverTouchesAnExistingLocation` bleibt.
- Kontaktdaten weiter nicht lesen.
- Das Enddatum weglassen: Laufende Turniere fehlen in der Datei und sähen für die Verschwunden-Erkennung wie abgesagt
  aus.
- Der Detail-Nachlauf aus dem alten Eintrag (15 s Wartezeit je Seite) entfällt.

<a id="k2"></a>

### K2 · Indien und Russland laufen in die 2000-Zeilen-Grenze

- `DirectoryArtPasses` gibt bei abgeschnittener Liste `null` zurück; `TournamentDirectorySweeps.LastRowCount` zeigt
  die 2000. Dass ganze Turniere fehlen, ist eine Folgerung und nicht nachgezählt.
- Untergrenze der Teilung ist ein Tag, dort weiter als abgeschnitten behandeln. Treffer nach Turniernummer entdoppeln.
  Test mit kleinem `MaxRows`.
- Sobald die Liste vollständig ist, läuft für IND und RUS erstmals die Verschwunden-Erkennung und kann Absagen samt
  Benachrichtigung auslösen.
- Es werden mehr Abrufe je Lauf, der Crawler ist gedrosselt.

<a id="k3"></a>

### K3 · Mehrdeutige Orte, Stufe 1: ein einziger Haufen ist eine Stadt

- Die Bedingung „nicht vor dem Gegentest zu v0.456.5“ ist erfüllt. Gleichnamige Regionszeilen fallen weiter vorher aus
  der Wahl, erst danach wird gehäuft.
- Stichprobe vom 24.12. (129 mehrdeutige Turniere aus GER, POL, BRA, RUS): 58 bilden bei 8 km einen Haufen, 66 bei 10
  km; kein falsches Zusammenlegen. Die 8 km sind die belegte Schwelle.
- Mitziehen: `.claude/rules/turnierverzeichnis.md` („absichtlich noch nicht gebaut“) und `docs/weltweit.md` Z. 89.
- Der Nachlauf auf Prod ist ein eigener Schritt des Betreibers.

<a id="k18"></a>

### K18 · Veraltete Sätze und Verweise in der Doku richtigstellen

- `docs/api/ebooks.md` Z. 76: EPUB und DJVU haben seit 0.770.0 einen Leser; die Download-Karte bleibt für CBZ und
  andere Formate.
- `docs/DESIGN.md` Abschnitt 10: Die Zeilen von `/master-games` sind seit 1.038.0 Kacheln.
- `docs/api/zuege-vergleichen.md`: „Nicht maschinell geprüft“ ist überholt (`MoveComparisonClaims`). Ergänzen: Die
  flache Sicht braucht Stockfish; mit Lc0 als Engine der Vergleiche stimmen Rang, Abstand und die Schwellen
  `BestMoveTry*` nicht.
- `docs/api/turnierverzeichnis-turnierkalender.md`: Es sind vier Turnierart-Durchgänge, nicht zwei. Ergänzen: FIDE
  liefert keine Region, E-Mail-Adressen werden bewusst nicht übernommen.
- `docs/weltweit.md` Z. 87: `cities1000` für 13 Länder ist seit v0.457.0 gebaut (Aserbaidschan hat Postleitzahlen und
  fällt nicht darunter).
- `twa/README.md`: Die Datenschutz-Adresse ist `https://rookhub.org/privacy`.
- Verweise auf `TODO.md`, die auf dieses Archiv zeigen sollten:
  - `docs/turnierquellen.md` Z. 4 und 253 (Kandidatenliste), `docs/weltweit.md` Z. 87 (`cities1000`),
    `docs/oberflaechen.md` Z. 361 (HTTP-Antworten und Änderungserkennung)
  - `docs/konventionen.md` Z. 67 (UI-Review 2026-07-26), `docs/api/anmerkungen-in-mehreren-sprachen.md` Z. 167 (Plan
    Kurs-Kommentare), `docs/api/eigener-engine-broker.md` Z. 91 (Deploy-Schritt NPM)
  - `engine-provider/Dockerfile` Z. 40 (Stellungen prüfen, erledigt), `engine-provider/test/rookhub_broker_e2e.py` Z.
    41 („Eigener Engine-Broker ausrollen“)
  - `Models/GameAnalysis.cs` Z. 79 (Punktepartie), `Services/Puzzles/LeaderboardService.cs` Z. 125 (Hall of Fame),
    `Services/Courses/CourseRepertoireConversionService.cs` Z. 85, `RepertoireControllerTests.cs` Z. 569 und
    `repertoire-list.component.spec.ts` Z. 64 (Fund vom 2026-09-05)
  - `tournament-history.component.ts` Z. 79 und `tournament-directory.component.ts` Z. 61 (HTTP-Antworten),
    `help-hint.component.ts` Z. 16 und `puzzle-action-bar.component.ts` Z. 20 („Überladung“)

## Erledigt oder hinfällig (geprüft 2026-12-24)

- [x] **B7 · Engine-Broker über `rookhub.org` freigeben** — 31.12.2026: beide Host-Wachen in NPMs `custom/server_proxy.conf`
  ergänzt und neu geladen, Probe 401.

Mit dem Beleg der Prüfung. Die Kennung (A1 bis A66) verweist auf den alten Wortlaut weiter unten, B, G, K und so weiter
auf `TODO.md`. Zeilennummern an Dateien gelten für den Quelltext vom 24.12.2026. Zeilennummern im alten Wortlaut selbst,
etwa „s. Z. 161“, meinen Dateien in ihrem damaligen Stand und sind nicht nachgeführt.

**Umgesetzt mit 1.201.0 (2026-12-24)**

Kleine klare Punkte aus Abschnitt 1. Rest und Nachmessung stehen als eigene Punkte in `TODO.md` (in Klammern).

- **K1 Niederländischer Kalender: Spielort**: Crawler liefert `city`/`address`, `KnsbDirectorySweepService` verortet. Probe
  über 206 Termine: 120 Pins, 52 mehrdeutig, 34 ohne Treffer. Wirkt auf Prod erst nach beiden Tags (B3).
- **K2 Indien und Russland an der 2000-Zeilen-Grenze**: `DirectorySearchWindows` halbiert das Datumsfenster, höchstens
  32 Abrufe je Liste. Gemessen auf Prod am 2026-12-26 (M12, erledigt; auf Dev ist der Nachtlauf abgeschaltet): am 25.12.
  je 11 Abrufe, IND 2 929 und RUS 3 358 Zeilen, nichts abgeschnitten, 0 Absagen, 136 Einträge einmal nicht geliefert.
  Stichprobe von 20 davon: alle bei chess-results gelöscht. Beide Länder laufen in der Rotation, etwa einmal je Woche.
- **K3 Mehrdeutige Orte, Stufe 1**: ein einziger Haufen bei 8 km = Pin, Bestand noch nicht nachgelaufen (M13, Stufe 2: M1).
- **K5 Crawler-VPN-Wechsel**: 1 s Leerlaufzeit und eine Wiederholung wie piratechess 52bc403 (M14).
- **K6 PGN-Größengrenze der Partie-Analyse**: 1 Million Zeichen, geprüft vor dem Parsen (`GameAnalysisIntakeLimitTests`).
- **K7 CSP**: `base-uri`, `form-action`, `frame-ancestors` in `nginx.conf` (M16, erledigt am 2026-12-26: PDF- und EPUB-Bücher auf Dev in Chromium 161 und 111 geöffnet, keine CSP-Meldung).
- **K8 Repertoire-Fortschritt je Kapitel**: `POST /api/repertoires/{id}/training/reset-lines`, Texte in 25 Sprachen.
- **K9 Leeres Chessable-Repertoire**, **K10 ClubHub-Menüpunkt**, **K11 Ausblenden eines Fehlers meldet Fehlschlag**.
- **K12 Abzugsangriff und verlorene Figur auch in der Widerlegung**: nur im Prompt für Claude (M15).
- **K13 Spielweise-Dialog nach „Zurück“**: Wochenpost, Kurse, Puzzles und Endless; ohne Wahl geschlossen wird nichts
  gemerkt. Verwandter Rest in Endless: K39.
- **K14 und K15 Tastaturziele**: Rekonstruktion, Analyseaufträge, Endlos-Verlauf; Mannschafts- und Vereinsnamen der
  Turniertabellen (Spielernamen waren schon Knöpfe).
- **K16 und K31 UI-Sweep**: Trefferflächen der Kacheln, seltene Zustände, frühere Vorbereitungen. Dabei gefunden: K36, K37.
- **K17 Service-Worker-Notfall**: steht in `docs/ops-haertung.md`. **K18 Überholte Doku-Sätze** richtiggestellt.
- **K19 Gleichzeitige Erstimporte**, **K20 eigene Ausnahme für die fehlende Hintergrund-Engine**, **K22 Backslash im
  Themenfilter** (Integrationstest gegen MariaDB).
- **K21 Beenden wartet auf Analyseläufe**: 2 s, zusammen mit den Warteschlangen höchstens 8 s (B23).
- **K23 Fehlerblock der Turnierseite**, **K24 „Link teilen“ gesperrt** (Altfehler daneben: K40), **K25 Schriften mit
  Hash**, **K26 og-Tags für LeagueHub und ClubHub** (Bild: K41), **K27 Link-Vorschau einer Partie englisch**.
- **K28 Kommentar zur Ausgangsstellung**, **K29 Hinweis zu Analyseaufträgen**, **K30 Kommentar an der Kalkulationsseite**.
- **K32 Testpakete**: xUnit-Runner 3.1.5, Test-SDK 18.13.0, coverlet 10.1.1 in drei Repos.
- **K33 Laptop-Worker: entartete Rechtecke**: `work()` wie `cut.py` (B22, Rest K42).
- **K34 Brasilien (cbx.org.br)**: Urteil in `docs/turnierquellen.md`; offen ist der Vorlauf, Mitte Januar 2027 nachmessen.
- **K35 Zurückgestellte Partie-Analysen auf Dev** (hinfällig): 45 Analysen, alle fertig, keine zurückgestellt.

**Erledigt am 2026-12-27 (1.220.1 bis 1.220.3)**

- **K36 Turnierkarte: Popup mit mehreren Turnieren**: behoben schon mit 1.212.0 (`stopPropagation` am Popup-Knoten, Farben
  aus dem Thema). Nachgeprüft auf Dev, hell und dunkel, 390 und 1366 px; neuer Sweep-Zustand `karte-popup-zurueck`.
- **K37 `my-videos` im Routenkatalog**: behoben schon mit 1.212.0, Endspieltrainer ist ebenfalls eingetragen.
- **K38 Pakete mit gemeldeten Schwachstellen**: behoben mit 1.213.0 (MailKit 5.2.0, `Microsoft.Bcl.Cryptography` 10.0.16). `dotnet
  list package --vulnerable --include-transitive` meldet für alle sechs .NET-Projekte nichts, für den Stand davor drei Einträge.
- **K39 Endless nach dem Verlassen**: `EndlessRunStore.leave()`.
- **K40 LeagueHub: Teilen-Link der alten Begegnung**: Vergleich von Turnier, Runde und Mannschaft vor dem Übernehmen.
- **K41 Vorschaubilder**: `design/og-leaguehub.html`, `design/og-clubhub.html`, `tools/ui-sweep/og-hubs.mjs`.
- **K42 Entartete Rechtecke**: `worker/worker.py` und `fs/prep.py` in `~/claude/ebook-board-training`, Kopien
  `*.bak-20261227` daneben. Auf den Laptop muss die Datei noch (B22).
- **G7 SkiaSharp 4 und Svg.Skia 6**: mit 1.213.0.
- **B2 Hintergrundjobs auf Prod**: `BackgroundJobs.Paused` steht seit 2026-12-24 02:03 UTC auf `false`.
- **E57 Fünf beschädigte PDFs** (1929, 4416, 4726, 5261, 6503): am 2026-12-24 getauscht, Prüfsummen auf Prod gleich den
  reparierten Fassungen. Übersetzt werden sie trotzdem nicht: es sind Scans fast ohne Text.

**Analyse, Partien und Fehler-Erklärungen**

- **Analyseräume: Chat** (hinfällig, A1): docs/api/analyseraeume.md Z. 285: „der User will ihn vorerst nicht
  (2026-12-01)“; Entscheidung ist gefallen und dort festgehalten.
- **Live-Bretter: Raum-Knopf nur im Vollbild** (erledigt, A1): Commit 110538aae (1.103.0); docs/api/analyseraeume.md
  Z. 168: „Symbolknopf im Kartenkopf, seit 1.103.0 auch außerhalb des Vollbilds“. Einzige Ausnahme sind von Hand
  hinzugefügte Bretter mit ✕.
- **Raum: „Als Analyse speichern“ für Gäste ohne Konto** (hinfällig, A1): analysis-room.component.html Z. 221 zeigt
  den Knopf nur bei auth.isLoggedIn; der Analyse-Verlauf hängt am Konto (docs/api/analyseraeume.md Z. 294). Gäste
  können das PGN herunterladen.
- **Raum: Nachweis des Teilnehmer-Tokens in der Stromadresse** (hinfällig, A1): docs/api/analyseraeume.md Z. 107: der
  Nachweis taugt nur zum Beitreten unter der eigenen Kennung. Phase 3 (c5a5a325f, 1.085.0) ist vom 01.12.; die
  Übergangsregel galt nur für Räume aus Phase 2 bei der ersten Benutzung danach.
- **Partie 251, 20...dxc3: Erklärung am echten Modell ansehen** (erledigt, A2): Prod, Vergleich 2727 (Halbzug 39,
  claude-fable-5-1, 15.11.): „Auch 21.Rxe4 geht nicht: 21...dxc3 … 22.bxc3 Qxa3“ steht vor der Linie mit 21.Bf1; zwei
  Zeilen Kind 4 sind vorhanden. Die Wortgrenze ist seit 0.999.6 ohnehin 150.
- **Stellungsbehauptungen maschinell prüfen** (erledigt, A3): Services/Engines/MoveComparisonClaims.cs prüft
  „ungedeckt“ (1.000.1), „nur von X gedeckt“ (1.001.1) und Bauernbehauptungen am Brett und fragt bei Fehlern neu an;
  aufgerufen in ClubFableExplanations.cs Z. 254–259. Nicht geprüft …
- **Buchbeispiele: Problemkompositionen zu oft vorn?** (hinfällig, A4): Die Übersicht mit Buchkarten entfiel mit
  0.973.0 (0bc8f651e), ein Beispiel ohne bestätigte Lösung zählt seit 0.976.0 nicht mehr zu den sechs.
- **Strenge Mattbild-Signatur sehr fein** (hinfällig, A4): Die Beobachtung stimmt: auf Prod 37 095 strenge Signaturen
  auf 73 092 Mattbild-Zeilen, bei 2 403 Familien. Seit 0.976.0 wird aber mit Familie und Thema auf sechs aufgefüllt,
  und die Stufe wird seit 0.973.0 nicht mehr angezeigt.
- **Formular-Leser: d/e verwechselbar, Engine als Gleichstands-Entscheider** (erledigt, A5): Abschnitt selbst als
  erledigt markiert (0.937.0); die Aufzählung darunter ist nur der ursprüngliche Anlass.
- **Schritt 2: Provider testweise gegen Dev, 12-Engine-Messung wiederholen** (hinfällig, A6): Einen Beleg für die
  Dev-Messung habe ich nicht gefunden, sie ist aber durch den Echtbetrieb überholt: 16 direkte Engines rechnen auf
  Prod, je 4 500 bis 10 900 fertige Läufe zwischen 20. und 22.12.2026.
- **Schritt 3a: Tag, zweiter direkter Dienst neben dem Lichess-Dienst, Hintergrund-Liste umstellen** (erledigt, A6):
  Container rookhub-engine-provider-direkt läuft (Stack /opt/stacks/rookhub-schach-engine, .env.direkt mit
  ROOKHUB_URL, 1 Live + 4 Hintergrund). LichessEngineCredentials.BackgroundEngineIds auf Prod: 16 rhe_, 0 eei_.
- **Schritt 4: Lichess-Registrierungen und Lichess-Token bleiben liegen** (hinfällig, A6): Reine Festlegung, keine
  Aufgabe. Auf Prod ist der Lichess-Token beim Konto noch hinterlegt.
- **Sprachmodell auf dem DGX Spark: Nr. 1 Tipps und Übersetzung über TextLlm, Wirkung auf Prod** (erledigt, A7):
  Laufende Container rookhub-api und rookhub-api-dev haben TextLlm__BaseUrl=https://spark.cp-austria.at/v1; auf Prod
  liefen darüber zuletzt am 22.12.2026 Kurs-Übersetzungen.
- **Roast my game: Posten in Discord über den Bot-Webhook** (hinfällig, A7): Im Punkt selbst als bewusst nicht gebaut
  vermerkt; geteilt wird über Kopieren bzw. das Teilen-Blatt (0.535.0).
- **Nr. 9 Semantische Suche: Embedding-Modell starten, EMBEDDING_* in den Stack, embed-Lauf** (erledigt, A7): Prod-
  und Dev-API laufen mit Embedding__Model=qwen3-embedding-4b.
- **Lochfinder: LICHESS_EXPLORER_LOCAL_URL auf Prod und Dev eintragen** (erledigt, A8): Beide laufenden Container
  (rookhub-api, rookhub-api-dev) haben LichessExplorer__LocalUrl=http://rookhub-explorer:9002/; der Container
  rookhub-explorer ist healthy.
- **Partie rekonstruieren: Hauptteil der Lückensuche** (erledigt, A9): Services/Games/GapSolver.cs und
  GapSearchGate.cs, Doku docs/api/partie-rekonstruieren.md.

**Kurse, Puzzles, Training und Kommentare**

- **Tagesreihe 60 Sekunden zwischengespeichert** (hinfällig, A13): TrainingGoalService.cs Z. 129–141: bewusst so und
  kommentiert; InvalidateDailySeries verwirft den Zwischenspeicher bei eigenen Einträgen.
- **Woodpecker-Löser: „noch 0 Tage“ statt „Frist überschritten“** (erledigt, A14): Commit f452d892c (1.072.1):
  book-context-card.component.html Z. 39–40 zeigt woodpecker.overdue mit Klasse wp-overdue; Test in
  book-context-card.component.spec.ts Z. 99–103.
- **Kommentar-Züge: verwürfelte Schachtelung (98186)** (hinfällig, A15): Laut TODO ohne die Klammern des Originals
  nicht lösbar; der Import legt die Varianten weiter als Text in den Kommentar (PgnImportService.cs Z. 151–153,
  foldAllVariations).
- **Zählfehler der Autoren (17585–17588, 33244 …)** (hinfällig, A15): Laut TODO selbst kein Parser-Thema.
- **Plan Kurs-Kommentare mehrsprachig: Gesamtabschnitt (Stufen A, B, C)** (erledigt, A16): Stufen A/B/C laut Abschnitt
  in 0.547.0 bis 0.549.0 gebaut; CourseTranslationJobService/-Worker, CourseTranslationsComponent und
  CourseTranslateMenuComponent liegen im Quelltext.
- **Reste für Stufe B und C aus Stufe A (Aufträge, Worker, Sperrzeiten, comment-language, 25er-Liste, Konto löschen,
  ChapterName)** (erledigt, A16): Die Abschnitte „Stand (Stufe B)“ und „Stand (Stufe C)“ in A16 führen alles als
  gebaut. PUT comment-language: CourseTranslationController.cs:81; Sprachliste CourseTranslationLanguages; Doku
  docs/api/kurse.md:47-48.
- **Bewusst Original: Tagespuzzle, Wochenpost, Favoriten- und Verlaufslisten, Aufgabenblätter, Linienliste**
  (hinfällig, A16): Im Abschnitt selbst als bewusste Abgrenzung festgehalten, kein offener Auftrag; dasselbe gilt für
  Repertoires.
- **Keine Oberfläche für PUT comment-language und die Admin-Liste der Übersetzungsaufträge** (hinfällig, A16): Laut
  Plan bewusst nur API; im Frontend ruft nichts comment-language auf.
- **Vorrang der Kursaufträge vor dem Bibliothekslauf in .jobs/spark-uebersetzung.sh** (erledigt, A16): Funktion
  offene_kursauftraege in /home/kahalm/claude/rookhubstack/.jobs/spark-uebersetzung.sh (Z. 58 und 111).
- **Vorrang vor dem Bibliothekslauf (Plan-Abschnitt 6, außerhalb des Repos)** (erledigt, A16): Wie im
  vorigen Eintrag: Die Abfrage ist im Skript eingebaut, das Skript seit 07.10.2026 abgeschaltet.
- **Prod-.env COURSE_TRANSLATION_AUTO_LANGUAGES=de,en und Anpassung der Schaltuhr** (erledigt, A16): Laufender
  Container rookhub-api hat CourseTranslation__AutoLanguages=de,en; Prod zählt 1 491 fertige Automatik-Aufträge (de 1
  372, en 119), der letzte vom 22.12.2026 16:36 UTC.
- **Teil-Import lädt das ganze Roh-PGN** (erledigt, A17): Abschnitt trägt
  [x], laut Text erledigt am 09.11.2026 in 0.937.0 samt Tests (BookSourceIncludeGuardTests, BookSourceTests); von mir
  nicht im Code nachgeprüft.
- **Kurs-Cache bei piratechess wird beim laufenden Browser-Import nicht mehr geschrieben** (hinfällig, A18):
  piratechess_docker f94f75f (30.09.2026, A3-002): Der Kurs-Cache aus Browser-Uploads steht hinter
  Chessable:BrowserCourseCacheEnabled, Vorgabe false (docker-compose.yml:94, BrowserCourseParseService.cs:33 und
  144-147).
- **Kommentare mehrsprachig: Knopf 'uebersetzen lassen' in der Oberflaeche** (hinfällig, A20): Prod-Abfrage 24.12.2026
  (LibraryGames/CommentSets): 94 898 kommentierte Partien, 40 627 davon ohne bestimmbare Sprache ('und').
- **Anthropic:ApiKey steht im RookHub-Stack noch nicht** (erledigt, A20): docker exec rookhub-api printenv (nur Namen
  ausgegeben): Anthropic__ApiKey, Anthropic__ApiKey2, TextLlm__BaseUrl und TextLlm__ApiKey sind auf Prod gesetzt.
- **Kalkulations-Serie: Mail-Kanal** (hinfällig, A22): CalcSeriesAnnounceService.cs:15-16 lässt Mail bewusst weg, weil
  ein Abmeldemodell fehlt. Auf Prod gibt es keinen einzigen Verteiler-Eintrag.

**Oberfläche und Frontend**

- **Bewusst keine Kachel** (hinfällig, A23): Laut TODO selbst in DESIGN.md Abschnitt 10 festgehalten. Inzwischen haben
  guess-list und master-games ebenfalls rh-tile-target (rg-Treffer), die Aufzählung ist also teilweise veraltet.
- **Link-Vorschau: Vereinspartie über Liga-Link** (erledigt, A24): docs/api/link-vorschau.md:
  /s/{token}/club-games/{id} seit 2026-11-22 als Partiekarte (scgame), gelesen über den Dienst LeagueShareClubGames;
  Commit ce116be82 (1.005.0).
- **Link-Vorschau: öffentliche Kurse /{slug}** (erledigt, A24): docs/api/link-vorschau.md: seit 2026-11-22 Karte
  „Chess course“; nginx.conf:149/156 schickt nur Vorschau-Abrufer an den Renderer.
- **Prosa-Rest: langer Hilfetext gehört in einen Dialog** (erledigt, A25): Commit 35241a9ef (1.192.0): lange
  Hilfetexte im Dialog; laut Überschrift ab 280 Zeichen, DESIGN 5.11.
- **Kurs-Kapitelzeile mit echten Daten gegensehen** (hinfällig, A26): Die Zeile wurde seither umgebaut
  (chapter-row.component.ts/.html); a977bc367 und 9b1d8043b (1.200.1/1.200.2) prüfen Kurse laut Commit-Text im
  Browser.
- **HTTP-Antworten lösen keine Änderungserkennung aus** (erledigt, A27): a542697b4 (2026-09-07, v0.435.0):
  core/render-after-http.interceptor.ts zeichnet nach jeder Antwort einmal neu und hängt über core/http-chain.ts in
  der HTTP-Kette aller Oberflächen.
- **Nächster Schritt: Anzeigezustände auf Signale umstellen** (hinfällig, A27): Die zentrale Lösung aus v0.435.0
  ersetzt den geplanten Durchgang; TournamentDirectoryComponent nutzt für Ladezustände bereits Signale
  (tournament-directory.component.ts:112, 118, 201).

**Spielervorbereitung, LeagueHub und ClubHub**

- **ClubHub: Rolle „Trainer“ mit club.trainer anlegen und zuteilen** (erledigt, A29): Prod-Abfrage: Rolle „Trainer“
  hat ein club.*-Recht; ClubGroupTrainers enthält rund 2 Einträge (Schätzwert). Wem die Rolle zugeteilt ist, wurde
  nicht abgefragt.
- **ClubHub: Porträts in der Anwesenheitstabelle der Gruppenseite** (hinfällig, A29): Steht im TODO selbst als „nicht
  gewünscht“; die Porträts in der Abhak-Liste sind seit 0.641.0 fertig.

**Turnierverzeichnis und Turnierquellen**

- **FIDE: vor dem Bau pruefen, ob 'Tournament system' Mannschaftsereignisse kennzeichnet** (erledigt, A31): Im
  Erledigt-Block von A31 beantwortet: Kind = Team nur bei 'Team ...' im System; 'sonst Einzel' bewusst nicht
  umgesetzt, weil FIDE die Olympiade 'Other' und die Team-Blitz-WM 'Round-Robin' nennt.
- **FIDE: wer gilt bei Widerspruch, wenn ein Turnier auf beiden Quellen steht** (erledigt, A31): A31
  nennt die Regel als umgesetzt in 0.937.0 (Kommentar und Test): chess-results fuer Termin und Ort, FIDE fuer die
  Bedenkzeit-Beschreibung.
- **FIDE-Reste (1) bis (3): Einzel/Mannschaft meist unbekannt, keine Region, E-Mail nicht uebernommen** (erledigt,
  A31): A31 haelt alle drei als bewusst entschieden bzw. von FIDE nicht lieferbar fest. Es bleibt keine
  Arbeit offen.
- **FIDE-Rest (4): Crawler vor oder mit der API ausrollen** (erledigt, A31): Crawler-Commit 791a77f ist als v0.938.1
  getaggt (09.11.2026), inzwischen gibt es v1.161.0; der Prod-Container rookhub-crawler stammt vom 22.12.2026.
  Prod-Abfrage: 220 FIDE-Eintraege stehen auf Fassung 2, und schon der erste …
- **FIDE-Rest (5): fide-event.json ergaenzen und FideDetailAwaitingCrawlerTag leeren** (erledigt, A31):
  tests/RookHub.Api.Tests/Fixtures/CrawlerContract/fide-event.json:13-14 enthaelt organizers und chiefArbiter.
  tests/RookHub.Api.Tests/Tournaments/CrawlerContractTests.cs:233: FideDetailAwaitingCrawlerTag =
  [] mit Vermerk 'leer seit …
- **Rest im erledigten PLZ-Abschnitt: vier Länder, die sich nicht bewegten** (erledigt, A32): Ukraine und Deutschland
  (Umschrift): Spalte NameTranscribed, 0.456.0. Griechenland: ohne PLZ-Datensatz, seit v0.457.0 (5c4eee239) über
  cities1000; Prod-Lexikon hat 1 135 griechische Orte. Niederlande: weiter offen als K1 (A42).
- **GeoNames führt Großstädte unter dem englischen Namen** (erledigt, A37): Commit b8bbc5817 (v0.457.1):
  GazetteerImportService.PlaceAliases mit 14 gemessenen Paaren; Wirkung CZE +30, GRE +5, IRI +3
  (docs/turnierquellen.md, 'Exonyme und die Zwei-Durchgang-Regel').
- **cities1000 nur für Länder ohne Postleitzahlen** (erledigt, A38): Commit 5c4eee239 (v0.457.0): DenseCityCountries
  mit 13 Ländern, Tests in GazetteerDenseCitiesTests. Auf Prod wirksam: AM 455, MN 331, GE 175, KZ 344, IL 433, KG 108
  Orte, also genau die Zahlen der TODO-Tabelle.
- **Katalonien kennt sein Land nicht (CAT)** (erledigt, A39): FideCountryCodes.cs enthält
  ["CAT"] = "ES" seit 5c4eee239 (v0.457.0), samt Vorzug von ESP beim Rückweg und Test in GazetteerDenseCitiesTests.
  ACC bleibt bewusst ohne Land.
- **Kind ist im ganzen Bestand Unknown** (erledigt, A44): Prod, laufende und künftige Turniere: 2 423 Einzel, 459
  Mannschaft, 2 212 unbekannt. 1 621 der unbekannten haben keine chess-results-Nummer, stammen also aus Zusatzquellen.
- **Live-Übertragungen: Lichess und chess.com** (erledigt, A47): LiveBoardsController (Lichess- und
  chess.com-Übertragungen, Verknüpfung von Hand), Tabelle TournamentBroadcastLinks auf Prod, docs/api/live-bretter.md.
- **E-Books: EPUB-Leser und DJVU-Umwandlung** (erledigt, A48): fc4ecbd58 (2026-10-14, v0.770.0): EPUB-Leser, DJVU nach
  PDF. epubjs steht in package.json:39, epub-viewer.component.ts existiert; die DJVU-Lesefassung wurde in 4c540b0ea
  (0.837.5) verkleinert.

**Codereviews, Security-Reviews und Audits**

- **GL-FE1-01: online vorgemerkte Versuche mit Backoff nachsenden** (erledigt, A49): Commit 8636542f4 (0.941.2);
  offline-queue.service.ts:42/107 mit Test
- **GL-FE2-02: EPUB-Ausweis im Abruf-Wrapper erneuern** (erledigt, A49): Commit 384ccef93 (0.941.2);
  epub-viewer.component.ts:32/476, docs/api/ebooks.md:867
- **GF-R3/GF-R4: Warteschlange mit Sendezeitpunkt, dauerhafte 4xx nicht einreihen** (erledigt, A49): Commits 9a0fbec80
  (GF-R3) und 8fcbaeb80 (GF-R4), 0.941.2; docs/api/endless-puzzle-sync.md, Abschnitt Spielstand offline
- **GL-BE3-01: vorübergehender DB-Fehler gilt nicht mehr als „ohne Klassen“** (erledigt, A49): Commit 720cc0ca5
  (0.941.1); MoveClassHarvestWorker.cs:104, GameMoveClassesTests.cs:129
- **GA-04: Pseudo-Flaggen in der Prüfliste eines Kontovorschlags** (erledigt, A49): Commit 124f40e59 (0.941.1);
  LeagueAccountChecks.cs:356 mit Test
- **GA-05: Claim-Lauf bricht nach erschöpftem Kontingent ab** (erledigt, A49): Commit ca235ad45 (0.941.1);
  ChessableReviewLineService.cs:275 mit Test
- **GA-06: WhereNotIgnored ohne OR umformen, EXPLAIN** (erledigt, A49): Commit 5b5b725d4: zwei getrennte NOT EXISTS
  (DirectoryIgnores.cs), Test DirectorySqlTranslationTests.cs:137. Das EXPLAIN steht laut Commit aus; auf Prod meldet
  information_schema für TournamentDirectoryIgnores 0 Zeilen …
- **GA-07: Wettlauf beim Ersetzen eines abgelaufenen Teilen-Links** (erledigt, A49): Commit a2954b256 (0.941.1);
  LeagueService.cs:455, LeagueEngineTests.cs:431
- **Z1-002/Z1-003: Kommentare und cref nach den Zerlegungen** (erledigt, A49): Z1-002: Commit 74abb5d0d. Z1-003: alle
  Fundstellen im Quelltext zeigen auf MoveComparisonBoard.ReplyTransfers (Models/MoveComparison.cs:65,
  MoveComparisonSteps.cs:87, docs/api/zuege-vergleichen.md:68).
- **G1-003: CurrentVersion 9 löst einmalige Neusuche aus** (erledigt, A49): Prod-Abfrage auf LeagueAccountScans: 2111
  Zeilen mit Version 9, gescannt 10.11. bis 12.12.; nur 21 ältere Zeilen (Version 0, 7, 8). LeagueAccountFinder.cs:39
  steht weiter auf 9.
- **R4-019: Aufbewahrung ChessableActivities** (erledigt, A49): docs/api/speicherdauer.md:50: bis zur Kontolöschung,
  Zuwachs je Tag gedeckelt (TrainingCaps); ExtensionController.cs:159 mit Drossel. Prod: 8268 Zeilen, rund 1,7 MB.
- **S5-005/G4-002: LLM_SAMPLE_FIELD=message auf Prod** (erledigt, A49): /opt/stacks/log-watcher-schach/.env:83 enthält
  LLM_SAMPLE_FIELD=message; der Watcher läuft als v0.26.0, G4-002 ist seit v0.25.2 drin.
- **G1-009: EXPLAIN nach dem neuen Index auf Prod wiederholen** (erledigt, A49): EXPLAIN auf Prod (PostalCode LIKE
  '60%' ORDER BY PostalCode, Name): Index IX_GeoPlaces_PostalCode_Name, type range, kein filesort. Der Teil apply.sh
  ist derselbe wie bei S2-012 und weiter offen (B5).
- **piratechess: gecachter Kurs ohne Besitzprüfung** (hinfällig, A50): Im TODO am 09.08.2026 ausdrücklich entschieden:
  bewusst nicht umgesetzt, weil es das Admin-Laden im Namen eines Nutzers bricht.
- **Security-Infos: RememberedPositions.SourceUrl ohne Prüfung** (erledigt, A50):
  RememberedPositionService.SafeSourceUrl lässt nur http(s) und App-Pfade zu, beim Speichern und beim Ausliefern
  (F4-014).
- **Rest: reconstruct-detail kennt Ergebnis 1/2 nicht (N11-004)** (erledigt, A51): Commit 30732678b;
  src/frontend/app/src/app/features/reconstruct/reconstruct-moves.util.ts Z. 25 RESULT_TOKENS enthält 1/2, Spec Z. 34
  deckt es ab.
- **Zerlegungs-Welle, Teil Schichten: core/shared importieren features** (erledigt, A51): Commits 4a3946c26,
  344d3b764, dd6079af6, dd959fa7c, 5f4bd0d5f (25.10.). core/ hat nur noch die bewussten dynamischen import() in
  core/login-follow-up.service.ts; shared/no-feature-imports.spec.ts hat statt 6 noch 1 begründete …
- **Zerlegungs-Welle, Teil visuelle Prüfliste Endless-Run-Store (0.838.4)** (hinfällig, A51): Die Liste
  zum Stand 0.838.4 ist gegenstandslos; dass sie je abgehakt wurde, ist nicht belegt. Der UI-Sweep prüft Endless heute
  gestartet, erweitert, auf Zeit und mit Hilfe (tools/ui-sweep/states.mjs Z. 155-162 und 429), die Browser-Tests in
  e2e/puzzles.spec.ts, puzzle-moves.spec.ts und offline.spec.ts.
- **Phantom-Karten aus der Zeit vor v0.394.0 aufräumen** (hinfällig, A52): A52 hält selbst fest, dass
  das Aufräumen nicht vorgesehen ist, weil der Trainer die Karten nicht zeigt.
- **BookPuzzleComponent in Modus-Strategien zerlegen** (erledigt, A53): Commit 9864d9033 (25.10., Zerlegung Z18), dazu
  d13995fe9 und 883e8053c.
- **PuzzleService.GetRandomAsync (themesAny): Verteilung** (erledigt, A53): Commit 114ab2c57 (17.11., 0.989.5):
  PuzzleRandomPicker zieht zuerst über eine zufällige Puzzle-Id, also nahezu gleichverteilt über die Puzzles, begrenzt
  auf 4096 Zeilen.
- **Append-Sperre prozesslokal, mehrere API-Instanzen** (hinfällig, A53): Es läuft je Umgebung nur eine API-Instanz;
  eine zweite gegen dieselbe Datenbank ist laut Projektregel verboten (sie bricht Analyseaufträge ab). Die Grenze ist
  im Kommentar in ChessableLiveAppend.cs bei _appendGates festgehalten.
- **log-watcher: serverseitige Filter-Aggregation für warn_spike_ignore** (hinfällig, A53): Der Abzug rechnet weiter
  aus den Top 15 Templates (es_client.py Z. 93, rules.py Z. 19), aber die stille Degradation gibt es nicht mehr:
  _warn_if_ignore_degraded meldet fehlende oder volle Aggregation, warn_if_templates_missing den …
- **Code-Review 2026-07-26 Frontend: Stand nur dokumentiert, nichts gefixt** (hinfällig, A54): Der Abschnitt
  enthält keine einzelnen offenen Funde mehr, nur den Satz zum Stand v0.317.2 und die Liste ohne Handlungsbedarf.
- **Struktur: God-Services ChessableImportService, CourseService, TrainingGoalService** (erledigt, A55): wc -l heute:
  ChessableImportService 220 (war 1174), CourseService 391 (1139), TrainingGoalService 196 (962). Aufgeteilt in
  Services/Chessable/*, Services/Courses/* und Services/Social/TrainingGoals/*.
- **Struktur: Dienste, die sich Abhängigkeiten für Tests selbst bauen** (erledigt, A55): Die genannten Fälle in
  CourseService und RepertoireService sind weg (v0.380.2).
- **Daily Hall-of-Fame lädt alle Versuche** (hinfällig, A56): DailyLeaderboardService.GetCachedAllTimeRowsAsync hält
  die Zeilen 15 Minuten im Cache. Prod: 190 Tagespuzzles, 560 Versuche auf Daily-Puzzles, 195 Nutzer.
- **TrainingGoal daily-series lädt ganze Historie** (hinfällig, A56): TrainingGoalService.GetDailySeriesAsync hat
  einen 60-Sekunden-Cache je Nutzer mit Verwerfen bei eigenen Änderungen. Prod: höchstens 4399 Kurs- und 3002
  Puzzle-Versuche bei einem Nutzer.
- **Leaderboard alltime lädt distinct Paare** (erledigt, A56): LeaderboardService.cs ab Z. 45: Zählung läuft jetzt in
  SQL als GROUP BY über eine DISTINCT-Unterabfrage; der Kommentar beschreibt das frühere Laden aller Paare als
  Vergangenheit. Prod heute 7125 Paare.
- **ChessableImport ohne RowVersion** (hinfällig, A56): Bewusst zurückgestellt; der atomare Claim per
  ExecuteUpdateAsync ist weiter dokumentiert (ChessableImportService.cs Z. 106 ff.), dazu
  ChessableImportWatchdogService und das Download-Gate in ChessableFetchLane.cs Z. 26. RowVersion …
- **PuzzleChallenge-Pending-Dedup als DB-Constraint** (hinfällig, A56): ChallengeService.cs Z. 64 prüft offene
  Herausforderungen vor dem Anlegen. Prod: 39 Herausforderungen insgesamt, 0 doppelte offene (Sender, Empfänger,
  Puzzle).
- **piratechess: Kurs-Cache ohne Eigentumsprüfung (Defense-in-Depth)** (hinfällig, A56): Am 09.08. bewusst nicht
  umgesetzt (steht im Eintrag).
- **Cross-Solver-Duplikation (Eval-Schalter, Tastatur, Theme-Setter)** (hinfällig, A57): Laut Eintrag bewusst nicht
  angefasst, weil die Modi abweichen. onKeyDown steht weiterhin je Modus: puzzle.component.ts:581,
  book-puzzle.component.ts:1018, endless-puzzle.component.ts:837. formatTime und Stoppuhr sind laut Eintrag …
- **AppNotification.type als Union-Typ** (hinfällig, A57): core/in-app-notification.service.ts:8 ist weiterhin string.
  Der Eintrag selbst nennt es bewusst offen, weil der Server den Wert vorgibt; notification-text.ts ordnet die
  bekannten Typen zu.
- **Auth-Rate-Limiter nur je IP statt je Konto** (erledigt, A58): AuthService.cs: LoginThrottleDelay/BeginLoginAttempt
  bremsen je Anmeldename (ab dem 6. Fehlversuch 250 ms bis 4 s, höchstens eine Prüfung gleichzeitig, sonst 429
  login_throttled). Eingeführt mit 0119f1140 (2026-08-07, v0.340.0).
- **piratechess: Rotations-Zähler, Job-Store, RunFetch, cached** (erledigt, A58): Der Eintrag enthält keinen offenen
  Rest mehr: Abbruch behoben mit piratechess 16622a0 (2026-09-30), Rotations-Zähler und cached ausdrücklich als kein
  Defekt verworfen.
- **Crawler: Retry-After/Backoff bei 429 und 5xx** (erledigt, A58): Crawler 2f10f54 (2026-08-09):
  ChessResultsTransport.cs mit GetRetryAfterDelay (Deckel 5 min), exponentiellem FetchBackoff, bis zu 3 Versuchen nur
  bei Verbindungsfehlern/429/5xx.
- **Crawler: Encoding-Annahme windows-1252** (hinfällig, A58): chess-results.com antwortet mit content-type text/html;
  charset=utf-8 (HEAD-Abruf der Startseite heute), der Crawler liest UTF-8 (ChessResultsTransport.cs:93).
- **ApiKeyMiddleware Fail-Fast bei leerem Schlüssel** (erledigt, A58): Crawler 2df3dc4 (2026-09-30): ohne Schlüssel
  oder mit Platzhalter antwortet die API in jeder Umgebung mit 503; offen nur mit API_KEY_ALLOW_ANONYMOUS=true
  außerhalb von Production (ApiKeyMiddleware.cs).
- **Retry-Duplikation FetchWithRedirect/FetchHtml** (erledigt, A58): Beide Wege laufen über eine gemeinsame Schleife
  FetchWithRetriesAsync in ChessResultsTransport.cs (2f10f54, 2026-08-09).
- **rookhub muss Webhook-Zeitstempel signieren und senden** (erledigt, A58): SchachBotWebhookService.cs:158-167 sendet
  X-Webhook-Timestamp (3b56897e0, 2026-06-25, v0.184.33/34). Der Bot verlangt den Header inzwischen zwingend
  (core/webhook_server.py:20-21, sonst 401).
- **Help-Definitionen aus bot.py auslagern** (erledigt, A58): schach-bot 682f9d9 (2026-09-30): /help wird aus den
  registrierten Befehlen erzeugt, eigener Code in commands/help.py. bot.py bindet ihn nur noch ein (Zeilen 77 und 97)
  und hat 285 Zeilen.
- **Resthinweis: 429/Retry-After-Backoff noch offen** (erledigt, A59): Der Eintrag ist abgehakt, der Schlusssatz nennt
  den Backoff aber noch offen. Behoben mit Crawler 2f10f54 (siehe A58).
- **Retry-Pfad in FetchWithRedirect/FetchHtml (Dublette)** (erledigt, A59): Eine gemeinsame Schleife
  FetchWithRetriesAsync in ChessResultsTransport.cs (2f10f54).
- **schach-bot: bool als puzzle_id und _id_cache ohne Grenze** (erledigt, A59): Laut Eintrag vollständig umgesetzt
  (e523896/fb10044, v2.70.0/v2.72.1). Das nur prozesslokale DM-Limit ist dort als ausreichend entschieden.
- **RepCheck: host_permissions überbreit** (hinfällig, A59): extension/manifest.json:230-234 (v1.95.0) hat https://*/*
  sowie http nur noch für localhost und 127.0.0.1. Das allgemeine http ist damit weg. https bleibt breit, weil die
  RookHub-Adresse frei wählbar ist; laut Eintrag begrenzt die …
- **RepCheck: Chessable-Token im Klartext, http-Adressen** (erledigt, A59): extension/chessable-token.js begründet den
  Klartext (kein Schlüsselbund in Erweiterungen) und begrenzt stattdessen die Lebensdauer: Löschen bei
  Chessable-Logout und bei 401. Allgemeines http ist im Manifest nicht mehr erlaubt.
- **DataProtection: Verschlüsselung der Schlüssel, piratechess-Seite** (hinfällig, A59): piratechess verwendet
  DataProtection nicht selbst (kein Treffer im Code), es bleibt nur eine Startwarnung im Log. Bei RookHub lägen
  Zertifikat und Schlüssel auf demselben Host, der Gewinn wäre klein.

**Sammelabschnitte: Deploy, Periodisch, Runbooks, Geparkt, Features**

- **KidHub auf Dev und Prod scharf schalten** (erledigt, A60): docker ps: rookhub-kidhub (:latest) und
  rookhub-kidhub-dev (:dev) laufen; KIDHUB_PORT 8096 bzw. 8097 in den .env-Dateien; kidhub und
  kidhub-dev.oberschmid.homes antworten mit 200. Prod: 400 KidsPuzzles, 7 Bücher mit ForKids=1.
- **KidHub: gezeichnete Symbole statt Platzhalter** (erledigt, A60): src/frontend/app/public-kidhub/ASSETS.md nennt
  alle drei Vorlagen als gezeichnet (2026-09-27); Commits f4e97159e (0.560.0) und cc1495641 (0.560.2).
- **Turnierseite auf Prod scharf schalten** (erledigt, A60): rookhub-turnier:latest läuft; Prod-.env TURNIER_PORT=8093
  und TURNIER_BASE_URL=https://tournament.oberschmid.homes; compose.yaml Zeile 219 setzt App__TurnierBaseUrl.
  tournament.oberschmid.homes und turnier.oberschmid.homes …
- **Turnierverzeichnis: Nachträge für den Altbestand (Prod und Dev)** (erledigt, A60): Prod: kein aktiver
  Eintrag ohne Herkunftsvermerk; 89 531 chess-results- und 222 FIDE-Vermerke, 16 619 Spieltermine. 60 Langläufer mit
  chess-results-Nummer haben keinen geprüften Plan; alle haben Rounds = 1 und werden bewusst ausgelassen. Einträge mit
  Kind = Unknown gehören zu A44 und K2. Der heutige Dev-Stand wurde nicht abgefragt; laut docs/turnierquellen.md liefen
  die Nachträge dort am 09./10.09.2026.
- **Turnierverzeichnis: Ortslexikon auf Prod importieren** (erledigt, A60): Prod: GeoPlaces mit rund 1,62 Millionen
  Einträgen; 58 007 von 94 247 Turnieren verortet, bei künftigen 3 361 von 5 094 (66 %).
- **Dev-Stand vom 06.09. samt Rest „Landessprachen-Aliase im Gazetteer“** (erledigt, A60): Schon als
  [x] markiert. Der Rest ist über Umschrift (Spalte GeoPlaces.NameTranscribed) und Exonyme mit Zwei-Durchgang-Regel
  (v0.457.1) umgesetzt, siehe docs/turnierquellen.md. Die Zahlen im Text sind überholt.
- **Partie-Analyse Rest 1a: gescheiterte Analyse neu anstoßen** (erledigt, A63): POST {id:int}/restart in
  GameAnalysisController.cs:198, GameAnalysisPump.RestartAsync, Knopf in game-analyses.component.ts:186; Commit
  33c2e3d63 (v0.465.0).
- **Partie-Analyse Rest 2: GET liefert jeden Zug** (erledigt, A63): Im TODO bereits durchgestrichen und mit 0.459.0
  als geklärt vermerkt.
- **/guess: gefüllter Primärknopf je Zeile** (erledigt, A63): Im TODO durchgestrichen, erledigt in 0.459.0.
- **Punktepartie: Grundfunktion** (erledigt, A63): Routen guess und guess/:id in app.routes.ts, GuessSessionService,
  GuessScoring, docs/api/punktepartie.md.
- **Anonymer öffentlicher Kurs: gekappter Offline-Cache gilt als vollständig** (erledigt, A63):
  book-course-mode.ts:228 prüft isBookCacheComplete beim Wiederbesuch und lädt weiter; Zeile 273 setzt den Marker nur,
  wenn alles geladen UND geschrieben ist. Commits 32aea8178 (v0.391.0) und cfe3a43bd (F1-009).
- **Kalkulation: Einstieg je Kapitel** (erledigt, A63): /courses/:bookId/calc?chapter=<Name> wird gelesen
  (calculation.component.ts:364), chapter-row.component.html:78 übergibt das Kapitel; seit v0.346.0 (0f4cdd59b).
- **Detailseite Kurs: Kapitelverwaltung und Kapitel-Reset** (erledigt, A63): CourseController.ResetChapter und
  CourseAuthoringService.ResetChapterProgressAsync vorhanden; im TODO als erledigt v0.320.0 vermerkt.
- **Illegale Diagramm-FEN durchklickbar: Hinweis auf nötiges Reprocess** (hinfällig, A63): Umsetzung erledigt
  v0.317.0. Der Hinweis galt für Pipeline-Version 17; ImportPipeline.CurrentVersion steht inzwischen auf 21.
- **Benachrichtigungen: Web-Push (Code)** (erledigt, A63): PushNotificationService mit Bereichsauswahl je Nutzer
  (NotificationPushSettings), Commit 5d95d040b (v0.264.0).
- **Play: Impressum und Betreiberdaten** (erledigt, A63): environments/operator.ts enthält die Kontaktadresse; der
  Kommentar dort hält die Entscheidung vom 30.09.2026 fest, bewusst keinen Namen und keine Anschrift zu nennen.
- **Play: CI-Secrets setzen** (erledigt, A63): gh secret list zeigt ANDROID_KEYSTORE_BASE64, ANDROID_KEYSTORE_PASSWORD
  und ANDROID_KEY_PASSWORD (alle 04.06.2026).
- **Play: AAB bauen** (erledigt, A63): Workflow android-twa.yml; Release v1.196.0 enthält app-release-bundle.aab und
  app-release-signed.apk.
- **Endless: Laufzustand in eigenen Speicher auslagern** (erledigt, A64): endless-run.store.ts (817 Zeilen, eigene
  Spec mit 581 Zeilen), dazu endless-profile.ts, endless-run-timer.ts und endless-session-recorder.ts; Commit
  6d16c6fec.
- **Vergleichsmodus als EngineSlot** (erledigt, A64): Der Vergleich liegt mit eigenem Zustand in der Klasse
  AnalysisCompare (analysis-compare.ts mit Spec), Commit 90d8e54bc (0.756.2). Nicht als zwei gleiche Slots, aber die
  parallelen Feldsätze in der Komponente sind weg.
- **Admin-Dashboard: Benutzerübersicht und Aktionen** (erledigt, A65): admin/tabs/admin-users-tab.component.html:
  Suche, Tabelle und Karten mit Id, Name, Mail, Gruppen und Anlagedatum sowie den Aktionen Anmelden als, Reset-Link,
  Admin-Recht, Sperren/Entsperren, Löschen.
- **Schach-Bot: weitere Ereignistypen in Elasticsearch** (hinfällig, A65): Der Punkt ist abgehakt, der Rest gilt nur
  „bei Bedarf“. schach-bot-logs hat Einträge bis Dezember 2026; im Bot gibt es dazu core/event_log.py und
  core/command_log.py.

## Analyse, Partien und Fehler-Erklärungen

<a id="a1"></a>

### A1 · [~] Gemeinsam analysieren — Phase 1 (1.079.0), 2 (1.084.0), 3 (1.085.0) gebaut, Reste (2026-12-01)

_Noch offen in `TODO.md`: K28, E14, E18, E44._

`docs/api/analyseraeume.md`. Phase 1: Räume über Link, Gäste mit Namen, Operationen + SSE mit Nachschub, Modi Frei/Folgen/
Gemeinsames Brett, Anwesende, „Bewertung zeigen“. Phase 2: feste Teilnehmerfarben, Marken „wo stehen die anderen“,
geteilte Pfeile/Kreise, Kommentare mit Autor/Zeit, Zug-Symbole, Export. Phase 3: Engine-Stufen Frei/Nur Bewertung/Aus
(Anzeigeregel, Leitung behält ihre Engine), „Meine Engine zeigen“ (gedrosselt, nur im Speicher), geheimes Teilnehmer-Token
(kein Ausgeben als anderer Gast), Einstieg `/analysis/room/new` aus Live-Brettern (Vollbild) und ClubHub (Anwesenheit),
Ausgangsstellung in „Als Analyse speichern“ (`AnalysisTreeDto.c`), `/analysis` zeichnet `[%cal]`/`[%csl]`.

Offen bzw. bewusst nicht gemacht:
- Chat — der User will ihn **vorerst nicht** (Entscheidung 2026-12-01); nur auf Zuruf.
- Live-Bretter: der Knopf steht nur im VOLLBILD (Kartenkopf voll); aus der kleinen Karte führt das Mikroskop aufs
  Analysebrett mit eigenem „Gemeinsam analysieren“. Live-Einstieg im E2E nicht prüfbar (keine Lichess-Übertragung im
  isolierten Stack) — abgedeckt durch Specs (`room-start-page`, `live-board-card`).
- ClubHub: der Raum wird nicht an der Trainingseinheit gespeichert (bräuchte `ClubSession.AnalysisRoomToken` + Migration);
  ein zweiter Klick legt einen neuen Raum an.
- Engine-Karte im Raum nur mit Stockfish im Browser (keine externen Engines, kein Vergleichsmodus).
- Gäste ohne Konto: „Als Analyse speichern“ fehlt (nur PGN herunterladen).
- `/analysis`: Kommentar der Ausgangsstellung lässt sich dort nicht bearbeiten (nur anzeigen/zeichnen); der PGN-Leser des
  Analysebretts behält aus Kommentaren nur `[%cal]`/`[%csl]`, nicht den Text.
- Teilnehmer-Token: der Nachweis für den Strom steht in dessen Adresse (EventSource kann keine Header) — taugt nur zum
  Beitreten unter der eigenen Kennung, nicht für Operationen. Räume aus Phase 2: die erste Benutzung nach dem Deploy bindet
  die Kennung (wer schneller ist, gewinnt — nur für Altbestand, Räume verfallen nach 7 Tagen).

<a id="a2"></a>

### A2 · [~] Fehler-Erklärungen: warum die naheliegende Antwort auf den besten Zug nicht geht — 0.974.0 (2026-11-14)

_Noch offen in `TODO.md`: K12, K18, M5._

`docs/api/zuege-vergleichen.md` → „Warum die naheliegende Antwort auf den BESTEN Zug nicht geht“. Fertig: flache Sicht (Tiefe 1,
leerer Hash) wählt die verlockenden Antworten, tiefe Rechnung nur für sie, Block im Fable-Prompt nur für die klar widerlegten,
zwei neue Fakten (Abzugsangriff, verlorene Figur), Absatz 2 des Auftrags. Offen:
- [ ] Am echten Modell ansehen (beim Bau kein Fable-Aufruf): nach dem Deploy den Vergleich zu Vereinspartie 251, 20...dxc3
      neu erklären lassen — steht „21.Txe4 scheitert an 21...dxc3 22.bxc3 Dxa3“ vor der Lf1-Linie, reichen 200 Wörter?
- [ ] Schwellen an echten Daten nachsehen (`BestMoveTryTop` 3, `BestMoveTryWithinPawns` 0,5, `BestMoveTryLossPawns` 1,0): wie oft
      rechnet die Engine tief, wie oft bleibt ein Block übrig? Log „Zusatzlinien eingereiht“ + Zeilen `Kind` 3/4 je Vergleich.
- [ ] Die flache Sicht hängt an Stockfish (Tiefe 1 = statische Bewertung nach Ruhesuche). Rechnet eine andere Engine als
      Hintergrund-Engine (Lc0), sind Rang und Abstand nicht vergleichbar — dann die Schwellen prüfen oder abschalten.
- [ ] Die beiden neuen Fakten (`DiscoveredAttacks`, `HangingCaptures`) stehen nur im neuen Block; in der Hauptlinie und bei den
      anderen Verteidigungen wären sie ebenso sinnvoll (dort bisher nur Gabel, Feld, Materialbilanz).

<a id="a3"></a>

### A3 · [~] Fehler-Erklärungen: taktischer Grund statt Engine-Linie — 0.971.0 (2026-11-14)

_Noch offen in `TODO.md`: E47, B12._

`docs/api/zuege-vergleichen.md` → „Der taktische Grund statt der nacherzählten Engine-Linie“. Fertig: andere Verteidigungen in der
Widerlegung als Zusatzlinien (`MoveComparisonDefences`), Gabel-/Feld-Fakten, Figurenliste, neuer Fable-Auftrag, Admin-Weg
`POST /api/admin/move-comparisons/{id}/re-explain`. Offen:
- [ ] Textqualität am echten Modell ansehen — beim Bau gab es keinen Fable-Aufruf. Nach dem Deploy Vergleich 2569 (Vereinspartie 245,
      25...Lc8) neu erklären lassen und lesen: Motiv genannt, 26...Txc8 und 27...Kb8 je mit 27./28.Sd7+ widerlegt, keine falsche
      Stellungsbehauptung, Länge unter 200 Wörtern.
- [ ] Stellungsbehauptungen im Text („ungedeckt“, „steht vor dem König“) prüft nichts maschinell; verhindern sollen sie nur
      Figurenliste, Fakten und Auftrag. Kommt es wieder vor: eine zweite, billige Prüfrunde (Modell bekommt Text + Figurenliste,
      antwortet nur „stimmt/stimmt nicht“) erwägen.
- [x] Zusatzlinien auf der Vergleichsseite (früher G2, 1.224.0): stehen als „Was, wenn …?“ zugeklappt unter der Tabelle der
      Antwort-Tests, jeder Zug anklickbar (`candidates[].whatIfs`, `docs/api/zuege-vergleichen.md`).
- [ ] Das lokale Modell bekommt den Block nicht (sein Auftrag: 90 Wörter, höchstens zwei Züge je Linie). Erst mit eigenem Auftrag
      und Probelauf freigeben; bis dahin rechnet die Engine die Zusatzlinien nur, wo Fable schreibt.

<a id="a4"></a>

### A4 · [~] Empfohlene Übungen in der Zusammenfassung — Mattbilder 0.960.0, taktische Motive 0.961.0, Buchbeispiele 0.962.0 (2026-11-13)

_Noch offen in `TODO.md`: M4._

`docs/api/partie-zusammenfassung.md` → „Empfohlene Übungen“. Fertig: Mattbilder beider Seiten (gespielt/verpasst) → Lichess-Aufgaben
gleicher Signatur/Familie, Thema-Rückfall nur dann; lösbar auf der Seite. Offen (Wunsch 13.11., in dieser Reihenfolge):
- [x] Motiv-Erkenner für taktische Fehler (0.961.0): fork, pin, skewer, discoveredAttack, doubleCheck, hangingPiece, promotion.
- [ ] Weitere Motive nur mit sicherer Regel: trappedPiece, capturingDefender (erste Fassung 23 % Übereinstimmung, verworfen),
      advancedPawn (55 %), Ablenkung/Hinlenkung; Taktik, die erst ab dem 2. Lösungszug beginnt (Partie 221: 9.e5! mit Lf3/Dxa8 — nicht erkannt).
- [x] Buchbeispiele vor Lichess (0.962.0): gleiche Signaturen aus Buchdiagrammen (`EbookDiagramSignatures`), lösbar nur mit bestätigter
      Buchlösung, Engine-Lösung = „Beispiel im Buch“ (≤ 2), Rechte wie die Bibliothek, Kapitel aus dem Inhaltsverzeichnis, Quelle + Leser-Sprung.
- [ ] Buchbeispiele: nach dem Prod-Lauf ansehen, ob Problemkompositionen (Loyd, „Kunstwerke auf 64 Feldern“ …) als Beispiele zu oft
      vorn landen — ggf. Sammlungen/Tags „Problemschach“ zurückstufen. Diagramme ohne Lösung (~620 000) haben keine Linie und damit kein
      Bild/Motiv; ein „Beispiel“ aus ihnen ginge nur über die Stellung allein (nicht gebaut). Kapitel, das das Motiv BEHANDELT (Kapitelname
      ↔ Thema), ist nicht ausgewertet — gewählt wird nach Signatur, das Kapitel steht nur als Quelle dabei.
- [ ] Strenge Mattbild-Signatur ist sehr fein (Partie 221: 0 strenge, 107 Familien-Treffer im Fenster ±250) — nach dem Prod-Lauf
      Treffer zählen und ggf. die Typen der beherrschenden Figuren aus der strengen Stufe nehmen (nur Deckung behalten).

<a id="a5"></a>

### A5 · [x] Formular-Leser: d/e verwechselbar + Engine nur als Gleichstands-Entscheider (2026-10-08, ERLEDIGT 2026-11-09 in 0.937.0)

_Nichts mehr offen._

Erledigt: d/e stand schon seit 0.737.1 in `Confusable` (Se7 und Sa7 kosten aus „Sd7" jetzt je 2,0, Sd4 2,5 — ein echter
Gleichstand). Den entscheidet jetzt `ScoresheetPlausibility` (Gleichstands-Entscheider, `TieMargin` 0,05 auf die
Lesekosten des ganzen Rests, `TieMinGainPct` 3): nur unter gleich guten Lesarten, nie gegen die Schrift.

Anlass: LeagueHub-Formular 30 — gelesen „Sd7", gemeint war Se7 (Springer auf c6 kommt nicht nach d7). Se7 stand in den
Lesarten HINTER Sd4/Sa7, weil d/e nicht als verwechselbares Paar gilt.
- **d/e in `ScoresheetNotation.Confusable` aufnehmen** (wie f/g in 0.647.1): ein d↔e-Lesefehler wird dann um 0,5
  billiger, Se7 läge vor Sa7/Sd4. Vorher am 10er-Testsatz per `tools/ScoresheetBench --replay` nachmessen
  (kostenlos), dass nichts kippt.
- **Stockfish nur als Gleichstands-Entscheider**, nicht als Hauptkriterium: unter Lesarten mit (fast) gleichen Lesekosten
  die nehmen, die die Engine vorzieht. Amateurzüge sind oft nicht die besten — als Hauptkriterium würde die Engine
  richtig gelesene schwache Züge „korrigieren". Ansatzpunkt: Reihung der Lesarten in `ScoresheetResolver`
  (`AddBranches`) bzw. `ScoresheetPlausibility`.

<a id="a6"></a>

### A6 · [~] Eigener Engine-Broker ausrollen — NPM-Custom-Location zuerst (2026-09-26)

_Noch offen in `TODO.md`: B7, B15._

Der eigene Broker (0.537.0, `docs/eigener-engine-broker.md`, CLAUDE.md „Eigener Engine-Broker“) ist gebaut
und gegen den E2E-Stack mit dem echten Provider gemessen. Fuer Dev/Prod fehlen Schritte AUSSERHALB des
Repos, alle nur auf Zuruf. **Stand 2026-09-26 mittags**: Schritt 1 auf Dev UND Prod erledigt
(`/data/nginx/custom/server_proxy.conf` im NPM, mit `location = /api/external-engine` gegen den 301),
v0.539.1 ist auf Prod, die zweite Maschine rechnet direkt (13 `rhe_`, Hintergrund-Liste 12 `rhe_` + 4
Server-`eei_`). Offen: der Server-Stack `/opt/stacks/rookhub-schach-engine` laeuft noch ueber Lichess
(Schritt 3, zweiter Dienst DAZU). Achtung beim Provider-Neustart: die `rhe_`-Kennungen wechseln, danach
Hintergrund-Liste neu setzen und die laufende Partie „Neu starten" — Auftraege auf einer Engine, die nicht
mehr in der Liste steht, wechseln nie von selbst.

1. **Nginx Proxy Manager, Host rookhub-dev**: Custom Location `/api/external-engine/` mit
   `proxy_http_version 1.1; proxy_request_buffering off; proxy_buffering off; proxy_cache off;
   client_max_body_size 0; proxy_read_timeout 3600s; proxy_send_timeout 3600s;`. Ohne sie puffert NPM den
   Chunked-Upload bis zum Ende der Suche — die erste Zeile kaeme mit der letzten. ACHTUNG: die
   Registrierung heisst `/api/external-engine` OHNE Schraegstrich; eine NPM-Location mit Schraegstrich
   darf sie nicht per 301 umleiten (im Frontend-nginx ist genau das passiert, siehe 1114af79) — nach dem
   Eintragen `curl -si https://rookhub-dev…/api/external-engine` pruefen: 401, nicht 301.
2. Provider auf dem Server testweise mit `ROOKHUB_URL=https://rookhub-dev.oberschmid.homes` +
   `ROOKHUB_API_TOKEN` (Token mit Bereich „Engine" im Dev-Profil) starten, 12-Engine-Messung wiederholen
   (`engine-provider/test/rookhub_broker_e2e.py wait`/`measure` mit `--base https://…` und einer
   `jwt`-Datei im Arbeitsordner — Kopf des Skripts; ACHTUNG: `measure` setzt die Hintergrund-Liste des Kontos).
3. Tag → Prod; dieselbe Custom Location auf dem Prod-Host; in den Provider-Stacks
   (`/opt/stacks/rookhub-schach-engine` und die zweite Maschine) NICHT umstellen, sondern DAZU (Wunsch
   2026-09-26: „lichess & eigener Broker", zwei getrennte Container): einen zweiten Dienst mit `.env`
   (`ROOKHUB_URL`/`ROOKHUB_API_TOKEN`, 1 Live + die Hintergrund-Engines) neben dem bestehenden
   Lichess-Dienst, und den Lichess-Dienst auf die eine Live-Engine zurueckfahren (IP-Drosselung) — Muster:
   `engine-provider/compose.yml` (Profil `lichess`, `.env.lichess`). Im Profil die Hintergrund-Liste auf die
   `rhe_`-Engines umstellen.
4. Die Lichess-Registrierungen bleiben liegen (stoeren nicht); der Lichess-Token bleibt fuer Cloud-Engines
   und fuer das Analysebrett von lichess.org.

<a id="a7"></a>

### A7 · [~] Sprachmodell auf dem DGX Spark für RookHub (2026-09-25)

_Nichts mehr offen._

Nr. 1 ERLEDIGT (0.533.3): Tipps + Übersetzung über `TextLlm:*` (OpenAI-kompatibel), Dev eingerichtet, Prod-Stack
hat die Werte in `.env`/`compose.yaml`, wirkt dort ab Tag ≥ 0.533.3 + `docker compose up -d api`. Die Spark
(`spark.cp-austria.at`) kann ausfallen oder ihr Modell wechseln — alles hier erscheint nur, wenn sie konfiguriert und
erreichbar ist, und scheitert leise.

- [x] **4 „Warum war das ein Fehler?"** — ERLEDIGT in 0.534.0 (Details in CLAUDE.md). Je Ungenauigkeit/Fehler/grobem Fehler/verpasster Chance ein, zwei
  Sätze im Partie-Rückblick, gebaut aus GEPRÜFTEN Fakten (Stellung, gespielter Zug, Bestzug + Engine-Linie, Widerlegung,
  Gewinnchance vorher/nachher). Jeder im Text genannte Zug muss in den mitgegebenen Linien stehen, sonst verworfen.
  Tabelle `GameMoveExplanations` (Analyse, Halbzug, Sprache, Text, Modell), höchstens ~15 je Partie, NUR über die Spark
  (keine Claude-Kosten). Braucht einen Server-Spiegel der Zug-Klassen (wie `GameAccuracy`).
- [x] **5 „Roast my game"** — ERLEDIGT in 0.535.0 (Discord-Post über den Bot-Webhook bewusst NICHT: bräuchte einen neuen Ereignistyp im schach-bot; geteilt wird über Kopieren/Teilen-Blatt). Eingabe: Kopfdaten, Ergebnis, Genauigkeit je Seite,
  markante Züge mit Bewertungsumschwung. **Drei Stile** (Wunsch des Nutzers): **freundlich**; **frech**; **russisch** —
  flamet den Spieler und hinterfragt seine mentale Kapazität (derber Trainer-Ton, ausdrücklich gewollt). Nur der
  Besitzer der Partie, im ⋮-Menü von `/games/:id`, nie automatisch veröffentlicht; Teilen per Kopieren bzw. „In Discord
  posten" über den Bot-Webhook mit Partie-Link. Tabelle `GameRoasts` (Partie, Sprache, Stil, Text) + „Neu würfeln".
  „russisch" ist auf Wunsch „free for all"; die einzige Grenze im Auftrag: keine Angriffe auf Herkunft, Nationalität,
  Religion, Geschlecht, Sexualität, Behinderung.
- [~] **9 Semantische Suche im Rohbestand** („Frag die Kommentare") — GEBAUT in 0.536.0; offen: Embedding-Modell auf dem Spark starten, `EMBEDDING_*` in den Stack, `tools/LibraryImport embed` einmal laufen lassen. Embedding-Modell zusätzlich auf der Spark
  (`Qwen/Qwen3-Embedding-0.6B` oder `BAAI/bge-m3`, mehrsprachig), Vektoren in MariaDB 11.8 (VECTOR + HNSW, läuft auf Dev
  und Prod), Tabelle `CommentEmbeddings` (Partie, Halbzug, Stück, Vektor), Schritt `embed` in `tools/LibraryImport`
  (Stücke „Zug 17.Lxh7+: Kommentar …"), Suche = Frage einbetten → nächste Stücke → nach Partie gruppiert, Sprung auf den
  Halbzug; dritte Suchart im Dialog „Partie anfordern", kombinierbar mit Spieler-/Stellungsfilter.

<a id="a8"></a>

### A8 · [x] Lochfinder: LOKALER Explorer als zweite Quelle (2026-09-22, ERLEDIGT in 0.503.0)

_Nichts mehr offen._

Quelle `online|local`, `LichessExplorer:LocalUrl`, lokal ohne Token/Leitung/DB-Speicher und
parallel je Tiefenschicht — Details in CLAUDE.md („Lochfinder"). Offen bleibt nur, auf Prod und Dev
`LICHESS_EXPLORER_LOCAL_URL=http://rookhub-explorer:9002/` in die Stack-.env und den api-Block zu
tragen (Deploy-Sache, nicht im Repo).

<a id="a9"></a>

### A9 · [~] Partie rekonstruieren: die Luecken schliessen (2026-09-20, Hauptteil in 0.487.0)

_Noch offen in `TODO.md`: M10._

Gebaut: `Services/Games/GapSolver.cs` sucht die Halbzuege zwischen zwei bekannten Stellungen (iterative
Vertiefung, zulaessige untere Schranke, Knoten-Budget; hoechstens sechs Halbzuege), die Oberflaeche
zeigt ALLE gefundenen Wege zur Auswahl statt einen zu raten, und ein uebernommener Weg wird als
unsicher markiert. Die beiden offenen Entwurfsfragen sind damit beantwortet: sechs Halbzuege als
Deckel, und eine Liste.

Bewusst NICHT gebaut, weil noch kein Bedarf gemeldet ist:

* **Aus dem Bestand statt gerechnet**: `LibraryGames`/`GameAnalysis.OpeningLine` koennten bei einer
  Meisterpartie den Rest der Partie liefern, statt jeden Halbzug zu suchen. Lohnt erst, wenn jemand
  fremde Partien rekonstruiert — der Anlass ist die EIGENE Partie vom Turnier.
* **Laengere Luecken**: ueber sechs Halbzuege hilft keine Vertiefung mehr, dort braeuchte es eine
  Suche von BEIDEN Seiten (Treffen in der Mitte) und einen Hintergrund-Auftrag statt eines Requests.

<a id="a10"></a>

### A10 · [ ] Die ZWEITE Haelfte der ChessBase-Symbole ist noch nicht aufgeloest (2026-09-11)

_Noch offen in `TODO.md`: E11._

Die FIGUREN sind seit 0.473.0 Buchstaben (`Services/Figurines.cs`, U+E024..U+E029, am Text belegt).
Was bleibt, sind die BEWERTUNGSsymbole — gemessen an 30 000 Kommentarzeilen: **2121 Vorkommen aus
39 verschiedenen Codepunkten**, die haeufigsten:

| Zeichen | Vorkommen | Ein Fundort |
|---|---|---|
| U+E00D | 767 | `12. Bd2 … Bxc4` (zwischen Zug und Fortsetzung) |
| U+E013 | 144 | `Qa8 …, Giri,A 2779 -` (vor einer Partieangabe) |
| U+E01E | 105 | `15... d5 … 16. Be2` |
| U+E02F | 104 | `/… 35... Rh1` |
| U+E00A | 100 | `12. Bf4 /… retains the pawn` |
| U+E018 | 63 | `keeping the c… open` (offenbar „c-Linie") |

**Warum sie NICHT geraten werden.** Bei den Figuren liess sich jedes Zeichen an einer Wendung
festmachen, die nur eine Figur zulaesst („the …h7+ trick" ist das griechische Geschenk). Bei den
Bewertungen geht das nicht: `±` und `∓` stehen an denselben Stellen und bedeuten das Gegenteil.
Ein vertauschtes Vorzeichen in einer Meisterpartie ist eine Falschaussage ueber die Stellung —
schlimmer als die Luecke, die heute dasteht.

Was es braeuchte: die Codepunkt-Tabelle der ChessBase-Symbolschrift, oder eine Partie, deren
Bewertung aus einer zweiten Quelle bekannt ist, um die Reihenfolge zu eichen. Bis dahin bleiben
die Zeichen unangetastet — und die Uebersetzungs-Anleitung verbietet ausdruecklich, an solchen
Stellen ein Wort zu ergaenzen (ein Agent hat am 2026-09-11 „Freibauer" und „Turmendspiel"
hineingeschrieben; die Uebersetzung wurde verworfen).

<a id="a11"></a>

### A11 · [ ] Stockfish regelmaessig pruefen — DREI Engines, drei Versionen (2026-09-10)

_Noch offen in `TODO.md`: E6, M2, R7._

Stand heute laufen drei verschiedene Stockfish-Versionen im Stack, und nur eine davon aktualisiert
sich beim Bauen von selbst:

| Wo | Woher | Version heute | Aktualisiert sich |
|---|---|---|---|
| Analyse-Engine (`engine-provider`) | offizielle Binaerdatei, im Dockerfile gepinnt | **19** (seit 2026-09-10) | nein, `SF_VERSION` + `SF_SHA256` von Hand |
| Browser-Engine (Analysebrett, Puzzles) | npm-Paket `stockfish` | **18.0.8** | nein, `package.json` von Hand |
| Tipp-Generator (`RookHub.Api`-Image) | Debian-Paket `stockfish` | **16** (16-1build1, Apr 2024) | nur mit dem Debian-Stand |

Zu pruefen ist also drei Mal, und die Fragen sind verschieden:
* **Analyse-Engine:** gibt es eine neuere Veroeffentlichung? `gh api repos/official-stockfish/Stockfish/releases --jq '.[0].tag_name'`.
  Beim Bump BEIDES setzen: `SF_VERSION` und `SF_SHA256` (Pruefsumme des Archivs), sonst schlaegt der Bau fehl.
* **Browser-Engine:** `npm view stockfish version`. Steht dort eine 19er Fassung, hier nachziehen —
  Stockfish 19 nennt WebAssembly ausdruecklich als neues Ziel, das Paket lag am 2026-09-10 aber noch
  auf 18.0.8, und die Veroeffentlichung selbst enthaelt kein wasm-Archiv.
* **Tipp-Generator:** haengt am Debian-Paket und ist damit drei Hauptversionen zurueck. Entweder so
  lassen (fuer Tipps reicht es) oder dieselbe offizielle Binaerdatei ins API-Image holen, wie es der
  `engine-provider` tut. Bewusste Entscheidung, keine Nebenwirkung eines Bumps.

Warum das ueberhaupt auffaellt: nps taugen NICHT als Vergleich zwischen Versionen (ein groesseres Netz
rechnet langsamer und spielt trotzdem staerker). Der Maszstab ist Elo aus der Veroeffentlichung —
Stockfish 19 nennt gegen 18 bis zu 44 Elo.

<a id="a12"></a>

### A12 · [x] Stellungen pruefen, BEVOR sie an die Engine gehen (2026-09-10, ERLEDIGT 2026-11-09 in 0.937.0)

_Nichts mehr offen._

> **Stand 2026-11-09: alle Sendewege geprueft.** Die Regeln des `WorkSanitizer` gibt es jetzt auch einzeln als
> `WorkSanitizer.PositionError(fen, moves)` (neben `PermissiveSan`, nicht darin). Der Lichess-Broker (Cloud-Engines,
> `eei_`) sendet eine ungueltige Stellung nicht mehr, sondern antwortet selbst 400 mit `InvalidWork` — der Worker setzt
> den Auftrag sofort auf `Failed` („Stellung abgewiesen: …") statt drei Fehlversuche im Zwei-Minuten-Takt. Die
> Live-Analyse lehnt sie mit 400 `Invalid position: …` ab, bevor eine Engine aufgeloest wird. Die Stockfish-CLI der
> Tipp-Generierung (`StockfishAnalyzer`) startet fuer so eine Stellung keinen Prozess (Tipp ohne Engine-Signal).

> **Stand 0.537.0: fuer DIREKT angemeldete Engines erledigt.** Der eigene Broker weist so eine Stellung vor
> der Schlange ab (`WorkSanitizer`, 400; Test mit genau dieser koeniglosen FEN in `WorkSanitizerTests`), der
> Auftrags-Worker setzt den Auftrag dann sofort auf `Failed`. Offen bleibt der LICHESS-Weg (Cloud-Engines) —
> dort geht die Stellung weiter ungeprueft raus.

Stockfish 19 prueft Stellungen streng und **beendet den Prozess** bei einer ungueltigen. Nachgestellt
mit einer koeniglosen Diagramm-Stellung, wie sie in Chessable-Info-Linien vorkommt:

```
info string CRITICAL ERROR: Command `position fen 8/8/8/4p3/8/8/8/8 w - - 0 1` failed.
Reason: Unsupported position. Incorrect number of kings.
```

Danach ist die Engine tot. Der Provider stirbt mit ihr, `restart: unless-stopped` zieht den Container
neu hoch — die Analyse ist also nicht dauerhaft kaputt, aber EINE krumme Stellung kostet den ganzen
Engine-Pool einen Neustart, samt aller laufenden Hintergrund-Analysen. Solche Stellungen liegen im
Bestand: Info-Linien mit illegaler Diagramm-FEN sind der Grund fuer v0.316.3.

Zu tun: vor dem Senden an die Engine (Analyse-Auftraege, Live-Analyse, Tipp-Generator) die Stellung
gegen dieselbe Regel pruefen, die Stockfish anwendet — genau zwei Koenige, Seite am Zug nicht im
Schach der Gegenseite — und eine ungueltige Stellung mit klarer Meldung ablehnen, statt sie
weiterzugeben. `PermissiveSan` im API-Projekt kennt den Fall schon von der anderen Seite (es spielt
illegale Stellungen bewusst nach), die Pruefung gehoert daneben und nicht hinein.

## Kurse, Puzzles, Training und Kommentare

<a id="a13"></a>

### A13 · [ ] Trainingsziele: Trainingszeit, die (noch) nicht einfließt — Lückensuche zu 1.008.0 (2026-11-23)

_Noch offen in `TODO.md`: E2, E3, E4, E5._

Woodpecker zählt seit 1.008.0 als eigene Quelle. Durchgesehen wurden alle DbSets mit Versuch/Sitzung/Dauer. Schon drin:
Standard-Puzzle, Tages-/Einzel-Buchpuzzle (`BookPuzzleAttempts`), Endlos, Wochenpost, alle Kurs-Versuche, Chessable,
Woodpecker, manuelle Einträge/Timer, Partien. Puzzle-Challenges laufen über die Versuchstabellen (keine Lücke). Offen:

- **Punktepartie (`/guess`)**: `GuessMove.SecondsSpent` + `CreatedAt` je Zug liegen vor — technisch klein einzubauen,
  aber Quelle (eigene? „Puzzles“?) und Thema (Mittelspiel? Sonstiges?) sind Geschmackssache → Nutzer fragen.
- **Kalkulations-Modus**: `CalculationTree.SecondsSpent` ist nur die Summe je Stellung, ohne Tag — nicht tageweise
  zuordenbar. Bräuchte ein Zeit-Log je Delta (neue Tabelle + Migration).
- **Ohne Zeitmessung** (nur Zustand/Zähler, kein Tag mit Sekunden): Fehler-Training (`GameMistakeProgress`),
  Repertoire-Wiederholung (`RepertoireCardState`), Linien-Studien, E-Book-Lesen (`EbookProgress`), Trainingsvideos
  (`TrainingSegmentProgress`), KidHub (`KidsLevelProgress`/`KidsCourseLine`), Lernkarten-Markierungen. Einbau hieße
  erst messen (Client) und loggen.
- **Zeitzone**: Server rechnet UTC-Tage (auch „heute“ und den Wochenanfang), das Frontend legt Heatmap und
  Perioden-Karte nach LOKALEM Datum an — rund um Mitternacht landet Zeit für Nutzer außerhalb UTC am Nachbartag bzw.
  „heute“ ist leer. Woodpecker kennt `utcOffsetMinutes` schon; für die Trainingsziele bräuchten alle drei Endpunkte den
  Versatz (Tag-Schlüssel, Fenster, Montag). Größerer Umbau, eigene Aufgabe.
- **Tagesreihe 60 s gecacht**: neue Versuche (alle Quellen, auch Woodpecker) erscheinen in der Perioden-Karte bis zu 60 s
  später als im Tracker — bewusst so (Kommentar in `TrainingGoalService.GetDailySeriesAsync`).

<a id="a14"></a>

### A14 · [ ] Woodpecker-Löser: nach der Frist steht „noch 0 Tage“ statt „Frist überschritten“ (2026-11-18)

_Noch offen in `TODO.md`: B19._

Gesehen beim Zeitplan (0.994.0), nicht mit behoben. Der Plan-Kopf des Lösers (`features/puzzles/book-context-card.component.html`,
`.wp-meta`) zeigt `woodpeckerDaysLeft()`; läuft der Zyklus nach der Frist weiter, steht dort „noch 0 Tage“ — die
Dashboard-Kachel sagt im selben Zustand „Frist überschritten“ in `--rh-warn`. Seit 0.994.0 steht direkt dahinter
„Zeitplan: noch 40 bis 100 %“, was richtig ist, neben „noch 0 Tage“ aber seltsam liest. Vorschlag: im Kopf dieselbe
Angabe wie auf der Kachel (Wortlaut `woodpecker.overdue`, Farbe `--rh-warn`), Test in `book-context-card.component.spec.ts`.

Dazu: die kroatischen und ungarischen Texte von `woodpecker.schedule.*` (wie schon `woodpecker.daily.*` und
`woodpecker.overview.*`) hat niemand gegengelesen, der die Sprache spricht.

<a id="a15"></a>

### A15 · [~] Klickbare Züge in Buch-/Kurs-Kommentaren: Restklassen nach dem Feld-Aufzählungs-Fix — 0.991.2 (2026-11-18)

_Noch offen in `TODO.md`: G1, E13._

`features/puzzles/comment-variation.util.ts`. Fertig (Buch-Aufgabe 35167): eine Feld-Aufzählung hinter einer Präposition
(„can’t take on g5 or e4“) ist Ortsangabe, kein Zug. Bestandsvergleich alte gegen neue Fassung über 125 727 Buch-Aufgaben
(Prod, nur gelesen): 3 215 geänderte Absätze, 1 655 Züge neu klickbar, 322 Züge passen jetzt zur Zugnummer (umgekehrt 3).
Rohdaten und Vergleichsdateien: `/srv/media/claude-sessions/kommentar-parser/`.

**Nachtrag 0.993.1 (Buch-Aufgabe 34900, „36.Nxf7+ … was played in the game, but Black had Rxf7 37.g6 …“):** liegt eine
Zugnummer AUSSERHALB der Linie (das Buch zählt die Partiezüge, die Aufgaben-FEN beginnt bei Zug 1), ist die per Suche
gefundene Stellung jetzt der Rahmen für den numerlosen Zweig danach — als Angebot (die freie Suche gilt weiter, wenn sie
mehr Züge findet) und mit geprüfter Zählung (eine Zugnummer, die nicht zur Fortsetzung passt, wird nicht als Fortsetzung
gespielt). Bestandsvergleich gegen 0.993.0 (22 318 Absätze nachgespielt, in denen die Regel greifen kann): 271 geänderte
Absätze in 236 Aufgaben aus 45 Büchern, 1 212 Züge neu klickbar (vor allem zitierte Partiefortsetzungen, Bücher 146 und 82),
492 mit anderer Stellung, KEIN vorher klickbarer Zug verloren. Verworfen nach dem Bestandsvergleich: „Komma trennt nicht,
wenn die Nummerierung die Fortsetzung belegt“ — hart 792 verlorene Züge (289 davon passten zur Zugnummer: der numerlose
Zug war nur erwähnt, die Nummer passte zufällig, z. B. 14418), eng (nur Notation dazwischen) noch 173, weil die
zusammengelegte Folge dann als Ganzes an EINER Stellung aufgehen muss (z. B. 96431).

**Nachtrag 0.994.2 (Buch-Aufgabe 35205, Woodpecker Exercise 346, „2.Qb3+ Ke8 or 2...Nd5 3.exd5 … 3.Qe6+ Qe7 4.Qxe7#“):** ein
numerloser Zug, dem UNMITTELBAR seine ausdrückliche Alternative folgt (im Zwischenraum nur das Alternativ-Signal, keine
Wörter), ist kein „erwähnter“ Zug mehr; beansprucht die Alternative genau seinen Halbzug, steht sie an der Stellung, aus
der er gespielt wurde (`altOfPrev`, Vorrang in `resolveInSubline`). Bestandsvergleich gegen 0.994.1 (125 727 Aufgaben,
638 833 Absätze): 2 009 geänderte Absätze in 1 827 Aufgaben aus 166 Büchern, 4 846 Züge neu klickbar, 2 047 mit anderer
Stellung, 104 passen jetzt zur Zugnummer (umgekehrt 3), 10 verloren (3 Erwähnungen, 6 standen vorher an falscher
Stellung, 1 echter Verlust: 118771). Stichprobe von Hand: 28 zufällige Absätze mit verschobenen Zügen — 26 besser (die
Fortsetzung steht jetzt hinter dem Zug vor dem „or“ statt in der eingeschobenen Alternative), 1 vorher wie nachher
falsch (120647), 1 unklar; dazu 16 der 22 Absätze, in denen die Alternative einen FRÜHEREN Zug ersetzt und sich etwas
verschob: 7 besser, 5 vorher wie nachher falsch, 1 schlechter (118771), 1 gemischt (116909), 3 unklar.
Verworfene Fassungen: Alternativ-Signal IRGENDWO vor der späteren Nummer — 3 222 Absätze, 6 703 neu, aber 160 verloren
und 55 passen nicht mehr (12383: „Threatening Rc3+ … or so you may think … 47.a4“); Signal direkt vor dem nummerierten
Zug, davor beliebig viele numerlose — 5 621 neu, 34 verloren (erwähnte Pläne „meet f4 with b5 and g4 with d5 … or
7...Be7“ ziehen die nummerierte Variante an sich, 13810); unmittelbar folgend, aber mit Prosa dazwischen — 5 461 neu,
29 verloren (32429: „he can either allow g4, or prevent it“ riss 19 richtige Züge mit). Dateien `f3-*.jsonl` (F = eingebaut).
Dabei aufgefallen, damals nicht behoben (Stand nach der Runde vom 27.12.2026: [G1](#g1)):
- [ ] Dieselbe Schachtelung OHNE „or“ („32.Qe3 Qf6 32...Rh8? loses a rook after 33.Qe5+ 33.Qh6+ Kf7 34.Re3“, 120030): „Qf6“
      gilt weiter als erwähnt, „33.Qh6+“ landet hinter 32...Rh8. Idee: Zwischenraum VOR und NACH dem numerlosen Zug ohne
      Wörter → Fortsetzung, die Nummer danach ist die Alternative. Vorher am Bestand prüfen (Abgrenzung zu „Preventing
      Rd5+ 71.Rc3+“ ist dann nur noch die Prosa DAVOR).
- [ ] Alternative zu einem FRÜHEREN Zug („21.Be3 Qxb2-+ or 21.Bxe5 f6 22.Bd6 … and after 22.Bd4“, 118771; 80319): der
      behaltene Zug macht das Ende der ersten Variante zu einem Zweig-Ende mit passender Zugnummer — ein späterer
      nummerierter Zug („22.Bd4“, eigentlich Alternative zu 22.Bd6 in der ZWEITEN Variante) hängt sich dort an. Sauber
      wäre: ein Zweig-Ende „wartet“ nur, wenn der nächste Zweig als Alternative zu seinem LETZTEN Zug begann.
- [ ] Vom Import verwürfelte Schachtelung (98186: „58...h5 59.gxh5 59.fxg6+! Kxg6 60.Kf4 … gxh5 60.Kg3“) — nicht lösbar
      ohne die Klammern des Originals.

Beim ersten und zweiten Vergleich aufgefallen, damals nicht behoben (Stand nach der Runde vom 27.12.2026: [G1](#g1)):
- [ ] Numerloser Zug vor einer nummerierten Variante wird gemeinsam mit ihr erraten, an der Zugnummer vorbei (häufigste
      Restursache): 14327 („9.f4“ erscheint bei Zug 21), 119611 („26.Qxe3“ bei Zug 35, der Rest bleibt Text), 33260.
- [ ] Flachgeklopfte PGN-Schachtelung: ein numerloser Zug nach einer eingeschobenen Nebenvariante findet nicht zur äußeren
      Linie zurück — 112971 („10.O-O (10.Nxe5 …) Nge7 11.d4“). Sauber wohl nur, wenn der Import die Klammern erhält.
- [ ] Gleichstand Alternative/Fortsetzung bei numerlosem Zweig ignoriert die folgende Zugnummer: 100671 (seit 0.991.2
      gemischt: drei Züge richtig, „g2“/„21.Kxg2“ einen Halbzug daneben).
- [ ] Bücher mit eigener Zugzählung: die Suche nimmt die früheste passende Stellung, nicht die am Kommentar-Halbzug: 95986.
      Seit 0.993.1 hängt der numerlose Zweig danach an dieser Stellung; nummerierte Folgezweige („37...Rf8“ hinter einer
      Untervariante) finden ihre Untervariante weiter nicht, weil `resolveInSubline` die Zählung der FEN vergleicht —
      der Versatz Kommentar-Zählung ↔ FEN wäre aus dem gefundenen Zweig bekannt.
- [ ] Passt im gesuchten Rahmen eine spätere Zugnummer nicht zur Fortsetzung, gewinnt oft wieder die freie Suche und der
      numerlose Zug davor bleibt an der alten, falschen Stelle: 148183 („23.Qb6, idea Rc7. Black should … 21...Kg8“).
- [ ] Erwähnter Plan der ANDEREN Seite wird als Zug der Seite am Zug gespielt: 94486 („win the a-file with Ra3 or Ra5“
      zeigt einen schwarzen Turm auf a3), vorher wie nachher falsch.
- [ ] Feld-Aufzählung mit Schrägstrich („knight on d2/d7“, 664 Stellen) und Feldangaben wie „the e4 -pawn“ oder
      „Reinforcing d4“ werden weiter als Zug gelesen.
- [ ] Echter Verlust durch 0.991.2: 54043 („57.Bg4“ war vorher richtig klickbar, jetzt Text).
- Kein Parser-Thema: Zählfehler der Autoren (17585–17588, 33244); 155221 und 33260 waren vorher wie nachher falsch.

<a id="a16"></a>

### A16 · [~] Plan: Kurs-Kommentare mehrsprachig — Übersetzung je Linie (`CommentSets.BookPuzzleId`) (2026-09-26, Stufe A GEBAUT in 0.547.0, Stufe B in 0.548.0, Stufe C in 0.549.0)

_Noch offen in `TODO.md`: E28._

#### Stand (Stufe A, 0.547.0)

Gebaut: Abschnitte **1, 2, 3, 4, 7, 9** samt Tests aus 10 und Doku aus 11 (CLAUDE.md „Anmerkungen in mehreren
Sprachen" → KURSE). Migration `CourseCommentTranslations` (BookPuzzleId + Unique, SourceHash + Index,
`Book.CommentLanguage`, Tabelle `CourseTranslationJobs` NUR als Modell). Kern `CommentTranslator` (Partien
unverändert), `CourseTranslationService` (Linie + Kurs, Kapitel in einer Fuhre, Wiederverwendung per Hash,
Abbruch per Token), `CourseCommentLocalizer` an 11 Endpunkten, `CourseTranslationCleanup` in allen drei
Löschpfaden, `tools/LibraryImport translate --course`. Offen für **B**: Aufträge/Endpunkte/Worker/Sperrzeiten,
`PUT /api/courses/{id}/comment-language`, die 25-Sprachen-Liste (`unsupported-language`), Konto löschen → offene
Aufträge des Nutzers abräumen (RequestedByUserId hat bewusst keinen FK). Für **C**: `CourseNextPuzzleDto.ChapterName`
und `CourseProgressDto.ChapterName` bleiben der Original-Schlüssel — die Anzeige nimmt `puzzle.chapterLabel`.

Abweichungen vom Plan (bewusst):
* **`/{id}/flashcards` bekommt kein `lang`** — der Endpunkt liefert nur Linien-Ids. Dafür zusätzlich die drei
  Kalkulations-Endpunkte (`/api/calculations/books/{id}`, `/books/{id}/public`, `/positions/{id}`) und alle drei
  `/api/book-puzzles/{id}[/next|/random]`; `GET /api/book-puzzles/random?bookId=` (Zufallspool) bleibt Original.
* **Texte beim Löschen**: die Sätze werden immer ausdrücklich gelöscht, die TEXTE nur unter InMemory — in MariaDB
  nimmt sie der Cascade-FK in einer Anweisung mit (sie zu laden hieße, jede Übersetzung eines Kurses zu lesen und
  einzeln zu löschen). Integrationstest belegt, dass nichts übrig bleibt.
* **Das Modell muss bei Kursen JEDEN Eintrag beantworten** (sonst schreibt die Linie nichts, nächster Lauf holt
  sie nach); bei Partien bleibt die alte, lässigere Regel.
* **`CommentLanguages`: Quelle zuerst** (statt eines eigenen Felds für die Quellsprache); `CommentMachine` =
  mindestens eine ausgelieferte Stelle (auch ein Label) aus einem maschinellen Satz.
* **`lang` wird nur auf die FORM geprüft** (`de`, `und`, `pt-br`); die Liste der 25 Sprachen kommt mit B.
* Der Localizer sitzt in den Controllern (optionaler Konstruktor-Parameter wie der Logger im
  `BookPuzzleController`), nicht in den Diensten — die bleiben unverändert und ohne `lang`.
* Kapitel-Fuhre: gestückelt wird nur über 8000 Zeichen (dann mehrere Aufrufe) — in der Praxis EINE Fuhre. Kapitelnamen
  bekommen keine Sprachprüfung (Nachbesserung nach Review, sonst bliebe ein Kapitel mit englischen Eröffnungsnamen
  für immer offen).
* **Zusatz nach Review: Kurs-Lauf in zwei Phasen** — jeder verschiedene Text geht je Lauf genau einmal ans Modell,
  auch mit `--parallel` (Phase 1: Fingerabdruck gehört der ersten Linie, Phase 2: Wiederverwendung).

#### Stand (Stufe C, 0.549.0 — Oberfläche)

Gebaut: Abschnitt **8** samt Frontend-Tests aus 10 und Doku (`src/frontend/CLAUDE.md` → „Kurs-Kommentare mehrsprachig").
`course-language.util.ts` (reine Regeln: Sprachliste Quelle zuerst, wirksame Sprache, Offline-Vergleich, `labelOr`),
`CourseLanguageService` (Wahl je Kurs im localStorage `rookhub_course_lang`, bekannte Sprachen als Signal, Übersicht
einmal je Sitzung), `CourseLangPickerComponent` + `MachineNoteComponent`, `CourseTranslationsComponent` (Kasten auf der
Kursseite). `lang` an allen Einstiegen: Kursseite, Kapitelliste der Kurskarte, Solver (sequenziell/zufällig/Kapitel,
anonymer öffentlicher Kurs), Einzel-Linie im Buch (samt Nächste/Zufällig), Durchsehen, Karteikarten, Kalkulation
(angemeldet + öffentlich), Offline-Download. Anzeige überall `label ?? original`.

Abweichungen/Ergänzungen (bewusst):
* **„Original" = das Kürzel der QUELLE**, kein eigenes Wort: `?lang=<Quelle>` liefert laut Stufe A das Original und
  trotzdem `commentLanguages`. Ohne Wahl geht die Oberflächensprache als `lang` raus — damit ist „Oberflächensprache,
  wenn der Kurs sie hat, sonst Original" die Server-Antwort selbst.
* **Einzel-Linie im Buch** kennt keine Kurs-Id (`BookPuzzleDto` trägt keine): die Wahl hängt dort am DATEINAMEN,
  `rememberFile` verknüpft Dateiname ↔ Kurs-Id (Kursliste, Kursseite, Solver, Durchsehen). Der erste Abruf geht in der
  Oberflächensprache; weicht die gemerkte Wahl ab, werden die Texte nachgeholt (ein zweiter Abruf).
* **Sprachwechsel im Solver/in der Kalkulation tauscht nur die TEXTE** der aktuellen Linie/Stellung (Kommentar,
  Zug-Kommentare, Labels) — der laufende Versuch, Baum, Uhr und Bewertung bleiben. Durchsehen lädt neu und bleibt auf
  Linie und Zug.
* **Offline-Kopie**: eigener Vermerk `rookhub_book_lang_<Datei>` (`{ lang, langs }`), verglichen wird „übersetzt in X"
  gegen „Original" (`offlineLanguageStale`). Hinweis mit „Neu herunterladen" auf der Kursseite, im Solver ein Satz,
  wenn er offline aus einer abweichenden Kopie serviert. Die AUTOMATISCHE Kopie des Solvers (angemeldet) und die
  anonyme Arbeitskopie werden online von selbst in der neuen Sprache ersetzt — die anonyme erst am ENDE der
  Seiten-Kette geschrieben (eine halbe neue Kopie mit altem „vollständig"-Marker meldete sonst „fertig").
* **„Übersetzen in …" lässt auch Sprachen mit OFFENEM Auftrag weg** (Anfordern gäbe nur denselben Auftrag zurück).
  Der Kasten zeigt zusätzlich den eigenen zuletzt GESCHEITERTEN Auftrag (sonst stünde man ohne Auskunft da).
* **i18n auch in `hu`**: `hu` steht in `FORMAT_LOCALES`, die Parity-Spec verlangt dort dieselben Schlüssel.
* **Bewusst Original**: Tagespuzzle, Wochenpost (auch der Admin-Dialog „Wochenpost aus Kapitel"), Favoriten- und
  Verlaufslisten (ihre Endpunkte kennen kein `lang`), Aufgabenblätter (tragen keinen Kurstext), Linienliste der
  Kapitel-Verwaltung (`/lines`, Bearbeiten).
* Keine Oberfläche für `PUT comment-language` und die Admin-Liste (Plan: nur API).

#### Stand (Stufe B, 0.548.0)

Gebaut: Abschnitte **5 und 6** samt Tests aus 10 und Doku aus 11 (CLAUDE.md KURSE → „Aufträge", „Hintergrunddienst",
„Automatik", „Nachziehen"; REST-Zeilen unter „Kurse"; Konvention „Kurs-Übersetzung: zwei Einstellungen"). Keine
Migration. `CourseTranslationJobService` (anfordern/zurückziehen/Quellsprache/Ansichten/Nachziehen/Worker-Seite),
`CourseTranslationWorker` + `CourseTranslationSignal`, `CourseTranslationLanguages` (25er-Liste, Spiegel mit
literalem Test in `locale.service.spec.ts`), `CourseTranslationController` + `AdminCourseTranslationController`,
Compose-Env `COURSE_TRANSLATION_AUTO_LANGUAGES` in allen fünf Dateien. Sperrzeiten über die vorhandene
`QuietHours` (0.546.0). MariaDB-Integrationstest für Automatik-Vorauswahl, Warteschlange, Ansichten und einen Lauf.
Nicht im Repo (macht der Koordinator): Vorrang vor dem Bibliothekslauf in `.jobs/spark-uebersetzung.sh`, Prod-`.env`.

Abweichungen/Ergänzungen (bewusst):
* **Vorrang heißt auch Unterbrechen**: ein NEU angeforderter Auftrag stellt einen LAUFENDEN Automatik-Auftrag zurück
  (`PreemptAutomatic`, zurück auf `Queued`) — ein großer Kurs rechnet sonst einen halben Tag, und „angeforderte
  zuerst" hieße nur „danach". Angeforderte unterbrechen sich nicht gegenseitig.
* **Nachziehen** hängt am Import-KERN (`ImportIntoBookAsync`: Aktualisieren, Neu-Aufbereiten, Cache-Weg,
  angehängte Linien, geänderte Etiketten) und an `CourseAuthoringService` (Kapitel umbenennen UND Linien einfügen).
  Ein WARTENDER Auftrag der Sprache genügt, ein LAUFENDER nicht.
* **Automatik-Sperrfrist 7 Tage** je (Kurs, Sprache) nach einem fertigen Auftrag — sonst Schleife bei Linien, die nie
  einen Satz bekommen. „Zuletzt benutzt" = jüngster `CourseAttempt`; der frischeste Kurs bekommt alle Auto-Sprachen,
  bevor der nächste drankommt.
* **Konto löschen** setzt offene Aufträge auf `Cancelled` („account deleted") statt sie zu löschen; ein laufender
  merkt es beim nächsten Zwischenstand (≤ 10 Linien) und bricht ab.
* **GET `/translations` bestimmt die Quellsprache** beim ersten Abruf (auch anonym — ein Schreibvorgang je Kurs, einmal).
  Zusätzlich zu den geplanten Feldern: `available`, `canRequest`, je Auftrag `automatic`, `linesFailed`, Zeitstempel,
  `lastError`; `jobs` enthält hinter den offenen die 5 jüngsten erledigten.
* **Zurückziehen**: 403 fremder Auftrag, 409 `not-waiting` (Nutzer: nur wartende; Admin: jeder offene, ein
  laufender bricht sofort ab). `PUT comment-language` prüft nur die FORM (`und` erlaubt), nicht die 25er-Liste —
  ein Kurs darf in einer anderen Sprache geschrieben sein.
* **Ergebnis eines Laufs**: `Done` auch mit einzelnen gescheiterten Linien (`LastError`), `Failed` nur, wenn keine
  Linie durchging; Ziel = Quellsprache (inzwischen korrigiert) → `Cancelled` + `same-language`. Der Kurs-Lauf meldet
  jetzt schon ZU BEGINN einen Zwischenstand (Auftrag nennt die offenen Linien sofort).
* **Offen/Frage**: fordert ein Nutzer (Kurs, Sprache) an, für die nur ein WARTENDER Automatik-Auftrag existiert,
  bekommt er diesen zurück (wie geplant) — der behält aber den Automatik-Rang. Hochstufen hieße, ihn dem Nutzer
  zuzurechnen (zählt dann gegen sein Limit). Nicht gebaut, Entscheidung offen.

Gewünscht: Kurse (Bücher/`BookPuzzles`) in weiteren Sprachen durchspielen — Zug-Kommentare,
Linien-Einleitung, Linien-Titel und Kapitelnamen. Heute gibt es Übersetzungen NUR für Partien
(`CommentSets` an `LibraryGameId`/`GameAnalysisId`, siehe CLAUDE.md „Anmerkungen in mehreren Sprachen").
Repertoires sind NICHT Teil dieses Plans (ein PGN-Text je Datei, eigener Umbau).

#### Entscheidungen des Nutzers (2026-09-26, wörtlich zusammengefasst)

1. **Jeder** mit Zugang zum Kurs darf eine Übersetzung anfordern, in **jede** der 25 Oberflächensprachen
   (`SUPPORTED_LANGS` in `core/locale.service.ts`). **Höchstens 1 offener Auftrag je Nutzer** (wartend oder
   laufend), **Admin unbegrenzt**.
2. **Sperrzeiten der Spark gelten auch hier**: Mo–Do 08:00–17:00, Fr 08:00–14:00 (Europe/Vienna). In diesen
   Fenstern läuft KEINE Kurs-Übersetzung.
3. **Angeforderte Kurse haben Vorrang vor dem Bibliothekslauf** (`.jobs/spark-uebersetzung.sh`).
4. **Deutsch und Englisch automatisch für ALLE Kurse**, alle übrigen Sprachen auf Anforderung.
5. **Kapitelnamen und Linien-Titel werden mitübersetzt.**

#### Messwerte (Prod, 2026-09-26)

- 385 Bücher, 378 mit Kommentaren; 140 051 Linien, davon 123 104 kommentiert.
- ~21 Mio. Zeichen `Comment` + ~124 Mio. Zeichen `MoveComments` (JSON samt Überbau).
- Bei **51 549 von 87 035** Linien mit `Comment` steht derselbe Text auch in `MoveComments[-1]` → einmal
  übersetzen, zweimal verwenden.
- `ChessableOid`: 129 920 Zeilen, 125 479 verschieden (Dubletten durch mehrfach importierte Kurse, `_firstkey`-Kopien).
- Spark-Durchsatz ~2 000 Zeichen/min (kleine Stichprobe, 21 Partien in 30 min). Die Automatik de+en über
  den ganzen Bestand ist damit eine Sache von **Wochen bis Monaten** reiner Nachtarbeit — sie ist Hintergrund,
  kein Versprechen. Nur 9 Kurse wurden in den letzten 30 Tagen überhaupt benutzt → benutzte zuerst.

#### 1. Datenmodell (eine Migration, z. B. `CourseCommentTranslations`) — ✅ Stufe A (0.547.0)

- **`CommentSet.BookPuzzleId`** (`int?`, FK → `BookPuzzles`, `OnDelete Cascade`), eindeutiger Index
  `(BookPuzzleId, Language)`. Genau EINER der drei Anker ist gesetzt — die Doku an `CommentSet` entsprechend
  erweitern („Linie eines Kurses").
- **Für Kurse gibt es KEINE Quell-Sätze.** Die Quelle bleibt `BookPuzzle.Comment`/`MoveComments`/`Title`/
  `Chapter`: die Aufbereitung (`PgnImportService`, in-place per oid/LineId) und das nächtliche Chessable-
  Aktualisieren überschreiben genau diese Felder; ein zweiter Quell-Satz müsste ständig nachgezogen werden.
  Kurs-Sätze sind `Origin = Machine` (später `Human`), `TranslatedFrom` = Quellsprache des Kurses, `Model`.
- **`CommentText.SourceHash`** (`string?`, 16 Hex-Zeichen = Präfix von SHA-256 über den NORMALISIERTEN
  Quelltext: `\r\n`→`\n`, Trim). Pflicht bei Kurs-Sätzen, `null` bei Partien. Index auf `SourceHash`
  (für die Wiederverwendung, s. u.). Eine Hilfsklasse `CourseTextHash.Of(string)` — nirgends selbst hashen.
- **Ply-Konvention für Kurs-Sätze** als Konstanten (`CourseTextSlots`, keine magischen Zahlen verteilen):
  `≥ -1` wie `MoveComments` (-1 = Einleitung vor dem ersten Zug), **`-2` = `BookPuzzle.Comment`**,
  **`-3` = `Title`**, **`-4` = `Chapter`**.
- **`Book.CommentLanguage`** (`string?`, max 8): Quellsprache des Kurses. Beim ersten Auftrag per
  `CommentLanguage.Detect` über eine Stichprobe bestimmt (z. B. die ersten ~200 kommentierten Linien, ≤ 20 000
  Zeichen) und gespeichert; nicht bestimmbar → `"und"`. Besitzer/Admin darf sie korrigieren
  (`PUT /api/courses/{id}/comment-language { language }`); eine Korrektur macht vorhandene Sätze NICHT ungültig.
- **`CourseTranslationJobs`** (neu): `Id`, `BookId` (FK Cascade), `Language` (8), `RequestedByUserId` (`int?`;
  `null` = Automatik), `Status` (`Queued=0, Running=1, Done=2, Failed=3, Cancelled=4`), `LinesTotal`,
  `LinesDone`, `LinesFailed`, `CreatedAt`, `StartedAt?`, `FinishedAt?`, `LastError?` (500). Index
  `(Status, CreatedAt)` und `(BookId, Language, Status)`. „Ein offener Auftrag je (Kurs, Sprache)" und „einer
  je Nutzer" im Service erzwingen (MariaDB kennt keinen gefilterten Unique-Index) — rennfest genug, weil ein
  doppelter Auftrag nur doppelt prüft, nicht doppelt übersetzt.

#### 2. Übersetzungskern (Refactor, Verhalten der Partien unverändert) — ✅ Stufe A (0.547.0)

- Aus `CommentTranslationService` den ankerunabhängigen Kern herauslösen (z. B. `CommentTranslator`):
  `(Ply, Text)`-Liste + Quell- und Zielsprache hinein → `Dictionary<int,string>?` heraus. Darin bleiben:
  Portionen (`ChunkChars`), System-/User-Prompt, `Parse`, `PieceLetters.Convert`, Längenprüfung
  (`MinLengthShare`), Sprachprüfung (`CommentLanguage`). `null` = Fehlschlag, nichts schreiben.
  `CommentTranslationServiceTests` müssen ohne Änderung grün bleiben.
- Für Kurse zusätzlich: Längenprüfung nur über die Prosa-Slots (`≥ -2`) und erst ab einer Mindestmenge
  (Titel/Kapitelnamen sind zu kurz dafür); Zusatzregel im Prompt: Partie-Zitate („Carlsen – Anand, Chennai
  2013"), Spielernamen und Eröffnungsnamen in der in der Zielsprache üblichen Form, Überschriften kurz halten.
  Quellsprache `"und"` → Prompt sagt „from the language it is written in", `PieceLetters` nur bei bekannter Quelle.

#### 3. `CourseTranslationService` (neu) — ✅ Stufe A (0.547.0)

- **`TranslateLineAsync(bookPuzzleId, target)`**: lädt die Linie OHNE `Book.Source` (siehe
  `BookSourceIncludeGuardTests`), baut die Quell-Slots (`MoveComments` geparst, `Comment` → -2, `Title` → -3;
  `Chapter` → -4 kommt aus dem Kapitel-Wörterbuch des Kurses, s. u.). Gleicher Text in -2 und -1 → nur einmal
  ans Modell, beide Slots bekommen dieselbe Übersetzung.
- **Nur was fehlt oder veraltet ist, geht ans Modell**: vorhandener Satz (Linie, Zielsprache) → je Slot
  behalten, wenn `SourceHash` zum aktuellen Quelltext passt; fehlende/veraltete Slots übersetzen; Slots, deren
  Quelle verschwunden ist, löschen. Nichts offen → kein Modellaufruf.
- **Erst nachschlagen, dann übersetzen**: für jeden offenen Slot einen vorhandenen `CommentText` mit gleichem
  `SourceHash` in einem Kurs-Satz gleicher Sprache suchen (anderer Import desselben Chessable-Kurses,
  `_firstkey`-Kopie, gleicher Kapitelname) → kopieren.
- **Ein Fehlschlag schreibt für DIESE Linie nichts** (wie bei Partien), der Auftrag zählt `LinesFailed` und
  macht mit der nächsten weiter.
- **`TranslateCourseAsync(bookId, target, progress, ct)`**: (1) `Book.CommentLanguage` bestimmen, falls leer;
  Ziel == Quelle → nichts zu tun. (2) Alle verschiedenen Kapitelnamen des Kurses in EINER Fuhre übersetzen
  (Einheitlichkeit), Ergebnis als Wörterbuch; Wiederverwendung per Hash. (3) Linien in Kursreihenfolge
  (dieselbe Ordnung wie `GetAllPuzzlesAsync`), `CourseTranslation:Parallel` (Vorgabe 4) Linien gleichzeitig mit
  je eigenem Scope/DbContext. (4) Fortschritt alle n Linien in den Auftrag schreiben. (5) Abbruch per Token
  (Sperrzeit beginnt, Dienst stoppt) → laufende Linien verwerfen, Auftrag zurück auf `Queued`; weil alles
  inkrementell ist, überspringt der nächste Lauf das Fertige.
- **Offene Arbeit** eines Kurses = Linien mit übersetzbarem Text, deren Satz fehlt oder einen veralteten/
  fehlenden Slot hat (Hash in C#, je Kurs ≤ ~2 000 Linien — tragbar).

#### 4. Ausliefern (`?lang=`) — ✅ Stufe A (0.547.0)

- **`CourseCommentLocalizer.ApplyAsync(IList<BookPuzzleDto>, lang)`**: EINE Abfrage lädt die Sätze aller
  Linien-Ids in der Sprache; je DTO `Comment` (Slot -2) und `MoveComments[ply]` ersetzen — **nur wo
  `SourceHash` zum Originaltext im DTO passt**, sonst bleibt das Original stehen.
- **`Title`/`Chapter` NICHT ersetzen** — der Kapitelname ist im Frontend ein SCHLÜSSEL (`?chapter=`,
  `chapter-pgn`, Umbenennen, `groupByChapter`, `course-detail.key()`). Stattdessen neue Felder
  **`TitleLabel`/`ChapterLabel`** (`null` = keine Übersetzung). Ebenso `Label` an `CourseManageChapterDto`
  und an der Solver-Kapitelliste (`GET /{bookId}/chapters`).
- Neue DTO-Felder an `BookPuzzleDto`: **`CommentLanguage`** (was tatsächlich kommt), **`CommentLanguages`**
  (was es für die Linie gibt, inkl. Quelle), **`CommentMachine`** (mindestens ein Slot maschinell).
- **`lang` fehlt → Original, exakt wie heute** (alte Clients, Offline-Kopien, Wochenpost, Tagespuzzle).
  Ungültiger Wert → ignorieren.
- Endpunkte mit `lang`: alle, die Kursinhalt zum DURCHSPIELEN ausliefern — mindestens
  `GET /api/courses/{id}/puzzles`, `/{id}/public`, `/{id}/next`, `/{id}/chapters`, `GET /{id}` (Detail),
  `/{id}/flashcards`, die Einzel-/Nächste-/Zufalls-Linie im Buch (`BookPuzzleService`) und der
  Kalkulations-Modus. Vollständige Liste beim Umsetzen per grep erheben und in CLAUDE.md festhalten.
- **Bewusst Original**: Bearbeiten (`/{id}/lines`, Umbenennen, Löschen), PGN-Export (`/pgn`, `/chapter-pgn`,
  Linien-PGN), Tipp-Erzeugung, Wochenpost, Kurs→Repertoire-Umwandlung.

#### 5. Aufträge anfordern (API) — ✅ Stufe B (0.548.0)

- `GET /api/courses/{id}/translations` → `{ sourceLanguage, languages: [{ language, linesTranslated,
  linesTotal }], jobs: [{ id, language, status, linesDone, linesTotal, requestedByMe, queuePosition }],
  quietUntil?, myOpenJob?: { bookId, bookName, language } }`. Zugang wie Kurs ansehen (`CourseAccess`), auch
  anonym lesbar bei öffentlichem Kurs.
- `POST /api/courses/{id}/translations { language }` (Auth) → 202 mit Auftrag. Gründe als `reason` (Seite
  formuliert den Satz): `unsupported-language`, `same-language`, `nothing-to-translate`, `user-limit` (409,
  offener Auftrag des Nutzers — Admin ausgenommen), `not-configured` (kein Text-Modell). Gibt es für (Kurs,
  Sprache) schon einen offenen Auftrag → den zurückgeben (200), KEIN neuer, zählt nicht gegen das Limit.
- `DELETE /api/courses/{id}/translations/{jobId}` → eigenen wartenden Auftrag zurückziehen (Admin: jeden).
- `GET /api/admin/course-translations` (Admin) → Warteschlange + letzte Aufträge (nur Endpoint, keine UI nötig).

#### 6. Warteschlange + Hintergrunddienst — ✅ Stufe B (0.548.0), außer dem Vorrang vor dem Bibliothekslauf (außerhalb des Repos)

- **`CourseTranslationWorker : BackgroundService`** in der API. Schleife: kein Text-Modell konfiguriert →
  schlafen. Sperrzeit → schlafen bis zum Ende (in ≤ 10-min-Schritten). Sonst nächsten Auftrag: erst
  angeforderte (`RequestedByUserId != null`, älteste zuerst), dann Automatik. Immer nur EIN Auftrag gleichzeitig.
  Beim Start hängengebliebene `Running` → `Queued`.
- **Automatik**: `CourseTranslation:AutoLanguages` (Vorgabe LEER = aus; nur Prod bekommt `de,en` über
  Compose-Env `COURSE_TRANSLATION_AUTO_LANGUAGES` — Dev bleibt aus, sonst übersetzt Dev dieselben Kurse ein
  zweites Mal auf der Spark). Ist kein angeforderter Auftrag offen, legt der Dienst EINEN Automatik-Auftrag für
  den nächsten Kurs an, dem die Sprache fehlt: zuletzt benutzte Kurse zuerst (Kursversuche/-ergebnisse), dann
  der Rest; Kurs in dieser Quellsprache → überspringen. Grobe SQL-Vorauswahl („Linien ohne Satz"), die
  Hash-Prüfung macht der Lauf selbst.
- **Nach Aktualisieren/Neu-Aufbereiten/Kapitel-Umbenennen eines Kurses**: für jede Sprache, in der der Kurs
  schon Sätze hat, einen Automatik-Auftrag einreihen (erledigt nur Veraltetes, kostet sonst nichts).
- **Sperrzeiten in der App** (gebaut in 0.546.0 als `Services/QuietHours.cs`, hier nur benutzt): `TextLlm:QuietHours` (Vorgabe `"Mon-Thu 08:00-17:00; Fri 08:00-14:00"`,
  auch in `appsettings.json`) + `TextLlm:TimeZone` (Vorgabe `Europe/Vienna`). Eigene Klasse `QuietHours`
  (`Parse`, `IsQuiet(DateTimeOffset)`, `EndOf(DateTimeOffset)`) mit Tests (Do 16:59/17:00, Fr 13:59/14:00,
  Wochenende, Sommerzeitwechsel, leere Angabe = nie gesperrt). Zeitzonendaten im API-Image prüfen
  (`TimeZoneInfo.FindSystemTimeZoneById("Europe/Vienna")` im Container).
- **Vorrang vor dem Bibliothekslauf** (außerhalb des Repos, macht der Reviewer NACH dem Deploy):
  `.jobs/spark-uebersetzung.sh` startet/beendet den Bibliothekslauf nicht, solange ein ANGEFORDERTER
  Auftrag offen ist (`Status IN (0,1) AND RequestedByUserId IS NOT NULL`); Automatik-Aufträge teilen sich die
  Spark mit dem Bibliothekslauf.

#### 7. Werkzeug — ✅ Stufe A (0.547.0)

- `tools/LibraryImport translate --to <lang> --course <bookId> [--parallel p]` → `TranslateCourseAsync`
  direkt (ohne Auftrag), für Messungen und Nachhilfe von Hand. Env wie beim Bibliothekslauf (`TextLlm__*`).

#### 8. Oberfläche (Angular, Projekt `app`) — ✅ Stufe C (0.549.0)

- `course.service.ts`: `lang` an allen Aufrufen aus Abschnitt 4; `translations`-Aufrufe (lesen, anfordern,
  zurückziehen). `BookPuzzle`-Interface um `commentLanguage`, `commentLanguages`, `commentMachine`,
  `titleLabel`, `chapterLabel`.
- **Sprachwahl je Kurs**, gemerkt je Gerät (`localStorage`, try/catch), Vorgabe: Oberflächensprache, wenn der
  Kurs sie hat, sonst Original. Auswahl (Chips/Menü) auf der Kursseite und im Solver-/Durchblätter-Kopf, wenn es
  mehr als eine Sprache gibt; die Quellsprache heißt „Original".
- Im Kommentar ein Hinweis **„maschinell übersetzt"** (wenn `commentMachine`), ein Klick schaltet aufs Original.
- **Anzeige** überall `chapterLabel ?? chapter`, `titleLabel ?? title` — Schlüssel (Filter, Routen,
  Umbenennen, Kapitel-PGN) bleiben das Original.
- **Übersetzungs-Kasten auf der Kursseite**: vorhandene Sprachen mit Fortschritt („Deutsch · 1 234 / 1 881
  Linien"), laufender/wartender Auftrag („wartet · Platz 3", „läuft · 42 %", „pausiert bis 17:00 — die Spark
  gehört tagsüber der Firma"), Auswahl „Übersetzen in …" über alle 25 Sprachen (Namen wie in der
  Sprachauswahl). Bei `user-limit`: Knopf aus, Hinweis mit Link auf den Kurs, der gerade läuft; zurückziehen möglich.
- **Offline**: die gespeicherte Kopie merkt sich ihre Sprache; weicht die Wahl ab → Hinweis „neu herunterladen".
- i18n-Schlüssel in **en/de/hr** (Parity-Spec), die übrigen 22 Sprachen fallen auf en zurück.

#### 9. Aufräumen — ✅ Stufe A (0.547.0)

- Jeder Pfad, der `BookPuzzles` löscht (`CourseAuthoringService.RemoveLinesAsync`,
  `BookAdminService.DeleteBookAsync`, `CourseService.UploadPersonalCourseAsync`-Rückbau, …; per grep
  vollständig erheben), löscht die `CommentSets` (+Texte) dieser Linien AUSDRÜCKLICH mit (InMemory kaskadiert
  nicht); Buch löschen → `CourseTranslationJobs` mit.

#### 10. Tests (Pflicht, InMemory + MariaDB)

- Kern-Refactor: bestehende `CommentTranslationServiceTests` unverändert grün.
- Linie: übersetzt alle Slots; -1/-2 gleicher Text → ein Modell-Item, zwei Slots; zweiter Lauf ohne Änderung →
  kein Modellaufruf; geänderter Kommentar → nur dieser Slot neu; Fehlschlag → nichts geschrieben;
  Wiederverwendung per Hash aus einem anderen Kurs → kein Modellaufruf.
- Kurs: Kapitelnamen in einer Fuhre; Ziel == Quelle → nichts; Abbruch → Auftrag wieder `Queued`, Fortschritt bleibt.
- Localizer: `lang` fehlt → DTO unverändert; veralteter Slot → Original; `Chapter`/`Title` bleiben, Labels
  gesetzt; `CommentLanguages` korrekt.
- Aufträge: Nutzer-Limit (409), Admin ohne Limit, bestehender Auftrag wird zurückgegeben, `same-language`,
  `unsupported-language`, Zugriff verweigert ohne Kurszugang, Zurückziehen nur eigener.
- Worker: angeforderte vor Automatik; Automatik aus bei leerer Einstellung; Sperrzeit → kein Auftrag startet.
- `QuietHours`: Randfälle wie oben.
- Löschen: Linie/Kurs löschen räumt Sätze + Aufträge ab.
- MariaDB-Integrationstest: Migration, eindeutiger Index `(BookPuzzleId, Language)`, Localizer-Abfrage übersetzt.
- Frontend: Sprachwahl-Vorgabe, Label-Fallback, Übersetzungs-Kasten (Limit-Hinweis), Offline-Sprachhinweis.

#### 11. Doku + Auslieferung

- CLAUDE.md: Abschnitt „Anmerkungen in mehreren Sprachen" um Kurse erweitern (Slots, Hash, Localizer,
  Endpunkte-Liste), REST-Tabelle unter „Kurse", neue Einstellungen unter „Wichtige Konventionen",
  Compose-Env `COURSE_TRANSLATION_AUTO_LANGUAGES` (Vorgabe leer) in den Compose-Dateien im Repo.
- Drei Commits, je Minor-Version: (A) Modell + Migration + Kern + `CourseTranslationService` + Localizer/`lang`
  + Werkzeug, (B) Aufträge + Worker + Sperrzeiten + Endpunkte, (C) Oberfläche. Version erst unmittelbar vor dem
  Commit nach frischem `git fetch` vergeben; Changelog en+de.
- **Nicht im Repo, erst nach Tag + Deploy und nur auf Zuruf**: Prod-`.env`
  `COURSE_TRANSLATION_AUTO_LANGUAGES=de,en`, Anpassung `.jobs/spark-uebersetzung.sh` (Abschnitt 6).

<a id="a17"></a>

### A17 · [x] Teil-Import laedt das ganze Roh-PGN, obwohl nur „leer?" gefragt ist (2026-09-23, ERLEDIGT 2026-11-09 in 0.937.0)

_Nichts mehr offen._

> **Erledigt:** `ImportFileAsync` schliesst den Text nur noch ein, wenn er ersetzt (Vollimport) oder zusammengefuehrt
> (`mergeSourcePgn`) wird. Bei `partial`/`preserveExistingSourcePgn` fragt eine Projektion auf einen bool, ob schon ein
> Text da ist; ein leerer wird ueber einen angehaengten Stub erstmalig gesetzt (UPDATE der einen Spalte). Allowlist in
> `BookSourceIncludeGuardTests` nachgezogen, Verhalten in `BookSourceTests` festgehalten.

`PgnImportService.ImportFileAsync` laedt das Buch IMMER mit `.Include(b => b.Source)` — auch bei
`partial`/`preserveExistingSourcePgn`, wo vom gespeicherten Text nur `string.IsNullOrEmpty` gebraucht
wird (ein vorhandener Text wird dort nie ersetzt). Der Live-Append des Browser-Imports
(`ChessableImportService.AppendLiveCoreAsync`, `partial: true`) laeuft JE LINIE bzw. je Kapitel-Chunk
durch diesen Weg und zieht damit jedes Mal das komplette `SourcePgn` (bis zu 6 MB) aus der DB, nur um
festzustellen, dass es nicht leer ist. Kein Rueckschritt durch das Tabellensplitting (0.508.3) — vorher
kam der Text ueber `Book` genauso mit —, aber jetzt sichtbar.

Vorschlag: die Leer-Pruefung per SQL (`_db.BookSources.Where(s => s.Id == id).Select(s => s.SourcePgn != null
&& s.SourcePgn != "")`), `.Include(b => b.Source)` nur, wenn tatsaechlich ueberschrieben wird; beim
erstmaligen Setzen reicht dann ein Stub (`Attach(new BookSource { Id })` + Zuweisung → UPDATE der einen
Spalte). Die Allowlist in `BookSourceIncludeGuardTests` entsprechend anpassen.

<a id="a18"></a>

### A18 · [ ] Kurs-Cache bei piratechess wird beim laufenden Browser-Import nicht mehr geschrieben (2026-09-19)

_Nichts mehr offen._

Seit 0.484.0 wird jeder Chunk EINZELN geparst. Der finale Chunk traegt weiterhin `courseJson` +
`complete: true`, enthaelt aber nur noch seine eigenen Kapitel — piratechess sieht eine andere
Kapitelzahl als im Kurs-JSON und legt den Kurs folglich NICHT als Ganzes im Cache ab. Der
LINIEN-Cache (der wertvolle Teil, er spart die Chessable-Abrufe) fuellt sich unveraendert bei jedem
Chunk.

Wenn der Kurs-Cache wieder gebraucht wird: kleiner Endpunkt bei piratechess
(`course/cache-complete` mit bid + courseJson), den der finale Chunk ruft, sobald alle Linien der
Kursstruktur im Linien-Cache liegen. Bewusst nicht mitgebaut — der Fall trat bisher ohnehin nur bei
Importen auf, die ganz durchliefen.

<a id="a19"></a>

### A19 · [x] Puzzle mit ungueltiger Zugfolge friert den Solver still ein (2026-09-13, ERLEDIGT 2026-11-09 in 0.937.0)

_Nichts mehr offen._

> **Erledigt, beide Stellen:** der CSV-Import spielt jede Zugfolge auf der FEN nach (`WorkSanitizer.PositionError`)
> und verwirft unpassende Zeilen — Antwort `{ imported, rejectedInvalidMoves, rejectedLineNumbers }` (erste zehn
> Zeilennummern). Der Solver faengt den Wurf beim Vorspiel-/Setup-Zug und geht in `ERROR` mit der Meldung
> `solver.status.invalidPuzzle` (Standard: „Naechstes Puzzle", Kurs/Wochenpost: „Ueberspringen").

Gefunden im E2E-Lauf: sechs der zehn Seed-Puzzles (`e2e/fixtures/test-puzzles.csv`) trugen Zuege,
die zu ihrer FEN nicht passen — der Admin-CSV-Import (`POST /api/admin/puzzles/import`) hat sie
ohne Widerspruch angenommen, und `GET /api/puzzles/random` lieferte eines davon aus (in 0.475.13
ersetzt). Der Solver spielt den Setup-Zug in einem `setTimeout` (`BasePuzzleSolver.setupSolver`);
chess.js wirft dort `Invalid move`, und die Karte bleibt fuer immer auf „Watch the opponent's
move…" — keine Fehlermeldung, kein Weiter-Knopf. Echte Lichess-Puzzles sind geprueft, aber jeder
Import-Weg ohne Pruefung kann so etwas einschleusen. Zwei Stellen:

* **Import**: Zugfolge gegen die FEN nachspielen und ungueltige Zeilen verwerfen (mit Zaehler in
  der Antwort).
* **Solver**: den Wurf im Setup-Zug fangen und in den `ERROR`-Zustand gehen, statt haengen zu bleiben.

<a id="a20"></a>

### A20 · [~] Kommentare mehrsprachig — GEBAUT in 0.472.0/0.472.1, zwei Reste (2026-09-11)

_Nichts mehr offen._

Umgesetzt: Zerlegung (`CommentSplit`), Ablage (`CommentSets`/`CommentTexts`), Umschalten am Brett,
Uebersetzen ueber `tools/LibraryImport translate`. Offen geblieben sind zwei Dinge, beide bewusst:

* **Kein Knopf in der Oberflaeche fuer „uebersetzen lassen".** Heute ist das ein Wartungsbefehl.
  Ein Knopf braucht eine Antwort auf „wer darf das, und was kostet es" — jede Uebersetzung ist ein
  Modellaufruf, und der Bestand hat 94 898 kommentierte Partien.
* **`Anthropic:ApiKey` steht im RookHub-Stack noch nicht.** Ohne ihn passiert beim Uebersetzen
  nichts (der Rest laeuft unveraendert). Den Schluessel setzt der Nutzer selbst, wie bei den
  Web-Push-Schluesseln.

Der urspruengliche Plan mit allen Messungen:

<a id="a21"></a>

### A21 · [x] Plan: Kommentare mehrsprachig (2026-09-11)

_Noch offen in `TODO.md`: E29._

Gewuenscht: beim Durchspielen einer Meisterpartie die Sprache der Kommentare umschalten, und
Partien zusaetzlich uebersetzen lassen. Der Vorschlag des Nutzers — **getrennt in der Datenbank
ablegen, statt PGN zu schreiben** — ist richtig, und zwar aus mehr als Bequemlichkeit: das PGN ist
die QUELLE (Herkunft: gekaufte Sammlung, `SourceTitle`/`SourceVersion` stehen drin). Wer eine
Uebersetzung hineinschreibt, kann Quelle und Zutat nie wieder auseinanderhalten, und ein erneutes
Einlesen der Datei wuerde sie verwerfen.

**Was im Bestand wirklich drinsteht (gemessen 2026-09-11 an allen 130 572 Zeilen):**

| Befund | Zahl |
|---|---|
| Partien mit `[%lang`-Marker | **0** |
| Partien mit irgendeinem `[%`-Marker | 55 618 (`cal` 41 430, `evp` 3 904) |
| vom Sprachtest als zweisprachig erkannt | 1 509 (`en,de` 1 292 · `de,en` 217), dazu `fr,nl` 95, `fr,hu` 38 |

Das ist die entscheidende Nachricht: **ChessBase haengt die Sprachen im PGN-Export einfach
aneinander**, ohne Trennzeichen. Ein Kommentar sieht so aus (CBM 212, Van Foreest):

> `{The day before both Arjun and myself had lost our games. ... Am Tag zuvor hatten sowohl Arjun
> als auch ich unsere Partien verloren. ...}`

Die Grenze muss also GEFUNDEN werden. Zwei Signale, beide im Bestand vorhanden:
1. **Satzweise Spracherkennung** — `Services/Library/CommentLanguage.cs` kann das schon, nur bisher je
   Partie statt je Satz.
2. **Die Figurenbuchstaben**, und die sind das schaerfere Signal: die englische Haelfte schreibt
   `8.Be3` und `8...Ng4`, die deutsche `8.Le3` und `8...Sg4`. Der Wechsel des Buchstabensatzes
   INNERHALB eines Kommentars ist eine harte Grenze.

Regel dazu: **im Zweifel NICHT schneiden.** Ein halbierter Satz ist schlimmer als ein zweisprachiger
Block — der Block bleibt dann ganz und zaehlt zur Hauptsprache der Partie.

#### Ablage (Vorschlag)

```
CommentSets                  EIN Satz Kommentare in EINER Sprache zu EINER Partie
  Id
  LibraryGameId?             geteilt ueber alle Analysen derselben Bibliothekspartie, ODER
  GameAnalysisId?            eine selbst eingeworfene Partie (genau EINES von beiden)
  Language                   'en' | 'de' | …
  Origin                     Source | Machine | Human
  TranslatedFrom?  Model?    Vorlage und Womit — damit ein spaeterer Lauf nachbessern kann
  Status                     Draft | Ready
  UNIQUE (LibraryGameId, Language) bzw. (GameAnalysisId, Language)

CommentTexts                 die Zeilen darin
  CommentSetId (Cascade), Ply (wie GameAnalysisPosition.Ply, -1 = Einleitung), Text
  UNIQUE (CommentSetId, Ply)
```

Warum ein SATZ und nicht bloss Zeilen mit Sprachspalte: die Herkunft (Quelle? Maschine? welches
Modell?) gehoert EINMAL je Sprache hin und nicht an jede Zeile, ein Uebersetzungslauf schreibt
einen Satz am Stueck, und „Sprache umschalten" ist dann eine Abfrage statt eines Filters ueber
Zeilen unterschiedlicher Herkunft.

**Warum die Bibliothekszeile der Anker ist**, wo es eine gibt: fordern zwei Leute dieselbe Partie
an, entstehen zwei Analysen — eine Uebersetzung je Analyse waere dieselbe Arbeit zweimal bezahlt.
Eigene eingeworfene Partien haben keine Bibliothekszeile und haengen deshalb an der Analyse.

#### Schritte

1. **`tools/LibraryImport comments`** — liest die PGNs, zerlegt je Halbzug, trennt zweisprachige
   Bloecke und schreibt `Origin = Source`. Wiederholbar, ruehrt das PGN nicht an.
2. **Ausliefern** — `GuessSessionService.CommentsAsync` sucht zuerst einen Satz in der gewuenschten
   Sprache und faellt sonst auf das PGN zurueck (heutiges Verhalten, also kein Bruch fuer den
   Altbestand). Das Sitzungs-DTO nennt die verfuegbaren Sprachen.
3. **Umschalten** — Sprach-Chip ueber dem Kommentar; Vorgabe ist die Oberflaechensprache, wenn es
   sie gibt, sonst die Hauptsprache der Partie. Die Wahl merkt sich das Geraet.
4. **Uebersetzen** — Hintergrund-Auftrag je Partie ueber den schon vorhandenen `Anthropic:ApiKey`
   (derselbe Weg wie die Puzzle-Tipps). EIN Aufruf je Partie mit allen Halbzuegen, nicht einer je
   Kommentar: nur so bleiben Figurennamen und Eroeffnungsbegriffe innerhalb einer Partie gleich.
   Ergebnis `Origin = Machine` und im Brett als maschinell gekennzeichnet — eine Uebersetzung, die
   sich als die Anmerkung des Grossmeisters ausgibt, ist eine Falschaussage ueber die Quelle.
5. **Die Liste** kann mitsagen, welche Sprachen es gibt (`LibraryGame.Languages` steht schon da).

Offen und bewusst noch nicht entschieden: ob Nutzer eine Uebersetzung von Hand verbessern duerfen
(`Origin = Human`) — die Ablage kann es, die Oberflaeche dafuer ist eine eigene Aufgabe.

<a id="a22"></a>

### A22 · Kalkulations-Serie (Noel) — eigener Bereich, terminierte Ausgaben (geplant, Design bestätigt 2026-08-19)

_Noch offen in `TODO.md`: E22._

Eigener Bereich à la Wochenpost, PRIVAT. Positionen = Calc-Positionen wiederverwendet (Trainings-UI/
Grading/Bäume/Punkte geschenkt); der Bereich ist die Termin-/Verteiler-/Video-/Tester-Schicht.
Noel = Calc-Buch 403, Wochen = Datums-Kapitel (je 6 Stellungen), heute öffentlich (`/noel`).

**Modell (neue Tabellen):**
- `CalcEdition` (BookId, Chapter [= Wochen-Kapitelname], VideoUrl?, PublishAt, TesterPreviewAt?, Title?,
  CreatedAt, UpdatedAt; UNIQUE (BookId, Chapter)). KEIN Kaskaden-FK auf Book-Löschung erwägen (wie WeeklyPost).
- `CalcSeriesMember` (BookId, UserId, IsTester bool, CreatedAt; UNIQUE (BookId, UserId)) = privater Verteiler + Tester-Häkchen.
- `CalcEditionView` (CalcEditionId, UserId, ViewedAt; UNIQUE (EditionId, UserId)) = „gesehen".

**Gating (in CalculationService.GetBookAsync/GetPublicBookAsync + CalcPosition-Zugriff):** eine Woche
(Kapitel) ist sichtbar, wenn eine CalcEdition existiert UND now≥PublishAt (Mitglied) bzw. now≥TesterPreviewAt
(Tester); sonst Entwurf/versteckt (nur Owner/Admin sieht alles). Kapitel OHNE Edition = altes Verhalten
(Übergang). Zugriff privat: statt Book.IsPublic gilt CalcSeriesMember (Owner/Admin immer).

**Phasen:**
1. ✅ CalcEdition + CRUD (Video + PublishAt/TesterPreviewAt) + DATUMS-Gating (Woche versteckt bis PublishAt,
   für alle; Owner/Admin sieht Entwürfe). Backend v0.361.0, Frontend v0.362.0 (Kurs-Detailseite: Verwalter
   plant/bearbeitet je Kapitel eine Ausgabe über den Kapitel-Menüpunkt; Betrachter sieht „Video ansehen"-Link
   bzw. Freigabe-Datum). Endpoints `GET/PUT /api/calc-editions/{bookId}`, `GET .../manage`, `DELETE .../{id}`.
   Noch kein privater Verteiler (Gating hängt weiter an Datum, nicht an Mitgliedschaft).
2. ✅ Backend (v0.363.0): Tabelle `CalcSeriesMembers` (BookId, UserId, IsTester; UNIQUE) + Mitglied-CRUD
   (`GET/PUT /api/calc-editions/{bookId}/members`, `DELETE .../{userId}`, per Benutzername). Zugriff privat:
   Mitgliedschaft ist zusätzlicher Pfad in `CourseAccess.CanAccessAsync` → sobald das Buch nicht mehr IsPublic
   ist, sehen nur noch Mitglieder (+ Owner/Admin/Share/Gruppe). `isTester` ins Gating verdrahtet (Tester sehen
   Wochen ab TesterPreviewAt).
   ✅ Phase 2b (v0.364.0): Verwaltungs-UI — „⋮"-Menü der Kurs-Detailseite → „Serien-Verteiler"-Dialog
   (Mitglieder per Benutzername hinzufügen, Tester-Häkchen je Mitglied, entfernen). `/noel` von öffentlich
   auf privat umstellen bleibt eine reine Daten-Aktion (Book.IsPublic=false setzen, sobald der Verteiler
   steht) — kein Code.
3. Gesehen-Tracking (CalcEditionView) + Benachrichtigung (In-App/Mail an Liste bzw. Tester zum Termin).
   ✅ Phase 3a Backend (v0.365.0): Tabelle `CalcEditionViews` (CalcEditionId, UserId, ViewedAt; UNIQUE) +
   Migration; Auto-Erfassung in `CalculationService.GetPositionAsync` (nur Verteiler-Mitglieder, einmalig je
   Ausgabe+Nutzer; Owner/Admin/öffentliche Betrachter zählen nicht) + Übersicht `GET /api/calc-editions/{bookId}/views`.
   ✅ Phase 3b Backend (v0.367.0): `CalcSeriesAnnounceScheduler` (HostedService, 5 min) + `CalcSeriesAnnounceService`
   kündigen freigegebene Wochen IN-APP (`calc_series_edition_released`) an: Tester zum `TesterPreviewAt`, alle übrigen
   zur `PublishAt` (Tester nicht doppelt). Idempotenz-Marker `CalcEdition.TesterAnnouncedAt`/`PublishAnnouncedAt`.
   BEWUSST kein Mail-Kanal (kein Mail-Opt-out-Modell → wäre unerbetenes Bulk-Mailing; andockbar sobald Opt-out da).
   ✅ Phase 3c Frontend (v0.366.0): „Gesehen"-Anzeige (N/M) im Verteiler-Dialog.
   → Kalkulations-Serie (Noel) damit funktional KOMPLETT (Phase 1–3). Offen nur optional: Mail-Kanal (braucht Opt-out).

Tester-Rückmeldung: nur mündlich (kein Melden-Knopf). Kommentare pro Stellung = bestehendes BookPuzzle.Comment.
Admin-UI: eigener Bereich (Route/Tab) analog Wochenpost-Verwaltung; Viewer: Serien-Seite mit Ausgaben-Liste
(Video + Status), freigegebene Ausgabe öffnet den bestehenden Calc-Trainer aufs Wochen-Kapitel.

## Oberfläche und Frontend

<a id="a23"></a>

### A23 · [~] Ganze Kachel klickbar (`rh-tile`) — gebaut in 0.997.0–0.999.0, Reste (2026-11-19)

_Noch offen in `TODO.md`: K13, K14, K16, K18, E17, E45, E46._

Gebaut: Baustein `rh-tile` / `rh-tile-target` (`src/frontend/app/src/_tile.scss`), Regel `docs/DESIGN.md` 5.2, Anleitung
`docs/frontend/ganze-kachel-klickbar.md`, Treffertest `src/app/testing/tile-hit.ts`. Umgestellt: Startseite, Repertoire-,
Kurs-, E-Book-, Trainerstunden-, Wochenpost-, Punktepartie-, Analyse-, Rekonstruktions-, Favoriten- und
Aufgabenblatt-Karten, Turnierkarte + Merkliste, ClubHub-Kartei + Gruppen. Offen bzw. bewusst nicht gemacht:

- **Entscheidungen, die der Nutzer anders wollen könnte:** (1) Kurskarte: die Fläche gehört dem Titel-Link (Detailseite),
  nicht „Der Reihe nach“ — wie bei den Kurs-Zeilen der Startseite. (2) Woodpecker-Kachel im Zustand „bereit“: die Fläche
  führt zur Übersicht, „Zyklus N starten“ bleibt dem Knopf vorbehalten (ändert Daten, die Frist beginnt). (3) Favoriten:
  die Fläche gehört der ersten Aktion „Nochmal lösen“.
- **Bewusst keine Kachel** (DESIGN Abschnitt 10): „Stellungen merken“ (Titel-Link → Quelle, Knopf → Analysebrett — kein
  eindeutiges Hauptziel), Woodpecker-Übersicht (eine Inhaltskarte mit Zyklustabelle), Zeilen von Punktepartie-Liste,
  Katalog und „Ähnliche Meisterpartien“ (Listen, deren Startknopf etwas anlegt), Freundeszeilen (mehrere gleichrangige
  Ziele), Partienliste (Tabelle).
- **Klick am Container ohne echtes Ziel** (vorbestehend, nicht angefasst): Analyseaufträge (Kopf `role="button"` mit
  `stopPropagation` an den Knöpfen), Rekonstruktions-Teile und Endlos-Verlauf am Handy (`(click)` an der Karte, kein
  Tastaturziel). Beim Anfassen auf `<button class="rh-tile-target">` umstellen.
- **Spielweise-Dialog bleibt nach „Zurück“ stehen** (vorbestehend, beim Durchklicken am 19.11. gefunden, auch mit dem
  Stand vor der Umstellung nachgestellt): `/weekly` → „Durchspielen“ → Browser-Zurück, bevor der Dialog bedient wurde —
  der Dialog samt Abdunklung liegt dann über der Wochenpost-Liste. Vermutlich öffnet `SolveModeService.openDialog` erst
  nach dem Laden und ohne `closeOnNavigation`; nicht untersucht.
- **`title` an gekürztem Text unter der Fläche** erscheint nicht mehr (Repertoire-Karte `.rep-name`, Woodpecker-Übersicht
  nicht betroffen). Der volle Name steht nach dem Klick auf der Seite; eine Alternative wäre, lange Titel zweizeilig zu
  setzen.
- **UI-Sweep prüft keine Trefferflächen.** Das Prüfskript der Umstellung (Treffertest je Kachel im echten Browser, auch
  Chromium 111) lag nur im Sitzungs-Scratchpad; als Sweep-Prüfung „Kachel: Fläche trifft Hauptziel“ (`checks.mjs`) wäre
  es dauerhaft.
- **Lokal und CI testen in verschiedenen Chrome-Fassungen** (CI rot nach 0.999.0, behoben in 0.999.2): die CI nimmt das
  `google-chrome` des Runners (157), `karma.conf.js` lokal die Puppeteer-Shell 149 — in 157 zählt gerundetes Abschneiden
  beim Treffertest, zwei E-Book- und ein ClubHub-Treffertest maßen deshalb neben der Karte. Die Testhilfe misst jetzt in
  der sichtbaren Form. Ein Chrome for Testing 157 liegt unter `~/.cache/puppeteer/chrome/linux-157.0.8103.78/` (408 MB,
  nur per `CHROME_BIN`). Offen: ob die lokale Vorgabe der CI folgen soll (z. B. die 157er-Shell in den Ordner
  `chrome-headless-shell/` legen — dann nimmt jede Sitzung sie von selbst) und ob die CI eine FESTE Fassung bekommt,
  statt mit dem Runner-Image zu wandern.
- **Nicht im echten Browser durchgeklickt** (keine Dev-Daten; nur Specs): Woodpecker-Kachel „bereit“/„Pause“,
  Repertoire-Liste offline, E-Book-Sammlungskarte, Wochenpost mit aufgeklappter Bestenliste, Karten-Popup und
  Kalenderfenster der Turnierseite.

<a id="a24"></a>

### A24 · [~] Link-Vorschau: Vorschaubilder für geteilte Seiten — gebaut 2026-11-09 in 0.938.0, Reste bewusst offen

_Noch offen in `TODO.md`: K26, K27, G4, E42, E43._

Gebaut (Details `docs/api/link-vorschau.md`): Karten mit Text für Partie (+ `?ply=`), Repertoire-Linie, Rekonstruktion,
Aufgabenblatt, Puzzles (Löser-Sicht statt Gegner-Sicht), Tagespuzzle mit Datum, Wochenpost, geteilte Stellung
`/analysis?fen=`, LeagueHub-Begegnung `/s/{token}` und Ligapartie `/partie/{token}` (eigene Site `leaguehub`).
Offen, bewusst nicht gemacht:
- [ ] Turnier `/t/{id}` und Kalendereintrag als Karte mit Text (heute textfreie Grundstellung + Name/Eckdaten im Meta)
- [ ] Vereinspartie über Liga-Link auf RookHub (`/s/{token}/club-games/{id}`) — die Prüfung „Partie hängt an der Begegnung
      des Links" steckt privat in `LeagueShareClubController`; erst in einen Dienst ziehen
- [ ] Öffentliche Kurse `/{slug}` (`/{slug}/{kapitel}`): Weiche müsste jedes Einzelsegment an die API schicken
- [ ] `/maxims`, `/guess/{id}`, E-Book-Titelbild öffentlicher Bücher; allgemeine Standard-Vorschau (og-Tags in der
      index.html) für RookHub, LeagueHub, ClubHub — heute ohne jede Vorschau auf allen übrigen Seiten
- [ ] Schrift: Karten mit DejaVu Sans; Roboto/Barlow als TTF einbetten, falls die Marke enger sitzen soll
- [ ] Sprache: RookHub-Karten englisch (wie Trainingskarte); die alte Partie-Beschreibung ist noch deutsch — vereinheitlichen?

<a id="a25"></a>

### A25 · [x] Lange Hilfetexte gehoeren nicht in einen Hover-Tooltip (erledigt 1.192.0: ab 280 Zeichen Dialog, DESIGN 5.11)

_Nichts mehr offen._

Gemeldet 2026-09-07: der Publikums-Hilfetext des Turnierkalenders brach mitten im Satz ab. Ursache
war die fehlende Hoehenbegrenzung der Tooltip-Flaeche — sie wuchs ueber den Bildschirm hinaus und
wurde ohne jeden Hinweis abgeschnitten. Behoben in 0.430.1 (`max-height: min(60vh, 420px)` +
Bildlauf + `pointer-events: auto` an `.hh-tooltip`), damit ist der Text vollstaendig erreichbar.

Die eigentliche Frage bleibt offen: ein Text mit fuenf Absaetzen (700+ Zeichen) ist in einem
Hover-Tooltip am falschen Ort — dass man darin rollen KANN, sieht man ihm nicht an.
`HelpHintComponent` koennte ab einer Laenge (~280 Zeichen) statt des Tooltips einen kleinen Dialog
oeffnen. NICHT sofort gemacht, weil die Komponente in RookHub an vielen Stellen steckt und ein
`MatDialog` in ihr die Specs aller Eltern-Komponenten anfasst — das ist eine eigene, saubere
Aenderung samt Durchsicht der betroffenen Tests, kein Nebenbei.

<a id="a26"></a>

### A26 · UI-Review 2026-07-26 (Überladung) — ABGESCHLOSSEN (Welle 1 v0.317.3, Welle 2 v0.318.0+v0.334.0, Welle 3 v0.335.0)

_Noch offen in `TODO.md`: E50._

Praktisches Oberflächen-Review (Seiten headless gerendert **und vermessen**, Prod anonym + Dev eingeloggt,
1440×900 und 390×844; Screenshots waren einmalig im Session-Scratchpad). Befund: „überladen" trifft nicht
überall zu — `/analysis` ist gut sortiert, die Kurs-Karte nutzt bereits Primär-Aktion + Overflow-Menü. Die
Dichte konzentriert sich auf **Solver, Endless-Start und Trainingsziele** und folgt drei Mustern:
(1) dieselbe Aussage mehrfach, (2) alles gleichzeitig statt gestuft, (3) kein Seiten-Container.

**Welle 1 = erledigt in v0.317.3** (Handy-Overflow ausgeloggt, 3 rohe i18n-Keys, Karten-Abstände +
abgeschnittenes Label auf den Trainingszielen, Endless-Kurvenmarken, doppelte Zug-Anzeige, Null-Statistik,
leere Karte auf /analysis).

**Welle 2 — ERLEDIGT** (Reiter/Endless/Kapitelzeile v0.318.0; Aktionsleiste + Hilfetexte v0.334.0):
- [x] **Eine Aktionsleiste statt vier Karten im Solver** → **erledigt v0.334.0**: neue
  `PuzzleActionBarComponent` (Rating-Pille + Tags-Toggle + kontextuelle Knöpfe + Teilen + ⋮-Menü mit
  Letztes-ansehen/-lieben, Endlos, Einstellungen) ersetzt in allen 3 Modi Rating-Card, Last-Actions,
  Endlos-Knopf und Bottom-Actions; `puzzle-rating-card` gelöscht, Zahnrad aus der Status-Card entfernt.
  Tipp/Bewertung/Aufgeben bleiben bewusst an Ort (Brett-Leiste bzw. Your-Turn-Zeile im Status) — sie
  sind zustandsgebunden, die statischen Karten drumherum waren die eigentliche Überladung.
- [x] **Endless-Start stufen** → **erledigt v0.318.0**: Engine-Tiefe, beide Schwellen und die
  Kurvenvorschau liegen unter einem zugeklappten „Feineinstellungen"; sichtbar bleiben Start, Start-Rating,
  Themen-Vorlagen und Themen. Zugeklappt 844 px statt 1233 px. (Offen geblieben: die Stockfish-Tiefe ganz in
  die Puzzle-Einstellungen zu verschieben — sie gilt geräteweit, nicht pro Lauf.)
- [x] **Trainingsziele in Tabs** → **erledigt v0.318.0**: vier Reiter `Ziele | Verlauf | Erfassen |
  Chessable` (Vorlagen zu „Erfassen" gezogen, Tracker/Tageshistory nach „Verlauf" — sonst wäre Reiter 1
  wieder 1000 px lang geworden). Aktiver Reiter in der URL (`?tab=history`), Inhalt lazy je Reiter.
  Gemessen (Handy, leeres Konto): 1569 → 844 px, 5 → 2 Karten, 15 → 8 interaktive Elemente.
- [x] **Kurs-Kapitelzeile entdichten** → **erledigt v0.318.0**: ein Play-Knopf je Kapitel (startet im
  zuletzt genutzten Kursmodus aus `CourseProgress.LastMode`), Alternativen (sequenziell/zufällig/durchsehen)
  im ⋮-Menü der Zeile. **Noch nicht mit echten Daten gegengesehen** — das Testkonto auf Dev hat keine
  freigegebenen Kurse; nur Unit-Tests + Prod-Build.
- [x] **Hilfetexte → Tooltip/Hilfe-Icon** → **erledigt v0.334.0**: neue `HelpHintComponent`
  (shared/help-hint, ?-Icon + Klick-Tooltip, globale `.hh-tooltip`-Klasse); Trainingsziele-Ziel-Karte
  (dailyHint+playHint) und Offline-Aktivitäten-Intro umgestellt. Endless-Hilfe war schon ein Overlay,
  Rest der App hatte nach v0.318.0 keine Absatz-Stapel mehr (per Regex über alle Templates geprüft).
  Bei künftigen Karten: HelpHintComponent statt `<p class="muted">`-Absätzen verwenden.

**Welle 3 — ERLEDIGT (v0.335.0):**
- [x] **Globaler Seiten-Container** → **erledigt v0.335.0**: War organisch schon fast da (alle Seiten
  haben inzwischen eigene `max-width`-Container, das Brett skaliert seit den Vollbild-Arbeiten via
  `min(60vw, 820px, 100vh-180px)`). Rest vereinheitlicht: globale CSS-Variable `--page-max-width`
  (1240px, `styles.scss`); die drei zuvor randlosen Brett-Seiten (Standard/Buch/Endless, vorher
  `min(1400px, 96vw)` ≈ randlos bei 1440px) binden daran. Admin bleibt bewusst 1400px (Tabellen).
- [x] **Dashboard-Default kuratieren** → **erledigt v0.335.0**: `DEFAULT_VISIBLE` auf den
  Trainings-Kern reduziert (puzzles, weekly, pinnedCourses, courses, trainingGoals — 4 Kacheln +
  bedingte Pinned-Kachel); repertoires + leaderboards jetzt Standard-aus. Gespeicherte
  Personalisierungen bleiben unangetastet (Load-Pfad respektiert `rookhub_dashboard_layout_v2`).
- [x] **Designregel festschreiben** → **erledigt v0.335.0**: „UI-Dichte-Regel" in `CLAUDE.md`
  (Wichtige Konventionen, vor „Puzzle-Modi konsistent halten"): 1 primäre Aktion, ≤3 sekundäre,
  Rest ⋮; HelpHint statt Absatz-Stapeln; Container an `--page-max-width`; neue Dashboard-Kacheln
  nicht in `DEFAULT_VISIBLE`.

<a id="a27"></a>

### A27 · HTTP-Antworten loesen keine Aenderungserkennung aus (gemessen 2026-09-06, v0.413.2)

_Nichts mehr offen._

`provideHttpClient()` benutzt seit Angular 20/22 von sich aus **`fetch` statt `XMLHttpRequest`**
(nachgemessen im laufenden Build: 0 XHR, alle `/api`-Aufrufe ueber fetch, obwohl `withFetch()`
nirgends im Code steht). zone.js patcht fetch zwar, aber die Fortsetzung nach dem Lesen des
Antwort-Stroms laeuft in der ROOT-Zone: im Abonnenten ist `NgZone.isInAngularZone() === false`.
Eine gewoehnliche Feldzuweisung loest damit KEINEN Durchlauf aus — und genau darauf ist diese
Anwendung gebaut (einfache Felder, Default-Change-Detection, kaum Signale).

Sichtbar wurde es an der stillsten Seite: die Turnier-Detailseite blieb im Ladezustand stehen,
obwohl die Daten da waren. Behoben wurde dort der EINZELFALL (Anzeigezustand als Signale —
Signal-Schreibvorgaenge melden sich beim Planer selbst und sind zonen-unabhaengig).

**Was noch offen ist:** alle uebrigen Seiten haengen weiter davon ab, dass kurz nach der Antwort
irgendetwas anderes einen Durchlauf ausloest (eine Animation, ein Material-Overlay, das Nachladen
einer Sprachdatei). In Produktion faellt das heute nicht auf, im Dev-Server sehr wohl. Es ist der
wahrscheinlichste Grund fuer „die Seite braucht gefuehlt lange, bis etwas erscheint".

Zwei Wege wurden PROBIERT und wieder verworfen, weil sie das beobachtete Verhalten nicht behoben
haben (die Messungen sind reproduzierbar):
- Ein Interceptor, der die Antwort per `NgZone.run` zurueck in die Zone holt: der Abonnent lief
  danach nachweislich in der Zone (`isInAngularZone() === true`), ein Durchlauf kam trotzdem nicht.
- Zusaetzlich ein ausdrueckliches `ApplicationRef.tick()` je Antwort — auch synchron direkt nach
  dem Abonnenten: die Liste im `mat-tab` blieb leer. Ein `detectChanges` auf der Komponente selbst
  (Angular-Devtools `applyChanges`) rendert dagegen sofort. Das deutet darauf hin, dass der Inhalt
  als verpflanzte Ansicht in einem OnPush-Vorfahren (`MatTabBody`) haengt und nur ueber
  `markForCheck` der DEKLARIERENDEN Komponente erreicht wird — also ueber Signale.

**Naechster Schritt (bewusst nicht unbeaufsichtigt gemacht):** die Anzeige-Zustaende der
haeufig benutzten Seiten auf Signale umstellen, beginnend bei denen, deren Inhalt in einem
`mat-tab` liegt (`TournamentDirectoryComponent`). Das ist mechanisch, aber breit — und eine
falsche Stelle faellt erst im Betrieb auf, deshalb gehoert es in einen eigenen, gepruefen Durchgang.

## Spielervorbereitung, LeagueHub und ClubHub

<a id="a28"></a>

### A28 · [~] Spielervorbereitung: „Frühere Vorbereitungen“ auf `/prep` — gebaut in 0.995.0, Reste (2026-11-19)

_Noch offen in `TODO.md`: K31, G6, E39, E40, B19._

Gebaut: `GET /api/prep/history` (`PrepHistoryService`) + Abschnitt unter dem Suchfeld (`prep-search.component`), Doku in
`docs/api/spielervorbereitung.md`. Gegenprobe am Bestand des Betreibers (Prod, nur gelesen, 19.11.): alle neun „Prep: …“
lösen direkt auf — zwei über die Id, drei über die FIDE-ID, vier ältere über den Namen (je genau ein Spieler). Offen:

- **Ligaspieler, die nicht im Partiebestand stehen** (`league:<FIDE>` ohne Treffer in `PrepPlayers`): die Zeile setzt die
  Suche auf den Namen und findet dann niemanden — den Spieler gibt es nur in LeagueHub. Der direkte Weg wäre ein Link auf
  seine LeagueHub-Karte (`leagueHubUrl`, nur mit `league.view`); dafür müsste die Antwort den Gegner-Schlüssel mitgeben.
- **Namens-Zwilling zählt als zweiter Spieler:** heißt im Bestand genau EIN FIDE-Spieler so und daneben sein Zwilling
  ohne FIDE-ID, bleibt ein älterer Eintrag (nur Name) unaufgelöst. Denkbar: dann den FIDE-Spieler nehmen, wie
  `PrepCardService.TwinAsync` den Zwilling zuordnet — bewusst nicht gebaut (Vorgabe: nur bei genau einem).
- **UI-Sweep zeigt die Liste nicht:** `claude-dev` hat auf Dev kein „Prep: …“-Repertoire (geprüft 19.11.), das normale
  Testkonto kein `prep.view`. Ein Seed in `tools/ui-sweep/seed.mjs` ist nicht angelegt — ein weiteres Repertoire kann
  verschieben, welches `repertoireId` (`list[0]`) der Sweep für `/repertoires/{repertoireId}` nimmt.
- **„Vorbereitet am“ ist `Repertoire.UpdatedAt`:** auch Umbenennen oder Chessable-„Aktualisieren“ setzt das Datum neu;
  ein eigenes Feld gäbe es nur mit einer Migration.
- Die kroatischen und ungarischen Texte `prep.history.*` hat niemand gegengelesen, der die Sprache spricht.

<a id="a29"></a>

### A29 · [~] ClubHub: Kartei der Kinder und Jugendlichen — gebaut in 0.613.0, Dev + Prod live (2026-09-30)

_Noch offen in `TODO.md`: K10, E19, E20, E41, B11, M11._

Gebaut: Kartei mit Kontakten (mehrere Telefonnummern/E-Mail je Kind, jede mit Hinweis), Gruppen mit Trainingstag,
Anwesenheit abhaken, Lernstand (Stufe + Notizen), Konto-Verknüpfung per Einmal-Code samt Lernstand aus dem Konto, Rechte
`club.manage`/`club.trainer` (Details: CLAUDE.md „ClubHub"). Offen, bewusst nicht im ersten Wurf:

- [x] **Ausrollen**: DEV (`clubhub-dev.oberschmid.homes`, :8101, NPM 43) und PROD (`clubhub.oberschmid.homes`, :8102,
  NPM 44, seit v0.616.0) laufen, beide Stacks haben den Dienst `clubhub`. Offen beim User: Rolle „Trainer" mit
  `club.trainer` anlegen und zuteilen.
- [ ] **Datenschutz-Text**: die geteilte Datenschutzseite beschreibt die Kartei nicht (Daten Minderjähriger, Kontakte der
  Eltern, Foto-Einwilligung — seit 0.640.0 liegen BILDER der Kinder am Blatt, seit 0.620.0 Fotos der Einheiten). Text
  liefert der Verein; bis dahin zeigt ClubHub die allgemeine Seite.
- [x] **Porträts in der Abhak-Liste** („Wer ist da?") — 0.641.0: der Kreis ums Gesicht steht vor dem Namen
  (`ClubGroupMemberRowDto.PhotoVersion`). Offen: Porträts auch in der Anwesenheitstabelle der Gruppenseite (nicht gewünscht).
- [ ] **Elo-Verlauf je Kind** aus FIDE-/ÖSB-Nummer (steht im Blatt, wird noch nicht abgefragt) und Turniere/Termine
  (wer ist gemeldet, Ergebnisse über die chess-results-Anbindung).
- [ ] **Eltern-/Kinder-Sicht** (eigener Stand, Termine) — bisher sieht das verknüpfte Konto nur, DASS es verknüpft ist.
- [ ] Sprung aus RookHub (Menüpunkt für Konten mit Club-Recht) und Export der Telefonliste (CSV/Druck).
- [ ] Fotos: die Bilder liegen als LONGBLOB in `rookhub` (wie die Formular-Fotos) — bei vielen Fotos je Woche wächst die
  Datenbank und damit der nächtliche Dump; dann auf Dateiablage/Volume umstellen.

<a id="a30"></a>

### A30 · [ ] LeagueHub: neue Saison findet sich nicht von selbst (2026-09-27, Code-Review des Umzugs)

_Noch offen in `TODO.md`: K25, G3._

„Daten aktualisieren" (`LeagueRefresh.RunAsync`) holt nur die Ligen neu, die für `MAX(Season)` schon in
`LeagueTournaments` stehen. Die Python-Fassung fand neue Saisonen über die chess-results-Turniersuche
(`search.py` + `crawl.py`, Einordnung Liga/Klasse/Gruppe über `league_of()` in `parse.py`) — das ist NICHT
portiert. Der Bündel-Weg (`export_bundle.py` + `POST /api/league/admin/import`) ist seit 2026-10-08 entfernt; eine
einzelne chess-results-Liga lässt sich je Saison über `POST /api/league/admin/chessresults/import` einspielen; spätestens vor der Saison 2027/28 (Herbst 2027) braucht es den Weg in C#: Crawler-
Endpunkt für die Turniersuche (TMM, Föderation AUT, Bundesland Tirol), Namensregeln → Level/Grp/Stage, neue
`LeagueTournament`-Zeilen, dann der bestehende Lauf. Nebenbei offen: die Barlow-Schriften in
`public-leaguehub/fonts/` tragen keinen Inhalts-Hash, der Frontend-nginx cached `/fonts/*.woff2` aber ein Jahr
`immutable` — wer eine Schriftdatei ersetzt, gibt ihr einen neuen Namen.

## Turnierverzeichnis und Turnierquellen

<a id="a31"></a>

### A31 · [x] FIDE-Detailangaben nachtragen — EIN Abruf je Ereignis, alle Felder da (2026-09-07, ERLEDIGT 2026-11-09 in 0.937.0)

_Noch offen in `TODO.md`: K18._

Gemeldet als „bei den FIDE-Turnieren bist du noch sehr zaghaft mit den Details". Zu Recht. Am
Dev-Stand gezaehlt:

| | FIDE-eigene (144) | beide Quellen (7) | nur chess-results (4923) |
|---|---|---|---|
| Bedenkzeit-Text | **0** | 7 | 4444 |
| Speed-Klasse | **0** | 6 | 2030 |
| Rundenzahl | — | 5 | 3465 |
| Teilnehmerzahl | — | 6 | 4486 |
| verortet | 81 | 6 | 2855 |

**Warum es fehlt:** die Jahresansicht (`show=showYear`, die wir lesen) ist keine Tabelle, sondern
eine Kartenliste — je Ereignis ein Link plus EIN `span.session-time` mit
`"01 May - 07 May / Malmo (SWE)"`. Mehr steht dort nicht, und `showYear` **ignoriert** die Filter
`event_type`/`time_control` der eigenen Oberflaeche (nachgemessen: alle sechs Varianten liefern
dieselben 143 Ereignisse — der billige Trick wie `art=2/3` bei chess-results geht hier NICHT).

**Woher die Details kommen:** `GET calendar_server.php?id=<id>&preview=0` — das HTML-Fragment,
das `js/tabs.js` in die Ereignisseite nachlaedt (die Seite selbst ist zu 100 % Geruest: zwei
verschiedene Ereignis-Ids liefern byte-identische 84 956 Bytes). Nachgestellt an id=17954, und das
Fragment traegt beschriftete Felder:

```
Type of event              Over-the-Board Tournament
Time control               Standard                       -> Speed
Time control description    90 minutes with 30 second increment from move 1   -> TimeControlText
Tournament system          Round-Robin                    -> Kind? (siehe unten)
Number of rounds           9                              -> Rounds
Number of players          10                             -> PlayerCount
Country / City             Spain / Zaragoza               -> State/LocationText
Venue Address              Via Iberica, 69, 77, 50012 Zaragoza, Spain   -> MIT PLZ!
Website / E-mail           ...
Organizers / Arbiters      Name (FED) + Rolle             -> Organizer/ChiefArbiter
```

Die **Venue-Adresse mit Postleitzahl** ist dabei der groesste Gewinn: der `GeocodingService` hat
mit einer PLZ seinen genauesten Weg, und genau der greift bei FIDE-Eintraegen heute nie (81 von 144
verortet, und das ueber Ortsnamen).

**Kosten und Zuschnitt:** ein Abruf je Ereignis, also dieselbe Klasse wie der Rundenplan — 144
Eintraege ≈ 9 Minuten hinter dem Limiter. Ein abgeschlossenes Ereignis aendert sich nie wieder,
also einmalig je Ereignis. Umsetzung analog `TournamentRoundPlanService`: Crawler-Endpunkt
`GET /api/fide-calendar/event?id=` (zustandslos, neben `rounds`/`teams`/`tournament-info`),
in rookhub ein gedeckelter Nachlauf mit `FideDetailCheckedAt` gegen Wiederholungen, und
zwischenspeichern alle N Ereignisse (die Lehre aus dem Rundenplan-Lauf).

**Offen zu pruefen, bevor man es baut:** ob `Tournament system` bei Mannschaftsereignissen etwas
wie „Team Round-Robin" sagt — dann kaeme `Kind` fuer FIDE-Eintraege daher. Als FILTER gibt FIDE
Einzel/Mannschaft nicht her.

**Turniere auf BEIDEN Quellen** (heute 7): zusammengefuehrt bei Terminabstand <= 1 Tag UND
mindestens zwei gemeinsamen unterscheidenden Namenswoertern. Faktisch gewinnt chess-results — nicht
durch eine Vorrangregel, sondern weil die FIDE-Jahresansicht die Detailfelder nicht liefert. Mit
dem Nachlauf oben waere zu entscheiden, wer bei Widerspruch gilt (Vorschlag: chess-results fuer
Termin/Ort, FIDE fuer die Bedenkzeit-Beschreibung — dort ist sie ausgeschrieben).

**Erledigt (2026-11-09 in 0.937.0).** Der Grundbau stand schon seit 2026-09-07 (Crawler `GET
/api/fide-calendar/event?id=`, `FideEventDetailService`, Migration `AddTournamentSystemAndFideDetails` mit
`FideDetailCheckedAt`/`FideDetailVersion`, naechtlicher „FIDE-Detail-Durchgang", Admin `POST …/fide-details`); nur
der Punkt hier war offen geblieben. Jetzt nachgezogen: Crawler liest Veranstalter + Hauptschiedsrichter (Karten
hinter `h4`, nicht in `event-info-row`), rookhub fuellt `Organizer`/`ChiefArbiter`/`LocationText` in Luecken,
`Kind = Team` nur bei „Team …" im System, die **Widerspruchsregel** steht als Kommentar + Test (chess-results:
Termin/Ort, FIDE: Bedenkzeit-Beschreibung), ein unklassifizierbarer Text loescht keine Speed-Klasse mehr, 404 =
„nachgesehen", `FideDetailVersion` 2 (holt den Bestand einmal nach), Vertragsdatei `CrawlerContract/fide-event.json`.
Offen/entschieden: (1) „sonst Einzel" bewusst NICHT umgesetzt — FIDE nennt die Olympiade „Other", die Team-Blitz-WM
„Round-Robin"; Einzel/Mannschaft fuer FIDE-Eintraege bleibt meist `Unknown`. (2) `State` (Region) gibt FIDE nicht
her, nur Land + Stadt. (3) Die E-Mail des Veranstalters wird nicht uebernommen (persoenlich, kein Feld). (4) Crawler
VOR oder MIT der API ausrollen, sonst stempelt Fassung 2 die Eintraege ohne Veranstalter. (5) Nach dem naechsten
Crawler-Tag `organizers`/`chiefArbiter` in `fide-event.json` aufnehmen und `FideDetailAwaitingCrawlerTag` leeren.

<a id="a32"></a>

### A32 · [x] Postleitzahlen fehlen fuer die halbe dritte Runde (2026-09-09, ERLEDIGT am selben Tag)

_Nichts mehr offen._

Im Ortslexikon stehen Postleitzahlen heute nur fuer **AT (19 225), DE (23 297) und SK (5 233)**.
Fuer GB, IE, FR, NO, RO und SE gibt es **null** — dort traegt allein der Ortsname, und der ist der
ungenauere Weg (Stadtmitte statt Spielstaette).

Der Import ist ein Knopfdruck je Land
(`POST /api/admin/tournament-directory/gazetteer/postal/{iso2}`) und wirkt RUECKWIRKEND auf den
ganzen Bestand dieser Laender, nicht nur auf die neuen Quellen. Er steht seit v0.453.0 als
Schritt 0 in `scripts/directory-runs.sh` und braucht nur das Admin-Passwort.

Nachgemessen, was daran haengt: Norwegen 42 Ortsnamen im Lexikon gegen 1831 moegliche; Wales
liefert bei 30 von 38 Turnieren eine Postleitzahl mit, Schottland bei 8 von 43, England bei 118
von 256.

**Am 2026-09-09 fuer Norwegen bis zur Turnierzahl durchgerechnet** (alle 81 Turniere des Feeds
gegen das Lexikon gehalten): heute verortbar **17 (21 %)**, mit den GeoNames-PLZ-Orten **26
(32 %)**. Die Einspielung bringt dort also neun Turniere auf die Karte, ohne einen einzigen
zusaetzlichen Abruf. Details und die Gegenrechnung zur Detailseite in `docs/turnierquellen.md`.

**Der Ausdruck, der Postleitzahlen im Freitext findet, konnte die britischen und irischen bis
v0.453.0 gar nicht sehen** — er war rein numerisch, „CF31 3NR" und „D02 XY45" waren fuer ihn
nichts. Das ist behoben; ohne den Import bringt es aber weiterhin nichts.

**Erledigt am 2026-09-09 abends.** Fuer **24 Laender** eingespielt (PL, IN, PT, ES, TR, UA, LT,
AR, RS, HR, LV, FI, EE, BG, BR, LU, BY, MD, CA, AZ, CY, MK, IS, MT); FR, RO, GB, DE, AT, IT, SE,
CZ, SK, NO, CH, NL, HU, SI standen schon. Danach `geocode-missing` ueber den ganzen Bestand:
**verortet 57 % -> 66 %**, 774 Turniere zusaetzlich auf der Karte, null Abrufe nach draussen.
Einzelwerte: Portugal 60->95 %, Malta 7->79 %, Serbien 44->81 %, Kroatien 40->79 %, Argentinien
45->70 %, Tuerkei 41->57 %, Estland 32->52 %. Vollstaendige Messung in `docs/turnierquellen.md`.

Vier Laender bewegten sich NICHT, und drei davon sind eigene Punkte (siehe unten): Griechenland
(GeoNames hat fuer `GR` keinen PLZ-Datensatz, 404 - hier hilft nichts), Ukraine (kyrillische
Ortstexte), Deutschland (Normalisierungs-Fehler), Niederlande (strukturell ohne Spielort,
bekannt).

<a id="a33"></a>

### A33 · [x] „Muenchen" findet „Muenchen" nicht — Umschrift-Form fehlt im Lexikon (2026-09-09, ERLEDIGT am selben Tag in 0.456.0)

_Nichts mehr offen._

`GeoTextNormalizer.Normalize` faltet `ue`-Umlaute auf den Grundvokal: „Muenchen" -> `munchen`.
Die **ASCII-Umschrift** „Muenchen" wird dagegen zu `muenchen`, und die beiden treffen sich nie.
chess-results schreibt diese Form regelmaessig (Quellsysteme ohne Umlaute). Gleiches gilt fuer
`ae`/`oe`.

Sichtbar geworden bei der PLZ-Messung: Deutschland bleibt bei **47 % verortet**, obwohl 23 297
Postleitzahlen im Lexikon stehen — unter den unverorteten stehen `Muenchen`, `Kiel`, `Luebeck`.

**Nicht** beim Suchen zusaetzlich `ue -> u` falten: das macht aus „Quedlinburg" `qudlinburg` und
erfindet Treffer, wo keine sind. Der tragfaehige Weg ist eine ZWEITE normalisierte Schreibweise
beim Import — jeder Lexikon-Name mit `ae/oe/ue/ss` bekommt zusaetzlich seine Umschrift-Form,
damit beide Eingaben denselben Eintrag treffen. Braucht eine Migration (zweite Spalte + Index)
und einen erneuten Gazetteer-Import, aber keinen Netzabruf zu einer Quelle.

**Erledigt in 0.456.0** genau so: zweite Spalte `GeoPlace.NameTranscribed` samt Index und
Migration, gefuellt beim Import ueber `GeoTextNormalizer.NormalizeTranscribed`, und BEIDE Formen
werden auf BEIDEN Seiten verglichen (Ortsnamen-Suche, Postleitzahl-Bestaetigung, Regionen). Den
erneuten Gazetteer-Import braucht es NICHT: `POST /api/admin/tournament-directory/gazetteer/transcribe`
rechnet die Spalte fuer den vorhandenen Bestand nach, ohne eine einzige Anfrage nach draussen.
Beim Suchen wird weiterhin NICHT gefaltet — dafuer gibt es einen Test mit „Quedlinburg".

<a id="a34"></a>

### A34 · [x] Ukraine: kyrillische Ortstexte gegen ein lateinisches Lexikon (2026-09-09, ERLEDIGT am selben Tag in 0.456.0)

_Nichts mehr offen._

29 596 ukrainische Postleitzahlen eingespielt, **Wirkung null** — die Quote bleibt auf 30 %. Die
Ortstexte kommen kyrillisch von chess-results („Запоріжжя", „с.Гаївка, Волинська обл."), die
GeoNames-Namen sind lateinisch. Betroffen sind 125 von 179 Eintraegen.

Der Weg ist nicht mehr Daten, sondern die **Alternativnamen** von GeoNames
(`alternateNamesV2.zip` traegt je Ort seine Schreibweisen inkl. Kyrillisch) — dieselbe zweite
Spalte, die auch der Umschrift-Punkt oben braucht. Beide zusammen bauen, nicht getrennt.
Betrifft ausserdem BLR (4 %) und teilweise BUL (28 %).

**Erledigt in 0.456.0, und OHNE die Alternativnamen von GeoNames.** Die Diagnose war praeziser als
gedacht (Messung der zweiten Instanz): der Aufraeumteil der Normalisierung ersetzt alles ausser
`[a-z0-9]` durch Leerzeichen, Kyrillisch fiel also RESTLOS weg — 29 547 der 29 571 ukrainischen
Postleitzahl-Zeilen trugen einen LEEREN normalisierten Namen, und weil der Postleitzahl-Weg eine
Bestaetigung durch den Ortsnamen verlangt, konnte die dort nie gelingen. Eine Umschrift
Kyrillisch->Latein in derselben zweiten Spalte loest beide Richtungen: kyrillischer Text gegen
kyrillische PLZ-Zeile (beide Seiten ergeben `kyiv`) UND kyrillischer Text gegen den lateinischen
GeoNames-Ortsnamen (398 von 400 Ortszeilen) — „Запоріжжя" und „Zaporizhzhia" ergeben beide
`zaporizhzhia`, weil GeoNames fuer ukrainische Namen dieselbe Konvention benutzt. Griechisch ist
mit dabei. Was die Tabelle nicht abdeckt (Georgisch, Armenisch, Hebraeisch) hat jetzt eine eigene
Regel: ein Treffer OHNE vergleichbaren Namen kann die Bestaetigung nicht verdienen, dort
entscheidet die Laenge der Ziffernfolge (vier Stellen sind eine Postleitzahl, drei koennen eine
Hausnummer sein).

<a id="a35"></a>

### A35 · [ ] Mehrdeutigkeit ueber ZUSAMMENHANG entscheiden, nicht ueber Spannweite (2026-09-10)

_Noch offen in `TODO.md`: K3, M1._

Der `Ambiguous`-Topf haelt 2 701 Eintraege (RUS 398, GER 248, POL 206, PER 186, ENG 107) und
zerfaellt in ZWEI Klassen, die die heutige 5-km-Regel nicht unterscheiden kann, weil sie nur die
maximale Streuung ansieht:

- **eine Stadt mit vielen Postleitzahlbereichen** — 184 Zeilen „Berlin" streuen ueber 39 km. Das
  ist kein Zweifelsfall, es ist eine Stadt. Deutschlands Spitzenwerte sind genau diese:
  Muenchen 24, Bremen 24, Berlin 22, Hamburg 14, Mainz 14.
- **mehrere gleichnamige Orte** — 17 Zeilen „Muenster" ueber 441 km sind wirklich verschiedene
  Orte, und dort ist „kein Pin" die richtige Antwort. Muenster steht mit 7 dahinter.

**Vorschlag (aus Kopie 2) und Messung dazu (von hier):** nicht die Spannweite ansehen, sondern den
ZUSAMMENHANG — liegen die Kandidaten in EINEM Haufen, dessen innere Luecken unter einer Schwelle
bleiben (Single-Linkage), ist es eine Stadt, egal wie gross sie ist. Zahl der Haufen je Schwelle,
gemessen am Dev-Lexikon:

```
             5km  8km 10km 12km 15km
berlin  184    1    1    1    1    1
hamburg 103    1    1    1    1    1
muenchen 75    1    1    1    1    1
koeln    46    1    1    1    1    1
bremen   36    2    1    1    1    1
dresden  30    2    1    1    1    1
wien     80    3    1    1    1    1
minsk    93    2    2    2    2    2
vitebsk   3    2    2    2    2    2
muenster 17    4    3    3    3    3
```

**Korrigiert am 2026-09-10 nach dem Gegentest**: das Kriterium „EIN Haufen" ist ZU STRENG. Perus
16 `lima`-PLZ-Zeilen sind 13 auf einem Punkt plus 3 verstreute Doerfer — vier Haufen, also weiter
kein Pin, obwohl 13 von 16 eindeutig auf Lima zeigen. Gebraucht wird ein **DOMINANTER** Haufen.
Bei Muenster [14, 1, 1, 1] entscheidet das aufs westfaelische Muenster, und der dokumentierte
Schaden waren Pins am FALSCHEN Muenster. Offen und vor dem Bauen zu messen: welcher
Dominanz-Anteil trennt, und ob der groesste Haufen je NICHT der gemeinte Ort ist.

**5 km ist zu eng** — Wien fiel in drei Haufen, obwohl alle Zeilen innerhalb der Stadt liegen
(duenn belegte Aussenbezirke). **Ab 8 km trennt es sauber und bleibt bis 15 km stabil**: das ist
eine echte Schwelle und kein angepasster Wert. Muenster bleibt getrennt, weil dort Hunderte
Kilometer zwischen den Haufen liegen.

Die Regel setzt AUF v0.456.5 auf, sie ersetzt sie nicht: erst fallen gleichnamige Regionszeilen aus
der Wahl (sonst reisst die Oblast-Mitte 78 km entfernt jeden Haufen auf — genau der Minsk- und
Vitebsk-Fall in der Tabelle, die dort deshalb noch auf 2 stehen), dann wird gehaeuft.

**Nicht vor dem Gegentest zu v0.456.5 bauen.** Die Grundlinie fuer den steht in
`scratchpad/baseline_ambiguous.txt` und in `docs/turnierquellen.md`; die Mehrdeutigkeitsregel jetzt
zu aendern macht die Messung nicht mehr auswertbar. Erst messen, wie viel v0.456.5 schon abraeumt,
dann diesen Punkt neu bewerten.

<a id="a36"></a>

### A36 · [ ] Perus PLZ-Ortsnamen sind Siedlungsnamen und wiederholen sich landesweit (2026-09-10)

_Noch offen in `TODO.md`: M1._

Der Gegentest zur Regionsregel hat gezeigt, dass Peru (186 mehrdeutig), Indonesien (92), Kolumbien
(85), Chile (87) und die Philippinen (67) sich um **null** bewegen — ihre Ursache ist eine andere.
Im peruanischen PLZ-Datensatz steht im Ortsfeld ein SIEDLUNGSname, und dieselben Namen kommen
landesweit vor:

```
Santa Rosa 311 · Vista Alegre 242 · Miraflores 184 · Nueva Esperanza 179 · Buenos Aires 159
```

Deutschland zum Vergleich: „Berlin" 182 Zeilen, alle in Berlin.

Dazu nennen die peruanischen Ortstexte oft gar keinen Ort, sondern einen Verein oder eine Schule
(„Club de Ajedrez Barranco Crema", „I.E. Antenor Orrego - Secundaria") — „Barranco" ist ein
Stadtteil von Lima und trifft damit die Streuzeilen.

Das ist **nicht** mit der Regionsregel und **nicht** allein mit dem Haeufungs-Kriterium zu loesen
(bei echter Streuung gibt es keinen dominanten Haufen). Denkbare Richtungen, alle ungemessen:
Stadtzeilen vor PLZ-Zeilen bevorzugen, wenn die PLZ-Zeilen streuen; die Einwohnerzahl auch
ueber die 5-km-Grenze hinaus zulassen, wenn ein Kandidat um Groessenordnungen groesser ist;
oder diese Laender bewusst auf `cities15000` beschraenken und ihre PLZ nicht laden. Vor jeder
Entscheidung messen, wie viele der 517 Eintraege der fuenf Laender daran haengen.

<a id="a37"></a>

### A37 · [ ] GeoNames fuehrt Grossstaedte unter dem ENGLISCHEN Namen (2026-09-10)

_Nichts mehr offen._

`Muenchen` hat im Lexikon **keine Stadtzeile** — GeoNames fuehrt die Stadt als „Munich", und das
normalisiert zu `munich`. Die deutsche Form steht dort nur in den Alternativnamen, die wir nicht
importieren. Nachgesehen: „Munich" ja, „Vienna" ja, „Koeln" dagegen deutsch. Es ist also
uneinheitlich und trifft die Staedte mit gaengigem englischem Exonym (Muenchen, Wien, Prag,
Nuernberg, Moskau).

**Heute faellt es nicht auf**, weil die Postleitzahl-Zeilen einspringen: 75 Zeilen „… Muenchen",
80 „… Wien". Wien steht deshalb bei 35 von 36 Turnieren verortet. **Der Puffer fehlt genau den
Laendern ohne PLZ-Datensatz** — und die stehen schon im `cities1000`-Punkt darunter.

Zwei moegliche Wege, beide klein: die Alternativnamen-Datei fuer eine Handvoll Grossstaedte
mitimportieren, oder `NameTranscribed` um die gaengigen Exonyme ergaenzen. Vorher messen, wie viele
Eintraege ueberhaupt daran haengen — bei Wien waren es 1.

<a id="a38"></a>

### A38 · [ ] `cities1000` statt `cities15000` — aber NUR fuer die Laender ohne Postleitzahlen (2026-09-09)

_Noch offen in `TODO.md`: K18._

Fuer duenn belegte Laender ist der Hebel nicht die Umschrift (v0.456.3), sondern die Groesse der
Ortsliste. `GazetteerImportService.ImportCitiesAsync` zieht heute `cities15000`, und das laesst
genau die Laender leer, fuer die es AUCH keinen Postleitzahl-Datensatz gibt:

| Land | `cities15000` | `cities1000` | Faktor |
|---|---|---|---|
| Armenien | 29 | **455** | 16 |
| Mongolei | 24 | **331** | 14 |
| Georgien | 17 | **175** | 10 |
| Kasachstan | 84 | **344** | 4 |
| Israel | 106 | **433** | 4 |
| Kirgisistan | 32 | **108** | 3 |
| Aserbaidschan | 65 | **218** | 3 |
| Summe | 357 | **2 064** | 5,8 |

**Korrigiert am 2026-09-10 nach dem Umschrift-Nachlauf**: Kasachstan war hier als Hauptgrund
genannt und ist es NICHT — es steht nach dem Nachlauf bei 56 % (kyrillische Ortstexte 79 %), weil
seine Turniere sich auf Astana, Almaty, Aktau, Atyrau, Shymkent und Semey haeufen und genau die in
`cities15000` stehen. Die Rechnung „84 Zeilen fuer 20 Millionen Einwohner koennen 140 Turniere
nicht decken" war ein Fehlschluss von der Menge auf die Wirkung.

Die echten Nutznießer sind kleiner und wenige: **Armenien 13 % (54 Eintraege), Aserbaidschan 22 %
(138), Israel 31 % (74), Mongolei 7 % (29)**. Aserbaidschanisch wird lateinisch geschrieben — dort
hilft keine Umschrift, es ist reine Lexikon-Abdeckung. Fuer keines dieser Laender bietet GeoNames
Postleitzahlen an (geprueft: 404), es bleibt also allein die Ortsliste. **Erst nach dem Gegentest
zu v0.456.5 entscheiden**, wie viel davon die Regions-Regel schon abgeraeumt hat.

**NICHT global umstellen** (Einwand von Kopie 2, und er ist richtig): eine zehnmal groessere
Ortsliste bringt vor allem gleichnamige KLEINorte, und die laufen in die Mehrdeutigkeitsregel —
also in denselben `Ambiguous`-Topf, der heute schon 1 745 Eintraege haelt (Deutschland allein 225,
„Muenster" gibt es 19-mal). Fuer Deutschland ist `cities1000` die falsche Richtung, fuer
Kasachstan die richtige.

**Die Auflosung ist ein Filter, kein Umbau**: `ImportCitiesAsync` laedt eine WELTWEITE Datei und
liest das Land aus Feld 8 jeder Zeile (`ParseCityLines`). Ein Laenderfilter beim Parsen genuegt
also — `cities1000` fuer die Laender ohne PLZ-Datensatz, `cities15000` fuer den Rest. Dann kostet
der Parameter nichts. Die Datei ist 10,8 MB statt 3,3 MB, also ein Abruf mehr, kein Dauerpreis.

Vorher messen, nachher gegenmessen: die `Ambiguous`-Quote der betroffenen Laender darf dabei nicht
steigen. Grundlinie in `docs/turnierquellen.md`.

<a id="a39"></a>

### A39 · [ ] Katalonien laeuft als eigene Foederation und kennt sein Land nicht (2026-09-09)

_Nichts mehr offen._

`FideCountryCodes.Map` hat bewusst keinen Eintrag fuer `CAT` — und die Regel „nicht raten" ist
richtig. Katalonien ist aber kein Ratefall: es liegt in Spanien, und der Kommentar in der Datei
erlaubt mehrere Foederations-Codes auf dasselbe Land ausdruecklich (ENG/SCO/WLS -> GB).
`["CAT"] = "ES"` oeffnet den 121 katalanischen Eintraegen die 37 886 spanischen Postleitzahlen.

Klein halten: die Quote liegt dort schon bei **80 %** (der Einwohnerzahl-Tiebreak faengt
katalanische Ortsnamen gut), der Zugewinn ist also begrenzt. Ein Einzeiler mit Test, kein Projekt.

**Nicht** dasselbe fuer `ACC` tun: dieser chess-results-Code ist kein Land. Unter ihm stehen
Turniere aus Serbien, der Slowakei, Indien, England und Malaysia — 72 Eintraege, die per Bauart
keinen Landfilter haben duerfen.

<a id="a40"></a>

### A40 · [ ] Entscheidung offen: `geocode-missing?force=true` nach dem PLZ-Import (2026-09-09)

_Noch offen in `TODO.md`: E27._

Der Import wirkte nur auf Eintraege OHNE Pin (`force=false`, reiner Zugewinn, 774 Turniere). Von
den 6 013 verorteten haengen aber **5 221 am Ortsnamen** und nur **466 an einer Postleitzahl** —
und ein Teil dieser Ortsnamen-Pins entstand, als die PLZ ihres Landes noch fehlten. Ein
`force=true`-Lauf wuerde sie auf den genaueren Weg heben (Stadtmitte -> Spielstaette).

**Warum das nicht einfach mitgemacht wurde**: `force=true` entfernt dabei auch Pins, die nach der
heutigen Regel Rateentscheidungen sind. Das ist gewollt, aber in der Wirkung einseitig — ein
geleerter Pin kommt durch einen erneuten Lauf nicht zurueck. Vor dem Ausfuehren also die Zahl
schaetzen (wie viele Ortstexte der betroffenen Laender enthalten ueberhaupt eine PLZ?) und dem
Nutzer die erwartete Bilanz nennen. `GeoSource` `Manual`, `SourceProvided` und `TeamHint` sind in
jedem Fall unberuehrt.

<a id="a41"></a>

### A41 · [x] Norwegen: wie viele Turniere landen ueberhaupt auf der Karte? (gemessen 2026-09-09)

_Nichts mehr offen._

Die offene Frage war nicht, OB Norwegen angebunden wird (das ist es, samt Detailabruf), sondern ob
die Verortungsquote reicht. Jetzt steht sie: von 81 Turnieren des Feeds sind **17 (21 %)** heute
verortbar, **26 (32 %)** nach der PLZ-Einspielung. Die uebrigen 55 nennen schlicht keinen Ort —
„Medlemsmøte", „Dragulf BGP Uke 40", „Høstferie-lynsjakk NGP". Sie stehen in Liste und Kalender,
nur nicht auf der Karte, und das ist die richtige Wahl: chess-results kennt fuer NOR **null**
kuenftige Turniere, ohne diese Quelle gaebe es sie gar nicht.

**Was am Detailabruf NICHT haengt: der Spielort.** Gegengerechnet, weil es naheliegt, ihn dafuer
zu halten — er bringt gegenueber dem Turniernamen **zwei** zusaetzlich verortete Turniere
(„Spillsted" ist nur auf 18 von 81 Seiten gefuellt, neun brauchbar, vier im Lexikon, zwei davon
stehen schon im Namen). Er rechnet sich ueber die ANDEREN Felder: Veranstalter bei 52 von 80,
Bedenkzeit bei 38 — beides fuehrt der Feed ueberhaupt nicht.

**Die Falle daneben, fuer den Fall, dass jemand den Parser anfasst:** die Fussleiste JEDER
Detailseite traegt die Anschrift des Verbands („Bentsebrugata 20, 0476 Oslo"), vollstaendig mit
Postleitzahl. Wer die Seite als Ganzes nach einer Adresse durchsucht statt die Zeile „Spillsted"
zu lesen, pinnt alle 81 norwegischen Turniere auf dasselbe Buero — ohne Fehler, ohne Ausfall, nur
mit einer Karte, die ueberzeugend aussieht. `ParseDetail` liest deshalb ueber die BESCHRIFTUNG.

<a id="a42"></a>

### A42 · [ ] Der niederlaendische Kalender kennt keinen Spielort (2026-09-09)

_Noch offen in `TODO.md`: K1._

Die KNSB-Liste hat strukturell kein Ortsfeld — er steht nur auf der Detailseite. Bei einer
geforderten Wartezeit von 15 Sekunden waeren das 45 Minuten fuer die 177 Eintraege des
Erstbestands, deshalb bewusst nicht gebaut. Folge: 177 Turniere stehen in Liste und Kalender, aber
nicht auf der Karte und nicht in der Umkreissuche.

**Der Weg, falls es sich lohnt**, ist derselbe wie bei Irland, Frankreich, Norwegen und
Schottland: ein gedeckelter Nachlauf (`KnsbDetailBatchSize`), der die Detailseite je NEUEM Turnier
einmal holt und „schon geholt" an der `Url` des Herkunftsvermerks erkennt. Bei 40 je Nacht ist der
Erstbestand nach fuenf Naechten durch, danach kostet er fast nichts. Die Machinerie steht bei den
vier genannten Quellen schon.

<a id="a43"></a>

### A43 · [x] Verschwundene Turniere der ZUSATZQUELLEN werden nie zurueckgezogen (2026-09-08, abgehakt 2026-11-09 in 0.937.0)

_Nichts mehr offen._

**Stand 2026-11-09:** Der Nachlauf steht seit **0.454.1** im Code (`ExternalDirectorySource.RetireVanishedAsync`, seit
der Zerlegung Z7 am Ende von `ExternalSweepRunner.RunAsync`; ChessCz und FIDE rufen es selbst) — der Eintrag hier war
nur nie abgehakt. Er vergleicht die GELIEFERTEN Kennungen des Laufs statt `LastSeenAt` (gleichwertig, aber ohne
Uhrvergleich), zaehlt `MissedSweeps` je Nacht (`MissCooldown` 20 h) und setzt ab `MissesUntilRetired` = 2
`RemovedAt`. Leerer Lauf → der Runner kehrt sofort zurueck; Fehler mittendrin → die Ausnahme verlaesst den Runner vor
der Verschwunden-Erkennung; halbe Antwort → Bremse `MinSeenPercent` = 90 % mit Warnung. Neu dazu:
`ExternalSweepRunnerRetireTests` prueft genau die vier geforderten Faelle ueber den GANZEN Durchgang (Schwelle, leer,
Fehler mittendrin + abgerissene Antwort, wieder aufgetaucht); die Regeln selbst prueft `RetireVanishedTests`. Doku:
`docs/api/turnierverzeichnis-turnierkalender.md`. Urspruenglicher Text:


Der chess-results-Sweep fuehrt `MissedSweeps`: taucht ein Turnier in der Trefferliste nicht mehr
auf, zaehlt der Vermerk hoch, und nach mehreren Durchgaengen gilt der Eintrag als entfernt. **Die
neun Zusatzquellen tun das nicht.** Sie legen an und frischen auf (`LastSeenAt`), aber ein
Turnier, das aus dem Verbandskalender verschwindet — abgesagt, verlegt, geloescht —, bleibt bei
uns fuer immer stehen. Sichtbar wird es erst, wenn der Termin vorbei ist.

Zwei Faelle sind schon heute abgedeckt und zeigen, dass es geht: Slowenien zieht als abgesagt
gekennzeichnete Turniere zurueck, Tschechien und die Slowakei die als Schulung erkannten. Was
fehlt, ist der Fall „steht einfach nicht mehr drin".

**Der Weg** waere ein gemeinsamer Nachlauf in `ExternalDirectorySource`: nach einem erfolgreichen
Durchgang alle eigenen Eintraege DIESER Quellenart heraussuchen, deren `LastSeenAt` aelter ist als
der gerade begonnene Lauf, und dort `MissedSweeps` hochzaehlen bzw. ab einer Schwelle
`RemovedAt` setzen. Wichtig dabei: **nur nach einem Durchgang, der wirklich Daten hatte** — bei
einer leeren oder halben Antwort wuerde er sonst den halben Bestand zurueckziehen. Genau deshalb
ist es kein Einzeiler und steht hier statt im Code.

<a id="a44"></a>

### A44 · [ ] `Kind` ist im GANZEN Bestand `Unknown` — es fehlt nur ein Sweep (gemessen 2026-09-07)

_Noch offen in `TODO.md`: K2, K18._

Kein einziger der 5074 offenen Eintraege ist als Mannschaftsturnier erkannt. Nachgeprueft, und es
ist NICHT kaputt: der Crawler liefert (`art=2` → 16 Treffer fuer AUT, `art=3` → 3), und die Regel
im Sweep ist richtig (`Kind` wird nur geschrieben, wenn BEIDE Zusatz-Durchgaenge erfolgreich waren
— `teamIds is not null`; ein Netzausfall darf den Bestand nicht auf „Einzel" umschreiben). Das
Merkmal kam am 2026-09-07 um 12:43, der letzte Sweep lief 03:1x — also davor. Der naechtliche
Sweep traegt es nach, aber erst ueber eine Rotationswoche; fuer eine einzelne Foederation sofort:
`POST /api/admin/tournament-directory/sweep` mit `AUT`.

<a id="a45"></a>

### A45 · [x] Mannschaftsturnier ohne Rundenzahl importiert nichts (von Kopie 2 gemeldet, 2026-09-07, erledigt 2026-11-09 in 0.937.0)

_Noch offen in `TODO.md`: B17._

**Erledigt 2026-11-09 im Crawler** (Branch `todo-3`): Ursache war der GET auf `art=0&turdet=YES` — er klappt die
Turnierdetails nicht aus (das tut nur der Postback), bei der Liga steht dort nur die Kreuztabelle. Die
„Rundenanzahl"-Zeile, die seit der Olympiade-Reparatur gelesen wird, kommt so nie an. art=2 ist die „Teamauslosung aller
Runden" ohne `rd=`-Link. Jetzt: `PairingsParser.ParseRoundHeadingsAsync` liest „1. Runde" … „11. Runde" (lan=1 „Round
N") aus der Paarungstabelle, `PairingsCrawl` hebt `TotalRounds` darauf an, der Fallback `1..TotalRounds` greift. Bleibt
es bei 0, obwohl art=2 Paarungen zeigt: Warnung im Crawler-Log und `roundCountUnknown: true` in der Turnierantwort.
Fixtures sind die echten Seiten von tnr1221888 (art=0, art=2, art=2&rd=1; `LeagueWithoutRoundCountTests`). Doku:
`docs/api/turnier-proxy.md`. Nach dem Crawler-Deploy das Turnier einmal neu holen. Urspruenglicher Text:


`tnr1221888` („2. Bundesliga West AUT 2025-26") importiert 208 Spieler und 11 Mannschaften, aber
NULL Runden: `ParseTotalRoundsAsync` findet auf der `art=0`-Seite dieses Mannschaftsturniers kein
„nach N Runden", und weil `TotalRounds` dann 0 ist, greift auch der Fallback
`Enumerable.Range(1, TotalRounds)` nicht. Folge: keine Paarungen, keine Ergebnisse — im Frontend
sieht das aus wie „nicht geholt". Gehoert zur selben Familie wie der Rundenplan-Parse-Fehler
(v0.432.1): das Ergebnis ist leer, ohne Fehler und ohne Hinweis.

<a id="a46"></a>

### A46 · [x] Liga-Termine: der Kalender zeigt sie an JEDEM Tag der Saison (gemeldet + erledigt 2026-09-07)

_Nichts mehr offen._

Erledigt in **0.423.0** (Termine holen + Kalender) und **0.428.0** (auf der Turnierseite
sichtbar). Gemessen, wie hier gefordert: **610 offene Eintraege laufen laenger als acht Tage, 527
davon ueber 40 Tage** — der Rundenplan (`art=14`, ~17 kB; `art=2` kostet 33 kB, `art=3` 182 kB)
traegt Runde/Datum/Uhrzeit als saubere Tabelle. Die Auswahl haengt bewusst an der **DAUER, nicht
am geratenen `IsLeague`**: ob etwas eine Liga IST, wird geschlossen, ob sein Zeitraum luegt, steht
fest. `RoundPlanCheckedAt` wird auch bei LEEREM Plan gesetzt (der haeufige Fall) und bei einem
Netzfehler nicht; `TournamentDirectory:RoundPlanBatchSize` (200) deckelt die Abrufe je Nacht.

<a id="a47"></a>

### A47 · Weitere Turnierquellen (Liste vom Nutzer, 2026-09-07)

_Noch offen in `TODO.md`: K34, E23, E24, E25, E26, B3, B13._

Kandidaten fuer das Turnierverzeichnis. Zwei laufen schon (`chess-results`, `calendar.fide.com`,
siehe `TournamentDirectorySources`); der Rest ist ungeprueft — je Quelle braucht es die Antwort
auf drei Fragen, BEVOR sich Arbeit lohnt: (1) liefert sie KUENFTIGE Turniere mit Datum und Ort,
(2) ist sie maschinell lesbar ohne Anmeldung, (3) sagt ihre robots.txt/AGB etwas dagegen. Die
FIDE-Erfahrung als Warnung: dort fuehrte der erste gefundene Endpunkt ausschliesslich Ereignisse
der VERGANGENHEIT, und das Urteil „bringt nichts" war deshalb falsch — die gepflegte Ansicht war
eine andere URL.

**Ergebnisse der Pruefung stehen in `docs/turnierquellen.md`** — je Quelle Urteil, ob es eine
„kuenftig"-Ansicht gibt, der Zugangsweg, was robots.txt fuer UNSEREN Crawler sagt und ob ein
Rechtsvorbehalt gegen automatisierte Nutzung besteht. Dort auch drei Lehren, die die Pruefung
selbst gebracht hat (nicht beim ersten Endpunkt aufhoeren; ein 403 ist nicht automatisch
Bot-Schutz; robots.txt sind zwei getrennte Fragen).

**Global / softwaregebunden**
- https://chess-results.com/ (laeuft)
- https://result.vegachess.com/
- https://www.vegaresult.com/en/tournaments.php
- https://tornelo.com/
- https://www.chessmanager.com/
- https://vesus.org/
- https://www.torneionline.com/
- https://caissachess.net/
- https://circlechess.com/
- https://chesspairings.org/

**Nationale Verbandssysteme**
- https://ratings.uschess.org/ — USA, MUIR (neu)
- https://www.uschess.org/msa/ — USA, MSA (Archiv)
- https://www.echecs.asso.fr/ListeTournois.aspx?Action=RES — Frankreich
- https://www.chessarbiter.com/ — Polen
- https://tournamentservice.com/TournamentList.aspx — Norwegen
- https://schaken.nl/zoek-een-toernooi/ — Niederlande
- https://schaakbond.nl/toernooien/ — Niederlande
- https://www.ecflms.org.uk/ — England, ungeprueft
- https://rating.englishchess.org.uk/ — England, ungeprueft
- https://www.schachbund.de/ — Deutschland
- https://www.swisschess.ch/ — Schweiz
- https://www.skak.dk/ — Daenemark, ungeprueft
- https://www.schack.se/ — Schweden, ungeprueft
- https://www.shakki.net/ — Finnland, ungeprueft
- https://ratings.ruchess.ru/ — Russland, ungeprueft
- https://aicf.in/ — Indien
- https://www.cbx.org.br/ — Brasilien
- https://www.chess.ca/ — Kanada
- https://ratings.fide.com/
- https://calendar.fide.com/ (laeuft, `show=showYear&page=<Jahr>`)

**Live-Uebertragung** — eine andere Sorte: keine Ausschreibungen, sondern LAUFENDE Partien. Fuer
das Verzeichnis nur mittelbar interessant (ein Turnier, das uebertragen wird, findet statt), fuer
eine spaetere „laeuft gerade"-Ansicht dagegen die Hauptquelle.
- https://lichess.org/broadcast
- https://www.chess.com/events
- https://followchess.com/
- https://www.chessbomb.com/
- https://view.livechesscloud.com/
- https://clono.no/

<a id="a48"></a>

### A48 · Spielort: Ausschreibungs-PDF als genaueste Quelle (geparkt, 2026-09-07)

_Noch offen in `TODO.md`: K18, M9._

Die dritte und genaueste Quelle fuer den Spielort ist die **Ausschreibung**, die chess-results je
Turnier als PDF verlinkt („Download invitation"). Nachgemessen an tnr1405166 steht dort, was weder
Trefferliste noch Turnierseite noch Spielplan hergeben — der Ort **je Runde**:

```
27.–29.11.2026  →  Mayrhofen
12.–14.03.2027  →  St. Veit/Glan
```

Damit waere ein Liga-Turnier nicht nur mit mehreren Orten verortet, sondern mit dem Ort JE Termin.

**Warum geparkt:** das ist ein eigenes Teilsystem, nicht eine Regel mehr — PDF-Abruf, Textextraktion,
und ein Parser fuer Freitext in wechselndem Aufbau (jeder Veranstalter schreibt seine Ausschreibung
anders). Dazu hat nicht jedes Turnier eine; die Trefferliste sagt nicht, ob es eine gibt. Der Nutzen
liegt vor allem bei Ligen, und die sind ein kleiner Teil des Bestands.

**Reihenfolge, wenn es angegangen wird:** erst messen, bei wie vielen Turnieren mit mehreren
Spielorten ueberhaupt eine Ausschreibung verlinkt ist und wie viele davon einen Ort je Runde
nennen — vorher ist der Aufwand nicht einschaetzbar.

- [ ] E-Book-Bibliothek: EPUB-Leser im Browser (epub.js zieht lodash/core-js/localforage mit — erst einmal nur Download); DJVU → PDF-Umwandlung beim Einlesen erwägen (122 DJVU in der Bibliothek) (2026-10-13)

## Codereviews, Security-Reviews und Audits

<a id="a49"></a>

### A49 · [~] Nacharbeiten der Fixwelle B8 — Codereview 2026-11-09 (Hauptteil in 0.936.1–0.940.3 + Satelliten, Stand 09.11.)

_Noch offen in `TODO.md`: K11, K24, K33, G9, E9, E36, E38, E48, E49, B3, B5, B10, B11, B16, B18._

Bericht `CODE_REVIEW_2026-11-09.md` (Umsetzungsstand in §6). Alle kritischen, hohen und mittleren Funde sind behoben;
hier steht, was bewusst offen blieb oder eine Entscheidung des Betreibers braucht.

**Folgefunde der Gegenlesung (klein, noch offen):**
- [ ] GL-FE1-01 (F1-013): Versuch landet online (5xx/504/0) in der Offline-Warteschlange → Woodpecker liefert dieselbe
      Aufgabe in Schleife, bis die App neu startet; beim Einreihen im Online-Zustand einen Nachsendeversuch mit kurzem Backoff planen.
- [ ] GL-FE2-02 (F2-005): EPUB-Teil der Ausweis-Erneuerung ist wirkungslos — epub.js verschluckt Ladefehler in next()/prev();
      den Fehler im `book.request`-Wrapper (`patchHtmlRequests`) bei `!r.ok` abgreifen.
- [ ] GF-R3/GF-R4 (G3-002): Offline-Warteschlange „nur der letzte Stand zählt“ bei überlappenden PUTs nicht garantiert (Sendezeitpunkt
      mitführen); dauerhafte 4xx (z. B. 403 bei Impersonation) nicht einreihen, nur 0/5xx/408/429.
- [ ] GL-BE3-01 (R4-007): auch ein vorübergehender DB-Fehler vermerkt eine Analyse dauerhaft als „ohne Klassen“ — nur deterministische Fehler als Übersprung werten.
- [ ] GA-04 (G1-003): Prüfliste eines Kontovorschlags wertet Pseudo-Flaggen („_E“) als fremdes Land → `LeagueProfileFlags.Country` auch dort.
- [ ] GA-05 (G2-004): nach erschöpftem Kontingent lädt jeder Claim-Lauf weiter alle Anon-Zeilen samt JSON — Merker setzen und Portionsschleife verlassen.
- [ ] GA-06 (G1-001): `WhereNotIgnored` ist auf MariaDB eine abhängige Unterabfrage mit OR + EXISTS je Zeile — EXPLAIN auf Dev mit einem Nutzer mit vielen Ausblendungen; ggf. ohne OR umformen.
- [ ] GA-07 (G1-006): „abgelaufener Teilen-Link wird ersetzt“ endet im Wettlauf weiter mit 500 (`DbUpdateConcurrencyException`) — fangen, gültigen Link neu lesen.
- [ ] Z1-002/Z1-003: Kommentare/cref nach den Zerlegungen (Chessable-Refetch/Cache-Rebuild, `MoveComparisonBoard.ReplyTransfers`) nachziehen.
- [x] (1.192.0, zeigen jetzt `NotFoundComponent`) U1: Turnier- und KidHub-App haben keine Nicht-gefunden-Seite (leiten auf „“ um) → weder das einmalige Neuladen (0.940.0) noch der Versionshinweis greifen dort.
- [x] (1.192.0, Pause einspeisbar, Test ohne Uhr) Zeit-Test `RunSweepAsync_PausesBetweenFederations_ButNotBeforeTheFirst` ist unter Last rot (kalter Pfad 0,87 s > 120 ms) — Grenze entkoppeln (Aufwärmlauf oder Fake-Delay).

**Dateien > 400 Zeilen ohne eigenen Fund (nur auf Zuruf zerlegen):**
- Backend: `EbookService` ~1000, `ClubService` ~1000, `MoveComparisonService` 960 (Z1b läuft), `TrainingLinesService` 812, `LeagueController` ~700,
  `ExplorerPathFinder` 698, `LeagueAccountFinder`/`LeagueTeamScout` ~720, `AnalysisJobService` ~580, `WoodpeckerService` ~430;
  erledigt in Z1: `TacticHarvestService` 757→400, `ImportReprocessService` 830→324.
- Frontend `app`: `game-review` ~985, `repertoire-detail` 912, `ebook-board` ~865, `course-browse` 854, `analysis.component` ~850, `guess-list` 837,
  `stats` 806, `repertoire-trainer` ~770, `book-puzzle` 767, `ebook-reader` ~725, `games-list` ~680, `dashboard` 669, `endless-run.store` 616,
  `navbar` 614, `player-card` ~605, `training-lines` 593, `epub-viewer` ~580, `ebook.service` ~570, `guess-board` 565, `weekly-list` 549,
  `game-edit` ~545, `game-analyses` ~520, `endless-history` 490, `move-comparison` ~490, `friends` 436, `admin-github-actions` 432, `engine-card` 430.
- Andere Projekte: ClubHub `member-page` 653, `club-games-page` 608; LeagueHub `fixture-view` 605, `moves-editor` ~590, `league-page` 446;
  KidHub `stars-play` 605; Turnier `tournament-card` 519, `tournament-directory`.

**Produkt-/Betreiberentscheidungen (offen):**
- [ ] R2-003: Vereinsverwalter kann Einträge anderer Vereine überschreiben — Produktentscheidung (Code trägt Kommentar).
- [ ] R1-002-Grenzen (1 Mail / 2 min, 5 / Tag, Queue 64) und R3-003 „Kurs ruht“ bestätigen.
- [ ] G1-003: `CurrentVersion` 9 löst eine einmalige Neusuche aller Spieler aus (Last nach dem Deploy einplanen).
- [ ] G3-002 Gerätewechsel: ungesendeter lokaler Endless-Stand gewinnt über den Server (so belassen?).
- [ ] F3-002 / S1-001: Wortlaut der Datenschutztexte (de/en/hr, repcheck PRIVACY.md, docs/privacy.md) prüfen — Rechtsgrundlage ist Platzhaltersatz.
- [ ] S2-005: leeres `CHANNEL_ID` im Bot = kein Daily-Post (gewollt?).
- [ ] G1-006/G1-007: Knöpfe „Link teilen“/„Speichern“ während der Anfrage sperren (Frontend) · F2-008: Ausblenden auf der Partieseite scheitert weiter still ·
      F3-011: Server-Texte der Spielerkarte deutsch · F2-018: `check_summary.py` (Watcher) prüft Zaun-Parität nicht · R4-019: Aufbewahrung `ChessableActivities` ·
      Laptop-Worker `~/claude/ebook-board-training/worker/worker.py` an `cut.py` (G2-002) angleichen.

**Ops (Betreiber, außerhalb des Repos):**
- [ ] `App__KidHubBaseUrl` (Prod) und `App__LeagueHubBaseUrl` (Dev) setzen (R1-003).
- [ ] log-watcher: Component-Template `labels.MessageTemplate` einspielen (S2-012); `LLM_SAMPLE_FIELD=message` auf Prod (S5-005, G4-002).
- [ ] Bot-Stack-Compose: `CHAT_DAILY_TOKEN_CAP` und `CHANNEL_ID`-Vorgabe (S2-009/S2-005).
- [ ] G1-009: EXPLAIN nach dem neuen Index auf Prod wiederholen; `apply.sh` der Schema-Pipeline.
- [ ] Tags: Satelliten (log-watcher v0.25.2, schach-bot v2.84.2, repcheck Manifest 1.74.1, piratechess 1 Commit, explorer-Image) sind gepusht, aber ungetaggt.

<a id="a50"></a>

### A50 · Security-Review 2026-07-18 (6-Wege-Fan-out über alle Repos)

_Noch offen in `TODO.md`: K7, K22._

Read-only-Review je Repo (rookhub-API/-Frontend, crawler, piratechess, schach-bot+log-watcher, repcheck). **Keine CRIT/HIGH offen.** Sortiert nach Priorität; erledigte Punkte abhaken.

#### MED — angehen
- [x] **Kontolöschung lässt Secrets/PII + öffentliche Links stehen (GDPR)** — ERLEDIGT v0.315.0: `DeleteAccountAsync` (`Services/Accounts/ProfileService.cs`) entfernt jetzt zusätzlich `ChessableCredentials`, `PasswordResetTokens`, `SavedGames` (/g/), `SharedLines` (/l/), `RememberedPositions` und leert `ManualActivities.Note`. Solve-Statistik + `EndlessProgresses` (Highscore/Stats) bleiben bewusst anonym erhalten. +BE-Test (Secrets/Share-Inhalte weg, Notiz null).
- [x] **Offline-Schreib-Queue nicht user-scoped → Cross-User-Fehlbuchung** — ERLEDIGT v0.315.0: `PendingRequest.userId` (Stempel aus `rookhub_user` beim Enqueue); `flush`/`sendNext` sendet nur eigene (oder anonyme, userId null) Einträge, fremde bleiben liegen bis IHR User wieder eingeloggt ist. Queue wird bei logout NICHT geleert (user-gestempelt → sicher; versehentliches Logout verliert keine offenen Lösungen). +6 FE-Tests.
- [x] **Offline-Content-Caches nicht user-scoped, nicht bei Logout geleert** — ERLEDIGT v0.315.0: `AuthService.logout()` ruft `OfflineService.clearAll()` (Repertoire-PGNs, Bücher, Kursliste, Tagespuzzle, idmap, Pools). Trade-off: Re-Download nach explizitem Logout. Rest (`rookhub_course_local_solved_*` = anonyme Kurs-Solve-Ids, `rookhub_daily_elapsed`, Endless-History = server-synced) bewusst belassen (geringe Sensitivität). +FE-Test.
- [~] **piratechess: gecachter Kurs ohne Bearer-Ownership-Check** — **ENTSCHIEDEN 2026-08-09: bewusst NICHT umgesetzt**, siehe Begründung beim Zwilling im Abschnitt „2. Pass (vertieft, Chessable/Import/Auth)“ — die uid-Bindung des Kurs-Caches kollidiert mit dem per Tests fixierten Admin-Feature „Kurs im Namen eines Users laden“. Stand hier faelschlich weiter unter „angehen“. Urspruenglicher Befund: (Defense-in-Depth) — `ChessableDirectController` Cache-Hit-Pfade (`:134-214,289-313,325`) liefern vollen Kurs-PGN + `CachedBids` listet alle Ids ohne Bearer. Nur durch Service-Key+Netz-Isolation+rookhub-Check geschützt; leakt der Service-Key, leaken alle gecachten Kurse. Bewusster Trade-off — optional Ownership auch bei Cache-Hit erzwingen.

#### LOW — Härtung
- [x] **Crawler SSRF via Redirect** — ERLEDIGT (Crawler `3a6798c`, rookhub v0.315.1): `AllowAutoRedirect=false` (Program.cs) + `SendFollowingRedirectsAsync` folgt Redirects manuell und prüft jeden Hop (https + chess-results.com) VOR dem Absenden (Cap 10, relative Location aufgelöst). GET- UND POST-Pfade (inkl. POST-Antwort der Spielersuche) umgestellt; post-hoc-Check entfällt. +6 Redirect-Tests (207 grün).

#### INFO / accepted-by-design (bewusst)
- gluetun-Calls (crawler+piratechess) senden kein X-API-Key (Port unexponiert; Aktivierung liegt im Deploy-Stack — piratechess-Code sendet den Key bereits). `/api/health/ip` (crawler) jetzt key-gated ✓. Body→ES-Logging entfernt ✓. curl-Arg-Injection (piratechess) via ArgumentList+`IsValidBid` geschlossen ✓. RBAC: `UsersManage`/`RolesManage`/`ChessableAdmin` sind faktisch admin-nah (Machtkonzentration). `EncryptionService` behält Legacy-AES-CBC-Decrypt (neue Writes AES-GCM). RepCheck-host_permissions `https://*/*` breit, aber Proxy origin-locked + `sender.id`-geprüft + kein `externally_connectable` → nicht von Seiten aus nutzbar. Frontend-CSP solide (`script-src 'self' 'wasm-unsafe-eval'`); optional `frame-ancestors 'none'`/`base-uri 'self'`/`form-action 'self'` ergänzen. `SanitizeLikeInput` escaped kein `\` (nur Korrektheit, kein SQLi). `RememberedPositions.SourceUrl` ohne Scheme-Check gespeichert (kein SSRF; nur relevant, falls je als href gerendert).

<a id="a51"></a>

### A51 · Code-Review 2026-09-29 — offene Nacharbeiten aus den Fix-Commits (eingetragen 2026-10-24)

_Noch offen in `TODO.md`: K23, G9, B8._

- [ ] **Ops, NPM glaubt `X-Real-IP`** (A10-002): `set_real_ip_from` in NPMs `custom/server_proxy.conf` auf `127.0.0.1`
  (bzw. die Bereiche eines vorgeschalteten CDN) einschränken; Docker-Peers an veröffentlichten Ports schließen
  (`API_BIND=127.0.0.1`, Oberflächen-Ports nur mit NPM in den Stack-Netzen oder wg-easy ohne Masquerade). Prod-Konfig —
  nur der User bzw. auf ausdrückliche Anweisung. Hintergrund: `Middleware/ForwardedHeadersSetup.cs`.
- [x] **Spiegeltest aller localStorage-Schlüssel** (F1-010) — `core/local-storage-keys.ts` + Spec, 0.841.0 (B4a).
- [x] **Changelog als Daten statt Code** (F8-008) — erledigt 0.844.0 (B5: `scripts/changelog-json.mjs`, lazy Asset-Gruppe, `npm run changelog:json` vor `ng build`). Ursprünglich: lazy Asset-Gruppe + `HttpClient`, damit der Service Worker den
  ~1,7-MB-Changelog-Chunk nicht nach jedem Release neu prefetcht; betrifft die Pflege von `changelog-data.ts` und
  `changelog_discord.py`. Dabei die Größenkommentare in `changelog.ts`/`changelog-data.ts` (~0,9 MB) auf ~1,7 MB berichtigen.
- [x] **Remis-Ergebnis „1/2“ im Rohbestand** (N11-004) — Datencheck 2026-10-25 (nur lesend): Prod und Dev je 130 572 Partien,
  0 mit nacktem „1/2“ am Ende → `rehash-results`/`dedupe` nicht nötig. **Offen bleibt** im Frontend:
  `reconstruct-detail.component.ts` (Ergebnis-Filter) kennt „1/2“ nicht.
- [x] **Verwaiste Integrationstest-Schemata** (N11-005) — 17 `rh_it_*` auf der Dev-MariaDB am 2026-10-25 gelöscht.
- [ ] **Nacharbeiten der Zerlegungs-Welle** (Stand 2026-10-26): erledigt Endless-Run-Store (0.838.4, Komponente 710 Z.; visuelle
  Prüfliste offen), `GameActionsService` (V33), `legal-site.ts`-Weiterleitung weg, zweite Runde (0.844.1/0.844.2). **Noch offen:** `core`
  importiert `features/puzzles` (theme-mode, models, login-follow-up), `shared/no-feature-imports.spec.ts` hat 6 begründete Ausnahmen;
  über der 400-Zeilen-Latte bleiben calculation 745, book-puzzle 736, endless 710, reconstruct-detail 667, analysis 659, puzzle 626,
  tournament-directory 622 (Reste hängen an Templates/Specs) sowie Backend-Dateien ohne Review-Fund (ClubService 987, BookPuzzleService 957,
  TournamentHistoryService 874, EbookService 855, LeagueClubController 832 …) — nur auf Zuruf.
- [x] **Entscheidungen 2026-10-25 (0.832.21, 0.833.1, 0.833.2):** Kontolöschung löscht zusätzlich PuzzleChallenges und
  RevengeNotifications des Kontos (erhaltene Kurs-/Repertoire-Freigaben und `LeagueShares.CreatedByUserId` bleiben bewusst);
  Kapitelnamen werden überall getrimmt (Solver-Index = Detailseite); Kalk-Punkte zählen leere Analysebäume bewusst mit;
  Sweep-Fixes ICU (Nummer merken), chess.sk (leere Nummer → null, Selbstzuordnung → Apply-Weg).
- [x] **Engine-Provider-Zeitplan über Mitternacht** (0.837.4: Spanne über Mitternacht gilt bis zum Folgetag; Fund 2026-10-25): eine Regel mit Tagesangabe wie `Fr 22:00-06:00 0%`
  gilt nur am selben Wochentag — `Sa 02:00` ergibt 100 %, nicht 0 %. Gemeint ist vermutlich „Freitagnacht bis Samstag 06:00“
  (`engine-provider/entrypoint.sh` `schedule_percent_at`, README Z. 236). Produktentscheidung; mit `*` als Tag tritt es nicht auf.
- [x] **Ladefehler über `shared/load-error` vereinheitlichen** (UX-040/UX-074, 0.843.0; `loadErrorKind()` 0.846.0 — `tournaments/:id` (F6-013) und shared-game noch eigenständig): die Fehlerblöcke der Turnierseite
  (Kalender, Merkliste, Verlauf, Profil) auf `app-load-error` umstellen.
- [x] **Zugliste mit Roving tabindex** (F8-018, 0.843.0): heute ist jeder Zug ein eigener Tab-Stopp — gehört in die
  Barrierefreiheits-Runde (axe-Lauf).
- [x] **Folgepunkte in anderen Repos** (Crawler ef41a35 26.10.: SerilogLevels + CLAUDE.md-Spiegelhinweis): chessresults_crawler
  `src/ChessResultsCrawler/Program.cs` braucht denselben HttpClient-Log-Override wie rookhub (A10-014,
  `Logging/SerilogLevels.cs`); chessresults_crawler `CLAUDE.md` (DTOs) bekommt den Spiegel-Hinweis auf
  `tests/RookHub.Api.Tests/Fixtures/CrawlerContract` (I2-006).

<a id="a52"></a>

### A52 · Code-Review 2026-09-03/04 (rookhub komplett, 7 Bereiche — GEFIXT in v0.388.0–0.394.0)

_Nichts mehr offen._

Vollscan über `src/api`, `src/frontend`, Hosted Services, Infrastruktur und Testnetz (7 Berichte,
88 Funde). Abgearbeitet in sieben Wellen, jede mit Regressionstests und eigener Version:

| Welle | Version | Bereich |
|-------|---------|---------|
| 1 | 0.388.0 | Sicherheit + Robustheit (Auth, Token, Analyse-Worker) |
| 2 | 0.389.0 | API-Stabilität, Zugriff, Drosseln |
| 3 | 0.390.0 | Frontend: Offline, Abmelden, Aussperrungen |
| 4 | 0.391.0 | Löse-Logik (Zeitmessung, Endless, Mausrutscher) |
| 5 | 0.392.0 | Domänen-Dienste (Reihenfolge, Zeit-Log, Lichess-Sync) |
| 6 | 0.393.0 | Deploy-Dateien + Testnetz (DSGVO-Löschung, Compose-Drift) |
| 7 | 0.394.0 | Restfunde (Linien-Schlüssel, Extension-Scope) |

#### Bewusste Entscheidungen (kein Fix)

- [x] **Kibana ohne Login auf allen Interfaces** → **entschieden + umgesetzt 2026-09-04**: Der
  Port lauscht jetzt nur noch auf `127.0.0.1` und `10.24.13.6` (LAN-Adresse von ens18; Maske /23 ⇒
  das ganze 10.24.12.0–10.24.13.255-Netz erreicht Kibana wie gewünscht). Die zweite Adresse
  derselben Netzkarte (192.168.1.2) ist damit zu — verifiziert per `ss -ltn` und curl auf alle drei
  Adressen. **Geändert wurde `/opt/stacks/rookhub-es/compose.yaml`** (Backup daneben), NICHT die
  Repo-Datei: Prod und Dev teilen sich ES+Kibana längst aus diesem eigenen Stack. Im Repo tragen
  `compose.*` weiterhin den `KIBANA_BIND`-Schalter (für Stacks, die ES/Kibana selbst mitbringen) +
  einen Hinweis auf den echten Ort. **Rest-Risiko:** Ziel-Adress-Bindung ist KEIN Quell-Filter —
  wer 10.24.13.6 routen kann, kommt durch. Härter ginge nur per `DOCKER-USER`-Kette.
  **Das VPN-Netz 10.8.0.0/24 ist damit automatisch mit abgedeckt** (Nachfrage 2026-09-04): es
  terminiert NICHT auf diesem Host (kein wg/tun-Interface), sondern hinter dem Gateway —
  `ip route get 10.8.0.5` ⇒ `via 10.24.12.12 dev ens18 src 10.24.13.6`. Pakete solcher Clients
  kommen also auf ens18 MIT ZIEL 10.24.13.6 an und treffen den bestehenden Listener. Wer hier
  weiter einschränkt (z. B. auf 127.0.0.1), sperrt VPN-Clients mit aus. Bedingung bleibt: die
  Clients müssen `http://10.24.13.6:5601` ansprechen — 192.168.1.2 (zweite Adresse derselben
  Netzkarte) ist bewusst zu.

#### Folgepunkte aus derselben Sichtung (Log-Stack, NICHT angefasst)

- [x] **Elasticsearch :9200 ohne Auth auf 0.0.0.0** → **erledigt 2026-09-04**: lauscht jetzt auf
  `127.0.0.1`, `172.17.0.1` (docker0-Gateway = `host.docker.internal` für Container) und
  `10.24.13.6` (LAN, die URL aller Consumer + das geroutete VPN-Netz). `192.168.1.2` ist zu.
  Geändert in `/opt/stacks/rookhub-es/compose.yaml` (Backup daneben), ES neu erzeugt.
  **Verifiziert nach dem Neustart:** alle drei Adressen antworten, 192.168.1.2 nicht; aus den
  Containern erreichen `rookhub-api` und `log-watcher` ES über die LAN-Adresse UND über
  `host.docker.internal`; Kibana 200; die drei Log-Datenströme (rookhub prod/dev, crawler) haben
  41 s nach dem Neustart wieder frische Dokumente. In den Repo-Vorlagen gibt es analog zu
  `KIBANA_BIND` jetzt `ES_BIND` (Vorgabe 0.0.0.0 = unverändert).
- [x] **log-watcher-`ES_URL` zeigte auf Port 9202** → **korrigiert 2026-09-04, war aber KEIN
  Ausfall**: die Variable ist nur der Vorgabewert für Ziele ohne eigenes `es_url`, und alle neun
  Ziele in `/opt/stacks/log-watcher-schach/config.yaml` tragen `http://10.24.13.6:9200`. Der
  Watcher lief also durch (Fenster-Zähler in den Logs belegen es) — der 9202-Rest aus der Zeit des
  stack-eigenen ES war eine Falle für das nächste hinzugefügte Ziel. `.env` steht jetzt auf 9200,
  die irreführenden Kommentare in `.env` und `compose.yaml` sind richtiggestellt (Backup daneben).
  Wirkt beim nächsten Container-Neustart; ein Neustart nur dafür war nicht nötig.
- Der Linien-Schlüssel wird jetzt auf BEIDEN Wegen gesucht (textuell + brett-kanonisch). Ein
  Aufräumen der Alt-Karten (Phantom-Karten aus der Zeit vor v0.394.0) ist nicht vorgesehen — sie
  stören nicht, der Trainer zeigt sie ohnehin nicht.

<a id="a53"></a>

### A53 · Code-Review 2026-08-07 (Stack-weit, alle 6 Repos — GEFIXT in v0.340.0)

_Noch offen in `TODO.md`: K19, E2, E7, E8, E33, B6._

Multi-Agent-Review über rookhub (api+frontend), chessresults_crawler, piratechess_docker,
schach-bot, log-watcher, repcheck + Infra/CI. 71 Roh-Findings, 20 adversarisch widerlegt, 51 übrig
— **alle verifizierten Punkte sind behoben und gepusht** (rookhub v0.340.0, repcheck v1.38.1, die
übrigen Repos ohne eigenes Versionsschema). Vollständiger Bericht mit Fehlerszenarien, Belegen und
den widerlegten Punkten: `rookhubstack/CODE_REVIEW_2026-08-07.md`.

**Die zwei schwersten Funde waren stille Korrektheitsfehler, beide an Prod-Daten belegt:**
(1) `[FEN]`-Header wurde von beiden Server-PGN-Walkern ignoriert → ~7.700 Repertoire-Linien (ganze
Chessable-Kurse) fielen aus dem Positions-Index; (2) der Linien-Hash driftete zwischen Server (rohe
PGN-Tokens) und Frontend (chess.js-kanonisch) → „auf Chessable trainiert" rückte bei
Umwandlungs-Linien den SR-Fortschritt nicht vor. Dazu als schwerster Security-Fund: das
`rkh_`-Extension-Token war außerhalb des ExtensionControllers ein Voll-Account-Token
(E-Mail ändern → „Passwort vergessen" → Kontoübernahme); der Scope wird jetzt zentral erzwungen.

**Lehre fürs nächste Mal:** die Gegenleser haben in **vier von sechs** Bereichen Fehler gefunden,
die der jeweilige Fix selbst eingeführt hatte (Watchdog setzte laufende Browser-Importe zurück;
piratechess-Force-Refresh löschte den einzigen Linien-Speicher VOR dem Abruf; log-watcher bildete
die Alarm-Signatur nach dem PII-Schwärzen → zweiter Angreifer im Cooldown des ersten;
Compose-Beispiel hätte mit leerem `ENCRYPTION_KEY` still mit `SHA256("")` „verschlüsselt").
Ein Fix-Durchgang ohne unabhängiges Gegenlesen wäre netto schlechter gewesen als kein Durchgang.

#### Bewusst geparkt (zu großer Umbau für einen Sammel-Durchgang)
- [ ] **`BookPuzzleComponent` (~1600 Zeilen) in Modus-Strategien zerlegen.** Bedient Kurs, Buch,
  Daily, Wochenpost und geteiltes Einzelpuzzle in einer Klasse; Modus-Fallunterscheidungen ziehen
  sich durch Laden, Speichern, Navigation, Review und Teilen. Laut Changelog wiederkehrende
  Regressionsquelle. Schnitt: je Modus ein kleiner Service mit `load/next/report/share`, Komponente
  auf Darstellung + Delegation reduzieren. (Verifiziert als PLAUSIBLE/low — Aufwand ≫ Einzelnutzen,
  lohnt nur zusammen mit dem geparkten Punkt „Cross-Solver-Duplikation".)
- [ ] **Refresh-Token-Rotation statt langlebiger JWTs.** `rememberMe` gibt 30 Tage (Konfig bis 90),
  es gibt keinen serverseitigen Widerruf außer der SecurityStamp-Prüfung bei Passwortänderung. Ein
  abgegriffenes Token bleibt sehr lange gültig. Ziel: kurzlebiger Access-Token (1–24 h) + rotierender
  Refresh-Token, mindestens aber eine Session-Liste zum Widerrufen.
- [ ] **Key-Rotation für die verschlüsselten Chessable-Credentials.** `EncryptionService` leitet aus
  einem einzigen `Encryption:Key` ab, kennt keine Key-Version, und der Alt-Pfad `DecryptLegacyCbc`
  bleibt dauerhaft **AES-CBC ohne MAC** entschlüsselbar. Eine Rotation würde heute alle Credentials
  still entwerten (`TryDecrypt` → null). Nötig: Key-Version am Datensatz + Re-Encrypt-Migration,
  danach den Legacy-Pfad entfernen. (Seit v0.340.0 bricht wenigstens ein LEERER Key den Start ab,
  statt mit `SHA256("")` schein-zu-verschlüsseln.)
- [ ] **Zeitzonen statt harter UTC-Tagesgrenzen.** `TrainingGoalService`, `BookPuzzleService`,
  `LeaderboardService`, `PlayTimeService` rechnen durchgängig mit `DateTime.UtcNow.Date`; im
  gesamten API-Code null Treffer für `TimeZoneInfo`. Bei österreichischer Nutzerbasis rollen Streak,
  Tagesziel und Tagespuzzle im Sommer um 02:00 Ortszeit — zwischen Mitternacht und zwei zählt alles
  auf den Vortag. Immerhin konsistent falsch (`DateTime.Now` kommt nirgends vor). Braucht eine
  Nutzer-Zeitzone im Profil + eine zentrale „Tagesgrenze"-Hilfe, sonst driften die Bereiche
  auseinander.
- [x] **Integrationstests gegen echtes MariaDB + Migrations-Smoke-Test in der CI** — **erledigt v0.377.6.** Neues Projekt `tests/RookHub.Api.IntegrationTests`: faehrt die ECHTE Anwendung per `WebApplicationFactory<Program>` gegen ein Wegwerf-Schema hoch (echter DI-Container, echte Service-Registrierungen, echter Provider) — die Tests pruefen also die Abfragen, die der Code wirklich absetzt, statt einer nachgebauten Kopie. Enthaelt: alle 139 Migrationen auf leerem Schema, Modell-gegen-Snapshot-Abgleich (faengt die vergessene Migration), und Uebersetzungstests fuer Kursstatistik / Partienliste / Chessable-Kennungen. CI-Job `test-rookhub-integration` mit `mariadb:11`-Dienstcontainer; haengt ueber `docker.yml → needs: tests` automatisch im Freigabe-Tor fuer die Image-Pushes. Ohne `ROOKHUB_TEST_MYSQL` ueberspringen sich die Tests, `dotnet test` bleibt lokal ohne Docker gruen. **Nachgestellt und belegt:** eine C#-Methode im `Where` liess alle 2045 InMemory-Tests gruen und faellt hier sofort mit „could not be translated“.
  Backend-Tests laufen gegen EF InMemory (LINQ-to-Objects); Übersetzungsfehler, Collation-/
  Case-Sensitivity, Unique-Index-Verhalten bei NULL und fehlerhafte Migrationen fallen erst gegen
  echtes MariaDB auf — die eigene Doku warnt davor, ohne Gegenmaßnahme. Nötig: `db-integration`-Stage
  mit Testcontainers-MariaDB (leere DB → alle Migrationen → Snapshot-Vergleich) + eine kleine Suite
  für die riskanten Queries. Vom Test-Agenten bewusst übersprungen, weil es Workflow-Dateien und ein
  Docker-fähiges CI braucht.

#### Nachprüfung des Fix-Durchgangs (2026-08-07, eigener Verifikations-Lauf)
- [ ] **Chessable-Kursinhalt kann nicht aktualisiert werden — Entscheidung nötig.** piratechess hat
  jetzt ein `ForceRefresh`-Flag (umgeht den Rohdaten-Cache, ersetzt erst nach Erfolg per Upsert),
  aber **rookhub setzt es nirgends**. Damit bedient jeder Kurs-Abruf weiter den Stand des
  Erst-Imports: ein vom Autor aktualisierter Chessable-Kurs kommt nie an. Es blind für jeden
  „Aktualisieren"-Lauf zu setzen wäre falsch — der Reprocess will bewusst die ALTEN Rohdaten mit der
  NEUEN Pipeline neu parsen (kein Chessable-Traffic), und ein pauschales Erzwingen zöge alle Kurse
  erneut über die VPN-IPs (dokumentiertes Ban-Risiko). Zu entscheiden: eine eigene, seltene Aktion
  („Von Chessable neu laden", pro Kurs, gedrosselt) statt einer Kopplung an den Reprocess.

#### Kleinere Restpunkte aus dem Gegenlesen (nicht blockierend)
- [ ] **`PuzzleService.GetRandomAsync` (themesAny): Verteilung geändert.** Der neue Random-Seek zieht
  gleichverteilt über *Rating*, nicht über *Puzzles* — bei offener Rating-Spanne ist das Fenster der
  gesamte Pool, dünn besetzte Ränder werden übergewichtet und wiederholen sich. Praktisch entschärft,
  weil das Frontend immer `r.min/r.max` schickt; betroffen ist nur der rohe API-Aufruf. Entweder den
  Trade-off im Kommentar benennen oder das offene Fenster begrenzen.
- [ ] **Append-Sperre ist prozesslokal.** `AppendLiveAsync` serialisiert je (User, bid) über ein
  In-Memory-Semaphor; bei mehreren API-Instanzen bräuchte es ein DB-seitiges Schloss bzw. einen
  Unique-Index. Zusätzlich laufen `ImportPgnDirectAsync`/`ImportAsRepertoireAsync` NICHT unter dieser
  Sperre — Mixed-Path bleibt ein (kleines) Duplikat-Risiko für das `chessable-{bid}`-Repertoire.
- [ ] **log-watcher: serverseitige Filter-Aggregation für `warn_spike_ignore`** bewusst übersprungen
  (die Rausch-Muster werden weiterhin client-seitig aus den Top-Termen gerechnet → stille Degradation
  möglich, wenn ein Muster aus den Top-N fällt).

<a id="a54"></a>

### A54 · Code-Review 2026-07-26 (rookhub Frontend, `src/frontend`)

_Nichts mehr offen._

Review des Angular-Frontends (207 TS-Dateien / ~35.400 Zeilen ohne Specs): Lifecycle/RxJS-Teardown, Robustheit gegen Server-/Storage-Daten, Security/XSS, Performance + Bundle, Offline-/localStorage-Schicht, i18n/A11y, Struktur. **Stand: nur dokumentiert, nichts davon gefixt** (Basis v0.317.2, 1285 FE-Tests grün, Prod-Build sauber).

**Verifiziert = kein Handlungsbedarf:** kein XSS-Vektor (`[innerHTML]` nur auf eigenen i18n-Strings + chess.js-generiertem SAN; einziger `bypassSecurityTrust` = eingebettetes Discord-SVG-Literal); Teardown durchweg sauber (Timer/Listener/Subs in `ngOnDestroy`, `takeUntilDestroyed` bei den Poll-Timern, Board-Pointer-Listener + `ResizeObserver` + `ground.destroy()`); JWT nur an `/api`, 401→Logout, Retry-Interceptor nur idempotent; Routen vollständig geguarded (`:slug`-Catch-all bewusst als vorletzte Route); i18n ohne harte Strings (Scan über alle Templates: nur Eigennamen); Typsicherheit gut (9× `as any` in 35k Zeilen); SR-Offline-Spiegel (`repertoire-sr.util`) deckt sich exakt mit Backend `DefaultLevels`/`ScheduleLevel`/`HoursOf`.

<a id="a55"></a>

### A55 · Code-Review 2026-07-25 (rookhub Backend, `src/api` komplett)

_Noch offen in `TODO.md`: E37._

Umfangreiches Review des gesamten Backends (238 Dateien / ~30.600 Zeilen ohne Migrations): Auth/Authorization, offene Endpoints, EF-/Datenschicht, Hintergrund-Services, Chessable-Import-Pipeline, Performance, Struktur. Gesamtbild solide (kein Raw-SQL, LIKE-Sanitizing, konsequentes Race-Handling an Unique-Indizes, 1552 Tests grün).

**Gefixt v0.317.1** (Funde 1–6, api-Image, kein Reprocess):
- [x] **Buch-/Kursinhalte anonym vollständig auslesbar** — `?bookId=` überschrieb bei `/api/book-puzzles/random` den Pool-Filter ohne jede Prüfung, `/books` listete alle Bücher, `{id}/next` lief ein Buch von jedem Einstieg durch → Gruppen-/Freigabe-Gating war Kosmetik. Neue gemeinsame Regel `Services/Courses/BookAccess.cs` (anonym nur `IsPublic`/Pool-Flags; eingeloggt + eigene/geteilte/Gruppe; Einzel-Puzzle per Id bleibt bewusst offen).
- [x] **`users.manage` = de-facto Admin** — Impersonation eines Admin-Kontos bzw. Admin-Toggle ohne echte Admin-Rolle → beides jetzt admin-only (403).
- [x] **`UseRateLimiter` vor `UseAuthentication`** → `user-flag`-Policy fiel immer auf IP zurück (Pro-User-Drossel griff nie).
- [x] **Unbegrenzte Rekursion** im Catch-Zweig von `ShareCourseAsync`/`RepertoireService.ShareAsync` (jede `DbUpdateException` → Selbstaufruf; nicht-Duplikat = StackOverflow/Prozess-Abbruch) → auf `IsUniqueViolation` eingegrenzt + genau 1 Retry.
- [x] **Ingest-Puffer-DoS** — 128 MB/Session, aber unbegrenzt viele client-benannte Sessions → Deckel pro User (3) + prozessweit (512 MB) + SessionId-Validierung.
- [x] **500 bei `POST /api/puzzles/random-batch`** mit verdrehtem/extremem Rating-Fenster (`Random.Shared.Next(min, max+1)`) → DTO-`[Range]` + Service-Guard.

**Offen (bewertet, nicht gefixt):**
- [x] **`ComputeStatsAsync` im Hot-Path (MITTEL, Performance)** — **komplett erledigt.** Buchgroessen-Haelfte v0.377.1 (Puzzle-Liste nicht mehr laden, `total`/Kapitelzahl als SQL-Aggregate). **Historien-Haelfte v0.384.1:** `CourseAttempts` werden nicht mehr zeilenweise geladen; eine Gruppierung je Puzzle mit korrelierter Unterabfrage (`ORDER BY AttemptedAt, Id LIMIT 1`) liefert Zeitsumme und Erst-Versuch — eine Zeile je Puzzle statt je Versuch. Uebersetzung UND Weitergabe des Reset-Filters in die Unterabfrage per `ToQueryString()` belegt, dazu 3 Integrationstests gegen echte MariaDB (Erst-statt-Bester, Reset-Grenze, Gleichstand entscheidet die Id); gegengeprueft: bei umgedrehter Sortierung fallen 2 davon. War bis v0.377.6 blockiert, weil EF InMemory das nicht absichern kann.
- [x] **Kleinere Performance-Fallen (LOW)** — **alle 4 erledigt.** (1) `GamesController.List` zog ueber `CountPlies(g.Pgn)` in der Projektion die LONGTEXT-PGNs aller (bis 500) Partien → Zaehler als nullbare Spalte `SavedGame.MoveCount` persistiert, PGN nur noch fuer `MoveCount IS NULL` (v0.377.1). (2) `GetImportedOidsAsync` las bei jedem Extension-Poll jedes Repertoire-PGN komplett + Regex → Kennungen in `RepertoireFile.ChessableOidsCache` gemerkt, **selbstinvalidierend ueber die PGN-Laenge** (`CHAR_LENGTH` in SQL) statt Pflege an jeder Schreibstelle — eine uebersehene Schreibstelle faellt so nicht durch falsche Overlay-Haken auf, sondern nur durch einen Neuaufbau (v0.377.3). (3) `AppendLiveAsync`: Dedup ueber `existing.Contains(moves)` + `existing += …` je Linie war quadratisch → HashSet der exakten Zugtexte; `FileSize` zaehlte Zeichen statt Bytes (v0.377.3). (4) `BookPuzzleService.ImportAsync` lud ALLE `LineId`s der DB → nur noch die des Imports, in 500er-Bloecken (v0.377.3). Alle Projektionen per `ToQueryString()` gegen den echten MySQL-Provider belegt (die Tests laufen gegen EF InMemory und saehen ein Uebersetzungsproblem nicht). +5 Tests, gegengeprueft.
- [~] **Struktur (LOW)** — **`CanAccessAsync` erledigt (v0.378.1):** die Kurs-Zugriffsregel stellte bis zu SIEBEN sequenzielle Abfragen, obwohl alle Zweige ODER-verknuepft sind; jetzt eine gefaltete `Books.AnyAsync(...)` nach dem Vorbild `BookAccess.ReadableBy`. **Gegen echte MariaDB gemessen** (Befehls-Interceptor im Integrationstest): vorher 7, jetzt 1 — die alte Fassung laesst den Test fallen. Laeuft an jedem Kurs-Endpunkt, allein `CourseService` ruft sie an 17 Stellen. **Import-Zustaende auf Enum erledigt (v0.380.1):** `ChessableImportStatus` (5 Werte) + `ChessableImportPhase` (7 Werte) statt Zeichenketten ueber 8 Dateien; Werte-Konverter im DbContext, daher OHNE Migration und ohne Datenaenderung — DB und API-Vertrag bleiben byte-gleich (Integrationstest liest die Rohspalte gegen). Der Compiler fand dabei sofort zwei echte Fehler: die Feld-Doku nannte 3 der 5 Status-Werte, und zwei Test-Fixtures legten `Status = "importing"` bzw. `"fetching"` an — das sind PHASEN, keine Status. **Optionale Ctor-Parameter erledigt (v0.380.2):** `CourseService`, `RepertoireService` und `ProfileService` bauten sich `NotificationService`/`FriendService`/`BookAdminService` selbst, wenn der Aufrufer sie weglaesst — ausdruecklich „damit bestehende Test-Konstruktionen kompilieren". Alle 46 Aufrufstellen lagen in TESTS, im Produktivcode keine einzige. Jetzt verpflichtend + `TestServices`-Fabrik; laengste Konstruktionszeile 527 → 293 Zeichen. Ein Test fiel dabei zu Recht um: er teilt bewusst DIESELBE `RepertoireAnalyzeService`-Instanz, sonst prueft er zwei getrennte Caches — die Fabrik reicht sie jetzt durch. **OFFEN (1):** God-Services (`ChessableImportService` 1174, `CourseService` 1139, `TrainingGoalService` 962 Zeilen — seit dem Eintrag GEWACHSEN; grosser Diff, zahlt sich erst beim naechsten Anfassen aus); optionale Konstruktor-Parameter „fuer Tests“, die sich Abhaengigkeiten selbst bauen (`new NotificationService(db)` in `CourseService`/`RepertoireService`) statt DI/Fakes
- [ ] **Optional**: falls der `/kurs`-Katalog des Bots durch Fund 1 zu klein wird — entweder die betroffenen Bücher im Admin-Bereich auf einen Pool/`öffentlich` setzen, oder dem Bot einen authentifizierten Pfad geben (er hat bereits `SchachBot:StatsSecret`).

<a id="a56"></a>

### A56 · Code-Review 2026-06-30 (rookhub API, 5-Dimensionen-Fan-out)

_Nichts mehr offen._

Umfangreiches API-Review (Auth/Security, EF/Datenschicht, Controller, Geschäftslogik, Hintergrund-Services). **Gefixt + gepusht (v0.202.0–0.203.5):**
- [x] Rate-Limiter `auth`/`anonymous-puzzle`/`anonymous-tournament` pro-IP partitioniert (war je ein globaler Bucket → Login-DoS); Default-CORS ohne `AllowCredentials`; JWT-„Bleib eingeloggt" 365→90 T (v0.202.2)
- [x] Wochenpost-Übersicht N+1 + PGN-Parse je Post → `WeeklyPost.PuzzleCount` gecacht (v0.203.1)
- [x] Daily-Leaderboard Gold-Tie → Competition-Ranking; AdminMessages „letzte Nachricht" via `Max(Id)` statt `CreatedAt` (v0.203.2)
- [x] AutoSubscription: frischer Scope/DbContext pro User + Freundes-/Profil-Set 1× je User (v0.203.3)
- [x] SavedGame-Dedup hart per Unique-Index `(UserId,Source,ExternalId)` (v0.203.4)
- [x] Challenge-Batch `[MaxLength(50)]`; BookPuzzle-Routen `{id:int}`; RepertoireTraining-Review Race-Catch; TournamentMonitor `TryGetInt32` (v0.203.5)

**Bewusst NICHT umgebaut (gegen reale Prod-Größe geprüft 2026-06-30 — 49 User):** Die „unbounded read"-Funde sind bei dieser Größenordnung Nicht-Probleme und ein SQL-Umbau brächte echtes Pomelo-Übersetzungsrisiko ohne Nutzen:
- [ ] Daily Hall-of-Fame lädt „alle" Daily-Attempts in den Speicher → real **50 Zeilen** (14 Dailies). Revisit erst bei ~100× Nutzerwachstum.
- [ ] TrainingGoal `daily-series` lädt ganze User-Historie → real max **1355 Zeilen** (ein User). Unkritisch.
- [ ] Leaderboard `alltime` lädt distinct (User,Puzzle)-Paare → real **~1900 Zeilen**; zudem **bewusst provider-sicher** designt (Kommentar: vermeidet `COUNT(DISTINCT)` im GroupBy). Nicht anfassen.
- [ ] ChessableImport ohne `RowVersion`-Concurrency-Token: die realen Stall-Incidents sind bereits anderweitig adressiert (atomarer `ExecuteUpdate`-Claim v0.184.25 + Watchdog v0.192.0 + Download-Lane-Gate v0.195.4). RowVersion-Retrofit auf dem Import-Hot-Path = hohes Regressionsrisiko bei marginalem Zusatznutzen → zurückgestellt.
- [ ] PuzzleChallenge-Pending-Dedup als DB-Constraint: MySQL kann keine partiellen Indizes; ein voller Unique-Index würde legitime Re-Challenges nach Auflösung blocken. Race nur bei Doppelklick → geringer Nutzen, ausgelassen.
- [x] Anonymer Buch-Versuch ohne Unique-Constraint → **erledigt v0.203.8** (Unique `(BookPuzzleId, AnonymousSessionId)` + Race-Catch).

#### 2. Pass (vertieft, Chessable/Import/Auth) 2026-06-30
- [x] **Cached-Content-Bypass, 2. Tür** (Reprocess-Re-Fetch ohne Eigentums-Check) → **gefixt v0.203.9** (`EnqueueReimportAsync` → `OwnerHasCourseAsync`).
- [~] **piratechess Defense-in-Depth (MEDIUM)** — **2026-08-09 BEWUSST nicht umgesetzt:** die uid-Bindung des Kurs-Caches kollidiert mit dem per Tests fixierten Admin-Feature „Kurs im Namen eines Users laden" (Bearer-Quelle ≠ Besitzer). Bleibt Defense-in-Depth-Wunsch hinter Service-Key + Netz-Isolation. Urspruenglich:: `POST direct/course` liefert gecachte Kurse OHNE Bearer-Eigentumsprüfung — heute nur durch Service-Key + Netz-Isolation + den rookhub-Check abgesichert. Geleakter Service-Key / Rogue-Container im `chessable-bridge`-Netz könnte jeden gecachten Kurs lesen + via `GET courses/cached` alle bids enumerieren. Echte Prüfung kostet einen Chessable-Call pro Cache-Treffer (hebt Cache-Vorteil auf) → bewusst zurückgestellt; Kontrolle = langer/rotierter Service-Key + gesperrte Bridge-Netz-Mitgliedschaft. (Cache-POISONING NICHT möglich — `SetAsync` nur mit selbst-gefetchten, `IsComplete`-validierten Daten.)

<a id="a57"></a>

### A57 · Audit-Funde 2026-06-18 (Frontend Code Review)

_Noch offen in `TODO.md`: K15, G9._

Fan-out-Review des Angular-Frontends (6 Dimensionen: Security, State/RxJS, Performance, Robustheit/TS, A11y/i18n, Wartbarkeit). **Alle [Hoch]-Funde + 2 [Mittel] direkt gefixt** (v0.155.4–0.155.12, committet+gepusht, 429 FE-Tests grün, Prod-Build sauber):
- hr-Übersetzung vervollständigt (39 fehlende Keys, ganzer `messages`-Namespace) — 0.155.4
- JWT nur noch an `/api` (kein Token-Leak an Dritt-URLs) — 0.155.5
- Wochenpost-Upload Client-Validierung (.pgn ≤10 MB) — 0.155.6
- ENDLESS_POOL_KEY geteilt (war 2× definiert) — 0.155.7
- LOCALE_ID/Datums-Lokalisierung (war immer en-US; de-DE-Hardcode in endless-history weg) — 0.155.8
- User-Suche entkoppelt (friends switchMap, admin debounce+switchMap) gegen Out-of-order — 0.155.9
- Puzzle-Lade-Races (puzzle/book/endless: loadEpoch + runGeneration-Guard) — 0.155.10
- Analyse: kein doppeltes analyze() bei Linien-/Tiefenwechsel — 0.155.11
- A11y: aria-labels für Icon-Only-Buttons (friends/gear/back) — 0.155.12

**Round 2 zusätzlich gefixt (v0.155.14–0.155.18):** endless-history View-Model statt JSON.parse pro CD (0.155.14); RAF-/Timer-Cleanup chess-board+api-tokens (0.155.15); friends nested-subscribe via switchMap entflochten (0.155.16); Typing `Repertoire.kind`→Enum + endless-storage `<{id}>` (0.155.17); Custom-Overlays Escape/Focus-Trap/role=dialog + version-link tastaturbedienbar (0.155.18).

**Verifiziert = kein Handlungsbedarf:** Singleton-Engine-Lifecycle (`AnalysisEngineService` `providedIn:'root'` + `AnalysisComponent.ngOnDestroy → engine.destroy()`) ist **korrekt by design**: `analyze()` ruft `init()`, das den Worker nach `destroy()` neu erzeugt; `app.component` setzt `reportEngineEvent` auf der Singleton-Instanz (überlebt destroy). `destroy()` beim Verlassen von /analysis gibt die ~7 MB WASM frei → erwünscht. Component-scopen würde die Telemetrie-Verdrahtung zerreißen → NICHT ändern.

**Weiter geparkt (Aufwand/Regressionsrisiko, brauchen Laufzeit-Verifikation):**
- [~] **`OnPush` ausrollen** → **fortgesetzt v0.184.20/0.184.22/0.184.30**: präsentationale Komponenten loading-spinner, puzzle-tags, theme-picker, review-nav, promotion-picker (R3/R5) + **puzzle-your-turn, puzzle-status-card, puzzle-rating-card, viz-card** (v0.184.30 — alle nur primitive Inputs, Eltern rebinden je CD, keine In-place-Mutation; +Spec). OFFEN: die wertvollen, aber risikoreichen Solver/Analyse/Turnier-Tabellen (Timer via `NgZone.runOutsideAngular`) — bewusst nicht angefasst.
- [~] **God-Components entzerren / Service-Layer** → **weitgehend erledigt v0.184.16–0.184.22**: Services extrahiert für repertoire-list/tournament-list/dashboard (R3) + **friends/friend-stats/friend-revenge/challenge-friends (FriendsService), public-tournament (PublicTournamentService), profile+games-list (ProfileService), repertoire-detail/-edit (RepertoireService erweitert)** (R5, +Specs). `changePassword`→AuthService. OFFEN: api-tokens (eigener Dialog-Flow), puzzle/endless-history (komplexer State); God-Components `endless-puzzle` (1359 LOC) + `admin.component` (732) noch nicht zerlegt.
- [~] **Cross-Solver-Duplikation in `BasePuzzleSolver` hochziehen** → **teilerledigt v0.184.31**: `formatTime` (5× byte-identisch in puzzle/book/endless + status-/your-turn-Card) → gemeinsame `puzzle-format.util.ts` (`formatPuzzleTime`), Basis-`formatTime` delegiert. Einzel-Stoppuhr-Timer (`elapsedSeconds`/`stopwatch`/`startTimer`/`stopTimer`, byte-identisch in puzzle+book) in die Basis hochgezogen; Endless erbt `elapsedSeconds`+`formatTime`, behält bewusst seine Doppel-Stoppuhren (Session+Puzzle). +2 Specs, alle Solver-Specs grün. OFFEN (bewusst nicht angefasst): eval-Toggle + Keyboard-Handler + Theme-Setter divergieren genug zwischen den Modi (mode-spezifische Tasten/Theme-Persistenz), dass ein Hochziehen mehr Override-Mechanik als Ersparnis brächte.
- [x] **Test-Lücke** → **erledigt**: v0.184.11 Specs für `menu.service`/`preferences.service`/`chessable.service`/`admin.service` + `profile.component`; v0.184.19 `admin.component`-Spec (Direkt-Instanziierung im Injection-Context, Tab-URL/loadAllUsers/Recompute/Guard). Damit ist der Audit-Gap geschlossen.
- [~] **Klickbare `<div>`/`<span>`/`<mat-icon>`** ohne Tastatur → **fortgesetzt v0.184.13 + v0.184.20 + v0.184.32**: theme-chips/endless-history-Karte (0.184.13); puzzle-tags-Toggle, repertoire-tree (crumb/child-item), repertoire-lines (line-item) (0.184.20); **tournament-favoriten** (v0.184.32): die Favoriten-Sterne (`<mat-icon class="fav-icon">` Spieler+Team) UND die klickbare Mobil-`player-card` in tournament-detail+public-tournament sind jetzt tastaturbedienbar (`role=button`/`tabindex=0`/`keydown.enter`+`space`/`aria-label`+`aria-pressed`/`:focus-visible`; i18n `tournaments.favorites.toggleAria`). Anders als die alte Notiz behauptete, GAB es klickbare Nicht-Button-Stellen. OFFEN (separater Fund): die `team-link`-Spans (Team-Spieler anzeigen) — kleinere Sekundär-Aktion, später.
- [~] Kleinkram-Rest: api-tokens-Subscribes **erledigt v0.184.12** (filter/switchMap/catchError). OFFEN: `AppNotification.type:string` als Union (bewusst offen — Server-getriebenes Feld, Über-Constraint-Risiko).

<a id="a58"></a>

### A58 · Audit-Funde 2026-06-16 (Code-Review aller Repos)

_Noch offen in `TODO.md`: E35, M8._

Read-only-Review über rookhub (API+Frontend), chessresults_crawler, schach-bot, piratechess_docker. **5 Top-Funde direkt gefixt** (in v0.149.2 / piratechess): #1 Revenge-`solved` serverseitig hergeleitet+Dedupe, #3 Job-Feld-Data-Race (Gate/Complete/Snapshot), #4 Per-Bid-Lock gegen Doppel-Fetch, #5 Admin-Deep-Link via queryParamMap-Abo, #8 `GetThreadsAsync` auf GROUP-BY/bounded umgebaut. Rest hier geparkt (priorisiert; vieles intern/VPN-geschützt → Risiko realistisch einordnen):

#### rookhub API
- [x] HIGH `EncryptionService`: **erledigt** — rookhub (0.176.2) + piratechess (Commit 38cc375) auf AES-GCM + `SHA256(key)` + `TryDecrypt` + Längen-Guard; Alt-CBC bleibt rückwärtskompatibel lesbar (kein Migration). Call-Sites nutzen `TryDecrypt` → kein 500 mehr bei Rotation. Beide Repos: Tests grün. (piratechess noch NICHT getaggt/deployed.)
- [x] HIGH `AdminMessageService.EnsureThreadAsync`: PK-Race bei gleichzeitiger Erst-Nachricht → behoben (0.152.5): EnsureThreadAsync legt die Thread-Zeile jetzt in EINEM eigenen SaveChanges an und fängt `DbUpdateException` (PK-Konflikt) ab → eigene Add-Entry detachen + existierende Zeile nachladen. Idempotenz-Test ergänzt (3× EnsureThread → 1 Thread-Zeile + Claim bleibt). Hinweis: der echte Concurrency-Pfad ist mit InMemory nicht deterministisch nachstellbar → gegen MariaDB verifizieren.
- [x] HIGH ChessableImport: kein atomarer Claim beim Job-Picking → **erledigt v0.184.25**: `RunNextAsync` übernimmt den fair nächsten Job per atomarem `ExecuteUpdateAsync` (Phase „queued"→„claimed", gefiltert auf unveränderte Phase) auf relationalen Providern; nur der Worker mit 1 getroffener Zeile bearbeitet ihn, verlorene Claims probieren den nächsten Kandidaten. InMemory-Re-Check-Fallback (kein `ExecuteUpdate`-Support). +2 Tests.
- [x] MED Challenge-`ResolveAsync`: `solved` serverseitig hergeleitet — **erledigt v0.184.5**: asymmetrisch — „nicht gelöst" wird übernommen, „gelöst" nur wenn ein bestätigter gelöster Versuch (`PuzzleAttempts`/`BookPuzzleAttempts`) seit Erstellen der Challenge existiert (`HasConfirmedSolveAsync`, analog Revenge). `timeSpentSeconds` bleibt geklemmt geglaubt (kosmetisch). +2 Tests.
- [x] MED N+1 im Challenge-Batch → behoben (0.152.7): `FriendService.GetAcceptedFriendIdsAsync` (eine Abfrage statt N× `AreFriendsAsync`) + Duplikat-Check für alle Kandidaten in EINER Abfrage; Benachrichtigung via `CreateManyAsync` (ein Save). Vorher teilerledigt (0.152.3): `NotificationService.CreateManyAsync` für die Admin-Schleife. (+1 Test: nur erstellte Empfänger werden benachrichtigt; 16 ChallengeControllerTests grün.)
- [~] MED `FriendService.SearchUsersAsync`: **Such-Teil erledigt v0.184.26** — Identitäts-/Konto-Felder (Username/chess.com/Lichess/FIDE/ChessResults) auf Präfix (`StartsWith`, indexfreundlich, Username-Unique-Index greift) statt `LIKE %q%`; nur DisplayName bleibt Teilstring (Mitte zählt dort). Länge (50) + Take (20) zusätzlich service-seitig hart gekappt + leere/Wildcard-Query → leer. +3 Tests. OFFEN: Auth-Rate-Limiter IP- statt account-basiert (Credential-Stuffing über viele IPs).
- [x] LOW (0.152.6): `GetUserCoursesAdmin` prüft jetzt User-Existenz → 404 statt irreführender 400; `Mask` zeigt nur noch die letzten 4 Zeichen (Anfang nicht mehr preisgegeben). `RunDetached` existiert nicht mehr (Import-Service = `RunNextAsync`/`RunAsync`) → Fund obsolet. (+2 Controller-Tests, Mask-Test angepasst.)

#### rookhub Frontend
- [x] HIGH Test-Lücke: `InAppNotificationService`, `notification-text.ts`, `messages.component`, `notifications.component` ohne Spec → behoben (0.152.4): 4 neue Specs, 22 Tests (Service: Count/markSeen-Clamp/markAllSeen/reset/Query-Params; notification-text: Key-Wahl inkl. _solved/_failed + Chessable-Suffix + Icon-Map; beide Components direkt instanziiert: loadMore-Pagination/open-markSeen+navigate bzw. load+markUserSeen/send-trim/Fehlerpfade).
- [x] MED `/messages` Refresh-on-focus (0.154.1): `MessagesComponent` lädt den Thread bei `window:focus` neu (still, kein Spinner, nicht während Senden) → neue Admin-Antwort + Read-State sofort aktuell. +2 Specs.
- [x] MED Tab-Index: **erledigt** — (0.154.2) `messagesTabIndex=6` Magic Number ersetzt durch `admin-tabs.ts` (`ADMIN_TAB_KEYS` + `adminTabIndex()`, Deep-Link auf BELIEBIGEN Tab-Key generalisiert, Guard-Test hält die Reihenfolge mit dem HTML konsistent); (v0.184.19) `onTabChange` schreibt den Tab als `?tab=<key>` zurück in die URL (`queryParamsHandling:'merge'`, `replaceUrl`), Reload/Back behält den Tab. Spec deckt Write-back + Out-of-range ab. (Bei 2026-06-24-Sichtung als bereits erledigt verifiziert.)
- [x] MED Label-Methoden im Template (`translate.instant` je CD-Zyklus während Polling) → **erledigt**: (v0.184.8) Dashboard `chessableActive` + Admin-Importliste `adminImports` cachen ihre Labels je Poll; (v0.184.28) `chessable.component` `activeImports`-Dict cacht jetzt ebenfalls — `ActiveImport = ChessableImport & { queueLabelText }`, EINE Helper-Methode `setActiveImport` berechnet das Label bei jedem Update (load/start/applyUpdate/pollActive), Template bindet `imp.queueLabelText` statt `queueLabel(imp)`. +2 Specs.
- [x] MED Badge-Flackern: **erledigt v0.184.7** — `refreshCount` ignoriert innerhalb eines 5-s-Schutzfensters nach einer optimistischen `markSeen`/`markAllSeen`-Verkleinerung einen HÖHEREN Serverwert (verhindert das Zurückspringen durch einen gleichzeitig gestarteten, veralteten Refresh). +1 Spec.
- [x] LOW `dlImport`-Polling + Admin-Kleinkram → **erledigt**: (v0.184.8) `dlImport`-Polling stoppt nur bei Endzuständen, `loadAllUsers`-Error-Hinweis, `acceptDisclaimer`-Doppelsubmit-Guard; `availableUsers()` ist seit v0.184.19 memoisiert (Feld + `recomputeAvailableUsers`, keine Allokation je CD); (v0.184.29) `bypassSecurityTrustUrl`-Bookmarklet mit Origin-Guard + Sicherheits-Kommentar abgesichert (Code rein app-konstruiert, kein User-Input), Mitglieder-Dropdown-„500er-Limit" bewusst belassen (kleiner Nutzerkreis) + warnt jetzt bei `totalCount > 500` statt still abzuschneiden. +2 Specs.

#### piratechess_docker
- [x] HIGH „Chessable"-HttpClient nie in `Program.cs` registriert — **erledigt 2026-06-23 (piratechess Commit `6de7fa7` in der Kopie `rookhubstack`, committet, NICHT gepusht/getaggt/deployed):** `builder.Services.AddChessableHttpClient(builder.Configuration)` in `Program.cs` ergänzt → `CreateClient("Chessable")` läuft jetzt über den gluetun-Proxy (:8888) statt Default-Client ohne Proxy. Fixt `WaitForProxyReadyAsync` (Readiness-Probe nach Rotation) UND `VpnController`-IP-Status-Fallback (meldete sonst Host-IP). +Regressionstest `ChessableHttpClientRegistrationTests` (148 Tests grün).
- [x] HIGH `ServiceKeyAuth` zeitkonstant → **erledigt 2026-06-24 (piratechess 5719d0e):** `CryptographicOperations.FixedTimeEquals` + `header.Count==1`-Guard. +1 Test.
- [~] MED Rotations-Zähler / Job-Store / RunFetch / cached → **2026-06-24:** Job-Store-Leak **behoben** (CourseFetchJobStore.Prune: TTL 30 min terminal / 6 h hart / Cap 500, lazy beim Create; piratechess Commit Job-Store). ~~`RunFetchAsync`/`ct` war bereits durchgezogen~~ → zusätzlich curl-Prozess-Kill bei Cancel ergänzt. **Korrektur 2026-10-01 (Codereview S2-008):** das stimmte nicht mehr — `StartCourse` startete `RunFetchAsync` ohne Token, der curl-Kill griff nie, und ein in rookhub abgebrochener/pausierter/stillstehender Import wurde bei piratechess trotzdem ganz geholt. Behoben: piratechess 16622a04 (`DELETE course/{jobId}`, Job-Token + ApplicationStopping), rookhub ruft den Abbruch bei Abbrechen, Pausieren und erkanntem Stillstand best effort auf (W4 S2-008; 404/405 eines älteren piratechess wird ignoriert). **Verworfen (kein Defekt):** geteilter Rotations-Zähler ist für EINE Exit-IP korrekt; `cached`-AnyAsync würde den Truncated-Cache-Schutz brechen (Dekompression ist load-bearing, siehe Code-Kommentar).
- [x] LOW `.Wait()`/`int.Parse`/Unique-Index/RawResponses → **2026-06-24:** SignalR-Progress fire-and-forget statt `.Wait()` (sync-over-async); `int.Parse(claim)`→`GetRequiredUserId()` (401 statt 500); Login-JWT in Roh-Antwort redigiert + Retention existiert bereits (`RawResponseRetentionService`, 14 Tage). **Gegenstandslos:** `CachedCourse`/`GeneratedPgn` sind tote Tabellen (kein Upsert-Code mehr); die Live-Caches `CachedRawCourse`/`CachedRawLine` haben bereits Unique-Indizes.

#### chessresults_crawler
- [x] HIGH Voll-HTML-Body (bis 500 KB) auf `Information` → **erledigt (0.115.1)** — Dublette des Funds unter „## Audit-Funde 2026-06-13 / chessresults_crawler / Body-Logging" (nur noch Größe/Status geloggt).
- [~] HIGH VPN-Rotation läuft IM gehaltenen Semaphor → blockiert alle Parallel-Crawls bis ~8 s (Timeout-Risiko); 429/5xx von chess-results.com lösen kein Backoff aus (harter Job-Fail) → `Retry-After`/Polly. (= derselbe Fund wie „HIGH VPN-Rotation läuft im Request-Lock" im 2026-06-13-Abschnitt — hier konsolidiert.) — **ROTATION-TEIL ERLEDIGT** (2026-07-05, crawler `d64b4fc`, rookhub v0.260.1, gepusht): der ~5s-Public-IP-Poll läuft jetzt detached außerhalb des Rate-Limiters (`RestartVpnTunnelAsync` + `LogNewPublicIpDetached`), nur der eigentliche Tunnel-Neustart bleibt im Lock (Tunnel ist dabei ohnehin unten). Knobs `Crawler:RotateAfterRequests`/`VpnRestartPauseMs`/`MinDelayMs` konfigurierbar. **OFFEN: der 429/5xx-`Retry-After`/Polly-Backoff-Teil** — chess-results.com-4xx/5xx macht weiterhin nur EINEN Fixed-Delay-Retry (kein Honorieren von `Retry-After`, kein Exp-Backoff, retryt auch nicht-retrybare Codes wie 404/403). Fetch-Retry-Pfad in `FetchWithRedirectAsync`/`FetchHtmlAsync` + POST-Suchpfade.
- [~] MED **teilerledigt 2026-06-24 (Crawler-Commits c518e74/cf6b5a9/7522f3a/bc59f31, NICHT gepusht):** `ExtractHiddenField` von Regex auf **AngleSharp** umgestellt (name→id-Fallback, +6 Paritäts-/Robustheits-Tests); defensives **Response-Größenlimit** beim Lesen (`Crawler:MaxResponseBytes`, Default 32 MB, streamender `ReadBodyBoundedAsync` bricht statt OOM ab, +2 Tests); **Player/Team-Upsert in DB-Transaktion** geklammert (gegated über `Database.IsRelational()` → InMemory bleibt grün, +1 Test). OFFEN: Encoding-Annahme (windows-1252-Umlaute → Datenkorruption) — bewusst NICHT angefasst (zu riskant ohne Live-Daten); normalisiertes Team-Matching.
- [~] LOW Crawler-Kleinkram → **teilerledigt (Crawler f5071aa/052007b, rookhub v0.184.21):** `/api/health/ip` ist jetzt API-Key-pflichtig (war unauth + Outbound-Trigger); Phantom-Runden werden gegen `TotalRounds` geclampt (`ParseAvailableRoundsAsync(html, maxRound)`). OFFEN: `ApiKeyMiddleware` Fail-Fast in Prod bei leerem Key (bewusster Dev-Fallback); Retry-Pfad-Duplikation in `FetchWithRedirect/FetchHtml` (kein Bug — Retry-Exception soll propagieren; reiner Code-Smell, deferred).

#### schach-bot
- [~] HIGH Webhook Replay-/Timestamp-Schutz + `daily-regenerate`-Idempotenz → **erledigt 2026-06-24 (schach-bot e523896, v2.70.0):** `_verify_signature` zieht optionalen `X-Webhook-Timestamp`-Header in die HMAC (`HMAC("<ts>.<body>")`, ±300s-Fenster); fehlt der Header, greift der alte body-only-Pfad (rückwärtskompatibel). `daily-regenerate` ist idempotent (no-op wenn aktuelle puzzleId == regenerierte) + puzzleId validiert. OFFEN: **rookhub-Seite `SchachBotWebhookService` muss Timestamp signieren+senden** (sonst kein scharfer Replay-Schutz); Port `0.0.0.0:9000` nicht veröffentlichen = Compose/Deploy-Aufgabe.
- [x] HIGH `asyncio.create_task`-Schwarm (Reinforcement-DMs) → **erledigt 2026-06-24 (schach-bot 1e9eabc, v2.71.0):** `core.reinforcement.spawn_dm()` hält Task-Referenzen in einem Set (GC-Schutz) + drosselt via `asyncio.Semaphore` (`_MAX_CONCURRENT_DMS`=3); daily_results + weeklypost nutzen ihn. (Slacker-DMs im Motivations-Loop werden bereits sequenziell awaited, kein Schwarm.)
- [x] MED KI-Chat-Caps → **erledigt 2026-06-24 (schach-bot aa3ebce, v2.72.0):** Tages-Token-Cap pro Nicht-whitelisted DM-User (`CHAT_DAILY_TOKEN_CAP`, chat.json `usage`); `analyze_move` `fen`-Override nur als Folgestellung des Puzzles (`_is_followup_position`); `_rate_hits` gebounded (Prune+FIFO `_RATE_LIMIT_MAXSIZE`=5000); Motivations-/Reinforcement-`_via_claude` mit `asyncio.wait_for(30s)`.
- [~] LOW Webhook-/SFTPGo-Härtung → **größtenteils erledigt 2026-06-24:** SFTPGo-Passwort als separate Spoiler-Nachricht statt im Link-Block (fb10044, v2.72.1); Webhook `client_max_size` (256 KiB) (e523896, v2.70.0). OFFEN: Help-Definitionen aus `bot.py` auslagern (zyklische Kopplung mit `chat_tools`).

<a id="a59"></a>

### A59 · Audit-Funde 2026-06-13 (Code- + Security-Review aller Repos)

_Noch offen in `TODO.md`: K5, E12, B1, B9._

Read-only-Audit über rookhub (API+Frontend), chessresults_crawler, schach-bot, piratechess_docker, repcheck. Zwei sichere Fixes direkt erledigt (s. u.), Rest geparkt — priorisiert. Adressraum-Hinweis: vieles davon ist intern/VPN-geschützt; Risiko realistisch einordnen.

#### chessresults_crawler
- [x] **Body-Logging nach ES** — `LogCrawlRequest` loggte bei jedem erfolgreichen Fetch bis 500 KB Roh-HTML (Spieler-PII + ES-Bloat). In 0.115.1 entfernt (nur noch Größe). (`CrawlerService.cs:700`)
- [x] **HIGH `/api/health/ip` offen + triggert Outbound** → **erledigt 2026-06-24 (Crawler f5071aa, rookhub v0.184.21):** aus `IsOpenPath` entfernt → API-Key-pflichtig; nur noch `/api/health` (Liveness) offen.
- [x] **HIGH VPN-Rotation läuft im Request-Lock** → **ERLEDIGT (Crawler v0.260.1), am 2026-08-26 im Code gegengeprüft:** `RateLimitAsync` hält den Semaphor nur noch für den eigentlichen Tunnel-Neustart (da darf ohnehin kein Request raus); die rein informative Public-IP-Ermittlung (5×1 s Polling) läuft detached außerhalb des Locks. Stand hier noch als offener HIGH. Offen bleibt nur der 429/Retry-After-Backoff — geführt beim `[~]`-Zwilling im Crawler-Abschnitt.
- [x] MED verwaiste `Queued`-Jobs ohne Recovery — **erledigt (0.176.3, Crawler 66722a4):** `CrawlJobRecovery.RecoverStaleJobsAsync` setzt beim Start alle Queued/Running-Jobs auf Failed (in `Program.cs` nach `Migrate()`) → kein dauerhaft blockierter ActiveKey mehr. Tests `CrawlJobRecoveryTests`.
- [x] MED finaler Status-Save mit bereits gecanceltem Token → **erledigt (0.176.4, Crawler fed3c65):** finaler `SaveChangesAsync(CancellationToken.None)` (Z. 134) → Status wird auch bei Cancellation persistiert. (Hinweis: der mittlere Save bei `:42/70/114` läuft weiter mit `ct` — gewollt, nur der FINALE Status-Save muss garantiert durchgehen.)
- [x] MED Team-Upsert via `ToDictionaryAsync(t => t.Name)` → **erledigt (0.176.4, Crawler fed3c65):** `CrawlerService.BuildTeamNameMap` (tolerant, kleinste Snr gewinnt) statt ToDictionary; Tests `CrawlerServiceTeamMapTests`.
- [~] LOW Retry-Pfad in `FetchWithRedirect`/`FetchHtml` — **2026-06-24 bewusst nicht geändert:** kein Bug (die Exception des einen Retry SOLL propagieren); reine Copy-paste-Duplikation, Refactor des Kern-Fetch-Pfads lohnt das Regressionsrisiko nicht. (siehe 2026-06-16-Abschnitt, Crawler-Kleinkram)

#### piratechess_docker
- [x] **HIGH curl-Arg-Injektion via `bid`** → behoben (piratechess b398963): Umstieg auf `ProcessStartInfo.ArgumentList` (jeder Wert ein escapetes argv-Token, content-agnostisch → schützt bid/uid/oid/bearer/url). `BuildGetArgs/BuildPostArgs` → `List<string>`, 3 Sicherheitstests. DEV deployed.
- [~] **HIGH gluetun `auth = "none"`** — *nur Verweis, nicht doppelt abarbeiten:* Master-Eintrag ist „gluetun-Control-Server API-Key“ im Abschnitt Refactoring/Qualität, dort steht der aktuelle Stand (Code beidseitig fertig, offen ist die Deploy-Seite). (**= Dublette** von „gluetun-Control-Server … auf API-Key-Auth härten" im Refactoring-Abschnitt oben — dort der Master-Eintrag inkl. Crawler-Seite) — Code fertig (piratechess b398963, DEV deployed): GluetunControl-HttpClient sendet `X-API-Key`, WENN `Gluetun:ApiKey` gesetzt (rückwärtskompatibel: ohne Key kein Header). **OFFEN = Aktivierung (koordinierter Restart):** in `/opt/stacks/rookhub-schach{,-dev}/gluetun-auth.toml` `auth="apikey"` + `apikey=<secret>`, `GLUETUN_APIKEY` in beide `.env` → `Gluetun__ApiKey`-Env, dann **gluetun + piratechess-api ZUSAMMEN** neu starten (sonst Mismatch → Rotation bricht). Repo-`gluetun-auth.toml`-Template steht schon auf `apikey` (Platzhalter). Betrifft prod + dev.
- [x] MED `GET /api/vpn/status` ohne Auth → **erledigt 2026-06-24 (piratechess 89a78ac):** `[ServiceKeyAuth]` auf den Status-Endpoint (POST /rotate bleibt JWT). +2 Tests.
- [x] MED Login-Response roh persistiert → **erledigt 2026-06-24:** `RedactForStorage` redigiert das `jwt`-Feld der Login-Antwort vor dem Speichern; Retention (14 Tage) existiert bereits via `RawResponseRetentionService`.
- [x] MED ServiceKey-Vergleich zeitkonstant → **erledigt 2026-06-24 (piratechess 5719d0e):** `FixedTimeEquals` + Count-Guard (Duplikat des HIGH-Funds oben).
- [x] LOW DB-Port `3308:3306` auch in Prod auf Host gemappt; Prod-Compose fehlen `Service__ApiKey`/`Gluetun__*`/`Elasticsearch__*` ggü. dev (Config-Drift → /direct/* in Prod fail-closed 503). → **erledigt 2026-06-24 (piratechess `a5a7864`, committet, NICHT gepusht/getaggt/deployed):** `docker-compose.prod.yml` an dev angeglichen (`Service__ApiKey`/`Gluetun__ControlUrl`+`__ApiKey`/`Vpn__RotateAfterRequests`/`Elasticsearch__Url`+`__IndexFormat` + `FIREWALL_INPUT_PORTS=8888,8000` + gluetun-auth.toml-Mount + api am `chessable-bridge`-Netz); DB-Port in Prod nur noch `expose: 3306` statt `3308:3306` auf den Host. `.env.example` um `GLUETUN_CONTROL_URL`/`GLUETUN_APIKEY`/`VPN_ROTATE_AFTER_REQUESTS` ergänzt; Prod-Template bare `${VAR}` (Konvention). Beide Compose-Dateien per `docker compose config` validiert, 161 Tests grün. `auth="apikey"`-Aktivierung bewusst NICHT vorgenommen (koordinierter Restart, s. Z. 161).

#### rookhub API
- [x] **HIGH BotStats-HMAC ohne Timestamp/Nonce** → **erledigt 2026-06-25 (rookhub v0.184.35 `4d03570` + schach-bot v2.73.0 `f6ea6ba`):** `X-Bot-Timestamp`-Header, HMAC über `"<ts>.<discordId>"`, ±300 s. rookhub akzeptiert weiter die alte body-only-Signatur (rückwärtskompatibel → rookhub ≥ v0.184.35 vor/mit Bot deployen). +3 rookhub-Tests, +1 Bot-Test. NICHT gepusht/deployed.
- [x] MED JWT-Invalidierung bei Passwort-Reset/-Change + Account-Löschung → **erledigt**: Account-Löschung (0.176.1, `DeletedAt`-Check); **Reset/Change erledigt v0.184.9**: `AppUser.SecurityStamp` (Migration `AddUserSecurityStamp`) rotiert bei ChangePassword+ResetPassword, GenerateJwt schreibt `sstamp`-Claim, `OnTokenValidated` prüft via `AuthUserValidation.IsTokenValidAsync` (Cache nun aktiv+Stamp). Grandfathering: Token ohne Claim / User ohne Stamp → kein Massen-Logout; Login backfillt fehlende Stamps lazy. (API-Tokens bewusst NICHT betroffen — eigenständig verwaltet.) +8 Tests.
- [x] MED AES-CBC ohne Auth-Tag + schwache Key-Ableitung — **erledigt (0.176.2, verifiziert 2026-06-23):** `EncryptionService` schreibt v2 = AES-GCM (authentifiziert) mit `SHA256(key)` (32 Byte, kein Null-Padding); `TryDecrypt` liefert null statt 500 bei Key-Rotation. Alt-CBC bleibt nur noch lesend rückwärtskompatibel (keine Datenmigration nötig). Duplikat des bereits abgehakten HIGH-Funds unter „## Audit-Funde 2026-06-16 / rookhub API".
- [x] MED Reset-Link inkl. Roh-Token bei deaktiviertem SMTP im Klartext geloggt → **erledigt v0.184.2**: `SmtpEmailSender` loggt den Body (inkl. Link) nur noch in `Development`; sonst nur Empfänger+Subject als `LogError`-Fehlkonfiguration (kein Klartext-Link → ES). +2 Tests.
- [x] LOW Anon-Sessions per erratener `sessionId` claim-/überschreibbar (IDOR) → **erledigt v0.184.27**: `ValidationConstants.SessionIdPattern` Mindestlänge 1→32 (UUID-Form 32–36 Zeichen). Erratbare Kurz-Werte (z. B. „1"/„abc") werden jetzt von allen anon-Schreibpfaden (BookPuzzle/Endless/Puzzle-Attempt + Claim + VisitorId) abgewiesen → keine fremden anonymen Puzzle-/Endless-Stats mehr claim-/überschreibbar. Rückwärtskompatibel: Clients vergeben die Id ohnehin per `crypto.randomUUID()` (36 Zeichen). +1 Controller-Test (Kurz-Id → 400) + VisitorId-Theory-Fall; 5 Tests mit kurzen Literal-Ids auf 32-Hex angehoben.
- [x] LOW Impersonation-`imp`-Claim + ApiToken-`LastUsedAt` → **erledigt**: (v0.184.4) `imp`-Claim wird jetzt ausgewertet — `BaseApiController.IsImpersonating()` sperrt DeleteAccount/ChangePassword/Token-Create (403) im Impersonations-Kontext; (v0.184.3) `ValidateAsync` schreibt `LastUsedAt` nur noch gedrosselt (höchstens alle 5 min statt je Request). +4 Tests.

#### rookhub Frontend
- [x] MED i18n-Verstoß behoben (0.117.1) — die tatsächlich gerenderten hartcodierten Strings lagen im **`puzzle-settings-dialog`** (`vizLevelOptions`-Beschreibungen + `difficultyInfoOptions`-Beschreibungen), nicht in `base-puzzle-solver`. Neue Keys `puzzles.viz.level{0..4}Name/Desc` + `puzzles.difficulty.*Desc` (en/de/hr), Template via `| translate`. Die in der Notiz genannten `base-puzzle-solver`-Getter + `book-puzzle`-Override + toter `VizCardComponent`-Import waren **toter Code** (nirgends gerendert) → entfernt. +Spec.
- [x] LOW Frontend-Kleinkram komplett erledigt: `rel="noopener noreferrer"` ergänzt (`tournament-detail`/`public-tournament` + `chessable` von `noopener` → `noopener noreferrer`) (0.117.1); `clipboard.writeText` mit Guard + `.catch()` (`api-tokens.component.ts`), `stopImpersonation()` parst vor dem Commit + loggt bei beschädigtem Backup sauber aus (`auth.service.ts`, +2 Specs), Crawler-Job-/Monitor-Responses typisiert (`CrawlJob`/`TournamentMonitorStatus` in `core/models.ts` statt `Observable<any>`) (0.117.2).

#### schach-bot (Python) — sehr sauber, keine ≥MED-Funde
- [~] LOW `isinstance(puzzle_id, int)` akzeptiert bool + `_id_cache` ohne Maxsize → **erledigt 2026-06-24 (schach-bot e523896/fb10044, v2.70.0/v2.72.1):** webhook nutzt `type(x) is int`; `_id_cache` FIFO-gebounded (`_ID_CACHE_MAXSIZE`=10000). (DM-Chat-RateLimit bleibt prozesslokal — als Missbrauchsschutz ausreichend, resettet bei Neustart.)

#### repcheck (Browser-Extension, Kopie 1) — nicht in Kopie 2
- [~] **HIGH `host_permissions` überbreit + Background-Fetch-Proxy** → **Proxy-Härtung erledigt 2026-06-25 (repcheck v1.17.0 `81bc012`):** `background.js` prüft `sender.id == runtime.id` UND erlaubt nur Requests an die Origin der gespeicherten RookHub-URL (`chrome.storage.local rookhubConfig`) — kein offener Fetch-Proxy mehr; `saveRookhubConfig` wartet den Storage-Set ab (race-frei beim Erst-Connect). OFFEN: `host_permissions` selbst bleibt breit, weil die RookHub-Instanz user-konfigurierbar ist (beliebige Origin) — die Laufzeit-Allowlist setzt die eigentliche Schranke; `http` weiterhin erlaubt (Self-Hosting ohne TLS).
- [~] MED Chessable-Bearer-JWT unverschlüsselt in `chrome.storage.local` → **Versions-Drift erledigt 2026-06-25 (v1.17.0):** `content.js __rdc_loaded.version` 1.12.0 → 1.17.0, manifest + Userscript synchron. OFFEN: Token-Verschlüsselung-at-rest + TTL (`chessable-token.js`); `http`-URLs erlauben Token im Klartext.

#### Aus den Live-Logs (24h Prod) zusätzlich aufgefallen
- [~] ASP.NET **DataProtection-Keys** → **rookhub-Persistenz erledigt v0.184.14**: `PersistKeysToFileSystem` auf konfigurierbaren Pfad (`DataProtection:KeyPath`, Default `/keys`), Verzeichnis wird angelegt, In-Memory-Fallback statt Crash bei nicht beschreibbarem Pfad, `SetApplicationName("RookHub")`. OFFEN: Verschlüsselung-at-rest (`ProtectKeysWith*` — auf Linux ohne Zertifikat nicht trivial) + piratechess-Seite.
- [ ] **VPN-Rotation instabil** (live bestätigt: 27 Warns/24h „rotation failed (non-critical)" / „incomplete → forcing VPN restart") — verstärkt die Crawler/piratechess-Rotation-Funde oben; lohnt echte Ursachenanalyse (gluetun-Control-Timing).

#### i18n-Weltsprachen (22 Stück)
- [ ] Massen-Übersetzung/Bereinigung der 22 erweiterten Sprachen — **gemessen 2026-08-26: je 1319 von 2213 Keys fehlend (~60 %), veraltete Reste seit v0.376.4 bei 0**, nicht die früher notierten ~174. `en` ist seit dem alten Eintrag um 414 Keys gewachsen, `de`/`hr` sind mitgezogen (0 Lücken), die 22 nicht. Praktische Folge: Diese Oberflächen sind mehrheitlich Englisch — der `fallbackLang: en` verdeckt das nur. Braucht eine Pipeline-/Tooling-Entscheidung (MT mit Review vs. manuell vs. Sprachen mit Restlücke bewusst aus dem Umschalter nehmen). en/de/hr sind die gepflegten Sprachen.

## Sammelabschnitte: Deploy, Periodisch, Runbooks, Geparkt, Features

<a id="a60"></a>

### A60 · Nach dem naechsten PROD-Deploy erledigen

_Nichts mehr offen._

- [ ] **KidHub (Kinderseite, 0.554.0) scharf schalten** — erst DEV, dann PROD. Die Kinder-Leiter
  baut die API beim ersten Start mit dem neuen Code selbst (`KidsPuzzleSeeder`, ~20 s nach dem Start).
  DEV (`/opt/stacks/rookhub-schach-dev`), sobald das Image `rookhub-kidhub:dev` gebaut ist:
  1. `.env`: `KIDHUB_PORT=8097`.
  2. `compose.yaml`: `kidhub`-Service (Image `ghcr.io/kahalm/rookhub-kidhub:dev`, Container
     `rookhub-kidhub-dev`, Port `${KIDHUB_PORT}:8080`, Netz `rookhub-dev`) — Vorlage in `compose.dev.vpn.yml`.
     Dann `docker compose pull kidhub api && docker compose up -d kidhub api`.
  3. NPM-Proxy-Host `kidhub-dev.oberschmid.homes` → `http 10.24.13.6:8097`, Wildcard-Zertifikat
     `*.oberschmid.homes` (id 4) — legt der User an.
  PROD: Tag (nur mit Zustimmung) → `KIDHUB_PORT=8096` + Service mit `:latest` (Vorlage `compose.yml.example`)
  → NPM-Host `kidhub.oberschmid.homes` → `http 10.24.13.6:8096`.
  Danach in der Buecherverwaltung beim gewuenschten Kurs die Spalte „Kinder" einschalten.
  Offen: gezeichnete Symbole statt der SVG-Platzhalter (Prompts hat der User, Rezept `public-kidhub/ASSETS.md`).
- [ ] **Turnierseite auf PROD scharf schalten** (Dev laeuft seit 2026-09-06). Reihenfolge:
  1. Tag setzen (nur mit Zustimmung!) — `rookhub-turnier:latest` entsteht ausschliesslich im Tag-Lauf.
  2. `/opt/stacks/rookhub-schach/.env`: `TURNIER_PORT=8093`,
     `TURNIER_BASE_URL=https://turnier.oberschmid.homes`.
  3. `compose.yaml`: `turnier`-Service (Image `:latest`, Container `rookhub-turnier`, Port
     `${TURNIER_PORT}:8080`, Netz `rookhub`) + `App__TurnierBaseUrl` an der API — Vorlage steht in
     `compose.vpn.yml`. API muss einmal neu, sonst kennt sie die Variable nicht.
  4. NPM-Proxy-Host `turnier.oberschmid.homes` → `http 10.24.13.6:8093`, Wildcard-Zertifikat
     `*.oberschmid.homes` (id 4), Block Common Exploits + Websockets an — wie `rookhub`.
- [ ] **Turnierverzeichnis: Nachtraege fuer den Altbestand laufen lassen** (auch auf DEV nach
  0.428.0 noetig, dort noch offen). `bash scripts/directory-backfill.sh <api-url> [limit]` macht
  alle vier mit einer Anmeldung: `classify` (Publikum/Format aus den Namen), `backfill-sources`
  (Herkunftsvermerk), `round-plans?limit=200` (Spieltermine, ein Abruf je Turnier — mehrfach
  aufrufen, bis nichts mehr kommt) und `fide` (FIDE-Kalender, ein Abruf je Jahr). Die ersten zwei
  brauchen kein Netz; der Sweep holt das alles von selbst nach, aber erst nach einer
  Rotationswoche.
- [ ] **Turnierverzeichnis: Ortslexikon importieren.** Ohne diesen einmaligen Schritt hat KEIN
  Turnier Koordinaten — Umkreissuche und Karte bleiben leer, die Liste funktioniert.
  `bash scripts/gazetteer-import.sh https://<prod-api>` erledigt alles (Passwort interaktiv):
  cities15000 + PLZ fuer AT/DE/CH/IT/CZ/SK/HU/SI/LI, erster Sweep, `geocode-missing`, Statistik.
- [x] **Dev erledigt (2026-09-06)**: 1689 Turniere aus 9 Foederationen, 1334 davon verortet (79 %),
  124 603 Ortslexikon-Eintraege. Die 355 ohne Pin sind ehrlich unaufloesbar — 163 haben in
  chess-results gar keine Ortsangabe, der Rest sind Kuerzel wie „BKM" (ungarischer Komitatscode).
  Die 94 % aus der Vorab-Messung galten fuer OESTERREICH; ueber neun Laender gemischt sind es 79 %,
  weil auslaendische Bundeslandnamen selten auf die GeoNames-admin1-Namen passen (`Region`-Fallback
  greift nur 45-mal). Wer die Quote heben will, braucht Landessprachen-Aliase im Gazetteer.

<a id="a61"></a>

### A61 · Periodisch

_Noch offen in `TODO.md`: K32, G8, E1, B5, B14, M6, R1, R2, R3, R4, R5, R6._

- [ ] **Unerwartete Chessable-Antworten aus RepCheck prüfen** (seit 0.478.8 / RepCheck 1.60.0) — letzter: **nie**.
  RepCheck stoppt „Kurs holen“, sobald Chessable etwas anderes liefert als erwartet, und bittet den Nutzer, VOR einem
  erneuten Versuch auf Discord Bescheid zu geben. Jede solche Antwort landet als Warnung im Log. Durchsehen: ES/Kibana
  Prod (7-Tage-Fenster) nach `ChessableUnexpectedResponse` (Tags `chessable,extension,crawl`) plus Admin-Nachrichten,
  die mit „[RepCheck] Chessable-Sperre gemeldet“ beginnen. Je Meldung entscheiden: **Anti-Crawling** (403 oder
  HTML-Sperrseite, 429 nach allen Wiederholungen, Fehlertexte wie „banned“/„blocked“, plötzlich leere `{}`) → Tempo
  in RepCheck anpassen und die betroffenen Nutzer warnen; **harmlos** (geänderte Feldnamen, eine gesperrte Linie in
  einem Vorschau-Kurs) → `checkChessableResponse` in `repcheck/extension/lib/chessable-crawl.js` erweitern und dem
  Nutzer grünes Licht geben. Gilt nur für die Extension — das Userscript prüft nicht.
- [ ] Code Review — letzter: **2026-09-29** → Vollreview Stack-weit (rookhub + Satelliten). **634 Roh-Funde → 622 nach Dedupe, 531 CONFIRMED** (dazu 79 plausibel, 12 widerlegt); in fünf Wellen umgesetzt: W1–W5 = rookhub v0.601.0, v0.606.0, v0.623.0, v0.624.0, v0.635.0. Bericht: `rookhubstack/CODE_REVIEW_2026-09-29.md` (Plan `CODE_REVIEW_PLAN_2026-09-29.md`). Die `Doku:`-Aufträge der Fix-Commits sind seit 2026-10-24 in `docs/` nachgetragen; offene Nacharbeiten unten unter „Code-Review 2026-09-29“. **Zerlegungs-Welle rookhub erledigt 2026-10-24/25** (Karte Z2–Z35 in 0.832.2–0.832.19, 18 Pakete, je Schnitt Charakterisierungs-/Golden-Tests; Endstände in `CODE_REVIEW_2026-09-29.md` §9c). **Satelliten Z36–Z48 erledigt 25.10., Linter-Ratsche Phase 3 + stylelint 0.844.0, zweite Zerlegungsrunde 0.844.1/0.844.2, Entscheidungen 25.10. in B1–B5 (0.839.0–0.844.0), Zweitprüfung der 80 PLAUSIBLE 26.10. (62 bestätigt → B7a 0.845.0, B7b 0.846.0, B7c Satelliten) — Stand in `CODE_REVIEW_2026-09-29.md` §9c.** **Offen:** 16 Entscheidungs-Funde der Zweitprüfung (Liste §9c Punkt 5), A3-016 mit Schlüsselrotation, Ops-Punkte unten, Nacharbeiten unten. (vorher 2026-08-25 Review über `rookhub`: 15 Funde, 14 behoben in v0.376.2, offen EngineSlot-Umbau, faktisch Delta; 2026-08-10 Delta v0.340.0..HEAD: Kalk-Lösungs-Leck behoben v0.356.0, 4 calc-Funde offen; 2026-08-07 stack-weit, 51 Fixes v0.340.0)
- [ ] Übersetzungen prüfen (en/de/hr vollständig + korrekt) — letzter: **2026-08-26** → alle 25 Sprachdateien JSON-valide; en/de/hr je **2217 Keys** in voller Parität (Platzhalter identisch, keine leeren Werte außer dem gewollten `weekly.oClock`-Suffix) — seit v0.376.4 als Karma-Spec `i18n-parity.spec.ts` dauerhaft erzwungen. Qualitäts-Review per 30 Reviewer + 10 adversariale Verifizierer (je Chunk × en/de/hr): 389 Roh-Funde → **~260 bestätigt und übernommen** (hr ~150: Sie→Du-Form, Chessable-Bereich war englisch, kurs→tečaj, izračun→računanje; de ~75: gemischte „…"-Paare, englisch gebliebene Wörter, Genus/Präpositionen, Ein-Topf-Semantik der Trainingsziele; en ~35: US-Schreibung, Tippfehler). Echte Bugs für ALLE Sprachen: `{score}`-Platzhalter (einfache Klammern), `admin.ci.watchStop` „2 Minuten" (Code: 20 s), literale `\u2019`, `chessable.throughputHint` 15–20/min (Drossel ist ~4/min). Aufräumen: 704 veraltete Keys aus den 22 Weltsprachen, 68 tote Keys überall (31 unter ThemePicker-/VizCard-Namespaces bewusst behalten). Die 22 Weltsprachen hängen weiter ~1360 Keys hinter en (Fallback greift). (vorher 2026-08-25: Registercheck `nav.support` el+hr → v0.376.1; 2026-07-12: hr 2 Lücken → v0.291.34)
- [ ] Security Review — letzter: **2026-08-10** (im Delta-Review mitgelaufen: Auth-/Injection-/Contract-Blickwinkel). Einziger echter Fund = das Kalk-Lösungs-Leck (behoben). Keine CRIT/HIGH offen. (vorher 2026-07-18 6-Wege-Fan-out)
- [ ] Logs prüfen (Kibana: Errors/Warnings/Anomalien) — letzter: **2026-08-26** → ES :9200, 7-Tage-Fenster.
  **rookhub Prod: 1 Error, 35 Warns.** Error = `POST /api/engine/external/…/analyse` → 502 (24.08. 15:48),
  gefolgt von 4× ClientLog `engine_analysis_remote_failed` — externe Engine war weg. 20 ClientLog-Warns:
  10× connectivity_restored, 4× engine_analysis_remote_failed, 3× stockfish_search_timeout, 2× sw_install_failed.
  12× Turnier-Fetch/Crawl-Fehler = EIN Vorfall (alle in 6 s am 20.08. 00:53), kein Dauerproblem.
  Crawler: 19 Verbindungs-Warns mit Re-Queue (vorher 46 → Trend gut). piratechess: 15 Warns, ALLE
  Startrauschen (HTTP_PORTS-Override, DataProtection-Keys) — je 5× ⇒ 5 Neustarts in 7 Tagen.
  rookhub Dev: 8 Errors/11 Warns, davon 7× „OG: index.html von KEINEM Frontend-Kandidaten abrufbar" (nur Dev).
  **⚠️ FUND (Monitoring selbst kaputt): Der Level in Kibana ist für JEDE Warnung und JEDEN Fehler falsch.**
  Jedes Dokument trägt den Level doppelt: verschachtelt `log.level` (immer „Information") und wörtlich
  gepunktet `"log.level"` (der echte). Ursache bewiesen per `_simulate`: Prozessor [19] der Ingest-Pipeline
  `logs-schema-normalize` ist `{"set":{"field":"log.level","override":false,"value":"Information"}}` — und aus
  Sicht der Pipeline IST `ctx.log.level` leer, weil der Serilog-ECS-Sink den Level als gepunkteten Schlüssel
  schreibt, den ein Ingest-Prozessor nicht als verschachteltes Feld sieht. Folge: Abfragen stimmen zufällig
  (ES führt beide Werte im selben Feld zusammen), aber wer in Kibana draufschaut, sieht einen 502 als
  „Information"; Level-Aggregationen zählen jedes Dokument doppelt (179 statt 103 Treffer).
  **Fix im Repo, NICHT ausgerollt**: log-watcher-Commit `c471764` [W4s S5-021] — Quelle ist
  `log-watcher/schema/logs-schema-normalize.pipeline.json` (spielt `schema/apply.sh` per PUT komplett ein; ein Fix
  nur in ES wäre beim nächsten Lauf wieder weg). Ein Script-Prozessor direkt VOR dem Information-Default (neu [19],
  Default jetzt [20]) sammelt den gepunkteten Schlüssel ein, auch gegen einen früher gesetzten Default (Reindex);
  Test `log-watcher/tests/test_schema_pipeline.py` (statisch + `_simulate`: gepunktet Error/Warning → verschachtelt,
  ohne Level → „Information", Altformat `level` → übernommen). OFFEN (Ops, braucht deine Freigabe): `apply.sh`
  gegen Prod-/Dev-ES — rollt auch den live fehlenden LogTags-Prozessor (284faeb) und das Heartbeat-Tag (S5-008)
  mit aus; die Historie bleibt ohne Reindex/Neu-Ingest doppelt. Wächter-Frage beantwortet: nicht betroffen —
  `log.level` ist ein mehrwertiges keyword, rules.py/digest.py werten nur Error/Fatal/Warning aus, die Alarme
  stimmen; aufgebläht ist nur „Information" in der levels-Tabelle (Mail/LLM).
  (vorher 2026-08-09: 0 Errors, 82 Warns; Disk-HIGH-Fehlalarme des log-watchers gefixt)
- [ ] Frameworks + Abhängigkeiten aktualisieren — letzter: **2026-08-09** → In-Range ueberall:
  Angular 22.0→22.1, .NET-Pakete 10.0.10 (rookhub+crawler+piratechess), Anthropic 12.40,
  AngleSharp 1.7.1, Playwright 1.62 (alle Suiten gruen; Frontend-Lock frisch aufgeloest).
  **Geparkte MAJORS** (je eigene Runde): SkiaSharp 2.88→4.x + Svg.Skia 1→5 (OG-Renderer haengt
  dran — nur mit Bild-Vergleichstest!), Elastic.Serilog.Sinks 8→9 (Sink-Config-Bruch pruefen),
  TypeScript 7 + zone.js 0.16 (erst wenn Angular sie traegt), xunit.runner 3 / Test.Sdk 18 /
  coverlet 10 (Testinfra, gebuendelt). Python: >=-Ranges, erneuern sich beim Image-Build.

<a id="a62"></a>

### A62 · Runbooks

#### Service-Worker-Notfall (kaputter SW-Stand flächig bei Usern)

Steht seit 24.12.2026 in `docs/ops-haertung.md`, Abschnitt „Runbook: Service-Worker-Notfall“.

<a id="a63"></a>

### A63 · Geparkt

_Noch offen in `TODO.md`: K6, K8, K18, K20, K21, K29, K30, K35, G5, E3, E4, E15, E30, E31, E32, E34, E51, E52, B4,
B20, M3, M7._

- [ ] **Turnierverlauf: die Spielerkarte sparen, wo das Turnier schon importiert ist** (Frage des
  Nutzers 2026-09-07, bewusst nur vermerkt). Heute wird JE Spieler UND Turnier eine Spielerkarte
  geholt (`art=9&snr=`), weil Punkte, Performance, Platz und Elo-Aenderung nur dort stehen. Geteilt
  wird schon, was dem TURNIER gehoert: die Turnierdaten in der Crawler-DB und die Bedenkzeit
  (`TournamentTimeControls`, je `ChessResultsId` einmal); und was dem SPIELER gehoert
  (`PlayerTournamentResults`, `PlayerHistorySyncs`), haengt am `PlayerKey` und nicht am Konto — zwei
  Konten derselben Person und jeder Freund, der den Verlauf ansieht, teilen es sich.

  **Was noch ginge:** ist ein Turnier VOLLSTAENDIG importiert, liegen die Rundenergebnisse aller
  Spieler bereits in der Crawler-DB (`PlayerResults`: Ergebnis, Gegner, **Gegner-Elo** je Runde).
  Daraus lassen sich **Punkte und Performance rechnen** — ein DB-Zugriff statt eines Seitenabrufs,
  und zwar fuer JEDEN Spieler dieses Turniers.

  **Der Vorbehalt, der die Sache begrenzt:** `Players` fuehrt weder Punkte noch Platz (nur
  Name/Titel/FideId/Elo/Land/Brett/Snr). Der **Platz waere nur ueber die Punktzahl geschaetzt** (die
  Feinwertung fehlt) und die **Elo-Aenderung gar nicht ableitbar** (K-Faktor + die Rundung von
  chess-results). Von vier Zahlen also zwei exakt, eine ungefaehr, eine nicht.

  **Vorschlag:** die Karte nicht ersetzen, sondern ueberspringen, wo das Turnier importiert ist und
  Punkte + Performance genuegen; fuer Platz und Elo-Aenderung weiterhin die Karte. **Lohnt sich erst,
  wenn mehrere Konten dieselben Turniere spielen** (Vereinskollegen in derselben Liga) — am
  Dev-Stand ist von 23 Turnieren eines importiert, der Gewinn waere heute ein einzelner Abruf.

- [ ] **Punktepartie/Partie-Analyse: Reste aus dem Review 2026-09-06** (die 8 behobenen Funde stehen
  im Changelog 0.399.1; das hier bleibt bewusst liegen):
  1. **Eine gescheiterte Partie-Analyse laesst sich nicht neu anstossen.** Ohne hinterlegte
     Hintergrund-Engine setzt `EnqueueNextAsync` die Partie auf `Failed`, `PumpOneAsync` steigt
     danach sofort wieder aus — auch wenn der Nutzer die Engine anschliessend eintraegt. Heute
     bleibt nur Loeschen + neu anlegen. Ein `POST /api/game-analyses/{id}/restart` (Status zurueck
     auf `Pending`, `LastError` leeren) waere die kleine Loesung. Nebenbei: die Erkennung laeuft
     ueber `ex.Message.Contains("engine")` — ein eigener Ausnahmetyp im `AnalysisJobService` waere
     die ehrlichere Fassung.
  2. ~~**`GET /api/game-analyses/{id}` liefert JEDEN Zug der Partie**~~ — mit dem kuratierten
     Bestand (0.459.0) geklaert, ohne den Endpunkt anzufassen: er ist weiterhin auf EIGENE Analysen
     abgefragt (`g.UserId == userId`), und der neue Bestands-Endpunkt `GET /api/game-analyses/public`
     liefert bewusst nur Kopfdaten und Fortschritt. Die Zuege einer fremden Partie stehen damit
     ausschliesslich hinter dem Fortschritt der Sitzung. Zu beachten bleibt es, sobald jemand den
     Detail-Abruf fuer fremde Analysen oeffnet.
  3. **Ein NICHT gelisteter Zug wird mit „aehnlich" (2 Punkte) gedeckelt** (`GuessScoring`): liegen
     die Top-5 dicht beieinander (ruhige Stellung), ist die Obergrenze „schlechtester gelisteter
     Zug" fast so gut wie der Partiezug — ein klarer Patzer bekommt dann 2 Punkte. Bewusst so
     gebaut, aber der erste Kandidat fuers Nachjustieren an echten Laeufen (z. B. Deckel auf
     „schlechter"/0 Punkte, oder die Stellung ueberspringen).
  4. **Von Hand geloeschte Analyse-Auftraege einer laufenden Partie kommen zurueck**: die Pumpe
     reiht die Stellung 20 s spaeter erneut ein. Wer eine Partie stoppen will, muss die ANALYSE
     loeschen — das ist richtig, aber nirgends erklaert (Hinweistext auf `/analysis/jobs`).
  5. **`POST /api/game-analyses` nimmt ein PGN beliebiger Groesse** (Spalte ist LONGTEXT; nur die
     Halbzuege sind auf 300 gedeckelt). Der Repertoire-Upload deckelt bei 10 MB — dieselbe Schranke
     waere hier konsequent.
  6. ~~**`/guess` zeigt je spielbarer Partie einen gefuellten Primaer-Knopf**~~ — erledigt in
     0.459.0: die Zeilen tragen jetzt `mat-stroked-button`.

- [ ] **Die Partie-Analyse-Pumpe laesst hintere Partien verhungern.** `PumpAllAsync` geht strikt
  nach `CreatedAt` und fuellt Partie fuer Partie bis zum Deckel (`MaxOpenJobsPerGame` 12,
  `MaxOpenJobsPerUser` 50). Stehen 26 Partien in der Warteschlange, bekommen die hinteren also GAR
  NICHTS, bis die ersten fertig sind — am 2026-09-10 live erlebt: die frisch angelegten
  Capablanca-Partien standen still, waehrend 16 aeltere alle 50 Plaetze hielten (Meldung des Users:
  sehe keinen Fortschritt). Behelf war, die alten Partien von Hand zurueckzustellen. Richtig waere
  ein FAIRER Anteil je offener Partie: `max(1, Deckel / offene Partien)`. Weil ohnehin nur EINE
  Suche je Engine laeuft, kostet eine kurze Warteschlange je Partie nichts, und alle Partien kommen
  gleichzeitig voran — also auch alle frueher in den spielbaren Zustand.
  **Nebenbefund**: ein Auftrag traegt die Engine-Id aus dem Moment seiner Anlage. Wer die
  Hintergrund-Engine im Profil wechselt, laesst die schon eingereihten Auftraege auf der ALTEN
  Engine liegen; beide Warteschlangen laufen dann parallel.

- [ ] **Dev: 13 zurueckgestellte Partie-Analysen wieder anschalten.** Am 2026-09-10 auf `Status=3`
  gesetzt mit `LastError='zurueckgestellt 2026-09-10 (Capablanca-Partien zuerst)'`, damit die zehn
  Capablanca-Partien Rechenzeit bekommen. Sobald die durch sind:
  `UPDATE GameAnalyses SET Status=0, LastError=NULL WHERE LastError LIKE 'zurueckgestellt%'`.
  Ihre Stellungen sind unangetastet (CandidatesJson NULL), die Pumpe reiht sie neu ein.

- [ ] **„Punktepartie" — Meisterpartie Zug für Zug erraten** (Feature-Skizze 2026-09-05):
  Dritter Kurs-Modus neben Solver (Linie mit Lösung) und Kalkulation (Stellung ohne Lösung): eine ganze
  Partie, ab einem Zug rät der Nutzer für EINE Seite, bekommt je Zug eine Stufe + Punkte und am Ende eine
  Summe gegen den Par-Schnitt. Klassiker aus der Trainingsliteratur (Horowitz' *Solitaire Chess*,
  Pandolfini in *Chess Life*, King *How Good Is Your Chess?*); digital bei ChessTempo (0–12 + Glicko je
  STELLUNG), chessgames.com (−3…+3 + Par) und ChessBase-Nachspieltraining.
  **Skizze mit Datenmodell/Endpoints/Phasen: <https://claude.ai/code/artifact/3f24aa57-053f-4d1f-9af1-e098b9aa5814>**
  Die vier tragenden Entscheidungen daraus:
  1. **Die Fortsetzung darf den Server nicht verlassen** — Stellung für Stellung ausliefern, Partiezug erst
     NACH dem Raten (dieselbe Disziplin wie `CalculationService` mit `BookPuzzle.Moves`); als Endpoint-Test
     festnageln, sonst steht die Lösung im Netzwerk-Tab.
  2. **Engine vorher, nicht währenddessen** — je Ply eine Kandidatenliste (Top-K) über die bestehenden
     Hintergrund-Analyseaufträge (`/api/analysis-jobs/batch`, bis 200 FENs, Live-Vorrang bleibt). ~40
     Stellungen je Partie × ~20 s ⇒ ~90 Partien je Engine und Nacht; „freigegeben" ist deshalb ein eigener
     Zustand. Fallen wie im Analysebrett: `castling-uci.util.ts` (e1h1) und Bewertung NICHT spiegeln,
     aber auf „Seite am Zug" normalisieren.
  3. **Stufe speichern, Punkte ableiten** (`GuessGrades.PointsFor`, exakt wie `CalculationGrades`);
     Schwellen über die Differenz der GEWINNERWARTUNG (Lichess-Formel), nicht über Centipawns.
  4. **Kein Rating in Phase 1** — ohne Schwierigkeitsdaten wäre es geraten. Par (Schnitt der anderen) ist
     ehrlich und liefert die Daten, aus denen später ein Rating je Stellung entsteht.
  Neue Tabellen: `GuessGames` · `GuessPositions` · `GuessSessions` · `GuessMoves`; Menü-Key `guess`.
  Offen (Entscheidung User): Quelle in Phase 1 (Upload + „Partien" vs. kuratierter Bestand), Zeit im
  Trainingsziele-Tracker (Empfehlung: bestehende Kategorie speisen, KEIN viertes Zielfeld), Discord-Anbindung
  erst wenn Par läuft.

- [ ] **Hintergrund-Analyse: Shutdown wartet nicht auf laufende Auftrags-Tasks** (Review 2026-08-26, low):
  `AnalysisJobWorker` startet Läufe per fire-and-forget `Task.Run` und cancelt beim Stop nur die CTS; der
  Prozess kann enden, bevor der letzte Persist/Pause-Schreibvorgang durch ist. Folgen sind begrenzt —
  `ResetInterruptedAsync` setzt beim nächsten Start alle `Running` auf `Paused`, es geht höchstens die
  Fortschritts-Zeile der letzten Sekunden verloren. Sauber wäre: Tasks in einer Liste halten und in
  `StopAsync` mit Frist abwarten.


- [ ] **Anon öffentlicher Kurs: Offline-Cache-Verlustfenster** (Delta-Review 2026-08-09, unverifiziert
  belegt per Sonde, LOW): die Cache-Flush-Strategie schreibt nur nach Seite 1 und am Kettenende
  (`book-puzzle.component.ts`, anon `loadCourseNext`). Bricht die Kette ab (Kurswechsel mitten drin)
  ODER scheitert der End-Flush an der Quota, gehen empfangene Seiten still verloren — schlimmer: ein
  gekappter Cache wird beim Wiederbesuch als vollständig serviert (`courseTotal`=Cache-Größe), es
  wird NIE nachgeladen. Betrifft nur das anonyme Offline-Browsing öffentlicher Kurse. Fix:
  End-Flush-Fehlschlag melden/Cache invalidieren + beim Wiederbesuch Vollständigkeit prüfen.

- [ ] **Kalkulations-Modus: calc→calc-Navigation ist eine latente Falle** (Review 2026-08-09,
  verifiziert): bookId/?chapter=/?pos= werden nur aus `route.snapshot` in ngOnInit gelesen, keine
  paramMap-Subscription. Navigiert man je von einer calc-URL DIREKT zu einer anderen (heute gibt es
  keinen solchen Link — course-card/-detail/public-slug starten alle von anderen Routen), wird die
  Komponente wiederverwendet und zeigt still das ALTE Buch unter neuer URL. Vor dem ersten
  calc→calc-Link (z. B. „verknüpfter Kurs") paramMap abonnieren und das Buch neu laden.
- [ ] **Kalkulations-Modus: bewusst nicht gebaute Anschlüsse** (v0.319.0, 2026-07-28). Der Modus (`features/courses/calc/`, `/api/calculations`) ist inhaltlich fertig; folgende Anschlüsse fehlen absichtlich und sind je nach Bedarf nachzuziehen:
  - **Trainingsziele**: die im Kalkulations-Modus verbrachte Zeit fließt NICHT in den Tracker (es gibt keinen `CourseAttempt`, weil es kein „Versuch/gelöst" gibt). Falls gewünscht: eigene Zeit-Erfassung (Stoppuhr je Stellung → `CourseAttempt` mit `Solved=false` oder eine eigene Kategorie) — dabei entscheiden, wie „Zeit am Baum" gegen bloßes Offenhalten der Seite abgegrenzt wird.
  - **Offline**: keine Service-Worker-/Queue-Anbindung (Bäume brauchen den Server). Analog zu `book-offline.util.ts` möglich: Stellungen + eigene Bäume lokal cachen und über die `OfflineQueueService`-Queue nachreichen.
  - **Kapitel-Route**: es gibt nur `/courses/:bookId/calc` (die Kapitel dienen als Sprungliste); eine `chapter/:chapterIndex/calc`-Variante wie beim Solver existiert nicht.
  - **Teilen/Export**: ein Baum ist rein privat — kein PGN-Export (der Baum ist als Variantenbaum 1:1 PGN-fähig) und keine Freigabe an Freunde/Trainer, wäre aber eine naheliegende Erweiterung.
- [~] **Detailseite für Kurs UND Repertoire mit Kapitel-Verwaltung + Einzel-Kapitel-Reset** (Feature, User-Wunsch 2026-07-24).
  **KURS-TEIL ERLEDIGT v0.320.0 (2026-07-28)**: Detailseite `/courses/:bookId` (`CourseDetailComponent`) mit Metadaten,
  Fortschritt, Kapitelliste, **Kapitel anlegen + Stellungen per Memo-Feld einfügen** (`FenListParser`),
  Kapitel umbenennen/löschen, Einzel-Linie löschen und **Einzel-Kapitel-Reset des eigenen Fortschritts**.
  Backend `Services/Courses/CourseAuthoringService.cs`. **Abweichung von der Skizze unten:** der Reset läuft über den
  Kapitel-NAMEN (`POST /api/courses/{bookId}/chapters/reset` mit `{ chapter }`), nicht über den Index — der Index
  verschiebt sich, sobald Kapitel hinzukommen. Analysebäume (Kalkulations-Modus) bleiben beim Reset erhalten.
  **OFFEN bleibt der REPERTOIRE-TEIL** (Kapitel-/Datei-weiser SR-Reset + Detailseite ausbauen).
  Ursprüngliche Skizze: Aktuell gibt es nur den **buchweiten** Reset (`POST /api/courses/{bookId}/reset` rückt `CourseProgress.ResetAt` vor + leert `CoursePuzzleResults`); ein Kapitel einzeln zurückzusetzen geht nur per Hand in der DB (2026-07-24 für kahalm/Buch 16/„7. Promotion" gemacht: DELETE aus `CoursePuzzleResults` + `CourseAttempts` + `CourseInfoViews` für die BookPuzzle-Ids des Kapitels). Gewünscht: eine echte **Detailseite** je Kurs (und analog je Repertoire), die Kapitel/Linien auflistet mit Fortschritt und einem **„Kapitel zurücksetzen"-Knopf pro Kapitel**.
  - Backend: neuer Endpoint `POST /api/courses/{bookId}/chapters/{chapterIndex}/reset` (Kapitel-Index über `ChapterOrder.GetOrderedChapterNamesAsync` auflösen → Kapitelname → BookPuzzle-Ids). Reset = die drei User-Tabellen für diese Ids leeren (`CoursePuzzleResults`, `CourseAttempts`, `CourseInfoViews`). `ResetAt` NICHT anfassen (ist buchweit). Zugriff/Guard wie die übrigen Kurs-Endpoints (kein Zugriff → 404). Analog fürs Repertoire (SR-Linien-Zustände je Kapitel/Datei zurücksetzen).
  - Frontend: Detail-Route `/courses/{bookId}` (bzw. `/repertoires/{id}` ausbauen) mit Kapitelliste (nutzt schon `GET /chapters` inkl. `InfoCount` seit v0.316.2) + Reset-Knopf je Kapitel (Bestätigungsdialog) + optional Gesamt-Reset. Hinweis: der Attempt-Reset entfernt auch die Trainingsziel-Zeit dieses Kapitels (bewusst, wie beim Hand-Reset).

- [x] **Info-/Muster-Linien mit ILLEGALER Diagramm-FEN durchklickbar machen (wie Chessable)** — **ERLEDIGT v0.317.0 (2026-07-24).** Permissiver SAN→UCI-Parser `Services/PermissiveSan.cs` (reine Figuren-Geometrie + Disambiguierung, keine Legalität) via `PgnParser.TryExtractUciMainlinePermissive` (nur für illegale FENs) füllt `Moves` beim Import; Frontend `illegal-board.util.ts` `replayIllegalFen` (dummer Koordinaten-Applier ohne chess.js) + `renderStaticInfo(index)` → bestehende INFO-◀/▶-Navigation blättert durch. `ImportPipeline.CurrentVersion` 16→17 → nach Deploy **„Aktualisieren"/Reprocess** nötig (lokal aus SourcePgn). Über alle 87 illegal-FEN-Linien in Buch 16 verifiziert (81 durchklickbar, 6 bleiben statisch = nur `1. --`-Fließtext). Bleiben IsInfoOnly (kein Quiz). +10 Tests. NICHT deployed (api + frontend).

- [ ] **Benachrichtigungen Phase 2/3: E-Mail + Web-Push** (Feature). Phase 1 (zentrale In-App-Glocke + Trigger) ist live. Offen: dieselben `Notification`-Events zusätzlich per **E-Mail** (reuse `IEmailSender`/SMTP wie beim Passwort-Reset; Opt-out/Frequenz je Nutzer bedenken) und per **Web-Push** (Browser-`NotificationService` + Push-Subscription/VAPID; SW-`push`-Handler) ausspielen. Pro Notification-Typ konfigurierbar (welche Kanäle), Nutzer-Präferenzen im Profil. Siehe `NotificationService.CreateAsync` als Fan-out-Punkt. (2026-07-05 aus dem offene-Punkte-Tracking hierher verlagert.)

- [x] **Themen-Schnellauswahl / Preset-Chips für Puzzle-Themen** — **erledigt für Endless 2026-06-23 (v0.183.0):** kuratierte Preset-Chips über dem Themenfeld (`puzzle-theme-presets.ts` + `applyThemePreset`/`isThemePresetActive`), Klick setzt `config.themes`-Bündel (greift dank ODER out-of-the-box), aktiver Preset hervorgehoben, „schwächste Themen" wird beim Anwenden deaktiviert; i18n en/de/hr `endless.themePreset.*`. 6 Chips: Matt in 1 / Mattjagd 1–2 / Grundtaktik / Kombination & Opfer / Mustermatts / Endspiele. Specs: `puzzle-theme-presets.spec.ts` + 2 Component-Tests. **OFFEN:** Standard-Solver (`puzzle.component`) bietet die Chips noch nicht an (dort separat prüfen, ob die Themenauswahl ODER nutzt). Ursprüngliche Idee:
  Statt Themen einzeln zusammenzusuchen: ein Klick auf einen kuratierten Preset-Chip setzt `config.themes` auf ein passendes Bündel. **Endless filtert Themen bereits ODER** (`themesAny`, seit v0.99.1 `14b80a8`) → die Bündel greifen out-of-the-box („fork pin" = fork ODER pin). Für den **Standard-Solver** (`puzzle.component`) ggf. ebenfalls anbieten — dort prüfen, ob die Themenauswahl auch ODER nutzt, sonst analog umstellen.
  - Umsetzung: Chip-Leiste über/neben der Themenliste (Endless-Config + evtl. `puzzle-settings-dialog`); Klick = `setSelectedThemes(bundle)`. i18n-Labels de/en/hr (`endless.themePreset.*`).
  - Vorgeschlagene Presets (Theme-Keys + Pool-Größen, dev-DB Stand 2026-06-23, PuzzleTags voll backfilled):
    - **Blitz-Matt** = `mateIn1` (698k) — reines Matt in 1, schnellster Speedrun *(Ein-Theme)*
    - **Ein-Zug-Mix** = `oneMove` (700k) — alle Ein-Zug-Lösungen (Matt + Materialgewinn) *(Ein-Theme)*
    - **Mattjagd 1–2** = `mateIn1`,`mateIn2` (≈1,37M)
    - **Grundtaktik** = `fork`,`pin`,`skewer` (≈1,17M)
    - **Material schnappen** = `hangingPiece`,`trappedPiece`,`capturingDefender` (≈290k)
    - **Kombination & Opfer** = `sacrifice`,`deflection`,`attraction`,`clearance`,`interference` (≈950k)
    - **Abzug & Doppelschach** = `discoveredAttack`,`discoveredCheck`,`doubleCheck` (≈414k)
    - **Mustermatts** = `backRankMate`,`smotheredMate`,`arabianMate`,`anastasiaMate`,`bodenMate`,`operaMate`,`hookMate`,`epauletteMate`,`dovetailMate` (≈300k)
    - **Königsangriff** = `kingsideAttack`,`exposedKing`,`attackingF2F7` (≈655k)
    - **Endspiel** = `rookEndgame`,`pawnEndgame`,`queenEndgame`,`knightEndgame`,`bishopEndgame` (≈667k; gezielter als das breite `endgame`=2,67M)
  - Empfohlene Default-Chips: Blitz-Matt, Mattjagd 1–2, Grundtaktik, Kombination & Opfer, Mustermatts, Endspiel.

- [ ] Google Play / TWA fertigstellen (Branches 0.78.1–0.78.5 bereits in master 0.83.0):
  - [ ] Impressum/Betreiberdaten in `src/frontend/app/src/environments/operator.ts` eintragen (Name, Anschrift, UID, Kontakt-E-Mail)
  - [ ] Google-Play-Developer-Account prüfen/anlegen (25 $; neue Accounts: 12 Tester / 14 Tage Closed-Test vor Production)
  - [ ] Upload-Keystore erzeugen (`keytool -genkeypair … -alias rookhub`) + Play App Signing aktivieren
  - [ ] CI-Secrets setzen: `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_PASSWORD`
  - [ ] AAB bauen: GH-Action „Build Android TWA" (manuell) oder `bubblewrap build`
  - [ ] Play-Listing: Beschreibung, Icon 512, Feature-Graphic 1024×500, ≥2 Screenshots
  - [ ] Datenschutz-URL in Play Console: `https://rookhub.org/privacy`
  - [ ] Data-Safety-Formular ausfüllen (gemäß Datenschutzerklärung)

- [~] **RBAC-Ausbau: echtes Rollen-/Berechtigungssystem** (Feature, mittel–groß; Skizze 2026-06-19) — **Phasen 1–4 ERLEDIGT (v0.292.0–0.292.3, 2026-07-12).** 1) Role/UserRole/RolePermission + Migration + Permissions-Konstanten + RoleSeeder (v0.292.0) · 2) HasPermission-Attribut + PermissionPolicyProvider/-Handler, alle `[Authorize(Roles=Admin)]`→Bereichs-Permissions (v0.292.1) · 3) JWT-perm-Claims + Frontend `has()`/`permissionGuard` (v0.292.2) · 4) Admin-Tab „Rollen" (Rollen-CRUD + Permission-Auswahl + Nutzer-Zuweisung), `RolesManage`/`RoleAdminService`/`RolesAdminController` (v0.292.3). **OFFEN (bewusste User-Entscheidung, zurückgestellt):** `AppUser.IsAdmin`-Spalte NICHT entfernt — bleibt Sync-Quelle der admin-Rollenmitgliedschaft (via toggle-admin + RoleSeeder). Ein späteres Ablösen wäre eine eigene Migration (admin-Zuweisung nur noch über die Rollen-UI). Skizze unten zur Referenz.
  Status vor Umsetzung: nur binär `AppUser.IsAdmin` (→ JWT `ClaimTypes.Role="Admin"`, durchgesetzt via `[Authorize(Roles="Admin")]` + `User.IsInRole("Admin")`) plus Gruppen (`UserGroup`/`MenuVisibilityLevel`/`BookGroupAccess`) NUR fürs Content-Scoping (Menü/Kurse). Kein RBAC, keine granularen Permissions, keine Auth-Policies, keine Resource-Level-ACL, `UserApiToken.Scope` fest "extension".
  **Zielmodell:** `User ─n:m─ Role ─n:m─ Permission`. Permissions = feste **Code-Konstanten** (`static class Permissions`, an Features gekoppelt, NICHT als DB-Tabelle frei editierbar). Rollen = DB-Daten, frei bestückbar (`Admin`=Superuser/alle Permissions, `Trainer`, `Moderator`, `Member`). Backend prüft **Permissions, nicht Rollen** → Endpoints bleiben stabil bei Rollen-Umdefinition. Gruppen bleiben separat (was sieht jemand) von Rollen (was darf jemand).
  - Neue Entities + Migration: `Role` (Id, Key, Name, IsSystem), `UserRole` (n:m), `RolePermission` (RoleId, Permission-Key). `AppUser.IsAdmin` bleibt zunächst, wird als `Admin`-Rolle geseedet → später Spalte entfernen.
  - Enforcement: `PermissionRequirement` + `AuthorizationHandler` (Admin-Rolle ODER `permission`-Claim erfüllt) + `[HasPermission("course.import")]`-Attribut über dynamischen `IAuthorizationPolicyProvider` (Policy-Name `perm:<key>`, kein Vorab-Registrieren).
  - JWT (`AuthService.cs:~136`): statt nur `IsAdmin` alle Rollen-Keys + aufgelöste Permissions als Claims schreiben. Trade-off: stale bis Re-Login → bei Rollenänderung Token invalidieren (oder per-Request aus DB mit MemoryCache je UserId auflösen).
  - Frontend: `AuthService.permissions: Set<string>` + `has(p)` (`isAdmin || permissions.has(p)`); generischer `permissionGuard(p)` ersetzt/ergänzt `adminGuard`; `@if (auth.isAdmin)` schrittweise → `@if (auth.has('...'))`.
  - `MenuVisibilityLevel.Admin` später auf eine Permission mappen; Rest (All/Registered/Groups) unverändert. Optional `UserApiToken.Scope` auf mehrere Scopes erweitern.
  - **Phasen:** 1) Entities+Migration+Seed (`Admin`/`Member`, `IsAdmin`→Rolle), Verhalten unverändert · 2) PermissionHandler+`HasPermission`, bestehende `[Authorize(Roles="Admin")]` 1:1 auf Permissions umstellen (Admin erfüllt weiter alles) · 3) JWT + Frontend `has()`/`permissionGuard` · 4) neue Rollen (Trainer/Moderator) + Admin-UI zum Zuweisen + `IsAdmin`-Spalte entfernen.

<a id="a64"></a>

### A64 · Refactoring / Qualität

_Noch offen in `TODO.md`: E8, B9._

- [x] **FE-Test-Abdeckung (erledigt 2026-07-12, v0.292.14–0.292.18):** ALLE Quelldateien haben ein Spec — Logik-Units/Guards/Services + auth + alle 42 Feature-Komponenten (Creation-Smoke: AOT-Template-Compile + DI). 1185 Tests grün. Tiefere Verhaltenstests für Brett-/Engine-/Dialog-Komponenten bewusst ausgelassen (Worker+WASM-Flakiness).
- [x] **BE-Test-Abdeckung geprüft (2026-07-12, v0.292.20):** API über Controller-treibt-Service-Konvention gut abgedeckt (1471 Tests); nur ~8 echte Lücken, die hoch/mittel-wertigen geschlossen (ApiTokenAuthenticationHandler/MeController/CatalogController/EndlessController-Guards/NotificationController-Push/TournamentMonitorController/ChessableImportResumeService). ReprocessLauncher (fire-and-forget-Hülle) bewusst ausgelassen.
_Sortiert: sinnvoll/einfach → aufwändig/marginal. Stand der Sichtung: 2026-06-13 (gegen Code geprüft)._

- [x] CI: Docker-Push an grüne Tests koppeln (`needs:`-Gate) — bereits behoben (war nach dem Audit gefixt, aber nicht abgehakt). RookHub: `docker.yml` hat `tests`-Job (`uses: ./.github/workflows/test.yml`, `workflow_call`), `build-api`/`build-frontend` mit `needs: tests` (Commit e26f44a, 0.114.1). Crawler: `test`-Job + `build-crawler: needs: test` (Commit 9b8804c). Verifiziert 2026-06-14: kein ungated Push-Pfad mehr, beide committed + in sync.
- [x] Crawler-Standalone-Compose: Default-Passwörter entfernt (0.114.2) — `docker-compose.yml` nutzt jetzt `${...:?}` (required, fail-closed) für Root-/DB-Passwort inkl. Connection-String; `.env.example` hat Platzhalter statt echter Passwörter
- [x] Crawler: `CancellationToken` durchgezogen (0.114.3) — `SearchPlayersAsync` UND `SearchPlayerTournamentsAsync` (beiden fehlte er) reichen ct jetzt an Fetch/RateLimit/PostAsync/ReadAsStringAsync; PlayerSearchController bindet `RequestAborted`. 2 Tests (cancelled token → wirft)
- [ ] gluetun-Control-Server API-Key: **Code-Seite seit 2026-08-09 BEIDSEITIG fertig** (piratechess sendete den Key schon, Crawler jetzt via optionalem `Gluetun:ApiKey`). OFFEN ist NUR die Deploy-Aktivierung: `HTTP_CONTROL_SERVER_AUTH`/Rollen-Config in den gluetun-Containern + Keys in den .envs (User-Schritt, kein Code). Urspruenglich: gluetun-Control-Server (IP-Rotation) auf API-Key-Auth härten statt `auth = "none"` (HIGH; Aufwand M, nur intern erreichbar) — `gluetun-auth/config.toml` im rookhub-schach-dev-Stack gibt `GET /v1/publicip/ip` + `GET|PUT /v1/vpn/status` unauthentifiziert frei (nur intern via FIREWALL_INPUT_PORTS=8000 im Bridge-Netz). Härtung: `auth = "apikey"` + `apikey = "<secret>"`, Secret in beide `.env` (`rookhub-schach`/`-dev`), dann `X-API-Key`-Header senden in **piratechess-api** (`VpnRotationService`, `Gluetun__ApiKey`-Env) UND **chessresults_crawler** (`CrawlerService.RotateVpnAsync`/`TryGetPublicIpAsync`); beide Images neu bauen + deployen. Betrifft prod + dev. Liegt im Deploy-Stack (piratechess_docker), nicht im Repo. — **Status:** piratechess-Seite (X-API-Key) erledigt (b398963, DEV deployed); OFFEN = chessresults_crawler-Seite + die eigentliche Aktivierung (auth="apikey"+Secret+koordinierter Restart, s. „## Audit-Funde / piratechess_docker").
- [x] Tournament-Detail-Komponente aufgeteilt (0.114.4) — HTTP-Calls → `TournamentDetailService`, reine Favoriten-Logik → `tournament-favorites.util.ts` (+Spec). Komponente 545→513 Z., Verantwortung getrennt. Polling-Logik bewusst in der Komponente belassen (UI-State-nah). Nebenbei kaputten Navbar-Spec repariert (289 FE-Tests grün)
- [x] JWT `ClockSkew` explizit auf 1 min setzen — **erledigt v0.184.1** (`Program.cs`, `TimeSpan.FromMinutes(1)`, war Default 5 min).
- [x] Retry-Interceptor erweitern — **erledigt v0.184.6**: Exponential-Backoff (0,5/1/2 s) + bis zu 3 Versuche statt 1 (Versuchszähler im `X-Retry`-Header), nur GET/HEAD bei 502/503/0. +2 Specs.
- [~] Endless-Puzzle-Komponente: State-Management in dedizierten Service auslagern (`endless-puzzle.component.ts`). **Teilfortschritt 2026-06-23 (v0.181.2):** Fasttrack-Schwellen-State (avg/auto/steps + compute/applyOverrides/reset) in eigene, rein unit-getestete Klasse `endless-fasttrack-state.ts` ausgelagert (5 Specs); Komponente delegiert via Getter/Setter → Template unverändert. Hinweis: die Komponente delegiert bereits viel (`EndlessStorageService` Persistenz, `endless-prefetch.util` Ketten-/Fasttrack-Mathematik, `board-theme.util`, `BasePuzzleSolver`, `LongSolveService`). **OFFEN/bewusst NICHT angefasst:** der eigentliche Run-State (lives/level/solved/maxRating/Session-Aggregation) hängt über zig direkte `[(ngModel)]`/Interpolationen am 32-KB-Template → ein Umzug in einen Store bräuchte breite Template-Änderungen + interaktive Endless-Verifikation (mittleres Regressionsrisiko); opportunistisch in weiteren Schritten.
- [x] `takeUntilDestroyed` durchgängig einsetzen — **2026-06-23 geprüft (v0.181.1): kein echter Leak im Code.** Sweep über alle `.subscribe(`-Stellen ergab: die ~228 Aufrufe sind ganz überwiegend self-completing HTTP-Calls (kein Schutz nötig). JEDER langlebige Stream (interval/timer, route.paramMap, Service-Subjects) ist bereits abgesichert — `dashboard`/`navbar`/`admin`(queryParam) via `takeUntilDestroyed`, `chessable`/`admin`(Download-Polling)/`book-puzzle`(dailySub) via manuelles `unsubscribe()` (dort funktional nötig, nicht nur Destroy → bewusst NICHT auf takeUntilDestroyed umgestellt). `fromEvent` gibt es nicht (alle Tastatur-Listener via `@HostListener`, auto-cleaned). Einzige nackte langlebige Subs saßen in `app.component` (Root) auf `router.events` + `swUpdate.versionUpdates`/`unrecoverable` → auf `takeUntilDestroyed` umgestellt (v0.181.1; Root leakt zwar praktisch nie, aber damit ist die letzte ungeschützte Stelle weg). Restliche manuelle `ngOnDestroy`-Cleanups sind korrekt und bleiben.
- [x] Puzzle-Board auf den gemeinsamen `PromotionPickerComponent` migriert — **erledigt v0.377.5.** `puzzle-board.component.ts` trug eine eigene Inline-Auswahl mit identischer Positions-, Grafik- und Ghost-Tap-Logik. Jetzt `<app-promotion-picker>` wie im Analysebrett; Sichtbarkeit haengt an `pendingPromotion`, beide Einstiegspfade (Normal + Viz) ermitteln nur noch die Farbe. Entfallen: `showPromotionOverlay`, `promotionFilePercent`, `promotionFromBottom`, `promotionPieces`, `promotionGuardUntil`, `PROMOTION_GUARD_MS`, `PIECE_NAMES`, `getPieceImage` + 1147 Zeichen CSS (−134/+39 Zeilen). Der befuerchtete Viz-Pfad war unkritisch: er unterscheidet sich NUR in der Farbermittlung (aus `actualFen` statt vom eingefrorenen Brett), die Positionierung war zeichengleich. Guard-Specs des Bretts entfielen (in der Picker-Spec abgedeckt), dafuer 3 Specs fuer die Anbindung.

#### Bewusste Entscheidung — kein Bug (nur falls gewünscht umbauen)
- [x] Crawler-`API_KEY` fail-open → **erledigt 2026-06-25 (Crawler `4ca4feb`, rookhub v0.184.36):** `ApiKeyMiddleware` ist bei leerem Key in **Production fail-closed** (503), Dev-Fallback (offen) + Liveness/Swagger bleiben. +2 Tests.
- [ ] Token-Refresh im Frontend — `auth.interceptor.ts` macht bei 401 harten `logout()` (fail-closed, sicher). Refresh-Flow wäre reines Komfort-Feature bei aktivem Polling (Monitor 30 s / Crawl-Job 2 s)
- [ ] **Vergleichsmodus als `EngineSlot` statt zweier paralleler Feldsätze** (Codereview 2026-08-25, einziger nicht umgesetzter Fund). `analysis.component.ts` führt sieben Compare-Felder (`compareLines`/`compareDepth`/`compareNps`/`compareFallback`/`compareCrashed`/`compareEngine`/`compareEngineId`) plus drei Subscriptions parallel zu ihren Haupt-Engine-Zwillingen, abzugleichen über sechs Aufrufstellen (`refresh`, `restartSearches`, `onDepthChange`, `onLinesChange`, `applyEngineSelection`, `ngOnInit`). **Vier der behobenen Bugs in v0.376.2 waren genau diese Drift** (fehlendes `compareCrashed`-Reset, fehlender Telemetrie-Hook, doppelter `startCompare`, Selbstvergleich). Ein Slot-Objekt `{ engine, id, lines, depth, nps, fallback, crashed, subs }` in einem Array aus zwei Slots machte daraus je EINEN Codepfad. **Kein Bug, sondern Umbau am Template-Vertrag** (alle `compare*`-Bindings im Template wandern mit) — bewusst nicht zusammen mit den Fixes gemacht, damit die Fehlerbehebung nicht in einem Refactoring untergeht. Regressionsnetz dafür liegt bereits: `describe('AnalysisComponent compare mode invariants')`.

#### Bei der Sichtung 2026-06-13 als bereits erledigt verifiziert (entfernt)
- AdminSeeder setzt PW nur beim ersten Start (`AdminSeeder.cs:35`, `AnyAsync(...) return`)
- BCrypt Work Factor ist bereits 12 (`AuthService.cs:21`, auch AdminSeeder)
- Crawler `HtmlParserService` ist durch Tests abgedeckt (`HtmlParserServiceTests.cs`, ~448 Z.)
- Crawler `RoundDetectionService` cacht bereits 60 s (`:50`)

<a id="a65"></a>

### A65 · Features

_Noch offen in `TODO.md`: K9, E10, E16, E21, E31, E53, E54, B4._

- [x] Start-ELO schneller einpendeln (0.123.0) — betraf den **Standard-/Random-Puzzle-Modus** (persönliche Puzzle-Elo), NICHT Endless. Umgesetzt im Backend `PuzzleService.ProvisionalKFactor`: K-Faktor **×4** (in beide Richtungen — K skaliert Gewinn wie Verlust) bis **≥5 gelöst UND ≥5 gescheitert** (je vizLevel), **×2** bis 10/10, danach normaler K (20). Ersetzt das alte `attemptCount<30?40:20`. Tests in `PuzzleServiceTests`.
- [ ] Anonyme Puzzle-Serie beim Registrieren bewerten (Elo aus geclaimter Sitzung) — `POST /api/puzzles/claim-session` (analog `book-puzzles`/`endless`) übernimmt die anonymen Versuche ins frisch angelegte Konto, rechnet aber **keine Elo**: die übernommenen Zeilen behalten `EloAfter`/`EloChange` NULL, `AppUsers.PuzzleElo` bleibt auf dem Startwert 1500. Live gesehen **2026-09-05** (Prod, User 113 `passsedpawn97`): 21:12-21:15 anonym **13/13 Puzzles gelöst** (Ratings 1404-1577, meist 2-14 s), 21:21 registriert — das Konto startet trotzdem mit Elo 1500 und leerer Puzzle-Statistik, obwohl der Beleg für die Einstufung unmittelbar davor geliefert wurde. Zu tun: die geclaimten Versuche beim Übernehmen chronologisch durch dieselbe Elo-Rechnung schicken wie reguläre Versuche (inkl. `PuzzleService.ProvisionalKFactor`, siehe Eintrag darüber) — Minimallösung sonst: vor dem anonymen Lösen sichtbar machen, dass diese Versuche nicht für die Wertung zählen.
- [~] Chessable-Repertoire ohne Extension: stille Sackgasse + irreführender 400er — Live gesehen **2026-09-05** (Prod, User 113): Repertoire „Nimzoindisch für Schwarz“ mit `ChessableCourseId=66522` angelegt, aber ohne verknüpften Bearer (`ChessableCredentials` für den User leer) bleibt es leer — keine `RepertoireFiles`, kein `ChessableImports`-Job, und nichts erklärt warum. Der Nutzer drückte daraufhin „Aktualisieren“ (`POST /api/repertoires/reprocess` → 202, ohne Dateien ein No-op) und dann „In Kurs umwandeln“ → `POST /api/repertoires/{id}/convert-to-course` **400** mit „The file does not look like a valid PGN.“ (`CourseService.UploadPersonalCourseAsync`, `src/api/RookHub.Api/Services/Courses/CourseService.cs:694`; die Nachbar-Meldung „No playable lines found in the PGN.“ :711 trifft es genauso wenig). Der nächste Klick des Nutzers war `/help`. Zu tun: (a) ein leeres Repertoire als leer kennzeichnen und den Weg über die RepCheck-Extension direkt anbieten, (b) `convert-to-course` bei leerem Repertoire eine eigene, verständliche Meldung geben statt der PGN-Fehlermeldung, (c) klären, ob ein Repertoire mit `ChessableCourseId` ohne hinterlegte Credentials überhaupt anlegbar sein soll. **(b) erledigt in v0.399.2**: `ConvertToCourse` unterscheidet den Leer-Fall jetzt per `code = "repertoire_empty"` im 400er, das Frontend zeigt dafür `repertoire.list.convertToCourseEmpty` (en/de/hr) mit den zwei Wegen zum Füllen — PGN hochladen oder Chessable-Kurs über RepCheck holen. **(a) und (c) offen.**
- [ ] Trainersystem mit eigenen Gruppen einführen — Konzept noch offen. Idee: Trainer-Rolle, die eigene Gruppen anlegen/verwalten und Mitglieder zuweisen kann (heute nur Admin via `/api/admin/groups`), inkl. Trainingsziel-Vorlagen + ggf. Kurs-Freigaben für die eigenen Gruppen. Aufbauen auf bestehender Gruppen-/`GroupTrainingGoals`-/`BookGroupAccess`-Infrastruktur; offene Fragen: Rollenmodell (neue Rolle vs. Flag), Sichtbarkeits-/Berechtigungsgrenzen Trainer ↔ Mitglieder, Einladungsfluss.
- [ ] Push-Benachrichtigungen (PWA) — z.B. „Dein Tagespuzzle wartet"
- [~] Benachrichtigung bei neuen Turnierblättchen → **In-App erledigt v0.184.15**: `RoundMonitorService.NotifyNewRoundAsync` informiert bei erkannter neuer Runde alle Abonnenten via Glocke (`NotificationType.TournamentNewRound`, Link zur Detailseite; i18n en/de/hr). OFFEN: E-Mail-Kanal (Phase 2, dockt an `IEmailSender` an).
- [x] Kapitel-Spoiler dauerhaft entschärfen → **erledigt v0.184.10**: `PgnImportService.ImportFileAsync` strippt für `Kind=Puzzle` via `StripChapterSpoiler` den Titel nach „Chapter N:"/„Kapitel N:"/„Poglavlje N:" (→ nur „Chapter N"); Study-Bücher behalten ihre Kapitelnamen. `ImportPipeline.CurrentVersion` 1→2 → Bestands-Puzzle-Bücher per „Aktualisieren"-Knopf entschärfbar (deckt auch das manuelle `1001_deadly_checkmates.sql` ab; Chessable-Import läuft ebenfalls durch `ImportFileAsync`). +10 Tests.
- [ ] Puzzle-Streaks / Achievements
- [ ] Admin-Dashboard: User-Übersicht + Aktionen
- [x] Schach-Bot auf Elasticsearch umbauen (Logging/Events) → umgesetzt im Bot-Repo v2.60.0/2.60.1 (`core/es_client.py`, ESHandler in `log_setup.py`, Events `reaction`+`stat_inc`); Index `schach-bot-logs-*` ist live in Prod. Weitere Event-Typen (Daily-Post, DMs, Webhooks, Commands, Buttons) bei Bedarf später ergänzen.

<a id="a66"></a>

### A66 · Archiv — erledigte Einzelfunde

_Nichts mehr offen._

_Standen frueher unter „Periodisch“, sind aber einmalige Fehlerbehebungen aus der 0.97er-Zeit_
_und keine wiederkehrenden Aufgaben. Bleiben als Beleg stehen, damit sie nicht erneut_
_untersucht werden._

- [x] Bauernumwandlung (Pawn Promotion) auf Mobile — behoben (vom User bestätigt 2026-06-23).
- [x] Engine-Hang bei Puzzle→Analyse-Wechsel → behoben in 0.97.5 (engine.destroy() statt stop())
- [x] BookPuzzle: Ladefehler → endloser Spinner → behoben in 0.97.6 (loadError-Flag + Retry-Button)
- [x] FriendController: return Forbid(ex.Message) → 500 → war bereits behoben in 0.40.9
- [x] Friendship TOCTOU-Race → war bereits behoben (PairLow/PairHigh computed columns + Self-Friend-Check)
- [x] CrawlJob bleibt bei Enqueue-Fehler dauerhaft Queued → behoben in Crawler (Job auf Failed setzen)
- [x] StockfishService in ngOnDestroy terminate() → war bereits behoben (kein terminate()-Aufruf mehr)
- [x] RecordAttemptAsync ohne Idempotenz/Limit → behoben in 0.97.8 (30s-Idempotenz + Elo-Guard)
- [x] RoundMonitorService: ein SaveChanges nach ganzer Schleife → behoben in 0.97.9 (pro Iteration)

## Alter Kopf der Datei

Dinge die nicht direkt angegangen werden, aber nicht vergessen werden sollen.

_Legende: `[ ]` offen · `[~]` Hauptteil erledigt, Rest bewusst geparkt (Begründung steht dabei) ·
`[x]` erledigt, bleibt als Beleg stehen. Erledigte Einzelfunde ohne weiteren Wert stehen unten
im Archiv. Zuletzt gesichtet: **2026-08-26**._
