import { Chess } from 'chess.js';
import { Injector, runInInjectionContext } from '@angular/core';
import { discardPeriodicTasks, fakeAsync, tick } from '@angular/core/testing';
import { Subject, of, throwError } from 'rxjs';
import { PuzzleComponent, internalReturnPath } from './puzzle.component';
import { stashPracticePuzzles } from './puzzle-practice-queue';

/**
 * Fokussierter Test des Aufgeben-Verhaltens (giveUp) ohne TestBed/Template:
 * Aufgeben soll die Lösung ab der Anfangsstellung automatisch durchspielen
 * (NICHT bloß zurücksetzen wie resetPuzzle).
 */
/** Minimaler SolveModeService-Ersatz: merkt sich die Wahl je Bereich und zählt die Abfragen.
 *  `antwort` = was der (echte) Dialog liefern würde; `dialogCalls` zählt, wie oft tatsächlich
 *  gefragt worden wäre (der echte Service fragt nur beim ersten Mal je Bereich). */
function makeSolveMode(antwort: 'training' | 'easy' = 'training', prefsViz = 3): any {
  const gemerkt: Record<string, string> = {};
  const stub: any = { gemerkt, dialogCalls: 0 };
  Object.assign(stub, {
    ensure: jasmine.createSpy('ensure').and.callFake((scope: string) => {
      if (!gemerkt[scope]) { stub.dialogCalls++; gemerkt[scope] = antwort; }
      return of(gemerkt[scope]);
    }),
    get: (scope: string) => gemerkt[scope] ?? null,
    set: jasmine.createSpy('set').and.callFake((scope: string, mode: string) => { gemerkt[scope] = mode; }),
    levelFor: (mode: string) => (mode === 'easy' ? 0 : Math.max(1, prefsViz)),
    modeForLevel: (level: number) => (level > 0 ? 'training' : 'easy'),
  });
  return stub;
}

function makeComponent(params: Record<string, string> = {}, solveMode: any = makeSolveMode(), prefsOverrides: Record<string, unknown> = {}): any {
  const prefs: any = {
    boardTheme: 'green', pieceSet: 'cburnett', themeMode: 'fixed', stockfishDepth: 12, visualization: 0,
    setVisualization(v: number) { this.visualization = v; },
    ...prefsOverrides,
  };
  const stockfish: any = { init: () => Promise.resolve(), getEval: () => Promise.resolve('') };
  const auth: any = { isLoggedIn: false };
  const puzzleService: any = {};
  const router: any = { navigate: jasmine.createSpy('navigate') };
  const route: any = { snapshot: { paramMap: { get: () => null }, queryParamMap: { get: (k: string) => params[k] ?? null } } };
  const dialog: any = {};
  const offline: any = { puzzleCount: 0, endlessRuns: 0 };
  const offlineQueue: any = { enqueue: jasmine.createSpy('enqueue'), sendBefore: (_u: string, load: () => void) => load(), has: () => false };
  const snackbar: any = { success: () => {}, info: () => {} };
  const challengeService: any = { send: () => ({ subscribe: () => {} }), resolve: () => ({ subscribe: () => {} }) };
  const revengeService: any = { recordResult: () => ({ subscribe: () => {} }) };
  const translate: any = { instant: (k: string) => k, currentLang: () => 'en' };
  const http: any = { get: () => ({ subscribe: () => {} }) };
  const longSolve: any = { resolve: (s: number) => of(s), leave: () => {} };
  const favorites: any = { contains: () => of(false), add: () => of(true), remove: () => of(false), count: () => of(0), list: () => of([]) };
  // Ohne Stats-Emission bleibt ngOnInit nach der Spielweisen-Abfrage stehen (kein Puzzle-Load).
  puzzleService.getStats = () => ({ subscribe: () => {} });
  puzzleService.getAnonymousStats = () => ({ subscribe: () => {} });
  puzzleService.getRatingRange = () => ({ subscribe: () => {} });
  const worksheets: any = { sendAndNotify: jasmine.createSpy('sendAndNotify') };
  const c: any = runInInjectionContext(Injector.create({ providers: [] }), () => new PuzzleComponent(puzzleService, stockfish, auth, prefs, router, route, dialog, offline, offlineQueue, snackbar, challengeService, revengeService, translate, http, longSolve, favorites, solveMode, worksheets));
  c.solveModeStub = solveMode;
  return c;
}

const PUZZLE = { id: 1, fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', moves: 'e2e4 e7e5 g1f3', rating: 1500 };

describe('PuzzleComponent alternative Lösung (kein Auto-Advance)', () => {
  function solvedComponent() {
    const c = makeComponent();
    spyOn(c as any, 'enterSolutionReview');
    spyOn(c as any, 'updateBoard');
    spyOn(c as any, 'stopTimer');
    spyOn(c as any, 'startSolvedCountdown');
    c.puzzle = { ...PUZZLE };
    c.attemptRecorded = true;   // HTTP-Aufzeichnung überspringen
    return c;
  }

  it('startet bei normaler Lösung den Auto-Advance-Countdown', () => {
    const c = solvedComponent();
    (c as any).handleSolved(false);
    expect((c as any).startSolvedCountdown).toHaveBeenCalled();
  });

  it('springt bei alternativer Lösung NICHT automatisch weiter', () => {
    const c = solvedComponent();
    (c as any).handleSolved(true);
    expect((c as any).startSolvedCountdown).not.toHaveBeenCalled();
    expect(c.state).toBe('SOLVED');
  });

  it('singlePuzzle (?single=1): kein Auto-Weiter, bleibt aber gelöst stehen', () => {
    const c = solvedComponent();
    c.singlePuzzle = true;
    (c as any).handleSolved(false);
    expect((c as any).startSolvedCountdown).not.toHaveBeenCalled();
    expect(c.state).toBe('SOLVED');
  });
});

describe('PuzzleComponent give-up', () => {
  it('plays the solution from the start position move by move', fakeAsync(() => {
    const c = makeComponent();
    c.puzzle = { ...PUZZLE };
    c.attemptRecorded = true;   // HTTP-Aufzeichnung überspringen

    c.giveUp();

    expect(c.gaveUp).toBeTrue();
    expect(c.state).toBe('FAILED');         // Aufgeben = Fehlversuch (recordAttempt(false))
    expect(c.reviewMode).toBeTrue();
    expect(c.reviewIndex).toBe(0);          // startet an der Anfangsstellung

    tick(900); expect(c.reviewIndex).toBe(1);
    tick(900); expect(c.reviewIndex).toBe(2);
    tick(900); expect(c.reviewIndex).toBe(3); // = reviewTotal, fertig
    tick(900); expect(c.reviewIndex).toBe(3); // bleibt stehen (Timer beendet)

    c.ngOnDestroy();
  }));

  it('is NOT a plain reset (review-playthrough, not back to solving)', fakeAsync(() => {
    const c = makeComponent();
    c.puzzle = { ...PUZZLE };
    c.attemptRecorded = true;

    c.giveUp();
    // resetPuzzle würde wieder in einen Lös-Zustand gehen; Aufgeben bleibt im Review (FAILED).
    expect(c.state).toBe('FAILED');
    expect(c.reviewMode).toBeTrue();

    c.ngOnDestroy();
  }));

  it('reviewLastPuzzle navigates straight to the analysis board with the last solved puzzle', () => {
    const c = makeComponent();
    // Zustand wie nach einem gelösten Puzzle (handleSolved merkt sich id/fen/moves/orientation):
    c.puzzle = { ...PUZZLE, id: 123 };      // aktuelles Puzzle = das gelöste → from-Param '/puzzles/123'
    c.lastSolvedPuzzleId = 123;
    c.lastSolvedFen = PUZZLE.fen;
    c.lastSolvedMoves = PUZZLE.moves;       // 'e2e4 e7e5 g1f3'
    c.lastSolvedOrientation = 'black';

    c.reviewLastPuzzle();

    expect((c as any).router.navigate).toHaveBeenCalledWith(['/analysis'], {
      queryParams: {
        fen: PUZZLE.fen, moves: 'e2e4,e7e5,g1f3', orientation: 'black', from: '/puzzles/123', title: 'analysis.from.puzzle',
      },
    });
  });

  // 2026-11-29: das Analysebrett nennt oben das Puzzle („Puzzle #id", darunter Wertung · Themen).
  it('analyze gibt dem Analysebrett „Puzzle #id" samt Wertung und Themen mit', () => {
    const c = makeComponent();
    (c as any).translate.instant = (k: string, p?: Record<string, unknown>) =>
      k === 'analysis.from.puzzle' ? `Puzzle #${p!['id']}` : k === 'analysis.from.rating' ? `Wertung ${p!['rating']}`
        : k === 'puzzleThemes.fork' ? 'Gabel' : k;
    c.puzzle = { ...PUZZLE, id: 55, themes: 'fork mateIn2' };
    c.analyze();
    expect((c as any).router.navigate.calls.mostRecent().args[1].queryParams).toEqual(jasmine.objectContaining({
      title: 'Puzzle #55', sub: 'Wertung 1500 · Gabel · Mate in 2',
    }));
  });

  it('manual review navigation stops the auto-playback', fakeAsync(() => {
    const c = makeComponent();
    c.puzzle = { ...PUZZLE };
    c.attemptRecorded = true;

    c.giveUp();
    tick(900); expect(c.reviewIndex).toBe(1);

    c.reviewNext();              // manuell → Auto-Play stoppt
    expect(c.reviewIndex).toBe(2);
    tick(2000);
    expect(c.reviewIndex).toBe(2); // kein weiterer Auto-Schritt

    c.ngOnDestroy();
  }));

  it('showOriginalSolution plays the intended solution from the start (after an alternative solve)', fakeAsync(() => {
    const c = makeComponent();
    c.puzzle = { ...PUZZLE };
    // Zustand nach alternativem (eigenem) Mattweg: gelöst, aber abweichend von der vorgesehenen Zugfolge.
    c.state = 'SOLVED';
    c.alternativeSolve = true;
    // Laufender Auto-Advance-Countdown soll durch das Anzeigen gestoppt werden.
    (c as any).startSolvedCountdown(() => {});

    c.showOriginalSolution();

    expect(c.solvedCountdown).toBe(0);   // Countdown gestoppt → kein Auto-Weiter beim Zuschauen
    expect(c.reviewMode).toBeTrue();
    expect(c.reviewIndex).toBe(0);       // startet an der Anfangsstellung der vorgesehenen Lösung

    tick(900); expect(c.reviewIndex).toBe(1);
    tick(900); expect(c.reviewIndex).toBe(2);
    tick(900); expect(c.reviewIndex).toBe(3); // = reviewTotal, fertig

    c.ngOnDestroy();
  }));
});

describe('PuzzleComponent offline pool exhaustion', () => {
  let originalDescriptor: PropertyDescriptor | undefined;

  beforeEach(() => {
    originalDescriptor = Object.getOwnPropertyDescriptor(navigator, 'onLine');
    Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false });
  });

  afterEach(() => {
    if (originalDescriptor) Object.defineProperty(navigator, 'onLine', originalDescriptor);
    else Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => true });
  });

  it('signals exhausted (NOT no-cache) when pool empties after having shown a puzzle', () => {
    const c = makeComponent();
    // Erstaufruf-Cache leer; aber lastShownPuzzle gesetzt → Pool wurde durchgespielt.
    (c as any).source.offlinePuzzlePool = [];
    (c as any).lastShownPuzzle = { ...PUZZLE };

    c.loadNext();

    expect(c.state).toBe('ERROR');
    expect(c.offlinePoolExhausted).toBeTrue();
    expect(c.offlineNoCache).toBeFalse();
    c.ngOnDestroy();
  });

  it('signals no-cache when pool is empty AND nothing was ever shown', () => {
    const c = makeComponent();
    (c as any).source.offlinePuzzlePool = [];
    // lastShownPuzzle bleibt null → klassischer „nie online geöffnet"-Fall.

    c.loadNext();

    expect(c.state).toBe('ERROR');
    expect(c.offlineNoCache).toBeTrue();
    expect(c.offlinePoolExhausted).toBeFalse();
    c.ngOnDestroy();
  });

  it('replayLastPuzzle replays the last shown puzzle and clears the exhausted flag', () => {
    const c = makeComponent();
    const last = { ...PUZZLE };
    (c as any).lastShownPuzzle = last;
    c.offlinePoolExhausted = true;
    // setupPuzzle ruft setupSolver auf — den hier neutralisieren, der echte Solver hängt an Stockfish.
    spyOn(c as any, 'setupPuzzle');

    c.replayLastPuzzle();

    expect(c.puzzle).toBe(last);
    expect(c.offlinePoolExhausted).toBeFalse();
    expect((c as any).setupPuzzle).toHaveBeenCalledWith(last);
    c.ngOnDestroy();
  });
});

describe('PuzzleComponent load race (loadEpoch)', () => {
  it('a stale puzzle response does not overwrite a newer one', () => {
    const c = makeComponent();
    spyOn(c as any, 'setupPuzzle');
    spyOn((c as any).source, 'prefetchNext');
    spyOn((c as any).source, 'prefetchOfflinePool');
    c.stats = { puzzleElo: 1500 };
    (c as any).source.ratingRangeBounds = { min: 0, max: 4000 };

    // getRandom gibt steuerbare Observables zurück; wir lösen sie bewusst out-of-order auf.
    const emits: Array<(v: any) => void> = [];
    (c as any).puzzleService.getRandom = () => ({
      subscribe: (h: any) => { emits.push((v: any) => (typeof h === 'function' ? h : h.next)(v)); return { unsubscribe() {} }; }
    });

    c.loadNext();   // Epoch 1 → emits[0]
    c.loadNext();   // Epoch 2 → emits[1]

    emits[1]({ ...PUZZLE, id: 222 });   // neuere Anfrage löst zuerst auf
    expect(c.puzzle.id).toBe(222);
    emits[0]({ ...PUZZLE, id: 111 });   // ältere Anfrage löst danach auf → muss verworfen werden
    expect(c.puzzle.id).toBe(222);

    c.ngOnDestroy();
  });
});

describe('PuzzleComponent „dumme Tipps" markieren', () => {
  it('toggleHintsFlag setzt das Flag und ruft den Service', () => {
    const c = makeComponent();
    c.snackbar.success = jasmine.createSpy('success');
    const spy = jasmine.createSpy('flag').and.returnValue(of({ id: 9, hintsFlagged: true }));
    c.puzzleService.flagPuzzleHints = spy;
    c.puzzle = { id: 9, fen: 'x', moves: 'a', hintsFlagged: false };

    c.toggleHintsFlag();

    expect(spy).toHaveBeenCalledWith(9, true);
    expect(c.puzzle.hintsFlagged).toBeTrue();
    expect(c.flagSaving).toBeFalse();
  });
});


/**
 * Spielweise (Training/Einfach) im Bereich „Puzzles": einmalig erfragen, danach stumm anwenden —
 * aber NICHT fragen, wenn die Ansicht per Link vorgegeben ist oder ein Einzelkontext
 * (geteiltes Puzzle / Challenge / Revanche) geöffnet wurde.
 */
describe('PuzzleComponent Spielweise', () => {
  it('fragt beim ersten Einstieg mit dem Bereich „puzzles"', () => {
    const sm = makeSolveMode('training');
    const c = makeComponent({}, sm);

    c.ngOnInit();

    expect(sm.ensure).toHaveBeenCalled();
    expect(sm.ensure.calls.mostRecent().args[0]).toBe('puzzles');
    expect(sm.ensure.calls.mostRecent().args[1].scopeLabel).toBe('solveMode.scope.puzzles');
    expect(sm.dialogCalls).toBe(1);
    c.ngOnDestroy();
  });

  it('fragt beim zweiten Einstieg NICHT mehr (gemerkte Wahl)', () => {
    const sm = makeSolveMode('easy');
    const erste = makeComponent({}, sm);
    erste.ngOnInit();
    erste.ngOnDestroy();

    const zweite = makeComponent({}, sm);
    zweite.ngOnInit();

    expect(sm.dialogCalls).toBe(1);          // nur der erste Einstieg hat gefragt
    expect(zweite.solveModeChoice).toBe('easy');
    zweite.ngOnDestroy();
  });

  // Der Dialog blockiert: die Statistik wird mit der ALTEN Stufe geladen, bevor die Wahl da ist.
  // Verschiebt die Wahl die Stufe, muss die Elo-Statistik dazu nachgeladen werden.
  it('lädt die Elo-Statistik zur neuen Stufe nach, wenn die Wahl sie verschiebt', () => {
    let antworten: ((m: string) => void) | null = null;
    const sm: any = {
      ensure: () => ({ subscribe: (h: any) => { antworten = typeof h === 'function' ? h : h.next; return { unsubscribe() {} }; } }),
      set: () => {},
      levelFor: (mode: string) => (mode === 'easy' ? 0 : 3),
      modeForLevel: (level: number) => (level > 0 ? 'training' : 'easy'),
    };
    const c = makeComponent({}, sm);
    c.authService.isLoggedIn = true;
    const getStats = jasmine.createSpy('getStats').and.returnValue({ subscribe: () => {} });
    c.puzzleService.getStats = getStats;

    c.ngOnInit();
    expect(getStats).toHaveBeenCalledWith(0);   // erst die Stufe aus den Einstellungen

    antworten!('training');                      // jetzt entscheidet sich der Nutzer

    expect(c.visualizationMode).toBe(3);
    expect(getStats).toHaveBeenCalledWith(3);   // Statistik zur neuen Stufe nachgeladen
    c.ngOnDestroy();
  });

  it('wendet die Stufe der gewählten Spielweise an (einfach = 0, Training = eingestellte Stufe)', () => {
    const einfach = makeComponent({}, makeSolveMode('easy', 3));
    einfach.ngOnInit();
    expect(einfach.visualizationMode).toBe(0);
    einfach.ngOnDestroy();

    const training = makeComponent({}, makeSolveMode('training', 3));
    training.ngOnInit();
    expect(training.visualizationMode).toBe(3);
    training.ngOnDestroy();
  });

  it('setzt ein bereits stehendes Puzzle mit der gewählten Spielweise neu auf', () => {
    const c = makeComponent({}, makeSolveMode('easy'));
    c.puzzle = { ...PUZZLE };
    spyOn(c as any, 'setupPuzzle');

    c.ngOnInit();

    expect((c as any).setupPuzzle).toHaveBeenCalledWith(c.puzzle);
    c.ngOnDestroy();
  });

  it('fragt NICHT bei fester Ansicht aus dem Link (?visualmode=)', () => {
    const sm = makeSolveMode('easy');
    const c = makeComponent({ visualmode: '2' }, sm);

    c.ngOnInit();

    expect(sm.ensure).not.toHaveBeenCalled();
    expect(c.solveModeChoice).toBeNull();
    expect(c.visualizationMode).toBe(2);     // Stufe aus der URL bleibt
    c.ngOnDestroy();
  });

  it('fragt NICHT beim geteilten Einzel-Puzzle (?single=1), bei Challenge und bei Revanche', () => {
    const faelle: Record<string, string>[] = [{ single: '1' }, { challengeId: '5' }, { revengeUserId: '9' }];
    for (const params of faelle) {
      const sm = makeSolveMode('easy');
      const c = makeComponent(params, sm);
      (c as any).revenge.loadQueue = () => {};   // Revanche: Queue-Abruf im Test überspringen

      c.ngOnInit();

      expect(sm.ensure).not.toHaveBeenCalled();
      expect(c.solveModeChoice).toBeNull();
      c.ngOnDestroy();
    }
  });

  it('Umschalten merkt die neue Spielweise, wirkt aber erst beim nächsten Puzzle', () => {
    const sm = makeSolveMode('training', 3);
    const c = makeComponent({}, sm);
    c.ngOnInit();
    c.snackbar.info = jasmine.createSpy('info');
    c.puzzleService.getRandom = () => ({ subscribe: () => {} });
    expect(c.visualizationMode).toBe(3);

    c.toggleSolveMode();

    expect(c.solveModeChoice).toBe('easy');
    expect(sm.set).toHaveBeenCalledWith('puzzles', 'easy');
    expect(c.snackbar.info).toHaveBeenCalledWith('solveMode.switchedEasy', { duration: 3000 });
    expect(c.visualizationMode).toBe(3);      // laufender Versuch behält seine Regeln

    c.loadNext();
    expect(c.visualizationMode).toBe(0);      // erst das nächste Puzzle spielt einfach
    c.ngOnDestroy();
  });

  it('direkte Stufenwahl zieht die gemerkte Spielweise mit', () => {
    const sm = makeSolveMode('training', 3);
    const c = makeComponent({}, sm);

    c.setVisualizationLevel(0);
    expect(sm.set).toHaveBeenCalledWith('puzzles', 'easy');
    expect(c.solveModeChoice).toBe('easy');

    c.setVisualizationLevel(2);
    expect(sm.set).toHaveBeenCalledWith('puzzles', 'training');
    expect(c.solveModeChoice).toBe('training');
    c.ngOnDestroy();
  });
});

// Codereview N9-001 (Client-Teil): /resolve und /revenge/result gingen gleichzeitig mit dem Versuchs-POST hinaus, der
// Server prüfte, bevor der Versuch stand — echte Lösungen wurden als „nicht gelöst" gebucht, die Revanche-Glocke fiel
// aus. Jetzt: erst im next-Zweig des Versuchs; bei Fehler oder offline nur der Versuch (mit revengeUserId) in die Schlange.
describe('PuzzleComponent Challenge/Revanche erst nach dem gespeicherten Versuch', () => {
  function challengeComponent() {
    const c = makeComponent();
    (c as any).authService = { isLoggedIn: true };
    c.puzzle = { ...PUZZLE };
    (c as any).revenge.challengeId = 7;
    (c as any).revenge.userId = 9;
    const attempt$ = new Subject<any>();
    c.puzzleService.recordAttempt = jasmine.createSpy('recordAttempt').and.returnValue(attempt$);
    c.puzzleService.getStats = () => of({});
    const resolve = jasmine.createSpy('resolve').and.returnValue(of({}));
    const recordResult = jasmine.createSpy('recordResult').and.returnValue(of({}));
    (c as any).challengeService = { resolve };
    (c as any).revengeService = { recordResult };
    return { c, attempt$, resolve, recordResult };
  }

  it('meldet Challenge und Revanche erst, wenn der Versuchs-POST geantwortet hat', () => {
    const { c, attempt$, resolve, recordResult } = challengeComponent();
    (c as any).recordAttempt(true, 12);

    expect(c.puzzleService.recordAttempt).toHaveBeenCalled();
    expect(c.puzzleService.recordAttempt.calls.mostRecent().args[8]).toBe(9);   // revengeUserId im Versuch
    expect(resolve).not.toHaveBeenCalled();
    expect(recordResult).not.toHaveBeenCalled();
    expect(c.revenge.solvedCount).toBe(1);   // Abschlusskarte zählt sofort, nicht erst mit der Antwort

    attempt$.next({ eloChange: 4 });
    expect(resolve).toHaveBeenCalledOnceWith(7, true, 12);
    expect(recordResult).toHaveBeenCalledOnceWith(9, PUZZLE.id, true);
  });

  it('scheitert der Versuch, geht nur er (mit revengeUserId) in die Schlange — kein /resolve, keine Revanche-Meldung', () => {
    const { c, attempt$, resolve, recordResult } = challengeComponent();
    (c as any).recordAttempt(false, 30);
    attempt$.error(new Error('500'));

    expect(resolve).not.toHaveBeenCalled();
    expect(recordResult).not.toHaveBeenCalled();
    expect(c.offlineQueue.enqueue).toHaveBeenCalledTimes(1);
    const [method, url, body] = c.offlineQueue.enqueue.calls.mostRecent().args;
    expect([method, url]).toEqual(['POST', `/api/puzzles/${PUZZLE.id}/attempt`]);
    expect(body.revengeUserId).toBe(9);   // beim Nachsenden legt der Server die Glocke an
  });

  it('ein späteres Puzzle derselben Seite meldet die Challenge nicht mit seinem Ergebnis', () => {
    const { c, attempt$, resolve } = challengeComponent();
    (c as any).recordAttempt(true, 12);
    attempt$.error(new Error('offline'));   // Challenge-Puzzle: Versuch in der Schlange

    const next$ = new Subject<any>();
    c.puzzleService.recordAttempt.and.returnValue(next$);
    c.puzzle = { ...PUZZLE, id: 2 };
    c.attemptRecorded = false;              // wie loadNext()
    (c as any).revenge.notified = false;
    (c as any).recordAttempt(false, 5);
    next$.next({});

    expect(resolve).not.toHaveBeenCalled();
  });

  it('offline: nur der Versuch samt revengeUserId in die Schlange, keine Meldung', () => {
    const spy = spyOnProperty(navigator, 'onLine', 'get').and.returnValue(false);
    try {
      const { c, resolve, recordResult } = challengeComponent();
      (c as any).recordAttempt(true, 12);
      expect(c.puzzleService.recordAttempt).not.toHaveBeenCalled();
      expect(resolve).not.toHaveBeenCalled();
      expect(recordResult).not.toHaveBeenCalled();
      expect(c.offlineQueue.enqueue.calls.mostRecent().args[2].revengeUserId).toBe(9);
    } finally { spy.and.callThrough(); }
  });
});

/** Einstellungsdialog-Doppel: `open()` liefert sofort das Ergebnis (Brett/Figuren geändert, Rest wie vorher). */
function stubSettingsDialog(c: any, overrides: Record<string, unknown> = {}): void {
  const p: any = c.prefs;
  Object.assign(p, {
    offPathWarnMoves: 3, enPassantForced: true,
    setBoardTheme: (t: string) => { p.boardTheme = t; }, setPieceSet: (s: string) => { p.pieceSet = s; },
    setThemeMode: (m: string) => { p.themeMode = m; }, setVizArrow: () => {}, setStockfishDepth: () => {},
    setPuzzleDifficulty: () => {}, setOffPathWarnMoves: () => {}, setEnPassantForced: (v: boolean) => { p.enPassantForced = v; },
  });
  const result = {
    boardTheme: 'blue', pieceSet: 'alpha', themeMode: c.themeMode, visualizationMode: c.visualizationMode,
    vizArrowEnabled: c.vizArrowEnabled, enPassantForced: true, ...overrides,
  };
  c.dialog.open = () => ({ afterClosed: () => of(result) });
}

// Codereview F2-009: Speichern im Einstellungsdialog setzte das laufende Puzzle IMMER neu auf — auch wenn nur
// Brett/Figuren wechselten (Uhr wieder bei 0, Zugliste weg; nach Gelöst zurück ins Setup). Und die e.p.-Zeile
// überschrieb den Link-Zwang (?anarchy=max).
describe('PuzzleComponent Einstellungen speichern (F2-009)', () => {
  it('nur Brett/Figuren geändert: der laufende Versuch bleibt stehen, die Uhr läuft weiter', () => {
    const c = makeComponent();
    c.puzzle = { ...PUZZLE };
    c.state = 'AWAITING_USER_MOVE';
    c.elapsedSeconds = 40;
    spyOn(c as any, 'setupPuzzle');
    stubSettingsDialog(c);

    c.openSettingsDialog();

    expect((c as any).setupPuzzle).not.toHaveBeenCalled();
    expect(c.elapsedSeconds).toBe(40);
    expect(c.boardTheme).toBe('blue');
    c.ngOnDestroy();
  });

  it('geänderte Stufe während des Lösens setzt das Puzzle neu auf', () => {
    const c = makeComponent();
    c.puzzle = { ...PUZZLE };
    c.state = 'AWAITING_USER_MOVE';
    spyOn(c as any, 'setupPuzzle');
    stubSettingsDialog(c, { visualizationMode: 2 });

    c.openSettingsDialog();

    expect(c.visualizationMode).toBe(2);
    expect((c as any).setupPuzzle).toHaveBeenCalledWith(c.puzzle);
    c.ngOnDestroy();
  });

  it('geänderte Stufe nach Gelöst springt NICHT zurück ins Setup (gilt ab dem nächsten Puzzle)', () => {
    const c = makeComponent();
    c.puzzle = { ...PUZZLE };
    c.state = 'SOLVED';
    spyOn(c as any, 'setupPuzzle');
    stubSettingsDialog(c, { visualizationMode: 2 });

    c.openSettingsDialog();

    expect(c.visualizationMode).toBe(2);
    expect(c.state).toBe('SOLVED');
    expect((c as any).setupPuzzle).not.toHaveBeenCalled();
    c.ngOnDestroy();
  });

  it('?anarchy=max erzwingt e.p. weiter, auch wenn es in den Einstellungen aus ist', () => {
    const c = makeComponent();
    (c as any).anarchyForcedByUrl = true;      // wie nach ngOnInit mit ?anarchy=max
    c.enPassantForced = true;                  // wie nach onSetupStart
    stubSettingsDialog(c, { enPassantForced: false });

    c.openSettingsDialog();

    expect(c.enPassantForced).toBeTrue();
    c.ngOnDestroy();
  });
});

// Codereview F2-016: „Gelöste ausschließen" wurde nur zugewiesen — nicht gemerkt (nach Neuladen wieder aus) und nicht
// auf das vorgeladene Puzzle/den Offline-Pool angewendet (das nächste Puzzle konnte ein gelöstes sein).
describe('PuzzleComponent „Gelöste ausschließen" (F2-016)', () => {
  it('liest den gemerkten Schalter beim Start', () => {
    const c = makeComponent({}, makeSolveMode(), { puzzleExcludeSolved: true });
    expect(c.excludeSolved).toBeTrue();
    c.ngOnDestroy();
  });

  it('Umschalten merkt den Schalter, verwirft Vorab-Puzzle und Offline-Pool — das nächste Puzzle kommt gefiltert', () => {
    const c = makeComponent();
    c.puzzle = { ...PUZZLE };
    c.state = 'AWAITING_USER_MOVE';
    (c as any).source.nextPuzzle = { ...PUZZLE, id: 77 };            // noch mit excludeSolved=false vorgeladen
    (c as any).source.offlinePuzzlePool = [{ ...PUZZLE, id: 78 }];
    stubSettingsDialog(c, { excludeSolved: true });
    c.prefs.setPuzzleExcludeSolved = jasmine.createSpy('setPuzzleExcludeSolved');
    spyOn(c as any, 'setupPuzzle');

    c.openSettingsDialog();

    expect(c.excludeSolved).toBeTrue();
    expect(c.prefs.setPuzzleExcludeSolved).toHaveBeenCalledWith(true);
    expect((c as any).source.nextPuzzle).toBeNull();
    expect((c as any).source.offlinePuzzlePool).toEqual([]);
    expect((c as any).setupPuzzle).not.toHaveBeenCalled();   // das laufende Puzzle bleibt

    const getRandom = jasmine.createSpy('getRandom').and.returnValue({ subscribe: () => ({ unsubscribe() {} }) });
    c.puzzleService.getRandom = getRandom;
    c.loadNext();
    expect(getRandom).toHaveBeenCalledTimes(1);
    expect(getRandom.calls.mostRecent().args[3]).toBeTrue();   // excludeSolved
    c.ngOnDestroy();
  });

  it('eine noch laufende Vorab-Anfrage mit dem alten Filter wird verworfen', () => {
    const c = makeComponent();
    let antwort: ((p: any) => void) | null = null;
    c.puzzleService.getRandom = () => ({ subscribe: (h: any) => { antwort = h.next; return { unsubscribe() {} }; } });
    (c as any).source.prefetchNext();                                 // läuft noch mit excludeSolved=false
    stubSettingsDialog(c, { excludeSolved: true });
    c.prefs.setPuzzleExcludeSolved = () => {};

    c.openSettingsDialog();
    antwort!({ ...PUZZLE, id: 79 });

    expect((c as any).source.nextPuzzle).toBeNull();
    c.ngOnDestroy();
  });

  // Nacharbeit: Der Schwierigkeits-Block lief VOR dem excludeSolved-Block — sein loadNext fragte noch ungefiltert an.
  it('zusammen mit der Schwierigkeit geändert: das sofort geladene Puzzle kommt schon gefiltert', () => {
    const c = makeComponent();
    c.puzzle = { ...PUZZLE };
    c.state = 'AWAITING_USER_MOVE';
    stubSettingsDialog(c, { difficulty: 'schwer', excludeSolved: true });
    c.prefs.setPuzzleExcludeSolved = jasmine.createSpy('setPuzzleExcludeSolved');
    c.prefs.setPuzzleDifficulty = jasmine.createSpy('setPuzzleDifficulty');
    const getRandom = jasmine.createSpy('getRandom').and.returnValue({ subscribe: () => ({ unsubscribe() {} }) });
    c.puzzleService.getRandom = getRandom;

    c.openSettingsDialog();

    expect(c.difficulty).toBe('schwer');
    expect(c.prefs.setPuzzleDifficulty).toHaveBeenCalledWith('schwer');
    expect(c.prefs.setPuzzleExcludeSolved).toHaveBeenCalledWith(true);
    expect(getRandom).toHaveBeenCalledTimes(1);
    expect(getRandom.calls.mostRecent().args[3]).toBeTrue();   // excludeSolved
    c.ngOnDestroy();
  });

  it('mehrere Filter auf einmal geändert: genau EINE Offline-Pool-Anfrage, mit allen neuen Filtern', () => {
    const c = makeComponent();
    c.puzzle = { ...PUZZLE };
    c.state = 'AWAITING_USER_MOVE';
    (c as any).offline.puzzleCount = 3;
    (c as any).source.worstThemes = ['fork'];
    stubSettingsDialog(c, { difficulty: 'schwer', excludeSolved: true, worstTags: true });
    c.prefs.setPuzzleExcludeSolved = () => {};
    c.prefs.setPuzzleWorstTags = () => {};
    const getRandom = jasmine.createSpy('getRandom').and.returnValue({ subscribe: () => ({ unsubscribe() {} }) });
    const getRandomBatch = jasmine.createSpy('getRandomBatch').and.returnValue({ subscribe: () => ({ unsubscribe() {} }) });
    c.puzzleService.getRandom = getRandom;
    c.puzzleService.getRandomBatch = getRandomBatch;

    c.openSettingsDialog();

    expect(getRandomBatch).toHaveBeenCalledTimes(1);
    expect(getRandomBatch.calls.mostRecent().args[2]).toBeTrue();      // excludeSolved
    expect(getRandomBatch.calls.mostRecent().args[3]).toBe('fork');    // schwächste Themen
    expect(getRandom).toHaveBeenCalledTimes(1);                        // ein einziges loadNext
    expect(getRandom.calls.mostRecent().args[3]).toBeTrue();
    expect(getRandom.calls.mostRecent().args[4]).toBe('fork');
    c.ngOnDestroy();
  });

  it('eine noch laufende Offline-Pool-Anfrage mit dem alten Filter überschreibt den neuen Pool nicht', () => {
    const c = makeComponent();
    (c as any).offline.puzzleCount = 3;
    const antworten: Array<(pool: any[]) => void> = [];
    c.puzzleService.getRandomBatch = () => ({ subscribe: (h: any) => { antworten.push(h.next); return { unsubscribe() {} }; } });
    (c as any).source.prefetchOfflinePool();                          // läuft noch mit excludeSolved=false
    stubSettingsDialog(c, { excludeSolved: true });
    c.prefs.setPuzzleExcludeSolved = () => {};

    c.openSettingsDialog();
    expect(antworten.length).toBe(2);
    antworten[1]([{ ...PUZZLE, id: 81 }]);                     // neue Anfrage (gefiltert) zuerst zurück
    antworten[0]([{ ...PUZZLE, id: 80 }]);                     // alte Anfrage kommt zu spät

    expect((c as any).source.offlinePuzzlePool.map((p: any) => p.id)).toEqual([81]);
    c.ngOnDestroy();
  });
});

// Codereview UX-045: Das erste Puzzle wurde parallel zum Spielweise-Dialog aufgesetzt — hinter dem Dialog lief die
// Uhr und der Gegnerzug war schon gespielt; nach der Wahl sprang alles zurück auf 0.
describe('PuzzleComponent hinter dem Spielweise-Dialog (UX-045)', () => {
  function offenerDialog(): { sm: any; antworten: (m: string) => void } {
    let next: ((m: string) => void) | null = null;
    const sm: any = {
      ensure: () => ({ subscribe: (h: any) => { next = typeof h === 'function' ? h : h.next; return { unsubscribe() {} }; } }),
      set: () => {},
      levelFor: (mode: string) => (mode === 'easy' ? 0 : 3),
      modeForLevel: (level: number) => (level > 0 ? 'training' : 'easy'),
    };
    return { sm, antworten: (m: string) => next!(m) };
  }

  it('zeigt das angekommene Puzzle nur (keine Uhr, kein Setup-Zug) und setzt es erst nach der Wahl auf', () => {
    // Bewusst NICHT die Grundstellung (= Default-boardFen), sonst bewiese die FEN-Prüfung nichts.
    const AUFGABE = { ...PUZZLE, fen: 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3', moves: 'f1b5 a7a6 b5a4' };
    const { sm, antworten } = offenerDialog();
    const c = makeComponent({}, sm);
    c.ngOnInit();
    expect(c.awaitingSolveMode).toBeTrue();
    expect(c.boardFen).not.toBe(AUFGABE.fen);
    c.puzzleService.getRandom = () => of({ ...AUFGABE });
    spyOn((c as any).source, 'prefetchNext');
    spyOn((c as any).source, 'prefetchOfflinePool');
    spyOn(c as any, 'setupPuzzle');

    c.loadNext();

    expect((c as any).setupPuzzle).not.toHaveBeenCalled();
    expect(c.state).toBe('LOADING');
    expect(c.boardFen).toBe(AUFGABE.fen);      // Aufgabe steht schon auf dem Brett
    expect(c.orientation).toBe('black');
    expect(c.elapsedSeconds).toBe(0);

    antworten('easy');

    expect(c.awaitingSolveMode).toBeFalse();
    expect((c as any).setupPuzzle).toHaveBeenCalledWith(c.puzzle);
    c.ngOnDestroy();
  });

  it('mit gemerkter Wahl wird sofort aufgesetzt (kein Warten)', () => {
    const c = makeComponent({}, makeSolveMode('training'));
    c.solveModeStub.gemerkt['puzzles'] = 'training';
    c.ngOnInit();
    expect(c.awaitingSolveMode).toBeFalse();
    c.puzzleService.getRandom = () => of({ ...PUZZLE });
    spyOn((c as any).source, 'prefetchNext');
    spyOn((c as any).source, 'prefetchOfflinePool');
    spyOn(c as any, 'setupPuzzle');

    c.loadNext();

    expect((c as any).setupPuzzle).toHaveBeenCalledWith(c.puzzle);
    c.ngOnDestroy();
  });
});

// Fehlzug, die Antwort setzt matt (Wunsch 2026-10-23, alle Modi gleich): das Matt bleibt stehen.
describe('PuzzleComponent Matt nach Fehlzug', () => {
  it('bleibt in der Mattstellung; „Lösung zeigen“ spielt die Lösung vor', fakeAsync(() => {
    const c = makeComponent();
    c.puzzle = { ...PUZZLE };
    c.attemptRecorded = true;
    c.orientation = 'white';
    c.chess = new Chess('rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3');
    c.handleFailed();
    expect(c.state).toBe('FAILED');
    expect(c.solutionHidden).toBeTrue();
    expect(c.reviewMode).toBeFalse();
    c.revealSolution();
    expect(c.solutionHidden).toBeFalse();
    expect(c.reviewMode).toBeTrue();
    expect(c.reviewIndex).toBe(0);
    c.ngOnDestroy();
    discardPeriodicTasks();
  }));
});

/**
 * Produktentscheidung P-1 (Codereview F2-005): der ERSTE Fehlzug meldet sofort den Fehlversuch. „Zurücksetzen“,
 * „Nochmal“ und der Mausrutscher dürfen danach weiterhelfen (Übung), aber derselbe Durchgang wird weder ein zweites
 * Mal noch am Ende als „gelöst“ gemeldet. Vorher meldete Standard erst am Ende — Zurücksetzen löschte den Fehlzug.
 */
describe('PuzzleComponent erster Fehlzug meldet sofort (P-1)', () => {
  // Setup-Zug e2e4 spielt der Solver, der Spieler (Schwarz) löst mit e7e5, danach g1f3 → gelöst.
  function playing(): { c: any; reports: boolean[] } {
    const c = makeComponent();
    const reports: boolean[] = [];
    c.stockfish.getBestMove = () => Promise.reject('keine Engine im Test');
    c.puzzleService.ensureSessionId = () => 'sess';
    c.puzzleService.recordAnonymousAttempt = jasmine.createSpy('recordAnonymousAttempt')
      .and.callFake((_id: number, solved: boolean) => { reports.push(solved); return of({}); });
    c.puzzle = { ...PUZZLE };
    (c as any).setupPuzzle(c.puzzle);
    tick(600);   // Setup-Zug
    return { c, reports };
  }
  const wrong = (c: any) => c.onMoveMade({ orig: 'a7', dest: 'a6' });
  const solve = (c: any) => { c.onMoveMade({ orig: 'e7', dest: 'e5' }); tick(400); };
  function done(c: any) { c.ngOnDestroy(); discardPeriodicTasks(); }

  it('meldet den Fehlversuch schon beim ersten Fehlzug', fakeAsync(() => {
    const { c, reports } = playing();
    wrong(c);
    expect(reports).toEqual([false]);
    tick();
    expect(c.state).toBe('PLAYING');   // weiterspielen darf man (Übung)
    done(c);
  }));

  it('Zurücksetzen nach dem Fehlzug und Lösen meldet nichts mehr (kein „gelöst“)', fakeAsync(() => {
    const { c, reports } = playing();
    wrong(c); tick();
    c.resetPuzzle(); tick(600);
    solve(c);
    expect(c.state).toBe('SOLVED');
    expect(reports).toEqual([false]);
    done(c);
  }));

  it('Mausrutscher nach dem Fehlzug meldet nichts, das Lösen danach auch nicht', fakeAsync(() => {
    const { c, reports } = playing();
    wrong(c); tick();
    c.mouseslip();
    solve(c);
    expect(c.state).toBe('SOLVED');
    expect(reports).toEqual([false]);
    done(c);
  }));

  it('„Nochmal“ nach dem Aufgeben meldet keinen zweiten Versuch', fakeAsync(() => {
    const { c, reports } = playing();
    wrong(c); tick();
    c.giveUp();
    c.retry(); tick(600);
    solve(c);
    expect(reports).toEqual([false]);
    done(c);
  }));

  it('fehlerfrei gelöst: genau eine Meldung „gelöst“', fakeAsync(() => {
    const { c, reports } = playing();
    solve(c);
    expect(reports).toEqual([true]);
    done(c);
  }));
});

/** Übung aus dem Endless-Rückblick (`?practice=1`, 1.060.0): das Puzzle nochmal spielen, ohne Wertung/Statistik. */
describe('PuzzleComponent Übung (?practice=1)', () => {
  function practice(from = '/puzzles/endless?gameover=1'): any {
    const c = makeComponent({ practice: '1', single: '1', visualmode: '2', from });
    c.route.snapshot.paramMap = { get: (k: string) => (k === 'id' ? '42' : null) };
    c.loadNext = jasmine.createSpy('loadNext');
    c.router.navigateByUrl = jasmine.createSpy('navigateByUrl');
    c.ngOnInit();
    c.puzzleService.ensureSessionId = () => 'sess';
    c.puzzleService.recordAnonymousAttempt = jasmine.createSpy('recordAnonymousAttempt').and.returnValue(of({}));
    return c;
  }

  it('merkt sich Puzzle und Rückweg, kein Auto-Weiter, keine Spielweise-Frage', () => {
    const c = practice();
    expect(c.practicePuzzleId).toBe(42);
    expect(c.practiceFrom).toBe('/puzzles/endless?gameover=1');
    expect(c.singlePuzzle).toBeTrue();
    expect(c.solveModeStub.dialogCalls).toBe(0);
    expect(c.loadNext).toHaveBeenCalled();
    c.ngOnDestroy();
  });

  it('meldet den Versuch am Übungs-Puzzle nicht — das nächste Puzzle zählt wieder', () => {
    const c = practice();
    c.puzzle = { ...PUZZLE, id: 42 };
    expect(c.practiceActive).toBeTrue();
    (c as any).recordAttempt(false, 10);
    expect(c.puzzleService.recordAnonymousAttempt).not.toHaveBeenCalled();
    expect(c.offlineQueue.enqueue).not.toHaveBeenCalled();

    c.puzzle = { ...PUZZLE, id: 43 };
    c.attemptRecorded = false;   // wie loadNext()
    expect(c.practiceActive).toBeFalse();
    (c as any).recordAttempt(true, 10);
    expect(c.puzzleService.recordAnonymousAttempt).toHaveBeenCalledTimes(1);
    c.ngOnDestroy();
  });

  it('„Zurück zum Lauf“ führt zum Rückweg; fremde Adressen taugen nicht als Rückweg', () => {
    const c = practice();
    c.leavePractice();
    expect(c.router.navigateByUrl).toHaveBeenCalledWith('/puzzles/endless?gameover=1');
    c.ngOnDestroy();
    expect(practice('https://evil.example').practiceFrom).toBeNull();
    expect(internalReturnPath('//evil.example/x')).toBeNull();
    expect(internalReturnPath(null)).toBeNull();
    expect(internalReturnPath('/puzzles/endless?session=3')).toBe('/puzzles/endless?session=3');
  });

  it('ohne ?practice=1 bleibt alles beim Alten', () => {
    const c = makeComponent({ single: '1' });
    c.route.snapshot.paramMap = { get: (k: string) => (k === 'id' ? '42' : null) };
    c.loadNext = () => {};
    c.ngOnInit();
    expect(c.practicePuzzleId).toBeNull();
    c.ngOnDestroy();
  });
});

/** „Fehler nachspielen“ eines Endless-Laufs (`?practice=1&queue=…`, 1.081.0): die Fehler nacheinander, dann Bilanz. */
describe('PuzzleComponent Fehler nachspielen (?queue=)', () => {
  function queued(queue = '42,43,44'): any {
    const c = makeComponent({ practice: '1', single: '1', queue, from: '/puzzles/endless?gameover=1' });
    c.route.snapshot.paramMap = { get: (k: string) => (k === 'id' ? '42' : null) };
    c.loadNext = jasmine.createSpy('loadNext');
    c.router.navigateByUrl = jasmine.createSpy('navigateByUrl');
    c.router.navigate = jasmine.createSpy('navigate');
    c.ngOnInit();
    c.puzzleService.ensureSessionId = () => 'sess';
    c.puzzleService.recordAnonymousAttempt = jasmine.createSpy('recordAnonymousAttempt').and.returnValue(of({}));
    return c;
  }
  /** Ein Puzzle der Runde „spielen“: aufs Brett, Ausgang melden (wie handleSolved/onFirstWrongMove), dann „Weiter“. */
  function play(c: any, id: number, solved: boolean): void {
    c.puzzle = { ...PUZZLE, id };
    c.attemptRecorded = false;
    (c as any).recordAttempt(solved, 5);
    c.onNext();
  }

  it('bringt genau die Fehler in Reihenfolge, meldet nichts und endet mit der Bilanz', () => {
    const c = queued();
    expect(c.practiceQueue.ids).toEqual([42, 43, 44]);
    play(c, 42, true);
    expect(c.practicePuzzleId).toBe(43);
    play(c, 43, false);
    expect(c.practicePuzzleId).toBe(44);
    expect(c.practiceQueue.position).toBe(3);
    play(c, 44, true);
    expect(c.loadNext).toHaveBeenCalledTimes(3);   // Start + zwei Wechsel; nach dem letzten kein Laden mehr
    expect(c.practiceSummary).toBeTrue();
    expect(c.practiceQueue.solvedCount).toBe(2);
    expect(c.practiceQueue.failedIds).toEqual([43]);
    expect(c.puzzleService.recordAnonymousAttempt).not.toHaveBeenCalled();
    expect(c.offlineQueue.enqueue).not.toHaveBeenCalled();
    c.ngOnDestroy();
  });

  it('„Verbliebene Fehler“ startet eine neue Runde nur mit den wieder verfehlten', () => {
    const c = queued('42,43');
    play(c, 42, false);
    play(c, 43, true);
    expect(c.practiceSummary).toBeTrue();
    c.replayRemainingMistakes();
    expect(c.practiceSummary).toBeFalse();
    expect(c.practiceQueue.ids).toEqual([42]);
    expect(c.practicePuzzleId).toBe(42);
    expect(c.routePuzzleId).toBe(42);
    play(c, 42, true);
    expect(c.practiceSummary).toBeTrue();
    expect(c.practiceQueue.failedIds).toEqual([]);
    c.newEndlessRun();
    expect(c.router.navigate).toHaveBeenCalledWith(['/puzzles/endless']);
    c.ngOnDestroy();
  });

  it('weitergeblättert ohne Ausgang zählt als nicht gelöst', () => {
    const c = queued('42,43');
    c.puzzle = { ...PUZZLE, id: 42 };
    c.onNext();
    expect(c.practicePuzzleId).toBe(43);
    c.puzzle = { ...PUZZLE, id: 43 };
    c.attemptRecorded = false;
    (c as any).recordAttempt(true, 5);
    c.onNext();
    expect(c.practiceQueue.solvedCount).toBe(1);
    expect(c.practiceQueue.failedIds).toEqual([42]);
    c.ngOnDestroy();
  });

  it('lädt ein vom Lauf abgelegtes Puzzle ohne Server', () => {
    stashPracticePuzzles([{ ...PUZZLE, id: 42 } as any]);
    const c = makeComponent({ practice: '1', single: '1', queue: '42' });
    c.route.snapshot.paramMap = { get: (k: string) => (k === 'id' ? '42' : null) };
    c.puzzleService.getById = jasmine.createSpy('getById');
    c.setupPuzzle = jasmine.createSpy('setupPuzzle');
    c.ngOnInit();
    expect(c.puzzleService.getById).not.toHaveBeenCalled();
    expect(c.puzzle.id).toBe(42);
    sessionStorage.removeItem('rookhub_practice_puzzles');
    c.ngOnDestroy();
  });
});

describe('PuzzleComponent „Uhr auf 0 setzen“', () => {
  function solving(): any {
    const c = makeComponent();
    c.puzzle = { ...PUZZLE };
    c.state = 'AWAITING_USER_MOVE';
    c.startTimer();
    return c;
  }

  it('die Uhr beginnt bei 0, Züge und Tipps bleiben; nach Pause und Offline zählt nur die neue Zeit', fakeAsync(() => {
    const c = solving();
    c.hintLevel = 2;
    c.moveIndex = 3;
    tick(600_000);
    expect(c.elapsedSeconds).toBe(600);
    c.slipHold = { seconds: 500, hintLevel: 1 };
    c.resetClock();
    expect([c.elapsedSeconds, c.hintLevel, c.moveIndex, c.slipHold.seconds]).toEqual([0, 2, 3, 0]);
    tick(4000);
    c.pauseTimer();
    tick(60_000);
    c.resumeTimer();
    tick(3000);
    expect(c.elapsedSeconds).toBe(7);
    c.authService = { isLoggedIn: true };
    c.puzzleService.recordAttempt = () => throwError(() => new Error('offline'));
    c.recordAttempt(true, c.elapsedSeconds);
    expect(c.offlineQueue.enqueue.calls.mostRecent().args[2].timeSpentSeconds).toBe(7);
    c.stopTimer();
    discardPeriodicTasks();
  }));

  it('kein Knopf nach dem gemeldeten Versuch, nach dem Lösen, in der Durchsicht und in einer Freundes-Challenge', () => {
    const c = solving();
    expect(c.canResetClock).toBeTrue();
    c.attemptRecorded = true;
    expect(c.canResetClock).toBeFalse();
    c.elapsedSeconds = 30;
    c.resetClock();
    expect(c.elapsedSeconds).toBe(30);
    c.attemptRecorded = false;
    c.revenge.challengeId = 7;
    expect(c.canResetClock).toBeFalse();
    c.revenge.challengeId = null;
    c.reviewMode = true;
    expect(c.canResetClock).toBeFalse();
    c.reviewMode = false;
    c.state = 'SOLVED';
    expect(c.canResetClock).toBeFalse();
    c.stopTimer();
  });
});

it('PuzzleComponent: bei offener Zeit-Nachfrage verlassen meldet den Versuch', () => {
  const c = makeComponent();
  const answer = new Subject<number>();
  c.longSolve = { resolve: () => answer, leave: () => answer.next(900) };
  c.puzzle = { ...PUZZLE };
  c.puzzleService.recordAnonymousAttempt = jasmine.createSpy('recordAnonymousAttempt').and.returnValue(new Subject());
  c.puzzleService.ensureSessionId = () => 'sess';
  c.authService = { isLoggedIn: false };
  c.handleSolved(false);
  expect(c.puzzleService.recordAnonymousAttempt).not.toHaveBeenCalled();
  c.ngOnDestroy();
  expect(c.puzzleService.recordAnonymousAttempt).toHaveBeenCalledTimes(1);
  expect(c.puzzleService.recordAnonymousAttempt.calls.mostRecent().args.slice(0, 3)).toEqual([PUZZLE.id, true, 900]);
});

it('PuzzleComponent: verlassen, während die Spielweise noch auf das Profil wartet — kein Dialog mehr (K13)', () => {
  const ask = new Subject<any>();
  const c = makeComponent({}, { ...makeSolveMode(), ensure: () => ask });
  c.view.askSuppressed = false;
  c.view.askSolveMode();
  expect(ask.observed).toBeTrue();
  c.ngOnDestroy();
  expect(ask.observed).withContext('abgemeldet').toBeFalse();
});
