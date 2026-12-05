# Computer-Linien + Pfeil für den besten Zug (0.521.0)

> Ausgelagert aus `src/frontend/CLAUDE.md` am 2026-10-11. Neue Doku zu diesem Bereich gehört HIERHER.


Seit 0.745.0 (Wunsch 2026-10-10) standardmäßig AN, ebenso die Ansicht „Beide" (Stockfish + Lc0), wo es eine zweite Analyse gibt:
gemerkt wird nur noch ein ausdrückliches Aus (`'0'` bzw. `'primary'`/`'alt'`). Im Fehler-Training bleiben Linien und Pfeil weg.

Zwei Schalter in der Kopfzeile des Rückblicks (`game-review.component.ts`), je Gerät gemerkt
(`rookhub_game_lines`, `rookhub_game_arrow`, localStorage): die KANDIDATEN der eigenen Partie-Analyse für die
Stellung auf dem Brett (bis zu fünf, Bewertung in Weiß-Sicht, Variante in SAN — `computer-lines.util.ts`,
`uciLineToSan` + `normalizeCastlingUci` aus features/analysis, höchstens `COMPUTER_LINE_PLIES` 10; der gespielte
Zug ist hinterlegt) und ein grüner Pfeil für den besten Zug. Keine Engine im Browser — nur `GET …/evals`.
- Der Pfeil geht als Ausgabe `arrowsChange` an die Seite, die ihn über `[arrows]` auf IHR Brett legt
  (`ChessBoardComponent.arrows` → Chessground `setAutoShapes`; selbst gezogene Rechtsklick-Pfeile bleiben).
- **Im Fehler-Training aus** (`[engineHidden]="!!training()"`): Linien und Pfeil verrieten die Lösung; auch die
  Schalter verschwinden.
- Die Endstellung und nicht gerechnete Stellungen haben keine Linien (die Analyse rechnet nur Stellungen, in
  denen noch gezogen wird). Analysen von vor 0.521.0 haben keine Varianten → je Kandidat nur der Zug.
- Beschriftung seit 0.522.0 mit eigenen Keys `games.review.lines` / `games.review.arrow` (vorher geliehen, weil die
  Sprachdateien beim Bau nicht lesbar waren).

**Buchzüge** (0.522.0): Klasse `book` (📖, `#a88865`, zwischen Good und Inaccuracy wie bei chess.com) für die Halbzüge
aus `GameEvals.bookPlies` — Züge aus den für die Erweiterung markierten Repertoires DES BETRACHTERS (Server rechnet,
anonym leer). Das Etikett schlägt jede andere Klasse; `base` und Genauigkeit bleiben (ein schwacher Repertoirezug kostet
weiter Genauigkeit), in der Kurve kein Punkt, im Fehler-Trainer keine Aufgabe. Erklärung am Abzeichen: `games.review.bookHint`.
Seit 0.978.0 trägt dasselbe Etikett die Ungenauigkeit an einem **Meister-Buchzug** (`GameEvals.masterBookPlies`, für jeden
Betrachter; Erklärung `games.review.masterBookHint`) — siehe `docs/frontend/partie-rueckblick.md`.

## Klickbare Engine-Linien (1.107.0, Wunsch 2026-12-05)

Jeder Zug einer Engine-Linie auf der Partieseite (`/games/:id`, `/g/:token`, `/club-games/:id`) ist anklickbar: die
Computer-Linien der Auswertung (Stockfish-, Lc0- und Tiefe-Analyse-Block, bis zu fünf Linien), die Linien der Live-Engine-Leiste
und die Züge der Fehler-Erklärung („Warum war das ein Fehler?"); dazu die Engine-Linien am Seitenbrett der Zusammenfassung.
- **Baustein** `features/games/engine-line.component.ts` (`app-engine-line`, Eingaben `fen`, `san`, `active`; Ausgabe `picked`)
  über `engine-line.util.ts` (`clickableLine` — zerlegt mit demselben `readSequence` wie die klickbaren Züge der Erklärung im
  Zugvergleich, 0.915.0; `activeAt`, `numberedMoves`). Die Erklärung im Rückblick nutzt `explanationParts` ab der Stellung VOR
  dem erklärten Zug.
- **Zustand** in der `LiveEngineSession` (wie eigene Züge): `load(base, moves, at, { source: 'engine', branchBack })`,
  `extend` (Linie der Live-Leiste an die Stellung auf dem Brett hängen), `goTo`, `activeLine` (Kennung + Zeiger für die
  Markierung), `branchBack` (1 = Abzweig vor dem Partiezug, für „+“ und Analyseraum). Nichts wird gespeichert, der Partie-
  Zugbaum bleibt unberührt.
- **Steuerung** in `GameEngineController.showEngineLine`/`backToGame`: Ist die Live-Engine aus, trägt eine ANGEHALTENE Sitzung die
  Linie (`lineOnly`, keine Engine startet, keine Live-Leiste, Live-Knopf aus — `liveOn`). Blättern in der Partie, Esc oder
  „Zurück zur Partie“ beenden sie; Live-Knopf oder ein eigener Zug auf dem Brett schalten die Engine zu, die Linie bleibt.
- **Seite**: Zeile „Variante: Engine-Linie“ unter dem Brett (`.engine-line-bar`), ◀ ▶ ⏮ ⏭ / ← → / Tipp aufs Brett laufen
  durch die Linie, Esc (auch in einer eigenen Variante) zurück an den Partiezug. Die Linien der Auswertung bleiben bei einer
  Engine-Linie stehen (`offGame` nur bei eigenen Zügen), der gezeigte Zug ist dort hervorgehoben.
- Seitenbrett der Zusammenfassung: Klick hängt die Linie an die Stellung auf dem Brett (Variante bzw. ihre gezeigten Züge),
  Esc verlässt die Variante (nicht im Blatt — dort schließt Esc das Blatt).

