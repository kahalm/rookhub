import { PuzzleThemePipe } from './puzzle-theme.pipe';
import { Chess } from 'chess.js';
import { Subject, throwError } from 'rxjs';
import { EndlessPuzzleComponent, TIMED_MISS_PAUSE_MS, TIMED_SOLVED_PAUSE_MS } from './endless-puzzle.component';
import { EndlessChainService } from './endless-chain.service';
import { makeEndlessRunStore } from '../../testing/endless-run-store';
import { EndlessResultComponent, endlessMistakeIds } from './endless-result.component';
import { stashedPracticePuzzle } from './puzzle-practice-queue';
import { EndlessSessionRecorder } from './endless-session-recorder';
import { EndlessConfigComponent } from './endless-config.component';
import { By } from '@angular/platform-browser';
import { chainRatingAt, CHAIN_FLAT_STEP, CHAIN_T1_INDEX, CHAIN_T2_INDEX } from './endless-prefetch.util';
import { IconLabelDirective } from '../../shared/icon-label/icon-label.directive';
import { Injector, NO_ERRORS_SCHEMA, runInInjectionContext } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { TestBed, discardPeriodicTasks, fakeAsync, tick } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { provideTranslateService, TranslatePipe, TranslateService } from '@ngx-translate/core';
import { PuzzleService } from './puzzle.service';
import { StockfishService } from './stockfish.service';
import { EndlessStorageService } from './endless-storage.service';
import { AuthService } from '../../core/auth.service';
import { PreferencesService } from '../../core/preferences.service';
import { OfflineService } from '../../core/offline.service';
import { SnackbarService } from '../../core/snackbar.service';
import { OfflineQueueService } from '../../core/offline-queue.service';
import { LongSolveService } from './long-solve.service';
import { FavoritesService } from '../../core/favorites.service';
import { SolveModeService } from '../../core/solve-mode.service';
import { WorksheetService } from '../worksheets/worksheet.service';

/**
 * Fokussierter Test der Analyse-Navigation im Endless-Modus (ohne TestBed/Template):
 * - „Analysieren" beim Aufgeben öffnet das AKTUELLE Puzzle im Analysemodus.
 * - „Letztes Puzzle analysieren" öffnet das zuletzt GELÖSTE Puzzle (bleibt nach dem
 *   Auto-Advance verfügbar, da die Felder von `last` (EndlessLastSolved) dort gemerkt werden).
 * Rücksprungziel ist jeweils der Endless-Modus.
 */
/** Synchroner Observable-Stub: ruft next sofort auf (für getRandomBatch/recordSessionToServer). */
function sub(value: any): any {
  return {
    subscribe: (h: any) => {
      const next = typeof h === 'function' ? h : h?.next;
      if (next) next(value);
      return { unsubscribe() {} };
    },
  };
}

const PUZZLE = { id: 7, fen: 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', moves: 'e2e4 e7e5 g1f3', rating: 1500 };

/** Vordefinierte Kette, die getRandomBatch im Test zurückgibt. */
const CHAIN = [
  { id: 100, lichessId: 'a', fen: PUZZLE.fen, moves: PUZZLE.moves, rating: 700 },
  { id: 101, lichessId: 'b', fen: PUZZLE.fen, moves: PUZZLE.moves, rating: 900 },
  { id: 102, lichessId: 'c', fen: PUZZLE.fen, moves: PUZZLE.moves, rating: 1100 },
];

/** Minimaler SolveModeService-Ersatz: merkt sich die Wahl je Bereich und zählt die Abfragen.
 *  `antwort` = was der (echte) Dialog liefern würde; `dialogCalls` zählt, wie oft tatsächlich
 *  gefragt worden wäre (der echte Service fragt nur beim ersten Mal je Bereich). */
function makeSolveMode(antwort: 'training' | 'easy' = 'training', prefsViz = 3): any {
  const gemerkt: Record<string, string> = {};
  const stub: any = { gemerkt, dialogCalls: 0 };
  Object.assign(stub, {
    ensure: jasmine.createSpy('ensure').and.callFake((scope: string) => {
      if (!gemerkt[scope]) { stub.dialogCalls++; gemerkt[scope] = antwort; }
      return sub(gemerkt[scope]);
    }),
    get: (scope: string) => gemerkt[scope] ?? null,
    set: jasmine.createSpy('set').and.callFake((scope: string, mode: string) => { gemerkt[scope] = mode; }),
    levelFor: (mode: string) => (mode === 'easy' ? 0 : Math.max(1, prefsViz)),
    modeForLevel: (level: number) => (level > 0 ? 'training' : 'easy'),
  });
  return stub;
}

function makeComponent(params: Record<string, string> = {}, solveMode: any = makeSolveMode(), storageOverrides: any = {}): any {
  const prefs: any = {
    boardTheme: 'green', pieceSet: 'cburnett', themeMode: 'fixed', stockfishDepth: 12, visualization: 0,
    offPathWarnMoves: 3, enPassantForced: true,
    setVisualization(v: number) { this.visualization = v; },
  };
  const stockfish: any = { init: () => Promise.resolve(), getEval: () => Promise.resolve('') };
  const auth: any = { isLoggedIn: false };
  const puzzleService: any = {
    getRatingRange: () => ({ subscribe: () => {} }),
    getRandomBatch: jasmine.createSpy('getRandomBatch').and.callFake(() => sub(CHAIN.map(p => ({ ...p })))),
    recordAttempt: () => sub(null),
    recordAnonymousAttempt: () => sub(null),
    ensureSessionId: () => 'sess',
    getAllThemes: () => sub(['advancedPawn', 'backRankMate', 'endgame', 'fork', 'pin']),
  };
  const storage: any = {
    loadConfig: (c: any) => c,
    loadHighscore: () => 0,
    loadSessionHistory: () => [],
    loadTimedBests: () => [],
    saveTimedBests: () => {},
    loadOfflinePool: () => [],
    loadActiveGameLocal: () => null,
    saveActiveGameLocal: () => {},
    saveOfflinePool: () => {},
    saveChainSeed: () => {},
    loadChainSeed: () => '',
    saveConfig: () => {},
    saveProgressToServer: () => {},
    saveProgressImmediate: () => {},
    checkHighscore: (max: number, hs: number) => ({ highscore: Math.max(max, hs), isNew: max > hs }),
    recordSession: (hist: any[]) => hist,
    recordSessionToServer: () => sub(null),
    loadFromServer: () => ({ subscribe: () => {} }),   // async Merge: im Test no-op
    loadLiveElapsed: () => null,
    saveLiveElapsed: () => {},
    ...storageOverrides,
  };
  const router: any = { navigate: jasmine.createSpy('navigate') };
  const route: any = { snapshot: { queryParamMap: { get: (k: string) => params[k] ?? null } } };
  const dialog: any = {};
  const translate: any = { instant: (k: string) => k, currentLang: () => 'en' };
  const snackBar: any = { info: jasmine.createSpy('info') };
  const offlineQueue: any = { enqueue: jasmine.createSpy('enqueue'), sendBefore: (_u: string, load: () => void) => load(), has: () => false };
  const longSolve: any = { resolve: (s: number) => sub(s), leave: () => {} };
  const favorites: any = { contains: () => sub(false), add: () => sub(true), remove: () => sub(false), count: () => sub(0), list: () => sub([]) };
  // Echter Ketten-Service über DIESELBE puzzleService-Instanz → getRandomBatch-Spy + spätere
  // Neuzuweisungen (c.puzzleService.getRandomBatch = …) wirken durch den Service hindurch.
  const chainService = new EndlessChainService(puzzleService);
  const worksheets: any = { sendAndNotify: jasmine.createSpy('sendAndNotify') };
  const run = makeEndlessRunStore({ storage, puzzleService, auth, chainService });
  const c: any = runInInjectionContext(Injector.create({ providers: [] }), () => new EndlessPuzzleComponent(
    puzzleService, stockfish, auth, prefs, router, route, dialog, translate, snackBar, offlineQueue, longSolve, favorites, solveMode, worksheets, run
  ));
  c.location = { replaceState: jasmine.createSpy('replaceState') };
  return c;
}

/**
 * Rückblick am Ende eines Laufs (Nutzerwunsch 30.11.2026, 1.060.0): jedes Puzzle nochmal spielen (Übung, zählt nicht)
 * oder analysieren; der Rückweg führt wieder zum Rückblick — direkt nach dem Lauf über ?gameover=1, im Verlauf über
 * ?session=ID.
 */
describe('EndlessPuzzleComponent Rückblick', () => {
  afterEach(() => { sessionStorage.removeItem('rookhub_endless_gameover'); });

  it('„Nochmal spielen“ öffnet das Puzzle als Übung in der Spielweise des Laufs und sichert den Rückblick', () => {
    const c = makeComponent();
    c.state = 'GAME_OVER';
    c.visualizationMode = 2;
    c.run.recorder.puzzles = [{ puzzleNumber: 1, puzzleId: 77, lichessId: 'a', rating: 1500, solved: false, startedAt: 0, endedAt: 0 }];
    c.run.lastSessionId.set(41);

    c.replayReviewPuzzle(77);

    expect(c.router.navigate).toHaveBeenCalledWith(['/puzzles', 77], {
      queryParams: { practice: 1, single: 1, visualmode: 2, from: '/puzzles/endless?gameover=1' },
    });
    expect(c.location.replaceState).toHaveBeenCalledWith('/puzzles/endless?gameover=1');
    const snap = EndlessSessionRecorder.takeGameOverSnapshot()!;
    expect(snap.currentSessionPuzzles!.map(p => p.puzzleId)).toEqual([77]);
    expect(snap.lastSessionId).toBe(41);   // zweiter Absprung verliert „Archivieren“ nicht mehr
  });

  // „Fehler nachspielen“ (1.081.0): alle Fehler als Übungsrunde, Puzzles aus der Kette abgelegt (offline spielbar).
  it('„Fehler nachspielen“ öffnet die Übungsrunde mit allen Fehlern und legt die Puzzles ab', () => {
    const c = makeComponent();
    c.state = 'GAME_OVER';
    c.visualizationMode = 1;
    c.run.chain = [{ ...PUZZLE, id: 77 }, { ...PUZZLE, id: 78 }, { ...PUZZLE, id: 79 }];
    c.run.recorder.puzzles = [
      { puzzleNumber: 1, puzzleId: 77, lichessId: 'a', rating: 1500, solved: false, startedAt: 0, endedAt: 0 },
      { puzzleNumber: 2, puzzleId: 78, lichessId: 'b', rating: 1550, solved: true, startedAt: 0, endedAt: 0 },
      { puzzleNumber: 3, puzzleId: 79, lichessId: 'c', rating: 1600, solved: false, startedAt: 0, endedAt: 0 }];

    c.replayMistakes([77, 79]);

    expect(c.router.navigate).toHaveBeenCalledWith(['/puzzles', 77], {
      queryParams: { practice: 1, single: 1, queue: '77,79', visualmode: 1, from: '/puzzles/endless?gameover=1' },
    });
    expect(stashedPracticePuzzle(79)!.id).toBe(79);
    expect(stashedPracticePuzzle(78)).toBeNull();
    sessionStorage.removeItem('rookhub_practice_puzzles');
  });

  it('offenes Puzzle am Laufende steht hinten im Rückblick und zählt für „Fehler nachspielen“ (1.086.0)', () => {
    const c = makeComponent();
    c.state = 'GAME_OVER';
    c.run.timeUp.set(true);
    c.run.recorder.puzzles = [{ puzzleNumber: 1, puzzleId: 77, lichessId: 'a', rating: 1500, solved: true, startedAt: 0, endedAt: 0 }];
    expect(endlessMistakeIds(c.resultPuzzles)).toEqual([]);
    c.run.recorder.unfinished = { puzzleNumber: 2, puzzleId: 80, lichessId: 'o', rating: 1550, solved: false, startedAt: 0, endedAt: 0 };
    expect(c.resultPuzzles[1]).toEqual(jasmine.objectContaining({ puzzleNumber: 2, puzzleId: 80, unfinished: true }));
    expect(endlessMistakeIds(c.resultPuzzles)).toEqual([80]);
  });

  it('im Verlauf führt der Rückweg zum Lauf (?session=ID), ohne Adresse umzuschreiben', () => {
    const c = makeComponent();
    c.run.historyView.set(true);
    c.run.lastSessionId.set(12);
    c.replayReviewPuzzle(5);
    expect(c.router.navigate.calls.mostRecent().args[1].queryParams.from).toBe('/puzzles/endless?session=12');
    expect(c.location.replaceState).not.toHaveBeenCalled();
  });

  it('„Analysieren“ lädt die Stellung und öffnet das Analysebrett aus Sicht des Lösers', () => {
    const c = makeComponent();
    c.run.historyView.set(true);
    c.run.lastSessionId.set(12);
    // Weiß am Zug in der FEN → der erste Zug ist der des Gegners, gelöst wird mit Schwarz.
    c.puzzleService.getById = jasmine.createSpy('getById').and.returnValue(sub({ ...PUZZLE, id: 5 }));

    c.analyzeReviewPuzzle(5);

    expect(c.puzzleService.getById).toHaveBeenCalledWith(5);
    const [path, extras] = c.router.navigate.calls.mostRecent().args;
    expect(path).toEqual(['/analysis']);
    expect(extras.queryParams).toEqual(jasmine.objectContaining({
      fen: PUZZLE.fen, moves: 'e2e4,e7e5,g1f3', orientation: 'black', from: '/puzzles/endless?session=12',
    }));
    expect(c.analyzingReviewId).toBeNull();
  });

  it('„Analysieren“ ohne Antwort: Hinweis, kein Absprung', () => {
    const c = makeComponent();
    c.snackbar.warn = jasmine.createSpy('warn');
    c.puzzleService.getById = () => throwError(() => new Error('weg'));
    c.analyzeReviewPuzzle(5);
    expect(c.router.navigate).not.toHaveBeenCalled();
    expect(c.snackbar.warn).toHaveBeenCalledWith('endless.gameOver.analyzeFailed');
    expect(c.analyzingReviewId).toBeNull();
  });

  it('Lauf endete mitten im Puzzle: es steht als „nicht beendet“ am Ende der Liste', () => {
    const c = makeComponent();
    c.run.recorder.puzzles = [{ puzzleNumber: 1, puzzleId: 1, lichessId: 'a', rating: 1500, solved: true, themes: 'fork',
      startedAt: 0, endedAt: 0 }];
    c.puzzle = { ...PUZZLE, id: 2, rating: 1550 };
    expect(c.resultPuzzles.length).toBe(1);   // kein offenes Puzzle festgehalten → nichts anhängen
    c.run.recorder.unfinished = { puzzleNumber: 2, puzzleId: 2, lichessId: 'b', rating: 1550, solved: false,
      startedAt: 0, endedAt: 0 };
    const list = c.resultPuzzles;
    expect(list.map((p: any) => [p.puzzleId, !!p.unfinished])).toEqual([[1, false], [2, true]]);
    expect(list[0].themes).toBe('fork');
    expect(c.resultPuzzles).toBe(list);   // gleiche Referenz, solange sich nichts ändert (OnPush-Kind)
  });

  it('nach der Rückkehr (?gameover=1) gilt die gesicherte Lauf-Id, wenn keine „pending“-Id mehr da ist', () => {
    const c = makeComponent();
    c.run.restoreGameOver({ solved: 3, lastSessionId: 41 }, undefined);
    expect(c.run.lastSessionId()).toBe(41);
    c.run.restoreGameOver({ solved: 3, lastSessionId: 41 }, 55);
    expect(c.run.lastSessionId()).toBe(55);
  });
});

describe('EndlessPuzzleComponent analyse', () => {
  it('analyzeCurrentPuzzle opens the current puzzle in the analysis board (give-up case)', () => {
    const c = makeComponent();
    c.puzzle = { ...PUZZLE };
    c.orientation = 'black';

    c.analyzeCurrentPuzzle();

    expect(c.router.navigate).toHaveBeenCalledWith(['/analysis'], {
      queryParams: {
        fen: PUZZLE.fen, moves: 'e2e4,e7e5,g1f3', orientation: 'black', from: '/puzzles/endless?resume=1',
        title: 'analysis.from.puzzle', sub: 'endless.config.title · analysis.from.rating',   // Titel fürs Analysebrett (2026-11-29)
      },
    });
  });

  it('reviewLastPuzzle opens the last solved puzzle (survives auto-advance)', () => {
    const c = makeComponent();
    // Zustand wie nach einem gelösten Puzzle (puzzleSolved merkt sich id/fen/moves/orientation):
    c.last.id = 7;
    c.last.fen = PUZZLE.fen;
    c.last.moves = PUZZLE.moves;
    c.last.orientation = 'white';

    c.reviewLastPuzzle();

    expect(c.router.navigate).toHaveBeenCalledWith(['/analysis'], {
      queryParams: {
        fen: PUZZLE.fen, moves: 'e2e4,e7e5,g1f3', orientation: 'white', from: '/puzzles/endless?resume=1',
        title: 'analysis.from.puzzle', sub: 'endless.config.title',
      },
    });
  });

  it('reviewLastPuzzle does nothing when no puzzle has been solved yet', () => {
    const c = makeComponent();
    c.last.id = null;
    c.last.fen = null;

    c.reviewLastPuzzle();

    expect(c.router.navigate).not.toHaveBeenCalled();
  });

  // Bug: nach Game-Over + „Nochmal spielen" konnte der beendete Run erneut fortgesetzt
  // werden, weil playAgain den in-memory activeGameState nicht löschte (nur der Storage
  // war genullt). Der Config-Screen zeigte dann wieder den Resume-Banner.
  it('playAgain clears the finished run so it cannot be resumed again', () => {
    const c = makeComponent();
    c.run.activeGameState.set({ lives: 1, solved: 5, level: 3, currentMinRating: 1800, maxRatingReached: 1800 });
    c.state = 'GAME_OVER';

    c.playAgain();

    expect(c.state).toBe('CONFIG');
    expect(c.run.activeGameState()).toBeNull();
  });
});

describe('EndlessPuzzleComponent deep-link params', () => {
  it('themes/tags param preselects the theme filter (OR, space-joined)', () => {
    const c = makeComponent({ themes: 'fork,pin' });
    c.ngOnInit();
    expect(c.config.themes).toBe('fork pin');
    expect(c.config.worstTags).toBeFalsy();
  });

  it('anarchy=max forces en passant + crazy board (applied at setup)', () => {
    const c = makeComponent({ anarchy: 'max' });
    c.ngOnInit();
    expect(c.anarchyForcedByUrl).toBeTrue();
    expect(c.themeMode).toBe('crazy');
    c.onSetupStart();                 // e.p.-Zwang wird beim Puzzle-Setup gesetzt
    expect(c.enPassantForced).toBeTrue();
  });

  it('anarchy=max+1 additionally sets square crazy-piece mode', () => {
    const c = makeComponent({ anarchy: 'max+1' });
    c.ngOnInit();
    expect(c.anarchyForcedByUrl).toBeTrue();
    expect(c.crazyPieceMode).toBe('square');
    c.onSetupStart();
    expect(c.enPassantForced).toBeTrue();
  });

  it('elo param sets the start rating', () => {
    const c = makeComponent({ elo: '1500' });
    c.ngOnInit();
    expect(c.config.startElo).toBe(1500);
  });

  it('start=1 requests autostart, and maybeAutoStart begins the game from CONFIG', () => {
    const c = makeComponent({ start: '1' });
    c.ngOnInit();
    const spy = spyOn(c, 'startGame');
    c.maybeAutoStart();
    expect(spy).toHaveBeenCalled();
  });

  it('no start param → maybeAutoStart does nothing', () => {
    const c = makeComponent();
    c.ngOnInit();
    const spy = spyOn(c, 'startGame');
    c.maybeAutoStart();
    expect(spy).not.toHaveBeenCalled();
  });
});

/** Server-Abgleich, dessen Antwort der Test selbst auslöst — wie im Browser trifft sie erst NACH ngOnInit ein. */
function delayedServerSync(): { overrides: any; respond: () => void } {
  let cb: ((d: any) => void) | null = null;
  const data = { progress: { startElo: 900, themes: 'endgame', stockfishDepth: 12, highscore: 1800, updatedAt: '' }, sessions: [] };
  const overrides: any = {
    loadFromServer: () => ({ subscribe: (h: any) => { cb = h; return { unsubscribe() {} }; } }),
    // „Server wins" für die Server-Felder, lokale Felder bleiben (wie EndlessStorageService.mergeServerData).
    mergeServerData: jasmine.createSpy('mergeServerData').and.callFake((local: any, hs: number, hist: any[], d: any) => ({
      config: { ...local, startElo: d.progress.startElo, themes: d.progress.themes, stockfishDepth: d.progress.stockfishDepth },
      highscore: Math.max(hs, d.progress.highscore),
      history: hist,
    })),
  };
  return { overrides, respond: () => cb!(data) };
}

describe('EndlessPuzzleComponent Server-Abgleich nach dem Start', () => {
  it('Deep-Link ?themes/?elo überlebt die später eintreffende Server-Antwort', () => {
    const sync = delayedServerSync();
    const c = makeComponent({ themes: 'fork', elo: '1500' }, makeSolveMode(), sync.overrides);
    c.ngOnInit();
    sync.respond();
    expect(c.config.themes).toBe('fork');
    expect(c.config.startElo).toBe(1500);
    expect(c.config.worstTags).toBeFalse();
    expect(c.config.stockfishDepth).toBe(12);   // nicht per Link gesetzt → Server-Stand
    expect(c.run.profile.highscore()).toBe(1800);
  });

  it('Abgleich-Basis ist der gespeicherte Stand, nicht die Link-Werte („schwächste Themen" bleibt gespeichert)', () => {
    const sync = delayedServerSync();
    const stored = { worstTags: true, themes: 'hangingPiece pin' };
    const c = makeComponent({ themes: 'fork' }, makeSolveMode(),
      { ...sync.overrides, loadConfig: (d: any) => ({ ...d, ...stored }) });
    c.ngOnInit();
    sync.respond();
    expect(c.run['storage'].mergeServerData.calls.mostRecent().args[0].worstTags).toBeTrue();
    expect(c.config.worstTags).toBeFalse();     // in diesem Aufruf gilt weiter der Link
    expect(c.config.themes).toBe('fork');
  });

  it('ein schon laufender Lauf behält seine Konfiguration, Highscore wird übernommen', () => {
    const sync = delayedServerSync();
    const c = makeComponent({}, makeSolveMode(), sync.overrides);
    c.ngOnInit();
    c.run.profile.config = { startElo: 1500, themes: 'fork', stockfishDepth: 20 };
    c.state = 'PLAYING';                        // z. B. ?start=1 mit schnellerer Rating-Range-Antwort
    sync.respond();
    expect(c.config.themes).toBe('fork');
    expect(c.config.stockfishDepth).toBe(20);
    expect(c.run.profile.highscore()).toBe(1800);
  });
});

describe('EndlessPuzzleComponent on-the-fly Tipps', () => {
  it('setupPuzzle setzt hintLevel zurück (Tipps gelten pro Zug)', () => {
    const c = makeComponent();
    spyOn(c as any, 'setupSolver');   // echten Solver (Stockfish/Brett) neutralisieren
    c.hintLevel = 2;
    (c as any).setupPuzzle({ ...PUZZLE });
    expect(c.hintLevel).toBe(0);
  });

  it('availableHints klassifiziert den AKTUELL erwarteten Zug on-the-fly', () => {
    const c = makeComponent();
    // Basis-chess = Grundstellung → solutionMoves[moveIndex]=e2e4 (ruhiger Bauernzug).
    (c as any).solutionMoves = ['e2e4', 'e7e5', 'g1f3'];
    (c as any).moveIndex = 0;
    expect(c.hasHints).toBeTrue();
    expect(c.availableHints.length).toBe(3);
    expect(c.availableHints[0]).toBe('puzzles.hints.t1Quiet');
  });

  it('showNextHint deckt die Tipps gestuft auf', () => {
    const c = makeComponent();
    (c as any).solutionMoves = ['e2e4', 'e7e5', 'g1f3'];
    (c as any).moveIndex = 0;

    expect(c.shownHints.length).toBe(0);
    c.showNextHint();
    expect(c.shownHints.length).toBe(1);
    c.showNextHint(); c.showNextHint();
    expect(c.shownHints.length).toBe(3);
    expect(c.canShowMoreHints).toBeFalse();
    c.showNextHint();   // über Maximum hinaus bleibt bei 3
    expect(c.shownHints.length).toBe(3);
  });

  it('ohne spielbaren erwarteten Zug gibt es keine Tipps', () => {
    const c = makeComponent();
    (c as any).solutionMoves = [];
    (c as any).moveIndex = 0;
    expect(c.hasHints).toBeFalse();
    expect(c.availableHints).toEqual([]);
  });

  it('toggleHintsFlag setzt das Flag und ruft den Service', () => {
    const c = makeComponent();
    c.snackbar.success = jasmine.createSpy('success');
    const spy = jasmine.createSpy('flag').and.returnValue(sub({ id: 9, hintsFlagged: true }));
    c.puzzleService.flagPuzzleHints = spy;
    c.puzzle = { id: 9, fen: 'x', moves: 'a', hintsFlagged: false };

    c.toggleHintsFlag();

    expect(spy).toHaveBeenCalledWith(9, true);
    expect(c.puzzle.hintsFlagged).toBeTrue();
    expect(c.flagSaving).toBeFalse();
  });
});

// Themen-Multiselect: umgezogen nach endless-config.component.spec.ts (Zerlegung Z19).

/** Tijdelijk navigator.onLine = false innerhalb von fn(). */
function withOffline(fn: () => void): void {
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => false });
  try { fn(); } finally { delete (navigator as any).onLine; }
}

describe('EndlessPuzzleComponent gauntlet (Kette)', () => {
  it('startGame generiert die Kette und lädt das erste Ketten-Puzzle', () => {
    const c = makeComponent();
    c.startGame();
    expect(c['puzzleService'].getRandomBatch).toHaveBeenCalled();
    expect(c.run.chain.length).toBe(3);
    expect(c.run.chainIndex()).toBe(0);
    expect(c.puzzle.id).toBe(100);   // chain[0]
    c.ngOnDestroy();
  });

  it('Verlassen, bevor die Kette da ist: kein Puzzle und keine Uhr mehr (K39)', () => {
    const c = makeComponent();
    let answer!: (chain: unknown[]) => void;
    c['puzzleService'].getRandomBatch = () => ({ subscribe: (h: any) => { answer = p => h.next(p); return { unsubscribe() {} }; } });
    c.startGame();
    c.ngOnDestroy();
    answer([{ ...PUZZLE, id: 100 }]);
    expect(c.puzzle).toBeNull();
    expect(c.run.timer.running).toBeFalse();
  });

  it('Lösen rückt eine Stelle in der Kette weiter', () => {
    const c = makeComponent();
    c.startGame();
    c.continueAfterSolve();
    expect(c.run.chainIndex()).toBe(1);
    expect(c.puzzle.id).toBe(101);   // chain[1]
    c.ngOnDestroy();
  });

  it('Ein Fehler kostet ein Leben UND rückt weiter (Gauntlet)', () => {
    const c = makeComponent();
    c.startGame();
    expect(c.run.lives()).toBe(3);
    c['loseLife']();                 // Fehler: Leben -1, Status FAILED
    expect(c.run.lives()).toBe(2);
    expect(c.state).toBe('FAILED');
    c.continueAfterWrong();          // weiter zum nächsten (höheren) Puzzle
    expect(c.run.chainIndex()).toBe(1);
    expect(c.puzzle.id).toBe(101);
    c.ngOnDestroy();
  });

  it('continueAfterWrong bei 0 Leben beendet das Spiel (Game Over)', () => {
    const c = makeComponent();
    c.startGame();
    c.run.lives.set(0);
    c.continueAfterWrong();
    expect(c.state).toBe('GAME_OVER');
    expect(c.run.chainIndex()).toBe(0);    // kein Weiterrücken mehr
    c.ngOnDestroy();
  });

  it('retry erlaubt auch beim letzten verlorenen Leben einen Neuversuch desselben Puzzles', () => {
    const c = makeComponent();
    c.startGame();
    c.run.lives.set(1);
    c['loseLife']();                 // letztes Leben weg → lives 0, Status FAILED
    expect(c.run.lives()).toBe(0);
    expect(c.state).toBe('FAILED');

    c.retry();                       // früher: no-op bei 0 Leben; jetzt: Puzzle erneut aufsetzen
    expect(c.state).not.toBe('FAILED');   // wieder spielbar (SETUP/AWAITING)
    expect(c.run.chainIndex()).toBe(0);    // kein Weiterrücken
    expect(c.puzzle.id).toBe(100);   // dasselbe Puzzle, an dem der Run scheiterte
    expect(c.run.lives()).toBe(0);         // Retry kostet kein weiteres Leben
    c.ngOnDestroy();
  });

  it('Lösen eines Retry bei 0 Leben belebt den Lauf NICHT (Game Over statt Weiterspielen mit 0 Herzen)', () => {
    const c = makeComponent();
    c.startGame();
    c.run.lives.set(1);
    c['loseLife']();                 // letztes Leben weg → lives 0, Status FAILED
    c.retry();                       // tödliches Puzzle erneut spielbar, lives bleibt 0
    expect(c.run.lives()).toBe(0);
    c.continueAfterSolve();          // Retry gelöst → „Weiter"
    expect(c.state).toBe('GAME_OVER');
    expect(c.run.chainIndex()).toBe(0);    // kein Weiterrücken trotz gelöstem Retry
    c.ngOnDestroy();
  });

  it('Kette offline durchgespielt → „You win"', () => {
    const c = makeComponent();
    c.run.chain = [{ ...CHAIN[0] }];
    c.run.chainIndex.set(1);                // hinter dem Kettenende
    withOffline(() => c['loadCurrent']());
    expect(c.state).toBe('WON');
    c.ngOnDestroy();
  });

  // Gerät gilt als online, der Server antwortet aber nicht (Funkloch, VPN, Server weg): früher
  // brach der Start mit „keine neuen Puzzles" ab, obwohl die Kette vorab geladen im Speicher lag.
  it('Server nicht erreichbar beim Start → Lauf startet aus der vorab geladenen Kette', () => {
    const c = makeComponent();
    c.run.offlinePool = CHAIN.map(p => ({ ...p }));
    c['puzzleService'].getRandomBatch = jasmine.createSpy('getRandomBatch')
      .and.returnValue(throwError(() => new Error('server down')));
    c.startGame();
    expect(c.run.chain.length).toBe(3);
    expect(c.puzzle.id).toBe(100);
    expect(c.state).not.toBe('CONFIG');
    expect(c['snackbar'].info).not.toHaveBeenCalledWith('endless.loadFailed', jasmine.anything());
    c.ngOnDestroy();
  });

  it('Server nicht erreichbar beim Start und KEINE vorab geladene Kette → ehrlicher Abbruch', () => {
    const c = makeComponent();
    c.run.offlinePool = [];
    c['puzzleService'].getRandomBatch = jasmine.createSpy('getRandomBatch')
      .and.returnValue(throwError(() => new Error('server down')));
    c.startGame();
    expect(c.state).toBe('CONFIG');
    expect(c['snackbar'].info).toHaveBeenCalledWith('endless.loadFailed', jasmine.anything());
    c.ngOnDestroy();
  });

  it('Fortsetzen stellt bei passendem Seed das aktuelle Ketten-Puzzle wieder her', () => {
    const c = makeComponent();
    c.run['storage'].loadChainSeed = () => 'seed-xyz';
    c.run.offlinePool = CHAIN.map(p => ({ ...p }));
    c.run.activeGameState.set({ lives: 2, solved: 2, chainIndex: 2, seed: 'seed-xyz', maxRatingReached: 1100 });
    c.resumeGame();
    expect(c.run.chainIndex()).toBe(2);
    expect(c.puzzle.id).toBe(102);   // exakt dasselbe Puzzle wie vor dem Refresh
    c.ngOnDestroy();
  });

  it('startGame vergibt einen eindeutigen Seed und schreibt Seed + Ketten-IDs in den Session-Record', () => {
    const c = makeComponent();
    const sessions: any[] = [];
    c.run['storage'].recordSessionToServer = (s: any) => { sessions.push(s); return sub(null); };
    c.startGame();
    expect(c.run.seed).toBeTruthy();
    const seed = c.run.seed;
    // Lauf beenden (Game Over) → Session wird mit Seed + Ketten-IDs aufgezeichnet.
    c.run.lives.set(0);
    c.continueAfterWrong();
    expect(c.state).toBe('GAME_OVER');
    expect(sessions.length).toBe(1);
    expect(sessions[0].seed).toBe(seed);
    expect(sessions[0].chainPuzzleIds).toBe('100,101,102');   // geordnete Ketten-IDs
    c.ngOnDestroy();
  });
});

describe('EndlessPuzzleComponent Session-Aufzeichnung (Verlust-Schutz)', () => {
  function trackSessions(c: any): any[] {
    const sessions: any[] = [];
    c.run['storage'].recordSessionToServer = (s: any) => { sessions.push(s); return sub(null); };
    return sessions;
  }

  it('zeichnet einen beendeten Run auf, wenn der User die Seite verlässt BEVOR er „Weiter" klickt (Sicherheitsnetz)', () => {
    const c = makeComponent();
    const sessions = trackSessions(c);
    c.startGame();
    c.run.lives.set(1);
    c['loseLife']();                 // letztes Leben weg → lives 0, FAILED, kein „Weiter"
    expect(c.state).toBe('FAILED');
    expect(sessions.length).toBe(0);   // wartet normalerweise auf den Continue-Klick (endGame)
    c.ngOnDestroy();                   // User wechselt z.B. zur History → Sicherheitsnetz greift
    expect(sessions.length).toBe(1);
  });

  it('postet NICHT doppelt, wenn der Run schon via „Weiter" (endGame) aufgezeichnet wurde', () => {
    const c = makeComponent();
    const sessions = trackSessions(c);
    c.startGame();
    c.run.lives.set(0);
    c.continueAfterWrong();          // endGame → 1 Aufzeichnung
    expect(sessions.length).toBe(1);
    c.ngOnDestroy();                 // Verlassen darf KEINEN zweiten Post auslösen
    expect(sessions.length).toBe(1);
  });

  it('zeichnet nichts auf, wenn nur ein Lauf aus der History angesehen wird', () => {
    const c = makeComponent();
    const sessions = trackSessions(c);
    c.run.historyView.set(true);
    c.run.lives.set(0);                     // History-Detail zeigt einen abgeschlossenen (0-Leben-)Lauf
    c.ngOnDestroy();
    expect(sessions.length).toBe(0);
  });

  it('das pagehide-Handler rettet einen noch nicht aufgezeichneten beendeten Lauf ebenfalls (genau einmal)', () => {
    const c = makeComponent();
    const sessions = trackSessions(c);
    c.startGame();
    c.run.lives.set(1);
    c['loseLife']();
    c.onPageHide();
    expect(sessions.length).toBe(1);
    c.ngOnDestroy();                 // kein zweiter Post nach pagehide
    expect(sessions.length).toBe(1);
  });

  it('ein noch laufender Run (Leben übrig) wird beim Verlassen NICHT als beendet aufgezeichnet', () => {
    const c = makeComponent();
    const sessions = trackSessions(c);
    c.startGame();                   // lives = 3
    c.ngOnDestroy();
    expect(sessions.length).toBe(0);
  });
});

/**
 * F2-001: Der Server speichert die Puzzle-Liste als Detail des Laufs (History, „Level" = ihre Länge).
 * Vorher schickte recordSession nur Puzzles mit startedAt > 0 — nach jedem Fortsetzen (Neuladen,
 * Analyse-Rückkehr mit ?resume=1, anderes Gerät) fielen alle vorher gespielten dauerhaft weg.
 */
describe('EndlessPuzzleComponent gespeicherter Lauf nach dem Fortsetzen', () => {
  const OLD_ATTEMPTS = [
    { puzzleNumber: 1, puzzleId: 100, lichessId: 'a', rating: 700, solved: true, startedAt: 1000, endedAt: 2000 },
    { puzzleNumber: 2, puzzleId: 101, lichessId: 'b', rating: 900, solved: true },   // Spielstand aus älterem Build: ohne Zeiten
  ];

  function trackRecords(c: any): { session: any; puzzles: any[] }[] {
    const calls: { session: any; puzzles: any[] }[] = [];
    c.run['storage'].recordSessionToServer = (session: any, puzzles: any[] = []) => { calls.push({ session, puzzles }); return sub(null); };
    return calls;
  }

  it('schickt beim Lauf-Ende ALLE Puzzles mit, auch die vor dem Fortsetzen gespielten', () => {
    const c = makeComponent();
    const calls = trackRecords(c);
    c.run['storage'].loadChainSeed = () => 'seed-xyz';
    c.run.offlinePool = CHAIN.map(p => ({ ...p }));
    c.run.activeGameState.set({ lives: 1, solved: 2, chainIndex: 2, seed: 'seed-xyz', maxRatingReached: 1100,
      puzzleAttempts: OLD_ATTEMPTS.map(p => ({ ...p })) });

    c.resumeGame();
    expect(c.puzzle.id).toBe(102);
    c['loseLife']();                 // Puzzle 3 verloren → 0 Leben
    c.continueAfterWrong();          // endGame → Lauf wird aufgezeichnet

    expect(calls.length).toBe(1);
    const puzzles = calls[0].puzzles;
    expect(puzzles.map((p: any) => p.puzzleId)).toEqual([100, 101, 102]);
    expect(puzzles[0].startedAt).toBe(1000);            // Zeit aus dem Spielstand bleibt erhalten
    expect(puzzles[1].startedAt).toBe(0);               // unbekannt → Server speichert, loggt aber nicht
    expect(puzzles[2].startedAt).toBeGreaterThan(0);
    c.ngOnDestroy();
  });

  it('der Spielstand trägt Start-/Endzeit je Puzzle mit', () => {
    const c = makeComponent();
    const states: any[] = [];
    c.run['storage'].saveActiveGameLocal = (g: any) => states.push(g);
    c.startGame();

    c['loseLife']();                 // Fehler bei 3 Leben → Spielstand wird gesichert

    const last = states.filter(Boolean).pop();
    expect(last.puzzleAttempts.length).toBe(1);
    expect(last.puzzleAttempts[0].startedAt).toBeGreaterThan(0);
    expect(last.puzzleAttempts[0].endedAt).toBeGreaterThan(0);
    c.ngOnDestroy();
  });

  it('Archivieren eines offenen Laufs nimmt dessen Puzzles in den gespeicherten Lauf mit', () => {
    const c = makeComponent();
    const calls = trackRecords(c);
    c.run.activeGameState.set({ lives: 2, solved: 2, chainIndex: 2, seed: 'seed-xyz', maxRatingReached: 1100,
      puzzleAttempts: OLD_ATTEMPTS.map(p => ({ ...p })) });

    c.archiveAndStartNew();

    expect(calls.length).toBe(1);
    expect(calls[0].puzzles.map((p: any) => p.puzzleId)).toEqual([100, 101]);
    c.ngOnDestroy();
  });
});

/**
 * F2-002: Das Ergebnis (gelöst, Fehler, Zurücksetzen) wurde gespeichert, BEVOR die Kette weiterrückte —
 * ein Neuladen, „Letztes Puzzle ansehen" oder „Analysieren" im SOLVED-Zustand (Rückkehr mit ?resume=1)
 * spielte dasselbe Puzzle erneut: doppelt gezählt bzw. ein zweites Leben am selben Puzzle.
 */
describe('EndlessPuzzleComponent Fortsetzen nach einem Ergebnis', () => {
  /** Spielt mit einer frischen Instanz einen Lauf an und liefert die gesicherten Spielstände. */
  function started(): { c: any; states: any[] } {
    const c = makeComponent();
    const states: any[] = [];
    c.run['storage'].saveActiveGameLocal = (g: any) => states.push(g);
    c.startGame();                   // Kette 100/101/102, Puzzle 100
    return { c, states };
  }

  /** Neue Instanz wie nach Neuladen bzw. ?resume=1, mit dem zuletzt gesicherten Spielstand. */
  function resumed(state: any, live: any = null): any {
    const d = makeComponent();
    d.run['storage'].loadChainSeed = () => state.seed;
    d.run['storage'].loadLiveElapsed = () => live;
    d.run.offlinePool = CHAIN.map(p => ({ ...p }));
    d.run.activeGameState.set(state);
    d.resumeGame();
    return d;
  }

  afterEach(() => sessionStorage.removeItem('rookhub_last_solved_endless'));

  it('gelöst → Fortsetzen lädt das NÄCHSTE Puzzle, gelöst zählt nicht doppelt', () => {
    const { c, states } = started();
    c['puzzleSolved'](false);
    const state = states.filter(Boolean).pop();
    c.ngOnDestroy();

    expect(state.chainIndex).toBe(1);
    expect(state.solved).toBe(1);
    const d = resumed(state);
    expect(d.run.chainIndex()).toBe(1);
    expect(d.puzzle.id).toBe(101);
    expect(d.run.solved()).toBe(1);
    d.ngOnDestroy();
  });

  it('Fehler → Fortsetzen lädt das nächste Puzzle (kein zweites Leben am selben Puzzle)', () => {
    const { c, states } = started();
    c['loseLife']();
    const state = states.filter(Boolean).pop();
    c.ngOnDestroy();

    const d = resumed(state);
    expect(d.run.chainIndex()).toBe(1);
    expect(d.puzzle.id).toBe(101);
    expect(d.run.lives()).toBe(2);
    d.ngOnDestroy();
  });

  it('Zurücksetzen (kostet ein Leben) → Fortsetzen lädt das nächste Puzzle', () => {
    const { c, states } = started();
    c.resetPuzzle();
    const state = states.filter(Boolean).pop();
    c.ngOnDestroy();

    expect(state.lives).toBe(2);
    expect(state.chainIndex).toBe(1);
  });

  it('ohne Ergebnis bleibt Fortsetzen beim aktuellen Puzzle', () => {
    const { c, states } = started();
    const state = states.filter(Boolean).pop();
    c.ngOnDestroy();

    expect(state.chainIndex).toBe(0);
    const d = resumed(state);
    expect(d.puzzle.id).toBe(100);
    d.ngOnDestroy();
  });

  it('Analyse nach einem Fehler: Rückkehr beim nächsten Puzzle, dessen Zeit bei 0 beginnt', () => {
    const { c, states } = started();
    const lives: any[] = [];
    c.run['storage'].saveLiveElapsed = (e: any) => lives.push(e);
    c['loseLife']();
    c.run.timer.puzzleStopwatch.start(40);  // 40 s am gescheiterten Puzzle
    c.run.timer.puzzleStartTime = Date.now();
    c.analyzeCurrentPuzzle();
    c.ngOnDestroy();                 // sichert den Live-Zeitstand
    const state = states.filter(Boolean).pop();

    expect(state.chainIndex).toBe(1);                   // nicht 2: Zeiger rückte schon beim Fehler vor
    const d = resumed(state, lives[lives.length - 1]);
    expect(d.puzzle.id).toBe(101);
    expect(d.run.timer.resumePuzzleSeconds).toBe(0);           // die 40 s gehören zum alten Puzzle
    d.ngOnDestroy();
  });

  it('Ergebnis am letzten Puzzle der lokalen Kette: Fortsetzen verlängert sie statt neu zu würfeln', () => {
    const d = makeComponent();
    const pool = CHAIN.map(p => ({ ...p }));
    d.run['storage'].loadChainSeed = () => 'seed-xyz';
    d.run.offlinePool = pool;
    d.run.activeGameState.set({ lives: 2, solved: 3, chainIndex: 3, seed: 'seed-xyz', maxRatingReached: 1100 });
    d.resumeGame();
    expect(d.run.chain[0]).toBe(pool[0]);                // gespielte Kette bleibt (kein Neuaufbau ab 0)
    expect(d.run.chain.length).toBe(6);                  // um einen Block verlängert
    expect(d.run.chainIndex()).toBe(3);
    d.ngOnDestroy();
  });
});

describe('EndlessPuzzleComponent prefetch race (runGeneration)', () => {
  /** Steuerbares Observable: merkt sich den Handler, damit der Test next() später feuert. */
  function controllable() {
    let fire: (v: any) => void = () => {};
    const obs = { subscribe: (h: any) => { fire = (v: any) => (typeof h === 'function' ? h : h.next)(v); return { unsubscribe() {} }; } };
    return { obs, emit: (v: any) => fire(v) };
  }

  it('does NOT overwrite the pool once a run has started', () => {
    const c = makeComponent();
    c.run.profile.ensureWorstThemes = (cb: any) => cb();
    const ctrl = controllable();
    c.puzzleService.getRandomBatch = () => ctrl.obs;
    c.run.offlinePool = [];

    c.run.prefetchRun();        // merkt sich runGeneration
    c.run.runGeneration++;      // inzwischen ist ein Run gestartet
    ctrl.emit([{ id: 1 }]); // späte Prefetch-Antwort

    expect(c.run.offlinePool).toEqual([]);   // Pool des Runs bleibt unangetastet
  });

  it('fills the pool when no run started in the meantime', () => {
    const c = makeComponent();
    c.run.profile.ensureWorstThemes = (cb: any) => cb();
    const ctrl = controllable();
    c.puzzleService.getRandomBatch = () => ctrl.obs;
    c.run.offlinePool = [];

    c.run.prefetchRun();
    ctrl.emit([{ id: 9 }]);

    expect(c.run.offlinePool.length).toBe(1);
  });
});

describe('EndlessPuzzleComponent recordAttempt', () => {
  it('sends the used hint level (regression: endless dropped hintsUsed)', () => {
    const c = makeComponent();
    c.puzzle = { ...PUZZLE };
    c.maxHintLevel = 2;
    const spy = jasmine.createSpy('recordAnonymousAttempt').and.returnValue(sub(null));
    c.puzzleService.recordAnonymousAttempt = spy;

    c.recordAttempt(true, 12);   // anonym (auth.isLoggedIn=false) → recordAnonymousAttempt

    expect(spy).toHaveBeenCalled();
    // Signatur: (id, solved, timeSpentSeconds, moveLog?, viz, evalShown, vizShowCount, hintsUsed)
    expect(spy.calls.mostRecent().args[7]).toBe(2);
  });
});

describe('EndlessPuzzleComponent Live-Zeitstand (Refresh mitten im Puzzle)', () => {
  it('onSolvingBegins setzt eine fortzusetzende Puzzle-Zeit genau einmal fort', () => {
    const c = makeComponent();
    (c as any).run.timer.resumePuzzleSeconds = 12;
    (c as any).onSolvingBegins();
    expect(c.elapsedSeconds).toBe(12);          // Zwischenzeit fortgesetzt
    (c as any).onSolvingBegins();
    expect(c.elapsedSeconds).toBe(0);           // konsumiert → nächstes Puzzle startet bei 0
    c.ngOnDestroy();
  });

  it('resumeGame übernimmt den Live-Stand desselben Laufs (Session-Maximum + Puzzle-Zeit)', () => {
    const c = makeComponent();
    spyOn(c as any, 'loadCurrent');             // Kettenaufbau hier irrelevant
    c.run['storage'].loadChainSeed = () => 'seed-xyz';
    c.run.offlinePool = CHAIN.map((p: any) => ({ ...p }));
    c.run['storage'].loadLiveElapsed = () => ({ seed: 'seed-xyz', chainIndex: 2, session: 95, puzzle: 12 });
    c.run.activeGameState.set({ lives: 2, solved: 2, chainIndex: 2, seed: 'seed-xyz', sessionSeconds: 80, maxRatingReached: 1100 });
    c.resumeGame();
    expect(c.run.sessionSeconds()).toBe(95);                    // Live-Stand (jünger) schlägt Sync-Punkt (80)
    expect((c as any).run.timer.resumePuzzleSeconds).toBe(12);      // gleiches Puzzle → Zwischenzeit wird fortgesetzt
    c.ngOnDestroy();
  });

  it('Live-Stand eines anderen Laufs (Seed) wird ignoriert', () => {
    const c = makeComponent();
    spyOn(c as any, 'loadCurrent');
    c.run['storage'].loadChainSeed = () => 'seed-xyz';
    c.run.offlinePool = CHAIN.map((p: any) => ({ ...p }));
    c.run['storage'].loadLiveElapsed = () => ({ seed: 'anderer-lauf', chainIndex: 2, session: 999, puzzle: 50 });
    c.run.activeGameState.set({ lives: 2, solved: 2, chainIndex: 2, seed: 'seed-xyz', sessionSeconds: 80, maxRatingReached: 1100 });
    c.resumeGame();
    expect(c.run.sessionSeconds()).toBe(80);
    expect((c as any).run.timer.resumePuzzleSeconds).toBe(0);
    c.ngOnDestroy();
  });

  it('bei anderer Ketten-Position wird nur die Session-Zeit angehoben, nicht die Puzzle-Zeit', () => {
    const c = makeComponent();
    spyOn(c as any, 'loadCurrent');
    c.run['storage'].loadChainSeed = () => 'seed-xyz';
    c.run.offlinePool = CHAIN.map((p: any) => ({ ...p }));
    c.run['storage'].loadLiveElapsed = () => ({ seed: 'seed-xyz', chainIndex: 1, session: 95, puzzle: 12 });
    c.run.activeGameState.set({ lives: 2, solved: 2, chainIndex: 2, seed: 'seed-xyz', sessionSeconds: 80, maxRatingReached: 1100 });
    c.resumeGame();
    expect(c.run.sessionSeconds()).toBe(95);
    expect((c as any).run.timer.resumePuzzleSeconds).toBe(0);       // anderes Puzzle → nicht fortsetzen
    c.ngOnDestroy();
  });

  it('der Sekunden-Tick persistiert den Live-Stand über den Storage', () => {
    const c = makeComponent();
    const saved: any[] = [];
    c.run['storage'].saveLiveElapsed = (e: any) => saved.push(e);
    (c as any).run.seed = 'seed-abc';
    (c as any).run.chainIndex.set(3);
    c.run.sessionSeconds.set(41);
    (c as any).run.saveLiveElapsedNow();
    expect(saved.length).toBe(1);
    expect(saved[0].seed).toBe('seed-abc');
    expect(saved[0].chainIndex).toBe(3);
    expect(saved[0].session).toBe(41);
    (c as any).run.seed = '';
    (c as any).run.saveLiveElapsedNow();                      // ohne Lauf-Seed wird nichts geschrieben
    expect(saved.length).toBe(1);
  });
});


/**
 * Spielweise (Training/Einfach) im Bereich „Endless": Ein LAUF ist die Einheit — gefragt wird beim
 * Start/Fortsetzen eines Laufs (und nur beim ersten Mal), nicht bei jedem Puzzle darin. Bei fester
 * Ansicht aus dem Link (?visualmode=) wird gar nicht gefragt.
 */
describe('EndlessPuzzleComponent Spielweise', () => {
  it('fragt beim ersten Lauf-Start mit dem Bereich „endless"', () => {
    const sm = makeSolveMode('training');
    const c = makeComponent({}, sm);

    c.startGame();

    expect(sm.ensure).toHaveBeenCalled();
    expect(sm.ensure.calls.mostRecent().args[0]).toBe('endless');
    expect(sm.ensure.calls.mostRecent().args[1].scopeLabel).toBe('solveMode.scope.endless');
    expect(sm.dialogCalls).toBe(1);
    c.ngOnDestroy();
  });

  it('fragt beim zweiten Lauf NICHT mehr (gemerkte Wahl)', () => {
    const sm = makeSolveMode('easy');
    const c = makeComponent({}, sm);

    c.startGame();
    c.startGame();

    expect(sm.dialogCalls).toBe(1);
    expect(c.solveModeChoice).toBe('easy');
    c.ngOnDestroy();
  });

  it('wendet die Stufe der gewählten Spielweise an (einfach = 0, Training = eingestellte Stufe)', () => {
    const einfach = makeComponent({}, makeSolveMode('easy', 3));
    einfach.startGame();
    expect(einfach.visualizationMode).toBe(0);
    einfach.ngOnDestroy();

    const training = makeComponent({}, makeSolveMode('training', 3));
    training.startGame();
    expect(training.visualizationMode).toBe(3);
    training.ngOnDestroy();
  });

  it('fragt NICHT bei fester Ansicht aus dem Link (?visualmode=)', () => {
    const sm = makeSolveMode('easy');
    const c = makeComponent({ visualmode: '2' }, sm);
    c.ngOnInit();

    c.startGame();

    expect(sm.ensure).not.toHaveBeenCalled();
    expect(c.solveModeChoice).toBeNull();
    expect(c.visualizationMode).toBe(2);   // Stufe aus der URL bleibt
    c.ngOnDestroy();
  });

  it('Umschalten merkt die neue Spielweise, wirkt aber erst beim nächsten Puzzle', () => {
    const sm = makeSolveMode('training', 3);
    const c = makeComponent({}, sm);
    c.startGame();
    expect(c.visualizationMode).toBe(3);

    c.toggleSolveMode();

    expect(c.solveModeChoice).toBe('easy');
    expect(sm.set).toHaveBeenCalledWith('endless', 'easy');
    expect(c.snackbar.info).toHaveBeenCalledWith('solveMode.switchedEasy', { duration: 3000 });
    expect(c.visualizationMode).toBe(3);   // laufender Versuch behält seine Regeln

    c.loadCurrent();
    expect(c.visualizationMode).toBe(0);   // erst das nächste Puzzle spielt einfach
    c.ngOnDestroy();
  });

  it('direkte Stufenwahl zieht die gemerkte Spielweise mit', () => {
    const sm = makeSolveMode('training', 3);
    const c = makeComponent({}, sm);

    c.setVisualizationLevel(0);
    expect(sm.set).toHaveBeenCalledWith('endless', 'easy');
    expect(c.solveModeChoice).toBe('easy');

    c.setVisualizationLevel(2);
    expect(sm.set).toHaveBeenCalledWith('endless', 'training');
    expect(c.solveModeChoice).toBe('training');
    c.ngOnDestroy();
  });
});

/** Einstellungsdialog-Doppel: `open()` liefert sofort das Ergebnis (Brett/Figuren geändert, Rest wie vorher). */
function stubSettingsDialog(c: any, overrides: Record<string, unknown> = {}): void {
  const p: any = c.prefs;
  Object.assign(p, {
    setBoardTheme: (t: string) => { p.boardTheme = t; }, setPieceSet: (s: string) => { p.pieceSet = s; },
    setThemeMode: (m: string) => { p.themeMode = m; }, setVizArrow: () => {},
    setOffPathWarnMoves: () => {}, setEnPassantForced: (v: boolean) => { p.enPassantForced = v; },
  });
  const result = {
    boardTheme: 'blue', pieceSet: 'alpha', themeMode: c.themeMode, visualizationMode: c.visualizationMode,
    vizArrowEnabled: c.vizArrowEnabled, enPassantForced: true, ...overrides,
  };
  c.dialog.open = () => ({ afterClosed: () => ({ subscribe: (h: any) => h(result) }) });
}

// Codereview F2-009: Speichern im Einstellungsdialog setzte das laufende Puzzle neu auf, auch wenn nur
// Brett/Figuren wechselten; die e.p.-Zeile überschrieb den Link-Zwang (?anarchy=max).
describe('EndlessPuzzleComponent Einstellungen speichern (F2-009)', () => {
  it('nur Brett/Figuren geändert: der laufende Versuch bleibt stehen', () => {
    const c = makeComponent();
    c.puzzle = { ...PUZZLE };
    c.state = 'AWAITING_USER_MOVE';
    spyOn(c as any, 'setupPuzzle');
    stubSettingsDialog(c);

    c.openSettingsDialog();

    expect((c as any).setupPuzzle).not.toHaveBeenCalled();
    expect(c.boardTheme).toBe('blue');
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
  });

  it('?anarchy=max erzwingt e.p. weiter, auch wenn es in den Einstellungen aus ist', () => {
    const c = makeComponent();
    (c as any).anarchyForcedByUrl = true;      // wie nach ngOnInit mit ?anarchy=max
    c.enPassantForced = true;                  // wie nach onSetupStart
    stubSettingsDialog(c, { enPassantForced: false });

    c.openSettingsDialog();

    expect(c.enPassantForced).toBeTrue();
  });
});

// Codereview F2-011: Der Tiefen-Regler im Spielbildschirm rief saveConfig, und das schickte immer
// activeGameState=null — der Server löschte den offenen Lauf (geräteübergreifendes Fortsetzen weg),
// der Debounce verdrängte sogar einen gerade geplanten Spielstand.
describe('EndlessPuzzleComponent Tiefen-Regler im Lauf (F2-011)', () => {
  const GAME = { lives: 2, solved: 6, level: 6, chainIndex: 6, seed: 's' };

  it('schickt während des Laufs den gesicherten Spielstand mit statt null', () => {
    const c = makeComponent();
    c.state = 'AWAITING_USER_MOVE';
    c.run.lives.set(2);
    c.run['storage'].loadActiveGameLocal = () => ({ ...GAME });
    const save = spyOn(c.run['storage'], 'saveProgressToServer');

    c.config.stockfishDepth = 20;
    c.onDepthChange();

    expect(save).toHaveBeenCalledTimes(1);
    expect(save.calls.mostRecent().args[2]).toEqual(GAME);
  });

  it('außerhalb eines Laufs bleibt es bei null (startGame räumt so den alten Lauf ab)', () => {
    const c = makeComponent();
    c.state = 'CONFIG';
    c.run['storage'].loadActiveGameLocal = () => ({ ...GAME });
    const save = spyOn(c.run['storage'], 'saveProgressToServer');

    c.onDepthChange();

    expect(save.calls.mostRecent().args[2]).toBeNull();
  });

  it('nach Fortsetzen mit neuerem Server-Stand schickt der Regler den Server-Stand, nicht den alten lokalen', () => {
    // Gerät A hat lokal noch chainIndex 3, Gerät B hat den Lauf bis 10 weitergespielt (Server-Stand).
    let local: any = { lives: 3, solved: 3, level: 3, chainIndex: 3, seed: 'S' };
    const c = makeComponent({}, makeSolveMode(), {
      loadActiveGameLocal: () => (local ? { ...local } : null),
      saveActiveGameLocal: (s: any) => { local = s ? { ...s } : null; },
      loadChainSeed: () => 'S',
    });
    c.run.offlinePool = Array.from({ length: 30 }, (_, i) => ({
      id: 200 + i, lichessId: 'p' + i, fen: PUZZLE.fen, moves: PUZZLE.moves, rating: 700 + i * 10,
    }));
    c.run.activeGameState.set({ lives: 1, solved: 9, level: 10, chainIndex: 10, seed: 'S', maxRatingReached: 1100 });
    const save = spyOn(c.run['storage'], 'saveProgressToServer');

    c.resumeGame();
    expect(c.run.chainIndex()).toBe(10);
    c.onDepthChange();

    const sent: any = save.calls.mostRecent().args[2];
    expect(sent.chainIndex).toBe(10);
    expect(sent.lives).toBe(1);
    c.ngOnDestroy();
  });
});

// Codereview F2-013: Phasenanzeige und Hilfe stammten aus einem älteren linearen Modell — „Phase 3 (Schritt 20)"
// und „Phase 1 (Puzzle 1–5)", während die Kette bis Puzzle 10/25 log-förmig und danach um 15 stieg.
describe('EndlessPuzzleComponent Phasenanzeige (F2-013)', () => {
  /** Kein Erst-Lauf (eine Session in der Historie) → adaptive Kurve; translate gibt die Parameter mit aus. */
  function adaptive(): any {
    const c = makeComponent();
    c.run.profile.sessionHistory.set([{ timestamp: 1, config: { ...c.config }, totalSolved: 5, maxRating: 1200, durationSeconds: 60, mistakeAtRatings: [1000] }]);
    c.translate.instant = (k: string, p?: object) => (p ? `${k} ${JSON.stringify(p)}` : k);
    return c;
  }
  const label = (phase: number, step: number) => `endless.game.phaseLabel ${JSON.stringify({ phase, step })}`;
  const stepAt = (c: any, i: number) => {
    const s = c.config.startElo, t1 = c.fasttrack.avgFirst, t2 = c.fasttrack.avgSecond;
    return chainRatingAt(i + 1, s, t1, t2) - chainRatingAt(i, s, t1, t2);
  };

  it('nennt ab Phase 3 den echten Schritt der Kette (CHAIN_FLAT_STEP, nicht 20)', () => {
    const c = adaptive();
    c.run.chainIndex.set(30);
    expect(c.currentPhaseLabel).toBe(label(3, CHAIN_FLAT_STEP));
  });

  it('Phase 1/2: Schritt = Anstieg der Kette zum nächsten Puzzle, Grenzen bei CHAIN_T1_INDEX/CHAIN_T2_INDEX', () => {
    const c = adaptive();
    for (const [i, phase] of [[0, 1], [CHAIN_T1_INDEX - 1, 1], [CHAIN_T1_INDEX, 2], [CHAIN_T2_INDEX - 1, 2], [CHAIN_T2_INDEX, 3]]) {
      c.run.chainIndex.set(i);
      expect(c.currentPhaseLabel).withContext(`chainIndex ${i}`).toBe(label(phase, stepAt(c, i)));
    }
    c.run.chainIndex.set(0);
    expect(stepAt(c, 0)).not.toBe(c.fasttrack.phase1Step);   // die alte „/5"-Anzeige lag daneben
  });

  it('Hilfe-Parameter decken sich mit den Phasengrenzen (1-basierte Puzzle-Nummern)', () => {
    const c = adaptive();
    expect(c.phaseHelp).toEqual({
      p1End: CHAIN_T1_INDEX, p2Start: CHAIN_T1_INDEX + 1, p2End: CHAIN_T2_INDEX,
      p3Start: CHAIN_T2_INDEX + 1, flatStep: CHAIN_FLAT_STEP, timedStep: 40,
    });
    c.run.chainIndex.set(c.phaseHelp.p1End - 1);      // letztes Puzzle von Phase 1 laut Hilfe
    expect(c.currentPhaseLabel).toContain('"phase":1');
    c.run.chainIndex.set(c.phaseHelp.p3Start - 1);    // erstes Puzzle von Phase 3 laut Hilfe
    expect(c.currentPhaseLabel).toContain('"phase":3');
  });

  it('die Hilfetexte (en) setzen genau diese Parameter ein, keine festen Zahlen mehr', async () => {
    let en: any = null;
    for (const url of ['/i18n/en.json', '/base/i18n/en.json']) {
      const res = await fetch(url);
      if (res.ok) { en = await res.json(); break; }
    }
    const help = en.endless.help;
    const params = (s: string) => [...s.matchAll(/\{\{(\w+)\}\}/g)].map(m => m[1]).sort();
    expect(params(help.fasttrackPhase1)).toEqual(['p1End']);
    expect(params(help.fasttrackPhase2)).toEqual(['p2End', 'p2Start']);
    expect(params(help.fasttrackPhase3)).toEqual(['flatStep', 'p3Start']);
  });
});

/**
 * Rendert die Endless-Seite (Template) mit ausgeblendeten Kindkomponenten; ngOnInit muss der Aufrufer stilllegen,
 * den Zustand setzt `setup`. Übersetzt ist nur endless.game.lives (für die Leben-Beschriftung).
 */
function renderEndless(setup: (c: any) => void, extra: { providers?: any[]; imports?: any[] } = {}): HTMLElement {
  const fake = makeComponent();   // liefert die Test-Doppel; gerendert wird eine eigene Instanz über TestBed
  TestBed.configureTestingModule({
    imports: [EndlessPuzzleComponent],
    providers: [
      provideTranslateService({ fallbackLang: 'en' }),
      { provide: PuzzleService, useValue: fake.puzzleService },
      { provide: StockfishService, useValue: { init: () => Promise.resolve(), getEval: () => Promise.resolve('') } },
      { provide: EndlessStorageService, useValue: fake.run['storage'] },
      { provide: AuthService, useValue: { isLoggedIn: false } },
      { provide: PreferencesService, useValue: fake.prefs },
      { provide: Router, useValue: { navigate: jasmine.createSpy('navigate'), url: '/puzzles/endless' } },
      { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: { get: () => null } } } },
      { provide: MatDialog, useValue: {} },
      { provide: OfflineService, useValue: { puzzleCount: 0, endlessRuns: 0 } },
      { provide: SnackbarService, useValue: { info: () => {} } },
      { provide: OfflineQueueService, useValue: { enqueue: () => {}, sendBefore: (_u: string, load: () => void) => load(), has: () => false } },
      { provide: LongSolveService, useValue: { resolve: (x: number) => sub(x), leave: () => {} } },
      { provide: FavoritesService, useValue: { contains: () => sub(false), add: () => sub(true), remove: () => sub(false), count: () => sub(0), list: () => sub([]) } },
      { provide: EndlessChainService, useValue: fake.run['chainService'] },
      { provide: SolveModeService, useValue: makeSolveMode() },
      { provide: WorksheetService, useValue: {} },
      ...(extra.providers ?? []),
    ],
  });
  TestBed.overrideComponent(EndlessPuzzleComponent, { set: { imports: [CommonModule, FormsModule, MatAutocompleteModule, TranslatePipe, ...CHILD_SCREENS, ...(extra.imports ?? [])], schemas: [NO_ERRORS_SCHEMA] } });
  // Die herausgezogenen Bildschirme (Z19) rendern mit — mit denselben ausgeblendeten Material-Bausteinen wie vorher.
  TestBed.overrideComponent(EndlessResultComponent, { set: { imports: [TranslatePipe, PuzzleThemePipe, ...(extra.imports ?? [])], schemas: [NO_ERRORS_SCHEMA] } });
  TestBed.overrideComponent(EndlessConfigComponent, { set: { imports: [CommonModule, FormsModule, MatAutocompleteModule, TranslatePipe, ...(extra.imports ?? [])], schemas: [NO_ERRORS_SCHEMA] } });
  const translate = TestBed.inject(TranslateService);
  translate.setTranslation('en', { endless: { game: { lives: '{{lives}} of {{max}} lives' } } });
  translate.use('en');
  const fixture = TestBed.createComponent(EndlessPuzzleComponent);
  lastFixture = fixture;
  setup(fixture.componentInstance);
  fixture.detectChanges();
  return fixture.nativeElement as HTMLElement;
}
/** Bildschirm-Komponenten, die der Container einbindet (Zerlegung Z19). */
const CHILD_SCREENS: any[] = [EndlessConfigComponent, EndlessResultComponent];
/** Fixture des letzten renderEndless-Aufrufs (für erneutes detectChanges nach einem Klick). */
let lastFixture: any = null;

// Codereview UX-047: „Auto: …" (Schwelle zurücksetzen) war ein <span (click)> ohne Tastaturzugang, und die drei
// Herzen (Leben) waren reine mat-icons (aria-hidden) ohne Textalternative. Gerendert (Template), Kinder ausgeblendet.
describe('EndlessPuzzleComponent a11y: Auto-Knopf und Leben (UX-047)', () => {
  beforeEach(() => spyOn(EndlessPuzzleComponent.prototype, 'ngOnInit'));   // nichts laden — den Zustand setzt der Test

  const render = renderEndless;

  it('„Auto: …" ist ein Knopf (per Tastatur erreichbar) und setzt die Schwelle zurück', () => {
    let c: any;
    const el = render(x => {
      c = x;
      c.showAdvanced = true;
      c.run.profile.sessionHistory.set([{}]);   // nicht der erste Lauf: der zeigt statt der Felder einen Satz
      Object.assign(c.fasttrack, { phase1Step: 50, avgFirst: 1200, autoFirst: 1000, avgSecond: 1500, autoSecond: 1500 });
    });
    const hints = el.querySelectorAll('.auto-hint');
    expect(hints.length).toBe(1);
    expect(hints[0].tagName).toBe('BUTTON');
    expect(hints[0].getAttribute('type')).toBe('button');
    const reset = spyOn(c, 'resetThreshold');
    (hints[0] as HTMLButtonElement).click();
    expect(reset).toHaveBeenCalledWith(1);
  });

  // UI-Sweep z1 (z1-rk-endless-leben): die Herzen tragen eine sichtbare Beschriftung (nicht nur aria-label).
  it('Startbildschirm: die Herzen sagen sichtbar, wie viele Leben es gibt', () => {
    const lives = render(() => {}).querySelector('.config-lives')!;
    expect(lives.getAttribute('role')).toBeNull();
    expect(lives.querySelector('.config-lives-label')?.textContent?.trim()).toBe('endless.config.livesHint');
  });

  it('Startbildschirm: Zahnrad in der Feineinstellungen-Zeile (UI-Sweep 10.10.)', () => {
    const el = render(() => {});
    const row = el.querySelector('.adv-row')!;
    expect(row.querySelector('.adv-toggle')).not.toBeNull();
    expect(row.querySelector('.settings-gear')).not.toBeNull();
    expect(el.querySelector('.settings-bar')).toBeNull();
  });

  it('im Lauf: die Herzen nennen die verbleibenden Leben', () => {
    const el = render(c => { c.state = 'AWAITING_USER_MOVE'; c.puzzle = { ...PUZZLE }; c.run.lives.set(2); });
    const hearts = el.querySelector('.qs-hearts')!;
    expect(hearts.getAttribute('role')).toBe('img');
    expect(hearts.getAttribute('aria-label')).toBe('2 of 3 lives');
  });
});

// Codereview UX-044: Das Konfig-Raster hatte am Desktop zwei Spalten — „Alle löschen" (nowrap) drückte die
// Schnellauswahl links auf ~100 px, die Chips brachen mitten im Wort um, das Raster ragte über den Kartenrand.
describe('EndlessPuzzleComponent Konfig-Raster am Desktop (UX-044)', () => {
  beforeEach(() => spyOn(EndlessPuzzleComponent.prototype, 'ngOnInit'));

  it('ist einspaltig: Schnellauswahl und Themenfeld stehen untereinander, Chips ohne Umbruch', () => {
    expect(window.innerWidth).withContext('Desktop-Viewport (karma --window-size)').toBeGreaterThan(768);
    const el = renderEndless(() => {});
    const fields = el.querySelector('.config-fields') as HTMLElement;
    expect(getComputedStyle(fields).gridTemplateColumns.trim().split(/\s+/).length).toBe(1);
    const presets = (el.querySelector('.theme-presets') as HTMLElement).getBoundingClientRect();
    const themes = (el.querySelector('.themes-row') as HTMLElement).getBoundingClientRect();
    expect(themes.top).toBeGreaterThanOrEqual(presets.bottom);
    expect(getComputedStyle(el.querySelector('.theme-preset-chip') as HTMLElement).whiteSpace).toBe('nowrap');
  });
});

// Codereview UX-010: Der Hilfe-Knopf war ein Symbol-Knopf ohne Namen, die Hilfe ein eigenes div-Overlay ohne
// role="dialog", ohne Fokusführung, und Esc schloss es nicht. Jetzt ein echter MatDialog aus dem Template.
describe('EndlessPuzzleComponent Hilfe als Dialog (UX-010)', () => {
  beforeEach(() => spyOn(EndlessPuzzleComponent.prototype, 'ngOnInit'));
  afterEach(() => TestBed.inject(MatDialog).closeAll());

  const renderWithDialog = () => renderEndless(() => {}, {
    providers: [MatDialog, provideNoopAnimations()],
    // appIconLabel setzt Tooltip + aria-label des Hilfe-Knopfs (DESIGN.md 7) — die Direktive muss mit rein.
    imports: [MatDialogModule, MatButtonModule, IconLabelDirective],
  });

  it('der Hilfe-Knopf hat einen Namen', () => {
    const btn = renderWithDialog().querySelector('.help-btn')!;
    expect(btn.getAttribute('aria-label')).toBe('endless.help.open');
    expect(btn.getAttribute('type')).toBe('button');
  });

  it('öffnet einen Dialog mit Rolle und Titel, holt den Fokus hinein, Esc schließt ihn', async () => {
    const el = renderWithDialog();
    (el.querySelector('.help-btn') as HTMLButtonElement).click();
    await new Promise(r => setTimeout(r));

    const dialog = document.querySelector('.cdk-overlay-container [role="dialog"]') as HTMLElement;
    expect(dialog).withContext('Dialog-Element im Overlay').not.toBeNull();
    expect(el.closest('[aria-hidden="true"]')).withContext('Seite dahinter für Screenreader ausgeblendet').not.toBeNull();
    const title = dialog.querySelector('h2')!;
    expect(title.textContent).toContain('endless.help.title');
    expect(dialog.getAttribute('aria-labelledby')).toBe(title.id);
    expect(dialog.querySelector('button[aria-label="common.close"]')).withContext('benannter Schließen-Knopf').not.toBeNull();
    expect(dialog.contains(document.activeElement)).withContext('Fokus liegt im Dialog').toBeTrue();

    const esc = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true });
    Object.defineProperty(esc, 'keyCode', { get: () => 27 });
    document.activeElement!.dispatchEvent(esc);
    await new Promise(r => setTimeout(r));
    expect(document.querySelector('.cdk-overlay-container [role="dialog"]')).withContext('nach Esc geschlossen').toBeNull();
  });
});

/** UI-Sweep 2026-10-11 (d2-rk-endless-start-gap): Start-Knopf hat oben Luft zum Untertitel. */
describe('EndlessPuzzleComponent Start-Knopf-Abstand', () => {
  it('setzt oben 12 px Abstand', () => {
    const css = ((EndlessConfigComponent as any).ɵcmp.styles as string[]).join('\n').replace(/\s+/g, ' ');
    expect(css).toMatch(/\.start-btn-top[^{]*\{ ?margin: 12px 0 1\.25rem/);
  });
});

/** UI-Sweep b1: offener Lauf mit EINER Hauptaktion, keine interne Phasen-Zählung im Statuskasten. */
describe('EndlessPuzzleComponent b1 (Fortsetzen, Phase)', () => {
  beforeEach(() => spyOn(EndlessPuzzleComponent.prototype, 'ngOnInit'));

  it('b1-rk-endless-fortsetzen-kasten: bei offenem Lauf kein zweiter gefüllter Startknopf', () => {
    const el = renderEndless(c => { c.run.activeGameState.set({ level: 0, solved: 4, lives: 2, maxRatingReached: 1720 }); });
    expect(el.querySelector('.resume-banner')).not.toBeNull();
    expect(el.querySelector('.start-btn-top')).withContext('„Neuer Lauf“ nur über „Archivieren & neuer Lauf“').toBeNull();
    expect(el.querySelectorAll('.resume-actions button').length).toBe(2);
  });

  it('b1-rk-endless-fortsetzen-kasten: ohne offenen Lauf (oder ohne Leben) bleibt der Startknopf', () => {
    expect(renderEndless(() => {}).querySelector('.start-btn-top')).not.toBeNull();
    TestBed.resetTestingModule();
    expect(renderEndless(c => { c.run.activeGameState.set({ level: 3, solved: 9, lives: 0, maxRatingReached: 1800 }); })
      .querySelector('.start-btn-top')).not.toBeNull();
  });

  it('b1-rk-endless-phase-jargon: im Lauf keine Zeile „Phase 1 (Schritt 63)“', () => {
    const el = renderEndless(c => { c.state = 'AWAITING_USER_MOVE'; c.puzzle = { ...PUZZLE }; c.run.lives.set(3); });
    expect(el.querySelector('.stats-card')).not.toBeNull();
    expect(el.querySelector('.phase-indicator')).toBeNull();
    expect(el.textContent).not.toContain('endless.game.phaseLabel');
  });
});

// Design-Runde d5 (Endlos): „Alle löschen“ nie gesperrt ohne Grund, Lauf-Symbol nicht gequetscht.
describe('EndlessPuzzleComponent d5 (Themen löschen, Lauf-Symbol)', () => {
  beforeEach(() => spyOn(EndlessPuzzleComponent.prototype, 'ngOnInit'));

  // d5-rk-endless-alle-loeschen-gesperrt-ohne-grund + d5-rk-endless-gesperrt-ohne-grund
  it('ohne gewählte Themen kein „Alle löschen“ (statt gesperrt ohne Grund)', () => {
    const el = renderEndless(c => { c.config.themes = ''; c.config.worstTags = false; });
    expect(el.querySelector('.themes-row')).not.toBeNull();
    expect(el.querySelector('.themes-clear')).toBeNull();
  });

  it('mit Thema steht „Alle löschen“ da und ist aktiv', () => {
    const el = renderEndless(c => { c.config.themes = 'fork'; c.config.worstTags = false; }, { imports: [PuzzleThemePipe] });
    const btn = el.querySelector('.themes-clear') as HTMLButtonElement;
    expect(btn).not.toBeNull();
    expect(btn.disabled).toBeFalse();
    expect(btn.hasAttribute('disabled')).toBeFalse();
  });

  it('bei „5 schwächste Themen“ kein „Alle löschen“ (Feld gesperrt, der Schalter nennt den Grund)', () => {
    const el = renderEndless(c => { c.config.themes = 'fork'; c.config.worstTags = true; }, { imports: [PuzzleThemePipe] });
    expect(el.querySelector('.themes-clear')).toBeNull();
  });

  // d5-rk-lauf-icon-gequetscht-mobile
  it('Pause-Symbol im Kasten „Unbeendeter Lauf“ schrumpft nicht und steht an der ersten Zeile', () => {
    const css = ((EndlessConfigComponent as any).ɵcmp.styles as string[]).join('\n')
      .replace(/\[_ngcontent-%COMP%\]/g, '').replace(/\s+/g, ' ');
    expect(css).toMatch(/\.resume-info ?\{[^}]*align-items: flex-start/);
    const icon = /\.resume-info mat-icon[^{]*\{([^}]*)\}/.exec(css)![1];
    expect(icon).toContain('flex-shrink: 0');
  });
});

// Design-Runde d4 (Training, Endlos): Stufe nur einmal, kein Fähnchen, beschrifteter Tiefen-Regler.
describe('EndlessPuzzleComponent d4 (Kennzahlen-Leiste, Tiefen-Regler)', () => {
  beforeEach(() => spyOn(EndlessPuzzleComponent.prototype, 'ngOnInit'));

  const running = (c: any) => { c.state = 'AWAITING_USER_MOVE'; c.puzzle = { ...PUZZLE }; c.run.lives.set(3); c.run.level.set(0); };

  // d4-rk-endless-level-flagge-doppelt
  it('Stufen-Pille ohne Fähnchen (gehört „Aufgeben“) und ohne englisches „Lv“', () => {
    const el = renderEndless(running);
    const icons = Array.from(el.querySelectorAll('.quick-stats mat-icon')).map(i => i.textContent!.trim());
    expect(icons).not.toContain('flag');
    expect(el.querySelector('.qs-level mat-icon')!.textContent!.trim()).toBe('stairs');
    expect(el.querySelector('.quick-stats')!.textContent).not.toMatch(/\bLv\b/);
  });

  // d4-rk-endless-level-doppelt ([d3 nicht behoben]: 0.807.0 baute nur die Statistik-Kachel ab, die Aktionszeile
  // wiederholte die Stufe über levelText)
  it('Stufe samt Wertungsfenster steht genau einmal — in der Pille, nicht noch in der Aktionszeile', () => {
    const el = renderEndless(running);
    expect(el.querySelector('.qs-level')!.textContent).toContain('endless.game.levelRange');
    const bar = el.querySelector('app-puzzle-action-bar') as any;
    expect(bar).not.toBeNull();
    expect(bar.levelText ?? '').toBe('');
    expect(el.textContent!.split('endless.game.levelRange').length - 1).toBe(1);
  });

  // d14-rk-endlos-level-0-statt-stufe-1
  it('die Stufe zählt ab 1 wie auf der Startkarte (gespeichert ab 0)', () => {
    const el = renderEndless(c => {
      TestBed.inject(TranslateService).setTranslation('en', { endless: { game: { levelRange: 'Stufe {{level}}' } } }, true);
      running(c);
    });
    expect(el.querySelector('.qs-level')!.textContent).toContain('Stufe 1');
  });

  // d4-rk-endless-regler-ohne-beschriftung
  it('der Tiefen-Regler hat den sichtbaren Namen „Rechentiefe des Computers“ (Label umschließt das Feld)', () => {
    const el = renderEndless(running);
    const input = el.querySelector('.stats-card input[type="range"]') as HTMLInputElement;
    const label = input.closest('label')!;
    expect(label).not.toBeNull();
    expect(label.classList).toContain('depth-control');
    expect(label.querySelector('.depth-label')!.textContent!.trim()).toBe('endless.config.stockfishDepth');
    expect(label.getAttribute('title')).toBe('endless.config.stockfishDepthHint');
    expect(label.querySelector('mat-icon')).toBeNull();
  });

  // d15-rk-endlos-tiefenregler-browserfarbe
  it('der Tiefen-Regler trägt die Themenfarbe statt der Browserfarbe', () => {
    const input = renderEndless(running).querySelector('.stats-card input[type="range"]')!;
    expect(getComputedStyle(input).accentColor).not.toBe('auto');
  });

  it('Sprung an Anfang/Ende der Lösung bricht das automatische Weiter ab', () => {
    const c = makeComponent();
    const cancel = spyOn(c, 'cancelAutoAdvance');
    const goTo = spyOn(c, 'reviewGoTo');
    c.reviewLast();
    c.reviewFirst();
    expect(cancel).toHaveBeenCalledTimes(2);
    expect(goTo.calls.allArgs()).toEqual([[c.reviewTotal], [0]]);
  });
});

// Fehlzug, die Antwort setzt matt (Wunsch 2026-10-23, alle Modi gleich): das Matt bleibt stehen, das Leben ist trotzdem weg.
describe('EndlessPuzzleComponent Matt nach Fehlzug', () => {
  it('Leben weg, Matt bleibt stehen statt Lösungsansicht', () => {
    const c = makeComponent();
    c.startGame();
    c.orientation = 'white';
    c.chess = new Chess('rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3');
    c.handleFailed();
    expect(c.run.lives()).toBe(2);
    expect(c.state).toBe('FAILED');
    expect(c.solutionHidden).toBeTrue();
    expect(c.reviewMode).toBeFalse();
    c.ngOnDestroy();
  });
});

/**
 * Charakterisierung vor der Zerlegung Z19 (Konfig → Start → Ergebnis): was die Bildschirme zeigen und welche
 * Methode ein Klick auslöst. Bleibt beim Herausziehen der Kind-Komponenten unverändert grün.
 */
describe('EndlessPuzzleComponent Bildschirme (Charakterisierung Z19)', () => {
  beforeEach(() => spyOn(EndlessPuzzleComponent.prototype, 'ngOnInit'));

  const PUZZLES = [
    { puzzleNumber: 1, puzzleId: 501, lichessId: 'x1', rating: 1500, solved: true, startedAt: 0, endedAt: 0 },
    { puzzleNumber: 2, puzzleId: 502, lichessId: 'x2', rating: 1600, solved: false, startedAt: 0, endedAt: 0 },
  ];
  const finished = (c: any) => {
    c.state = 'GAME_OVER';
    c.run.maxRatingReached.set(1650); c.run.solved.set(4); c.run.level.set(6); c.run.lives.set(0); c.run.sessionSeconds.set(125);
    c.run.recorder.mistakes = [1500, 1600];
    c.run.recorder.puzzles = PUZZLES.map(p => ({ ...p }));
  };
  const texts = (el: Element, sel: string) => Array.from(el.querySelectorAll(sel)).map(e => e.textContent!.trim());

  it('Game Over: Kennzahlen, Fehler-Ratings, Puzzle-Liste und Knöpfe', () => {
    let c: any;
    const el = renderEndless(x => { c = x; finished(c); spyOn(c, 'playAgain'); spyOn(c, 'backToPuzzles'); spyOn(c, 'replayReviewPuzzle'); spyOn(c, 'analyzeReviewPuzzle'); });
    const card = el.querySelector('.gameover-card')!;
    expect(card.querySelector('.stockfish-fish')).toBeNull();   // kein Pokal
    expect(card.querySelector('mat-card-title')!.textContent!.trim()).toBe('endless.gameOver.title');
    expect(texts(card, '.go-value')).toEqual(['1650', '4', '7', 'common.durationMinSec']);
    expect(texts(card, '.go-label')).toEqual(['endless.gameOver.maxRating', 'endless.gameOver.puzzlesSolved',
      'endless.gameOver.levelReached', 'endless.history.colDuration']);
    expect(card.querySelector('.mistake-ratings')!.textContent).toContain('endless.gameOver.livesLostAt');
    const items = card.querySelectorAll('.review-item');
    expect(items.length).toBe(2);
    expect(items[0].classList).not.toContain('review-failed');
    expect(items[1].classList).toContain('review-failed');
    expect(texts(card, '.review-number')).toEqual(['#1', '#2']);
    expect(texts(card, '.review-rating')).toEqual(['1500', '1600']);
    expect(texts(card, '.review-icon')).toEqual(['check_circle', 'cancel']);
    (items[1].querySelectorAll('.review-action')[0] as HTMLElement).click();
    expect(c.replayReviewPuzzle).toHaveBeenCalledWith(502);
    (items[1].querySelectorAll('.review-action')[1] as HTMLElement).click();
    expect(c.analyzeReviewPuzzle).toHaveBeenCalledWith(502);
    expect(card.querySelector('.new-highscore')).toBeNull();
    expect(card.querySelector('.archive-btn')).toBeNull();
    const buttons = card.querySelectorAll('.gameover-actions button');
    expect(buttons.length).toBe(3);   // Nochmal · Lauf teilen (1.087.0) · Zurück
    expect(buttons[1].classList).toContain('share-run');
    (buttons[0] as HTMLButtonElement).click();
    (buttons[2] as HTMLButtonElement).click();
    expect(c.playAgain).toHaveBeenCalled();
    expect(c.backToPuzzles).toHaveBeenCalled();
  });

  it('Game Over ohne Fehler/Puzzles: keine Fehlerzeile, keine Liste; neuer Rekord wird genannt', () => {
    const el = renderEndless(c => { finished(c); c.run.recorder.mistakes = []; c.run.recorder.puzzles = []; c.run.isNewHighscore.set(true); });
    expect(el.querySelector('.mistake-ratings')).toBeNull();
    expect(el.querySelector('.puzzle-review')).toBeNull();
    expect(el.querySelector('.new-highscore')!.textContent).toContain('endless.gameOver.newHighscore');
  });

  it('Game Over aus der History: nur „Zurück zur History“', () => {
    let c: any;
    const el = renderEndless(x => { c = x; finished(c); c.run.historyView.set(true); spyOn(c, 'backToHistory'); });
    const buttons = el.querySelectorAll('.gameover-actions button');
    expect(buttons.length).toBe(1);
    expect(buttons[0].textContent).toContain('endless.gameOver.backToHistory');
    (buttons[0] as HTMLButtonElement).click();
    expect(c.backToHistory).toHaveBeenCalled();
  });

  it('Archivieren: Knopf nur angemeldet mit Lauf-Id, gesperrt während des Archivierens, danach Hinweis', () => {
    let c: any;
    let el = renderEndless(x => { c = x; finished(c); c.authService.isLoggedIn = true; c.run.lastSessionId.set(77); spyOn(c, 'archiveLastSession'); });
    const btn = el.querySelector('.archive-btn') as HTMLButtonElement;
    expect(btn.textContent).toContain('endless.gameOver.archiveRun');
    btn.click();
    expect(c.archiveLastSession).toHaveBeenCalled();
    c.run.archiving.set(true);
    lastFixture.detectChanges();
    expect((el.querySelector('.archive-btn') as HTMLButtonElement).disabled).toBeTrue();
    expect(el.querySelector('.archive-btn')!.textContent).toContain('endless.gameOver.archiving');
    c.run.archiving.set(false); c.run.lastSessionArchived.set(true);
    lastFixture.detectChanges();
    expect(el.querySelector('.archive-btn')).toBeNull();
    expect(el.querySelector('.archived-hint')!.textContent).toContain('endless.gameOver.archived');
    TestBed.resetTestingModule();
    el = renderEndless(x => { finished(x); x.run.lastSessionId.set(77); });   // abgemeldet → kein Knopf
    expect(el.querySelector('.archive-btn')).toBeNull();
  });

  it('Sieg: Pokal, Kennzahlen mit Leben, keine Puzzle-Liste, Nochmal/Zurück', () => {
    let c: any;
    const el = renderEndless(x => { c = x; finished(c); c.state = 'WON'; c.run.lives.set(2); spyOn(c, 'playAgain'); spyOn(c, 'backToPuzzles'); });
    const card = el.querySelector('.gameover-card')!;
    expect(card.querySelector('.stockfish-fish')!.textContent).toContain('🏆');
    expect(card.querySelector('mat-card-title')!.textContent!.trim()).toBe('endless.gameOver.wonTitle');
    expect(card.querySelector('mat-card-subtitle')!.textContent!.trim()).toBe('endless.gameOver.wonSubtitle');
    expect(card.querySelector('.stockfish-text')!.textContent!.trim()).toBe('endless.gameOver.wonText');
    expect(texts(card, '.go-value')).toEqual(['1650', '4', '2', 'common.durationMinSec']);
    expect(card.querySelector('.puzzle-review')).toBeNull();
    expect(card.querySelector('.mistake-ratings')).toBeNull();
    const buttons = card.querySelectorAll('.gameover-actions button');
    (buttons[0] as HTMLButtonElement).click();
    (buttons[2] as HTMLButtonElement).click();   // [1] = „Lauf teilen“
    expect(c.playAgain).toHaveBeenCalled();
    expect(c.backToPuzzles).toHaveBeenCalled();
  });

  it('History-Detail lädt: Ladekreis statt Brett', () => {
    const el = renderEndless(c => { c.run.historyView.set(true); c.state = 'LOADING'; });
    expect(el.querySelector('.history-loading')).not.toBeNull();
    expect(el.querySelector('.play-screen')).toBeNull();
    expect(el.querySelector('.config-card')).toBeNull();
  });

  it('Startbildschirm: Start, Hilfe, Einstellungen, Feineinstellungen, Rekord und Verlauf', () => {
    let c: any;
    const el = renderEndless(x => {
      c = x;
      c.run.profile.highscore.set(1800);
      c.run.profile.sessionHistory.set([{}, {}]);
      c.authService.isLoggedIn = true;
      spyOn(c, 'startGame'); spyOn(c, 'openHelp'); spyOn(c, 'openSettingsDialog');
    }, { imports: [MatSlideToggleModule] });   // Schalter „schwächste Themen“ (ngModel braucht seinen Value-Accessor)
    expect(el.querySelector('.start-btn-top')!.textContent).toContain('endless.config.start');
    (el.querySelector('.start-btn-top') as HTMLButtonElement).click();
    expect(c.startGame).toHaveBeenCalled();
    (el.querySelector('.help-btn') as HTMLButtonElement).click();
    expect(c.openHelp).toHaveBeenCalled();
    (el.querySelector('.settings-gear') as HTMLButtonElement).click();
    expect(c.openSettingsDialog).toHaveBeenCalled();
    expect(el.querySelector('.highscore-badge')!.textContent).toContain('endless.config.highscore');
    expect(el.querySelector('.session-count')!.textContent).toContain('endless.config.sessionsPlayed');
    (el.querySelector('.history-link') as HTMLButtonElement).click();
    expect(TestBed.inject(Router).navigate).toHaveBeenCalledWith(['/puzzles/endless/history']);
    expect(el.querySelector('.worst-tags-row')).not.toBeNull();
    // Feineinstellungen zu → auf
    expect(el.querySelector('.adv-fields')).toBeNull();
    const toggle = el.querySelector('.adv-toggle') as HTMLButtonElement;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    toggle.click();
    lastFixture.detectChanges();
    expect(el.querySelector('.adv-fields')).not.toBeNull();
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
  });

  it('Startbildschirm abgemeldet, ohne Lauf und Rekord: kein Verlauf-Link, kein Schwächste-Themen-Schalter', () => {
    const el = renderEndless(c => { c.run.profile.sessionHistory.set([{}]); });
    expect(el.querySelector('.highscore-badge')).toBeNull();
    expect(el.querySelector('.session-count')!.textContent).toContain('endless.config.sessionsPlayedOne');
    expect(el.querySelector('.history-link')).toBeNull();
    expect(el.querySelector('.worst-tags-row')).toBeNull();
  });

  it('Startbildschirm mit offenem Lauf: Fortsetzen und Archivieren rufen die Lauf-Methoden', () => {
    let c: any;
    const el = renderEndless(x => {
      c = x;
      c.run.activeGameState.set({ level: 2, solved: 3, lives: 2, maxRatingReached: 1400 });
      spyOn(c, 'resumeGame'); spyOn(c, 'archiveAndStartNew');
    });
    expect(el.querySelector('.resume-info')!.textContent).toContain('endless.config.unfinishedRun');
    const [resume, archive] = Array.from(el.querySelectorAll('.resume-actions button')) as HTMLButtonElement[];
    resume.click();
    archive.click();
    expect(c.resumeGame).toHaveBeenCalled();
    expect(c.archiveAndStartNew).toHaveBeenCalled();
  });

  it('Startbildschirm mit beendetem Lauf (0 Leben): Startknopf heißt „Neuer Lauf“', () => {
    const el = renderEndless(c => { c.run.activeGameState.set({ level: 2, solved: 3, lives: 0, maxRatingReached: 1400 }); });
    expect(el.querySelector('.resume-banner')).toBeNull();
    expect(el.querySelector('.start-btn-top')!.textContent).toContain('endless.config.newGame');
  });

  it('Feineinstellungen mit Schwellen: Kurvenvorschau mit Puzzle-Nummern und Ratings', () => {
    let c: any;
    const el = renderEndless(x => {
      c = x;
      c.showAdvanced = true;
      c.config.startElo = 700;
      c.run.profile.sessionHistory.set([{}]);   // nicht der erste Lauf: der zeigt statt der Felder einen Satz
      Object.assign(c.fasttrack, { phase1Step: 50, avgFirst: 1200, autoFirst: 1200, avgSecond: 1500, autoSecond: 1500 });
    });
    expect(el.querySelector('.threshold-fields')).not.toBeNull();
    expect(el.querySelectorAll('.auto-hint').length).toBe(0);   // beide Schwellen auf Auto
    const preview = lastFixture.debugElement.query(By.directive(EndlessConfigComponent)).componentInstance.chainPreview;
    const ratings = texts(el, '.fasttrack-phase .phase-detail');
    expect(ratings).toEqual(preview.map((p: any) => String(p.rating)));
    expect(texts(el, '.fasttrack-phase .phase-label').length).toBe(preview.length);
  });
});

/** Charakterisierung A4 (vor dem Run-Store): Lauf-Übergänge, die bisher nur indirekt abgedeckt waren. */
describe('EndlessPuzzleComponent Lauf-Übergänge (Charakterisierung A4)', () => {
  function tracked(c: any): { sessions: any[]; local: any[]; immediate: any[] } {
    const t = { sessions: [] as any[], local: [] as any[], immediate: [] as any[] };
    c.run['storage'].recordSessionToServer = (s: any) => { t.sessions.push(s); return sub(77); };
    c.run['storage'].saveActiveGameLocal = (g: any) => t.local.push(g);
    c.run['storage'].saveProgressImmediate = (_c: any, _h: number, g: any) => t.immediate.push(g);
    return t;
  }

  it('drei Fehler → 0 Leben → „Weiter" führt ins Game Over, Lauf genau einmal aufgezeichnet', () => {
    const c = makeComponent();
    const t = tracked(c);
    c.startGame();
    c['loseLife'](); c.continueAfterWrong();
    c['loseLife'](); c.continueAfterWrong();
    expect(c.run.lives()).toBe(1);
    c['loseLife']();
    expect(c.run.lives()).toBe(0);
    expect(c.state).toBe('FAILED');
    expect(t.local[t.local.length - 1]).toBeNull();      // kein 0-Leben-Spielstand
    expect(t.immediate[t.immediate.length - 1]).toBeNull();
    expect(t.sessions.length).toBe(0);
    c.continueAfterWrong();
    expect(c.state).toBe('GAME_OVER');
    expect(c.run.chainIndex()).toBe(2);
    expect(c.run.isNewHighscore()).toBeTrue();
    expect(c.run.profile.highscore()).toBe(1100);
    expect(t.sessions.length).toBe(1);
    expect(t.sessions[0].mistakeAtRatings).toEqual([700, 900, 1100]);
    expect(c.run.lastSessionId()).toBe(77);
    c.ngOnDestroy();
    expect(t.sessions.length).toBe(1);
  });

  it('Kette durch (online) → nächster Block wird nachgeladen und angehängt', () => {
    const c = makeComponent();
    c.startGame();
    c.continueAfterSolve(); c.continueAfterSolve(); c.continueAfterSolve();
    expect(c['puzzleService'].getRandomBatch).toHaveBeenCalledTimes(2);
    expect(c.run.chain.map((p: any) => p.id)).toEqual([100, 101, 102, 100, 101, 102]);
    expect(c.run.chainIndex()).toBe(3);
    expect(c.run.level()).toBe(3);
    expect(c.puzzle.id).toBe(100);
    expect(c.state).not.toBe('WON');
    c.ngOnDestroy();
  });

  it('Nachladen liefert keinen Block mehr → „You win", Lauf aufgezeichnet, Spielstand geräumt', () => {
    const c = makeComponent();
    const t = tracked(c);
    c.startGame();
    c['puzzleService'].getRandomBatch = jasmine.createSpy('getRandomBatch').and.returnValue(sub([]));
    c.continueAfterSolve(); c.continueAfterSolve(); c.continueAfterSolve();
    expect(c.state).toBe('WON');
    expect(t.sessions.length).toBe(1);
    expect(t.local[t.local.length - 1]).toBeNull();
    expect(t.immediate[t.immediate.length - 1]).toBeNull();
    c.ngOnDestroy();
    expect(t.sessions.length).toBe(1);
  });

  it('Nachladen scheitert online mitten im Lauf → ehrlicher Abbruch zur Konfiguration', () => {
    const c = makeComponent();
    c.startGame();
    c['puzzleService'].getRandomBatch = jasmine.createSpy('getRandomBatch')
      .and.returnValue(throwError(() => new Error('server down')));
    c.continueAfterSolve(); c.continueAfterSolve(); c.continueAfterSolve();
    expect(c.state).toBe('CONFIG');
    expect(c['snackbar'].info).toHaveBeenCalledWith('endless.loadFailed', jasmine.anything());
    c.ngOnDestroy();
  });

  it('offline: Start aus der vorab geladenen Kette, Seed wird zur Kette gemerkt', () => {
    const c = makeComponent();
    const seeds: string[] = [];
    c.run['storage'].saveChainSeed = (s: string) => seeds.push(s);
    c.run.offlinePool = CHAIN.map(p => ({ ...p }));
    withOffline(() => c.startGame());
    expect(c['puzzleService'].getRandomBatch).not.toHaveBeenCalled();
    expect(c.puzzle.id).toBe(100);
    expect(seeds).toEqual([c.run.seed]);
    expect(c.state).not.toBe('CONFIG');
    c.ngOnDestroy();
  });

  it('offline ohne vorab geladene Kette → Hinweis und zurück zur Konfiguration', () => {
    const c = makeComponent();
    withOffline(() => c.startGame());
    expect(c.state).toBe('CONFIG');
    expect(c['snackbar'].info).toHaveBeenCalledWith('endless.offlineNoCache', jasmine.anything());
    c.ngOnDestroy();
  });

  it('offline: Fehler wird für die Nachreichung vorgemerkt', () => {
    const c = makeComponent();
    c.run.offlinePool = CHAIN.map(p => ({ ...p }));
    withOffline(() => { c.startGame(); c['loseLife'](); });
    expect(c['offlineQueue'].enqueue).toHaveBeenCalledWith('POST', '/api/puzzles/100/attempt/anonymous', jasmine.objectContaining({ solved: false }));
    c.ngOnDestroy();
  });

  it('Fortsetzen offline ohne passenden Seed, aber genug Kette → bestmöglich an derselben Position', () => {
    const c = makeComponent();
    c.run.offlinePool = CHAIN.map(p => ({ ...p }));
    c.run.activeGameState.set({ lives: 2, solved: 1, chainIndex: 1, seed: 'anderer', maxRatingReached: 900 });
    withOffline(() => c.resumeGame());
    expect(c.run.chainIndex()).toBe(1);
    expect(c.puzzle.id).toBe(101);
    expect(c.run.lives()).toBe(2);
    c.ngOnDestroy();
  });

  it('Fortsetzen offline ohne passende Kette → Hinweis und zurück zur Konfiguration', () => {
    const c = makeComponent();
    c.run.activeGameState.set({ lives: 2, solved: 1, chainIndex: 5, seed: 'anderer', maxRatingReached: 900 });
    withOffline(() => c.resumeGame());
    expect(c.state).toBe('CONFIG');
    expect(c['snackbar'].info).toHaveBeenCalledWith('endless.offlineNoCache', jasmine.anything());
    c.ngOnDestroy();
  });

  it('Fortsetzen online ohne passende lokale Kette → Kette bis über die Position neu erzeugt', () => {
    const c = makeComponent();
    c.run.activeGameState.set({ lives: 2, solved: 2, chainIndex: 2, seed: 'S', maxRatingReached: 1100, sessionSeconds: 30 });
    c.resumeGame();
    const windows = c['puzzleService'].getRandomBatch.calls.mostRecent().args[0];
    expect(windows.length).toBe(2 + 30);   // chainIndex + ENDLESS_CHAIN_BLOCK
    expect(c.run.seed).toBe('S');
    expect(c.run.chainIndex()).toBe(2);
    expect(c.puzzle.id).toBe(102);
    expect(c.run.sessionSeconds()).toBe(30);
    c.ngOnDestroy();
  });

  it('ein lokaler Spielstand mit 0 Leben wird beim Öffnen verworfen (kein Zombie-Fortsetzen)', () => {
    const cleared: any[] = [];
    const c = makeComponent({}, makeSolveMode(), {
      loadActiveGameLocal: () => ({ lives: 0, solved: 4, chainIndex: 4, seed: 'Z' }),
      saveActiveGameLocal: (g: any) => cleared.push(g),
    });
    expect(c.run.activeGameState()).toBeNull();
    expect(cleared).toEqual([null]);
  });

  it('Archivieren des letzten Laufs: einmal anstoßen, danach als archiviert markiert', () => {
    const c = makeComponent();
    const ids: number[] = [];
    c.run['storage'].archiveSession = (id: number) => { ids.push(id); return sub(true); };
    c.run.lastSessionId.set(12);
    c.archiveLastSession();
    expect(ids).toEqual([12]);
    expect(c.run.lastSessionArchived()).toBeTrue();
    expect(c.run.archiving()).toBeFalse();
  });
});

/**
 * Golden-Rümpfe (Zerlegungs-Karte Z19): Spielstand an den Server und Lauf-Aufzeichnung für einen gescripteten Lauf
 * (gelöst → Fehler → Fehler → Fehler = Game Over). Zeit und Seed sind festgenagelt, damit die Rümpfe wörtlich stehen.
 * Startzeit = Ende des Setup-Zugs (600 ms nach dem Laden). Puzzle 4 scheitert ohne Uhr-Tick, also vor dem Setup-Zug —
 * es hat noch nicht begonnen, Start = Ende (früher trug es die Startzeit des vorigen Puzzles, A4).
 */
describe('EndlessPuzzleComponent Golden-Rümpfe Spielstand + Aufzeichnung (Z19)', () => {
  const T0 = Date.UTC(2026, 9, 25, 10, 0, 0);
  beforeEach(() => { jasmine.clock().install(); jasmine.clock().mockDate(new Date(T0)); });
  afterEach(() => jasmine.clock().uninstall());

  it('liefert die erwarteten Rümpfe', () => {
    const c = makeComponent();
    const progress: any[] = [];
    const immediate: any[] = [];
    const records: { session: any; puzzles: any[] }[] = [];
    c.run['storage'].saveProgressToServer = (cfg: any, hs: number, g: any) => progress.push({ cfg: { ...cfg }, hs, g: g && JSON.parse(JSON.stringify(g)) });
    c.run['storage'].saveProgressImmediate = (cfg: any, hs: number, g: any) => immediate.push({ hs, g });
    c.run['storage'].recordSessionToServer = (session: any, puzzles: any[] = []) => { records.push({ session: JSON.parse(JSON.stringify(session)), puzzles: JSON.parse(JSON.stringify(puzzles)) }); return sub(55); };
    spyOn(c.run as any, 'newSeed').and.returnValue('seed-golden');
    c['stockfish'].getBestMove = () => new Promise(() => {});   // Start-Bewertung bleibt offen (nicht Teil der Rümpfe)
    c.config.startElo = 700;

    c.startGame();                                   // Kette 100/101/102 → Puzzle 100 (700)
    jasmine.clock().tick(4000);
    c['puzzleSolved'](false);                        // gelöst
    c.continueAfterSolve();                          // → 101
    jasmine.clock().tick(2000);
    c['loseLife']();                                 // Fehler 1
    c.continueAfterWrong();                          // → 102
    jasmine.clock().tick(3000);
    c['loseLife']();                                 // Fehler 2
    const synced = progress.map(p => p.g).filter(Boolean);
    expect(synced[synced.length - 1]).toEqual({
      lives: 1, solved: 1, level: 3, chainIndex: 3, seed: 'seed-golden', currentMinRating: 1100, maxRatingReached: 1100,
      sessionSeconds: 9, mistakes: [900, 1100],
      puzzleAttempts: [
        { puzzleNumber: 1, puzzleId: 100, lichessId: 'a', rating: 700, solved: true, startedAt: T0 + 600, endedAt: T0 + 4000 },
        { puzzleNumber: 2, puzzleId: 101, lichessId: 'b', rating: 900, solved: false, startedAt: T0 + 4600, endedAt: T0 + 6000 },
        { puzzleNumber: 3, puzzleId: 102, lichessId: 'c', rating: 1100, solved: false, startedAt: T0 + 6600, endedAt: T0 + 9000 },
      ],
    });
    c.continueAfterWrong();                          // Kettenende → nachladen liefert dieselbe 3er-Kette erneut
    c['loseLife']();                                 // Fehler 3 → 0 Leben
    c.continueAfterWrong();                          // Game Over → Aufzeichnung
    expect(c.state).toBe('GAME_OVER');
    expect(records.length).toBe(1);
    expect(records[0].session).toEqual({
      timestamp: T0 + 9000,
      config: { ...c.config },
      totalSolved: 1, maxRating: 1100, durationSeconds: 9, mistakeAtRatings: [900, 1100, 700],
      seed: 'seed-golden', chainPuzzleIds: '100,101,102,100,101,102',
    });
    expect(records[0].puzzles.map((p: any) => [p.puzzleNumber, p.puzzleId, p.solved, p.startedAt, p.endedAt]))
      .toEqual([[1, 100, true, T0 + 600, T0 + 4000], [2, 101, false, T0 + 4600, T0 + 6000],
        [3, 102, false, T0 + 6600, T0 + 9000], [4, 100, false, T0 + 9000, T0 + 9000]]);
    expect(c.run.lastSessionId()).toBe(55);
    expect(immediate[immediate.length - 1].g).toBeNull();
    c.ngOnDestroy();
    expect(records.length).toBe(1);                  // Verlassen nach Game Over zeichnet nicht doppelt auf
  });
});

/**
 * P-1 im Endless-Modus: der erste Fehlzug kostet sofort das Leben (der bestehende Leben-Mechanismus, einmal je Puzzle)
 * und meldet den Fehlversuch — nicht erst Matt/Aufgeben. Weiterspielen bleibt Übung: Zurücksetzen kostet kein zweites
 * Leben, und ein späteres Lösen zählt weder als gelöst noch als zweite Meldung.
 */
describe('EndlessPuzzleComponent erster Fehlzug (P-1)', () => {
  function playing(): { c: any; reports: boolean[] } {
    const c = makeComponent();
    const reports: boolean[] = [];
    c.stockfish.getBestMove = () => Promise.reject('keine Engine im Test');
    c.puzzleService.recordAnonymousAttempt = jasmine.createSpy('recordAnonymousAttempt')
      .and.callFake((_id: number, solved: boolean) => { reports.push(solved); return sub(null); });
    c.startGame();
    tick(600);   // Setup-Zug e2e4; Schwarz löst mit e7e5
    return { c, reports };
  }
  function done(c: any) { c.ngOnDestroy(); discardPeriodicTasks(); }

  it('der erste Fehlzug kostet sofort ein Leben und meldet den Fehlversuch', fakeAsync(() => {
    const { c, reports } = playing();
    c.onMoveMade({ orig: 'a7', dest: 'a6' });
    expect(c.run.lives()).toBe(2);
    expect(reports).toEqual([false]);
    tick();
    expect(c.state).toBe('PLAYING');   // Übung geht weiter
    done(c);
  }));

  it('Zurücksetzen danach kostet kein zweites Leben; Lösen zählt nicht als gelöst', fakeAsync(() => {
    const { c, reports } = playing();
    c.onMoveMade({ orig: 'a7', dest: 'a6' });
    tick();
    c.resetPuzzle();
    tick(600);
    c.onMoveMade({ orig: 'e7', dest: 'e5' });
    tick(400);
    expect(c.state).toBe('SOLVED');
    expect(c.run.lives()).toBe(2);
    expect(c.run.solved()).toBe(0);
    expect(reports).toEqual([false]);
    done(c);
  }));

  it('fehlerfrei gelöst: gelöst gezählt und einmal gemeldet', fakeAsync(() => {
    const { c, reports } = playing();
    c.onMoveMade({ orig: 'e7', dest: 'e5' });
    tick(400);
    expect(c.run.solved()).toBe(1);
    expect(reports).toEqual([true]);
    done(c);
  }));
});

/** Endlos auf Zeit (1.049.0): kein Weiterspielen, keine Durchsicht — nach Lösen/Fehler gleich das nächste Puzzle. */
describe('EndlessPuzzleComponent auf Zeit', () => {
  function timed(increment = 0): { c: any; reports: boolean[] } {
    const c = makeComponent();
    const reports: boolean[] = [];
    c.stockfish.getBestMove = jasmine.createSpy('getBestMove').and.returnValue(new Promise(() => {}));   // Antwort kommt nie
    c.puzzleService.recordAnonymousAttempt = jasmine.createSpy('recordAnonymousAttempt')
      .and.callFake((_id: number, solved: boolean) => { reports.push(solved); return sub(null); });
    Object.assign(c.config, { timed: true, timeLimitSeconds: 180, timedStartElo: 600, timeIncrementSeconds: increment });
    c.startGame();
    tick(600);   // Setup-Zug e2e4
    return { c, reports };
  }
  function done(c: any) { c.ngOnDestroy(); discardPeriodicTasks(); }
  afterEach(() => {
    ['rookhub_last_solved_endless', 'rookhub_endless_pending_sid', 'rookhub_endless_gameover'].forEach(k => sessionStorage.removeItem(k));
  });

  it('Lauf auf Zeit hat eine Uhr; die klassische Kurve bleibt aus', fakeAsync(() => {
    const { c } = timed();
    expect(c.timed).toBeTrue();
    expect(c.timeLeft).toBe(180);
    expect(c.timeLeftText).toBe('3:00');
    expect(c.puzzle.id).toBe(100);
    done(c);
  }));

  it('gelöst → nach kurzer Pause das nächste Puzzle, ohne Durchsicht', fakeAsync(() => {
    const { c, reports } = timed();
    c.onMoveMade({ orig: 'e7', dest: 'e5' });
    tick(400);   // Gegner g1f3 → gelöst
    expect(c.state).toBe('SOLVED');
    expect(c.reviewMode).toBeFalse();
    expect(reports).toEqual([true]);
    tick(TIMED_SOLVED_PAUSE_MS);
    expect(c.puzzle.id).toBe(101);
    expect(c.run.solved()).toBe(1);
    done(c);
  }));

  it('Fehlzug → Puzzle verfehlt (kein Spiel gegen Stockfish), danach das nächste', fakeAsync(() => {
    const { c, reports } = timed();
    c.onMoveMade({ orig: 'a7', dest: 'a6' });
    tick();
    expect(c.state).toBe('FAILED');
    expect(c.run.lives()).toBe(2);
    expect(reports).toEqual([false]);
    tick(TIMED_MISS_PAUSE_MS);
    expect(c.puzzle.id).toBe(101);
    expect(c.run.chainIndex()).toBe(1);
    done(c);
  }));

  it('Aufgeben verfehlt ebenfalls ohne Lösungs-Wiedergabe; der dritte Fehler beendet den Lauf', fakeAsync(() => {
    const { c } = timed();
    for (let i = 0; i < 3; i++) {
      c.giveUp();
      expect(c.solutionPlayTimer).toBeUndefined();
      tick(TIMED_MISS_PAUSE_MS);
      if (i < 2) tick(600);   // Setup-Zug des nächsten Puzzles
    }
    expect(c.state).toBe('GAME_OVER');
    expect(c.run.lives()).toBe(0);
    done(c);
  }));

  it('Zeit um mitten im Puzzle → Ergebnis, kein weiteres Puzzle', fakeAsync(() => {
    const { c } = timed();
    c.onMoveMade({ orig: 'e7', dest: 'e5' });
    tick(400);   // gelöst, Übergang geplant
    c.run['onTick'](180);
    expect(c.state).toBe('GAME_OVER');
    expect(c.timeUp).toBeTrue();
    tick(TIMED_SOLVED_PAUSE_MS + 1000);
    expect(c.state).toBe('GAME_OVER');   // geplanter Übergang verworfen
    expect(c.puzzle.id).toBe(100);
    done(c);
  }));

  it('Zeitgutschrift (1.065.0): gelöst → +5 s an der Uhr und kurz „+5 s“; falsches Puzzle bringt keine Zeit', fakeAsync(() => {
    const { c } = timed(5);
    expect(c.run.timeAllowance()).toBe(180);
    c.onMoveMade({ orig: 'e7', dest: 'e5' });
    tick(400);   // gelöst
    expect(c.run.timeAllowance()).toBe(185);
    expect(c.timeLeft).toBe(185 - c.sessionSeconds);
    expect(c.bonusFlash).toBe(5);
    tick(TIMED_SOLVED_PAUSE_MS + 600);   // nächstes Puzzle + Setup-Zug
    expect(c.puzzle.id).toBe(101);
    c.onMoveMade({ orig: 'a7', dest: 'a6' });   // falsch
    tick();
    expect(c.state).toBe('FAILED');
    expect(c.run.timeAllowance()).toBe(185);   // keine Gutschrift für das falsche Puzzle
    c.run['onTick'](180);
    expect(c.timeUp).toBeFalse();               // ohne Gutschrift wäre die Zeit hier um
    c.run['onTick'](185);
    expect(c.timeUp).toBeTrue();
    expect(c.state).toBe('GAME_OVER');
    done(c);
  }));

  it('Vorzug schon beim Eröffnungszug des nächsten Puzzles (Meldung 01.12.2026, +5 s): Brett nimmt in SETUP Vorzüge an', fakeAsync(() => {
    const { c } = timed(5);
    c.onMoveMade({ orig: 'e7', dest: 'e5' });
    tick(400);   // gelöst, +5 s
    expect(c.boardLocked).toBeTrue();          // Pause nach dem Lösen: gesperrt, kein Vorzug
    expect(c.boardPremovable).toBeFalse();
    tick(TIMED_SOLVED_PAUSE_MS);
    expect(c.puzzle.id).toBe(101);
    expect(c.state).toBe('SETUP');             // Gegner spielt gerade e2e4
    expect(c.boardLocked).toBeFalse();         // vorher gesperrt → Tipps gingen ins Leere
    expect(c.boardPremovable).toBeTrue();
    tick(600);                                 // Setup-Zug gespielt → Löser am Zug, das Brett spielt den Vorzug
    expect(c.state).toBe('AWAITING_USER_MOVE');
    expect(c.boardPremovable).toBeFalse();
    c.onMoveMade({ orig: 'e7', dest: 'e5' });  // der ausgeführte Vorzug kommt als normaler Zug an
    tick(400);
    expect(c.run.solved()).toBe(2);
    expect(c.run.timeAllowance()).toBe(190);
    done(c);
  }));

  it('während der Gegner antwortet (THINKING) bleibt das Brett vorzugsbereit', fakeAsync(() => {
    const { c } = timed(5);
    c.state = 'THINKING';
    expect(c.boardPremovable).toBeTrue();
    expect(c.boardLocked).toBeFalse();
    c.state = 'FAILED';
    expect(c.boardPremovable).toBeFalse();
    expect(c.boardLocked).toBeTrue();
    done(c);
  }));
});

/** Endless-Lauf per Link teilen (1.087.0): Link aus den Einstellungen, Empfänger bekommt sie vorbelegt. */
describe('EndlessPuzzleComponent Lauf teilen', () => {
  it('Teilen-Link öffnen: Einstellungen vorbelegt, Kurve neu gerechnet, Hinweis an, kein Auto-Start', () => {
    const c = makeComponent({ ev: '1', elo: '1300', themes: 'fork,pin', depth: '10', t1: '1700' });
    spyOn(c, 'startGame');
    c.ngOnInit();
    expect(c.config).toEqual(jasmine.objectContaining({
      startElo: 1300, themes: 'fork pin', stockfishDepth: 10, timed: false, worstTags: false, fasttrackThreshold1: 1700,
    }));
    expect(c.fasttrack.avgFirst).toBe(1700);
    expect(c.sharedSettings).toBeTrue();
    expect(c.startGame).not.toHaveBeenCalled();
  });

  it('Teilen-Link auf Zeit: Lauf auf Zeit mit Zeitlimit, Gutschrift und Start-Elo', () => {
    const c = makeComponent({ ev: '1', elo: '700', time: '300', inc: '2' });
    c.ngOnInit();
    expect(c.config).toEqual(jasmine.objectContaining({ timed: true, timeLimitSeconds: 300, timeIncrementSeconds: 2, timedStartElo: 700 }));
  });

  it('shareRun teilt den Link mit den aktuellen Einstellungen', async () => {
    const c = makeComponent();
    c.ngOnInit();
    c.config.startElo = 1100;
    c.config.themes = 'endgame';
    c.visualizationMode = 0;
    c.snackbar.copy = jasmine.createSpy('copy');
    const writeText = spyOn(navigator.clipboard, 'writeText').and.resolveTo();
    // Desktop-Pfad erzwingen (kein Teilen-Blatt), unabhängig vom Testbrowser.
    spyOn(window, 'matchMedia').and.returnValue({ matches: false } as MediaQueryList);
    c.shareRun();
    expect(writeText).toHaveBeenCalledTimes(1);   // synchron im Klick (clipboard.util)
    await new Promise(r => setTimeout(r));        // Bestätigung kommt erst nach dem Schreiben — Mikrotask-Zahl egal
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/puzzles/endless?ev=1&elo=1100&themes=endgame&depth=16`);
    expect(c.snackbar.copy).toHaveBeenCalledWith('endless.share.copied');
  });
});

describe('EndlessPuzzleComponent „Uhr auf 0 setzen“', () => {
  beforeEach(() => { jasmine.clock().install(); jasmine.clock().mockDate(new Date(Date.UTC(2026, 11, 8, 10))); });
  afterEach(() => jasmine.clock().uninstall());

  function start(timed = false) {
    const live: any[] = [], games: any[] = [];
    const c = makeComponent({}, makeSolveMode(), {
      saveLiveElapsed: (e: any) => live.push({ ...e }), saveActiveGameLocal: (g: any) => games.push(g && { ...g }),
    });
    c.stockfish.getBestMove = () => new Promise(() => {});
    if (timed) Object.assign(c.config, { timed: true, timeLimitSeconds: 180, timedStartElo: 600, timeIncrementSeconds: 0 });
    c.startGame();
    jasmine.clock().tick(600);   // Setup-Zug
    return { c, live, games };
  }

  it('zieht nur den Anteil des laufenden Puzzles von der Session ab, auch in beiden gespeicherten Ständen', () => {
    const { c, live, games } = start();
    jasmine.clock().tick(10_000);
    c['puzzleSolved'](false);
    c.continueAfterSolve();
    jasmine.clock().tick(600);
    const before = c.run.sessionSeconds();
    expect(before).toBeGreaterThanOrEqual(10);
    jasmine.clock().tick(600_000);
    expect(c.canResetClock).toBeTrue();
    c.resetClock();
    expect(c.elapsedSeconds).toBe(0);
    const after = c.run.sessionSeconds();
    expect(after).toBeGreaterThanOrEqual(before);       // gelöstes Puzzle bleibt
    expect(after).toBeLessThanOrEqual(before + 1);
    expect(live.at(-1)).toEqual(jasmine.objectContaining({ session: after, puzzle: 0 }));
    expect(games.at(-1).sessionSeconds).toBe(after);    // Fortsetzen nimmt den höheren der beiden Stände
    jasmine.clock().tick(5000);
    expect(c.run.timer.puzzleSeconds()).toBe(5);
    c['loseLife']();
    expect(c.canResetClock).toBeFalse();
    c.ngOnDestroy();
  });

  it('auf Zeit: kein Knopf, die Restzeit bleibt', () => {
    const { c } = start(true);
    jasmine.clock().tick(5000);
    expect(c.canResetClock).toBeFalse();
    const left = c.timeLeft;
    c.resetClock();
    c.run.restartPuzzleClock();
    expect(c.timeLeft).toBe(left);
    c.ngOnDestroy();
  });
});

describe('EndlessPuzzleComponent offene Zeit-Nachfrage', () => {
  function solved() {
    const c = makeComponent();
    const answer = new Subject<number>();
    let record!: (s: number) => void;
    c.longSolve = { resolve: (_s: number, r: (s: number) => void) => { record = r; return answer; }, leave: () => answer.next(900) };
    c.puzzle = { ...CHAIN[0] };
    const sent = c.puzzleService.recordAnonymousAttempt = jasmine.createSpy('recordAnonymousAttempt').and.callFake(() => sub(null));
    c['puzzleSolved'](false);
    expect(sent).not.toHaveBeenCalled();
    return { c, record, sent };
  }

  it('Seite verlassen meldet den Versuch', () => {
    const { c, sent } = solved();
    c.ngOnDestroy();
    expect(sent).toHaveBeenCalledTimes(1);
    expect(sent.calls.mostRecent().args.slice(0, 3)).toEqual([CHAIN[0].id, true, 900]);
  });

  it('beim Verdecken schon gemeldet: die Antwort danach meldet nichts zweites', () => {
    const { c, record, sent } = solved();
    record(900);
    c.ngOnDestroy();
    expect(sent).toHaveBeenCalledTimes(1);
  });
});

it('EndlessPuzzleComponent: verlassen, während die Spielweise noch auf das Profil wartet — kein Dialog mehr (K13)', () => {
  const ask = new Subject<any>();
  const c = makeComponent({}, { ...makeSolveMode(), ensure: () => ask });
  c.view.askSuppressed = false;
  const begin = jasmine.createSpy('begin');
  c.view.askSolveMode(begin);
  expect(ask.observed).toBeTrue();
  c.ngOnDestroy();
  expect(ask.observed).withContext('abgemeldet').toBeFalse();
  expect(begin).not.toHaveBeenCalled();
});

// Durchklicken 31.12.2026: Lauf und Uhr liefen schon, während der Dialog nach der Spielweise fragte (Zeitrennen: verlorene Zeit).
it('EndlessPuzzleComponent: der Lauf beginnt erst nach der Wahl der Spielweise', () => {
  const ask = new Subject<any>();
  const c = makeComponent({}, { ...makeSolveMode(), ensure: () => ask });
  const start = spyOn(c.run, 'start');
  c.startGame();
  c.startGame();   // Doppelklick, während noch auf das Profil gewartet wird
  expect(start).not.toHaveBeenCalled();
  expect(c.state).toBe('CONFIG');
  ask.next('easy');
  expect(c.visualizationMode).toBe(0);
  expect(start).toHaveBeenCalledTimes(1);
  c.ngOnDestroy();
});

/** K13: Der Start hängt an einer Antwort (Rating-Spanne bei ?start=1, Archivieren des offenen Laufs); kommt sie erst nach
 *  dem Verlassen der Seite, beginnt kein Lauf mehr — keine Frage nach der Spielweise, keine Kette, keine Uhr. */
describe('EndlessPuzzleComponent: Seite verlassen, bevor der Lauf beginnt (K13)', () => {
  function expectNoRun(c: any, solveMode: any): void {
    expect(solveMode.ensure).not.toHaveBeenCalled();
    expect(c.puzzleService.getRandomBatch).not.toHaveBeenCalled();
    expect(c.state).toBe('CONFIG');
  }

  it('?start=1: späte Rating-Spanne startet nichts mehr', () => {
    const solveMode = makeSolveMode();
    const c = makeComponent({ start: '1' }, solveMode);
    const range = new Subject<any>();
    c.puzzleService.getRatingRange = () => range;
    c.run.offlinePool = CHAIN.map(p => ({ ...p }));   // kein Vorabladen der Kette, das hier mitzählte
    c.run.loadRatingRange(() => c.maybeAutoStart());  // wie im Konstruktor
    c.ngOnInit();
    c.ngOnDestroy();
    range.next({ min: 400, max: 3000 });
    expectNoRun(c, solveMode);
  });

  it('„Archivieren und neu starten“: der offene Lauf wird abgelegt, ein neuer beginnt nicht mehr', () => {
    const solveMode = makeSolveMode();
    const recorded = new Subject<any>();
    const c = makeComponent({}, solveMode, { recordSessionToServer: () => recorded });
    c.run.activeGameState.set({ lives: 2, solved: 2, chainIndex: 2, seed: 'seed-xyz', maxRatingReached: 1100 });
    c.archiveAndStartNew();
    c.ngOnDestroy();
    recorded.next(null);
    expect(c.run.activeGameState()).withContext('offener Lauf abgelegt').toBeNull();
    expectNoRun(c, solveMode);
  });
});
