# Spielerkarte geteilt + Spielervorbereitung (`shared/player-card/`, `features/prep/`, 0.636.0–0.639.0)

> Ausgelagert aus `src/frontend/CLAUDE.md` am 2026-10-11. Neue Doku zu diesem Bereich gehört HIERHER.


- `src/app/shared/player-card/`: player-card, opening-tree, tree-filter-bar, game-replay, online-accounts,
  account-checks, account-suggestions (Komponenten) und tree-filter, account-format, account-checks (Logik). LeagueHub
  bindet sie über `@rh/shared/player-card/…` ein; der Umzug (0.636.0) war ein reiner `git mv` mit Importpfaden.
- Daten über das Token `PLAYER_CARD_API` (`player-card-api.ts`); Vorgabe ist der `LeagueApiService`, die
  Spielervorbereitung stellt `PrepCardApi` bereit. `PlayerCard.key` ist der API-Schlüssel, wenn es nicht die FIDE-ID ist.
  Eingaben der Karte: `inline` (Teil einer Seite) und `note` (eigener Quellen-Hinweis); `tree-filter-bar` hat `unsure`.
- Partie nachspielen (1.241.1): Die Partie ersetzt die Karte und hat keine eigene Adresse. Mit `inline` legt `showGame` einen
  Verlaufseintrag mit derselben Adresse an (`history.state.rhCardGame` = Kennung), damit „Zurück“ im Browser zur Karte führt
  und „Vorwärts“ die Partie wieder zeigt; „Zurück zur Karte“ geht über `history.back()`. Beim Schließen steht die angeklickte
  Zeile wieder an ihrem Platz im Fenster und hat den Fokus (auch im Dialog von LeagueHub, der keinen Verlaufseintrag anlegt).
- Prep-Oberfläche: `/prep` (Suche, `?q=`) und `/prep/:id` (`prep.view`, `permissionGuard`). Die Spielerseite stellt
  `PrepCardApi` (als `PLAYER_CARD_API`) und `PrepLeagueApi` (als `LeagueApiService`, `useExisting`) bereit:
  `PrepLeagueApi` lenkt Übernehmen/Verwerfen/(i) der geteilten Bausteine `lh-account-suggestions`/`lh-account-checks`
  auf `/api/prep/*` und merkt sich in `checkNote`, warum eine (i)-Prüfung abgesagt wurde (409 `busy`, 503
  `rateLimited`) — den Grund zeigt der Abschnitt „Online-Konten suchen“ (`prep-accounts.component.ts`), denn der
  geteilte Baustein sagt nur „ließ sich gerade nicht laden“. Darunter „Eingetragene Konten“ mit Umstufen und Entfernen
  nach einer Rückfrage im Abschnitt (0.639.0); bei einem Ligaspieler nur ansehen. Geteilte Komponenten bleiben dafür
  unverändert.
- Frühere Vorbereitungen (0.995.0, `prep-search.component`): unter dem Suchfeld der Abschnitt `section.history` mit den
  eigenen „Prep: …"-Repertoires (`PrepApiService.history()` → `GET /api/prep/history`, Typ `PrepHistoryEntry`), einmal beim
  Öffnen geladen. Sichtbar nur, solange nicht gesucht wird (`showHistory`: Feld leer oder unter `PREP_MIN_QUERY` Zeichen) —
  beim Tippen weicht er sofort, nach dem Leeren steht er wieder da (ohne neuen Abruf). Zeile `ul.history-list > li`:
  `.main` (Name + Meta-Zeile `.rh-dots`: „Vorbereitet am …" `mediumDate`, eigene Farbe über `prep.trainingRepertoire.asWhite/
  asBlack`, dann Partien/Jahre/Elo wie beim Treffer) und daneben `a.rep` (Symbolknopf `library_books`,
  `/repertoires/<id>`, `appIconLabel` „Trainings-Repertoire zu … öffnen"). Mit `playerId` ist `.main` ein Link auf
  `/prep/<id>`; ohne ein `<button>`, der `searchFor` ruft: Suchfeld = `query`, Suche sofort (ohne Wartezeit), Meta-Zeile
  endet mit `.find` „Spieler suchen". Per Tastatur ausgelöst (`click` mit `detail` 0) geht der Fokus ins Suchfeld — der Knopf
  verschwindet mit der Liste; bei Maus/Finger nicht (am Handy klappte sonst die Tastatur auf). Leere Liste: kein Abschnitt.
  Ladefehler: Überschrift + `app-load-error`, „Wiederholen" ruft `loadHistory()` (nie still wie „es gibt keine", DESIGN
  5.10). Zustand in Signalen (`history`, `historyError`); Texte `prep.history.*` in en/de/hr/hu. Kommt die Seite mit
  `?q=` oder einer gemerkten Suche, stehen die Treffer da und die Liste erst nach dem Leeren des Felds.
- Gestaltung: `features/prep/prep-card.scss` lädt `leaguehub.scss` per `meta.load-css`, begrenzt auf
  `.prep-card-scope`, als nicht eingebundenes Style-Bündel `prep-card.css` (`angular.json`, `inject: false`), das die
  Spielerseite nachlädt — sonst sprengte die LeagueHub-Gestaltung das Komponenten-Budget. Klassen in Prep-Komponenten
  nicht wie LeagueHub-Klassen nennen (`.acc-list` gibt es dort schon → `prep-acc-list`). Am Handy (≤ 520 px) steht in
  der Prep-Karte die Eröffnung der letzten Partien unter dem Gegner (nur `prep-card.scss`).
- Trainingslinien (0.702.0): `training-lines.component` (Abschnitt „Trainingslinien", aufklappbar, lädt erst beim
  Öffnen) erscheint nur, wenn `PLAYER_CARD_API.trainingLines` existiert, jemand angemeldet ist und kein Teilen-Token
  gilt; deutsch wie die übrige Karte. `trainerParams` liefert den Gegner für den Trainer (`prep:<id>` + `all`/`twin`,
  Vorgabe `league:<fide>`); `LeagueApiService` hat dafür genau EINE Methode. Trainer: `?opponent=prep:<id>|league:<fide>
  &color=…` (+ Filter) holt alle Trainingslinien, sortiert danach statt zu mischen, nur Kapitel der Farbe; leer → einmal
  anderer Modus. Ohne den Parameter unverändert. Hilfen in `shared/player-card/training-lines.ts`.
- Chessable je Linie (0.885.0): `a.tl-chessable` hinter dem Kapitel, nur mit `chessableUrl` (neuer Tab, `rel="noopener"`),
  Text „Chessable · Stufe n" bzw. „Chessable", Titel mit „zuletzt trainiert …" (`chessableInfo` in `training-lines.ts`);
  `skippedAlternatives` > 0 → Zeile `.tl-skipped` über der Liste. Texte `prep.trainingRepertoire.chessable*` /
  `skippedAlternatives` (en/de/hr/hu).
- „Show me lines to train" (0.706.0): Knopf `button.tl-create` im Abschnitt (i18n `prep.trainingRepertoire.*` in
  en/de/hr/hu; in LeagueHub ohne gesetzte Sprache die deutschen Texte aus der Komponente), Rückfrage über
  `ConfirmService` (nennt den Namen, sagt „gleichnamiges wird ersetzt"), dann zur neuen Seite `/repertoires/{id}
  ?trainColor=w|b` (LeagueHub per `jumpToRookHub`). Das Repertoire trägt die Farbe selbst (`color`);
  `repertoire-detail` nimmt mit `?trainColor=` dann nur alte Kapitelfarben zurück. Trägt es sie nicht, setzt
  der Parameter einmal die Trainingsfarbe ALLER Kapitel (nur eigenes Repertoire) — die Auto-Erkennung könnte sonst kippen. Danach
  verschwindet der Parameter aus der Adresse.
  Die Liste zeigt nicht voll getroffene Linien als „bis 5…a6 dabei" + „Anfang p %".
- Alle markierten (0.709.0): Vorgabe der Karte ist `repertoire = null` (alle markierten); oben der Farbumschalter „Ich
  habe Weiß / Schwarz" (`.tl-color`), daneben das Menü `.tl-rep` mit „Alle markierten" + den einzelnen Repertoires
  (gemerkt in `lh-training-lines` = `{ repertoire, color }`). Jede Linie zeigt „Repertoire · Kapitel"; „Trainieren"
  springt in den Trainer von `line.repertoireId`. „Alle in dieser Reihenfolge trainieren" (`.tl-all`) nur bei
  Einzelwahl, sonst der Hinweis `.tl-all-hint` auf „Trainings-Repertoire anlegen". Eigene Kapitelfarben gehen je
  Repertoire mit (beim ersten Laden über alle markierten einmal nachgeladen, weil die Ids erst dann bekannt sind).
- Linienzahl (Wunsch 2026-11-25, „einstellbar wieviel lines man bekommt"): in `.tl-pick` hinter dem Repertoire-Menü das
  Auswahlfeld `select.tl-take` „Linien" mit 10 / 25 / 50 / 100 / 250 / Alle (`TRAINING_LINES_STEPS`, „Alle" =
  `TRAINING_LINES_ALL` = 5000, die Obergrenze des Servers), Vorgabe 50. Je Gerät gemerkt in `lh-training-lines-take`
  (`device`); geht als `take` an die Abfrage UND an „Trainings-Repertoire anlegen" (Hinweis „bis zu n"). Unter der Liste
  steht bei `more` > 0 neben „… und n weitere Linien" der Knopf `.tl-more-btn` zur nächsten Stufe („100 Linien zeigen",
  reicht sie für alle: „Alle n zeigen"). Gilt in LeagueHub und Spielervorbereitung (geteilte Komponente).
- Schätzung (0.715.0): Kopfzeile `.tl-estimate` („Von Huber nur 3 passende Partien — Lücken mit Lichess-Partien der Stufe
  … geschätzt", ohne Partien bzw. bei vielen andere Fassung), `.tl-incomplete` bei `explorerIncomplete`; je Linie
  `.tl-tag` „geschätzt" (nur Lichess) bzw. „ab 2…d5 geschätzt (Lichess …)" (`plyLabel` aus `lichessFrom`) oder
  „Schätzung unvollständig" (`pending`). Linien ohne Quelle zeigen weiter die Auffüll-Anzeige. Texte
  `prep.trainingRepertoire.*` (en/de/hr/hu, in LeagueHub die deutschen aus der Komponente).
- Widerspruch (0.715.1): `source = deviates` → `.tl-deviates` „weicht ab: er spielt hier {{move}} ({{n}} Partie/n)"
  (`deviationLabel` setzt seinen Zug an `deviationPly` ein) und „≈ p %" (Schätzung ab dort).
- Anlegen (0.718.0): erst ohne `replace`; nur bei 409 `exists` die Rückfrage („Es gibt schon ein Repertoire … ersetzen?",
  Knöpfe „Ersetzen"/common.cancel — `ConfirmService.ask(text, params, { confirm, cancel })`), dann mit `replace: true`.
- Trainer mit `?opponent=` (0.718.0): `?line=` ist der EINSTIEG (`opponentStart`) — die Linie sofort, die Reihung im
  Hintergrund (`loadOpponentOrder(false)` → `extendOpponentQueue`), danach die Linien nach ihr; ohne Fälligkeit und ohne
  Modus-Wechsel (`opponentLines`); Ende `DONE` mit „Alle {{n}} Linien gegen diesen Gegner durch" (`opponentTotal`),
  „Von vorn" (`restart`, ganze Reihung) und „Zurück zur Spielerkarte" (`history.back()`). Ohne `?opponent=` unverändert.
- Gespeicherter Gegner (0.894.0): ohne `?opponent=` nimmt der Trainer den Gegner des Repertoires aus
  `GET /api/repertoires/{id}` (`RepertoireTrainingService.getRepertoireMeta` → `{ name, opponent }`, im `forkJoin` mit PGN und
  Zuständen, Ausfall = kein Gegner, nie Offline-Kopie) — `useStoredOpponent` setzt `opponent`, `opponentName`, `opponentColor`
  (falls nicht in der Adresse) und `opponentParams` (`TRAINER_PASS_THROUGH`). Damit Gegner-Zeile und Reihenfolge auch von
  Detailseite, Liste und Dashboard. Die Adresse geht immer vor. Nach dem Anlegen führt die Karte weiter auf die Detailseite.
- Gespeicherter Gegner ist seit 0.999.3 eine EIGENE Sitzungsart (`storedOpponentSession` = `opponentStored` und Gegner
  gesetzt; die Sitzung mit `?opponent=` in der Adresse bleibt, was sie war): Abfragen bringt nur fällige + nie trainierte
  Linien (`storedOpponentQueue` → `storedOpponentLines` mit `isStateDueOrUntrained`), Lernen alle; die
  Reihenfolge-Einstellung gilt (`ordered` gibt `orderLines` den Rang des Gegners mit, Knopf sichtbar, sechster Wert
  `opponent`); kommt die Reihung nach, schreibt `continueQueue` die Warteschlange fort (die laufende Linie bleibt).
  Leerzustand mit „Alle Linien üben" (`practiceAll`, nur in der Sitzung), Abschluss `opponentDueDone` bzw. `opponentDone`;
  Hinweis-Getter `opponentNotice` (`opponentOrder` / `opponentPrepTies` / `opponentPrep` / `opponentFailed`). Ganze Regel
  mit Tabelle: `docs/api/repertoires.md`, „Trainer gegen den gespeicherten Gegner …". Specs:
  `repertoire-trainer.component.prep.spec.ts` (+ `.prep.dom.spec.ts`), reine Funktionen in
  `repertoire-trainer-queue.util.spec.ts`.
- Unvollständige Schätzung (0.725.1): `.tl-incomplete` „Schätzung unvollständig — {{n}} Stellungen offen" (`explorerPending`)
  mit `.tl-continue` „Weiter rechnen" (dieselbe Abfrage); automatisch nach 3 s, höchstens 3 Runden
  (`AutoContinueMs`/`AutoContinueRounds`, Wecker außerhalb der Zone, damit `whenStable` nicht wartet; Wahl/Öffnen setzt
  die Runden zurück).
- Seit 0.725.2 ersetzt das Nachfragen die automatischen Runden: solange `explorerRunning`, alle 3 s dieselbe Abfrage
  (`PollMs`, ohne Rundenlimit), `.tl-running` „Schätzung läuft — noch N von M Stellungen" mit `progress.tl-progress`
  (M = `pendingStart`); `.tl-continue` nur noch als Rückfall bei `explorerIncomplete` ohne Lauf.
- Farbe aus Sicht des Gegners (0.733.1): der Umschalter `.tl-color` heißt „Gegner hat Weiß → ich spiele Schwarz" /
  „Gegner hat Schwarz → ich spiele Weiß" (i18n `heHasWhite`/`heHasBlack`, Gruppe `whoHasWhich`; „Gegner hat Weiß" zuerst),
  intern bleibt `color` = MEINE Farbe. Eingabe `opponentColor` ('w'|'s' = SEINE Farbe): `player-card` reicht `color()` nur
  durch, wenn ein Brett bekannt ist (`open(fide, color, board, …)` aus `fixture-view`/`round-lineups`; Vereinspartien
  geben eine Farbe ohne Brett = kein Zusammenhang); Vorgabe meine Farbe = das Gegenteil (`wanted()`), sonst wählt der
  Server. `lh-training-lines` merkt nur noch `{ repertoire }` — eine gemerkte Farbe des letzten Gegners wäre still falsch.
  Hat die Begegnungsfarbe keine markierten Linien (`colors` ohne sie), zeigt `.tl-other` „Für Schwarz hast du keine
  markierten Linien — gezeigt werden deine Linien mit Weiß". Knopf und Ersetzen-Rückfrage nennen die Farbe
  (`{{side}}` = `asWhite`/`asBlack`, „ich mit Schwarz"; Parameter NICHT `as` nennen — Schlüsselwort im Template).
- Abweichungen trainieren (0.892.0, Wunsch 07.11.: „mach dafür einen 2. knopf — trainiere abweichungen"): `lh-training-lines`
  lädt nach den Trainingslinien still `PlayerCardApi.deviations` (Prep: `PrepApiService.deviations`, LeagueHub:
  `LeagueApiService.deviations`, `GET …/deviations`, dieselbe Auswahl) und zeigt in `.tl-actions` „Abweichungen trainieren (N)"
  (`.tl-deviations`, nur bei `total > 0`) plus aufklappbare Liste `.tl-dev-list` („5…Sc6 statt 5…a6 — 7× gespielt",
  `deviationText`). Klick → `/repertoires/deviations?deviations=<opponent>&color=&repertoire=&name=` + Filter (LeagueHub per
  `jumpToRookHub`). Die Seite `features/repertoire/deviations/` ist bewusst EIGEN statt ein Modus des Repertoire-Trainers: die
  Abweichungen gehören zu keinem einzelnen Repertoire (alle markierten), ab der Abweichung gibt es keine Linie zum Abfragen
  (die Engine urteilt), und am Ende steht Maia. Wiederverwendet: `PuzzleBoardComponent`, `AnalysisEngineService` (Urteil
  `DeviationJudge`: Stellung vor der Antwort MultiPV 3 bis Tiefe 16 schon während des Überlegens, Stellung danach Tiefe 12
  ≤ 1,5 s; gut = höchstens Schwelle cp schlechter, Vorgabe 30, wählbar 10/30/50/100, `rookhub_deviation_threshold`; Tiefe der
  Engine danach zurück), Nachbetrachtung (`TrainerReviewEngine`) und die Partien-Anzeige des Trainers. Ablauf
  `DeviationSession`: Farbe aus der Antwort (`start(…, d.color)`, nicht aus der Adresse; Karte gibt `chapterColors` mit),
  PATH (Weg zur Abweichung, meine Züge abgefragt per Stellungsvergleich, „Auf dem Weg … kommt hier …"; „Im Repertoire
  stattdessen: …" erst nach dem Abweichungszug) → OPP → ASK („Hier spielt
  Maras 4…h6 (7×) — das steht nicht in deinem Repertoire") → JUDGING → GOOD/BAD (Nochmal, Lösung zeigen) → seine Fortsetzung
  aus `positions` (häufigste weiter, weitere Gegnerzüge als eigene Linien direkt dahinter, ohne Abfrage aufgestellt) oder END:
  „Gegen Maia weiterspielen (2200)" = `/analysis?fen=<Schluss>&orientation=&maia=<Elo>` im neuen Tab (Analysebrett:
  `?maia=` öffnet die Maia-Karte mit der nächsten Stufe `nearestMaiaElo`, nicht gespeichert); Durchklicken + Engine wie im
  Trainer. Kein SR (Abweichungen sind keine Repertoire-Karten).
- Partien des Gegners zur Stellung (0.892.0, Wunsch 07.11.: „rechts eine meldung ab wann ich von gespielten partien abgewichen
  bin"): Trainer mit `?opponent=` holt `training-lines` mit `positions=true` (einmal), der Abweichungs-Trainer hat `positions`
  in seiner Antwort. `shared/player-card/opponent-positions.ts` (`opponentNote`, Schlüssel = erste drei FEN-Felder) +
  `features/repertoire/opponent-note.util.ts` (Text): „In den Partien von Maras: 14× erreicht (zuletzt 2024)" + „er spielte hier
  1…e5 9×, 1…c5 5×"; ab dem ersten Halbzug ohne seine Partien `.opponent-note.left` „Ab 2.Sf3 keine Partien von Maras mehr — ab
  hier geschätzt (Lichess …)" bzw. „… nur dein Repertoire" (Abweichungs-Trainer: „… urteilt nur die Engine"), bleibt bis zum
  Linienende. Name kommt als `?name=` von der Karte (Nachname).
