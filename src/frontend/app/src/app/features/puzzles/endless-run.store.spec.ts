import { Subject, throwError } from 'rxjs';
import { EndlessRunHost, EndlessRunScreen, EndlessRunStore } from './endless-run.store';
import { EndlessRunClock } from './endless-run-timer';
import { ManualClock } from '../../testing/manual-clock';
import { makeEndlessRunStore } from '../../testing/endless-run-store';

/** Synchroner Observable-Stub: ruft next sofort auf. */
function sub(value: unknown): any {
  return { subscribe: (h: any) => { (typeof h === 'function' ? h : h?.next)?.(value); return { unsubscribe() {} }; } };
}

const FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const CHAIN = [
  { id: 100, lichessId: 'a', fen: FEN, moves: 'e2e4 e7e5', rating: 700 },
  { id: 101, lichessId: 'b', fen: FEN, moves: 'e2e4 e7e5', rating: 900 },
  { id: 102, lichessId: 'c', fen: FEN, moves: 'e2e4 e7e5', rating: 1100 },
];

/** Handuhr mit Wanduhr: `advance()` = 1 s Takt, `now` steht, bis der Test ihn verstellt. */
function manualRunClock(t0 = 1_000_000): ManualClock & EndlessRunClock & { t: number } {
  const c = new ManualClock() as ManualClock & EndlessRunClock & { t: number };
  c.t = t0;
  c.now = () => c.t;
  return c;
}

interface Harness {
  run: EndlessRunStore;
  host: EndlessRunHost & { states: EndlessRunScreen[]; loads: number; notices: string[]; warnings: string[]; ticks: number[]; timeUps: number };
  storage: any;
  puzzleService: any;
  clock: ReturnType<typeof manualRunClock>;
}

function makeStore(opts: { batch?: () => any; loggedIn?: boolean } = {}): Harness {
  const storage: any = {
    loadConfig: (c: any) => c, loadHighscore: () => 0, loadSessionHistory: () => [], loadOfflinePool: () => [],
    loadTimedBests: () => [], saveTimedBests: jasmine.createSpy('saveTimedBests'),
    loadActiveGameLocal: () => null, saveActiveGameLocal: jasmine.createSpy('saveActiveGameLocal'),
    saveOfflinePool: () => {}, saveChainSeed: () => {}, loadChainSeed: () => '', saveConfig: () => {},
    saveProgressToServer: jasmine.createSpy('saveProgressToServer'), saveProgressImmediate: jasmine.createSpy('saveProgressImmediate'),
    checkHighscore: (max: number, hs: number) => ({ highscore: Math.max(max, hs), isNew: max > hs }),
    recordSession: (hist: any[], s: any) => [...hist, s],
    recordSessionToServer: jasmine.createSpy('recordSessionToServer').and.returnValue(sub(9)),
    loadLiveElapsed: () => null, saveLiveElapsed: jasmine.createSpy('saveLiveElapsed'),
    archiveSession: jasmine.createSpy('archiveSession').and.returnValue(sub(true)),
  };
  const puzzleService: any = {
    getRandomBatch: jasmine.createSpy('getRandomBatch').and.callFake(opts.batch ?? (() => sub(CHAIN.map(p => ({ ...p }))))),
    getWorstThemes: () => sub([]),
  };
  const clock = manualRunClock();
  const run = makeEndlessRunStore({ storage, puzzleService, auth: { isLoggedIn: opts.loggedIn ?? false }, clock });
  const host = {
    states: [] as EndlessRunScreen[], loads: 0, notices: [] as string[], warnings: [] as string[], ticks: [] as number[], timeUps: 0,
    setState(s: EndlessRunScreen) { this.states.push(s); },
    loadCurrent() {
      this.loads++;
      const p = run.currentPuzzle();
      if (p) run.enterPuzzle(p); else run.handleChainEnd();
    },
    notice(k: string) { this.notices.push(k); },
    warn(k: string) { this.warnings.push(k); },
    tick(s: number) { this.ticks.push(s); },
    timeUp() { this.timeUps++; },
  };
  run.attach(host);
  return { run, host, storage, puzzleService, clock };
}

/** Ein Lauf-Schritt, wie ihn die Komponente auslöst (Löser-Ergebnis → Store). */
type Step = 'start' | 'solve' | 'fail' | 'next' | 'finish';
function apply(h: Harness, step: Step): void {
  const { run } = h;
  switch (step) {
    case 'start': run.start(); break;
    case 'solve': run.markSolved(run.currentPuzzle()); run.syncActiveGame(run.chainIndex() + 1); break;
    case 'fail': if (run.registerLoss(run.currentPuzzle())) run.saveAfterLoss(); break;
    case 'next': if (run.lives() <= 0) run.finish('GAME_OVER'); else run.advance(); break;
    case 'finish': run.finish('WON'); break;
  }
}

describe('EndlessRunStore Übergänge (Tabelle)', () => {
  // Das Aufzeichnen merkt die Server-Id (9) in sessionStorage — wegräumen, sonst liest sie ein anderer Spec.
  afterEach(() => { sessionStorage.removeItem('rookhub_endless_pending_sid'); sessionStorage.removeItem('rookhub_endless_gameover'); });
  const CASES: { name: string; steps: Step[]; want: { lives: number; solved: number; chainIndex: number; level: number; last?: EndlessRunScreen; recorded: number } }[] = [
    { name: 'Start lädt Puzzle 0', steps: ['start'],
      want: { lives: 3, solved: 0, chainIndex: 0, level: 0, last: 'LOADING', recorded: 0 } },
    { name: 'Gelöst + weiter rückt eine Stelle', steps: ['start', 'solve', 'next'],
      want: { lives: 3, solved: 1, chainIndex: 1, level: 1, last: 'LOADING', recorded: 0 } },
    { name: 'Fehler kostet ein Leben und rückt weiter', steps: ['start', 'fail', 'next'],
      want: { lives: 2, solved: 0, chainIndex: 1, level: 1, last: 'LOADING', recorded: 0 } },
    { name: 'Zweiter Fehler am selben Puzzle kostet nichts', steps: ['start', 'fail', 'fail'],
      want: { lives: 2, solved: 0, chainIndex: 0, level: 0, last: 'LOADING', recorded: 0 } },
    { name: 'Drei Fehler → Game Over, einmal aufgezeichnet', steps: ['start', 'fail', 'next', 'fail', 'next', 'fail', 'next'],
      want: { lives: 0, solved: 0, chainIndex: 2, level: 2, last: 'GAME_OVER', recorded: 1 } },
    { name: 'Kette durch → nächster Block, kein Sieg', steps: ['start', 'solve', 'next', 'solve', 'next', 'solve', 'next'],
      want: { lives: 3, solved: 3, chainIndex: 3, level: 3, last: 'LOADING', recorded: 0 } },
    { name: 'Sieg zeichnet einmal auf', steps: ['start', 'solve', 'finish', 'finish'],
      want: { lives: 3, solved: 1, chainIndex: 0, level: 0, last: 'WON', recorded: 1 } },
  ];

  for (const c of CASES) {
    it(c.name, () => {
      const h = makeStore();
      c.steps.forEach(s => apply(h, s));
      const { run } = h;
      expect([run.lives(), run.solved(), run.chainIndex(), run.level()])
        .toEqual([c.want.lives, c.want.solved, c.want.chainIndex, c.want.level]);
      if (c.want.last) expect(h.host.states[h.host.states.length - 1]).toBe(c.want.last);
      expect(h.storage.recordSessionToServer).toHaveBeenCalledTimes(c.want.recorded);
      run.stopSessionTimer();
    });
  }
});

describe('EndlessRunStore', () => {
  // Das Aufzeichnen merkt die Server-Id (9) in sessionStorage — wegräumen, sonst liest sie ein anderer Spec.
  afterEach(() => { sessionStorage.removeItem('rookhub_endless_pending_sid'); sessionStorage.removeItem('rookhub_endless_gameover'); });
  it('Spielstand nach einem Ergebnis zeigt aufs NÄCHSTE Puzzle; bei 0 Leben wird er geräumt', () => {
    const h = makeStore();
    h.run.start();
    apply(h, 'fail');
    expect(h.storage.saveActiveGameLocal.calls.mostRecent().args[0]).toEqual(jasmine.objectContaining({ lives: 2, chainIndex: 1, level: 1 }));
    h.run.lives.set(1);
    h.run.puzzleLifeLost = false;
    apply(h, 'fail');
    expect(h.storage.saveActiveGameLocal.calls.mostRecent().args[0]).toBeNull();
    expect(h.storage.saveProgressImmediate.calls.mostRecent().args[2]).toBeNull();
    h.run.stopSessionTimer();
  });

  it('Uhr: Takt hebt die Session-Zeit, meldet die Puzzle-Sekunden und sichert den Live-Stand', () => {
    const h = makeStore();
    h.run.start();
    h.clock.t += 1000;
    h.run.timer.beginPuzzle();
    h.clock.advance();
    expect(h.host.ticks.length).toBe(1);
    expect(h.storage.saveLiveElapsed).toHaveBeenCalledWith(jasmine.objectContaining({ seed: h.run.seed, chainIndex: 0 }));
    h.run.stopSessionTimer();
    h.clock.advance();
    expect(h.host.ticks.length).toBe(1);   // angehalten
  });

  it('Start-/Endzeit je Puzzle kommen von der injizierten Uhr', () => {
    const h = makeStore();
    h.run.start();
    h.clock.t = 5000;
    h.run.timer.beginPuzzle();
    h.clock.t = 8000;
    apply(h, 'solve');
    expect(h.run.puzzles[0]).toEqual(jasmine.objectContaining({ puzzleId: 100, solved: true, startedAt: 5000, endedAt: 8000 }));
    h.run.stopSessionTimer();
  });

  it('Fehler vor dem Setup-Zug: das neue Puzzle erbt weder Startzeit noch Sekunden des vorigen', () => {
    const h = makeStore();
    h.run.start();
    h.clock.t = 5000;
    h.run.timer.beginPuzzle();
    h.clock.t = 8000;
    apply(h, 'solve');
    apply(h, 'next');                      // Puzzle 101 geladen, Setup-Zug noch nicht gespielt
    h.clock.t = 9000;
    expect(h.run.timer.puzzleSeconds()).toBe(0);
    apply(h, 'fail');
    expect(h.run.puzzles[1]).toEqual(jasmine.objectContaining({ puzzleId: 101, solved: false, startedAt: 9000, endedAt: 9000 }));
    h.run.stopSessionTimer();
  });

  it('Fortsetzen nach Reload mit passendem Seed nimmt die lokale Kette und den Live-Stand', () => {
    const h = makeStore();
    h.storage.loadChainSeed = () => 'S';
    h.storage.loadLiveElapsed = () => ({ seed: 'S', chainIndex: 2, session: 50, puzzle: 7 });
    h.run.offlinePool = CHAIN.map(p => ({ ...p }));
    h.run.activeGameState.set({ lives: 1, solved: 2, chainIndex: 2, seed: 'S', sessionSeconds: 40 });
    h.run.resume();
    expect(h.puzzleService.getRandomBatch).not.toHaveBeenCalled();
    expect(h.run.currentPuzzle()!.id).toBe(102);
    expect([h.run.lives(), h.run.sessionSeconds(), h.run.timer.resumePuzzleSeconds]).toEqual([1, 50, 7]);
    h.run.stopSessionTimer();
  });

  it('Start ohne Server-Antwort fällt auf die vorab geladene Kette zurück, ohne Vorrat ehrlicher Abbruch', () => {
    const down = () => throwError(() => new Error('down'));
    const a = makeStore({ batch: down });
    a.run.offlinePool = CHAIN.map(p => ({ ...p }));
    a.run.start();
    expect(a.run.currentPuzzle()!.id).toBe(100);
    a.run.stopSessionTimer();

    const b = makeStore({ batch: down });
    b.run.start();
    expect(b.host.notices).toEqual(['endless.loadFailed']);
    expect(b.host.states[b.host.states.length - 1]).toBe('CONFIG');
    b.run.stopSessionTimer();
  });

  it('späte Prefetch-Antwort überschreibt den Vorrat eines inzwischen gestarteten Laufs nicht', () => {
    let emit: (v: unknown) => void = () => {};
    const h = makeStore({ batch: () => ({ subscribe: (o: any) => { emit = o.next; return { unsubscribe() {} }; } }) });
    h.run.prefetchRun();
    h.run.runGeneration++;
    emit([{ id: 1 }]);
    expect(h.run.offlinePool).toEqual([]);
  });

  it('Sicherheitsnetz zeichnet einen beendeten Lauf genau einmal auf, History-Ansicht nie', () => {
    const h = makeStore();
    h.run.start();
    h.run.lives.set(0);
    h.run.rescueUnrecordedRun();
    h.run.rescueUnrecordedRun();
    expect(h.storage.recordSessionToServer).toHaveBeenCalledTimes(1);
    expect(h.run.lastSessionId()).toBe(9);
    h.run.stopSessionTimer();

    const v = makeStore();
    v.run.historyView.set(true);
    v.run.lives.set(0);
    v.run.rescueUnrecordedRun();
    expect(v.storage.recordSessionToServer).not.toHaveBeenCalled();
  });

  it('Archivieren eines offenen Laufs archiviert nur angemeldet und startet danach neu', () => {
    for (const loggedIn of [false, true]) {
      const h = makeStore({ loggedIn });
      h.run.activeGameState.set({ lives: 2, solved: 1, chainIndex: 1, seed: 'S', puzzleAttempts: [] });
      let started = 0;
      h.run.archiveOpenRun(() => started++);
      expect(h.storage.archiveSession).toHaveBeenCalledTimes(loggedIn ? 1 : 0);
      expect(h.run.activeGameState()).toBeNull();
      expect(h.run.profile.sessionHistory().length).toBe(1);
      expect(started).toBe(1);
    }
  });

  it('Archivieren mitten im Puzzle: das offene Puzzle kommt mit; hat es schon ein Ergebnis, nicht (1.086.0)', () => {
    const h = makeStore();
    h.run.activeGameState.set({ lives: 2, solved: 1, chainIndex: 1, seed: 'S', openPuzzleId: 990601,
      puzzleAttempts: [{ puzzleNumber: 1, puzzleId: 990600, rating: 900, solved: true }] } as any);
    h.run.archiveOpenRun(() => undefined);
    expect(h.storage.recordSessionToServer.calls.mostRecent().args[0].unfinishedPuzzleId).toBe(990601);

    h.run.activeGameState.set({ lives: 2, solved: 1, chainIndex: 1, seed: 'S', openPuzzleId: 990600,
      puzzleAttempts: [{ puzzleNumber: 1, puzzleId: 990600, rating: 900, solved: true }] } as any);
    h.run.archiveOpenRun(() => undefined);
    expect('unfinishedPuzzleId' in h.storage.recordSessionToServer.calls.mostRecent().args[0]).toBeFalse();

    h.run.activeGameState.set({ lives: 2, solved: 1, chainIndex: 1, seed: 'S', puzzleAttempts: [] } as any);
    h.run.archiveOpenRun(() => undefined);
    expect('unfinishedPuzzleId' in h.storage.recordSessionToServer.calls.mostRecent().args[0]).toBeFalse();
  });

  it('Spielstand trägt das offene Puzzle nur, solange es kein Ergebnis hat; Game Over durch Fehler hat keins', () => {
    const h = makeStore();
    apply(h, 'start');
    expect(h.storage.saveActiveGameLocal.calls.mostRecent().args[0].openPuzzleId).toBe(100);
    apply(h, 'fail');
    expect(h.storage.saveActiveGameLocal.calls.mostRecent().args[0].openPuzzleId).toBeUndefined();
    apply(h, 'next');
    expect(h.storage.saveActiveGameLocal.calls.mostRecent().args[0].openPuzzleId).toBe(101);
    apply(h, 'fail'); apply(h, 'next'); apply(h, 'fail'); apply(h, 'next');
    expect(h.host.states[h.host.states.length - 1]).toBe('GAME_OVER');
    expect('unfinishedPuzzleId' in h.storage.recordSessionToServer.calls.mostRecent().args[0]).toBeFalse();
  });

  it('Archivieren nach Spielende: Erfolg → „Archiviert“; Fehler → Warnung, Knopf bleibt (F1-003)', () => {
    const h = makeStore({ loggedIn: true });
    h.run.lastSessionId.set(9);
    h.storage.archiveSession.and.returnValue(sub(false));
    h.run.archiveLastSession();
    expect(h.run.lastSessionArchived()).toBeFalse();
    expect(h.run.archiving()).toBeFalse();
    expect(h.host.warnings).toEqual(['endless.gameOver.archiveFailed']);
    h.storage.archiveSession.and.returnValue(sub(true));
    h.run.archiveLastSession();
    expect(h.run.lastSessionArchived()).toBeTrue();
    expect(h.host.warnings.length).toBe(1);
  });

  it('Rating-Spanne lädt nicht (offline): `then` läuft trotzdem, damit ?start=1 startet (F1-009)', () => {
    const h = makeStore();
    h.puzzleService.getRatingRange = () => throwError(() => new Error('offline'));
    let called = 0;
    h.run.loadRatingRange(() => called++);
    expect(called).toBe(1);
  });
});

/** G3-002: ein offline gespielter oder beendeter Lauf darf nicht vom älteren Server-Spielstand ersetzt werden. */
describe('EndlessRunStore.leave — Seite verlassen, während die Kette lädt (K39)', () => {
  for (const timed of [false, true]) {
    it(`startet danach weder Puzzle noch Uhr (${timed ? 'auf Zeit' : 'klassisch'})`, () => {
      const answer = new Subject<any>();
      const h = makeStore({ batch: () => answer });
      h.run.config.timed = timed;
      h.run.start();
      expect(answer.observed).withContext('Anfrage läuft').toBeTrue();

      h.run.leave();
      answer.next(CHAIN.map(p => ({ ...p })));

      expect(h.host.loads).toBe(0);
      expect(h.run.timer.running).toBeFalse();
      expect(h.run.chain).toEqual([]);
      expect(h.storage.saveActiveGameLocal).not.toHaveBeenCalled();
    });
  }

  it('fragt nach dem Verlassen keine Kette mehr ab, wenn die schwächsten Themen erst dann da sind', () => {
    const h = makeStore();
    let ready!: () => void;
    (h.run as any).profile.ensureWorstThemes = (cb: () => void) => { ready = cb; };
    h.run.start();
    h.run.leave();
    ready();
    expect(h.puzzleService.getRandomBatch).not.toHaveBeenCalled();
    expect(h.host.loads).toBe(0);
  });

  it('meldet einen späten Fehler nicht mehr auf der nächsten Seite', () => {
    const answer = new Subject<any>();
    const h = makeStore({ batch: () => answer });
    h.run.start();
    h.run.leave();
    const states = h.host.states.length;

    answer.error(new Error('500'));

    expect(h.host.notices).toEqual([]);
    expect(h.host.states.length).toBe(states);
    expect(h.host.loads).toBe(0);
  });
});

describe('EndlessRunStore.syncFromServer — Server-Spielstand gegen lokal jüngeren (G3-002)', () => {
  const SERVER_GAME = { lives: 3, solved: 2, level: 1, chainIndex: 2, seed: 's1' };
  function withServer(h: Harness, pending: boolean, localGame: object | null): void {
    h.storage.loadActiveGameLocal = () => localGame;
    h.storage.hasPendingProgress = () => pending;
    h.storage.mergeServerData = (config: any, highscore: number, history: any[]) => ({ config, highscore, history });
    h.storage.loadFromServer = () => sub({
      progress: { startElo: 700, themes: '', stockfishDepth: 8, highscore: 0, updatedAt: '', activeGameState: JSON.stringify(SERVER_GAME) },
      sessions: [],
    });
    h.run.loadLocal();
    h.run.syncFromServer(() => true);
  }

  it('beendeter Lauf (lokal kein offener Lauf), Stand noch in der Warteschlange → kein „Fortsetzen“ des alten', () => {
    const h = makeStore({ loggedIn: true });
    withServer(h, true, null);
    expect(h.run.activeGameState()).toBeNull();
  });

  it('offen weitergespielt → der lokale (spätere) Stand bleibt', () => {
    const h = makeStore({ loggedIn: true });
    const local = { lives: 1, solved: 17, level: 3, chainIndex: 17, seed: 's1' };
    withServer(h, true, local);
    expect(h.run.activeGameState()?.chainIndex).toBe(17);
    expect(h.run.activeGameState()?.lives).toBe(1);
  });

  it('nichts vorgemerkt → der Server-Stand gilt wie bisher (Gerätewechsel)', () => {
    const h = makeStore({ loggedIn: true });
    withServer(h, false, null);
    expect(h.run.activeGameState()?.chainIndex).toBe(2);
  });
});

describe('EndlessRunStore auf Zeit (1.049.0)', () => {
  afterEach(() => { sessionStorage.removeItem('rookhub_endless_pending_sid'); });

  /** Lauf auf Zeit mit Kette 600/640/… (Server liefert je Fenster ein Puzzle). */
  function timedStore(limit = 180, startElo = 600, increment: number | undefined = 0): Harness {
    const h = makeStore({
      batch: () => sub(Array.from({ length: 60 }, (_, i) => ({ ...CHAIN[0], id: 500 + i, rating: startElo + i * 40 }))),
    });
    h.storage.checkHighscore = jasmine.createSpy('checkHighscore').and.returnValue({ highscore: 0, isNew: false });
    Object.assign(h.run.config, { timed: true, timeLimitSeconds: limit, timedStartElo: startElo, timeIncrementSeconds: increment });
    return h;
  }

  it('baut eine LINEARE Kette ab der eigenen Start-Elo (+40 je Puzzle), erster Block 60', () => {
    const h = timedStore();
    h.run.start();
    const windows = h.puzzleService.getRandomBatch.calls.mostRecent().args[0] as { minRating: number; maxRating: number }[];
    expect(windows.length).toBe(60);
    expect(windows.slice(0, 4).map(w => (w.minRating + w.maxRating) / 2)).toEqual([600, 640, 680, 720]);
    expect(h.run.timeLimit()).toBe(180);
    expect(h.run.timeLeft()).toBe(180);
    expect(h.run.currentMinRating()).toBe(600);
    expect(h.run.timer.running).toBeTrue();   // Uhr läuft ab dem ersten Puzzle
  });

  it('die klassische Start-Elo und Kurve bleiben unberührt', () => {
    const h = makeStore();
    h.run.config.startElo = 1200;
    h.run.start();
    const windows = h.puzzleService.getRandomBatch.calls.mostRecent().args[0] as unknown[];
    expect(windows.length).toBe(30);
    expect(h.run.timeLimit()).toBeNull();
    expect(h.run.timeLeft()).toBeNull();
  });

  it('Zeit um → Game Over, einmal aufgezeichnet mit Zeitlimit; Highscore und lokale Historie unberührt', () => {
    const h = timedStore();
    apply(h, 'start'); apply(h, 'solve'); apply(h, 'next'); apply(h, 'solve'); apply(h, 'next');
    (h.run as any).onTick(180);
    (h.run as any).onTick(181);   // nach dem Ende kein zweites Ende

    expect(h.run.timeUp()).toBeTrue();
    expect(h.host.timeUps).toBe(1);
    expect(h.host.states[h.host.states.length - 1]).toBe('GAME_OVER');
    expect(h.storage.recordSessionToServer).toHaveBeenCalledTimes(1);
    const session = h.storage.recordSessionToServer.calls.mostRecent().args[0];
    expect(session.timeLimitSeconds).toBe(180);
    expect(session.totalSolved).toBe(2);
    expect(session.durationSeconds).toBeLessThanOrEqual(180);
    expect(session.config.startElo).toBe(600);
    expect(h.storage.checkHighscore).not.toHaveBeenCalled();
    expect(h.run.profile.sessionHistory().length).toBe(0);
    expect(h.run.profile.timedBest(180)).toEqual({ timeLimitSeconds: 180, timeIncrementSeconds: 0, bestSolved: 2, bestMaxRating: 680, runs: 1 });
    expect(h.run.isNewTimedBest()).toBeTrue();
    expect(h.storage.saveTimedBests).toHaveBeenCalled();
  });

  // 1.086.0: das Puzzle, in dem die Uhr ablief, gehört als „nicht beendet“ zum Lauf (für „Fehler nachspielen“).
  it('Zeit um mitten im Puzzle → offenes Puzzle aufgezeichnet (kein Versuch) und im Analyse-Schnappschuss', () => {
    const h = timedStore();
    apply(h, 'start'); apply(h, 'solve'); apply(h, 'next'); apply(h, 'solve'); apply(h, 'next');
    (h.run as any).onTick(180);

    const [session, puzzles] = h.storage.recordSessionToServer.calls.mostRecent().args;
    expect(session.unfinishedPuzzleId).toBe(502);
    expect(puzzles.map((p: any) => p.puzzleId)).toEqual([500, 501]);
    expect(h.run.recorder.unfinished).toEqual(jasmine.objectContaining({ puzzleNumber: 3, puzzleId: 502, solved: false }));

    const snap = h.run.gameOverSnapshot();
    expect(snap.unfinishedPuzzle!.puzzleId).toBe(502);
    const h2 = timedStore();
    h2.run.restoreGameOver(JSON.parse(JSON.stringify(snap)), undefined);
    expect(h2.run.recorder.unfinished!.puzzleId).toBe(502);
  });

  it('Zeit um direkt nach einem Ergebnis (nächstes Puzzle noch nicht da) → kein offenes Puzzle', () => {
    const h = timedStore();
    apply(h, 'start'); apply(h, 'solve');
    (h.run as any).onTick(180);
    expect('unfinishedPuzzleId' in h.storage.recordSessionToServer.calls.mostRecent().args[0]).toBeFalse();
    expect(h.run.recorder.unfinished).toBeNull();
  });

  it('drei Fehler beenden auch einen Lauf auf Zeit; kein Bestwert ohne gelöstes Puzzle', () => {
    const h = timedStore(300);
    apply(h, 'start');
    for (let i = 0; i < 3; i++) { apply(h, 'fail'); apply(h, 'next'); }
    expect(h.host.states[h.host.states.length - 1]).toBe('GAME_OVER');
    expect(h.run.timeUp()).toBeFalse();
    expect(h.storage.recordSessionToServer.calls.mostRecent().args[0].timeLimitSeconds).toBe(300);
    expect(h.run.isNewTimedBest()).toBeFalse();
    expect(h.run.profile.timedBest(300)?.runs).toBe(1);
  });

  it('der Spielstand trägt Zeitlimit und Start-Elo des Laufs', () => {
    const h = timedStore(240, 800);
    h.run.start();
    const game = h.storage.saveActiveGameLocal.calls.mostRecent().args[0];
    expect(game.timeLimitSeconds).toBe(240);
    expect(game.timedStartElo).toBe(800);
  });

  it('Fortsetzen nimmt die Uhr des LAUFS; schon abgelaufen → gleich gewertet statt fortgesetzt', () => {
    const h = makeStore();
    h.run.config.timed = false;   // Einstellung inzwischen aus — der Lauf bleibt einer auf Zeit
    h.run.activeGameState.set({ lives: 2, solved: 4, chainIndex: 5, seed: 'S', sessionSeconds: 200,
      timeLimitSeconds: 180, timedStartElo: 700 });
    h.run.resume();
    expect(h.run.timeLimit()).toBe(180);
    expect(h.run.timeUp()).toBeTrue();
    expect(h.host.states[h.host.states.length - 1]).toBe('GAME_OVER');
    expect(h.storage.recordSessionToServer.calls.mostRecent().args[0].timeLimitSeconds).toBe(180);
  });

  it('Fortsetzen mit Restzeit erzeugt die lineare Kette neu (anderes Gerät)', () => {
    const h = makeStore();
    h.run.activeGameState.set({ lives: 3, solved: 1, chainIndex: 1, seed: 'S', sessionSeconds: 30,
      timeLimitSeconds: 180, timedStartElo: 700 });
    h.run.resume();
    const windows = h.puzzleService.getRandomBatch.calls.mostRecent().args[0] as { minRating: number; maxRating: number }[];
    expect((windows[1].minRating + windows[1].maxRating) / 2).toBe(740);
    expect(h.run.timeLeft()).toBe(150);
    expect(h.run.timeUp()).toBeFalse();
  });

  // ── Zeitgutschrift je gelöstem Puzzle (1.065.0) ──
  it('Gutschrift: jedes GELÖSTE Puzzle bringt +5 s, ein falsches nicht; die Uhr läuft entsprechend später ab', () => {
    const h = timedStore(180, 600, 5);
    apply(h, 'start');
    expect(h.run.timeIncrement()).toBe(5);
    apply(h, 'solve');
    expect(h.run.timeAllowance()).toBe(185);
    expect(h.run.bonusFlash()).toBe(5);
    apply(h, 'next');
    apply(h, 'fail');                            // falsches Puzzle: keine Zeitgutschrift
    expect(h.run.timeAllowance()).toBe(185);
    apply(h, 'next'); apply(h, 'solve'); apply(h, 'next');
    expect(h.run.timeAllowance()).toBe(190);

    (h.run as any).onTick(180);
    expect(h.run.timeUp()).toBeFalse();          // ohne Gutschrift wäre hier Schluss
    expect(h.run.timeLeft()).toBe(10);
    (h.run as any).onTick(190);
    expect(h.run.timeUp()).toBeTrue();
    const session = h.storage.recordSessionToServer.calls.mostRecent().args[0];
    expect(session.timeLimitSeconds).toBe(180);
    expect(session.timeIncrementSeconds).toBe(5);
    expect(session.durationSeconds).toBe(190);
    expect(h.run.profile.timedBest(180, 5)?.bestSolved).toBe(2);
    expect(h.run.profile.timedBest(180, 0)).toBeNull();   // anderer Bestwert je Gutschrift
  });

  it('Gutschrift-Anzeige „+N s“ verschwindet nach zwei Takten', () => {
    const h = timedStore(180, 600, 5);
    apply(h, 'start');
    (h.run as any).onTick(10);
    apply(h, 'solve');
    expect(h.run.bonusFlash()).toBe(5);
    (h.run as any).onTick(11);
    expect(h.run.bonusFlash()).toBe(5);
    (h.run as any).onTick(12);
    expect(h.run.bonusFlash()).toBe(0);
  });

  it('Gutschrift 0 (aus): gelöste Puzzles verlängern die Uhr nicht, keine Anzeige', () => {
    const h = timedStore(180, 600, 0);
    apply(h, 'start'); apply(h, 'solve');
    expect(h.run.timeAllowance()).toBe(180);
    expect(h.run.bonusFlash()).toBe(0);
  });

  // ── Bronstein-Delay (1.092.0): verbrauchte Zeit zurück, höchstens die Gutschrift ──
  it('Bronstein: gelöstes Puzzle gibt die verbrauchte Zeit zurück (höchstens 5 s), ein falsches nichts', () => {
    const h = timedStore(180, 600, 5);
    h.run.config.timeIncrementMode = 'delay';
    apply(h, 'start');
    expect(h.run.timeIncrementMode()).toBe('delay');
    spyOn(h.run.timer, 'puzzleSeconds').and.returnValues(3, 40, 7, 7, 7);
    apply(h, 'solve');                            // 3 s gebraucht → +3 s (Uhr steht wieder wie vor dem Puzzle)
    expect(h.run.timeAllowance()).toBe(183);
    expect(h.run.bonusFlash()).toBe(3);
    apply(h, 'next'); apply(h, 'solve');          // 40 s gebraucht → höchstens +5 s
    expect(h.run.timeAllowance()).toBe(188);
    apply(h, 'next'); apply(h, 'fail');           // falsch → nichts
    expect(h.run.timeAllowance()).toBe(188);
    // Der Spielstand trägt Art + bisherige Rückgabe; ein Fortsetzen übernimmt beide.
    const g = h.storage.saveActiveGameLocal.calls.mostRecent().args[0];
    expect(g.timeIncrementMode).toBe('delay');
    expect(g.timeCreditSeconds).toBe(8);
    (h.run as any).onTick(188);
    expect(h.run.timeUp()).toBeTrue();
    const session = h.storage.recordSessionToServer.calls.mostRecent().args[0];
    expect(session.timeIncrementMode).toBe('delay');
    expect(h.run.profile.timedBest(180, 5, 'delay')?.bestSolved).toBe(2);
    expect(h.run.profile.timedBest(180, 5)).toBeNull();   // eigener Bestwert je Art der Gutschrift
  });

  it('Bronstein: Fortsetzen nimmt die gutgeschriebene Zeit aus dem Spielstand, nicht Gutschrift × gelöst', () => {
    const h = makeStore();
    h.run.activeGameState.set({ lives: 3, solved: 4, chainIndex: 4, seed: 'S', sessionSeconds: 100,
      timeLimitSeconds: 180, timedStartElo: 700, timeIncrementSeconds: 5, timeIncrementMode: 'delay', timeCreditSeconds: 9 });
    h.run.resume();
    expect(h.run.timeAllowance()).toBe(189);
    expect(h.run.timeLeft()).toBe(89);
  });

  it('Konfiguration ohne Gutschrift-Feld startet mit der Vorgabe 5 s; der Spielstand trägt sie', () => {
    const h = timedStore(180, 600);
    delete (h.run.config as { timeIncrementSeconds?: number }).timeIncrementSeconds;   // Konfiguration älterer Builds
    h.run.start();
    expect(h.run.timeIncrement()).toBe(5);
    expect(h.storage.saveActiveGameLocal.calls.mostRecent().args[0].timeIncrementSeconds).toBe(5);
  });

  it('Fortsetzen: Spielstand älterer Builds ohne Gutschrift bleibt bei 0; mit Gutschrift zählt sie je gelöstem', () => {
    const old = makeStore();
    old.run.activeGameState.set({ lives: 3, solved: 4, chainIndex: 5, seed: 'S', sessionSeconds: 30,
      timeLimitSeconds: 180, timedStartElo: 700 });
    old.run.resume();
    expect(old.run.timeIncrement()).toBe(0);
    expect(old.run.timeLeft()).toBe(150);

    const h = makeStore();
    h.run.activeGameState.set({ lives: 2, solved: 4, chainIndex: 5, seed: 'S', sessionSeconds: 190,
      timeLimitSeconds: 180, timedStartElo: 700, timeIncrementSeconds: 5 });
    h.run.resume();
    expect(h.run.timeIncrement()).toBe(5);
    expect(h.run.timeLeft()).toBe(10);           // 180 + 4 × 5 − 190
    expect(h.run.timeUp()).toBeFalse();
  });

  it('offline startet kein Lauf auf Zeit (die Kette kommt vom Server)', () => {
    const h = timedStore();
    spyOnProperty(navigator, 'onLine', 'get').and.returnValue(false);
    h.run.start();
    expect(h.host.notices).toContain('endless.timed.offline');
    expect(h.host.states[h.host.states.length - 1]).toBe('CONFIG');
    expect(h.puzzleService.getRandomBatch).not.toHaveBeenCalled();
  });

  it('lädt im Hintergrund nach, wenn die Kette knapp wird', () => {
    const h = timedStore();
    let calls = 0;
    h.puzzleService.getRandomBatch.and.callFake((w: unknown[]) => {
      calls++;
      return sub(Array.from({ length: calls === 1 ? 16 : (w as unknown[]).length }, (_, i) => ({ ...CHAIN[0], id: 900 + calls * 100 + i, rating: 600 })));
    });
    h.run.start();                  // 16 Puzzles
    apply(h, 'solve'); apply(h, 'next');   // 15 übrig → nachladen
    expect(calls).toBe(2);
    expect(h.run.chain.length).toBe(16 + 30);
  });
});
