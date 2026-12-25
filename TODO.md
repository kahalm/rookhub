# TODO

Was offen ist: Bugs, die nicht sofort angegangen werden, geparkte Ideen, Fragen an den Betreiber und wiederkehrende
Aufgaben. Neue Punkte hier eintragen, nicht in eigenen Dateien.

- Abschnitte nach Art der Arbeit, darin nach Nutzen sortiert. Ein Punkt hat einen Titel und höchstens vier Zeilen;
  Messungen, Entwürfe und Einzelheiten stehen im Archiv `docs/todo-archiv.md`.
- Die Nummern (K, G, E, B, M, R) bleiben fest; ein neuer Punkt bekommt die nächste freie Nummer seines Abschnitts.
- Erledigtes hier löschen und, wenn es als Beleg taugt, ins Archiv schreiben. Zeilennummern im Quelltext sind vom
  2026-12-24.
- Im Notfall mit dem Service Worker: Anleitung in [docs/ops-haertung.md](docs/ops-haertung.md).

Zuletzt vollständig geprüft: **2026-12-24** (jeder Punkt gegen Quelltext und Betrieb).

## 1. Kleine klare Punkte

Ohne Rückfrage machbar, je etwa eine Stunde oder weniger.

_Nutzen mittel_

- [ ] **K36 · Turnierkarte: Popup mit mehreren Turnieren**
      Liegen mehrere Turniere an einem Punkt, schließt der Klick auf eine Zeile das Popup, statt das Turnier zu zeigen
      (`map-popup-content.ts`: der Klick entfernt die Zeile, Leaflet hält ihn für einen Klick auf die Karte;
      `stopPropagation` half im Versuch). Im dunklen Design stehen die Namen zudem hellblau auf Weiß. Knopf zurück zur
      Liste mitprüfen; danach muss der Sweep-Zustand `karte-popup-turnier` durchlaufen.
- [ ] **K38 · `System.Security.Cryptography.Pkcs` 10.0.0 mit gemeldeten Schwachstellen**
      Kommt über MimeKit 4.17.0 in `RookHub.Api` (GHSA-846f-f764-76mx, GHSA-2fmv-rv2c-59x7), dazu
      `Microsoft.Bcl.Cryptography` 10.0.2 (GHSA-jhxf-6qff-p2jg); zwei Stufe hoch. MimeKit bzw. MailKit anheben oder das Paket direkt auf eine bereinigte Fassung festlegen, dann
      `dotnet list package --vulnerable --include-transitive`.
- [ ] **K39 · Endless: späte Antwort startet das Puzzle auf der verlassenen Seite**
      Verlässt man Endless nach dem Start, aber bevor die Kette geladen ist, ruft `EndlessRunStore.generateChainBlock`
      weiter `loadCurrent()` auf, bei Läufen auf Zeit auch den Start der Uhr. Beim Verlassen abmelden, mit Test.

_Nutzen gering_

- [ ] **K37 · UI-Sweep: `my-videos` fehlt im Routenkatalog**
      `routes-coverage.test.mjs` ist deshalb rot. `my-videos` und `my-videos/:id` in `tools/ui-sweep/routes.mjs`
      eintragen und einem Bereich zuordnen, für die Einzelseite einen Parameter in `seed.mjs` suchen.
- [ ] **K40 · LeagueHub: Teilen-Link der alten Begegnung**
      Wechselt man während der Anfrage die Begegnung, erscheint der Link der alten unter der neuen
      (`fixture-view.component.ts`, `shareLink()`). Antwort nur übernehmen, wenn Turnier, Runde und Mannschaft noch
      stimmen (`LatestRequest`), mit Test.
- [ ] **K41 · Link-Vorschau: Bild für LeagueHub und ClubHub**
      Beide haben seit 1.201.0 og-Tags, aber kein `og-image.png`. Je ein neutrales Bild (1200×630), bei ClubHub ohne
      jeden Bezug zu Kindern, und `og:image` samt Maßen in beiden `index.html`.
- [ ] **K42 · Brett-Ausschnitte: Rest der Prüfung auf entartete Rechtecke**
      Im Ordner `~/claude/ebook-board-training` (kein Git, vorher sichern): `worker/worker.py` bricht in `run()` bei
      `np.stack` ab, wenn von einem Buch kein Brett übrig bleibt (Vorbild `cut_files()` in
      `tools/DiagramWorker/worker.py`); `fs/prep.py` Z. 52 hat die Prüfung noch gar nicht.

## 2. Größere klare Punkte

Klar, aber eigene Runde mit Messung, Tests oder mehreren Repos.

_Nutzen mittel_

- [ ] **G1 · Klickbare Züge in Buch-Kommentaren: eine gemeinsame Parser-Runde**
      `features/puzzles/comment-variation.util.ts`. Zuerst zehn bekannte Fälle mit dem heutigen Parser nachrechnen,
      dann die Regeln für die übrigen Fehlerklassen bauen. Jede Regel nur nach einem Bestandsvergleich über rund
      125 000 Aufgaben; das Vergleichsskript fehlt und ist neu zu bauen. Verworfene Fassungen vorher lesen.
      [Einzelheiten](docs/todo-archiv.md#g1) · [Archiv](docs/todo-archiv.md#a15)
- [ ] **G2 · Vergleichsseite: Zusatzlinien als „Was, wenn …?“ zeigen**
      `MoveComparisonView.cs` liefert nur `Candidate` und `Reply`. DTO um `Defence` und `BestMoveTry` erweitern, unter
      der Widerlegung einklappbar anzeigen, Texte in allen Sprachen.
- [ ] **G3 · LeagueHub: neue Saison automatisch finden (vor Herbst 2027)**
      `LeagueRefresh.RunAsync` holt nur Ligen der jüngsten Saison. Die Turniersuche des Crawlers
      (`TournamentSearchController`) auf Tiroler Mannschaftsturniere anwenden (TMM, AUT, Tirol), Namensregeln aus
      `league_of()` in `~/claude/league-analyzer/parse.py` übernehmen, Funde erst als Vorschlag zeigen. Bis dahin je
      Liga `POST /api/league/admin/chessresults/import`.
- [ ] **G4 · Link-Vorschau: Turnier und Kalendereintrag als Karte mit Text**
      `/t/{id}` und `/tournaments/calendar/{id}` zeigen eine textfreie Grundstellung (`OgMetaService.cs` Z. 292,
      303). Karte mit Name, Ort, Datum und Bedenkzeit über `OgCard`.

_Nutzen gering_

- [ ] **G5 · Aufträge umhängen, wenn eine Engine aus der Hintergrund-Liste fällt**
      `EngineSettingsService.SetBackgroundMembershipAsync` ändert nur die Liste, `AnalysisJobRebalancer` fasst Engines
      außerhalb der Liste nie an. Beim Entfernen nur die automatisch zugeteilten Aufträge umhängen, von Hand gewählte
      lassen. Behelf: Partie neu anstoßen. Der faire Anteil je Partie ist verworfen (`docs/api/punktepartie.md`).
- [ ] **G6 · Frühere Vorbereitungen: Ligaspieler außerhalb des Partiebestands**
      `league:<FIDE>` ohne Treffer führt nirgends hin. Nötig wären ein Tiefenlink auf die Spielerkarte in LeagueHub
      (gibt es nicht, nur als Dialog), Sprung mit Anmelde-Übergabe, Rechteprüfung `league.view` und Texte. Geparkt,
      bis ein echter Fall auftritt (auf Prod lösen alle auf).
- [ ] **G7 · SkiaSharp 2.88 → 4 und Svg.Skia 1 → 5**
      Hängt am Vorschaubild-Renderer: eigene Runde mit Bildvergleich vorher und nachher. Kein Zeitdruck, solange keine
      Sicherheitslücke in 2.88 gemeldet ist.
- [ ] **G8 · Elastic.Serilog.Sinks 8 → 9**
      Erst mit dem Umstieg des Elasticsearch-Servers (8.17) auf 9, dann gleichzeitig in rookhub, Crawler und
      piratechess. Bruch in der Sink-Konfiguration prüfen.
- [ ] **G9 · Große Dateien, OnPush und HTTP-Aufrufe: nur beim Anfassen**
      Kein eigener Durchgang, nur zerlegen oder umstellen, wo ohnehin gebaut wird, zuerst `ebook-board` und
      `book-puzzle`. Löser, Analyse und Turniertabellen stehen noch auf Default-Change-Detection, die ESLint-Ratsche
      verhindert neue Fälle. `api-tokens` und `endless-history` rufen `HttpClient` direkt auf.
      [Einzelheiten](docs/todo-archiv.md#g9)

## 3. Entscheidungen des Betreibers

Jeder Punkt ist eine Frage mit Empfehlung. Erst nach der Antwort bauen.

_Nutzen mittel_

- [ ] **E1 · 16 Entscheidungs-Funde aus dem Review vom 29.09.**
      Sollen sie nach den Empfehlungen vom 26.10. umgesetzt werden (`CODE_REVIEW_2026-09-29.md` §9c Punkt 5, u. a. P-8
      Menüstufe, O-11 log-watcher S5-003/-004, P-13 kampflose Kämpfe, R-10 Explorer-Namen, UX-056 Datenexport)?
      **Empfehlung:** ja für alles ohne Rechtsfrage; vorher je Fund prüfen, ob er noch gilt.
- [ ] **E2 · Zeitzone statt UTC-Tagesgrenzen**
      Sollen Tagesziel, Streak und Verlauf auf Europe/Vienna umgestellt werden? Heute rechnet der Server in UTC
      (`TrainingGoalService`, `TrainingDays`, `ManualActivityLog`, `BotStatsService`), das Frontend lokal; Zeit nach
      Mitternacht landet am Vortag. **Empfehlung:** ja, eine feste Zone für alle über eine zentrale Tagesgrenzen-Hilfe
      (Tagesschlüssel, Fenster, Montag). Das Tagespuzzle bleibt bei UTC (entschieden 25.10.).
- [ ] **E3 · Punktepartie in den Trainingszielen**
      Als welche Quelle und welches Thema soll sie zählen? `GuessMove.SecondsSpent` und `CreatedAt` liegen vor.
      **Empfehlung:** Quelle „Puzzles“, Thema „Mittelspiel“, kein neues Zielfeld.
- [ ] **E4 · Kalkulation in den Trainingszielen**
      Soll die Zeit ab jetzt zählen? `CalculationTree.SecondsSpent` ist nur eine Summe je Stellung, nötig ist eine
      kleine Tabelle je Tag (Migration, kein Rückblick). **Empfehlung:** ja, als „Buch/Kurs“, zusammen mit der
      Punktepartie.
- [ ] **E5 · Trainingszeit in weiteren Bereichen messen**
      Welche Bereiche sollen Zeit erfassen? Heute ohne: Fehler-Training, Repertoire-Wiederholung, Linien-Studien,
      E-Book-Lesen, Trainingsvideos, KidHub, Lernkarten. **Empfehlung:** nur Repertoire-Wiederholung und
      Fehler-Training; erst im Client messen, dann speichern.
- [ ] **E6 · Stockfish im API-Image von 16 auf 19 heben**
      Soll `RookHub.Api` dieselbe gepinnte Datei bekommen wie der `engine-provider`? Die 16er rechnet auch die Prüfung
      der E-Book-Lösungen (`EbookSolutionChecker`) und die Plausibilität der Formulare (`ScoresheetPlausibility`).
      **Empfehlung:** ja; vorher Image-Größe, Speicher und die festen Schwellen an einer Stichprobe vergleichen,
      geprüfte Bücher nicht neu rechnen.
- [ ] **E7 · Chessable-Kurs neu laden**
      Soll es je Kurs „Von Chessable neu laden“ geben? piratechess kennt `ForceRefresh`, RookHub setzt es nirgends;
      aktualisierte Kurse kommen nie an. **Empfehlung:** ja, nur für Admins, mit Rückfrage und höchstens einmal je
      Kurs in 30 Tagen, getrennt vom Reprocess (der will die alten Rohdaten; Sperr-Risiko).
- [ ] **E8 · „Überall abmelden“ statt Refresh-Token**
      Reicht die Obergrenze von 90 Tagen je Anmeldung (`SessionLifetime`), oder soll es einen Knopf „Überall abmelden“
      geben? **Empfehlung:** nur den Knopf bauen (neuer `SecurityStamp`), Refresh-Token-Rotation und Token-Refresh im
      Frontend streichen.
- [ ] **E9 · Vereinsverwalter und fremde Einträge (R2-003)**
      Dürfen Konten mit `league.manage` Züge anderer Vereine ändern? `LeagueGameMoves.SaveAsync` erlaubt es heute.
      **Empfehlung:** nein, nur Einträge des eigenen Vereins (`entry.ClubId`), Admins weiter überall.
- [ ] **E10 · Anonyme Puzzle-Serie beim Registrieren werten**
      Soll `ClaimSessionAsync` (`PuzzleStatsService.cs`) die übernommenen Versuche in die Elo einrechnen? Die Rechnung
      liegt in `PuzzleElo`. **Empfehlung:** nur bei Konten ohne eigene gewertete Versuche, chronologisch, je Puzzle
      nur der erste Versuch; Bestand nicht nachrechnen.
- [ ] **E11 · ChessBase-Bewertungssymbole auflösen**
      Kannst du die ChessBase-Symbolschrift oder eine Zeichentabelle liefern? 39 Codepunkte (U+E000–U+E0FF) sind
      ungeklärt, betroffen sind geschätzt 32 000 Kommentartexte (`Services/Figurines.cs`). **Empfehlung:** ja; bis
      dahin nichts raten, ein vertauschtes ± wäre eine Falschaussage. Zwischenlösung: unbekannte Zeichen nur in der
      Anzeige ausblenden. [Archiv](docs/todo-archiv.md#a10)
- [ ] **E12 · 21 Sprachen vervollständigen**
      Die je 1 399 fehlenden Texte maschinell übersetzen (rund 29 400) oder bei der Kennzeichnung „Teilweise
      übersetzt“ bleiben? de, en, hr, hu sind vollständig. **Empfehlung:** in einem eigenen Lauf übersetzen,
      Platzhalter prüfen, danach monatlich nachziehen.
- [ ] **E13 · PGN-Klammern beim Buch-Import erhalten**
      Soll der Import Varianten nicht mehr flach in den Kommentar legen (`PgnParser.ExtractMoveComments`,
      `foldAllVariations`)? Nur so sind Fälle wie 112971 und 98186 lösbar. **Empfehlung:** für neue Importe ja, den
      Altbestand nicht anfassen.
- [ ] **E14 · Analysebrett: Kommentare eines geladenen PGN zeigen**
      Sollen sie sichtbar sein? `parsePgnTree` (`analysis-tree.ts`) behält nur `[%cal]`/`[%csl]`, ein Test schreibt
      das fest. **Empfehlung:** ja, als Kommentar am Knoten, Länge begrenzt, Uhr-Angaben weiter herausfiltern.
- [ ] **E15 · Themenwahl im Standard-Löser**
      Soll er dieselben Themen-Chips bekommen wie Endless (`PUZZLE_THEME_PRESETS`)? Die API kann ODER über
      `themesAny`. **Empfehlung:** ja, in den Puzzle-Einstellungen, ausschließend zu „schwächste Themen“.
      [Archiv](docs/todo-archiv.md#a63)
- [ ] **E16 · Push „Dein Tagespuzzle wartet“**
      Tägliche Erinnerung, und wann? **Empfehlung:** ja, ab Werk aus, einmal am Tag zu wählbarer Uhrzeit, nur bei
      offenem Puzzle. Erst nach den Web-Push-Schlüsseln (Abschnitt 4).
- [ ] **E17 · Feste Chrome-Fassung für Tests**
      Soll die CI eine feste Fassung bekommen und lokal dieselbe gelten? Heute wandert die CI mit dem Runner
      (`test.yml`), lokal nimmt `karma.conf.js` die höchste Shell (149). **Empfehlung:** ja, eine
      Chrome-for-Testing-Fassung in der CI festschreiben, dieselbe `chrome-headless-shell` lokal ablegen, Anhebung von
      Hand.
- [ ] **E18 · ClubHub: Analyseraum an der Trainingseinheit**
      Soll ein zweiter Klick denselben Raum öffnen (`ClubSession.AnalysisRoomToken`, Migration)? **Empfehlung:**
      vorerst nein, Räume stehen unter „Meine Analyseräume“.
- [ ] **E19 · ClubHub: Elo-Verlauf, Turniere und Termine je Kind**
      Brauchen die Trainer das? FIDE- und nationale Nummer sind gespeichert, abgefragt wird nichts. **Empfehlung:**
      zuerst nur die aktuelle Elo anzeigen, den Rest auf Wunsch.
- [ ] **E20 · ClubHub: Sicht für Eltern und Kinder**
      Sollen sie Stand und Termine sehen? Das verknüpfte Konto sieht heute nur, dass es verknüpft ist. **Empfehlung:**
      zurückstellen, bis der Verein es wünscht und der Datenschutztext freigegeben ist.
- [ ] **E21 · Trainersystem mit eigenen Gruppen in RookHub**
      Braucht es das neben ClubHub noch? **Empfehlung:** erst, wenn ein Trainer es verlangt; dann Recht `groups.own`,
      Besitzer je Gruppe, Beitritt nur per Einladungslink.
- [ ] **E22 · Noels Kalkulations-Serie: privat oder öffentlich, eigene Seite?**
      Soll `/noel` (Buch 403) privat mit Terminen laufen, und braucht es eine eigene Serienseite? Die Technik ist
      fertig, wird auf Prod aber nicht benutzt. **Empfehlung:** mit Noel klären; wenn privat, erst Verteiler und
      Ausgaben anlegen, dann `IsPublic=false`. Keine eigene Seite, die Kurs-Detailseite genügt.
      [Archiv](docs/todo-archiv.md#a22)

_Nutzen gering_

- [ ] **E23 · Schweden, Finnland und Island als Turnierquellen**
      Anbinden? `docs/turnierquellen.md` (Nachtrag ab Z. 1694) stuft Finnland und Schweden als brauchbar ein, gebaut
      ist keine. **Empfehlung:** ja, zuerst Schweden (offene Schnittstelle, aber ohne Ortsfeld), dann Finnland; Island
      nur bei Bedarf.
- [ ] **E24 · Turnierverlauf auch aus Italien und Dänemark**
      Sollen `torneionline.com` und `danbase.skak.dk` in den Verlauf eines Spielers? **Empfehlung:** parken, bis ein
      konkreter Spieler es braucht.
- [ ] **E25 · US-Turniere im Verzeichnis**
      Gewünscht? Brauchbar wäre nur `new.uschess.org/upcoming-tournaments` (Dubletten, eigener Bedenkzeit-Parser).
      **Empfehlung:** nein, solange keine Nutzer aus den USA danach fragen.
- [ ] **E26 · Weitere Live-Quelle neben Lichess und chess.com**
      Nötig? Ungeprüft sind followchess, chessbomb, `view.livechesscloud.com` und clono. **Empfehlung:** streichen;
      falls doch, zuerst livechesscloud (Turniere mit DGT-Brettern).
- [ ] **E27 · Ganzen Bestand neu verorten (`geocode-missing?force=true`)**
      Soll das laufen, obwohl bestehende Pins verschwinden können? Nur rund 60 künftige Turniere würden genauer.
      **Empfehlung:** nein; allenfalls nach Stufe 1 der mehrdeutigen Orte zuerst auf Dev.
- [ ] **E28 · Kurs-Übersetzung: Rang eines wartenden Automatik-Auftrags**
      Soll er beim Anfordern dem Nutzer zugerechnet und vorgezogen werden
      (`CourseTranslationJobService.RequestAsync`)? Er zählt dann gegen das Limit von einem offenen Auftrag.
      **Empfehlung:** ja; hat der Nutzer schon einen offenen, bleibt der Rang.
- [ ] **E29 · Übersetzungen von Hand verbessern**
      Sollen Nutzer das dürfen? `CommentOrigin.Human` gibt es, die Oberfläche nicht. **Empfehlung:** vorerst nein;
      sonst nur Admins.
- [ ] **E30 · Punktepartie: Vergleich mit dem Schnitt der anderen (Par), Discord**
      Soll das noch kommen? **Empfehlung:** vorerst nein, bei 29 Sitzungen gibt es keinen brauchbaren Schnitt; Discord
      hängt daran. [Archiv](docs/todo-archiv.md#a63)
- [ ] **E31 · Benachrichtigungen per E-Mail, auch bei neuen Turnierrunden**
      Mailkanal bauen (es gibt kein Abmeldemodell) oder auf Web-Push setzen? **Empfehlung:** nur Web-Push, der Bereich
      „tournaments“ ist dort vorhanden.
- [ ] **E32 · Google Play**
      Ist der Play Store noch gewünscht? Die App wird über GitHub-Release und `/install` verteilt. **Empfehlung:**
      streichen, solange das reicht; dann entfällt auch der Play-Punkt in Abschnitt 4.
- [ ] **E33 · Alter Chessable-Zugang und Alt-Verschlüsselung**
      Darf der eine gesperrte Zugang im Alt-Format auf Prod gelöscht werden? **Empfehlung:** ja, danach
      `DecryptLegacyCbc` aus `EncryptionService` entfernen. Rotation mit Schlüssel-Kennung erst, wenn der Schlüssel
      gewechselt wird.
- [ ] **E34 · Spalte `AppUser.IsAdmin` ablösen**
      Soll sie nach dem Rollensystem noch weg? **Empfehlung:** nein, sie funktioniert, eine Migration brächte nur
      Risiko. [Archiv](docs/todo-archiv.md#a63)
- [ ] **E35 · Bot-Webhook: Port 9000 auf dem Host**
      So lassen oder Bot und RookHub über ein gemeinsames Docker-Netz verbinden? **Empfehlung:** so lassen, solange
      der Port nicht im Router freigegeben ist; Signatur und Zeitstempel sind Pflicht.
- [ ] **E36 · Bot: leere `CHANNEL_ID` (S2-005)**
      Soll sie den Daily-Post still abschalten? **Empfehlung:** ja, wie bei den anderen Kanälen; die README nennt sie
      noch als Pflicht.
- [ ] **E37 · Bot: `/kurs` zeigt nur 10 Bücher**
      Reicht das? Anonym sind nur öffentliche und Pool-Bücher sichtbar. **Empfehlung:** ja, einzelne Bücher bei Bedarf
      öffentlich setzen.
- [ ] **E38 · Spielerkarte: Hinweise und Prüftexte vom Server übersetzen (F3-011)**
      `LeagueAccountChecks.cs` liefert fertige deutsche Sätze. Übersetzen? **Empfehlung:** vorerst nicht; falls doch,
      Schlüssel plus Werte liefern.
- [ ] **E39 · Frühere Vorbereitungen: Namens-Zwilling**
      Soll bei genau einem FIDE-Spieler plus Zwilling ohne FIDE-ID der FIDE-Spieler gelten (`PrepHistoryService`)?
      **Empfehlung:** ja, dieselbe Regel wie in `PrepCardService`.
- [ ] **E40 · Frühere Vorbereitungen: „Vorbereitet am“**
      Lohnt ein eigenes Datumsfeld? Umbenennen und Aktualisieren setzen `Repertoire.UpdatedAt` neu. **Empfehlung:**
      nein, so lassen.
- [ ] **E41 · ClubHub: Telefonliste zum Mitnehmen**
      Soll es eine Liste mit Kontaktdaten Minderjähriger geben? **Empfehlung:** nur eine Druckansicht je Gruppe für
      die Leitung, keine CSV-Datei.
- [ ] **E42 · Link-Vorschau für `/maxims`, `/guess/{id}`, öffentliche Bücher**
      Werden diese Seiten geteilt? **Empfehlung:** nur `/guess/{id}` bauen (Partiekarte ohne Lösung).
- [ ] **E43 · Link-Vorschau: Schrift**
      Roboto oder Barlow statt DejaVu Sans? **Empfehlung:** nein, DejaVu ist lesbar und deckt alle Zeichen ab.
- [ ] **E44 · Analyseraum: externe Engines und Vergleichsmodus**
      Sollen sie im Raum wählbar sein? **Empfehlung:** nein, bis jemand danach fragt; als Grenze in der Doku führen.
- [ ] **E45 · Kacheln: wohin führt die Fläche**
      Passt es so: Kurse → Detailseite, Woodpecker „bereit“ → Übersicht, Favoriten → „Nochmal lösen“? **Empfehlung:**
      so lassen.
- [ ] **E46 · Lange Repertoire-Namen**
      Auf allen Breiten zweizeilig statt nur ab 2400 px (`repertoire-list.component.ts` Z. 339)? Der `title`
      erscheint unter der Kachelfläche nicht. **Empfehlung:** ja.
- [ ] **E47 · Lokales Modell: Zusatzlinien in der Fehler-Erklärung**
      Soll es eine längere Vorgabe samt Zusatzlinien bekommen? **Empfehlung:** nein, das kostet Engine-Zeit für
      schwächere Texte.
- [ ] **E48 · Grenzen der Passwort-Mails (R1-002) und „Kurs ruht“ (R3-003)**
      Passen 1 Mail je 2 Minuten, 5 am Tag, Warteschlange 64, und das Ruhen von Kursen ohne Zugang? **Empfehlung:** so
      lassen und schließen.
- [ ] **E49 · Endless beim Gerätewechsel (G3-002)**
      Soll ein ungesendeter lokaler Stand weiter vor dem Server gelten? **Empfehlung:** ja, sonst gehen offline
      gespielte Läufe verloren.
- [ ] **E50 · Endless: Stockfish-Tiefe**
      Nur noch in den Puzzle-Einstellungen? **Empfehlung:** so lassen, sie liegt unter „Feineinstellungen“.
- [ ] **E51 · Kalkulation ohne Netz**
      Wird das gebraucht? **Empfehlung:** nein, bis ein Nutzer danach fragt.
- [ ] **E52 · Kalkulation: PGN-Export des Baums**
      Reicht das Teilen über den Analyseraum (seit 1.103.0)? **Empfehlung:** ja, Export nur auf Wunsch.
- [ ] **E53 · Repertoire mit Chessable-Kurs ohne Zugangsdaten**
      Anlegen verbieten? **Empfehlung:** weiter erlauben, RepCheck kann es später füllen.
- [ ] **E54 · Errungenschaften für Puzzles**
      Sollen sie kommen? Serien richtiger Lösungen gibt es. **Empfehlung:** höchstens eine Tagesserie auf dem
      Dashboard, keine Abzeichen.
- [ ] **E55 · Logs nach 90 Tagen löschen**
      Heute wird nie gelöscht, auf `/` ist Platz knapp. **Empfehlung:** ja, 90 Tage. Ablauf: `docs/log-retention.md`.
- [ ] **E56 · Langsame Datenbankabfragen mitschreiben**
      Entschieden: Auf Prod wird seit 2026-12-24 alles über 2 s mitgeschrieben. Am **2026-12-31** auswerten, danach das
      Mitschreiben wieder abschalten.
- [ ] **E57 · Fünf beschädigte PDFs in der E-Book-Bibliothek reparieren**
      Ihre Übersetzung scheitert. **Empfehlung:** Kopien mit `qpdf` neu schreiben, prüfen, dann auf Prod tauschen.

## 4. Vom Betreiber selbst zu erledigen

Prod, Stacks, Konten und Rechtstexte. Claude macht davon nur, was ausdrücklich beauftragt ist.

_Nutzen hoch_

- [ ] **B1 · DataProtection-Schlüssel dauerhaft speichern**
      Auf Dev erledigt und getestet, auf Prod im Stack eingetragen. Wirkt dort mit dem nächsten neuen Container; bis
      dahin verfallen Passwort-Links, geteilte LeagueHub-Partien, Engine-Freigaben sowie E-Book- und Video-Ausweise bei
      jedem Neuanlegen. Nach dem nächsten Tag prüfen, dass `/keys` eingehängt ist, dann streichen.

_Nutzen mittel_

- [ ] **B2 · Hintergrundjobs auf Prod wieder einschalten**
      `BackgroundJobs.Paused` steht seit 2026-12-22 auf `true`. Solange ruhen u. a. der Nachtlauf des
      Turnierverzeichnisses und die automatische Kurs-Übersetzung (de/en).
- [ ] **B3 · Satelliten taggen**
      Ungetaggt sind schach-bot v2.84.5 (e08f842), piratechess (3 Commits nach v1.0.54) und der Crawler (2 nach
      v1.161.0). Mit dem Crawler-Tag kommt der niederländische Kalender zurück (33a7810, auf Prod seit 06.11. ohne
      Treffer): im nächsten Nachtlauf prüfen, ob Kind 19 frisch ist und
      Orte trägt. Explorer-Image neu bauen (läuft 14341b2, im Repo
      b38c572).
- [ ] **B4 · Web-Push: VAPID-Schlüssel eintragen**
      Schlüsselpaar erzeugen, `WEBPUSH_SUBJECT`, `WEBPUSH_PUBLIC_KEY`, `WEBPUSH_PRIVATE_KEY` in die `.env`, die drei
      `WebPush__`-Zeilen aus `compose.vpn.example` in den Stack, API neu anlegen. Der Code ist seit 0.264.0 fertig,
      ohne Schlüssel ist Push wirkungslos.
- [ ] **B5 · Log-Schema einspielen (`log-watcher/schema/apply.sh`)**
      Einmal gegen Elasticsearch, Prod und Dev teilen sich den Server. Behebt den falschen Level in Kibana (c471764:
      jede Warnung zählt auch als „Information“) und bringt `labels.MessageTemplate` (S2-012), den LogTags-Prozessor
      (284faeb) und das Heartbeat-Tag (S5-008). Wirkt nur für neue Dokumente und Indizes. Die Alarme sind nicht
      betroffen. [Archiv](docs/todo-archiv.md#a49)
- [ ] **B6 · log-watcher: Message-Templates für RookHub**
      In `/opt/stacks/log-watcher-schach/config.yaml` fehlt bei `rookhub-prod` und `rookhub-dev`
      `message_field: labels.MessageTemplate` (bei piratechess gesetzt). Neue Fehler und Top-Fehler bleiben dort leer.
      Zusammen mit dem Log-Schema erledigen.
- [ ] **B7 · Engine-Broker über `rookhub.org` freigeben**
      `https://rookhub.org/api/external-engine` und `/work` liefern 404: Die Host-Wache in NPMs
      `custom/server_proxy.conf` (Z. 9 und 25) lässt nur `*.oberschmid.homes` durch, die Anleitungen empfehlen aber
      `rookhub.org`. In beiden Wachen ergänzen, NPM neu laden; Probe: 401, nicht 301 oder 404.
- [ ] **B8 · NPM glaubt `X-Real-IP` aus allen privaten Netzen (A10-002)**
      In NPMs `custom/server_proxy.conf` `set_real_ip_from` auf `127.0.0.1` einschränken und den API-Port der
      Prod-Compose über `API_BIND` binden. Nicht einfach `127.0.0.1`: Bot, LeagueHub-nginx und ein NPM-Host nutzen
      `10.24.13.6:5001`. Hintergrund: `Middleware/ForwardedHeadersSetup.cs`.
- [ ] **B9 · gluetun-Control-Server mit API-Schlüssel**
      Der Code ist in piratechess und Crawler fertig. In `gluetun-auth.toml` `auth="apikey"` samt Schlüssel,
      `GLUETUN_APIKEY` in die `.env`, `Gluetun__ApiKey` an Crawler und piratechess durchreichen, dann gluetun,
      piratechess-api und Crawler gemeinsam neu starten (sonst bricht die Rotation). Zuerst Dev.
- [ ] **B10 · `App__KidHubBaseUrl` und `App__LeagueHubBaseUrl` setzen (R1-003)**
      Prod: KidHub fehlt, der Passwort-Link aus KidHub öffnet deshalb RookHub. Dev: beide fehlen. Zeilen aus den
      Vorlagen im Repo übernehmen, API neu anlegen.
- [ ] **B11 · Datenschutztexte freigeben (F3-002, S1-001, ClubHub)**
      Die mit „ENTWURF (Betreiber)“ oder „prüft der Betreiber“ markierten Abschnitte in `privacy.component.ts` lesen:
      KI-Empfänger, Discord-Protokolle, Turnierspieler ohne Konto, Stellung aus Bild. Dazu RepCheck (`PRIVACY.md`,
      `docs/privacy.md`) und mit dem Verein den ClubHub-Abschnitt (Kontakte, Anwesenheit, Fotos). Danach die Vermerke
      entfernen.
- [ ] **B12 · Fehler-Erklärungen neu schreiben lassen und lesen**
      `POST /api/admin/move-comparisons/2569/re-explain` (Vereinspartie 245, 25...Lc8; Prod, nur auf Zuruf). Prüfen:
      Motiv genannt, 26...Txc8 und 27...Kb8 widerlegt, keine falsche Stellungsbehauptung, unter 200 Wörtern.
- [ ] **B13 · chessmanager.com und Swiss Chess um Erlaubnis fragen**
      Kurze Mail; chessmanager hätte etwa 900 künftige Turniere aus 48 Ländern, behält sich automatisches Auslesen
      aber vor, swisschess.ch sperrt per robots.txt. Ohne Zusage nichts anbinden. vegaresults, tornelo und vesus
      lohnen kaum.
- [ ] **B22 · Laptop-Worker: neue `worker.py` kopieren**
      `~/claude/ebook-board-training/worker/worker.py` (überspringt seit 2026-12-24 entartete Rechtecke) auf den Laptop
      kopieren und den Worker neu starten.
- [ ] **B23 · Stoppfenster der API auf 30 s**
      In beiden Stacks beim Dienst `api` `stop_grace_period: 30s` eintragen. Die bekannten Wartezeiten summieren sich
      auf höchstens 8 s, Docker beendet nach 10 s hart (`docs/ops-haertung.md`).
- [ ] **B14 · Verschlüsselung mit Zweckbindung (A3-016)**
      Wird gebaut, sobald du auf Prod einen neuen Schlüssel setzen willst (`CODE_REVIEW_2026-09-29.md` §9c Punkt 5).
      Hängt mit dem alten Chessable-Zugang in Abschnitt 3 zusammen.

_Nutzen gering_

- [ ] **B15 · Alten Lichess-Engine-Dienst stoppen**
      `rookhub-engine-provider-sf19` läuft noch mit 1 + 4 Engines über Lichess, obwohl keine davon mehr in der
      Hintergrund-Liste steht. Stoppen, oder `ENGINE_BACKGROUND_COUNT=0`, falls du die Engine auf lichess.org selbst
      nutzt.
- [ ] **B16 · Zusammenfassungen: ungerade Zahl von Zaun-Zeilen melden (F2-018)**
      In `~/claude/formulare-bot/lib/check_summary_merged.py` als FEHLER melden, mit Sicherung und Test in `tests/`.
      Braucht dein Ja: kein Git-Repo, der minütliche Watcher benutzt die Datei sofort für Prod.
- [ ] **B17 · 2. Bundesliga West (tnr1221888) neu holen**
      Auf Prod einmal öffnen; fehlen die Runden, neu holen. Der Fix (27787d0) ist seit Crawler v0.938.1 drin.
- [ ] **B18 · Bot-Compose angleichen (S2-009)**
      Beim nächsten Anfassen `CHAT_DAILY_TOKEN_CAP` und die Vorgabe `CHANNEL_ID:-0` aus der `docker-compose.yml` des
      Repos übernehmen. Nicht dringend, die Vorgaben im Code greifen.
- [ ] **B19 · Ungarische Texte gegenlesen lassen**
      `prep.history.*` und `woodpecker.schedule/daily/overview` in `hu.json`, falls sich ein Muttersprachler findet.
      Kroatisch ist mit der Prüfung vom 2026-12-23 abgedeckt.
- [ ] **B20 · Google Play, nur bei Ja in Abschnitt 3**
      Entwicklerkonto (25 $, geschlossener Test mit 12 Personen über 14 Tage), Play App Signing beim ersten Upload und
      neuer Fingerabdruck in `assetlinks.json`, Eintrag mit Icon 512, Grafik 1024×500 und mindestens zwei
      Bildschirmfotos, Datenschutz-URL `https://rookhub.org/privacy`, Data-Safety-Formular. Texte und Bilder kann
      Claude vorbereiten.
- [ ] **B21 · Lc0-Provider neu bauen**
      Damit die Engine 24 Stunden geladen bleibt: `KEEP_ALIVE=86400` in die bestehende `.env`, Image neu bauen.

## 5. Erst beobachten oder messen

Erst die genannte Messung oder der genannte Anlass, dann entscheiden.

_Nutzen mittel_

- [ ] **M1 · Mehrdeutige Orte, Stufe 2: dominanter Haufen**
      Nach M13 auf Dev messen, welcher Anteil des größten Haufens trennt und ob er je der falsche Ort ist (Lima 13
      von 16, Kraków 1108 von 1109, Białystok, Kielce; Gegenbeispiel Münster). Für Peru und ähnliche Länder zusätzlich
      „Stadtzeile vor PLZ-Zeile“ prüfen (Barranco); daran hängen nur rund 20 künftige Turniere.
      [Archiv](docs/todo-archiv.md#a35)
- [ ] **M2 · Browser-Engine auf Stockfish 19**
      Vorerst bei 18.0.8 bleiben: In der Lite-Fassung 19.0.2 beendet `go depth 16` manche Suche nicht
      (nmrugg/stockfish.js Issue #124), und `StockfishService.getBestMove` sucht mit Tiefe 16. Nach der Behebung
      Stärke und Tempo gegen die 18er vergleichen, auch offline und auf Chromium 111 (Boox).
      [Einzelheiten](docs/todo-archiv.md#m2)
- [ ] **M3 · Punktepartie: Punkte für nicht gelistete Züge**
      `GuessScoring` gibt bis zu 2 Punkte, in ruhigen Stellungen auch für Patzer. Zuerst per Abfrage gegen
      `CandidatesJson` zählen, wie oft das vorkam; danach wohl höchstens „schlechter“ (0 Punkte).

- [ ] **M12 · Turniersuche Indien und Russland: Absagen auf Dev ansehen**
      Seit 1.201.0 wird die Suche an der 2000er-Grenze geteilt, damit läuft dort erstmals die Verschwunden-Erkennung. Auf
      Dev über zwei Nächte die Absagen für IND und RUS zählen und in der Logzeile „Trefferliste in … Abrufen geholt“
      prüfen, dass nichts mehr abgeschnitten ist (Deckel 32 Abrufe). [Einzelheiten](docs/todo-archiv.md#k2)
- [ ] **M13 · Mehrdeutige Orte, Stufe 1: messen und nachlaufen**
      Neue und neu verortete Turniere bekommen den Pin seit 1.201.0 von selbst, der Bestand nicht. Auf Dev
      `geocode-missing` ohne `force` laufen lassen und Pins vorher und nachher vergleichen, danach auf Prod (Schritt des
      Betreibers). [Einzelheiten](docs/todo-archiv.md#k3)
- [ ] **M14 · Crawler: VPN-Wechsel nachzählen**
      Der Fix (1 s Leerlaufzeit, eine Wiederholung) liegt im Crawler. Nach dem Crawler-Tag eine Woche „VPN rotation
      failed“ zählen; vorher scheiterten rund 5 % der Wechsel.

_Nutzen gering_

- [ ] **M15 · Fehler-Erklärungen nach dem Tag lesen**
      Der Prompt nennt seit 1.201.0 Abzugsangriffe und verlorene Figuren auch in der Widerlegung und ist länger. Ein,
      zwei neue Texte auf Prod lesen (falsche Behauptungen, Länge).
- [ ] **M16 · CSP: ein EPUB auf Dev öffnen**
      Die CSP hat seit 1.201.0 `base-uri`, `form-action` und `frame-ancestors`. Der EPUB-Leser arbeitet mit iframes und
      blob-Adressen: einmal ein echtes Buch auf Dev öffnen und die Konsole ansehen.
- [ ] **M4 · Übungen: Motiv „gefangene Figur“ (`trappedPiece`)**
      Regel entwerfen, Übereinstimmung mit dem Lichess-Thema an den Prod-Aufgaben messen, erst dann einbauen (echter
      Fall: Partie 224, 34.Lg5). `capturingDefender` (23 %), `advancedPawn` (55 %) und Ablenkung bleiben draußen;
      stille Einleitungszüge (9.e5!, Partie 221) sind eine bekannte Grenze.
- [ ] **M5 · Schwellen `BestMoveTry*` prüfen**
      Der Rechenaufwand passt zur Schätzung (im Mittel 1,29 tiefe Rechnungen). Einmal auszählen, wie oft aus den
      Zeilen `Kind` 4 am Ende ein Block im Text übrig bleibt, dann schließen.
- [ ] **M6 · zone.js 0.16 und TypeScript 7**
      zone.js 0.16 bei der nächsten Angular-Runde mitnehmen. TypeScript 7 erst, wenn Angular es unterstützt
      (`compiler-cli` 22.3.4 verlangt < 6.1).
- [ ] **M7 · Turnierverlauf: Spielerkarte sparen, wenn das Turnier importiert ist**
      Erst bei deutlich mehr Konten in denselben Turnieren (heute 10 Spieler, 330 Turniere). Punkte und Performance
      ließen sich aus `PlayerResults` rechnen, Platz nur ungefähr, Elo-Änderung nicht.
      [Archiv](docs/todo-archiv.md#a63)
- [ ] **M8 · Crawler: Mannschaftsnamen beim Spieler-Upsert**
      `TournamentCrawlJob.cs` Z. 444 vergleicht exakt. Eine Woche „Team not found“ und fast gleiche Namen je Turnier
      zählen; nur bei echten Treffern über `TeamNameMatching.FindTeam` führen, sonst streichen.
- [ ] **M9 · Spielort je Runde aus der Ausschreibungs-PDF**
      Vor jedem Bau etwa 100 der 2 737 Turniere mit mehreren Spielorten prüfen: Gibt es eine Ausschreibung, nennt
      sie den Ort je Runde? Unter etwa einem Drittel streichen. [Archiv](docs/todo-archiv.md#a48)
- [ ] **M10 · Partie rekonstruieren: Bestand nutzen, längere Lücken**
      Beides geparkt, kaum Nutzung (5 Rekonstruktionen). Meisterpartien aus `LibraryGames`/`OpeningLine` ergänzen,
      wenn jemand fremde Partien rekonstruiert; Suche von beiden Seiten als Hintergrund-Auftrag, wenn die heutige
      (zwölf Halbzüge, 4 s) an echten Partien scheitert.
- [ ] **M11 · ClubHub-Fotos in der Datenbank**
      Heute rund 5 MB. Erst ab etwa 1 GB auf Dateiablage umstellen (nächtlicher Dump).

## 6. Regelmäßig (Periodisch)

Nach jedem Durchgang das Datum nachtragen, Einzelheiten gehören in den Bericht.

_Nutzen hoch_

- **R1 · Logs prüfen**
  Zuletzt **2026-12-23** (davor 2026-09-25, 2026-09-15, 2026-08-26). Elasticsearch Prod, Fenster seit der letzten
  Prüfung: zuerst Errors, dann Warnungen nach Vorlage gruppiert (RookHub samt ClientLog, Crawler, piratechess, Bot).

_Nutzen mittel_

- **R2 · Unerwartete Chessable-Antworten aus RepCheck prüfen**
  Zuletzt **2026-12-23**, 0 neue (3 Abbrüche ohne Chessable-Login). Seit der letzten Prüfung nach
  `ChessableUnexpectedResponse`, `ChessableCrawlError`, `ExternalCourseUnexpectedResponse` und
  `VideoProviderUnexpectedResponse` suchen, dazu Admin-Nachrichten, die mit „[RepCheck]“ beginnen, und eine Stichprobe
  gespeicherter PGNs auf `@@`, `îîStart` und `<strong>` (Parserfehler melden sich nicht). Sperre: Tempo in RepCheck
  senken und Nutzer warnen. Harmlos: `checkChessableResponse` in RepCheck erweitern.
  [Einzelheiten](docs/todo-archiv.md#r2)
- **R3 · Übersetzungen prüfen (en/de/hr)**
  Zuletzt **2026-12-23** (109 Textfehler, behoben in 1.200.3; davor 2026-11-10, 2026-08-26). Nur die seither
  geänderten Texte lesen; Vollständigkeit und Platzhalter hält `i18n-parity.spec.ts` fest.
- **R4 · Code-Review**
  Zuletzt **2026-11-09** (Delta, `CODE_REVIEW_2026-11-09.md`; davor Vollreview 2026-09-29, 2026-08-25, 2026-08-10,
  2026-08-07). Seither rund 550 Commits, ein Delta-Review ist fällig, sobald du es willst. Fixes immer unabhängig
  gegenlesen lassen.
- **R5 · Security-Review**
  Zuletzt **2026-11-09** (im Delta-Review; davor 2026-09-29, 2026-08-10, 2026-07-18). Am 2026-12-23 für jetzt nicht
  gewählt.
- **R6 · Frameworks und Abhängigkeiten aktualisieren**
  Zuletzt **2026-08-09**. Verfügbar: Angular 22.3.4 (heute 22.1.1). Checkliste: `AngleSharp`, `Anthropic`, .NET-Pakete
  in drei Repos, Playwright, Frontend-Lock. Beim .NET-Sprung den SDK-Kanal in `test.yml` und `audit.yml` mitziehen.
  Große Sprünge stehen als eigene Punkte in 1, 2 und 5. Am 2026-12-23 für jetzt nicht gewählt.

_Nutzen gering_

- **R7 · Stockfish-Fassungen prüfen (vierteljährlich)**
  Zuletzt **2026-12-24**: `engine-provider` 19 (aktuell), Browser 18.0.8 (siehe Abschnitt 5), API-Image 16 (siehe
  Abschnitt 3). Abfragen: Releases von `official-stockfish/Stockfish` ohne `stockfish-dev-*`,
  `npm view stockfish version`. Beim Anheben `SF_VERSION` und `SF_SHA256` beide setzen. Vergleich über Elo, nicht über
  nps.
