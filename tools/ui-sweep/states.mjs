// Zustände NACH einer Bedienung: Menüs, Dialoge, Reiter, Formularfehler, Brett nach einem Zug …
//
// Der Routen-Katalog (routes.mjs) fotografiert jede Seite so, wie sie nach dem Laden aussieht. Ein Zustand hier hängt an
// einer Katalog-Route (`of` = deren Id, siehe `node sweep.mjs --list`), lädt dieselbe Adresse, führt `steps` aus und
// fotografiert dann — als eigene Aufnahme mit der Id `<Route>--<name>` (Bericht, Vergleich, --route-Filter wie gewohnt).
//
//   of     — Id der Katalog-Route
//   name   — kurzer Name des Zustands (Teil der Bild-Datei)
//   auth   — nur diese Rollen (Vorgabe: die der Route). Zustände, die etwas SCHREIBEN würden, gibt es hier nicht —
//            Dialoge werden geöffnet, nie bestätigt; Formulare werden nie abgeschickt, außer sie scheitern absichtlich
//            (falsches Kennwort).
//            Sicherheitsnetz: solange ein Zustand läuft, beantwortet das Werkzeug JEDE schreibende API-Anfrage
//            (POST/PUT/PATCH/DELETE außer /api/auth/*) selbst mit 200 „{}" — sie erreicht den Server nicht. „Aufgeben",
//            ein Zug angemeldet auf dem Analysebrett oder der Endlos-Start verändern so keine Testdaten.
//   steps  — der Reihe nach:
//              { click: sel }           erstes passendes Element anklicken
//              { clickIf: sel }         dito, aber nur wenn sichtbar (z. B. Spielweise-Dialog, der nur beim ersten Mal kommt)
//              { select: sel, value }   Auswahlliste (natives <select>)
//              { fill: sel, text }      Feld füllen
//              { press: key }           Taste (z. B. 'Escape', 'Enter'); mit sel: auf diesem Element
//              { hover: sel }
//              { blur: sel }            Fokus weg (Pflichtfeld-Fehler erscheinen erst danach)
//              { waitFor: sel }         warten, bis sichtbar (höchstens 8 s)
//              { wait: ms }
//              { canvasTap: sel, until: sel }  Gezeichnetes auf einer Zeichenfläche antippen (Karten-Pin), bis `until` da ist
//              { move: 'e2e4', board?: sel }  Zug auf dem Brett (chessground: Klick Feld → Feld, Ausrichtung beachtet)
//            Selektoren sind Playwright-Selektoren (CSS, `:has-text("…")`, `>> nth=1` …).
//   expect — Selektor, der danach sichtbar sein muss; fehlt er, steht „Zustand nicht erreicht" im Bericht (die Aufnahme
//            gibt es trotzdem — sie zeigt, was stattdessen da ist).
//   fresh  — ohne vorbelegte Spielweise (sweep.mjs legt sonst „Einfachmodus" in den Speicher, damit der Dialog nicht
//            jede Puzzle-/Kursaufnahme verdeckt) — nur für den Zustand, der genau diesen Dialog zeigt.
//   once   — schreibende Adressen (RegExp auf den Pfad), die EINMAL je Rolle/Sprache wirklich zum Server gehen; die
//            Antwort (auch ein Fehler) wird für alle übrigen Varianten wiedergegeben. Für die gewollt scheiternde
//            Anmeldung: 20 echte Fehlversuche liefen sonst in die Anmelde-Drossel (429) statt in „Kennwort falsch".
//   mock   — gestellte LESE-Antworten (nur GET, nur in diesem Zustand), für Zustände, die Dev-Daten nicht hergeben (ein
//            laufender Aktualisieren-Lauf …): [{ path: RegExp auf den Pfad, body }] antwortet mit `body` als JSON, ohne
//            den Server; [{ path, patch: json => json }] holt die echte Antwort und gibt die geänderte Kopie weiter
//            (Antwort ≠ 200 bleibt unverändert). Gestellte Antworten tragen `x-ui-sweep: mock`. Mit `method: 'POST'` + `body`
//            auch eine schreibende Anfrage, deren Antwort die Seite auswertet (sonst käme nur der gesendete Körper zurück).
//            [{ path, status: 504 }] stellt einen Ausfall; die Fehlerzeile dazu gehört in `expectedFailures` des Zustands.
//   storage — Vorrat im localStorage { schlüssel: text }, bevor die Seite lädt (heruntergeladenes Repertoire …).
//   main   — Hauptsache für die Falz-Prüfung (Vorgabe: keine; Zustände sind von der Falz-Prüfung ausgenommen).
//
// Ein Schritt, der scheitert (Selektor fehlt), bricht die Schritte ab; die Aufnahme zeigt den Stand bis dahin.

const MENU = '.cdk-overlay-pane .mat-mdc-menu-panel';
const DIALOG = 'mat-dialog-container';
/** Inhalt IM Dialog: der Titel der Dialog-Komponente (`comp` = deren Selektor) — nicht nur der leere Rahmen. */
const dlg = (comp, inner = ':is([mat-dialog-title], .dialog-title)') => `${DIALOG} ${comp} ${inner}`;
/** Menüpunkt eines offenen Menüs über sein Symbol (sprachunabhängig). */
const menuItem = icon => `.mat-mdc-menu-panel button.mat-mdc-menu-item:has(mat-icon:text-is("${icon}"))`;

// Spielweise-Dialog (Trainings-/Einfachmodus): sweep.mjs belegt die Wahl vor; falls ein Bereich trotzdem fragt
// (eigene Wahl je Kurs/Wochenpost), vor den eigentlichen Schritten wegklicken (Einfachmodus: schreibt nur localStorage).
const EASY = { clickIf: '.solve-mode-panel .sm-choices > .sm-choice:nth-child(2)' };
/** Nach dem Aufgeben spielt die Lösung mit 0,9 s je Zug ab — bis zur Endstellung warten, sonst zeigt das Bild irgendeinen Zug. */
const SOLUTION_PLAYED = { wait: 7000 };
/** Aus der Grundstellung bis zur offenen Umwandlung (hxg8) — Eckspalte, dort ist ein Versatz am größten. */
const promotionMoves = board => ['h2h4', 'g7g5', 'h4g5', 'h7h6', 'g5h6', 'b8c6', 'h6h7', 'c6b8', 'h7g8'].map(move => ({ move, board }));
const PROMOTION_PGN = '[White "A"]\n[Black "B"]\n[Result "*"]\n\n1. h4 g5 2. hxg5 h6 3. gxh6 Nc6 4. h7 Nb8 *';
/** Buchaufgabe mit Umwandlung am Zug (gestellte Antwort). */
const promotionPuzzle = p => ({ ...p, fen: 'k7/7P/8/8/8/8/8/K7 w - - 0 1', moves: 'h7h8q' });
/** Gemerkte Spielweise aus dem Profil nehmen (seit 1.015.1 im Konto): sonst fragt der Dialog angemeldet nie wieder. */
const NO_SOLVE_MODES = [{ path: /^\/api\/profile$/, patch: p => ({ ...p, solveModes: {} }) }];
const SOLVE_MODE = '.cdk-overlay-pane.solve-mode-panel mat-dialog-container .sm-choices';
const LOGGED_IN = ['user', 'admin'];
// LeagueHub: nur Konten mit Vereinszugang (die anderen sehen die Sperrseite); ClubHub: Admin + Trainer der Gruppe.
const LEAGUE = ['user', 'admin'];
const CLUB = ['admin', 'trainer'];

/**
 * Text einer Partie-Zusammenfassung für die analysierte Partie des normalen Kontos (Sweep-Partie 1.e4 e5 2.Sf3 Sc6 3.Lc4 …,
 * seed-user.mjs): „Die Partie“ als LETZTER Abschnitt (sonst hängt die Seite die Zugliste noch einmal an), Partiezüge in
 * Absätzen (am Handy je ein Brett im Fließtext), ein Diagramm. seed-user.mjs liefert ihn ab,
 * sobald Dev die Analyse für bereit hält; bis dahin stellt der Zustand games-analyzed-summary--mit-text ihn selbst.
 */
export const SUMMARY_MD = `## Zusammenfassung

- Zentrum mit c3/d4, dann der Springer nach d5.
- Die offene g-Linie trug den Angriff.

## Die Partie

Italienisch mit 1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. c3 d6 5. d4 — Weiß baut das Zentrum auf, nach 6. cxd4 Bb4+ 7. Nc3 deckt der Springer.

Mit 9. Nd5! Nxd5 10. exd5 Bxf3 11. gxf3 öffnet Weiß die g-Linie und nimmt dafür einen Doppelbauern in Kauf.

\`\`\`diagram
ply: 21
caption: Nach **11. gxf3** — die g-Linie ist offen.
\`\`\`

Der Durchbruch 18. f5 Qd2 19. fxg6 fxg6 20. Bxg6 entscheidet: nach 22. Qxg5+ hxg5 23. Bxc6 hat Weiß zwei Bauern mehr.
`;

/** Antwort von POST /api/deep-analysis (DeepAnalysisDto): zwei fertige Aufträge, damit der Dialog nicht weiter abfragt. */
const deepJob = (id, engineId, targetDepth, resultJson) => ({ id, fen: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1',
  title: null, engineId, targetDepth, multiPv: 3, status: 'done', reachedDepth: targetDepth, resultJson: JSON.stringify(resultJson),
  secondsSpent: 90, lastError: null, createdAt: '2026-12-01T10:00:00Z', updatedAt: '2026-12-01T10:02:00Z', lastRunAt: null,
  finishedAt: '2026-12-01T10:02:00Z' });
const DEEP_ANALYSIS = { stockfishDepth: 40, lc0Nodes: 500000,
  stockfish: deepJob(1, 'sf', 40, { depth: 40, pvs: [{ moves: ['e7e5', 'g1f3', 'b8c6'], cp: 28 }, { moves: ['c7c5', 'g1f3'], cp: 34 }] }),
  lc0: deepJob(2, 'lc0', 20, { depth: 20, nodes: 500000, pvs: [{ moves: ['e7e5', 'g1f3'], cp: 25 }, { moves: ['e7e6', 'd2d4'], cp: 31 }] }) };

/** Ligatabelle mit offener Saison (LeagueStandingsView) für Ansichten, die noch keine `standings` tragen. */
const fcRow = (team, rank, mp, bp, dist, exp, lo, hi) => ({ team, rank, played: 5, won: 5 - rank, drawn: 1, lost: rank - 1, mp, bp,
  fc: { dist, exp, mode: rank, lo, hi, mp: mp * 1.8, bp: bp * 1.8 } });
const STANDINGS = { after: 5, final: false, runs: 20000, model: { adv: 21.7, a: -0.13, b: 0.29, c: -1.39, games: 16701 }, rows: [
  fcRow('Testdorf 1', 1, 9, 26.5, [0.62, 0.3, 0.08, 0], 1.46, 1, 2), fcRow('Testdorf 2', 2, 6, 21, [0.2, 0.4, 0.3, 0.1], 2.3, 1, 3),
  fcRow('Musterstadt', 3, 3, 17, [0.1, 0.2, 0.4, 0.3], 2.9, 2, 4), fcRow('Beispielheim', 4, 1, 15.5, [0.08, 0.1, 0.22, 0.6], 3.34, 3, 4)] };
const LEAGUE_STANDINGS = [
  { path: /^\/api\/league\/\d+$/, patch: l => ({ ...l, standings: l.standings ?? STANDINGS }) },
  { path: /^\/api\/league\/club\/overview$/, patch: o => ({ ...o, leagues: o.leagues.map(l => ({ ...l, standings: l.standings ?? STANDINGS })) }) },
];

/** Woodpecker-Training in einem gestellten Stand (GET /api/woodpecker) — „Pause“ und „bereit“ kommen auf Dev nur alle paar Wochen vor. */
const woodpecker = status => [{ path: /^\/api\/woodpecker$/, body: [{ id: 1, name: 'Mate in 2: Train Your Creativity', createdAt: '2026-11-01T08:00:00Z',
  completedAt: null, archivedAt: null, books: [{ bookId: 1, displayName: 'Mate in 2: Train Your Creativity', puzzleCount: 200 }], mode: 'fixed',
  nextTargetDays: 14, setSize: 200, availableCount: 200, currentCycle: 1, maxCycles: 7, status, nextCycleAt: '2026-12-05T08:00:00Z',
  todayAttempted: 0, cycles: [{ number: 1, targetDays: 28, startedAt: '2026-11-01T08:00:00Z', deadline: '2026-11-29T08:00:00Z',
    finishedAt: '2026-11-28T18:00:00Z', attempted: 200, solved: 171, timeSeconds: 14400, hinted: 6, solvedWithHint: 4 }] }] }];

/** Laufender Zyklus, dessen Frist um ist: die Übersicht fragt von selbst „verlängern oder abschließen?“. */
const woodpeckerDue = woodpecker('solving').map(m => ({ ...m, body: m.body.map(p => ({ ...p, mode: 'collect', deadlinePassed: true, suggestedExtensionDays: 6,
  nextCycleAt: null, cycles: p.cycles.map(c => ({ ...c, finishedAt: null, attempted: 140 })), setSize: 140 })) }));

/** Heruntergeladenes Repertoire im Speicher des Browsers (repertoire-offline.util.ts), dazu ein Server, der nicht antwortet. */
const OFFLINE_REP = (id, name, kind) => [`rookhub_repertoire_offline_${id}`, JSON.stringify({ meta: { id, name, description: null, isPublic: false, kind, fileCount: 1,
  useForExtension: false, createdAt: '2026-10-01T08:00:00Z', updatedAt: '2026-10-01T08:00:00Z', chessableCourseId: null },
  pgn: '1. e4 e5 *', states: [], config: null, lineOrder: null, savedAt: '2026-12-01T08:00:00Z' })];

const weeklyPlayer = (userId, name, solvedCount, totalSeconds) => ({ userId, name, discordId: null, discordUsername: null, playedCount: 10,
  solvedCount, totalSeconds, completed: true, trainingCount: 10, easyCount: 0 });

export const STATES = [
  // ---------------------------------------------------------------- Kacheln in seltenen Zuständen (Trefferflächen, DESIGN 5.2)
  { of: 'rookhub__dashboard', name: 'woodpecker-bereit', auth: LOGGED_IN, mock: woodpecker('ready'),
    steps: [{ waitFor: 'app-woodpecker-tile .wp-start' }], expect: 'app-woodpecker-tile .wp-start' },
  { of: 'rookhub__dashboard', name: 'woodpecker-pause', auth: LOGGED_IN, mock: woodpecker('break'),
    steps: [{ waitFor: 'app-woodpecker-tile .wp-overview' }], expect: 'app-woodpecker-tile .wp-overview' },
  { of: 'rookhub__repertoires', name: 'offline', auth: LOGGED_IN,
    storage: Object.fromEntries([OFFLINE_REP(900001, 'Weiß: Italienisch + Alapin', 'Opening'), OFFLINE_REP(900002, 'Grundendspiele', 'Endgame')]),
    // 504 = so antwortet der Service Worker, wenn der Server weg ist; die App versucht es viermal, dann kommt die Liste.
    mock: [{ path: /^\/api\/repertoires$/, status: 504 }], expectedFailures: [/^GET \/api\/repertoires → 504$/],
    steps: [{ waitFor: '.offline-banner' }], expect: '.rep-card .rh-tile-target' },
  { of: 'rookhub__ebooks', name: 'sammlungskarte', auth: LOGGED_IN,
    mock: [{ path: /^\/api\/ebooks$/, patch: j => ({ ...j, items: (j.items ?? []).map((b, i) => i === 0
      ? { ...b, collectionStub: true, collection: { id: 1, name: 'Eröffnungen (Sammlung)', bookCount: 7 } } : b) }) }],
    steps: [{ waitFor: '.eb-card--folder' }], expect: '.eb-card--folder .rh-tile-target' },
  { of: 'rookhub__weekly', name: 'bestenliste', auth: LOGGED_IN,
    mock: [{ path: /^\/api\/weekly-posts\/\d+\/results$/, body: { weeklyPostId: 1, total: 10, completedCount: 3,
      players: [weeklyPlayer(1, 'Testdorf', 10, 412), weeklyPlayer(2, 'Musterstadt', 9, 530), weeklyPlayer(3, 'Beispielheim', 7, 611)] } }],
    steps: [{ click: '.wp-card .wp-actions button[aria-expanded]' }], expect: '.wp-card .lb table' },
  // Karten-Popup: die Pins stehen auf einer Zeichenfläche, es gibt kein Element zum Anklicken.
  { of: 'turnier__tournaments-calendar', name: 'karte-popup',
    steps: [{ click: '.mat-mdc-tab-labels > [role="tab"]:nth-child(2)' }, { waitFor: 'app-tournament-map canvas' },
      { canvasTap: 'app-tournament-map canvas', until: '.leaflet-popup' }], expect: '.leaflet-popup' },
  // An den festen Orten (stable.mjs) liegen mehrere Turniere: aus der Liste das erste öffnen, dann steht die Turnierkarte im Popup.
  { of: 'turnier__tournaments-calendar', name: 'karte-popup-turnier',
    steps: [{ click: '.mat-mdc-tab-labels > [role="tab"]:nth-child(2)' }, { waitFor: 'app-tournament-map canvas' },
      { canvasTap: 'app-tournament-map canvas', until: '.leaflet-popup' }, { clickIf: '.leaflet-popup .tm-group-row' },
      { waitFor: '.leaflet-popup .rh-tile' }], expect: '.leaflet-popup .rh-tile' },
  // … und wieder zurück zur Liste: das Popup muss dabei offen bleiben (K36).
  { of: 'turnier__tournaments-calendar', name: 'karte-popup-zurueck',
    steps: [{ click: '.mat-mdc-tab-labels > [role="tab"]:nth-child(2)' }, { waitFor: 'app-tournament-map canvas' },
      { canvasTap: 'app-tournament-map canvas', until: '.leaflet-popup' }, { click: '.leaflet-popup .tm-group-row' },
      { waitFor: '.leaflet-popup .rh-tile' }, { click: '.leaflet-popup .tm-group-back' }], expect: '.leaflet-popup .tm-group-row' },

  // ---------------------------------------------------------------- Endspieltrainer: Anleitung
  { of: 'rookhub__endgames-queen', name: 'anleitung', steps: [{ click: 'app-endgame-guide-button button' }], expect: 'app-endgame-guide-dialog app-endgame-guide-example' },
  { of: 'rookhub__endgames-duel-queen-rook', name: 'anleitung', steps: [{ click: 'app-endgame-guide-button button' }], expect: 'app-endgame-guide-dialog app-endgame-guide-example' },

  // ---------------------------------------------------------------- RookHub: Kopfleiste
  { of: 'rookhub__dashboard', name: 'menue', steps: [{ click: 'mat-toolbar button.msg-mail' }], expect: MENU },
  { of: 'rookhub__dashboard', name: 'menue-konto', auth: LOGGED_IN,
    steps: [{ click: 'mat-toolbar button.msg-mail' }, { press: 'Enter', sel: '.mat-mdc-menu-panel button.nav-account-item' }],
    // über die Symbole statt der Beschriftung — sprachunabhängig (im --lang-en-Lauf scheiterte „Konto“, 17.10.2026).
    // Enter statt Klick: am Handy öffnet schon das Überfahren das Untermenü, es deckt den Eintrag ab → Klick-Timeout (30.10.).
    expect: '.mat-mdc-menu-panel button.changelog-item' },
  // Änderungsprotokoll aus dem Kontomenü (Fußzeile am Handy aus, dort der einzige Weg, UX-053) — eigene Ebene über der Seite.
  { of: 'rookhub__dashboard', name: 'changelog', auth: LOGGED_IN,
    steps: [{ click: 'mat-toolbar button.msg-mail' }, { press: 'Enter', sel: '.mat-mdc-menu-panel button.nav-account-item' },
      { click: '.mat-mdc-menu-panel button.changelog-item' }],
    expect: '.changelog-overlay .changelog-content' },
  { of: 'rookhub__dashboard', name: 'glocke', steps: [{ click: 'mat-toolbar button.notif-bell' }], expect: '.mat-mdc-menu-panel.notif-menu' },
  { of: 'rookhub__puzzles', name: 'menue-gast', auth: ['anon'], steps: [EASY, { click: 'mat-toolbar button.anon-menu' }], expect: MENU },

  // ---------------------------------------------------------------- RookHub: Partien
  // „Uhr nach dem Zug“ steht schmal (≤ 720 px) ohne Uhrzeiten und ohne Foto hinter „Uhr …“; breit ist das Feld immer da.
  { of: 'rookhub__games-gameId-edit', name: 'uhr-offen', steps: [{ clickIf: '.scan-check button.clock-toggle' }], expect: '.scan-check .clock-input' },
  { of: 'leaguehub__verein-partie-clubGameId-korrigieren', name: 'uhr-offen', auth: ['admin'],
    steps: [{ clickIf: '.scan-check button.clock-toggle' }], expect: '.scan-check .clock-input' },
  { of: 'rookhub__games-gameId', name: 'menue', steps: [{ click: '.shared-page .header button.game-menu' }], expect: MENU },
  { of: 'rookhub__games', name: 'zeilenmenue', auth: LOGGED_IN,
    steps: [{ click: '.games-page .row.game .actions button.mat-mdc-menu-trigger' }], expect: MENU },
  { of: 'rookhub__games', name: 'loeschen-dialog', auth: LOGGED_IN,
    steps: [{ click: '.games-page .row.game .actions button.mat-mdc-menu-trigger' },
      { click: '.mat-mdc-menu-panel button.mat-mdc-menu-item:has(mat-icon:text-is("delete"))' }],
    expect: 'mat-dialog-container .confirm-text' },

  // ---------------------------------------------------------------- RookHub: Puzzles + Kurse
  { of: 'rookhub__puzzles-puzzleId', name: 'spielweise', fresh: true, mock: NO_SOLVE_MODES,
    steps: [{ waitFor: SOLVE_MODE }], expect: SOLVE_MODE },
  { of: 'rookhub__puzzles-puzzleId', name: 'tipp',
    // Der Tipp-Text steht seit b1 NEBEN dem Slot: unter dem Brett (.hint-list--board) bzw. ab 900 px in der Seitenspalte
    // (.hint-list--side) — je Breite ist genau eine Liste sichtbar.
    steps: [EASY, { click: '.board-hint-slot--board button.board-hint-tip' }], expect: 'ol.hint-list li:visible' },
  { of: 'rookhub__puzzles-puzzleId', name: 'aufgegeben',
    steps: [EASY, { click: 'app-puzzle-status-card .ytp-actions button[color="warn"]' }, SOLUTION_PLAYED], expect: 'app-puzzle-status-card .psc-failed' },
  { of: 'rookhub__courses-bookId-sequential', name: 'aufgegeben',
    steps: [EASY, { click: 'app-puzzle-status-card .ytp-actions button[color="warn"]' }, SOLUTION_PLAYED], expect: 'app-puzzle-status-card .psc-failed' },
  { of: 'rookhub__courses-bookId-sequential', name: 'uebersprungen',
    steps: [EASY, { click: 'app-puzzle-status-card button.ytp-skip' }], expect: 'app-puzzle-status-card .psc-card' },
  // Konten mit offenem Lauf (user aus seed-user.mjs) sehen statt „Starten" den Fortsetzen-Kasten (b1-rk-endless-fortsetzen-kasten).
  { of: 'rookhub__puzzles-endless', name: 'gestartet',
    steps: [{ click: '.config-screen button.start-btn-top, .config-screen .resume-banner button.start-btn' }, EASY],
    expect: '.play-screen app-puzzle-board' },
  { of: 'rookhub__puzzles-endless', name: 'erweitert', steps: [{ click: '.config-screen button.adv-toggle' }], expect: '.config-screen .adv-fields' },
  // Endlos „Auf Zeit“ (1.049.0): Schalter im Start an → Zeitwahl 3/5 min/frei, Regeln, ggf. Bestwert. Schreibt nur die
  // Einstellung im Gerätespeicher.
  { of: 'rookhub__puzzles-endless', name: 'auf-zeit',
    steps: [{ click: '.config-screen .timed-block mat-slide-toggle button[role="switch"]' }],
    expect: '.config-screen .timed-block.on .timed-choice' },
  // Buch-Löser abseits der Lösung (1.056.0): 1.Th8–a8 statt 1.Se1 — Weiß steht weiter klar auf Gewinn; nach der Antwort
  // des Gegner-Stockfish (im Browser) zeigt der Tipp-Knopf „… du stehst aber noch auf Gewinn“ + „Zurück zur Lösung“.
  { of: 'rookhub__puzzles-book-matt', name: 'abseits-gewinn',
    steps: [EASY, { move: 'h8a8', board: 'app-puzzle-board cg-board' }, { wait: 4000 },
      { click: '.board-hint-slot--board button.board-hint-tip' }, { waitFor: '[data-testid="back-to-line"]:visible' }],
    expect: '[data-testid="back-to-line"]:visible' },
  // Anderer Mattzug (1.056.1): 1.Se1 Sxd2, dann 2.Tf5# statt des Buchzugs 2.Tf3# → „Auch Matt – gelöst!“ (Snackbar), gelöst.
  { of: 'rookhub__puzzles-book-matt', name: 'auch-matt',
    steps: [EASY, { move: 'f3e1', board: 'app-puzzle-board cg-board' }, { wait: 2000 },
      { move: 'f4f5', board: 'app-puzzle-board cg-board' }],
    expect: '.mat-mdc-snack-bar-container' },
  // Auflagen auf dem Brett (08.12.2026, board-checks.mjs) — sie erscheinen erst nach einer Bedienung: Ein-Klick-Rahmen nach
  // einem Zug, getippte Figur im Trainingsmodus, offene Umwandlung auf allen drei chessground-Brettern.
  { of: 'rookhub__puzzles-book-matt', name: 'auflage-ein-klick',
    steps: [EASY, { move: 'f3e1', board: 'app-puzzle-board cg-board' }, { waitFor: '.current-piece-overlay' }], expect: '.current-piece-overlay' },
  { of: 'rookhub__puzzles-book-matt', name: 'auflage-training', fresh: true, mock: NO_SOLVE_MODES,
    steps: [{ click: '.solve-mode-panel .sm-choices > .sm-choice:nth-child(1)' }, { move: 'f3', board: 'app-puzzle-board cg-board' }],
    expect: '.viz-select-overlay' },
  { of: 'rookhub__puzzles-book-matt', name: 'auflage-umwandlung', mock: [{ path: /^\/api\/book-puzzles\/\d+$/, patch: promotionPuzzle }],
    steps: [EASY, { move: 'h7h8', board: 'app-puzzle-board cg-board' }, { waitFor: '.promotion-choices' }], expect: 'app-puzzle-board .promotion-choices' },
  { of: 'rookhub__analysis', name: 'auflage-umwandlung', steps: [...promotionMoves('app-analysis-board cg-board'), { waitFor: '.promotion-choices' }],
    expect: 'app-analysis-board .promotion-choices' },
  // Partiebrett (app-chess-board): gestellte Partie, am Handy zieht man dort nur durch Ziehen (Tipp = blättern).
  { of: 'rookhub__games-gameId', name: 'auflage-umwandlung', mock: [{ path: /^\/api\/games\/\d+$/, patch: g => ({ ...g, pgn: PROMOTION_PGN }) }],
    steps: [...Array(8).fill({ press: 'ArrowRight' }), { move: 'h7g8', board: 'app-chess-board cg-board', drag: true }, { waitFor: '.promotion-choices' }],
    expect: 'app-chess-board .promotion-choices' },
  // Punktepartie: zweiter Reiter „Eigene Partien“ (nur angemeldet gibt es die Reiterleiste).
  { of: 'rookhub__guess', name: 'eigene', auth: [...LOGGED_IN, 'empty'],
    steps: [{ click: '.lists .mat-mdc-tab-labels > [role="tab"]:nth-child(2)' }],
    expect: '.lists [role="tab"]:nth-child(2)[aria-selected="true"]' },
  { of: 'rookhub__stats', name: 'kurse', auth: [...LOGGED_IN, 'empty'],
    steps: [{ click: '.stats-container .mode-toggle mat-button-toggle[value="course"] button' }],
    expect: '.mode-toggle mat-button-toggle[value="course"].mat-button-toggle-checked' },

  // ---------------------------------------------------------------- RookHub: Repertoire
  { of: 'rookhub__repertoires-repertoireId', name: 'linienmenue', auth: LOGGED_IN,
    steps: [{ click: 'app-repertoire-lines .line-item button.line-menu-btn' }], expect: MENU },
  { of: 'rookhub__repertoires-train-learn', name: 'weiter', auth: LOGGED_IN,
    // „Diesen Zug einprägen“ steht beim Laden schon da; ohne Kommentar zum Zug geht es nach 1 s von selbst weiter.
    steps: [{ press: 'Space' }, { waitFor: 'p.hint' }], expect: 'p.hint' },

  // Aktualisieren-Lauf (1.057.0/1.058.0): „Update läuft – noch N von M“ statt Knopf. Ohne echten Lauf auf Dev stellt der
  // Zustand die Status-Antwort (running/runTotal/runDone); das Banner fragt sie alle 3 s neu — immer dieselbe Zahl.
  ...['repertoires', 'courses'].map(section => ({
    of: `rookhub__${section}`, name: 'update-laeuft', auth: LOGGED_IN,
    mock: [{ path: new RegExp(`^/api/${section}/reprocess/status$`), body: { currentVersion: 21, total: 19, stale: 19,
      reprocessableLocally: 18, fromCache: 0, refetchable: 1, needsReimport: 0, allUsers: false, ownActionable: 19,
      running: true, runTotal: 19, runDone: 7 } }],
    steps: [{ waitFor: 'app-reprocess-banner .rb-running' }], expect: 'app-reprocess-banner .rb-running' })),
  // (!) „braucht einen neuen Import“ an der ersten Karte (DESIGN 8, gleicher Baustein für Repertoires und Kurse), Tooltip per
  // Tipp offen. Dev hat kein solches Repertoire (nur Chessable-Repertoires ohne gespeicherte Quelle) — die Liste wird gestellt.
  ...[['repertoires', '.rep-card'], ['courses', 'app-course-card']].map(([section, card]) => ({
    of: `rookhub__${section}`, name: 'veraltet', auth: LOGGED_IN,
    mock: [{ path: new RegExp(`^/api/${section}$`),
      patch: j => Array.isArray(j) ? j.map((x, i) => i === 0 ? { ...x, needsReimport: true } : x) : j }],
    steps: [{ click: `${card} app-stale-badge button.stale-badge` }], expect: '.mat-mdc-tooltip' })),

  // ---------------------------------------------------------------- RookHub: Analyse
  { of: 'rookhub__analysis', name: 'zug-e4', steps: [{ move: 'e2e4', board: 'app-analysis-board cg-board' }],
    expect: 'app-analysis-board cg-board square.last-move' },
  { of: 'rookhub__analysis', name: 'engine-aus',
    steps: [{ click: '.engine-card .engine-head mat-slide-toggle button[role="switch"]' }],
    expect: '.engine-card mat-slide-toggle button[aria-checked="false"]' },
  { of: 'rookhub__analysis', name: 'hilfe', steps: [{ click: '.engine-card app-help-hint button.hh-btn' }], expect: '.mat-mdc-tooltip.hh-tooltip' },
  { of: 'rookhub__analysis-games', name: 'hilfe', auth: LOGGED_IN,
    steps: [{ click: '.ga-container .header h1 app-help-hint button.hh-btn' }], expect: '.mat-mdc-tooltip.hh-tooltip' },

  // ---------------------------------------------------------------- RookHub: Konto, Freunde, Aufgabenblätter
  { of: 'rookhub__friends', name: 'anfragen', auth: [...LOGGED_IN, 'empty'],
    steps: [{ click: '.friends-tabs .mat-mdc-tab-labels > [role="tab"]:nth-child(2)' }],
    expect: '.friends-tabs [role="tab"]:nth-child(2)[aria-selected="true"]' },
  { of: 'rookhub__profile', name: 'pflichtfeld', auth: LOGGED_IN,
    steps: [{ fill: '.profile-form input[name="email"]', text: 'ui-sweep-neu@example.org' },
      { waitFor: '.profile-form input[name="currentPassword"]' }, { click: '.profile-form button[type="submit"]' }],
    expect: '.profile-form mat-form-field.mat-form-field-invalid' },
  { of: 'rookhub__worksheets-worksheetId', name: 'qr', auth: LOGGED_IN,
    steps: [{ click: '.wd-meta button.wd-qr-toggle' }], expect: 'mat-card.wd-share app-qr-code' },
  // d13: Beschreibung, Dichte, Brett und „Weiß am Zug“ liegen zugeklappt hinter „Blatt-Einstellungen ▾“.
  { of: 'rookhub__worksheets-worksheetId', name: 'einstellungen', auth: LOGGED_IN,
    steps: [{ click: '.wd-settings-row button.wd-settings-toggle' }], expect: '#wd-settings .wd-board-theme mat-button-toggle-group' },
  // d14: Filterkasten der Bücherverwaltung ist zugeklappt — hier offen.
  { of: 'rookhub__admin-books', name: 'filter', auth: ['admin'],
    steps: [{ click: 'app-admin-books-tab button.filters-toggle' }], expect: '#admin-book-filters input[type="number"]' },
  { of: 'rookhub__master-games', name: 'filter', steps: [{ click: '.mg-page button.filters-toggle' }], expect: '#mg-filters input[name="player"]' },
  { of: 'rookhub__worksheets-worksheetId', name: 'menue', auth: LOGGED_IN,
    steps: [{ click: '.wd-toolbar button.mat-mdc-menu-trigger' }], expect: MENU },

  // ---------------------------------------------------------------- E-Books + Woodpecker
  { of: 'rookhub__ebooks', name: 'hochladen', steps: [{ click: '.eb-page .header-actions button.eb-upload' }], expect: DIALOG },
  { of: 'rookhub__ebooks', name: 'admin-menue', auth: ['admin'],
    steps: [{ click: '.eb-page .header-actions button[mat-icon-button]' }], expect: MENU },
  // Seit c1 steht der Schalter in .eb-filter-more (am Handy hinter „Filter ▾“, ab 600 px offen in der Zeile). Die
  // Filterzeile gibt es nur, wenn die Rolle mindestens ein Buch sieht — seed.mjs gibt zwei für „Everyone" frei.
  // 0.822.0: Elo-Spanne statt „Mit Diagrammen“ — ab 1800 filtern. Seit 0.877.0 steht sie auf jeder Breite in der
  // Filter-Komponente hinter „Filter ▾“ (erst aufklappen). Geprüft wird das ausgefüllte Feld.
  { of: 'rookhub__ebooks', name: 'elo-filter',
    steps: [{ clickIf: '.eb-filters button.eb-filter-toggle' }, { fill: '.eb-elo input >> nth=0', text: '1800' },
      { wait: 1200 }],   // 400 ms Verzögerung + Neuladen, sonst steht im Bild einmal die alte, einmal die neue Liste
    expect: '.eb-elo input.ng-dirty' },
  // Filter-Komponente (0.877.0 ff.): „Filter ▾“ mit Zähler aufklappen (Schlagwörter, Sprache mit Intl-Namen und
  // „Unbekannt“, „Übersetzung: Englisch“, Elo-Spanne). Filter setzen schreibt nur Adresse + Sitzungsspeicher (saveState)
  // und lädt die Liste neu (GET). seed.mjs gibt ein übersetztes Buch für „Everyone“ frei — so gibt es die Chips in jeder Rolle.
  { of: 'rookhub__ebooks', name: 'filter-offen',
    steps: [{ click: '.eb-filters button.eb-filter-toggle' }, { waitFor: 'app-ebook-filter-panel .eb-langs .eb-chip' }],
    expect: 'app-ebook-filter-panel .eb-langs .eb-chip[data-translation="en"]' },
  // Ein Schlagwort + eine Sprache gesetzt, Panel wieder zu: aktive Filter als Chips unter der Zeile, Zähler „2“ am Knopf,
  // darunter die Gesamtzeile „N Bücher · M Dateien …“ der gefilterten Menge.
  { of: 'rookhub__ebooks', name: 'filter-aktiv',
    steps: [{ click: '.eb-filters button.eb-filter-toggle' }, { click: 'app-ebook-filter-panel .eb-tags .eb-chip[data-tag] >> nth=0' },
      { click: 'app-ebook-filter-panel .eb-langs .eb-chip[data-lang] >> nth=0' }, { click: '.eb-filters button.eb-filter-toggle' }],
    expect: '.eb-active .eb-chip:has(mat-icon:text-is("language"))' },
  { of: 'rookhub__ebooks', name: 'filter-uebersetzung',
    steps: [{ click: '.eb-filters button.eb-filter-toggle' }, { click: 'app-ebook-filter-panel .eb-langs .eb-chip[data-translation="en"]' }],
    expect: 'app-ebook-filter-panel .eb-chip--on[data-translation="en"]' },
  // Admin: Übersicht „Buch-Übersetzungen“ aus dem ⋮ der Bibliothek (lädt nur den Stand; „Fehlgeschlagene wiederholen“ wird
  // nicht gedrückt).
  { of: 'rookhub__ebooks', name: 'uebersetzungen', auth: ['admin'],
    steps: [{ click: '.eb-page .header-actions button[mat-icon-button]' }, { click: menuItem('translate') }],
    expect: dlg('app-ebook-translation-dialog') },
  // Admin: ⋮ einer Karte mit „Als Nächstes ins Englische übersetzen“ — den Punkt gibt es nur bei Büchern, die nicht
  // englisch und noch nicht übersetzt sind; deshalb erst auf Sprache „Unbekannt“ filtern. Nur das Menü, nichts auslösen.
  { of: 'rookhub__ebooks', name: 'karte-uebersetzen', auth: ['admin'],
    steps: [{ click: '.eb-filters button.eb-filter-toggle' }, { click: 'app-ebook-filter-panel .eb-langs .eb-chip[data-lang="unknown"]' },
      { click: '.eb-filters button.eb-filter-toggle' },
      { click: 'mat-card.eb-card:not(.eb-card--folder) button.mat-mdc-menu-trigger' }],
    expect: menuItem('translate') },
  // Leser mit Übersetzung (0.876.0): Sprachmenü „Original / Englisch“, dann Englisch gewählt (Knopf getönt).
  { of: 'rookhub__ebooks-uebersetzt', name: 'sprache', steps: [{ click: 'button.rd-lang' }],
    expect: '.mat-mdc-menu-panel button[role="menuitemradio"][aria-checked="true"]' },
  { of: 'rookhub__ebooks-uebersetzt', name: 'englisch',
    steps: [{ click: 'button.rd-lang' }, { click: '.mat-mdc-menu-panel button[role="menuitemradio"] >> nth=1' },
      { waitFor: 'button.rd-lang.rd-lang--on' }, { wait: 1500 }],
    expect: 'button.rd-lang.rd-lang--on' },
  // Partiensammlung: Zugtabellen kompakt (0.875.0) — zum LETZTEN Diagramm springen (öffnet dessen Partiekapitel), dann
  // muss im Kapitel-iframe eine Tabelle `rh-moves` stehen. Nicht das erste: im Kapitel der ersten Partie von „My 60
  // Memorable Games“ trägt jede Zugtabelle Figurinen-Bilder — solche Tabellen lässt compactMoveTables absichtlich stehen.
  { of: 'rookhub__ebooks-partien', name: 'zugtabellen',
    // auf die Tabelle warten statt fester 1,5 s (einmal von 16 zu früh, 30.10.)
    steps: [{ clickIf: '.rd-toolbar .rd-diag-btn' }, { click: '.rd-panel-head button.rd-jump >> nth=1' },
      { waitFor: '.rd-viewer iframe >> nth=-1 >> internal:control=enter-frame >> table.rh-moves >> nth=0' }],
    expect: '.rd-viewer iframe >> nth=-1 >> internal:control=enter-frame >> table.rh-moves >> nth=0' },
  // Brett-Modus „Partie“ (0.831.0): Startmodus des Buchs (seed.mjs setzt ihn wie bei Prod #2250), Partie geladen.
  { of: 'rookhub__ebooks-partien', name: 'partie',
    steps: [{ clickIf: '.rd-toolbar .rd-diag-btn' }, { click: '.rd-panel-head button.rd-jump >> nth=0' },
      { waitFor: '.rd-panel app-ebook-board' }, { clickIf: '.rd-panel .eb-modes .eb-mode:not(.eb-mode--on):has(mat-icon:text-is("replay"))' }],
    expect: '.rd-panel .eb-game-moves .eb-gm--on' },
  // Brett-Modus „Baum“ (0.881.0): seed.mjs legt für dasselbe Buch einen kleinen Eröffnungsbaum an (Prod hat keinen). Die
  // Diagrammstellung steht nicht darin → Start an der Grundstellung; zwei Schritte ▶ vor (der Hinweis „nicht im Buchbaum“
  // gilt nur für den Einstieg und verschwindet seit d12 mit dem ersten Schritt).
  { of: 'rookhub__ebooks-partien', name: 'baum',
    steps: [{ clickIf: '.rd-toolbar .rd-diag-btn' }, { click: '.rd-panel-head button.rd-jump >> nth=0' },
      { waitFor: '.rd-panel app-ebook-board' }, { click: '.rd-panel .eb-modes .eb-mode:has(mat-icon:text-is("park"))' },
      { waitFor: '.rd-panel app-ebook-tree-panel .etp-nav' }, { wait: 1000 },
      { click: '.rd-panel app-ebook-tree-panel button.etp-forward' }, { click: '.rd-panel app-ebook-tree-panel button.etp-forward' }],
    expect: '.rd-panel .eb-modes .eb-mode--on:has(mat-icon:text-is("park"))' },
  { of: 'rookhub__ebooks-ebookId', name: 'menue', auth: ['admin'], steps: [{ click: '.rd-toolbar > button[mat-icon-button]' }], expect: MENU },
  // Brett im Leser (0.777.0 ff.): erstes Diagramm aufs Brett (am Handy erst den Brett-Knopf), dann die Modi.
  ...[['brett', null], ['frei', 1], ['kalkulieren', 2], ['loesen', 3], ['maia', 4]].map(([name, nth]) => ({
    of: 'rookhub__ebooks-diagramme', name,
    steps: [{ clickIf: '.rd-toolbar .rd-diag-btn' }, { click: '.rd-panel-head button.rd-jump >> nth=0' },
      { waitFor: '.rd-panel app-ebook-board' }, ...(nth == null ? [] : [{ click: `.rd-panel .eb-modes .eb-mode >> nth=${nth}` }])],
    expect: nth == null ? '.rd-panel app-ebook-board' : `.rd-panel .eb-modes .eb-mode:nth-child(${nth + 1}).eb-mode--on`,
  })),
  // Nur Konten mit lösbaren Kursen: ohne Kurs führt die leere Übersicht seit 0.807.0 direkt zu den Kursen (kein Dialog).
  { of: 'rookhub__woodpecker', name: 'anlegen', auth: ['user', 'admin'],
    steps: [{ click: '.page .header-actions button, .page .empty-state button' }], expect: DIALOG },
  { of: 'rookhub__woodpecker', name: 'anlegen-fester-satz', auth: ['user', 'admin'],
    steps: [{ click: '.page .header-actions button, .page .empty-state button' }, { click: '.kinds mat-radio-button:nth-child(2) input' },
      { click: 'app-woodpecker-source-picker .expand >> nth=0' }, { waitFor: 'app-woodpecker-source-picker .chapter' }],
    expect: 'app-woodpecker-source-picker .chapter' },
  { of: 'rookhub__woodpecker', name: 'frist-um', auth: ['user', 'admin'], mock: woodpeckerDue,
    steps: [{ waitFor: 'app-woodpecker-deadline-dialog .wdl-extend' }], expect: dlg('app-woodpecker-deadline-dialog') },
  { of: 'rookhub__woodpecker', name: 'plan-menue', auth: ['admin'], steps: [{ click: '.plans .plan .plan-head button[mat-icon-button]' }], expect: MENU },
  // Statistik-Fenster über dem Löser (0.992.0): Übersicht oben, die Aufgabe steht so lange (Brett unkenntlich).
  // Nur admin: der Woodpecker-Plan legt seed.mjs (claude-dev) an; das normale Konto hat keinen, dort fiel die Adresse
  // auf /woodpecker/1/solve (fremder Plan, kein Löser) und der Schritt lief 8 s ins Leere (d12, design-en/-boox).
  { of: 'rookhub__woodpecker-woodpeckerPlanId-solve', name: 'statistik', auth: ['admin'],
    steps: [{ waitFor: '.wp-stats-open' }, { click: '.wp-stats-open' }],
    expect: dlg('app-woodpecker-stats-dialog') },

  // ---------------------------------------------------------------- Dialoge (Runde 28.10.2026)
  // Je Dialog EIN Zustand: öffnen, nie bestätigen. `expect` prüft einen Inhalt IM Dialog (Titel der Komponente), nicht
  // nur den leeren Rahmen. Speichert ein Dialog beim Öffnen etwas (Markieren vor „Notizen“), stellt das Sicherheitsnetz
  // die Antwort (writeDecision) — der Server sieht nichts.
  // Partien
  // Zusammenfassung mit Text an der analysierten Partie (1.055.0): Bewertungsleiste + Zahl am Seitenbrett (ab 900 px), an
  // den Brettern im Fließtext (Handy) und am Diagramm — Werte aus der echten gespeicherten Analyse (…/evals). Den Text liefert
  // seed-user.mjs ab, sobald Dev die Analyse für bereit hält; bis dahin stellt der Zustand ihn (SUMMARY_MD).
  { of: 'rookhub__games-analyzed-summary', name: 'mit-text', auth: ['user'],
    mock: [{ path: /^\/api\/games\/\d+\/summary$/, patch: j => ({ ...j, status: 'done', markdown: j.markdown ?? SUMMARY_MD,
      doneAt: j.doneAt ?? '2026-11-30T10:00:00Z', requestedAt: null, readiness: null, runningSeconds: null, error: null }) }],
    steps: [{ waitFor: '.summary-page .ef-bar:not(.ef-empty)' }], expect: '.summary-page .ef-bar:not(.ef-empty)' },
  { of: 'rookhub__games', name: 'pgn-import', auth: LOGGED_IN,
    steps: [{ click: '.games-page button.pgn-upload, .games-page button.empty-upload' }], expect: dlg('app-pgn-import-dialog') },
  { of: 'rookhub__games', name: 'roast', auth: LOGGED_IN,
    steps: [{ click: '.games-page .row.game .actions button.mat-mdc-menu-trigger' }, { click: menuItem('local_fire_department') }],
    expect: dlg('app-game-roast-dialog') },
  // Analyse
  { of: 'rookhub__analysis', name: 'verlauf', auth: LOGGED_IN,
    steps: [{ click: '.header button.history-btn' }], expect: dlg('app-analysis-history-dialog') },
  { of: 'rookhub__analysis', name: 'zuege-vergleichen', auth: LOGGED_IN,
    steps: [{ click: 'app-position-menu button.position-menu-btn' }, { click: '.mat-mdc-menu-panel button.pm-compare' }],
    expect: dlg('app-move-compare-dialog') },
  // Stellungssuche (1.139.0): nach 1.e4 c5 alle drei Reiter offen, „Partien“ gewählt (Grundstellung erklärt sich nur).
  { of: 'rookhub__analysis', name: 'stellungssuche-reiter', auth: LOGGED_IN,
    steps: [{ move: 'e2e4', board: 'app-analysis-board cg-board' }, { move: 'c7c5', board: 'app-analysis-board cg-board' },
            { click: 'app-position-lookup-tabs .plt-btn >> nth=0' }, { click: 'app-position-lookup-tabs .plt-btn >> nth=2' },
            { click: 'app-position-lookup-tabs .plt-btn >> nth=1' }, { wait: 1500 }],
    expect: 'app-position-lookup-tabs app-position-games' },
  { of: 'rookhub__analysis', name: 'markieren-notizen', auth: LOGGED_IN,
    steps: [{ click: 'app-mark-position-button button.mark' }], expect: dlg('app-mark-notes-dialog') },
  { of: 'rookhub__games-analyzed', name: 'tiefe-analyse', auth: LOGGED_IN,
    mock: [{ path: /^\/api\/deep-analysis$/, method: 'POST', body: DEEP_ANALYSIS }],
    steps: [{ click: 'app-position-menu.nav-menu button.position-menu-btn' }, { click: '.mat-mdc-menu-panel button.pm-deep' }],
    expect: dlg('app-deep-analysis-dialog') },
  { of: 'rookhub__analysis-games', name: 'knoten', auth: ['admin'],
    steps: [{ clickIf: '.ga-container button.add-btn' }, { fill: '.new-card textarea', text: '1. e4 e5 2. Nf3 Nc6 *' },
      { click: '.new-card button.nodes-btn' }], expect: dlg('app-game-analysis-nodes-dialog') },
  // Repertoire
  { of: 'rookhub__repertoires', name: 'anlegen', auth: LOGGED_IN,
    steps: [{ click: '.repertoire-container .header button[color="primary"]' }], expect: dlg('app-create-repertoire-dialog') },
  { of: 'rookhub__repertoires', name: 'bearbeiten', auth: LOGGED_IN,
    steps: [{ click: '.rep-card .rep-actions button.mat-mdc-menu-trigger' }, { click: menuItem('edit') }],
    expect: dlg('app-create-repertoire-dialog') },
  { of: 'rookhub__repertoires', name: 'teilen', auth: LOGGED_IN,
    steps: [{ click: '.rep-card .rep-actions button.mat-mdc-menu-trigger' }, { click: menuItem('group_add') }],
    expect: dlg('app-share-repertoire-dialog') },
  { of: 'rookhub__repertoires-repertoireId', name: 'teilauswahl', auth: LOGGED_IN,
    steps: [{ click: 'app-repertoire-lines .course-bar button.mat-mdc-menu-trigger' }, { click: menuItem('library_add') }],
    expect: dlg('app-create-subset-dialog') },
  { of: 'rookhub__repertoires-repertoireId-train', name: 'intervalle', auth: LOGGED_IN,
    steps: [{ click: 'button.more.mat-mdc-menu-trigger' }, { click: menuItem('tune') }], expect: dlg('app-sr-config-dialog') },
  // Lochfinder: ⚙ öffnet die Explorer-Einstellungen (Quelle, Datenbank, Elo von–bis, Tempo, Grenzwert; 1.061.0).
  { of: 'rookhub__repertoires-holes', name: 'einstellungen', auth: LOGGED_IN,
    steps: [{ click: 'app-repertoire-holes button.settings-btn' }], expect: dlg('app-explorer-settings-dialog') },
  // Kurse
  { of: 'rookhub__courses', name: 'anlegen', auth: LOGGED_IN,
    steps: [{ click: '.header-actions button.create-btn' }], expect: dlg('app-create-course-dialog') },
  { of: 'rookhub__courses', name: 'partien-importieren', auth: LOGGED_IN,
    steps: [{ click: '.header-actions button[mat-stroked-button]' }], expect: dlg('app-create-course-dialog') },
  { of: 'rookhub__courses', name: 'verknuepfen', auth: LOGGED_IN,
    steps: [{ click: 'app-course-card .util-actions button.mat-mdc-menu-trigger' },
      { click: '.mat-mdc-menu-panel button.mat-mdc-menu-item:has(mat-icon:text-matches("^(add_)?link$"))' }],
    expect: dlg('app-link-course-dialog') },
  { of: 'rookhub__courses', name: 'themen', auth: ['admin'],
    steps: [{ click: 'app-course-card .util-actions button.mat-mdc-menu-trigger' }, { click: menuItem('sell') }],
    expect: dlg('app-course-themes-dialog') },
  { of: 'rookhub__courses-bookId', name: 'kapitel-anlegen', auth: ['admin'],
    steps: [{ click: '.chapters-card .section-head button:has(mat-icon:text-is("add"))' }], expect: dlg('app-add-lines-dialog') },
  { of: 'rookhub__courses-bookId', name: 'wochenpost', auth: ['admin'],
    steps: [{ click: 'app-chapter-row .chapter-actions button.mat-mdc-menu-trigger' }, { click: '.mat-mdc-menu-panel button.weekly-from-chapter' }],
    expect: dlg('app-weekly-from-chapter-dialog') },
  { of: 'rookhub__courses-calc-detail', name: 'ausgabe', auth: ['admin'],
    steps: [{ click: 'app-chapter-row .chapter-actions button.mat-mdc-menu-trigger' }, { click: menuItem('event') }],
    expect: dlg('app-calc-edition-dialog') },
  { of: 'rookhub__courses-calc-detail', name: 'verteiler', auth: ['admin'],
    steps: [{ click: '.head-card button.mat-mdc-menu-trigger' }, { click: menuItem('group') }], expect: dlg('app-calc-members-dialog') },
  { of: 'rookhub__courses-calcBookId-calc', name: 'einstellungen',
    steps: [{ click: 'button.calc-settings-bar:visible, button.calc-rail-btn:visible' }], expect: dlg('app-calc-settings-dialog') },
  // Training läuft: „Laufende Zeit dieser Stellung verwerfen“ neben der Stellungs-Uhr (1.129.0).
  { of: 'rookhub__courses-calcBookId-calc', name: 'training-laeuft', steps: [{ click: 'button.calc-timer-btn + button' }],
    expect: 'app-calc-result-card app-clock-reset-button button' },
  { of: 'rookhub__courses-calcBookId-calc', name: 'zeit', steps: [{ click: 'button.calc-timer-btn' }], expect: dlg('app-calc-timer-dialog') },
  { of: 'rookhub__courses-calcBookId-calc', name: 'ergebnis', steps: [{ click: 'button.calc-result-btn' }], expect: dlg('app-calc-grade-dialog') },
  // Puzzles
  { of: 'rookhub__puzzles-puzzleId', name: 'teilen', steps: [EASY, { click: 'app-puzzle-action-bar button.pab-share' }],
    expect: dlg('app-share-puzzle-dialog') },
  { of: 'rookhub__puzzles-puzzleId', name: 'einstellungen',
    steps: [EASY, { click: 'app-puzzle-action-bar button.pab-more' }, { click: menuItem('settings') }], expect: dlg('app-puzzle-settings-dialog') },
  { of: 'rookhub__puzzles-endless', name: 'hilfe', steps: [{ click: '.config-screen button.help-btn' }], expect: dlg('app-endless-help-dialog') },
  // Wochenpost, Profil, Admin
  { of: 'rookhub__weekly', name: 'aus-kapitel', auth: ['admin'],
    steps: [{ click: '.header-actions button.upload-toggle' }, { click: '.upload-card .or-chapter button' }],
    expect: dlg('app-weekly-from-chapter-dialog') },
  { of: 'rookhub__profile', name: 'token-anlegen', auth: LOGGED_IN,
    steps: [{ click: 'app-api-tokens button.tokens-create' }], expect: dlg('app-create-token-dialog') },
  // Konto „claude-dev-user“: gibt es immer, ist nie das eigene (sich selbst sperren geht nicht). Breit: Knopf in der
  // Tabelle; am Handy: Karte → ⋮ → „Sperren …“ (Symbol „block“).
  { of: 'rookhub__admin', name: 'sperren', auth: ['admin'],
    steps: [{ clickIf: 'app-admin-users-tab tr:has-text("claude-dev-user") button.lock-btn:visible' },
      { clickIf: 'app-admin-users-tab .user-card:has(.uc-name:text-is("claude-dev-user")) .uc-actions button.mat-mdc-menu-trigger:visible' },
      { clickIf: menuItem('block') }],
    expect: dlg('app-lock-user-dialog') },
  // E-Books
  { of: 'rookhub__ebooks', name: 'bearbeiten', auth: ['admin'],
    steps: [{ click: 'mat-card.eb-card:not(.eb-card--folder) button.mat-mdc-menu-trigger' }, { click: menuItem('edit') }],
    expect: dlg('app-ebook-edit-dialog') },
  { of: 'rookhub__ebooks', name: 'sichtbarkeit', auth: ['admin'],
    steps: [{ click: 'mat-card.eb-card:not(.eb-card--folder) button.mat-mdc-menu-trigger' }, { click: menuItem('visibility') }],
    expect: dlg('app-ebook-visibility-dialog') },
  { of: 'rookhub__ebooks', name: 'sammlung', auth: ['admin'],
    steps: [{ click: '.eb-page .header-actions button[aria-pressed]' }, { click: 'mat-checkbox.eb-select input' },
      { click: '.eb-bulk button:has(mat-icon:text-is("create_new_folder"))' }],
    expect: dlg('app-ebook-collection-dialog') },
  { of: 'rookhub__ebooks-diagramme', name: 'stellung-korrigieren', auth: ['admin'],
    steps: [{ clickIf: '.rd-toolbar .rd-diag-btn' }, { click: '.rd-panel-head button.rd-jump >> nth=0' },
      { waitFor: '.rd-panel app-ebook-board' }, { click: '.rd-panel app-ebook-board button.eb-more' }, { click: '.mat-mdc-menu-panel button.eb-correct-item' }],
    expect: dlg('app-ebook-position-dialog') },
  // Turnierseite
  { of: 'turnier__tournaments-tournamentId', name: 'teilen',
    steps: [{ clickIf: 'button.wide-only:has(mat-icon:text-is("share")):visible' }, { clickIf: 'button.more-actions:visible' },
      { clickIf: menuItem('share') }],
    expect: dlg('app-share-tournament-dialog') },
  { of: 'turnier__tournaments-tournamentId', name: 'mannschaft',
    steps: [{ click: 'app-tournament-tables .mat-mdc-tab-labels > [role="tab"]:nth-child(2)' }, { click: 'app-tournament-tables .team-link:visible' }],
    expect: dlg('app-team-players-dialog') },
  { of: 'turnier__tournaments-calendar', name: 'kalender-karte',
    steps: [{ click: '.mat-mdc-tab-labels > [role="tab"]:last-child' }, { click: 'app-tournament-calendar :is(.cal-entry, .agenda-entry):visible' },
      // Zeiger vom Knopf weg, der zufällig unter ihm aufging — sonst steht mal ein Tooltip im Bild, mal nicht.
      { hover: `${DIALOG} app-tournament-card-dialog mat-dialog-actions` }],
    expect: `${DIALOG} app-tournament-card-dialog app-tournament-card` },
  // Handy/niedrige Fenster: je Begegnung ein Aufklapper, hier die zweite dazu offen; breit gibt es die Köpfe nicht (ein Raster).
  { of: 'turnier__live-runde', name: 'zweite-begegnung', steps: [{ clickIf: 'button.ms-head >> nth=1' }], expect: '.board-grid app-live-board-card' },
  // Die Reiter Karte (Leaflet + OSM-Kacheln) und Kalender selbst — bisher nur als Durchgang zur Kalender-Karte im Bild.
  { of: 'turnier__tournaments-calendar', name: 'karte',
    steps: [{ click: '.mat-mdc-tab-labels > [role="tab"]:nth-child(2)' }, { waitFor: 'app-tournament-map' }], expect: 'app-tournament-map' },
  { of: 'turnier__tournaments-calendar', name: 'kalender',
    steps: [{ click: '.mat-mdc-tab-labels > [role="tab"]:last-child' }], expect: 'app-tournament-calendar' },
  { of: 'turnier__tournaments-calendar', name: 'fehlt-melden', auth: LOGGED_IN,
    steps: [{ click: '.missing-row button' }], expect: dlg('app-missing-tournament-dialog') },
  { of: 'turnier__tournaments-calendar', name: 'suchprofil', auth: LOGGED_IN,
    steps: [{ click: 'app-search-profile-menu button.mat-mdc-menu-trigger' }, { click: menuItem('add_location_alt') }],
    expect: dlg('app-search-profile-dialog') },
  { of: 'turnier__tournaments-calendar-directoryId', name: 'melden', auth: LOGGED_IN,
    steps: [{ click: 'button.report-btn' }], expect: dlg('app-report-entry-dialog') },
  { of: 'turnier__tournaments-history', name: 'spieler-verfolgen', auth: LOGGED_IN,
    steps: [{ click: 'button.track-add' }], expect: dlg('app-track-player-dialog') },
  // Live-Bretter (1.025.0–1.033.0, Mannschaftssicht mit Balken): Schalter „Besten Zug zeigen“ (Pfeil + SAN nur an laufenden
  // Partien — in der fertigen Runde nur am fremden WM-Brett), „Brett drehen“ an der ersten Karte, Dialog „Brett hinzufügen“
  // leer, mit Suche, mit geladenem Lichess-Link und mit ungültigem Link (Prüfung im Browser, keine Anfrage). Alles nur
  // Gerätespeicher bzw. Adresse — „Fertig“ wird nie gedrückt. „Nur ein Zug“ braucht eine laufende Partie mit knapper
  // Bewertung — kein fester Zustand möglich.
  // „Besten Zug zeigen“ ist seit dem Standard „an“ (readOnByDefault) schon in der Grundaufnahme an — der Zustand zeigt die
  // Bretter OHNE Pfeil (vorher erwartete er „an“ und lief nach dem Klick ins Leere, Nachprüfung d12).
  { of: 'turnier__live-mannschaft', name: 'bester-zug',
    // Die Schalter liegen seit d13 hinter „Einstellungen“ (ab 1840 px Breite stehen sie offen, der Knopf fehlt dort).
    steps: [{ clickIf: '.live-toolbar button.live-opts-toggle' }, { click: 'mat-slide-toggle.live-best button[role="switch"]' }, { wait: 1500 }],
    expect: 'mat-slide-toggle.live-best button[aria-checked="false"]' },
  { of: 'turnier__live-mannschaft', name: 'brett-drehen',
    steps: [{ click: '.board-grid app-live-board-card button.lb-turn' }],
    expect: '.board-grid app-live-board-card button.lb-turn[aria-pressed="true"]' },
  { of: 'turnier__live-mannschaft', name: 'hinzufuegen',
    steps: [{ click: '.live-toolbar button.live-add' }], expect: dlg('app-live-add-board-dialog') },
  { of: 'turnier__live-mannschaft', name: 'hinzufuegen-suche',
    steps: [{ waitFor: 'app-live-board-card >> nth=0' }, { click: '.live-toolbar button.live-add' }, { fill: `${DIALOG} app-live-add-board-dialog input[type="search"]`, text: 'Wien' }],
    expect: `${DIALOG} app-live-add-board-dialog .ab-list .ab-row` },
  { of: 'turnier__live-mannschaft', name: 'hinzufuegen-link',
    steps: [{ click: '.live-toolbar button.live-add' },
      { fill: `${DIALOG} app-live-add-board-dialog .ab-link input`, text: 'https://lichess.org/broadcast/-/-/Z7694HAY/Z2ULjsmB' },
      { click: `${DIALOG} app-live-add-board-dialog .ab-link button[type="submit"]` }],
    expect: `${DIALOG} app-live-add-board-dialog .ab-round` },
  { of: 'turnier__live-mannschaft', name: 'hinzufuegen-link-fehler',
    steps: [{ click: '.live-toolbar button.live-add' },
      { fill: `${DIALOG} app-live-add-board-dialog .ab-link input`, text: 'https://example.org/broadcast/kein-link' },
      { click: `${DIALOG} app-live-add-board-dialog .ab-link button[type="submit"]` }],
    expect: `${DIALOG} app-live-add-board-dialog .ab-error` },
  // „Link teilen“ auf der geteilten Ansicht: kopiert nur (die lange Adresse legte erst eine Ansicht an) → Hinweis unten.
  { of: 'turnier__live-geteilt', name: 'teilen',
    steps: [{ click: '.live-head button.live-share' }], expect: '.mat-mdc-snack-bar-container' },

  // ---------------------------------------------------------------- Anmeldung (dieselbe Komponente in allen Oberflächen)
  // Falsches Kennwort mit einem Namen, den es nicht gibt — kein echtes Konto wird gedrosselt.
  { of: 'rookhub__login', name: 'falsches-kennwort',
    steps: [{ fill: 'form.auth-form input[name="username"]', text: 'ui-sweep-gibt-es-nicht' },
      { fill: 'form.auth-form input[name="password"]', text: 'falsch123' }, { click: 'form.auth-form button[type="submit"]' }],
    once: [/^\/api\/auth\/login$/], expect: '.form-error[role="alert"]' },
  { of: 'rookhub__login', name: 'leer', steps: [{ click: 'form.auth-form button[type="submit"]' }], expect: 'form.auth-form mat-error' },
  { of: 'rookhub__register', name: 'leer', steps: [{ click: 'form.auth-form button[type="submit"]' }], expect: 'form.auth-form mat-error' },

  // ---------------------------------------------------------------- Turnierseite
  { of: 'turnier__tournaments-calendar', name: 'filter', steps: [{ click: '.filter-bar button.filter-toggle' }], expect: '.filter-extra' },
  { of: 'turnier__tournaments-tournamentId', name: 'teams',
    steps: [{ click: 'app-tournament-tables .mat-mdc-tab-labels > [role="tab"]:nth-child(2)' }],
    expect: 'app-tournament-tables [role="tab"]:nth-child(2)[aria-selected="true"]' },
  { of: 'turnier__tournaments-tournamentId', name: 'paarungen',
    steps: [{ click: 'app-tournament-tables .mat-mdc-tab-labels > [role="tab"]:nth-child(3)' }],
    expect: 'app-tournament-tables [role="tab"]:nth-child(3)[aria-selected="true"]' },

  // ---------------------------------------------------------------- KidHub
  { of: 'kidhub__start', name: 'englisch', steps: [{ select: 'footer.foot label.lang select', value: 'en' }], expect: 'html[lang="en"]' },
  { of: 'kidhub__levels-1', name: 'tipp',
    steps: [{ click: 'kid-puzzle .actions button.big.hint:not([disabled])' }], expect: 'kid-puzzle cg-container svg.cg-shapes g' },

  // ---------------------------------------------------------------- LeagueHub
  { of: 'leaguehub__verein', name: 'zeilenmenue', auth: LEAGUE,
    steps: [{ click: 'table.club-table tr.game td.acts button.more-btn:visible, .gc-acts button.more-btn:visible' }], expect: MENU },
  { of: 'leaguehub__verein', name: 'info', auth: LEAGUE, steps: [{ click: 'p.info-line button.chk-btn' }], expect: '.info-panel .note' },
  // Vereinsübersicht (28.10.2026): Nachspielen einer Partie, das „+n“-Stellungsfenster einer Runde und „In der Partie zeigen“.
  // Die „+“-Stellung legt seed.mjs an (overviewMarkGameId).
  { of: 'leaguehub__verein-uebersicht', name: 'nachspielen', auth: LEAGUE,
    steps: [{ click: '.lu-board .bg-replay >> nth=0' }], expect: '.bg-replay-box lh-game-replay' },
  { of: 'leaguehub__verein-uebersicht', name: 'plus-fenster', auth: LEAGUE,
    steps: [{ click: '.ov-round .gb-mark >> nth=0' }, { waitFor: 'lh-marked-positions-dialog .mp-board' }],
    expect: dlg('lh-marked-positions-dialog', '.mp-board') },
  // Seit 0.865.0 öffnet das Fenster zum Lesen (Schlagworte + Bemerkung); Bearbeiten erst über den Bleistift.
  { of: 'leaguehub__verein-uebersicht', name: 'plus-fenster-bearbeiten', auth: LEAGUE,
    steps: [{ click: '.ov-round .gb-mark >> nth=0' }, { waitFor: 'lh-marked-positions-dialog .mp-board' },
      { click: 'lh-marked-positions-dialog button.mn-pencil' }],
    expect: 'lh-marked-positions-dialog textarea.mn-text' },
  { of: 'leaguehub__verein-uebersicht', name: 'in-partie-zeigen', auth: LEAGUE,
    steps: [{ click: '.ov-round .gb-mark >> nth=0' }, { waitFor: 'lh-marked-positions-dialog .mp-board' },
      { click: 'lh-marked-positions-dialog .mat-mdc-dialog-actions button.btn-link >> nth=0' }],
    expect: '.bg-replay-box lh-game-replay' },
  // Hochladen einer Partie, die es schon gibt (PGN einer Vereinspartie, seed.mjs `clubDupPgn`): Übersicht mit
  // „Schon vorhanden als Partie N“ (1.033.1). Der Entwurf (POST …/drafts) bleibt gestellt; die Übersicht selbst liest nur.
  { of: 'leaguehub__verein-neu', name: 'dublette', auth: LEAGUE,
    steps: [{ fill: 'lh-pgn-source-panel textarea', text: '{clubDupPgn}' }, { click: 'lh-pgn-source-panel button.btn-pri' },
      { waitFor: 'lh-club-import-review table' }],
    expect: 'lh-club-import-review table tr td.st' },
  { of: 'leaguehub__konten', name: 'info', auth: ['admin'], steps: [{ click: 'button.chk-btn[aria-label="Wie gesucht wird"]' }], expect: '.info-panel.sugg-info' },
  { of: 'leaguehub__start', name: 'prognose-info', auth: LEAGUE,
    steps: [{ click: 'lh-fixture button.chk-btn[aria-label="Wie die Prognose zustande kommt"]' }], expect: 'lh-fixture .info-panel' },
  { of: 'leaguehub__start-gespielt', name: 'brettmenue', auth: LEAGUE,
    steps: [{ click: 'lh-fixture td.pg button.more-btn >> nth=0' }], expect: MENU },
  // Endplatz-Prognose (1.062.0): Antippen der Spalte „Prognose“ klappt die Verteilung je Platz auf; (i) erklärt Modell + Backtest.
  // Die Ansichten auf Dev sind vor der Funktion gerechnet (kein `standings`) — dann eine gestellte Tabelle.
  { of: 'leaguehub__start', name: 'verteilung-offen', auth: LEAGUE, mock: LEAGUE_STANDINGS,
    steps: [{ click: 'lh-standings .fc-btn >> nth=0' }], expect: 'lh-standings .fc-dist' },
  { of: 'leaguehub__start', name: 'endplatz-info', auth: LEAGUE, mock: LEAGUE_STANDINGS,
    steps: [{ click: 'lh-standings button.chk-btn' }], expect: 'lh-standings .info-panel' },
  { of: 'leaguehub__verein-uebersicht', name: 'verteilung-offen', auth: LEAGUE, mock: LEAGUE_STANDINGS,
    steps: [{ click: 'lh-standings .fc-btn >> nth=0' }], expect: 'lh-standings .fc-dist' },
  { of: 'leaguehub__start', name: 'kader', auth: LEAGUE,
    steps: [{ click: 'lh-fixture details.roster > summary' }], expect: 'lh-fixture details.roster[open] .rtable' },

  // ---------------------------------------------------------------- ClubHub
  { of: 'clubhub__gruppen-clubGroupId', name: 'kinder-verwalten', auth: CLUB,
    steps: [{ click: 'details.manage-kids > summary' }], expect: 'details.manage-kids[open] section' },
  { of: 'clubhub__gruppen-clubGroupId', name: 'gruppe-aendern', auth: ['admin'],
    steps: [{ click: 'details.manage-group > summary' }], expect: 'details.manage-group[open] section.form' },
  { of: 'clubhub__kind-neu', name: 'leer', auth: CLUB,
    // Leerer Vorname: Fehler direkt unter dem Feld (p.err.need), die Statuszeile bleibt für Serverfehler.
    steps: [{ click: 'form.sheet.form .form-save button[type="submit"]' }], expect: 'form.sheet.form p.err.need' },
];

/**
 * POSTs, die nur LESEN (Puzzle-Vorrat für Endlos, KidHub-Endlos): sie gehen auch in Zuständen zum Server. Mit dem
 * gestellten „{}" wartete der Endlos-Start ewig auf Puzzles (Spinner im Bild).
 */
// Lese-POSTs (Körper = Abfrage, nichts wird geschrieben) gehen zum Server — ein Echo des Körpers bräche die App:
// same-game lieferte so ein Objekt statt einer Liste („a.filter is not a function“ im ⋮ der Partie, Volllauf 17.10.2026).
export const READ_POSTS = [/^\/api\/league\/club\/games\/preview$/, /^\/api\/puzzles\/random-batch$/, /^\/api\/kids\/endless\/batch$/, /^\/api\/game-analyses\/same-game$/];

/**
 * Was das Werkzeug in einem Zustand mit einer Anfrage tut: 'pass' (zum Server), 'once' (einmal zum Server, dann aus dem
 * Zwischenspeicher) oder 'stub' (selbst beantworten, Körper aus `stubBody`).
 */
export function writeDecision(route, method, pathname) {
  if (!route.steps || method === 'GET') return 'pass';
  if ((route.once ?? []).some(re => re.test(pathname))) return 'once';
  if (/^\/api\/auth\//.test(pathname)) return 'pass';
  if (method === 'POST' && READ_POSTS.some(re => re.test(pathname))) return 'pass';
  return 'stub';
}

/**
 * Antwort auf eine abgefangene schreibende Anfrage: der gesendete JSON-Körper zurück (PUT /api/kids/progress liefert den
 * Stand zurück — mit „{}" warf KidHub „e.levels is not iterable"), sonst „{}".
 */
export function stubBody(postData) {
  try { const v = JSON.parse(postData ?? ''); if (v && typeof v === 'object') return JSON.stringify(v); } catch { /* kein JSON */ }
  return '{}';
}

/** Gestellte Antwort eines Zustands (`mock`) für diese Anfrage, sonst `null`. Ohne `method` nur GET — Schreibendes regelt
 *  sonst {@link writeDecision}. */
export function mockFor(route, method, pathname) {
  return route.mock?.find(m => (m.method ?? 'GET') === method && m.path.test(pathname)) ?? null;
}

/** Körper der gestellten Antwort: fester `body` oder die mit `patch` geänderte echte Antwort (`realText`, JSON). */
export function mockBody(mock, realText) {
  if (!mock.patch) return JSON.stringify(mock.body ?? {});
  return JSON.stringify(mock.patch(JSON.parse(realText)));
}

/** Katalog-Routen um die Zustände erweitert: je Zustand eine abgeleitete Route mit `steps`. */
export function withStates(routes, routeId) {
  const byId = new Map(routes.map(r => [routeId(r), r]));
  const out = [];
  for (const s of STATES) {
    const base = byId.get(s.of);
    if (!base) throw new Error(`states.mjs: Zustand „${s.name}" hängt an unbekannter Route ${s.of}`);
    const baseLabel = s.of.slice(base.app.length + 2);
    out.push({ ...base, label: `${baseLabel}--${s.name}`, state: s.name, stateOf: s.of, steps: s.steps,
      stateAuth: s.auth ?? null, fresh: !!s.fresh, once: s.once ?? [], mock: s.mock ?? [], storage: s.storage ?? {},
      ...(s.expectedFailures ? { expectedFailures: [...(base.expectedFailures ?? []), ...s.expectedFailures] } : {}), expect: s.expect ?? null, main: s.main ?? null,
      foldExempt: s.main == null });
  }
  return out;
}

/**
 * Führt die Schritte aus. Gibt `null` zurück oder eine Fehlermeldung („Schritt 2 (click …): …").
 * `settle` wartet auf Netzruhe (wie nach dem Laden), damit Nachlade-Zustände (Lösung, Fehlermeldung) im Bild sind.
 */
export async function runSteps(page, steps, settle) {
  for (const [i, st] of steps.entries()) {
    const what = Object.entries(st).map(([k, v]) => `${k} ${v}`).join(', ');
    try {
      if (st.click) await page.locator(st.click).first().click({ timeout: 8000 });
      else if (st.clickIf) {
        const el = page.locator(st.clickIf).first();
        if (await el.isVisible().catch(() => false)) await el.click({ timeout: 8000 });
      }
      else if (st.select) await page.locator(st.select).first().selectOption(st.value, { timeout: 8000 });
      else if (st.fill) await page.locator(st.fill).first().fill(st.text ?? '', { timeout: 8000 });
      else if (st.press) await (st.sel ? page.locator(st.sel).first().press(st.press, { timeout: 8000 }) : page.keyboard.press(st.press));
      else if (st.hover) await page.locator(st.hover).first().hover({ timeout: 8000 });
      else if (st.blur) await page.locator(st.blur).first().evaluate(el => el.blur());
      else if (st.waitFor) await page.locator(st.waitFor).first().waitFor({ state: 'visible', timeout: 8000 });
      else if (st.wait) await page.waitForTimeout(st.wait);
      else if (st.canvasTap) await canvasTap(page, st.canvasTap, st.until);
      else if (st.move) await boardMove(page, st.move, st.board, st.drag);
      else throw new Error('unbekannter Schritt');
      await settle();
      await page.waitForTimeout(250);
    } catch (e) {
      return `Schritt ${i + 1} (${what}): ${String(e.message).split('\n')[0].slice(0, 200)}`;
    }
  }
  return null;
}

/** Etwas Gezeichnetes auf einer Zeichenfläche antippen (Karten-Pins): deckende Bildpunkte von der Mitte nach außen, bis `until` da ist. */
async function canvasTap(page, sel, until) {
  const spots = await page.locator(sel).first().evaluate(c => {
    c.scrollIntoView({ block: 'center', behavior: 'instant' });
    const box = c.getBoundingClientRect(); const host = c.closest('.leaflet-container')?.getBoundingClientRect() ?? box;
    const data = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    const k = box.width / c.width; const out = [];
    for (let y = 0; y < c.height; y += 3) for (let x = 0; x < c.width; x += 3) {
      if (data[(y * c.width + x) * 4 + 3] < 250) continue;
      const px = box.left + x * k, py = box.top + y * k;
      // Rand der Karte frei lassen: dort liegen Zoomknöpfe, Legende und Quellenangabe.
      if (px < host.left + 60 || px > host.right - 60 || py < host.top + 80 || py > host.bottom - 80 || py < 70 || py > innerHeight - 10) continue;
      if (document.elementFromPoint(px, py)?.closest('.leaflet-control')) continue;
      out.push({ x: px, y: py, d: Math.hypot(px - host.left - host.width / 2, py - host.top - host.height / 2) });
    }
    const near = [];
    for (const p of out.sort((a, b) => a.d - b.d)) if (near.every(q => Math.hypot(p.x - q.x, p.y - q.y) > 14)) { near.push(p); if (near.length === 8) break; }
    return near;
  });
  for (const p of spots) {
    await page.mouse.click(p.x, p.y);
    if (await page.locator(until).first().waitFor({ state: 'visible', timeout: 1200 }).then(() => true, () => false)) return;
  }
  throw new Error(`auf der Zeichenfläche nichts getroffen (${spots.length} Stellen)`);
}

/** Zug auf einem chessground-Brett: Feld anklicken, Zielfeld anklicken („f3" allein = nur antippen). Schwarz unten = `.orientation-black`. */
async function boardMove(page, uci, boardSel = 'cg-board', drag = false) {
  const board = page.locator(boardSel).first();
  await board.waitFor({ state: 'visible', timeout: 8000 });
  const black = await board.evaluate(el => !!el.closest('.orientation-black'));
  const point = async (s, scroll) => {
    const at = async () => {
      const box = await board.boundingBox({ timeout: 8000 });
      if (!box) throw new Error('Brett nicht sichtbar');
      return squareCenter(box, s, black);
    };
    const p = await at();
    // Feld außerhalb des Fensters (UI-Größe 150 %: Brett höher als der Laptop-Schirm) → hinscrollen, sonst ginge der Klick ins Leere.
    const off = scroll ? await page.evaluate(y => (y < 4 || y > innerHeight - 4 ? y - innerHeight / 2 : 0), p.y) : 0;
    if (!off) return p;
    await page.evaluate(d => window.scrollBy(0, d), off);
    await page.waitForTimeout(100);
    return at();
  };
  if (drag) {
    const a = await point(uci.slice(0, 2), true); const b = await point(uci.slice(2, 4), false);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y, { steps: 6 });
    await page.mouse.up();
    return;
  }
  for (const s of [uci.slice(0, 2), uci.slice(2, 4)].filter(Boolean)) {
    const p = await point(s, true);
    await page.mouse.click(p.x, p.y);
    await page.waitForTimeout(150);
  }
}

/** Mitte eines Felds („e2") in Seitenkoordinaten; `black` = Brett von Schwarz aus gesehen (a1 oben rechts). */
export function squareCenter(box, square, black = false) {
  const f = square.charCodeAt(0) - 97; const r = Number(square[1]) - 1;
  if (!(f >= 0 && f < 8 && r >= 0 && r < 8)) throw new Error(`kein Feld: ${square}`);
  const col = black ? 7 - f : f; const row = black ? r : 7 - r;
  return { x: box.x + (col + 0.5) * box.width / 8, y: box.y + (row + 0.5) * box.height / 8 };
}
