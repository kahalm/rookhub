import { fakeAsync, tick, discardPeriodicTasks } from '@angular/core/testing';
import { Key } from 'chessground/types';
import { BasePuzzleSolver } from './base-puzzle-solver';
import { setPresentScores } from '../../shared/present/present-scores';
import { StockfishService } from './stockfish.service';
import { Chess } from 'chess.js';
import { canReset } from './solver-actions.util';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

class TestSolver extends BasePuzzleSolver<'SOLVED' | 'FAILED'> {
  tickCount = 0;
  protected override onTimerTick(): void { this.tickCount++; }
  startTimerPublic(initial = 0): void { this.startTimer(initial); }
  stopTimerPublic(): void { this.stopTimer(); }
  evalRefreshCount = 0;
  altNoticeCount = 0;
  protected handleSolved(): void { this.state = 'SOLVED'; }
  protected handleFailed(): void { this.state = 'FAILED'; }
  override get reviewTotal(): number { return this.solutionMoves.length; }
  protected override reviewGoTo(index: number): void { this.reviewIndex = index; }
  protected override refreshEvalIfShown(): void { this.evalRefreshCount++; }
  protected override onAlternativeMove(): void { this.altNoticeCount++; }
  mateNotices: boolean[] = [];
  protected override onOtherMate(bookMates: boolean): void { this.mateNotices.push(bookMates); }
  protected override get offPathHints(): string[] {
    const n = this.offPathUserMoveNumber;
    return ['off1', 'off2', n != null ? `wrong-${n}` : 'wrong-any'];
  }
  setup(fen: string, moves: string): void { this.setupSolver(fen, moves, 0); }
  setupAt(fen: string, moves: string, startPly: number): void { this.setupSolver(fen, moves, startPly); }
  invalidHookCount = 0;
  protected override onInvalidPuzzle(): void { this.invalidHookCount++; }
  setAlts(map: Record<number, string[]>): void { this.altMovesByPly = map; }
  get moveIdx(): number { return (this as unknown as { moveIndex: number }).moveIndex; }
  get fen(): string { return (this as unknown as { chess: { fen(): string } }).chess.fen(); }
}

describe('BasePuzzleSolver mouseslip after Stockfish error', () => {
  it('undoes only the user move (keeps a valid solution move) when Stockfish failed', fakeAsync(() => {
    // Stockfish lehnt ab -> Fehlerpfad in opponentRespond: state wird PLAYING,
    // aber es wird KEIN Gegnerzug gespielt.
    const stockfish = { getBestMove: () => Promise.reject('err') } as unknown as StockfishService;
    const solver = new TestSolver(stockfish);

    // Setup: 1.e4 wird automatisch gespielt; User (Schwarz) loest ab e7e5.
    solver.setup(START, 'e2e4 e7e5 g1f3 b8c6');
    tick(600);
    const afterSetup = solver.fen;

    // Falscher (aber legaler) schwarzer Zug -> off-path -> opponentRespond -> Stockfish-Fehler.
    solver.onMoveMade({ orig: 'a7' as Key, dest: 'a6' as Key });
    tick();
    expect(solver.state).toBe('PLAYING');

    solver.mouseslip();
    // Fix: nur a6 zurueck (1 Ply); der Setup-Zug e4 bleibt erhalten.
    // Vor dem Fix wurden 2 Plies zurueckgenommen -> auch e4 weg.
    expect(solver.fen).toBe(afterSetup);
  }));
});

describe('BasePuzzleSolver unspielbare Zugfolge (TODO 2026-09-13)', () => {
  const stockfish = { getBestMove: () => Promise.reject('unused') } as unknown as StockfishService;

  it('Setup-Zug passt nicht zur FEN: ERROR statt ewig SETUP („Watch the opponent\'s move…“)', fakeAsync(() => {
    const solver = new TestSolver(stockfish);
    solver.setup(START, 'e2e5 e7e5');   // e2–e5 gibt es nicht — chess.js wirft „Invalid move“ im Timer
    expect(solver.state).toBe('SETUP');
    expect(() => tick(600)).not.toThrow();
    expect(solver.state).toBe('ERROR');
    expect(solver.invalidPuzzle).toBeTrue();
    expect(solver.invalidHookCount).toBe(1);
    expect(solver.isSolving).toBeFalse();
    expect(solver.fen).toBe(START);      // nichts gezogen
  }));

  it('Vorspiel (startPly > 0) mit illegalem Zug: sofort ERROR, kein Timer', fakeAsync(() => {
    const solver = new TestSolver(stockfish);
    expect(() => solver.setupAt(START, 'e2e4 e2e4 g1f3 b8c6', 2)).not.toThrow();
    expect(solver.state).toBe('ERROR');
    expect(solver.invalidPuzzle).toBeTrue();
    tick(1000);
    expect(solver.state).toBe('ERROR');
  }));

  it('das nächste (gültige) Puzzle setzt den Fehler zurück und läuft normal', fakeAsync(() => {
    const solver = new TestSolver(stockfish);
    solver.setup(START, 'e2e5 e7e5');
    tick(600);
    expect(solver.state).toBe('ERROR');

    solver.setup(START, 'e2e4 e7e5 g1f3 b8c6');
    expect(solver.invalidPuzzle).toBeFalse();
    tick(600);
    expect(solver.state).toBe('AWAITING_USER_MOVE');
    discardPeriodicTasks();
  }));
});

describe('BasePuzzleSolver mouseslip in den 400 ms nach der Gegenantwort', () => {
  it('nimmt Fehlzug UND Antwort zurück, solange der Zustand noch THINKING ist (E2E „mouseslip restores“)', fakeAsync(() => {
    const stockfish = { getBestMove: () => Promise.resolve({ move: 'h2h3', eval: 0 }) } as unknown as StockfishService;
    const solver = new TestSolver(stockfish);
    solver.setup(START, 'e2e4 e7e5 g1f3 b8c6');
    tick(600);
    const afterSetup = solver.fen;

    solver.onMoveMade({ orig: 'a7' as Key, dest: 'a6' as Key });   // Fehlzug → Stockfish antwortet sofort
    tick();                                                          // Antwort gespielt, 400-ms-Timer läuft noch
    expect(solver.state).toBe('THINKING');

    solver.mouseslip();
    expect(solver.fen).toBe(afterSetup);                             // vorher blieb a6 stehen, Weiß war nicht am Zug
    expect(solver.lastMove).toEqual(['e2' as Key, 'e4' as Key]);   // nicht mehr h2–h3 bzw. a7–a6
    expect(solver.state).toBe('AWAITING_USER_MOVE');
    tick(1000);
    expect(solver.state).toBe('AWAITING_USER_MOVE');                 // der alte Timer schaltet nicht auf PLAYING
    solver.onMoveMade({ orig: 'e7' as Key, dest: 'e5' as Key });     // danach zählt der Lösungszug wieder
    tick(400);
    expect(solver.moveIdx).toBe(3);
    discardPeriodicTasks();
  }));
});

describe('BasePuzzleSolver Level-1 „Anzeigen" (Toggle, läuft nicht ab)', () => {
  it('deckt beim Drücken die tatsächliche Stellung auf und verbirgt sie erst beim erneuten Drücken', fakeAsync(() => {
    const stockfish = { getBestMove: () => Promise.reject('x') } as unknown as StockfishService;
    const solver = new TestSolver(stockfish);
    solver.visualizationMode = 1;                 // Blindspiel: Brett bleibt eingefroren
    solver.setup(START, 'e2e4 e7e5 g1f3 b8c6');
    tick(600);                                     // Setup-Zug e4, Lösen beginnt → frozenFen = nach e4

    const frozen = (solver as unknown as { frozenFen: string }).frozenFen;
    expect(solver.boardFen).toBe(frozen);

    // Korrekter User-Zug e7e5 → Brett bleibt trotzdem eingefroren (blind), actualFen weicht ab.
    solver.onMoveMade({ orig: 'e7' as Key, dest: 'e5' as Key });
    expect(solver.boardFen).toBe(frozen);
    expect(solver.actualFen).not.toBe(frozen);

    // „Anzeigen": aktuelle Stellung wird sofort eingeblendet.
    const current = solver.actualFen;
    solver.onVizShow();
    expect(solver.vizShowPressed).toBeTrue();
    expect(solver.vizShowCount).toBe(1);
    expect(solver.boardFen).toBe(current);

    // Kernverhalten: auch nach 3s (alter Auto-Ablauf-Zeitpunkt) bleibt es aufgedeckt.
    tick(3500);
    expect(solver.vizShowPressed).toBeTrue();

    // Erneutes Drücken verbirgt wieder → Brett zurück auf eingefroren; Verbergen zählt NICHT mit.
    solver.onVizShow();
    expect(solver.vizShowPressed).toBeFalse();
    expect(solver.vizShowCount).toBe(1);
    expect(solver.boardFen).toBe(frozen);

    discardPeriodicTasks();
  }));
});

describe('BasePuzzleSolver Eval-Nachziehen (Lösungspfad + Mouseslip)', () => {
  it('zieht die Eval im Lösungspfad nach der Solver-Antwort und nach Mouseslip nach', fakeAsync(() => {
    const stockfish = { getBestMove: () => Promise.reject('x') } as unknown as StockfishService;
    const solver = new TestSolver(stockfish);
    solver.setup(START, 'e2e4 e7e5 g1f3 b8c6');   // Setup e4; User=Schwarz löst e7e5, g1f3 ist Solver-Antwort
    tick(600);

    solver.evalRefreshCount = 0;

    // Korrekter Lösungszug e7e5 → THINKING; Solver antwortet g1f3 nach 400ms → AWAITING.
    solver.onMoveMade({ orig: 'e7' as Key, dest: 'e5' as Key });
    expect(solver.evalRefreshCount).toBe(0);       // während THINKING noch nicht
    tick(400);
    expect(solver.evalRefreshCount).toBe(1);       // nach der Solver-Antwort: Eval auf neue Stellung nachgezogen

    // Mouseslip (Lösungspfad) → Eval erneut nachziehen.
    solver.mouseslip();
    expect(solver.evalRefreshCount).toBe(2);

    discardPeriodicTasks();
  }));
});

class WarnSolver extends TestSolver {
  warnThreshold = 0;
  warned = 0;
  protected override get offPathWarnThreshold(): number { return this.warnThreshold; }
  protected override onOffPathWarning(): void { this.warned++; }
  // Test-Helfer für die interne Logik.
  setEval(e: string): void { (this as any).currentEval = e; }
  setOffPath(plies: number): void { this.offPath.userPlies = plies; (this as any).onSolutionPath = false; }
  callWarn(): void { (this as any).maybeWarnOffPath(); }
  setStartEval(p: number | null): void { this.offPath.startEvalPawns = p; }
  balanced(): boolean { return (this as any).startWasBalanced(); }
  evalDisplay(): string | null { return (this as any).playerEvalDisplay(); }
}

describe('BasePuzzleSolver Off-Path-Warnung', () => {
  const noStock = { getBestMove: () => Promise.reject('x') } as unknown as StockfishService;

  it('warnt einmalig ab dem Schwellwert-Zug, wenn Eval < +2 (Spieler Weiß)', () => {
    const s = new WarnSolver(noStock);
    s.warnThreshold = 3; s.orientation = 'white'; s.setEval('+0.5'); s.setOffPath(3);
    s.callWarn();
    expect(s.warned).toBe(1);
    s.callWarn();               // idempotent je Episode
    expect(s.warned).toBe(1);
  });

  it('warnt NICHT vor dem Schwellwert', () => {
    const s = new WarnSolver(noStock);
    s.warnThreshold = 3; s.orientation = 'white'; s.setEval('-1.0'); s.setOffPath(2);
    s.callWarn();
    expect(s.warned).toBe(0);
  });

  it('warnt NICHT, wenn der Spieler noch klar (>= +2) steht', () => {
    const s = new WarnSolver(noStock);
    s.warnThreshold = 3; s.orientation = 'white'; s.setEval('+2.5'); s.setOffPath(4);
    s.callWarn();
    expect(s.warned).toBe(0);
  });

  it('Schwelle 0 = nie warnen', () => {
    const s = new WarnSolver(noStock);
    s.warnThreshold = 0; s.orientation = 'white'; s.setEval('-5.0'); s.setOffPath(9);
    s.callWarn();
    expect(s.warned).toBe(0);
  });

  it('rechnet die Eval aus Spieler-Sicht (Schwarz) + Matt-Sonderfälle', () => {
    const black = new WarnSolver(noStock);
    black.warnThreshold = 1; black.orientation = 'black'; black.setOffPath(1);
    black.setEval('-3.0');            // Weiß -3 → Schwarz +3 → klar → keine Warnung
    black.callWarn();
    expect(black.warned).toBe(0);

    const mate = new WarnSolver(noStock);
    mate.warnThreshold = 1; mate.orientation = 'white'; mate.setOffPath(1);
    mate.setEval('#-2');             // Schwarz mattt → Weiß-Sicht -100 → Warnung
    mate.callWarn();
    expect(mate.warned).toBe(1);
  });

  it('ausgeglichene Startstellung: warnt erst, wenn der Spieler KLAR schlechter (< -1) steht', () => {
    const s = new WarnSolver(noStock);
    s.warnThreshold = 3; s.orientation = 'white'; s.setStartEval(0.2); s.setOffPath(3);
    s.setEval('-0.5');          // nur leicht schlechter → bei remis-Start noch OK, keine Warnung
    s.callWarn();
    expect(s.warned).toBe(0);
    s.setEval('-1.5');          // jetzt klar schlechter → warnen
    s.callWarn();
    expect(s.warned).toBe(1);
  });

  it('startWasBalanced nur bei |Start-Eval| < 1 (sonst „Gewinn-Fall“)', () => {
    const s = new WarnSolver(noStock);
    s.setStartEval(0.4); expect(s.balanced()).toBe(true);
    s.setStartEval(-0.9); expect(s.balanced()).toBe(true);
    s.setStartEval(1.5); expect(s.balanced()).toBe(false);
    s.setStartEval(null); expect(s.balanced()).toBe(false);
  });

  it('playerEvalDisplay: aus Spieler-Sicht mit Vorzeichen + Matt-Sonderfälle', () => {
    const w = new WarnSolver(noStock); w.orientation = 'white';
    w.setEval('+1.5'); expect(w.evalDisplay()).toBe('+1.5');
    w.setEval('-0.8'); expect(w.evalDisplay()).toBe('-0.8');
    w.setEval('#3'); expect(w.evalDisplay()).toBe('#3');
    w.setEval(''); expect(w.evalDisplay()).toBeNull();
    const b = new WarnSolver(noStock); b.orientation = 'black';
    b.setEval('+2.0'); expect(b.evalDisplay()).toBe('-2.0');   // Weiß +2 → Schwarz -2.0
    b.setEval('#-2'); expect(b.evalDisplay()).toBe('#2');      // Weiß #-2 → Schwarz mattt in 2
  });

  it('zählt off-path-Züge im echten Zugfluss und warnt (Integration)', fakeAsync(() => {
    // Weiß-Eval +2.0 → aus Schwarz-Sicht -2.0 (klar schlechter) → warnt unabhängig davon,
    // ob die (per captureStartEval ermittelte) Startstellung als ausgeglichen gilt.
    const stock = { getBestMove: () => Promise.resolve({ move: 'g1f3', eval: '+2.0' }) } as unknown as StockfishService;
    const s = new WarnSolver(stock);
    s.warnThreshold = 1; s.orientation = 'black';
    s.setup(START, 'e2e4 e7e5 g1f3 b8c6');   // e4 Setup; Schwarz am Zug
    tick(600);
    s.onMoveMade({ orig: 'a7' as Key, dest: 'a6' as Key });   // off-path #1 (statt e7e5)
    tick();                                                    // opponentRespond → Eval → maybeWarnOffPath
    expect(s.warned).toBe(1);
    discardPeriodicTasks();
  }));
});

class HintSolver extends TestSolver {
  override get availableHints(): string[] { return ['normal-1', 'normal-2']; }
  protected override get epForcedHints(): string[] { return ['ep-1', 'ep-2', 'ep-3']; }
}

describe('BasePuzzleSolver Anarchy-Tipps (e.p. forciert)', () => {
  const noStock = { getBestMove: () => Promise.reject('x') } as unknown as StockfishService;

  it('zeigt normalerweise die echten Tipps', () => {
    const s = new HintSolver(noStock);
    s.enPassantForced = false;
    s.hintLevel = 2;
    expect(s.hasHints).toBeTrue();
    expect(s.shownHints).toEqual(['normal-1', 'normal-2']);
    expect(s.canShowMoreHints).toBeFalse();
  });

  it('ersetzt im e.p.-Zwang alle Tipps durch die 3 Anarchy-Hinweise', () => {
    const s = new HintSolver(noStock);
    s.enPassantForced = true;
    expect(s.canShowMoreHints).toBeTrue();     // 3 verfügbar
    s.hintLevel = 3;
    expect(s.shownHints).toEqual(['ep-1', 'ep-2', 'ep-3']);
    expect(s.canShowMoreHints).toBeFalse();
  });
});

describe('BasePuzzleSolver maxHintLevel (Tipp-Nutzung über alle Züge)', () => {
  const noStock = { getBestMove: () => Promise.reject('x') } as unknown as StockfishService;

  it('showNextHint hebt maxHintLevel, das einen hintLevel-Reset (Zug-Wechsel) überlebt', () => {
    const s = new HintSolver(noStock);
    s.showNextHint();            // hintLevel 1
    s.showNextHint();            // hintLevel 2 (Maximum von 2 verfügbaren)
    expect(s.hintLevel).toBe(2);
    expect((s as any).maxHintLevel).toBe(2);
    s.hintLevel = 0;             // advanceAfterCorrectMove setzt hintLevel pro Zug zurück
    s.showNextHint();            // wieder 1
    expect(s.hintLevel).toBe(1);
    expect((s as any).maxHintLevel).toBe(2);   // Höchstwert übers ganze Solve bleibt
  });
});

class ThreeHintSolver extends TestSolver {
  override get availableHints(): string[] { return ['h1', 'h2', 'h3']; }
}

describe('BasePuzzleSolver drei Tipps zu einem Zug = nicht gelöst', () => {
  const noStock = { getBestMove: () => Promise.reject('x') } as unknown as StockfishService;

  it('wertet das Rätsel als Fehlversuch, wenn zu einem Zug alle drei Tipps aufgedeckt wurden', fakeAsync(() => {
    const s = new ThreeHintSolver(noStock);
    s.setup(START, 'e2e4 e7e5');   // 1.e4 spielt der Aufbau, der Löser zieht e7e5
    tick(600);
    s.showNextHint(); s.showNextHint(); s.showNextHint();
    s.onMoveMade({ orig: 'e7' as Key, dest: 'e5' as Key });
    tick(600);
    expect(s.state).toBe('FAILED');
    // Anzeige „Correct (kind of)“ (Wunsch 2026-11-23) — die Wertung bleibt FAILED; ein neues Puzzle setzt zurück.
    expect(s.solvedWithAllHints).toBeTrue();
    expect(s.kindOfSolved).toBeTrue();
    s.setup(START, 'e2e4 e7e5');
    tick(600);
    expect(s.kindOfSolved).toBeFalse();
  }));

  it('„Lösung zeigen“ ist kein „kind of“ — dort bleibt „Incorrect“ (2026-11-23)', fakeAsync(() => {
    const s = new ThreeHintSolver(noStock);
    s.setup(START, 'e2e4 e7e5');
    tick(600);
    expect(s.kindOfSolved).toBeFalse();
    s.revealSolution();
    expect(s.kindOfSolved).toBeFalse();
    discardPeriodicTasks();
  }));

  it('zwei Tipps lassen das Rätsel gelöst', fakeAsync(() => {
    const s = new ThreeHintSolver(noStock);
    s.setup(START, 'e2e4 e7e5');
    tick(600);
    s.showNextHint(); s.showNextHint();
    s.onMoveMade({ orig: 'e7' as Key, dest: 'e5' as Key });
    tick(600);
    expect(s.state).toBe('SOLVED');
    expect(s.kindOfSolved).toBeFalse();
  }));
});

class ArrowSolver extends TestSolver {
  protected override get opponentArrowMode(): 'off' | 'timed' | 'persist' { return 'persist'; }
}

describe('BasePuzzleSolver Gegnerzug-Pfeil (Crazy = bleibend)', () => {
  it('lässt den Gegnerzug-Pfeil im persist-Modus stehen, bis der User zieht', fakeAsync(() => {
    const stockfish = { getBestMove: () => Promise.reject('x') } as unknown as StockfishService;
    const s = new ArrowSolver(stockfish);
    s.setup(START, 'e2e4 e7e5 g1f3 b8c6');   // Setup e4; Schwarz am Zug
    tick(600);

    s.onMoveMade({ orig: 'e7' as Key, dest: 'e5' as Key });   // korrekt → THINKING
    tick(400);                                                 // Solver spielt g1f3 → Pfeil gesetzt
    expect(s.vizOpponentLastMove).toBeDefined();
    tick(3000);                                                // persist: kein Auto-Ausblenden
    expect(s.vizOpponentLastMove).toBeDefined();

    s.onMoveMade({ orig: 'b8' as Key, dest: 'c6' as Key });   // User zieht → Pfeil weg
    expect(s.vizOpponentLastMove).toBeUndefined();
    discardPeriodicTasks();
  }));

  it('markiert schon den ersten (automatischen) Gegnerzug nach dem Setup', fakeAsync(() => {
    const stockfish = { getBestMove: () => Promise.reject('x') } as unknown as StockfishService;
    const s = new ArrowSolver(stockfish);
    s.setup(START, 'e2e4 e7e5 g1f3 b8c6');   // Setup e2e4 → soll direkt einen Pfeil setzen
    tick(600);
    expect(s.vizOpponentLastMove).toEqual(['e2' as Key, 'e4' as Key]);
    discardPeriodicTasks();
  }));

  it('setzt im off-Modus (kein Viz/Crazy) keinen Pfeil', fakeAsync(() => {
    const stockfish = { getBestMove: () => Promise.reject('x') } as unknown as StockfishService;
    const s = new TestSolver(stockfish);   // opponentArrowMode = 'off' (visualizationMode 0)
    s.setup(START, 'e2e4 e7e5 g1f3 b8c6');
    tick(600);
    s.onMoveMade({ orig: 'e7' as Key, dest: 'e5' as Key });
    tick(400);
    expect(s.vizOpponentLastMove).toBeUndefined();
    discardPeriodicTasks();
  }));
});

describe('BasePuzzleSolver playSolutionFromStart (geteiltes Aufgeben)', () => {
  it('spielt die Lösung ab Zug 0 selbsttätig durch und stoppt am Ende', fakeAsync(() => {
    const stockfish = { getBestMove: () => Promise.reject('x') } as unknown as StockfishService;
    const solver = new TestSolver(stockfish);
    solver.setup(START, 'e2e4 e7e5 g1f3 b8c6');   // 4 Lösungszüge → reviewTotal = 4
    tick(600);

    (solver as unknown as { playSolutionFromStart(): void }).playSolutionFromStart();
    expect(solver.reviewMode).toBeTrue();
    expect(solver.reviewIndex).toBe(0);

    tick(900); expect(solver.reviewIndex).toBe(1);
    tick(900 * 3); expect(solver.reviewIndex).toBe(4);   // bis ans Ende
    tick(900); expect(solver.reviewIndex).toBe(4);       // gestoppt, läuft nicht weiter
  }));
});

describe('BasePuzzleSolver geduldeter Alternativzug ([%alt])', () => {
  it('wertet einen Alt-Zug nicht als Fehler: Hinweis, kurz halten, zurücknehmen, Hauptzug bleibt erwartet', fakeAsync(() => {
    const stockfish = { getBestMove: () => Promise.reject('x') } as unknown as StockfishService;
    const solver = new TestSolver(stockfish);

    // 1.e4 automatisch; Schwarz löst ab e7e5 (moveIndex 1). d7d5 sei geduldete Alternative.
    solver.setup(START, 'e2e4 e7e5 g1f3 b8c6');
    tick(600);
    const afterSetup = solver.fen;
    solver.setAlts({ 1: ['d7d5'] });

    solver.onMoveMade({ orig: 'd7' as Key, dest: 'd5' as Key });
    // Zug wird kurz gezeigt, als Alternative gewürdigt, NICHT als Lösungszug gezählt.
    expect(solver.altNoticeCount).toBe(1);
    expect(solver.state).toBe('THINKING');
    expect(solver.moveIdx).toBe(1);          // kein Fortschritt

    tick(1400);                              // ALT_HOLD_MS
    expect(solver.state).toBe('AWAITING_USER_MOVE');
    expect(solver.fen).toBe(afterSetup);     // zurückgenommen, Hauptzug e7e5 weiter erwartet
    expect(solver.moveIdx).toBe(1);
  }));

  it('Mausrutscher WÄHREND des Alt-Holds nimmt beide Halbzüge zurück und lässt das Brett spielbar', fakeAsync(() => {
    // FALLE: der Hold steht auf THINKING, obwohl der Solver längst geantwortet hat. Der Mausrutscher
    // schloss daraus „noch keine Antwort" und nahm nur EINEN Halbzug zurück: die Stellung landete
    // beim Gegner am Zug, kein Timer lief mehr, es gab keine legalen Züge, und der Mausrutscher war
    // verbraucht — das Puzzle war nur noch per Zurücksetzen/Aufgeben verlassbar (im Kurs kostete das
    // den Versuch). Dazu überschrieb der Hold-Timer den zurückgenommenen Stand nachträglich.
    const stockfish = { getBestMove: () => Promise.resolve('g1f3') } as unknown as StockfishService;
    const solver = new TestSolver(stockfish);

    // 1.e4 automatisch; Schwarz löst e7e5 (Zug 1) — danach antwortet der Solver mit Nf3.
    solver.setup(START, 'e2e4 e7e5 g1f3 b8c6');
    tick(600);
    solver.setAlts({ 3: ['a7a6'] });

    solver.onMoveMade({ orig: 'e7' as Key, dest: 'e5' as Key });   // korrekt
    tick(1200);                                                     // Solver spielt Nf3
    expect(solver.state).toBe('AWAITING_USER_MOVE');
    const beforeAlt = solver.fen;

    solver.onMoveMade({ orig: 'a7' as Key, dest: 'a6' as Key });   // geduldete Alternative → Hold
    expect(solver.state).toBe('THINKING');

    solver.mouseslip();
    // Zwei Halbzüge zurück: eigener Zug e5 UND die Solver-Antwort Nf3 → wieder am Zug.
    expect(solver.state).toBe('AWAITING_USER_MOVE');
    expect(solver.fen).not.toBe(beforeAlt);
    expect(solver.fen.split(' ')[1]).toBe('b');                     // Schwarz (der Löser) am Zug
    expect(solver.moveIdx).toBe(1);

    tick(2000);                                                     // Hold-Timer darf nichts mehr tun
    expect(solver.state).toBe('AWAITING_USER_MOVE');
    expect(solver.fen.split(' ')[1]).toBe('b');
    discardPeriodicTasks();
  }));

  it('nicht als Alternative gelistete falsche Züge bleiben off-path (kein Alt-Hinweis)', fakeAsync(() => {
    const stockfish = { getBestMove: () => Promise.reject('x') } as unknown as StockfishService;
    const solver = new TestSolver(stockfish);
    solver.setup(START, 'e2e4 e7e5 g1f3 b8c6');
    tick(600);
    solver.setAlts({ 1: ['d7d5'] });

    solver.onMoveMade({ orig: 'a7' as Key, dest: 'a6' as Key });  // weder Haupt- noch Alt-Zug
    tick();
    expect(solver.altNoticeCount).toBe(0);
    expect(solver.state).toBe('PLAYING');    // off-path (Stockfish-Fehlerpfad)
  }));
});

describe('BasePuzzleSolver anderer Mattzug als der Buchzug (Woodpecker-Meldung 2026-11-30)', () => {
  // „The Woodpecker Method“: 1.Rd4 Rxd4 2.Re5+ Kg4 3.f3# — 3.h3# ist ebenfalls Matt.
  const FEN = '8/pr1r3p/6p1/2p1pk2/3b2N1/1P4P1/P2R1PKP/4R3 w - - 0 1';
  const BOOK = 'd2d4 d7d4 e1e5 f5g4 f2f3';

  /** Bis vor den dritten Zug spielen (Weiß am Zug, Buch erwartet f3#). */
  function upToMove3(moves = BOOK, alts: Record<number, string[]> = {}): TestSolver {
    const stockfish = { getBestMove: () => Promise.reject('x') } as unknown as StockfishService;
    const solver = new TestSolver(stockfish);
    solver.setupAt(FEN, moves, -1);
    solver.setAlts(alts);
    solver.onMoveMade({ orig: 'd2' as Key, dest: 'd4' as Key });
    tick(400);
    solver.onMoveMade({ orig: 'e1' as Key, dest: 'e5' as Key });
    tick(400);
    expect(solver.state).toBe('AWAITING_USER_MOVE');
    expect(solver.moveIdx).toBe(4);
    return solver;
  }

  it('3.h3# statt 3.f3#: gelöst, kein Fehler, kein „auch gut, spiel …“', fakeAsync(() => {
    const solver = upToMove3();
    solver.onMoveMade({ orig: 'h2' as Key, dest: 'h3' as Key });
    expect(solver.state).toBe('SOLVED');
    expect(solver.alternativeSolve).toBeFalse();     // Buchzug ist auch Matt → gleichwertig
    expect(solver.wrongMoveCount).toBe(0);
    expect(solver.altNoticeCount).toBe(0);
    expect(solver.mateNotices).toEqual([true]);
    expect(new Chess(solver.fen).isCheckmate()).toBeTrue();
    expect(solver.fen.split(' ')[0]).toBe('8/pr5p/6p1/2p1R3/3r2k1/1P4PP/P4PK1/8');   // Bauer auf h3, f2 steht noch
    tick(2000);
    expect(solver.state).toBe('SOLVED');             // kein Alt-Hold, der zurücknimmt
  }));

  it('auch wenn h3 als geduldete Alternative ([%alt]) gelistet ist: gelöst statt zurückgenommen', fakeAsync(() => {
    const solver = upToMove3(BOOK, { 4: ['h2h3'] });
    solver.onMoveMade({ orig: 'h2' as Key, dest: 'h3' as Key });
    expect(solver.state).toBe('SOLVED');
    expect(solver.altNoticeCount).toBe(0);
    expect(solver.wrongMoveCount).toBe(0);
    tick(2000);
    expect(solver.state).toBe('SOLVED');
  }));

  it('Matt, obwohl das Buch länger spielt: gelöst als eigene Lösung', fakeAsync(() => {
    const solver = upToMove3('d2d4 d7d4 e1e5 f5g4 a2a3 a7a6');
    solver.onMoveMade({ orig: 'f2' as Key, dest: 'f3' as Key });
    expect(solver.state).toBe('SOLVED');
    expect(solver.alternativeSolve).toBeTrue();
    expect(solver.wrongMoveCount).toBe(0);
    expect(solver.mateNotices).toEqual([false]);
  }));

  it('Gegenprobe: ein geduldeter Nicht-Matt-Alternativzug wird wie bisher gezeigt und zurückgenommen', fakeAsync(() => {
    const solver = upToMove3(BOOK, { 4: ['a2a3'] });
    const before = solver.fen;
    solver.onMoveMade({ orig: 'a2' as Key, dest: 'a3' as Key });
    expect(solver.altNoticeCount).toBe(1);
    expect(solver.mateNotices).toEqual([]);
    expect(solver.state).toBe('THINKING');
    tick(1400);
    expect(solver.state).toBe('AWAITING_USER_MOVE');
    expect(solver.fen).toBe(before);
    expect(solver.wrongMoveCount).toBe(0);
  }));

  it('Gegenprobe: ein falscher Nicht-Matt-Zug bleibt ein Fehlzug (off-path)', fakeAsync(() => {
    const solver = upToMove3();
    solver.onMoveMade({ orig: 'a2' as Key, dest: 'a4' as Key });
    tick();
    expect(solver.mateNotices).toEqual([]);
    expect(solver.wrongMoveCount).toBe(1);
    expect(solver.state).toBe('PLAYING');
  }));
});

describe('BasePuzzleSolver Off-Path-Tipps („falsch abgebogen")', () => {
  it('Tipp-Knopf bleibt off-path sichtbar und deckt gestuft die falsche Abzweigung auf', fakeAsync(() => {
    const stockfish = { getBestMove: () => Promise.reject('x') } as unknown as StockfishService;
    const solver = new TestSolver(stockfish);
    solver.setup(START, 'e2e4 e7e5 g1f3 b8c6');   // e4 auto; Loeserzug 1 = e7e5 (Schwarz)
    tick(600);

    // Auf dem Pfad hat der TestSolver keine normalen Tipps (availableHints leer) → kein Knopf.
    expect(solver.onSolutionPath).toBeTrue();
    expect(solver.hasHints).toBeFalse();

    // Falscher (legaler) Zug → off-path.
    solver.onMoveMade({ orig: 'a7' as Key, dest: 'a6' as Key });
    tick();
    expect(solver.onSolutionPath).toBeFalse();

    // Knopf bleibt: off-path-Tipps sind verfuegbar, aber noch verdeckt (Stufe 0).
    expect(solver.hasHints).toBeTrue();
    expect(solver.totalHints).toBe(3);
    expect(solver.hintLevel).toBe(0);
    expect(solver.shownHints).toEqual([]);
    expect(solver.offPathUserMoveNumber).toBe(1);   // 1. eigener Loeserzug war die Abzweigung

    // Gestuft aufdecken: Stufe 3 nennt die Zug-Nummer.
    solver.showNextHint();
    expect(solver.shownHints).toEqual(['off1']);
    solver.showNextHint();
    solver.showNextHint();
    expect(solver.shownHints).toEqual(['off1', 'off2', 'wrong-1']);
    expect(solver.canShowMoreHints).toBeFalse();

    // Off-Path-Tipps zaehlen NICHT fuers hintsUsed-Statistikfeld (maxHintLevel bleibt 0).
    expect((solver as unknown as { maxHintLevel: number }).maxHintLevel).toBe(0);
  }));

  it('zurueck auf dem Pfad (Mausrutscher) setzt die Off-Path-Tipps zurueck', fakeAsync(() => {
    const stockfish = { getBestMove: () => Promise.reject('x') } as unknown as StockfishService;
    const solver = new TestSolver(stockfish);
    solver.setup(START, 'e2e4 e7e5 g1f3 b8c6');
    tick(600);
    solver.onMoveMade({ orig: 'a7' as Key, dest: 'a6' as Key });
    tick();
    expect(solver.offPathUserMoveNumber).toBe(1);

    solver.mouseslip();
    expect(solver.onSolutionPath).toBeTrue();
    expect(solver.offPathUserMoveNumber).toBeNull();
    expect(solver.hasHints).toBeFalse();   // wieder auf dem Pfad, TestSolver hat keine On-Path-Tipps
  }));
});

describe('BasePuzzleSolver Lösezeit-Timer', () => {
  it('startTimer ist idempotent — ein zweiter Start hinterlässt kein Waisen-Intervall', fakeAsync(() => {
    // FALLE: mehrere Wege setzen ein neues Puzzle auf, OHNE vorher stopTimer() zu rufen
    // („Überspringen" ist im Kurs mitten im Lösen klickbar, dazu Zurücksetzen, Retry, Navigation).
    // Ohne clearInterval blieb je Aufruf ein Intervall zurück: es überlebte ngOnDestroy (das nur das
    // jüngste Handle kennt) und schrieb sekündlich weiter die Zwischenzeit — es belebte damit genau
    // den Eintrag wieder, den die Versuchs-Erfassung gelöscht hatte, und dasselbe Kurs-Puzzle
    // startete später mit aufgeblähter Zeit.
    const stockfish = { getBestMove: () => Promise.reject('x') } as unknown as StockfishService;
    const solver = new TestSolver(stockfish);

    solver.startTimerPublic();
    solver.startTimerPublic();     // zweiter Start, ohne zu stoppen
    solver.startTimerPublic();

    tick(3000);
    solver.stopTimerPublic();
    // Genau EIN laufendes Intervall → 3 Ticks. Mit den Waisen wären es 9 gewesen.
    expect(solver.tickCount).toBe(3);

    tick(3000);                    // nach stopTimer darf gar nichts mehr ticken
    expect(solver.tickCount).toBe(3);
    discardPeriodicTasks();
  }));
});


describe('BasePuzzleSolver auf dem gemeinsamen Kern (shared/chess/line-solver)', () => {
  /** Schwarz am Zug (Setup-Zug Kg6-g7), danach löst WEISS mit der Umwandlung e7e8. */
  const PROMO = '8/4P3/6k1/8/8/8/8/4K3 b - - 0 1';
  const rejecting = () => ({ getBestMove: () => Promise.reject('x') } as unknown as StockfishService);

  it('Umwandlung OHNE gewählte Figur zählt als der erwartete Umwandlungszug (Präfix-Regel)', fakeAsync(() => {
    const solver = new TestSolver(rejecting());
    solver.setup(PROMO, 'g6g7 e7e8q');
    tick(600);

    // Der Nutzer zieht nur e7→e8; die Figur nennt er nicht — die Lösung setzt sie.
    solver.onMoveMade({ orig: 'e7' as Key, dest: 'e8' as Key });
    tick(600);

    expect(solver.state).toBe('SOLVED');
    expect(solver.fen.startsWith('4Q3/')).toBeTrue();   // Dame, nicht chess.js' erster Treffer (Springer)
    expect(solver.wrongMoveCount).toBe(0);
    discardPeriodicTasks();
  }));

  it('eine ANDERE Umwandlungsfigur als erwartet bleibt ein Fehlzug', fakeAsync(() => {
    const solver = new TestSolver(rejecting());
    solver.setup(PROMO, 'g6g7 e7e8q');
    tick(600);

    solver.onMoveMade({ orig: 'e7' as Key, dest: 'e8' as Key, promotion: 'r' });
    tick(600);

    expect(solver.state).not.toBe('SOLVED');
    expect(solver.wrongMoveCount).toBe(1);
    expect(solver.fen.startsWith('4R3/')).toBeTrue();   // der Fehlzug selbst steht auf dem Brett
    discardPeriodicTasks();
  }));

  it('die Präfix-Regel gilt auch für eine geduldete Alternative ([%alt])', fakeAsync(() => {
    const solver = new TestSolver(rejecting());
    solver.setup(PROMO, 'g6g7 e1e2');        // erwartet ist der Königszug …
    tick(600);
    solver.setAlts({ 1: ['e7e8q'] });        // … geduldet ist die Umwandlung

    const before = solver.fen;
    solver.onMoveMade({ orig: 'e7' as Key, dest: 'e8' as Key });   // wieder ohne Figur

    expect(solver.altNoticeCount).toBe(1);
    expect(solver.state).toBe('THINKING');   // kurz zeigen …
    expect(solver.fen).toBe(before);         // … `chess` bleibt unangetastet
    expect(solver.wrongMoveCount).toBe(0);

    tick(1500);                              // Hold abgelaufen → Hauptzug wird weiter verlangt
    expect(solver.state).toBe('AWAITING_USER_MOVE');
    expect(solver.moveIdx).toBe(1);
    discardPeriodicTasks();
  }));
});

// Codereview UX-045: Hinter dem Spielweise-Dialog zeigt der Löser die Aufgabe schon, startet aber nichts.
describe('BasePuzzleSolver previewSetup (Aufgabe zeigen, nichts starten)', () => {
  it('klassisch (startPly 0): Stellung VOR dem Setup-Zug, Blick des Lösers, keine Zugziele, Zustand bleibt', () => {
    const s = new TestSolver({} as StockfishService);
    // Bewusst NICHT die Grundstellung (= Default-boardFen), sonst bewiese die FEN-Prüfung nichts.
    const AUFGABE = 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3';
    expect(s.boardFen).not.toBe(AUFGABE);
    (s as any).previewSetup(AUFGABE, 'f1b5 a7a6 b5a4', 0);
    expect(s.boardFen).toBe(AUFGABE);
    expect(s.orientation).toBe('black');      // Weiß spielt den Setup-Zug → Schwarz löst
    expect(s.dests.size).toBe(0);
    expect(s.lastMove).toBeUndefined();
    expect(s.state).toBe('LOADING');
    expect(s.elapsedSeconds).toBe(0);
  });

  it('Vorspiel (startPly 2) und Trainingsstellung (startPly -1) wie setupSolver', () => {
    const s = new TestSolver({} as StockfishService);
    (s as any).previewSetup(START, 'e2e4 e7e5 g1f3 b8c6', 2);
    expect(s.boardFen.split(' ')[0]).toBe('rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR');
    expect(s.orientation).toBe('black');      // g1f3 (Weiß) ist der Setup-Zug

    (s as any).previewSetup(START, 'e2e4 e7e5', -1);
    expect(s.boardFen).toBe(START);
    expect(s.orientation).toBe('white');      // FEN ist die Trainingsstellung, Weiß am Zug löst
  });
});

describe('BasePuzzleSolver Durchsicht blättern (geteilte Vorgabe)', () => {
  const rejecting = () => ({ getBestMove: () => Promise.reject('x') } as unknown as StockfishService);
  class KeySolver extends TestSolver {
    arrow(e: KeyboardEvent): boolean { return this.reviewArrowKey(e); }
  }

  it('Pfeiltasten blättern, andere Tasten nicht; reviewNext stoppt die Auto-Wiedergabe', fakeAsync(() => {
    const solver = new KeySolver(rejecting());
    solver.setup(START, 'e2e4 e7e5 g1f3 b8c6');
    tick(600);
    solver.reviewIndex = 2;
    expect(solver.arrow(new KeyboardEvent('keydown', { key: 'ArrowLeft' }))).toBeTrue();
    expect(solver.reviewIndex).toBe(1);
    expect(solver.arrow(new KeyboardEvent('keydown', { key: 'ArrowRight' }))).toBeTrue();
    expect(solver.reviewIndex).toBe(2);
    expect(solver.arrow(new KeyboardEvent('keydown', { key: 'Enter' }))).toBeFalse();
    expect(solver.reviewIndex).toBe(2);

    solver.revealSolution();          // startet die Auto-Wiedergabe ab 0
    expect(solver.reviewIndex).toBe(0);
    solver.reviewNext();              // manuell → Wiedergabe stoppt
    tick(5000);
    expect(solver.reviewIndex).toBe(1);

    solver.revealSolution();
    solver.reviewLast();              // Sprung ans Ende stoppt die Wiedergabe ebenso
    expect(solver.reviewIndex).toBe(solver.reviewTotal);
    solver.reviewFirst();
    tick(5000);
    expect(solver.reviewIndex).toBe(0);
    solver.reviewMode = true;
    solver.exitReview();
    expect(solver.reviewMode).toBeFalse();
    discardPeriodicTasks();
  }));
});

describe('BasePuzzleSolver onFirstWrongMove (P-1)', () => {
  class HookSolver extends TestSolver {
    hookCalls = 0;
    protected override onFirstWrongMove(): void { this.hookCalls++; }
  }
  const noEngine = { getBestMove: () => Promise.reject('x') } as unknown as StockfishService;

  it('ruft den Hook genau beim ersten Fehlzug — nicht bei richtigen Zügen, nicht beim zweiten Fehlzug', fakeAsync(() => {
    const s = new HookSolver(noEngine);
    s.setup(START, 'e2e4 e7e5 g1f3 b8c6');
    tick(600);
    s.onMoveMade({ orig: 'e7' as Key, dest: 'e5' as Key });   // richtig
    tick(400);
    expect(s.hookCalls).toBe(0);
    s.onMoveMade({ orig: 'a7' as Key, dest: 'a6' as Key });   // erster Fehlzug
    tick();
    expect(s.hookCalls).toBe(1);
    s.onMoveMade({ orig: 'h7' as Key, dest: 'h6' as Key });   // weiter off-path
    tick();
    expect(s.hookCalls).toBe(1);
  }));

  it('Mausrutscher ruft den Hook nicht; ein neuer Fehlzug danach auch nicht (Zählung läuft weiter)', fakeAsync(() => {
    const s = new HookSolver(noEngine);
    s.setup(START, 'e2e4 e7e5 g1f3 b8c6');
    tick(600);
    s.onMoveMade({ orig: 'a7' as Key, dest: 'a6' as Key });
    tick();
    s.mouseslip();
    s.onMoveMade({ orig: 'h7' as Key, dest: 'h6' as Key });
    tick();
    expect(s.hookCalls).toBe(1);
  }));

  it('ein geduldeter Alternativzug ist kein Fehlzug', fakeAsync(() => {
    const s = new HookSolver(noEngine);
    s.setup(START, 'e2e4 e7e5 g1f3 b8c6');
    s.setAlts({ 1: ['c7c5'] });
    tick(600);
    s.onMoveMade({ orig: 'c7' as Key, dest: 'c5' as Key });
    tick(1500);
    expect(s.hookCalls).toBe(0);
  }));

  it('ein abweichender Zug, der selbst mattsetzt, ist eine Lösung und kein Fehlzug', fakeAsync(() => {
    // Nach Ta3 (Setup) ist Weiß am Zug; erwartet ist Da4, Dd8 setzt aber sofort matt (Grundreihe).
    const FEN = '6k1/5ppp/8/8/8/8/r4PPP/3Q2K1 b - - 0 1';
    const s = new HookSolver(noEngine);
    s.setup(FEN, 'a2a3 d1a4');
    tick(600);
    s.onMoveMade({ orig: 'd1' as Key, dest: 'd7' as Key });   // kein Matt → Fehlzug
    tick();
    expect(s.hookCalls).toBe(1);

    const t = new HookSolver(noEngine);
    t.setup(FEN, 'a2a3 d1a4');
    tick(600);
    t.onMoveMade({ orig: 'd1' as Key, dest: 'd8' as Key });   // Dd8# statt Da4 → gelöst
    tick();
    expect(t.hookCalls).toBe(0);
    expect(t.state).toBe('SOLVED');
  }));

  it('nach neuem Aufsetzen zählt der erste Fehlzug wieder (die Komponente entscheidet über Doppelmeldungen)', fakeAsync(() => {
    const s = new HookSolver(noEngine);
    s.setup(START, 'e2e4 e7e5 g1f3 b8c6');
    tick(600);
    s.onMoveMade({ orig: 'a7' as Key, dest: 'a6' as Key });
    tick();
    s.setup(START, 'e2e4 e7e5 g1f3 b8c6');
    tick(600);
    s.onMoveMade({ orig: 'a7' as Key, dest: 'a6' as Key });
    tick();
    expect(s.hookCalls).toBe(2);
  }));
});

// Meldung 2026-11-23 (Woodpecker-Löser): nach dem Mausrutscher fehlten „Zurücksetzen“ und der Tipp-Knopf. Der Mausrutscher
// nimmt nur das letzte Zugpaar zurück; steht danach noch ein Fehlzug auf dem Brett, bleibt der Löser off-path (vorher hielt
// er sich für „auf dem Pfad“: erwarteter Zug unspielbar → kein Tipp) und das Log behält den Fehlzug (Reset bleibt).
describe('BasePuzzleSolver Mausrutscher nach mehreren Off-Path-Zügen', () => {
  class HintSolver extends TestSolver {
    override get availableHints(): string[] { return this.currentMoveHint ? ['t1', 't2', 't3'] : []; }
  }
  const pawnReply = { getBestMove: (fen: string) => {
    const m = new Chess(fen).moves({ verbose: true }).find(x => x.piece === 'p')!;
    return Promise.resolve({ move: m.from + m.to, eval: '0.3' });
  } } as unknown as StockfishService;

  it('nimmt nur das letzte Zugpaar zurück; bleibt off-path mit „falsch abgebogen“-Tipps und Zurücksetzen', fakeAsync(() => {
    const solver = new HintSolver(pawnReply);
    solver.setup(START, 'e2e4 e7e5 g1f3 b8c6');   // e4 auto; Löserzug 1 = e7e5
    tick(600);
    solver.onMoveMade({ orig: 'a7' as Key, dest: 'a6' as Key }); tick(); tick(500);   // Fehlzug + Antwort
    const afterFirstPair = solver.fen;
    solver.onMoveMade({ orig: 'b7' as Key, dest: 'b6' as Key }); tick(); tick(500);   // weiter off-path
    expect(solver.state).toBe('PLAYING');

    solver.mouseslip();
    expect(solver.fen).toBe(afterFirstPair);          // nur b6 + Antwort zurück, a6 steht noch
    expect(solver.onSolutionPath).toBeFalse();
    expect(solver.state).toBe('PLAYING');
    expect(solver.hasHints && solver.canShowMoreHints).toBeTrue();
    solver.showNextHint(); solver.showNextHint(); solver.showNextHint();
    expect(solver.shownHints).toEqual(['off1', 'off2', 'wrong-1']);   // Stufe 3: Abzweigung beim 1. Zug
    expect(canReset(solver.state, solver.hasMadeFirstMove)).toBeTrue();
    // Weiterspielen bleibt freies Spiel (kein Lösungsvergleich gegen e7e5).
    solver.onMoveMade({ orig: 'h7' as Key, dest: 'h6' as Key });
    expect(solver.onSolutionPath).toBeFalse();
    expect(solver.moveIdx).toBe(1);
    tick(); tick(500);
    discardPeriodicTasks();
  }));

  it('nach einem einzelnen Fehlzug als erstem Zug: Zurücksetzen bleibt sichtbar', fakeAsync(() => {
    const solver = new HintSolver(pawnReply);
    solver.setup(START, 'e2e4 e7e5 g1f3 b8c6');
    tick(600);
    solver.onMoveMade({ orig: 'a7' as Key, dest: 'a6' as Key }); tick(); tick(500);
    solver.mouseslip();
    expect(solver.hasMadeFirstMove).toBeTrue();
    expect(canReset(solver.state, solver.hasMadeFirstMove)).toBeTrue();
    expect(solver.hasHints && solver.canShowMoreHints).toBeTrue();
    discardPeriodicTasks();
  }));
});

// Wunsch 2026-11-30 (Woodpecker Aufgabe 36: abgewichen, +3,9 → +6,5, trotzdem verloren): abseits der Lösung, aber noch
// auf Gewinn (Spieler-Sicht ≥ +2 oder Matt), führt „Zurück zur Lösung“ ohne Verlust vor den abweichenden Zug.
describe('BasePuzzleSolver „Zurück zur Lösung“ (noch auf Gewinn)', () => {
  class ReturnSolver extends TestSolver {
    hookCalls = 0;
    free = true;
    protected override onFirstWrongMove(): void { this.hookCalls++; }
    protected override get freeReturnToLine(): boolean { return this.free; }
    override get availableHints(): string[] { return ['t1', 't2', 't3']; }
    get wrongCount(): number { return this.wrongMoveCount; }
    get logLength(): number { return this.moveLog.length; }
    get hintMax(): number { return this.maxHintLevel; }
    flush(): void { this.flushWrongReport(); }
  }
  /** Stockfish antwortet mit `move`; die Bewertung (Weiß-Sicht) kommt aus der Liste, die letzte bleibt stehen.
   *  Reihenfolge seit 2026-12-01: Gegnerantwort nach dem Fehlzug (Bewertung nach dem eigenen Zug), dann EINMAL je
   *  Abzweigung die Buchlinie (Stellung nach dem vorgesehenen Zug), dann weitere Gegnerantworten. */
  function engine(evals: string[], moves: string[]): StockfishService {
    let i = 0;
    return {
      getBestMove: () => {
        const r = { move: moves[Math.min(i, moves.length - 1)], eval: evals[Math.min(i, evals.length - 1)] };
        i++;
        return Promise.resolve(r);
      },
    } as unknown as StockfishService;
  }
  // Weiß löst ab 1.e4 (startPly -1): Lösung e2e4 e7e5 g1f3 — der User spielt d2d4 statt e2e4.
  const LINE = 'e2e4 e7e5 g1f3 b8c6';

  it('Gewinnstellung nach der Abweichung: Rücksprung angeboten, Fehlzug noch nicht gemeldet', fakeAsync(() => {
    const s = new ReturnSolver(engine(['+3.5', '+5.0'], ['d7d5']));
    s.setupAt(START, LINE, -1);
    s.onMoveMade({ orig: 'd2' as Key, dest: 'd4' as Key });
    tick();
    expect(s.canReturnToLine).toBeFalse();   // erst nach den 400 ms ist der Löser am Zug (PLAYING)
    tick(400);
    expect(s.state).toBe('PLAYING');
    expect(s.canReturnToLine).toBeTrue();
    expect(s.returnToLineKind).toBe('winning');
    expect(s.hookCalls).toBe(0);
  }));

  it('Knopf: Stellung vor dem abweichenden Zug, kein Fehler, danach Buchweg → gelöst', fakeAsync(() => {
    const s = new ReturnSolver(engine(['+3.5', '+5.0', '+3.5'], ['d7d5', 'x', 'e7e5']));
    s.setupAt(START, LINE, -1);
    s.onMoveMade({ orig: 'd2' as Key, dest: 'd4' as Key });
    tick(400);
    s.onMoveMade({ orig: 'c2' as Key, dest: 'c4' as Key });   // weiterer Zug abseits
    tick(400);
    expect(s.canReturnToLine).toBeTrue();
    s.returnToLine();
    expect(s.fen).toBe(START);
    expect(s.state).toBe('AWAITING_USER_MOVE');
    expect(s.onSolutionPath).toBeTrue();
    expect(s.wrongCount).toBe(0);
    expect(s.logLength).toBe(0);
    expect(s.offPathUserMoveNumber).toBeNull();
    expect(s.canReturnToLine).toBeFalse();
    // Buchweg: e4 (e5 kommt aus der Lösung), Sf3 → gelöst, ohne je einen Fehlversuch zu melden.
    s.onMoveMade({ orig: 'e2' as Key, dest: 'e4' as Key });
    tick(400);
    s.onMoveMade({ orig: 'g1' as Key, dest: 'f3' as Key });
    tick(400);
    expect(s.state).toBe('SOLVED');
    expect(s.hookCalls).toBe(0);
    s.flush();
    expect(s.hookCalls).toBe(0);   // nichts mehr aufgeschoben
  }));

  // Meldung 2026-12-01: der Zähler sprang beim Verlassen der Linie von „1/3“ auf „1/1“. Solange die Abweichung nicht
  // gewertet ist, bleibt die Tipp-Leiter des erwarteten Zugs: Stufe und Gesamtzahl unverändert; ein abseits
  // aufgedeckter Tipp ist der nächste Tipp zum Buchzug und zählt (sonst gäbe es Tipps gratis über den Umweg).
  it('Tipp-Leiter des erwarteten Zugs gilt abseits weiter: Stufe/Gesamtzahl bleiben, auch nach dem Rücksprung', fakeAsync(() => {
    const s = new ReturnSolver(engine(['+3.5', '+5.0'], ['d7d5']));
    s.setupAt(START, LINE, -1);
    s.showNextHint();                // ein Tipp zum erwarteten Zug (zählt)
    const total = s.totalHints;
    const shown = s.shownHints;
    s.onMoveMade({ orig: 'd2' as Key, dest: 'd4' as Key });
    expect(s.hintLevel).toBe(1);
    expect(s.totalHints).toBe(total);
    tick(400);
    expect(s.canReturnToLine).toBeTrue();
    expect(s.hintLevel).toBe(1);
    expect(s.totalHints).toBe(total);
    expect(s.shownHints).toEqual(shown);
    s.showNextHint();                // nächster Tipp zum Buchzug: zählt
    s.returnToLine();
    expect(s.hintLevel).toBe(2);
    expect(s.totalHints).toBe(total);
    expect(s.hintMax).toBe(2);
  }));

  it('d16: setzt der Buchzug sofort matt, heißt seine Bewertung „#0“ (im Satz „Matt in 1“)', fakeAsync(() => {
    const s = new ReturnSolver(engine(['#4'], ['h7h6']));
    s.setupAt('6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1', 'a1a8', -1);
    s.onMoveMade({ orig: 'a1' as Key, dest: 'a7' as Key });
    tick(400);
    expect((s as unknown as { bookLineEval: string }).bookLineEval).toBe('#0');
  }));

  it('Matt für den Spieler gilt als Gewinn; Schwarz liest die Bewertung gespiegelt', fakeAsync(() => {
    const w = new ReturnSolver(engine(['#4', '+0.4'], ['d7d5']));
    w.setupAt(START, LINE, -1);
    w.onMoveMade({ orig: 'd2' as Key, dest: 'd4' as Key });
    tick(400);
    expect(w.canReturnToLine).toBeTrue();

    // Schwarz löst (1.e4 vorgespielt): Weiß-Sicht -2.5 = Schwarz +2.5 → noch auf Gewinn.
    const b = new ReturnSolver(engine(['-2.5', '-4.0'], ['g1f3']));
    b.setup(START, LINE);
    tick(600);
    b.onMoveMade({ orig: 'a7' as Key, dest: 'a6' as Key });
    tick(400);
    expect(b.canReturnToLine).toBeTrue();
    expect(b.returnToLineKind).toBe('winning');
  }));

  it('keine Gewinnstellung (< +2) und deutlich schlechter als das Buch: kein Rücksprung, Fehlzug gemeldet', fakeAsync(() => {
    const s = new ReturnSolver(engine(['+1.9', '+3.0'], ['d7d5']));
    s.setupAt(START, LINE, -1);
    s.onMoveMade({ orig: 'd2' as Key, dest: 'd4' as Key });
    tick(400);
    expect(s.canReturnToLine).toBeFalse();
    expect(s.hookCalls).toBe(1);
    s.returnToLine();                // wirkungslos
    expect(s.onSolutionPath).toBeFalse();
    expect(s.wrongCount).toBe(1);
  }));

  it('erst auf Gewinn, dann nicht mehr: Meldung nachgeholt, Rücksprung weg', fakeAsync(() => {
    const s = new ReturnSolver(engine(['+3.0', '+5.0', '+0.4'], ['d7d5', 'x', 'e7e5']));
    s.setupAt(START, LINE, -1);
    s.onMoveMade({ orig: 'd2' as Key, dest: 'd4' as Key });
    tick(400);
    expect(s.canReturnToLine).toBeTrue();
    s.onMoveMade({ orig: 'h2' as Key, dest: 'h3' as Key });
    tick(400);
    expect(s.canReturnToLine).toBeFalse();
    expect(s.hookCalls).toBe(1);
  }));

  it('ohne Bewertung (Stockfish-Fehler) kein Rücksprung, Meldung sofort', fakeAsync(() => {
    const s = new ReturnSolver({ getBestMove: () => Promise.reject('x') } as unknown as StockfishService);
    s.setupAt(START, LINE, -1);
    s.onMoveMade({ orig: 'd2' as Key, dest: 'd4' as Key });
    tick(400);
    expect(s.canReturnToLine).toBeFalse();
    expect(s.hookCalls).toBe(1);
  }));

  it('Mausrutscher abseits zählt den Fehlversuch wie bisher', fakeAsync(() => {
    const s = new ReturnSolver(engine(['+3.0', '+5.0'], ['d7d5']));
    s.setupAt(START, LINE, -1);
    s.onMoveMade({ orig: 'd2' as Key, dest: 'd4' as Key });
    tick(400);
    s.mouseslip();
    expect(s.hookCalls).toBe(1);
  }));

  it('ohne freeReturnToLine (Standard/Endless): Meldung sofort beim Fehlzug, kein Knopf', fakeAsync(() => {
    const s = new ReturnSolver(engine(['+5.0'], ['d7d5']));
    s.free = false;
    s.setupAt(START, LINE, -1);
    s.onMoveMade({ orig: 'd2' as Key, dest: 'd4' as Key });
    expect(s.hookCalls).toBe(1);
    tick(400);
    expect(s.canReturnToLine).toBeFalse();
  }));

  // ---- relativ zur Buchlinie (Wunsch 2026-12-01, Woodpecker Aufgabe 286) ----
  // Wunsch 2026-12-03: „Zurück zur Lösung“ springt auch bei „auch gut“ nur zur letzten Stellung der Lösung zurück —
  // der Buchzug wird NICHT für den Löser gespielt, er sucht ihn selbst.
  it('auch gut (nah an der Buchlinie): Knopf springt vor den eigenen Zug, spielt den Buchzug NICHT; Löser findet ihn → gelöst', fakeAsync(() => {
    const fens: string[] = [];
    const evals = ['+1.1', '+1.3'];
    let i = 0;
    const sf = { getBestMove: (fen: string) => { fens.push(fen); const e = evals[Math.min(i++, 1)];
      return Promise.resolve({ move: 'd7d5', eval: e }); } } as unknown as StockfishService;
    const s = new ReturnSolver(sf);
    s.setupAt(START, LINE, -1);
    s.onMoveMade({ orig: 'd2' as Key, dest: 'd4' as Key });
    tick(400);
    // zweite Suche = Buchlinie: Stellung nach dem vorgesehenen 1.e4
    const afterE4 = new Chess(START); afterE4.move('e4');
    expect(fens[1]).toBe(afterE4.fen());
    expect(s.returnToLineKind).toBe('close');
    expect(s.backOfferEvals).toEqual({ now: '+1.1', book: '+1.3' });
    expect(s.hookCalls).toBe(0);
    s.returnToLine();
    expect(s.fen).toBe(START);                       // Stellung vor d4, der Buchzug e4 ist NICHT gespielt
    expect(s.state).toBe('AWAITING_USER_MOVE');      // der Löser ist am Zug
    expect(s.onSolutionPath).toBeTrue();
    expect(s.wrongCount).toBe(0);
    expect(s.logLength).toBe(0);                     // der eigene Zug ist aus dem Log, nichts als richtig gezählt
    expect(s.canReturnToLine).toBeFalse();
    tick(1000);
    expect(s.fen).toBe(START);                       // auch später spielt niemand für ihn weiter
    s.onMoveMade({ orig: 'e2' as Key, dest: 'e4' as Key });
    tick(400);                                       // Buchantwort e7e5
    afterE4.move('e5');
    expect(s.fen).toBe(afterE4.fen());
    s.onMoveMade({ orig: 'g1' as Key, dest: 'f3' as Key });
    tick(400);
    expect(s.state).toBe('SOLVED');
    expect(s.hookCalls).toBe(0);
  }));

  it('Buchlinie wird je Abzweigung nur einmal bewertet', fakeAsync(() => {
    let calls = 0;
    const sf = { getBestMove: () => { calls++; return Promise.resolve({ move: calls === 3 ? 'e7e5' : 'd7d5', eval: '+1.2' }); } } as unknown as StockfishService;
    const s = new ReturnSolver(sf);
    s.setupAt(START, LINE, -1);
    s.onMoveMade({ orig: 'd2' as Key, dest: 'd4' as Key });
    tick(400);
    s.onMoveMade({ orig: 'h2' as Key, dest: 'h3' as Key });
    tick(400);
    expect(calls).toBe(3);   // Antwort, Buchlinie, Antwort — keine zweite Buch-Bewertung
    expect(s.returnToLineKind).toBe('close');
  }));

  it('Schwarz löst: Weiß-Sicht -1.1 statt -1.3 ist nah; -0.6 ist deutlich schlechter → Fehlzug gemeldet', fakeAsync(() => {
    const near = new ReturnSolver(engine(['-1.1', '-1.3'], ['g1f3']));
    near.setup(START, LINE);
    tick(600);
    near.onMoveMade({ orig: 'a7' as Key, dest: 'a6' as Key });
    tick(400);
    expect(near.returnToLineKind).toBe('close');
    expect(near.hookCalls).toBe(0);

    const far = new ReturnSolver(engine(['-0.6', '-1.3'], ['g1f3']));
    far.setup(START, LINE);
    tick(600);
    far.onMoveMade({ orig: 'a7' as Key, dest: 'a6' as Key });
    tick(400);
    expect(far.canReturnToLine).toBeFalse();
    expect(far.hookCalls).toBe(1);
  }));

  it('Buch-Bewertung scheitert: nur die Gewinn-Regel', fakeAsync(() => {
    let n = 0;
    const sf = { getBestMove: () => n++ === 0 ? Promise.resolve({ move: 'd7d5', eval: '+1.2' }) : Promise.reject('x') } as unknown as StockfishService;
    const s = new ReturnSolver(sf);
    s.setupAt(START, LINE, -1);
    s.onMoveMade({ orig: 'd2' as Key, dest: 'd4' as Key });
    tick(400);
    expect(s.canReturnToLine).toBeFalse();
    expect(s.hookCalls).toBe(1);
  }));
});

describe('BasePuzzleSolver boardTaskKey (eigene Markierungen beim Puzzlewechsel löschen)', () => {
  it('neue Aufgabe → neue Kennung, „Nochmal“ an derselben → gleiche', fakeAsync(() => {
    const s = new TestSolver({ getBestMove: () => Promise.reject('err') } as unknown as StockfishService);
    s.setup(START, 'e2e4 e7e5');
    tick(600);
    const first = s.boardTaskKey;
    s.setup(START, 'e2e4 e7e5');
    tick(600);
    expect(s.boardTaskKey).toBe(first);
    s.setup(START, 'd2d4 d7d5');
    tick(600);
    expect(s.boardTaskKey).not.toBe(first);
  }));
});

describe('BasePuzzleSolver: nichts aus der vorigen Aufgabe', () => {
  it('„Startstellung“-Bewertung: eine späte Antwort zur vorigen Aufgabe landet nicht in der neuen', fakeAsync(() => {
    const open: { fen: string; done: (e: string) => void }[] = [];
    const stockfish = {
      getBestMove: () => Promise.reject('x'),
      getEval: (fen: string) => new Promise<string>(done => open.push({ fen, done })),
    } as unknown as StockfishService;
    class EvalSolver extends TestSolver { refresh(): void { void this.refreshEval(); } }
    const solver = new EvalSolver(stockfish);
    solver.setup(START, 'e2e4 e7e5 g1f3 b8c6');
    tick(600);
    solver.refresh();
    expect(open.length).toBe(1);

    solver.setup(START, 'd2d4 d7d5 g1f3 b8c6');
    expect(solver.initialEval).toBe('');
    tick(600);
    open[0].done('+9.9');
    tick();
    expect(solver.initialEval).toBe('');
    expect(solver.evalLoading).toBeFalse();

    solver.refresh();
    const now = open.at(-1)!;
    expect(now.fen).toBe(solver.fen);
    now.done('+0.3');
    tick();
    open.at(-1)!.done('+0.4');
    tick();
    expect(solver.initialEval).toBe('+0.3');
    expect(solver.currentEval).toBe('+0.4');
    discardPeriodicTasks();
  }));

  it('Brett-Epoche: jede neue Aufgabe und jede Rücknahme zählt weiter, ein gewöhnlicher Zug nicht', fakeAsync(() => {
    const solver = new TestSolver({ getBestMove: () => Promise.reject('x') } as unknown as StockfishService);
    solver.setup(START, 'e2e4 e7e5 g1f3 b8c6');
    tick(600);
    const first = solver.boardEpoch;
    solver.onMoveMade({ orig: 'e7' as Key, dest: 'e5' as Key });
    tick(1000);
    expect(solver.boardEpoch).toBe(first);
    solver.mouseslip();
    expect(solver.boardEpoch).not.toBe(first);
    const second = solver.boardEpoch;
    solver.setup(START, 'e2e4 e7e5 g1f3 b8c6');
    expect(solver.boardEpoch).not.toBe(second);
    tick(600);
    discardPeriodicTasks();
  }));

  it('abgebrochen, während ein Alternativzug gezeigt wird: der Zeitgeber stellt nichts mehr um', fakeAsync(() => {
    class AbortSolver extends TestSolver { abort(): void { this.abortSolver(); this.state = 'LOADING'; this.aborted = false; } }
    const solver = new AbortSolver({ getBestMove: () => Promise.reject('x') } as unknown as StockfishService);
    solver.setup(START, 'e2e4 e7e5 g1f3 b8c6');
    tick(600);
    solver.setAlts({ 1: ['d7d5'] });
    solver.onMoveMade({ orig: 'd7' as Key, dest: 'd5' as Key });
    solver.abort();
    tick(1500);
    expect(solver.state).toBe('LOADING');
    discardPeriodicTasks();
  }));
});

describe('BasePuzzleSolver in einer Präsentation', () => {
  it('das Publikum bekommt die Stellung, in der gelöst wird, erst wenn sie steht', fakeAsync(() => {
    const solver = new TestSolver({} as StockfishService);
    expect(solver.presentView()).toBeNull();
    solver.setup(START, 'e2e4 e7e5 g1f3');
    const key = solver.boardTaskKey;
    expect(solver.presentView()!.task).withContext('Vorspiel').toEqual({ key, fen: null });
    tick(600);
    const at = solver.fen, task = { key, fen: at, lastMove: ['e2', 'e4'] };
    expect(solver.presentView()!.task).toEqual(jasmine.objectContaining(task));
    solver.onMoveMade({ orig: 'e7' as Key, dest: 'e5' as Key });
    expect(solver.presentView()!.task).withContext('nach dem eigenen Zug dieselbe Aufgabe').toEqual(jasmine.objectContaining(task));
    expect(solver.presentView()!.fen).not.toBe(at);
    discardPeriodicTasks(); tick(5000);
  }));

  it('was präsentiert wurde, zählt auch nach dem Ende der Präsentation nicht, die nächste Aufgabe wieder', () => {
    const solver = new TestSolver({} as StockfishService) as unknown as { scored(): boolean; boardTaskKey: string };
    solver.boardTaskKey = 'a';
    expect(solver.scored()).toBeTrue();
    setPresentScores(false);
    expect(solver.scored()).toBeFalse();
    setPresentScores(true);
    expect(solver.scored()).toBeFalse();
    solver.boardTaskKey = 'b';
    expect(solver.scored()).toBeTrue();
  });
});
