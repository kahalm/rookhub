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
/** Verlauf der beendeten Punktepartie, passend zum gestellten Rückblick (Züge 6–9). Die Stellung steht nur am letzten Zug: mehr zeigt das Brett ohne Blättern nicht. */
const GUESS_HISTORY = ('e4:e2e4 e5:e7e5 Nf3:g1f3 Nc6:b8c6 Bb5:f1b5 a6:a7a6 Ba4:b5a4 Nf6:g8f6 Qe2:d1e2 Be7:f8e7 '
  + 'O-O:e1g1 O-O:e8g8 Re1:f1e1 d6:d7d6 c3:c2c3 Bd7:c8d7 h3:h2h3').split(' ').map((m, ply, all) => ({
  ply, moveNumber: Math.floor(ply / 2) + 1, white: ply % 2 === 0, san: m.split(':')[0], uci: m.split(':')[1],
  fen: ply === all.length - 1 ? 'r2q1rk1/1ppbbppp/p1np1n2/4p3/B3P3/2P2N1P/PP1PQPP1/RNB1R1K1 b - - 0 9' : '' }));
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
/** Abgleich des Endspiel-Fortschritts (EndgameProgressDto): das Echo des gesendeten Rumpfs hat kein `own`, mergeAccount bräche ab.
 *  Jeder Zustand an einer /endgames-Seite, den angemeldete Konten sehen, braucht ihn. */
const ENDGAME_SYNC = { path: /^\/api\/endgames\/progress$/, method: 'PUT', body: { own: {}, others: {}, settings: {}, seq: 0, full: false } };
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

// ---------------------------------------------------------------- Hilfen für die am 30.12.2026 ergänzten Ansichten
/** Beleg-Stelle eines Zuges aus /plans (Stellung NACH dem Halbzug). */
const planSpot = e => ({ line: e.lines[0], ply: e.ply, lines: e.lines.length });
/** Merkregeln zu ECHTEN Zügen des Kapitels stellen (drei Linien im Testrepertoire ergeben kaum eine): eine mit drei
 *  Begründungen, eine Reihenfolge-Regel, eine selbstverständliche. Bretter und Züge bleiben die des Repertoires. */
const planRules = c => {
  const own = c.events.filter(e => e.ply >= c.commonPlies);
  const seen = new Set();
  const [a, b, d] = own.filter(e => { const k = e.origin + e.san; return seen.has(k) ? false : seen.add(k); });
  if (!a || !b || !d) return c;
  const foe = c.color === 'w' ? 'Pe5' : 'Pe4';
  const rule = (e, over) => ({ group: 'w|' + e.origin + '|' + e.san, kind: 'where', origin: e.origin, piece: e.piece, san: e.san, negated: false,
    feature: 'o:' + foe, hits: 3, total: 3, missed: 0, base: 3, level: 0, weak: false, evidence: own.filter(x => x.san === e.san).slice(0, 4).map(planSpot),
    exceptions: [], counter: [planSpot(d)], otherwise: [], ...over });
  const key = (e, tail) => 'w|' + e.origin + '|' + e.san + '|' + tail;
  return { ...c, rules: [
    rule(a, { key: key(a, 'o:' + foe + '|+'), same: [{ key: key(a, 'o:Nc6|+'), feature: 'o:Nc6', negated: false }, { key: key(a, 'm:O-O|-'), feature: 'm:O-O', negated: true }] }),
    rule(b, { key: 'o|' + b.san + '|' + a.san, group: 'o|' + b.san + '|' + a.san, kind: 'order', feature: null, other: a.san, weak: true }),
    rule(d, { key: key(d, 'm:O-O|+'), feature: 'm:O-O', obvious: true }),
  ] };
};
const PLAN_RULES = { path: /^\/api\/repertoires\/\d+\/plans$/, patch: planRules };
/** Festgehaltene Merkregeln: übernommen mit eigenem Wortlaut und Notiz, eigene Regel mit Brett, eine verworfene. */
const savedRule = (key, over) => ({ key, group: key, kind: 'where', origin: 'g1', piece: 'N', san: 'Nf3', feature: 'o:Pe5', negated: false, hits: 3, total: 3, missed: 0,
  base: 3, level: 0, weak: false, evidence: [{ line: 0, ply: 4, lines: 2 }], exceptions: [], counter: [], otherwise: [], ...over });
const PLAN_SAVED = { path: /^\/api\/repertoires\/\d+\/plans\/rules$/, body: [
  { id: 1, key: 'w|z1|kept|1', dismissed: false, text: 'Erst entwickeln, dann im Zentrum spielen.', note: 'Gilt auch nach Zugumstellung.', updatedAt: '2026-12-24T10:00:00Z', rule: savedRule('w|z1|kept|1') },
  { id: 2, key: 'x|sweep', dismissed: false, text: 'Den Läufer nach dem Rückzug behalten.', note: null, updatedAt: '2026-12-24T10:05:00Z', positions: [],
    rule: savedRule('x|sweep', { kind: 'own', origin: null, piece: null, feature: null, san: '', hits: 1, total: 1 }) },
  { id: 3, key: 'w|z1|off|1', dismissed: true, text: null, note: null, updatedAt: '2026-12-24T10:10:00Z', rule: savedRule('w|z1|off|1', { san: 'O-O', origin: 'e1', piece: 'K', feature: 'm:Nf3' }) }] };
/** Das eigene Kapitel umbenannt: zwei Regeln hängen noch am alten Namen. */
const PLAN_ORPHANS = { path: /^\/api\/repertoires\/\d+\/plans\/chapters$/, patch: j => ({ ...j, orphans: [{ chapter: 'Italienisch (alt)', rules: 2 }] }) };
/** Kommentare zur Stellung (die Test-Repertoires haben keine). */
const TREE_COMMENTS = { path: /^\/api\/repertoires\/position-comments$/, method: 'POST', body: { pendingRepertoires: 0, truncated: false, comments: [
  { text: 'Schwarz besetzt das Zentrum und öffnet Dame und Läufer. Weiß entwickelt jetzt den Springer und greift e5 an.', kind: 'chapter',
    places: [{ repertoireId: 1, repertoireName: 'Weiß: Italienisch + Alapin', shared: false, chapter: 'Italienisch', lineName: 'Giuoco Pianissimo', gameIndex: 0, ply: 2, lineCount: 2, kind: 'chapter' }] },
  { text: 'Hier ist auch das Königsgambit möglich.', kind: 'variation',
    places: [{ repertoireId: 1, repertoireName: 'Weiß: Italienisch + Alapin', shared: false, chapter: 'Italienisch', lineName: 'Zweispringerspiel', gameIndex: 1, ply: 2, lineCount: 1, kind: 'variation' }] }] } };
/** Optionen des Gesamtbaums: am Handy im Reiter „Optionen“, sonst im Kopf der Seite. */
const TREE_OPTIONS = { clickIf: 'app-bottom-tabs button.tab-options' };
const CARD_MENU = '.rep-card .rep-actions button.mat-mdc-menu-trigger';
// --- Hilfskonstanten (oben in states.mjs, hinter woodpeckerDue) ---
const wpPlan = woodpecker('solving')[0].body[0];
const WP_CYCLE_2 = { ...wpPlan.cycles[0], number: 2, targetDays: 14, startedAt: '2026-12-05T08:00:00Z', deadline: '2026-12-19T08:00:00Z',
  finishedAt: null, attempted: 60, solved: 52, timeSeconds: 3900, hinted: 1, solvedWithHint: 1, colorsSwapped: true };
const uvideo = (id, over = {}) => ({ id, source: 'chessable', vimeoId: null, title: null, courseId: '1', courseTitle: 'Rook Endgames', chapterId: '1',
  chapterTitle: 'Basics', chapterNo: 1, lessonId: String(id), lessonTitle: `Lesson ${id}`, lessonNo: id, durationSec: 754, height: 1080,
  sizeBytes: 182000000, subtitleLangs: ['en'], createdAt: '2026-11-20T10:00:00Z', shared: false, progress: null, ...over });
const uvProgress = (positionSec, watched) => ({ positionSec, durationSec: 754, watched, watchedAt: watched ? '2026-11-21T10:00:00Z' : null, updatedAt: '2026-11-21T10:00:00Z' });
const UVIDEOS = [uvideo(1, { progress: uvProgress(754, true) }), uvideo(2, { progress: uvProgress(300, false) }), uvideo(3),
  uvideo(4, { shared: true, createdAt: null, courseId: '2', courseTitle: 'Shared Opening Course', chapterTitle: null, chapterNo: null, chapterId: null })];
// Form wie sampleReview() in features/year-review/year-review.testing.ts
const REVIEW = { year: 2026, name: 'Magda Muster', running: true, from: '2026-01-01', through: '2026-11-30',
  time: { totalSeconds: 40000, puzzleSeconds: 20000, courseSeconds: 10000, woodpeckerSeconds: 0, chessableSeconds: 4000, blitzSeconds: 0, rapidSeconds: 0,
    classicalSeconds: 0, lessonSeconds: 0, rctSeconds: 0, offlineSeconds: 6000, chessableMoves: 0 },
  days: [{ date: '2026-03-01', level: 1 }, { date: '2026-03-02', level: 5 }], streak: { days: 2, from: '2026-03-01', to: '2026-03-02' },
  solved: { total: 120, months: [0, 0, 100, 20, 0, 0, 0, 0, 0, 0, 0, 0], accuracy: 71.6 }, hourMinutes: Array.from({ length: 24 }, (_, i) => (i === 20 ? 90 : 0)),
  ratings: [{ source: 'fide', current: 1812, peak: 1830, peakDate: '2026-02-01', points: [{ date: '2026-01-01', value: 1830 }, { date: '2026-04-01', value: 1812 }] }],
  courses: [{ name: 'Endspiele', seconds: 9000 }], games: { chessCom: 40, lichess: null, league: 3, tournament: 4 },
  bestWin: { opponent: 'Beispiel, Bert', opponentTitle: 'FM', opponentRating: 2301, ownRating: 1812, ownWhite: false, date: '2026-05-01', event: 'Open',
    fen: '6k1/5ppp/8/8/8/8/5PPP/3r2K1 w - - 0 31', lastMove: 'd8d1', moves: 30 } };
const OWN_REVIEW = { path: /^\/api\/year-review\/\d+$/, body: { review: REVIEW, shareToken: 'beispiel', firstYear: 2025, externalPending: false,
  externalFailed: [], externalMissing: ['lichess'], settings: { extraOfflineMinutes: 6000, chessableMinutes: null, chessableMoves: null,
    chessableStreakFrom: null, chessableStreakTo: null, bestWinGameId: null, bestWinTitle: null, hideOpponent: false } } };
// Hilfskonstante, oben in states.mjs einfügen (vor STATES): Stufe mit fester erster Aufgabe, Schwarz a7a6, Weiß setzt mit Td8 matt.
const KID_MATE = [{ path: /^\/api\/kids\/levels\/1$/, patch: d => ({ ...d, puzzles: [{ ...d.puzzles[0],
  fen: '6k1/pp3ppp/8/8/8/8/5PPP/3R2K1 b - - 0 1', moves: 'a7a6 d1d8' }, ...d.puzzles.slice(1)] }) }];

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
  { of: 'rookhub__endgames-queen', name: 'anleitung', mock: [ENDGAME_SYNC], steps: [{ click: 'app-endgame-guide-button button' }], expect: 'app-endgame-guide-dialog app-endgame-guide-example' },
  { of: 'rookhub__endgames-duel-queen-rook', name: 'anleitung', mock: [ENDGAME_SYNC], steps: [{ click: 'app-endgame-guide-button button' }], expect: 'app-endgame-guide-dialog app-endgame-guide-example' },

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
    // Lernen als Lesetext (1.238.0): jeder Zug wartet auf „Weiter“ (Leertaste), danach steht der nächste Zug im Text.
    steps: [{ waitFor: '.learn-text app-reading-moves' }, { press: 'Space' }, { wait: 600 }], expect: '.learn-text app-reading-moves' },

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
  { of: 'rookhub__ebooks-diagramme', name: 'stellung-korrigieren', auth: LOGGED_IN,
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

  // ================================================================ Ergänzt 30.12.2026: Ansichten, die im Katalog fehlten
  // ---------------------------------------------------------------- Repertoire
  // ---- Pläne
  // Figur auf dem Ausgangsbrett angetippt (Läufer f1): Zielfelder mit Häufigkeit, Grund und Beispielbrettern.
  { of: 'rookhub__repertoires-repertoireId-plans', name: 'figur', auth: LOGGED_IN,
    steps: [{ move: 'f1', board: '.start-board cg-board' }], expect: 'app-plan-piece-view section.target' },
  // „Andere Begründung“ aufgeklappt: Liste mit Kästchen, welche Merkmale den Zug ebenso erklären.
  { of: 'rookhub__repertoires-plans-regeln', name: 'begruendungen', auth: LOGGED_IN, mock: [PLAN_RULES],
    steps: [{ click: 'app-plan-rules-view button.reasons' }], expect: 'app-plan-rule-reasons .list mat-checkbox' },
  // „Umformulieren“: Textfeld mit dem vorgeschlagenen Satz unter der Regel.
  { of: 'rookhub__repertoires-plans-regeln', name: 'umformulieren', auth: LOGGED_IN, mock: [PLAN_RULES],
    steps: [{ click: 'app-plan-rules-view button.reword' }], expect: 'app-plan-rule-actions form.edit textarea[name="text"]' },
  // Eingeklappte selbstverständliche Regeln aufgeklappt, mit Erklärsatz.
  { of: 'rookhub__repertoires-plans-regeln', name: 'selbstverstaendlich', auth: LOGGED_IN, mock: [PLAN_RULES],
    steps: [{ click: 'app-plan-rules-view button.obvious' }], expect: 'app-plan-rules-view button.obvious[aria-expanded="true"]' },
  // Festgehaltene Regeln (eigener Wortlaut + Notiz, eigene Regel), verworfene aufgeklappt, Hinweis auf Regeln eines umbenannten Kapitels.
  { of: 'rookhub__repertoires-plans-regeln', name: 'festgehalten', auth: LOGGED_IN, mock: [PLAN_RULES, PLAN_SAVED, PLAN_ORPHANS],
    steps: [{ click: 'app-plan-saved-list section.dismissed > button' }], expect: 'app-plan-saved-list app-plan-rule.off' },
  // Übernommene Regel bearbeiten: Wortlaut und Notiz.
  { of: 'rookhub__repertoires-plans-regeln', name: 'notiz', auth: LOGGED_IN, mock: [PLAN_RULES, PLAN_SAVED],
    steps: [{ click: 'app-plan-saved-list app-plan-rule button:has(mat-icon:text-is("edit"))' }], expect: 'app-plan-saved-list form.edit textarea[name="note"]' },
  // Eigene Merkregel mit angehängtem Brett; oben die Ablage mit dem angepinnten Brett.
  { of: 'rookhub__repertoires-plans-regeln', name: 'eigene-regel', auth: LOGGED_IN, mock: [PLAN_RULES],
    steps: [{ click: 'app-plan-rule-spots .tools button[aria-expanded]' }, { click: 'app-plan-spot-card button.pin' },
      { click: 'app-plan-saved-list button.add' }, { click: 'app-plan-own-rule .attach button' }], expect: 'app-plan-own-rule .attached app-plan-spot-card' },

  // ---- Gesamtbaum (braucht die Ergänzung von READ_POSTS)
  // Auswahl der Repertoires, die der Baum zusammenfasst.
  { of: 'rookhub__repertoires-merged-tree', name: 'auswahl', auth: LOGGED_IN,
    steps: [TREE_OPTIONS, { click: '.merged-tree button.choose' }], expect: dlg('app-merged-tree-select-dialog', 'mat-checkbox.rep') },
  // „Schreiben in“: wohin neue Züge gehen.
  { of: 'rookhub__repertoires-merged-tree', name: 'schreiben-in', auth: LOGGED_IN,
    steps: [TREE_OPTIONS, { click: '.merged-tree button.write-target' }], expect: dlg('app-write-target-dialog') },
  // Nur Handy verschieden: Reiter „Optionen“ (Zeilen und Schalter); breit steht dieselbe Leiste unter dem Brett.
  { of: 'rookhub__repertoires-merged-tree', name: 'optionen', auth: LOGGED_IN,
    steps: [TREE_OPTIONS], expect: '.merged-tree .database-toggle' },
  // Datenbankzüge eingeblendet und nach Häufigkeit sortiert (Geräte-Einstellungen).
  { of: 'rookhub__repertoires-merged-tree', name: 'datenbankzuege', auth: LOGGED_IN,
    storage: { 'rh.repertoire.treeDatabaseMoves': '1', 'rh.repertoire.treeSort': 'popularity' },
    steps: [{ waitFor: '.merged-tree .child-item.database-only' }], expect: '.merged-tree .child-item.database-only' },
  // Kommentare und Linien dieser Stellung: Handy im Reiter „Linien“, breit zwei aufgeklappte Zeilen neben dem Brett.
  { of: 'rookhub__repertoires-merged-tree-stellung', name: 'kommentare-linien', auth: LOGGED_IN, mock: [TREE_COMMENTS],
    steps: [{ clickIf: 'app-bottom-tabs button.tab-lines' }, { clickIf: '.comments-panel button.toggle[aria-expanded="false"]' },
      { clickIf: '.lines-panel button.pr-toggle[aria-expanded="false"]' }], expect: 'app-position-comments .comment' },
  // Entwurf: ein Zug, den kein Repertoire kennt, wartet auf Speichern (Handy: Leiste unten statt der Reiter).
  { of: 'rookhub__repertoires-merged-tree-stellung', name: 'entwurf', auth: LOGGED_IN,
    steps: [{ move: 'a2a3', board: '.merged-tree cg-board' }, { waitFor: '.merged-tree .draft-bar' }], expect: '.merged-tree .draft-bar' },
  // „Ab hier trainieren“: Handy im Reiter „Trainieren“, breit das Menü mit beiden Arten.
  { of: 'rookhub__repertoires-merged-tree-stellung', name: 'trainieren', auth: LOGGED_IN,
    steps: [{ clickIf: 'app-bottom-tabs button.tab-train' }, { clickIf: '.merged-tree button.train-here' }],
    expect: ':is(.train-tab .train-mode, .mat-mdc-menu-panel .train-positions)' },
  // Spielerfilter samt Partienliste. Nur Admin: braucht prep.view; der Dialog bietet zuletzt vorbereitete Spieler an.
  { of: 'rookhub__repertoires-merged-tree', name: 'spieler-partien', auth: ['admin'],
    steps: [TREE_OPTIONS, { click: '.merged-tree :is(button.choose-player, button.opt-player)' }, { click: 'app-tree-player-dialog button.player' },
      { clickIf: 'app-bottom-tabs button.tab-moves' }, { click: 'app-repertoire-tree .pop-open' }], expect: 'app-tree-player-games .to-moves' },
  // Stellungen üben: falscher Zug, mit „Nochmal“ und „Lösung zeigen“.
  { of: 'rookhub__repertoires-tree-train-stellung', name: 'falsch', auth: LOGGED_IN,
    steps: [{ move: 'a2a3', board: '.merged-train cg-board' }], expect: '.merged-train .status.wrong' },
  // Auswertung danach, mit der falsch beantworteten Stellung.
  { of: 'rookhub__repertoires-tree-train-stellung', name: 'auswertung', auth: LOGGED_IN,
    steps: [{ move: 'a2a3', board: '.merged-train cg-board' }, { click: '.merged-train button.finish' }], expect: '.merged-train .summary' },

  // ---- Übersicht
  // „Als Baum herunterladen“ fragt: ganzes Repertoire oder je Kapitel.
  { of: 'rookhub__repertoires', name: 'baum-herunterladen', auth: LOGGED_IN,
    steps: [{ click: CARD_MENU }, { click: '.mat-mdc-menu-panel button.download-tree' }], expect: dlg('app-tree-scope-dialog', '[data-testid="tree-scope-chapter"]') },
  // Schloss an der ersten Karte, ihr Menü offen mit gesetztem Häkchen „Eigene Änderungen sperren“.
  { of: 'rookhub__repertoires', name: 'gesperrt', auth: LOGGED_IN,
    mock: [{ path: /^\/api\/repertoires$/, patch: j => j.map((x, i) => i === 0 ? { ...x, isShared: false, ownEditsLocked: true } : x) }],
    steps: [{ click: '.rep-card:has(.lock-badge) .rep-actions button.mat-mdc-menu-trigger' }], expect: '.mat-mdc-menu-panel .lock-item[aria-checked="true"]' },
  // Offline-Modus eingeschaltet (nicht: Server weg): Schalter an, nur die gespeicherten Kopien.
  { of: 'rookhub__repertoires', name: 'offline-modus', auth: LOGGED_IN,
    storage: { rookhub_offline_mode: '1', ...Object.fromEntries([OFFLINE_REP(900001, 'Weiß: Italienisch + Alapin', 'Opening'), OFFLINE_REP(900002, 'Grundendspiele', 'Endgame')]) },
    steps: [{ waitFor: 'mat-slide-toggle.offline-mode' }], expect: '.offline-banner' },

  // ---- Ein Repertoire
  // Linie geöffnet: Leseansicht (1.236.0) statt Linienliste, Kommentar neben dem Brett, Züge im Lesetext.
  { of: 'rookhub__repertoires-repertoireId', name: 'linie-offen', auth: LOGGED_IN,
    steps: [{ click: 'app-repertoire-lines .line-main' }], expect: 'app-reading-view app-chess-board' },
  // Rückfrage „Trainingsfortschritt dieses Kapitels zurücksetzen“ (nie bestätigen).
  { of: 'rookhub__repertoires-repertoireId', name: 'kapitel-zuruecksetzen', auth: LOGGED_IN,
    steps: [{ click: '.chapter-head button.mat-mdc-menu-trigger' }, { click: '.mat-mdc-menu-panel button.chapter-reset' }],
    expect: dlg('app-confirm-dialog', '.confirm-text') },
  // Bearbeiten bei gesperrten eigenen Änderungen: Hinweis, Upload-Feld und Schalter „Linien aus Baum“ ausgegraut.
  { of: 'rookhub__repertoires-edit', name: 'gesperrt', auth: LOGGED_IN,
    mock: [{ path: /^\/api\/repertoires\/\d+$/, patch: x => ({ ...x, ownEditsLocked: true }) }],
    steps: [{ waitFor: 'app-repertoire-edit .upload-area.disabled' }], expect: 'app-repertoire-edit .lock-note' },
  // Chessable-Repertoire ohne PGN: beide Wege, es zu füllen.
  { of: 'rookhub__repertoires-edit', name: 'chessable-leer', auth: LOGGED_IN,
    mock: [{ path: /^\/api\/repertoires\/\d+$/, patch: x => ({ ...x, files: [], chessableCourseId: '12345' }) }],
    steps: [{ waitFor: 'app-repertoire-edit .chessable-empty' }], expect: 'app-repertoire-edit .chessable-empty button.choose-pgn' },
  // Linien wiederholen: falscher Zug mit „Nochmal“, „Mausrutscher“, „Lösung zeigen“.
  { of: 'rookhub__repertoires-train-stellung', name: 'falsch', auth: ['user'],   // das Admin-Repertoire enthält die Stellung nicht (dort der Leerzustand der Route)
    steps: [{ move: 'a2a3', board: '.play app-puzzle-board cg-board' }, { waitFor: '.feedback.wrong' }], expect: '.feedback.wrong .retry-wrong' },

  // ---- Karteikarten, geteilte Linie, gemerkte Stellungen
  // Karte umgedreht: Züge und Schlusskommentar.
  { of: 'rookhub__repertoires-repertoireId-flashcards', name: 'umgedreht', auth: LOGGED_IN,
    steps: [{ click: '.fc-study-nav button:has(mat-icon:text-is("flip"))' }], expect: '.fc-flip.fc-flip--flipped' },
  // Druckansicht: Vorder- und Rückseitenblätter.
  { of: 'rookhub__repertoires-repertoireId-flashcards', name: 'druck', auth: LOGGED_IN,
    steps: [{ click: '.fc-toolbar button:has(mat-icon:text-is("print"))' }], expect: '.fc-sheets .fc-card--front' },
  // Geteiltes Kapitel: Linienwahl über der Partie (Dev teilt nur eine einzelne Linie).
  { of: 'rookhub__l-lineToken', name: 'kapitel',
    mock: [{ path: /^\/api\/repertoires\/shared-line\/[^/]+$/, patch: x => ({ ...x, title: 'Italienisch', isChapter: true, pgn: [
      '[Event "Italienisch"]\n[White "Giuoco Pianissimo"]\n[Black "Italienisch"]\n[Result "*"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. c3 Nf6 5. d3 d6 *',
      '[Event "Italienisch"]\n[White "Zweispringerspiel"]\n[Black "Italienisch"]\n[Result "*"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bc4 Nf6 4. d3 Be7 5. O-O O-O *'].join('\n\n') }) }],
    steps: [{ click: '.line-picker .line-select mat-select' }, { click: '.cdk-overlay-pane mat-option >> nth=1' }], expect: '.line-picker .line-select mat-select:has-text("O-O")' },   // der Zähler daneben fehlt am Handy
  // Gemerkte Stellungen: eine mit fertiger Analyse, eine zur Analyse angehakt (Auswahlleiste aktiv).
  { of: 'rookhub__remembered', name: 'auswahl', auth: LOGGED_IN,
    mock: [{ path: /^\/api\/extension\/remembered-lines$/, body: [
      { id: 1, fen: 'r1bqkb1r/pppp1ppp/2n2n2/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4', courseId: null, courseName: 'Italienisch', sourceUrl: null, createdAt: '2026-12-01T10:00:00Z',
        analysis: { jobId: 1, status: 'done', reachedDepth: 30, targetDepth: 30, multiPv: 3, evalText: '+0.25', updatedAt: '2026-12-01T11:00:00Z' } },
      { id: 2, fen: 'rnbqkbnr/pp2pppp/2p5/3p4/3PP3/8/PPP2PPP/RNBQKBNR w KQkq - 0 3', courseId: null, courseName: 'Caro-Kann', sourceUrl: null, createdAt: '2026-12-02T10:00:00Z', analysis: null }] }],
    steps: [{ click: 'mat-card.item mat-checkbox.pick input' }], expect: '.select-bar.active' },
  // ---------------------------------------------------------------- Partien, Analyse, Vorbereitung, Punktepartie
  // Tastenübersicht (Taste ?; auf jeder Breite, das Tastatur-Symbol der Kopfleiste gibt es nur mit Maus).
  { of: 'rookhub__analysis', name: 'tasten', steps: [{ press: '?' }], expect: dlg('app-shortcut-overview', '[mat-dialog-title]') },
  // „Stellung aufbauen“: Brett mit Figurenleisten statt des Analysebretts.
  { of: 'rookhub__analysis', name: 'stellung-aufbauen', steps: [{ click: '#board-tab-setup' }, { click: '.io-actions button:has(mat-icon:text-is("grid_view"))' }],
    expect: 'app-position-setup.editor-full .ps-board' },
  // „Stellung aus Bild“: Fenster mit Bildauswahl (Dienst als eingeschaltet gestellt).
  { of: 'rookhub__analysis', name: 'stellung-aus-bild', auth: LOGGED_IN,
    mock: [{ path: /^\/api\/board-photo\/status$/, body: { available: true, blocked: null, dailyLimit: 20, usedToday: 0, unlimited: false } }],
    steps: [{ click: '#board-tab-setup' }, { click: 'app-board-photo-button button' }], expect: dlg('app-board-photo-dialog', '.bp-pick') },
  // Eröffnungs-Explorer mit offenem Filter: Wertungs- und Tempo-Chips (gibt es nur bei der Lichess-Datenbank).
  { of: 'rookhub__analysis', name: 'explorer-filter', auth: LOGGED_IN,
    steps: [{ click: '#board-tab-lookup' }, { click: 'app-opening-explorer mat-button-toggle[value="lichess"] button' }, { click: 'app-opening-explorer button:has(mat-icon:text-is("tune"))' }],
    expect: 'app-opening-explorer .chips .chip' },
  // Maia-Karte neben dem Brett (Stärke, Start); „Start“ nie klicken, das lädt das Modell.
  { of: 'rookhub__analysis', name: 'maia-karte', steps: [{ click: 'app-position-menu button.position-menu-btn' }, { click: '.mat-mdc-menu-panel button.pm-sparring' }],
    expect: 'app-maia-sparring-card .maia-card' },
  // Zugwahl beim Blättern: an einer Abzweigung steht die Auswahl Hauptzug / Nebenvariante über dem Brett.
  { of: 'rookhub__analysis', name: 'zugwahl', steps: [{ click: '#board-tab-setup' }, { fill: '#board-panel-setup textarea', text: '1. e4 (1. d4 d5) e5 2. Nf3 *' },
      { click: '.pgn-actions button:has(mat-icon:text-is("upload"))' }, { press: 'Home' }, { press: 'ArrowRight' }],
    expect: '.next-choice .next-choice-opt' },
  // „Gemeinsam analysieren“: Fenster zum Eröffnen eines Raums (nicht absenden).
  { of: 'rookhub__analysis', name: 'raum-anlegen', steps: [{ click: '.header-actions button.room-btn' }], expect: dlg('app-room-create-dialog') },
  // Analyseraum teilen: Fenster mit QR-Code und Links.
  { of: 'rookhub__analysis-room', name: 'teilen', once: [/^\/api\/analysis-rooms\/[^/]+\/ops$/],   // Beitritt echt, sonst lehnt der Strom ab (403)
    steps: [{ click: '.header-actions button.share-btn' }], expect: dlg('app-room-share-dialog', '[mat-dialog-title]') },
  // Hintergrundaufträge mit Einträgen (fertig, gescheitert), der erste aufgeklappt: Brett, Linien, Tiefe/Linien ändern.
  { of: 'rookhub__analysis-jobs', name: 'auftrag-offen', auth: LOGGED_IN,
    mock: [{ path: /^\/api\/analysis-jobs$/, body: [
      { ...deepJob(9101, 'sf', 40, { depth: 40, pvs: [{ moves: ['e7e5', 'g1f3', 'b8c6'], cp: 28 }, { moves: ['c7c5', 'g1f3'], cp: 34 }] }), title: 'Testdorf – Musterstadt' },
      { ...deepJob(9102, 'sf', 45, {}), title: 'Beispielheim – Testdorf', status: 'failed', reachedDepth: 0, resultJson: null, lastError: 'Engine nicht erreichbar' }] }],
    steps: [{ click: 'mat-card.job button.job-open' }], expect: '.job-body .line-row' },
  // Züge vergleichen: aufgeklappter Abschnitt „Was, wenn …?“ mit Zusatzlinien (1.224.0; der Dev-Vergleich ist älter).
  { of: 'rookhub__analysis-compare-comparisonId', name: 'was-waere-wenn', auth: LOGGED_IN,
    mock: [{ path: /^\/api\/move-comparisons\/\d+$/, body: { id: 1, fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', title: null, depth: 24,
      status: 'done', error: null, whiteToMove: true, bestUci: 'e2e4', language: 'de', explanationsAvailable: true, pending: 0, total: 6,
      createdAt: '2026-12-28T10:00:00Z', finishedAt: '2026-12-28T10:03:00Z', candidates: [
        { uci: 'e2e4', san: 'e4', state: 'done', depth: 24, evalText: '+0.32', isBest: true, tests: [], explanation: null, whatIfs: [],
          replies: [{ uci: 'e7e5', san: 'e5', evalText: '+0.32', line: ['e5', 'Nf3', 'Nc6'] }] },
        { uci: 'f2f3', san: 'f3', state: 'done', depth: 24, evalText: '-0.71', isBest: false, explanation: 'Der Zug schwächt den König und nimmt dem Springer das Feld f3.',
          replies: [{ uci: 'e7e5', san: 'e5', evalText: '-0.71', line: ['e5', 'e4', 'Nf6'] }],
          tests: [{ replyUci: 'e7e5', replySan: 'e5', state: 'done', depth: 24, evalText: '+0.32', line: ['Nf3', 'Nc6'] }],
          whatIfs: [{ kind: 'defence', path: ['e5'], san: 'Nc3', evalText: '-0.85', line: ['d5', 'e3', 'Nf6'] },
            { kind: 'bestMoveTry', path: [], san: 'f6', evalText: '+0.95', line: ['d4', 'e6', 'Nc3'] }] }] } }],
    steps: [{ click: 'button.wi-toggle' }], expect: '.wi .wi-row' },
  // „Eigene Fehler nachspielen“ auf der Partieseite: Aufgabe neben (Handy: unter) dem Brett.
  { of: 'rookhub__games-analyzed', name: 'fehler-nachspielen', auth: LOGGED_IN, steps: [{ click: '.header-actions button.mistakes' }],
    expect: 'app-mistakes-trainer.trainer-slot .prompt' },
  // Live-Engine auf der Partieseite eingeschaltet: Leiste mit Bewertung und Linien.
  { of: 'rookhub__games-analyzed', name: 'live-engine', auth: LOGGED_IN, steps: [{ click: 'button.live-toggle' }], expect: 'app-live-engine-panel section.live' },
  // Partie-Rückblick mit aufgeklappter Bewertungskurve.
  { of: 'rookhub__games-analyzed', name: 'auswertungskurve', auth: LOGGED_IN, steps: [{ click: 'app-game-review button.title' }], expect: 'app-game-review app-eval-graph' },
  // „Ähnliche Meisterpartien“ aufgeklappt: eine spielbare, eine erst anzufordernde Partie.
  { of: 'rookhub__games-analyzed', name: 'aehnliche-meisterpartien', auth: LOGGED_IN,
    mock: [{ path: /^\/api\/games\/\d+\/similar$/, body: { opening: 'Italienisch', sharedPlies: 6, sharedLine: '1.e4 e5 2.Nf3 Nc6 3.Bc4 Bc5', items: [
      { sharedPlies: 6, lastSharedMove: '3...Bc5', masterMove: '4.c3', gameMove: '4.d3', game: { id: 9201, white: 'Muster, Anna', black: 'Beispiel, Bernd', whiteElo: 2710, blackElo: 2695,
        result: '1-0', event: 'Testturnier', playedOn: '2019-05-04', eco: 'C53', plyCount: 82, annotator: null, commentedPlies: 14, commentChars: 2100, languages: 'en',
        score: 81, sourceTitle: null, inPool: true, requested: false, gameAnalysisId: 9301 } },
      { sharedPlies: 6, lastSharedMove: '3...Bc5', masterMove: '4.O-O', gameMove: '4.d3', game: { id: 9202, white: 'Probe, Clara', black: 'Muster, Anna', whiteElo: null, blackElo: null,
        result: '1/2-1/2', event: 'Testturnier', playedOn: null, eco: 'C50', plyCount: 60, annotator: null, commentedPlies: 9, commentChars: 900, languages: 'en',
        score: 62, sourceTitle: null, inPool: false, requested: false, gameAnalysisId: null } }] } }],
    steps: [{ click: 'app-similar-games summary' }], expect: 'app-similar-games .row .actions button.play' },
  // Fehler-Sammlung: gestartetes Training über mehrere Partien.
  { of: 'rookhub__games-mistakes', name: 'training', auth: LOGGED_IN, steps: [{ click: '.page button.start' }], expect: 'app-mistakes-trainer.trainer .prompt' },
  // Meisterpartie im Partiefenster; am Handy fester Rahmen mit Reitern unten (Kommentar vorne).
  { of: 'rookhub__master-games', name: 'partiefenster', auth: LOGGED_IN, steps: [{ click: '.mg-page .game button.game-main' }], expect: 'app-pgn-viewer .board-wrap app-chess-board' },
  // Dasselbe Fenster mit der Zugliste (am Handy hinter dem Reiter „Züge“, breit ohnehin sichtbar).
  { of: 'rookhub__master-games', name: 'partiefenster-zuege', auth: LOGGED_IN,
    steps: [{ click: '.mg-page .game button.game-main' }, { waitFor: 'app-pgn-viewer .board-wrap app-chess-board' }, { clickIf: 'app-pgn-viewer button.tab-moves' }],
    expect: 'app-pgn-viewer .moves-box app-reading-moves' },
  // Spielervorbereitung: aufgeklappter Eröffnungsbaum mit Brett und Zugtabelle (braucht prep.view → nur Admin).
  { of: 'rookhub__prep-prepId', name: 'eroeffnungsbaum', auth: ['admin'], steps: [{ clickIf: 'button.ctl-tools' }, { click: 'button.tree-toggle' }], expect: 'lh-opening-tree .tree-board' },
  // Spielervorbereitung: letzte Partie auf dem Brett nachspielen.
  { of: 'rookhub__prep-prepId', name: 'partie-nachspielen', auth: ['admin'], steps: [{ click: 'table.recent tr[role="button"]' }], expect: 'lh-game-replay .replay-board' },
  // Punktepartie: Stellungsfilter mit Brett und Zugliste des Eröffnungsbaums.
  { of: 'rookhub__guess', name: 'stellungsfilter', steps: [{ click: '.header-actions button:has(mat-icon:text-is("account_tree"))' }], expect: dlg('app-position-filter-dialog', '.mlist') },
  // Punktepartie beendet: Schlussstellung, Punktestand und Rückblick Zug für Zug. Ohne Verlauf gäbe es kein Brett (hasBoard).
  { of: 'rookhub__guess-guessId', name: 'beendet', auth: LOGGED_IN,
    mock: [{ path: /^\/api\/guess-sessions\/\d+$/, patch: s => ({ ...s, status: 'done', position: null, history: GUESS_HISTORY, points: 7, maxPoints: 12, movesPlayed: 4, gameMoveHits: 2, totalGuesses: 4 }) },
      { path: /^\/api\/guess-sessions\/\d+\/review$/, body: [
        { ply: 10, moveNumber: 6, white: true, gameSan: 'O-O', playedSan: 'O-O', grade: 'gameMove', points: 3, diffCp: 0, secondsSpent: 12, bestSan: 'O-O', bestEval: '+0.30', gameEval: '+0.30' },
        { ply: 12, moveNumber: 7, white: true, gameSan: 'Re1', playedSan: 'd3', grade: 'similar', points: 1, diffCp: 8, secondsSpent: 25, bestSan: 'Re1', bestEval: '+0.35', gameEval: '+0.35' },
        { ply: 14, moveNumber: 8, white: true, gameSan: 'c3', playedSan: 'd4', grade: 'better', points: 3, diffCp: -30, secondsSpent: 41, bestSan: 'd4', bestEval: '+0.80', gameEval: '+0.50' },
        { ply: 16, moveNumber: 9, white: true, gameSan: 'h3', playedSan: 'Ng5', grade: 'muchWorse', points: 0, diffCp: 210, secondsSpent: 18, bestSan: 'h3', bestEval: '+0.40', gameEval: '+0.40' }] }],
    steps: [{ waitFor: 'mat-card.done' }], expect: '.body:has(.board-col app-chess-board) .review .rev-row' },
  // Rekonstruktion: neues Teil „Züge“ mit Brett zum Eingeben (nicht speichern).
  { of: 'rookhub__reconstruct-reconstructionId', name: 'zuege-eintippen', auth: LOGGED_IN, steps: [{ click: '.add-row button:has(mat-icon:text-is("timeline"))' }],
    expect: 'app-part-editor app-chess-board' },
  // ---------------------------------------------------------------- Kurse, Puzzles, Training
  // Katalog mit Einträgen: Kurse + Repertoires, mit und ohne Videodauer, alle drei Stände (freigegeben/angefragt/anfordern), ein langer Name.
  { of: 'rookhub__catalog', name: 'kurse', auth: LOGGED_IN, mock: [{ path: /^\/api\/catalog$/, body: [
      { ownerUserId: 1, ownerName: 'Patrik', itemType: 'course', itemId: 1, name: 'Rook Endgames', status: 'shared', videoCount: 24, videoSeconds: 37800 },
      { ownerUserId: 1, ownerName: 'Patrik', itemType: 'course', itemId: 2, name: 'The Complete Guide to Practical Middlegame Decisions, Volume 2: Pawn Structures', status: 'none', videoCount: 1, videoSeconds: 1500 },
      { ownerUserId: 1, ownerName: 'Patrik', itemType: 'course', itemId: 3, name: 'Mate in 2', status: 'pending', videoCount: 0, videoSeconds: 0 },
      { ownerUserId: 1, ownerName: 'Patrik', itemType: 'repertoire', itemId: 4, name: 'Caro-Kann', status: 'shared', videoCount: 8, videoSeconds: 9000 },
      { ownerUserId: 1, ownerName: 'Patrik', itemType: 'repertoire', itemId: 5, name: 'Italian Game', status: 'none', videoCount: 0, videoSeconds: 0 }] }],
    steps: [{ waitFor: '.catalog .item-row .item-video' }], expect: '.catalog .item-row .item-video' },
  // Freigabe-Verwaltung des Admins, von selbst aufgeklappt, weil Anforderungen offen sind.
  { of: 'rookhub__catalog', name: 'freigaben', auth: ['admin'], mock: [
      { path: /^\/api\/catalog\/grants$/, body: { userIds: [2, 3], groupIds: [], users: [{ userId: 2, username: 'anna', displayName: 'Anna Beispiel' }, { userId: 3, username: 'bert', displayName: null }] } },
      { path: /^\/api\/catalog\/requests$/, body: [
        { id: 1, requesterUserId: 2, requesterName: 'anna', itemType: 'course', itemId: 2, itemName: 'Practical Middlegame Decisions', status: 'pending', createdAt: '2026-11-28T10:00:00Z' },
        { id: 2, requesterUserId: 3, requesterName: 'bert', itemType: 'repertoire', itemId: 5, itemName: 'Italian Game', status: 'pending', createdAt: '2026-11-27T10:00:00Z' }] }],
    steps: [{ waitFor: '.admin-card .req-row' }], expect: '.admin-card .req-row' },
  // Kapitel aufgeklappt im Auswahlmodus: Linien als Diagrammkacheln mit Häkchen, Auswahlleiste mit Zähler.
  { of: 'rookhub__courses-bookId', name: 'linien-auswaehlen', auth: LOGGED_IN,
    steps: [{ click: '.chapters-card button.expander' }, { waitFor: '.chapters-card .line-grid .line-tile' }, { click: '.chapters-card button.select-toggle' },
      { click: '.chapters-card button.line-board--select:not([disabled])' }], expect: '.chapters-card .line-tile--selected' },
  // „Als Baum herunterladen": Rückfrage ganzer Kurs / je Kapitel (nur geöffnet, nichts geladen).
  { of: 'rookhub__courses-bookId', name: 'als-baum', auth: LOGGED_IN,
    steps: [{ click: '.head-card button.mat-mdc-menu-trigger' }, { click: `${MENU} button.download-tree` }], expect: dlg('app-tree-scope-dialog', '[data-testid="tree-scope-chapter"]') },
  // Video-Liste auf der Kursseite: gesehen, halb gesehen, neu, geteilt (ohne Herunterladen).
  { of: 'rookhub__courses-bookId', name: 'videos', auth: LOGGED_IN, mock: [{ path: /^\/api\/user-videos\/for-course\/\d+$/, body: UVIDEOS }],
    steps: [{ waitFor: 'mat-card.uv-panel .uv-watched-icon' }], expect: 'mat-card.uv-panel .uv-shared-icon' },
  // Karteikarte umgedreht: Notation und Schlusstext statt Brett.
  { of: 'rookhub__courses-bookId-flashcards', name: 'rueckseite', auth: LOGGED_IN,
    steps: [{ click: '.fc-study-nav button:has(mat-icon:text-is("flip"))' }], expect: '.fc-flip.fc-flip--flipped .fc-flip-back' },
  // Karteikarten als Druckbogen (Vorder- und Rückseitenblätter), nur Ansicht umgeschaltet, kein Druck.
  { of: 'rookhub__courses-bookId-flashcards', name: 'druckansicht', auth: LOGGED_IN,
    steps: [{ click: '.fc-toolbar button:has(mat-icon:text-is("print"))' }], expect: '.fc-sheets:not(.fc-sheets--screen-hidden) .fc-card--front' },
  // „Meine Videos" gefüllt: zwei Kurse, eigene und geteilte Lektionen, Häkchen und Fortschrittsbalken.
  { of: 'rookhub__my-videos', name: 'liste', auth: LOGGED_IN, mock: [{ path: /^\/api\/user-videos$/, body: UVIDEOS }],
    steps: [{ waitFor: '.lessons .lesson .lesson-shared' }], expect: '.lessons .lesson .lesson-icon.watched' },
  // Player mit Kapitelmarken, aufgeklapptem Transkript und „Gesehen" (echtes Video von claude-dev, Antwort ergänzt).
  { of: 'rookhub__my-videos-userVideoId', name: 'transkript', auth: ['admin'], mock: [{ path: /^\/api\/user-videos\/\d+$/, patch: d => ({ ...d,
      video: { ...d.video, progress: uvProgress(300, true) },
      markers: [{ id: 1, title: 'Introduction', startSec: 0, endSec: 60 }, { id: 2, title: 'The Lucena position', startSec: 60, endSec: 200 }, { id: 3, title: 'Exercises', startSec: null, endSec: null }],
      transcript: 'Welcome to this lesson about rook endgames.\n\nThe first rule is to activate the king.\n\nThen we look at the Lucena position.' }) }],
    steps: [{ click: 'button.uv-transcript-toggle' }], expect: '.uv-player .uv-transcript' },
  // Zyklus 2 mit vertauschten Farben (Hinweis in der Kopfzeile, Symbol in der Zyklentabelle), darunter das aufgeklappte Archiv.
  { of: 'rookhub__woodpecker', name: 'farben-vertauscht', auth: LOGGED_IN, mock: [{ path: /^\/api\/woodpecker$/, body: [
      { ...wpPlan, swapEverySecond: true, nextCycleAt: null, currentCycle: 2, cycles: [wpPlan.cycles[0], WP_CYCLE_2] },
      { ...wpPlan, id: 2, name: 'Rook Endgames', archivedAt: '2026-10-20T08:00:00Z' }] }],
    steps: [{ waitFor: '.plan .meta .swapped' }, { click: 'details.archive > summary' }], expect: 'details.archive .archived-plan .cycles' },
  // Pause vorbei: „Zyklus 2 starten" mit dem Schalter „vertauschte Farben" (vorbelegt).
  { of: 'rookhub__woodpecker', name: 'bereit', auth: LOGGED_IN, mock: woodpecker('ready').map(m => ({ ...m, body: m.body.map(p => ({ ...p, swapEverySecond: true, nextSwapColors: true })) })),
    steps: [{ waitFor: '.plan mat-slide-toggle.swap-next' }], expect: '.plan mat-slide-toggle.swap-next' },
  // Gemeinsam: Einladung, laufende Herausforderung mit Vergleichstabelle, Sammlungen.
  { of: 'rookhub__woodpecker', name: 'gemeinsam', auth: LOGGED_IN, mock: [...woodpecker('break'),
      { path: /^\/api\/woodpecker\/challenges$/, body: { invites: [{ id: 5, title: 'Mate in 2', fromUsername: 'anna', count: 100 }], running: [{ id: 6, title: 'Rook Endgames', isOwner: true, members: 2 }] } },
      { path: /^\/api\/woodpecker\/challenges\/\d+$/, body: { id: 6, title: 'Rook Endgames', pending: ['clara'], members: [
        { username: 'patrik', isMe: true, cycles: [{ number: 1, attempted: 100, total: 100, finished: true, solved: 81, timeSeconds: 5400 }] },
        { username: 'anna', isMe: false, cycles: [{ number: 1, attempted: 60, total: 100, finished: false, solved: 51, timeSeconds: 3000,
          versusMe: { count: 60, solved: 51, thenSolved: 48, timeSeconds: 3000, thenTimeSeconds: 3300 } }] }] } },
      { path: /^\/api\/woodpecker\/collections$/, body: [{ id: 7, name: 'Endgame mix', createdAt: '2026-11-01T08:00:00Z', count: 100, playable: 80, canShare: true }] }],
    steps: [{ click: 'details.collections > summary' }, { click: 'details.challenge > summary' }, { waitFor: 'details.challenge table tr.me' }], expect: 'app-woodpecker-together .invite' },
  // Löser im Zyklus mit vertauschten Farben: gespiegeltes Brett und Hinweis in der Kontextkarte.
  { of: 'rookhub__woodpecker-woodpeckerPlanId-solve', name: 'farben-vertauscht', auth: ['admin'], mock: [{ path: /^\/api\/woodpecker\/\d+\/next$/, patch: n => ({ ...n,
      plan: { ...n.plan, cycles: n.plan.cycles.map((c, i, a) => (i === a.length - 1 ? { ...c, colorsSwapped: true } : c)) } }) }],
    steps: [EASY, { waitFor: '.context-card .wp-swapped' }], expect: '.context-card .wp-swapped' },
  // Übersicht mit Fortschritt: gelöst + Bestwert je Thema, je Etappe und je Zweikampf statt überall „noch nicht gelöst".
  { of: 'rookhub__endgames', name: 'fortschritt', auth: ['anon'], storage: { rookhub_endgames_0: JSON.stringify({ themes: { queen: { solved: 12, best: 0 }, rook: { solved: 3, best: 2 },
      'bishop-knight-corner': { solved: 5, best: 1 }, 'bishop-knight-w': { solved: 1, best: 4 }, 'queen-rook-strong-philidor': { solved: 2, best: 0 } } }) },
    steps: [{ waitFor: 'app-endgame-progress .done' }], expect: 'app-endgame-progress .done' },
  // Eigener Rückblick mit Daten: Link eingeschaltet, eine Folie fürs GIF abgewählt („alle"-Knopf, Zähler).
  { of: 'rookhub__year-review', name: 'gif-auswahl', auth: LOGGED_IN, mock: [OWN_REVIEW],
    steps: [{ click: 'app-slide-gallery mat-chip-option' }], expect: 'app-slide-gallery .pick button.all' },
  // Dialog „Eigene Angaben" (Stunden, Serie, bester Sieg) mit Partien zur Auswahl.
  { of: 'rookhub__year-review', name: 'eigene-angaben', auth: LOGGED_IN, mock: [OWN_REVIEW, { path: /^\/api\/year-review\/\d+\/wins$/, body: [
      { id: 1, opponent: 'Beispiel, Bert', opponentTitle: 'FM', opponentRating: 2301, date: '2026-05-01', event: 'Open' }] }],
    steps: [{ click: '.page .tools button.edit' }], expect: dlg('app-year-review-own-dialog') },
  // Öffentlicher Rückblick (gültiger Link) als Gast: Bühne über die ganze Seite, letzte Folie mit „Registrieren".
  { of: 'rookhub__year-invalid', name: 'oeffentlich', auth: ['anon'], mock: [{ path: /^\/api\/year-review\/shared\/[^/]+$/, body: REVIEW }],
    steps: [{ waitFor: '.page.show app-slide-deck .segment' }, { click: 'app-slide-deck .segment >> nth=-1' }], expect: '.end:not(.off) a.join' },
  // Beendeter Endlos-Lauf aus dem Verlauf (/puzzles/endless?session=…): Kennzahlen, verlorene Leben, Puzzle-Rückblick.
  { of: 'rookhub__puzzles-endless-history', name: 'lauf', auth: ['user'], mock: [{ path: /^\/api\/endless\/sessions\/\d+$/, patch: s => ({ ...s, mistakeAtRatings: '1320,1480',
      puzzles: [[1200, true], [1320, false], [1360, true], [1480, false]].map(([rating, solved], i) => ({ puzzleId: i + 1, lichessId: null, rating, solved, startedAt: 0, endedAt: 0 })) }) }],
    steps: [{ click: '.history-table a.run-open:visible, .session-card .session-date:visible' }], expect: '.gameover-card .review-list .review-failed' },
  // ---------------------------------------------------------------- Konto, Rahmen, E-Books, Admin
  // Untermenü „Training“ des ☰-Menüs: alle Trainingsbereiche untereinander (längstes Untermenü).
  { of: 'rookhub__dashboard', name: 'menue-training', auth: LOGGED_IN,
    steps: [{ click: 'mat-toolbar button.msg-mail' }, { press: 'Enter', sel: '.nav-main-menu button[aria-haspopup="menu"] >> nth=0' }],
    expect: '.mat-mdc-menu-panel.nav-submenu button[routerlink="/puzzles"]' },
  // Sprachmenü (dritte Ebene): gepflegte Sprachen oben, darunter „Teilweise übersetzt“ mit Prozent.
  { of: 'rookhub__dashboard', name: 'menue-sprache', auth: LOGGED_IN,
    steps: [{ click: 'mat-toolbar button.msg-mail' }, { press: 'Enter', sel: '.mat-mdc-menu-panel button.nav-account-item' },
      { press: 'Enter', sel: '.mat-mdc-menu-panel button.lang-item' }],
    expect: '.mat-mdc-menu-panel.nav-submenu button.lang-partial-item' },
  // Tastenkürzel-Übersicht über „?“: oben die Tasten dieser Seite, darunter alle. Das Symbol dazu gibt es nur mit Maus, die Taste überall.
  { of: 'rookhub__puzzles', name: 'tastenkuerzel', auth: ['user'], steps: [EASY, { press: '?' }],
    expect: dlg('app-shortcut-overview', '.groups kbd') },
  // Schnellstart-Fenster („Info“ im Gast-Menü, der Eintrag direkt vor dem Änderungsprotokoll).
  { of: 'rookhub__puzzles', name: 'schnellstart', auth: ['anon'],
    steps: [EASY, { click: 'mat-toolbar button.anon-menu' }, { click: '.nav-main-menu button:has(+ .changelog-item)' }],
    expect: '.quickstart-content .qs-item' },
  // Startseite im Anpassen-Modus: Griff, Auf/Ab und Auge auf jeder Kachel, ausgeblendete Kacheln blass.
  { of: 'rookhub__dashboard', name: 'anpassen', auth: LOGGED_IN,
    steps: [{ click: '.dashboard .header-actions button:has(mat-icon:text-is("tune"))' }],
    expect: '.dashboard-grid.grid-editing .tile-controls' },
  // Profil: aufgeklapptes Formular „Passwort ändern“ (drei leere Felder, Speichern gesperrt).
  { of: 'rookhub__profile', name: 'kennwort-aendern', auth: LOGGED_IN,
    steps: [{ click: 'app-change-password-card .changepwd-section > button' }], expect: 'app-change-password-card .changepwd-form' },
  // Profil mit gefüllten Karten: Discord verknüpft, zwei API-Tokens, Teilen-Links (einer abgelaufen, einer aus RepCheck).
  { of: 'rookhub__profile', name: 'verknuepft', auth: LOGGED_IN,
    mock: [
      { path: /^\/api\/profile$/, patch: p => ({ ...p, discordId: '100000000000000000', discordUsername: 'ui-sweep' }) },
      { path: /^\/api\/profile\/tokens$/, body: [
        { id: 1, name: 'RepCheck Laptop', prefix: 'rh_abc123', scope: 'extension', createdAt: '2026-10-01T08:00:00Z', lastUsedAt: '2026-10-12T18:30:00Z', expiresAt: null },
        { id: 2, name: 'Engine im Arbeitszimmer', prefix: 'rh_def456', scope: 'engine', createdAt: '2026-09-15T08:00:00Z', lastUsedAt: null, expiresAt: '2027-09-15T08:00:00Z' }] },
      { path: /^\/api\/repertoires\/shared-lines$/, body: [
        { id: 1, shareToken: 'ui-sweep-1', title: 'Italienisch: 4. c3', repertoireName: 'Weiß 1. e4', repertoireId: 1, createdAt: '2026-10-01T08:00:00Z', expiresAt: '2099-01-01T00:00:00Z', isChapter: false },
        { id: 2, shareToken: 'ui-sweep-2', title: 'Sizilianisch, Najdorf-Kapitel', repertoireName: null, repertoireId: null, createdAt: '2026-08-01T08:00:00Z', expiresAt: '2026-09-01T00:00:00Z', isChapter: true }] }],
    steps: [{ waitFor: '.discord-linked .discord-name' }, { waitFor: 'app-api-tokens ul.tokens-list li.row' }],
    expect: 'app-shared-links-card ul.list .expired' },
  // Profil nicht ladbar: Design- und Offline-Karte bleiben, dazu Meldung mit „Erneut versuchen“.
  { of: 'rookhub__profile', name: 'laedt-nicht', auth: ['user'],
    mock: [{ path: /^\/api\/profile$/, status: 500 }], expectedFailures: [/^GET \/api\/profile → 500$/],
    steps: [{ waitFor: '.profile-container app-load-error .retry' }], expect: '.profile-container app-load-error .retry' },
  // Freunde: Trefferliste der Nutzersuche, mit und ohne Anzeigename/Schachkonten.
  { of: 'rookhub__friends', name: 'suche', auth: LOGGED_IN,
    mock: [{ path: /^\/api\/friends\/search$/, body: [
      { userId: 900001, username: 'anna.muster', displayName: 'Anna Muster', chessComUsername: 'annamuster', lichessUsername: 'anna_m', fideId: '1600001', chessResultsId: null },
      { userId: 900002, username: 'ein-ziemlich-langer-benutzername', displayName: null, chessComUsername: null, lichessUsername: null, fideId: null, chessResultsId: null }] }],
    steps: [{ fill: '.search-card input', text: 'muster' }, { click: '.search-card button' }],
    expect: 'mat-list-item button:has(mat-icon:text-is("person_add"))' },
  // Reiter „Challenges“ mit Inhalt: erhaltene, verschickte (offen/gelöst/gescheitert) und eine Revanche-Meldung.
  { of: 'rookhub__friends-challenges', name: 'gefuellt', auth: LOGGED_IN,
    mock: [
      { path: /^\/api\/challenges\/incoming$/, body: [
        { id: 1, fromUserId: 900001, fromUsername: 'anna.muster', fromDisplayName: 'Anna Muster', puzzleId: 1, source: 'Standard', rating: 1520, themes: 'fork mateIn2 middlegame', title: null, createdAt: '2026-10-12T08:00:00Z' }] },
      { path: /^\/api\/challenges\/outgoing$/, body: ['Pending', 'Solved', 'Failed'].map((status, i) => ({ id: 10 + i, toUserId: 900001, toUsername: 'anna.muster',
        toDisplayName: 'Anna Muster', puzzleId: 2 + i, source: 'Standard', rating: 1400 + 100 * i, title: null, status, createdAt: '2026-10-11T08:00:00Z',
        resolvedAt: i ? '2026-10-12T08:00:00Z' : null, timeSpentSeconds: i ? 42 : null })) },
      { path: /^\/api\/revenge\/notifications$/, body: [
        { id: 1, avengerUserId: 900001, avengerUsername: 'anna.muster', avengerDisplayName: 'Anna Muster', puzzleId: 5, rating: 1610, solved: true, seen: false, createdAt: '2026-10-12T09:00:00Z' }] }],
    steps: [{ waitFor: '.friends-tabs .item-action button' }], expect: '.friends-tabs .status.failed' },
  // RepCheck-Abschiedsseite nach dem Absenden: Dank statt Formular (das Senden beantwortet das Werkzeug selbst).
  { of: 'rookhub__repcheck-bye', name: 'danke', auth: ['anon'],
    steps: [{ fill: '[data-testid="bye-text"]', text: 'ui-sweep' }, { click: '[data-testid="bye-submit"]' }], expect: '[data-testid="bye-done"]' },
  // Bibliothek in einer Sammlung: Kopf mit Zurück, Name, Buchzahl; für Admins dazu ⋮ (umbenennen, auflösen).
  { of: 'rookhub__ebooks', name: 'sammlung-offen', auth: LOGGED_IN,
    mock: [{ path: /^\/api\/ebooks$/, patch: j => ({ ...j, collection: { id: 1, name: 'Eröffnungen (Sammlung)', bookCount: 7 } }) }],
    steps: [{ waitFor: '.eb-coll-head h2' }], expect: '.eb-coll-head .eb-coll-count' },
  // Inhaltsverzeichnis im EPUB-Leser. Ab 1100 px eigener Knopf, darunter Eintrag im ⋮; dort öffnet schon das Überfahren das Untermenü.
  { of: 'rookhub__ebooks-uebersetzt', name: 'inhalt',
    steps: [{ waitFor: '.rd-viewer iframe' }, { wait: 1500 },
      { click: '.rd-toolbar button.rd-toc:visible, .rd-toolbar:not(:has(button.rd-toc:visible)) button.rd-more' },
      // Schmal steht „Inhalt“ als erster Punkt im ⋮ und öffnet sein Untermenü. Per Taste: am Handy legt es sich deckungsgleich
      // über den Punkt (DESIGN 5.5), Playwright wartet bei Hover/Klick dann vergeblich auf den verdeckten Punkt.
      { press: 'ArrowRight' }, { wait: 400 }],
    expect: '.mat-mdc-menu-panel:not(:has(mat-icon)) button.mat-mdc-menu-item' },
  // Lösen „Einfach“: normales Löser-Brett. Ohne gemerkte Wahl gilt „Training“ (eingefrorenes Brett) — das zeigt schon --loesen.
  { of: 'rookhub__ebooks-diagramme', name: 'loesen-einfach', storage: { 'rh.ebooks.solveStyle': 'easy' },
    steps: [{ clickIf: '.rd-toolbar .rd-diag-btn' }, { click: '.rd-panel-head button.rd-jump >> nth=0' },
      { waitFor: '.rd-panel app-ebook-board' }, { click: '.rd-panel .eb-modes .eb-mode >> nth=3' }],
    expect: '.rd-panel app-puzzle-board.eb-solve-board' },
  // ⋮ am Buchbrett als normaler Leser: Analysieren, Engine, Drehen, FEN, Stellung korrigieren, Melden.
  { of: 'rookhub__ebooks-diagramme', name: 'brettmenue', auth: LOGGED_IN,
    steps: [{ clickIf: '.rd-toolbar .rd-diag-btn' }, { click: '.rd-panel-head button.rd-jump >> nth=0' },
      { waitFor: '.rd-panel app-ebook-board' }, { click: '.rd-panel app-ebook-board button.eb-more' }],
    expect: '.mat-mdc-menu-panel button.eb-correct-item' },
  // „Als Repertoire speichern“ aus dem Buchbaum: Name, Umfang (ab hier/alles), Farbe.
  { of: 'rookhub__ebooks-partien', name: 'baum-speichern', auth: LOGGED_IN,
    steps: [{ clickIf: '.rd-toolbar .rd-diag-btn' }, { click: '.rd-panel-head button.rd-jump >> nth=0' },
      { waitFor: '.rd-panel app-ebook-board' }, { click: '.rd-panel .eb-modes .eb-mode:has(mat-icon:text-is("park"))' },
      { waitFor: '.rd-panel app-ebook-tree-panel .etp-nav' }, { wait: 1000 },
      { click: '.rd-panel app-ebook-tree-panel button.etp-forward' }, { click: '.rd-panel app-ebook-tree-panel button.etp-save' }],
    expect: dlg('app-ebook-tree-save-dialog', '.ets-color') },
  // Admin → Nutzer: Fenster mit dem einmaligen Passwort-Link. Die POST-Antwort ist gestellt, es entsteht kein Link.
  { of: 'rookhub__admin', name: 'kennwort-link', auth: ['admin'],
    mock: [{ method: 'POST', path: /^\/api\/admin\/users\/\d+\/password-reset-link$/,
      body: { link: 'https://rookhub.example/reset-password?token=ui-sweep', expiresAt: '2026-10-14T08:00:00Z' } }],
    steps: [{ clickIf: 'app-admin-users-tab tr:has-text("claude-dev-user") button:has(mat-icon:text-is("key")):visible' },
      { clickIf: 'app-admin-users-tab .user-card:has(.uc-name:text-is("claude-dev-user")) .uc-actions button.mat-mdc-menu-trigger:visible' },
      { clickIf: menuItem('key') }],
    expect: dlg('app-reset-link-dialog', '.link-input') },
  // Admin → Gruppen: Mitglieder verwalten (Suche, Kandidaten, Mitglieder) an der Testgruppe des Sweeps.
  { of: 'rookhub__admin-groups', name: 'mitglieder', auth: ['admin'],
    steps: [{ click: 'app-admin-groups-tab :is(.group-card, tr):has-text("Testverein (ui-sweep)") button:has(mat-icon:text-is("group")):visible' }],
    expect: '.member-panel .member-candidates' },
  // Admin → Rollen: eine Rolle im Bearbeiten-Modus, Name und alle Rechte als Häkchen.
  { of: 'rookhub__admin-roles', name: 'bearbeiten', auth: ['admin'],
    steps: [{ click: 'app-admin-roles .role-actions button:has(mat-icon:text-is("edit"))' }], expect: 'app-admin-roles .role-name-field input' },
  // Admin → Nachrichten: geöffneter Verlauf mit Sprechblasen beider Seiten, Übernahme-Stand und Antwortfeld.
  { of: 'rookhub__admin-messages', name: 'verlauf', auth: ['admin'],
    mock: [
      { path: /^\/api\/admin\/messages\/threads$/, body: [
        { userId: 900001, username: 'anna.muster', lastMessagePreview: 'Danke, jetzt klappt es!', lastMessageAt: '2026-10-12T09:10:00Z', lastFromAdmin: false, unreadFromUser: 0, claimedByAdminId: null, claimedByAdminName: null },
        { userId: 900002, username: 'max.beispiel', lastMessagePreview: 'Wir schauen es uns an.', lastMessageAt: '2026-10-11T09:10:00Z', lastFromAdmin: true, unreadFromUser: 0, claimedByAdminId: 900003, claimedByAdminName: 'admin-zwei' }] },
      { path: /^\/api\/admin\/messages\/threads\/900001$/, body: [
        { id: 1, fromAdmin: false, body: 'Hallo, mein Repertoire lässt sich nicht öffnen.', createdAt: '2026-10-12T08:50:00Z', readByRecipient: true },
        { id: 2, fromAdmin: true, body: 'Bitte einmal neu laden: https://rookhub.example/repertoires', createdAt: '2026-10-12T09:00:00Z', readByRecipient: true },
        { id: 3, fromAdmin: false, body: 'Danke, jetzt klappt es!', createdAt: '2026-10-12T09:10:00Z', readByRecipient: true }] }],
    steps: [{ click: 'button.msg-thread-row >> nth=0' }], expect: '.msg-thread-view .bubble.admin' },
  // Admin → Diagramm-Meldungen: Prüfliste korrigierter Stellungen, Vorher/Nachher als Bretter; eine offen, eine abgehakt.
  { of: 'rookhub__admin-diagrams', name: 'pruefliste', auth: ['admin'],
    mock: [{ path: /^\/api\/admin\/ebooks\/diagram-corrections$/, body: { total: 2, open: 1, page: 1, pageSize: 10, items: [
      { id: 1, ebookId: 1, ebookTitle: 'Testbuch (ui-sweep)', diagramId: 1, diagramExists: true, page: 12, oldSideKnown: false, username: 'anna.muster', reason: null,
        oldFen: '6k1/5ppp/8/8/8/8/5PPP/3R2K1 w - - 0 1', newFen: '6k1/5ppp/8/8/8/8/5PPP/3R2K1 b - - 0 1',
        createdAt: '2026-10-12T08:00:00Z', reviewedAt: null, reviewedBy: null, revertedAt: null, canRevert: true },
      { id: 2, ebookId: 1, ebookTitle: 'Testbuch (ui-sweep)', diagramId: 2, diagramExists: true, page: 40, oldSideKnown: true, username: null, reason: null,
        oldFen: '8/8/4k3/8/3PK3/8/8/8 w - - 0 1', newFen: '8/8/4k3/8/3PK3/8/8/7R w - - 0 1',
        createdAt: '2026-10-11T08:00:00Z', reviewedAt: '2026-10-12T09:00:00Z', reviewedBy: 'admin-zwei', revertedAt: null, canRevert: true }] } }],
    steps: [{ click: 'app-admin-diagram-corrections mat-button-toggle[value="all"] button' }],
    expect: 'app-admin-diagram-corrections li.row.done .mark' },
  // Admin → Uploads: Liga-Stapel (offen und erledigt) mit offenem Menü „Einlesen“ (alle eine Partie / jedes Bild einzeln).
  // Unter 900 px Karten statt Tabelle (beide im DOM), deshalb `:visible`; „Einlesen“ ist in beiden der erste Menü-Auslöser.
  { of: 'rookhub__admin-uploads', name: 'einlesen-menue', auth: ['admin'],
    mock: [{ path: /^\/api\/admin\/league-uploads$/, body: [
      { id: 2, createdAt: '2026-10-12T08:00:00Z', finishedAt: '2026-10-12T08:01:00Z', user: 'anna.muster', viaShare: false, files: 5, bytes: 7340032, comment: 'Runde 3, Bretter 1–5', club: 'Musterstadt', readQueuedAt: null, readScanIds: null, doneAt: null },
      { id: 1, createdAt: '2026-10-05T08:00:00Z', finishedAt: '2026-10-05T08:01:00Z', user: null, viaShare: true, files: 2, bytes: 2097152, comment: null, club: 'Musterstadt', readQueuedAt: '2026-10-05T09:00:00Z', readScanIds: [101, 102], doneAt: '2026-10-06T08:00:00Z' }] }],
    steps: [{ click: 'app-admin-league-uploads .acts-row button.mat-mdc-menu-trigger:visible >> nth=0' }], expect: '.mat-mdc-menu-panel .mode' },
  // ---------------------------------------------------------------- Turnierseite, LeagueHub, ClubHub, KidHub
// ---------------- TURNIERSEITE
// Klick auf einen Spielernamen: Dialog mit allen Begegnungen (Runde, Gegner, Ergebnis). Alle Breiten.
{ of: 'turnier__tournaments-tournamentId', name: 'spieler-partien',
  steps: [{ click: 'app-tournament-tables .player-link:visible' }], expect: dlg('app-player-encounters-dialog') },
// Spielersuche ohne Treffer: Leertext unter dem Suchfeld.
{ of: 'turnier__tournaments-tournamentId', name: 'spieler-suche-leer',
  steps: [{ fill: 'app-tournament-tables .player-search input[type="search"]', text: 'zzzzqx' }], expect: 'app-tournament-tables p.search-none' },
// Menü Sortieren/Nur Favoriten. NUR ≤ 768 px; breiter gibt es den Knopf nicht, dort bleibt die normale Tabelle im Bild.
{ of: 'turnier__tournaments-tournamentId', name: 'spieler-sortierung',
  steps: [{ clickIf: 'app-tournament-tables button.player-menu-btn' }],
  expect: '.mat-mdc-menu-panel .sort-item, app-tournament-tables tr.mat-mdc-header-row:visible' },
// Turnier unbekannt: Hinweiskarte mit Weg zum Kalender.
{ of: 'turnier__tournaments-tournamentId', name: 'nicht-gefunden', mock: [{ path: /^\/api\/tournaments\/\d+$/, status: 404 }],
  expectedFailures: [/^GET \/api\/tournaments\/\d+ → 404$/],
  steps: [{ waitFor: '.detail-container app-share-unavailable' }], expect: '.detail-container app-share-unavailable a[href="/tournaments/calendar"]' },
// Geteilter Turnier-Link ohne Turnier: dieselbe Hinweiskarte mit Weg zum Kalender.
{ of: 'turnier__t-tournamentId', name: 'nicht-gefunden', mock: [{ path: /^\/api\/tournaments\/\d+$/, status: 404 }],
  expectedFailures: [/^GET \/api\/tournaments\/\d+ → 404$/],
  steps: [{ waitFor: '.detail-container app-share-unavailable' }], expect: '.detail-container app-share-unavailable a[href="/tournaments/calendar"]' },
// Elo-Rechner als Dialog (zwei Spieler, FIDE und national).
{ of: 'turnier__tournaments-history', name: 'elo-rechner', auth: LOGGED_IN,
  steps: [{ click: 'button.elo-calc-open' }], expect: dlg('app-elo-calculator-dialog') },
// Karte mit aufgeklappter Farblegende. Unter --theme eink ist sie schon offen, deshalb clickIf (das selbst nicht wartet).
{ of: 'turnier__tournaments-calendar', name: 'karte-legende',
  steps: [{ click: '.mat-mdc-tab-labels > [role="tab"]:nth-child(2)' }, { waitFor: 'app-map-legend button.legend-toggle' },
    { clickIf: 'app-map-legend button.legend-toggle[aria-expanded="false"]' }],
  expect: 'app-map-legend ul.legend' },
// Kalenderliste ohne Treffer: Leertext und Umkreis-Zeile.
{ of: 'turnier__tournaments-calendar', name: 'leer', mock: [{ path: /^\/api\/tournament-directory$/, patch: p => ({ ...p, items: [], total: 0, truncated: false }) }],
  // Erst zur Liste: das Konto merkt sich die zuletzt gewählte Ansicht (Karte, Kalender), der Leertext steht nur in der Liste.
  steps: [{ click: '.mat-mdc-tab-labels > [role="tab"]:nth-child(1)' }, { waitFor: 'p.empty-state' }], expect: 'p.empty-state' },
// Kalenderliste nicht ladbar: Fehlerblock mit „Wiederholen“ statt Leertext.
{ of: 'turnier__tournaments-calendar', name: 'ladefehler', mock: [{ path: /^\/api\/tournament-directory$/, status: 504 }],
  expectedFailures: [/^GET \/api\/tournament-directory(\?[^ ]*)? → 504$/],
  steps: [{ click: '.mat-mdc-tab-labels > [role="tab"]:nth-child(1)' }, { waitFor: 'app-load-error.load-failed' }], expect: 'app-load-error.load-failed' },
// Kopfleiste: ≤ 768 px das ☰-Menü mit allen Wegen, breiter das Sprachmenü.
{ of: 'turnier__tournaments-calendar', name: 'kopfmenue',
  steps: [{ clickIf: 'mat-toolbar button.narrow' }, { clickIf: 'mat-toolbar button.wide:has(mat-icon:text-is("language"))' }], expect: MENU },
// Kontomenü: Name, Profil, Abmelden, für Admins zusätzlich der Einstieg als Nutzer. Alle Breiten.
{ of: 'turnier__tournaments-calendar', name: 'kontomenue', auth: LOGGED_IN,
  steps: [{ click: 'mat-toolbar button:has(mat-icon:text-is("account_circle"))' }], expect: menuItem('logout') },
// „Großes Brett“: ein Brett groß, die übrigen klein daneben bzw. darunter.
{ of: 'turnier__live-mannschaft', name: 'hauptbrett',
  steps: [{ click: '.live-toolbar button.live-main' }], expect: '.board-grid.has-main app-live-board-card' },
// Aufgeklappte Einstellungen (Balken, bester Zug, Aufblitzen …). Ab 1840 px immer offen, ohne Knopf.
{ of: 'turnier__live-mannschaft', name: 'einstellungen',
  steps: [{ clickIf: '.live-toolbar button.live-opts-toggle' }], expect: '.live-opts mat-slide-toggle.live-best' },
// Liste der Übertragungen. Nur am Handy bzw. in niedrigen Fenstern hinter einem Knopf, sonst dasselbe Bild wie die Route.
{ of: 'turnier__live-mannschaft', name: 'uebertragungen',
  steps: [{ clickIf: 'button.sources-toggle' }], expect: 'ul.sources li:not(.sources-label)' },
// Live-Brett im Vollbild mit Zugliste, Engine-Schalter und „Eigene Züge“.
{ of: 'turnier__live-mannschaft', name: 'vollbild',
  steps: [{ click: '.board-grid app-live-board-card app-board-fullscreen-button button.board-fs-btn' }],
  expect: 'article.lb-card.lb-fs app-live-board-study' },
// ---------------- LEAGUEHUB
// (i) neben der Partienzahl: Aufstellung der Partien je Quelle.
{ of: 'leaguehub__start', name: 'partien-je-quelle', auth: LEAGUE,
  steps: [{ click: 'lh-fixture button.chk-btn[aria-label="Partien je Quelle"]' }], expect: 'lh-fixture .info-panel lh-game-sources' },
// Spielerkarte eines vorhergesagten Gegners: Partien, Eröffnungen, letzte Partien. Der wichtigste Klick auf der Prognose.
{ of: 'leaguehub__start', name: 'spielerkarte', auth: LEAGUE,
  steps: [{ click: 'lh-fixture .cand button.pl' }, { waitFor: 'lh-player-card dialog[open] .card-meta' }], expect: 'lh-player-card dialog[open] .card-meta' },
// Gespielte Runde mit aufgeklapptem Nachspielbrett unter der Paarung (erster Menüpunkt).
{ of: 'leaguehub__start-gespielt', name: 'nachspielen', auth: LEAGUE,
  steps: [{ click: 'lh-fixture td.pg button.more-btn >> nth=0' }, { click: '.mat-mdc-menu-panel button.mat-mdc-menu-item >> nth=0' }],
  expect: 'lh-fixture tr.replay-row lh-game-replay' },
// Liga, Runde und Verein aufgeklappt. Knopf nur ≤ 640 px, breiter steht die Auswahl immer offen (gleiches Bild wie die Route).
{ of: 'leaguehub__start', name: 'auswahl-offen', auth: LEAGUE,
  steps: [{ clickIf: 'button.pick-change' }], expect: '#lh-pick form.pick select' },
// Suche in den Vereinspartien ohne Treffer.
{ of: 'leaguehub__verein', name: 'suche-leer', auth: LEAGUE,
  steps: [{ fill: 'form.club-search input[type="search"]', text: 'zzzzqx' }, { click: 'form.club-search button[type="submit"]' }], expect: 'section.empty h2' },
// Aufgeklappter Stapel-Upload für viele Formulare, ohne Datei.
{ of: 'leaguehub__verein-neu-formular', name: 'stapel', auth: LEAGUE,
  steps: [{ click: 'lh-batch-upload details.batch > summary' }], expect: 'lh-batch-upload details.batch[open] textarea' },
// Formular zum Hinzufügen einer Übertragung (zugeklappt, nur Admin).
{ of: 'leaguehub__uebertragungen', name: 'hinzufuegen', auth: ['admin'],
  steps: [{ click: 'button.bc-add-toggle' }], expect: 'form.bc-add input[type="url"]' },
// Verein ändern: Formular und Liste der Gruppen (nur Admin).
{ of: 'leaguehub__vereine', name: 'bearbeiten', auth: ['admin'],
  steps: [{ click: 'table.clubs-tbl tbody tr button.btn-link' }], expect: 'section.club-edit ul.club-groups' },
// ---------------- CLUBHUB
// Karteiblatt im Bearbeiten-Modus mit gefüllten Feldern.
{ of: 'clubhub__kind-clubMemberId', name: 'bearbeiten', auth: CLUB,
  steps: [{ click: 'article.sheet button.edit' }], expect: 'form.sheet.form .kind-pick' },
// Abschnitt „Konto“ mit gültigem Verknüpfungscode und Link (gestellt).
{ of: 'clubhub__kind-clubMemberId', name: 'kopplungscode', auth: CLUB,
  mock: [{ path: /^\/api\/club\/members\/\d+$/, patch: m => ({ ...m, linked: false, linkCode: 'ABCDEFGHJK', linkCodeExpires: '2027-01-15T12:00:00Z' }) }],
  steps: [{ waitFor: 'section.link .code' }], expect: 'section.link .code' },
// Formular „Gruppe anlegen“ (nur Vereinsleitung).
{ of: 'clubhub__gruppen', name: 'anlegen', auth: ['admin'],
  steps: [{ click: 'button.add-group' }], expect: 'form.new-group input[name="name"]' },
// Konto verknüpfen ohne Code: Fehler unter dem Feld. Der Mock ist nötig, weil das normale Konto im Seed schon verknüpft ist.
{ of: 'clubhub__verknuepfen', name: 'code-fehlt', mock: [{ path: /^\/api\/club\/link$/, body: { linked: false } }],
  steps: [{ click: 'section.sheet form.form button[type="submit"]' }], expect: '#code-missing' },
// ---------------- KIDHUB
// Falscher Zug: rote Sprechblase der Eule. Das Brett kann vor oder nach dem Zurücknehmen (2 s) im Bild sein.
{ of: 'kidhub__levels-1', name: 'falsch', auth: ['anon'], mock: KID_MATE,
  steps: [{ waitFor: 'kid-puzzle button.hint:not([disabled])' }, { move: 'd1d7', board: 'kid-puzzle cg-board' }, { waitFor: 'kid-puzzle .bubble.status-wrong' }],
  expect: 'kid-puzzle .bubble.status-wrong' },
// Gelöste Aufgabe: grünes Lob und großer Knopf „Weiter“.
{ of: 'kidhub__levels-1', name: 'geloest', auth: ['anon'], mock: KID_MATE,
  steps: [{ waitFor: 'kid-puzzle button.hint:not([disabled])' }, { move: 'd1d8', board: 'kid-puzzle cg-board' }], expect: 'kid-puzzle .actions button.big.next' },
// Stufe geschafft: Konfetti, drei Sterne, „Nächste Stufe“ (Fortschritt aus dem Gerätespeicher).
{ of: 'kidhub__levels-1', name: 'geschafft', auth: ['anon'],
  storage: { 'rh-kids-progress-v1': JSON.stringify({ levels: { 1: { stars: 0, runIndex: 99, runMistakes: 0, runAt: 1 } }, courses: {}, owner: null }) },
  steps: [{ waitFor: 'section.complete .big-stars' }], expect: 'section.complete .big-stars' },
// Freies Sternesammeln mit der Dame statt der Vorgabe.
{ of: 'kidhub__stars-free', name: 'andere-figur',
  steps: [{ click: '.picker-row .seg-btn:nth-child(4)' }], expect: '.picker-row .seg-btn:nth-child(4)[aria-pressed="true"]' },
// Keine Kinderkurse: Eule mit zwei Wegen zum Spielen.
{ of: 'kidhub__courses', name: 'leer', mock: [{ path: /^\/api\/kids\/courses$/, body: [] }],
  steps: [{ waitFor: 'section.empty .ways' }], expect: 'section.empty .ways a.way' },
// Leiter nicht ladbar: Fehlerkarte mit Affe und „Nochmal“.
{ of: 'kidhub__levels', name: 'ladefehler', mock: [{ path: /^\/api\/kids\/levels$/, status: 504 }],
  expectedFailures: [/^GET \/api\/kids\/levels → 504$/],
  steps: [{ waitFor: 'kid-error .again' }], expect: 'kid-error .again' },
];

/**
 * POSTs, die nur LESEN (Puzzle-Vorrat für Endlos, KidHub-Endlos): sie gehen auch in Zuständen zum Server. Mit dem
 * gestellten „{}" wartete der Endlos-Start ewig auf Puzzles (Spinner im Bild).
 */
// Lese-POSTs (Körper = Abfrage, nichts wird geschrieben) gehen zum Server — ein Echo des Körpers bräche die App:
// same-game lieferte so ein Objekt statt einer Liste („a.filter is not a function“ im ⋮ der Partie, Volllauf 17.10.2026).
export const READ_POSTS = [/^\/api\/league\/club\/games\/preview$/, /^\/api\/puzzles\/random-batch$/, /^\/api\/kids\/endless\/batch$/, /^\/api\/game-analyses\/same-game$/,
  // Der Gesamtbaum liest über POST (Körper = Abfrage): ohne Durchlass bekäme er in Zuständen nur seine eigene Anfrage zurück.
  /^\/api\/repertoires\/(merged-tree|position-comments|position-lookup|position-tree)$/];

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
  // Steht die Karte eines Kontos anders (anderer Startort), liegen die Pins nur am Kartenrand unter Legende und
  // Quellenangabe — dann einmal, höchstens zweimal herauszoomen und neu suchen (d16: Trainer-Konto am Handy, 0 Stellen).
  let spots = [];
  for (let round = 0; round < 3; round++) {
    if (round) {
      const out = page.locator('.leaflet-control-zoom-out').first();
      if (!await out.count()) break;
      await out.click({ timeout: 3000 }).catch(() => {});
      await page.waitForTimeout(900);
    }
    spots = await canvasSpots(page, sel, { side: 60, edge: 80 });
    for (const p of spots) {
      await page.mouse.click(p.x, p.y);
      if (await page.locator(until).first().waitFor({ state: 'visible', timeout: 1200 }).then(() => true, () => false)) return;
    }
  }
  throw new Error(`auf der Zeichenfläche nichts getroffen (${spots.length} Stellen)`);
}

/** Deckend gezeichnete Stellen einer Zeichenfläche (Karten-Pins), von der Mitte nach außen, höchstens 8; Bedienelemente der Karte ausgenommen. */
function canvasSpots(page, sel, margin) {
  return page.locator(sel).first().evaluate((c, { side, edge }) => {
    c.scrollIntoView({ block: 'center', behavior: 'instant' });
    const box = c.getBoundingClientRect(); const host = c.closest('.leaflet-container')?.getBoundingClientRect() ?? box;
    const data = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    const k = box.width / c.width; const out = [];
    for (let y = 0; y < c.height; y += 3) for (let x = 0; x < c.width; x += 3) {
      if (data[(y * c.width + x) * 4 + 3] < 250) continue;
      const px = box.left + x * k, py = box.top + y * k;
      // Rand der Karte frei lassen: dort liegen Zoomknöpfe, Legende und Quellenangabe.
      if (px < host.left + side || px > host.right - side || py < host.top + edge || py > host.bottom - edge || py < 70 || py > innerHeight - 10) continue;
      if (document.elementFromPoint(px, py)?.closest('.leaflet-control')) continue;
      out.push({ x: px, y: py, d: Math.hypot(px - host.left - host.width / 2, py - host.top - host.height / 2) });
    }
    const near = [];
    for (const p of out.sort((a, b) => a.d - b.d)) if (near.every(q => Math.hypot(p.x - q.x, p.y - q.y) > 14)) { near.push(p); if (near.length === 8) break; }
    return near;
  }, margin);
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
