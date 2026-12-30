import { Injector, runInInjectionContext } from '@angular/core';
import { WoodpeckerService } from '../woodpecker/woodpecker.service';
import { WoodpeckerStatsDialogComponent } from '../woodpecker/woodpecker-stats-dialog.component';
import { WoodpeckerDeadlinePrompt } from '../woodpecker/woodpecker-deadline-dialog.component';
import { woodpeckerDailyGoal, woodpeckerSchedule } from '../woodpecker/woodpecker-stats.util';
import { of, Subject, throwError } from 'rxjs';
import { discardPeriodicTasks, fakeAsync, flush, tick } from '@angular/core/testing';
import { BookPuzzleComponent } from './book-puzzle.component';
import { saveBookOffline, getDailyOffline, saveDailyOffline } from './book-offline.util';
import { CourseLanguageService } from '../courses/course-language.service';
import { formatUtcDate, shiftDailyDate } from './book-nav.util';
import { HttpErrorResponse } from '@angular/common/http';
import { isServerRestartError } from '../../core/server-restart.service';

/**
 * Charakterisierung der vier Modi des Buch-Lösers (Kurs, Wochenpost, Tagespuzzle, einzelnes Buch-Puzzle):
 * Laden der nächsten Aufgabe, Ergebnis melden, Navigation je Modus. Geschrieben gegen die ungeteilte Komponente
 * VOR der Zerlegung (Z18), damit der Schnitt in Modus-Strategien dasselbe Verhalten nachweist.
 */
const FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const P = (id: number, extra: Record<string, unknown> = {}): any => ({ id, fen: FEN, moves: 'e2e4 e7e5', bookFileName: 'b.pgn', ...extra });

function makeComponent(opts: { loggedIn?: boolean; params?: Record<string, string>; woodpecker?: any; deadlinePrompt?: any } = {}): any {
  const prefs: any = { boardTheme: 'green', pieceSet: 'cburnett', themeMode: 'fixed', stockfishDepth: 12, visualization: 0 };
  const stockfish: any = { init: () => Promise.resolve(), getEval: () => Promise.resolve('') };
  const params = opts.params ?? {};
  let paramHandler: ((pm: any) => void) | null = null;
  const pm = { get: (k: string) => params[k] ?? null, has: (k: string) => k in params };
  const route: any = {
    snapshot: { paramMap: pm, queryParamMap: { get: () => null } },
    paramMap: { subscribe: (fn: (pm: any) => void) => { paramHandler = fn; fn(pm); return { unsubscribe() {} }; } },
    emit: () => paramHandler?.(pm),
  };
  const puzzleService: any = {};
  const courseService: any = {
    getTranslations: () => of({ languages: [] }),
    getLink: jasmine.createSpy('getLink').and.returnValue(of({ linkedBookId: null, linkedDisplayName: null })),
    getEbookRefs: jasmine.createSpy('getEbookRefs').and.returnValue(of([])),
    getBookPuzzles: jasmine.createSpy('getBookPuzzles').and.returnValue(of([])),
  };
  const weeklyService: any = {};
  const router: any = { navigate: jasmine.createSpy('navigate'), url: '/puzzles/book/1' };
  const translate: any = { instant: (k: string) => k, currentLang: () => null, getFallbackLang: () => null };
  const auth: any = { isLoggedIn: opts.loggedIn ?? true };
  const snackbar: any = { info: jasmine.createSpy('info'), warn: jasmine.createSpy('warn'), success: jasmine.createSpy('success') };
  const offlineQueue: any = { enqueue: jasmine.createSpy('enqueue'), sendBefore: (_u: string, load: () => void) => load(), has: () => false };
  const challengeService: any = { resolve: () => of(null) };
  const longSolve: any = { resolve: (s: number) => of(s), leave: () => {} };
  const favorites: any = { contains: () => of(false), add: () => of(true), remove: () => of(false), count: () => of(0), list: () => of([]) };
  // Spielweise schon gemerkt → kein Dialog.
  const solveMode: any = {
    ensure: () => of('training'), get: () => 'training', set: () => {}, clear: () => {},
    levelFor: () => 0, modeForLevel: (l: number) => (l > 0 ? 'training' : 'easy'), openDialog: () => of({ mode: 'training' }),
  };
  const worksheets: any = { sendAndNotify: () => {} };
  const c: any = runInInjectionContext(
    Injector.create({ providers: [{ provide: WoodpeckerService, useValue: opts.woodpecker ?? {} },
      ...(opts.deadlinePrompt ? [{ provide: WoodpeckerDeadlinePrompt, useValue: opts.deadlinePrompt }] : [])] }),
    () => new BookPuzzleComponent(
    puzzleService, stockfish, prefs, route, {} as any, courseService, weeklyService,
    router, translate, auth, snackbar, offlineQueue, challengeService, longSolve, favorites,
    solveMode, worksheets, new CourseLanguageService(translate),
  ));
  c.__route = route;
  return c;
}

function offline<T>(fn: () => T): T {
  const spy = spyOnProperty(navigator, 'onLine', 'get').and.returnValue(false);
  try { return fn(); } finally { spy.and.callThrough(); }
}

describe('BookPuzzle Modus Kurs (Charakterisierung Z18)', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  function courseRes(puzzle: any, extra: Record<string, unknown> = {}): any {
    return { solvedCount: 3, total: 10, puzzle, completed: false, book: null, chapter: null, chapterName: null, ...extra };
  }

  it('ngOnInit /courses/:bookId/:mode lädt das nächste Puzzle, Partner-Kurs und E-Book-Verweise', () => {
    const c = makeComponent({ params: { bookId: '7', mode: 'random' } });
    c.courseService.getNext = jasmine.createSpy('getNext').and.returnValue(of(courseRes(P(11))));
    c.courseService.getLink.and.returnValue(of({ linkedBookId: 9, linkedDisplayName: 'Workbook' }));
    spyOn(c, 'setupPuzzle');
    c.ngOnInit();
    expect(c.inCourse).toBeTrue();
    expect(c.course.bookId).toBe(7);
    expect(c.course.modeKind).toBe('random');
    expect(c.courseService.getNext).toHaveBeenCalledWith(7, 'random', undefined, undefined, undefined, 'en');
    expect(c.puzzle.id).toBe(11);
    expect(c.course.solved).toBe(3);
    expect(c.course.total).toBe(10);
    expect(c.setupPuzzle).toHaveBeenCalledWith(c.puzzle);
    expect(c.courseService.getEbookRefs).toHaveBeenCalledWith(7);
    expect(c.course.linkedBookId).toBe(9);
    expect(c.course.linkedName).toBe('Workbook');
    c.course.switchToLinked();
    expect(c.router.navigate).toHaveBeenCalledWith(['/courses', 9, 'random']);
  });

  it('Kapitel-Route: getNext bekommt den Kapitel-Index', () => {
    const c = makeComponent({ params: { bookId: '7', mode: 'sequential', chapterIndex: '2' } });
    c.courseService.getNext = jasmine.createSpy('getNext').and.returnValue(of(courseRes(P(11))));
    spyOn(c, 'setupPuzzle');
    c.ngOnInit();
    expect(c.course.chapterIndex).toBe(2);
    expect(c.courseService.getNext).toHaveBeenCalledWith(7, 'sequential', undefined, undefined, 2, 'en');
  });

  it('1.088.1: ganzes Buch (/puzzles) und E-Book-Verweise erst NACH der ersten /next-Antwort, je Kurs einmal', () => {
    const c = makeComponent({ params: { bookId: '7', mode: 'sequential', chapterIndex: '2' } });
    const next$ = new Subject<any>();
    c.courseService.getNext = jasmine.createSpy('getNext').and.returnValue(next$);
    spyOn(c, 'setupPuzzle');
    c.ngOnInit();
    expect(c.courseService.getNext).toHaveBeenCalled();
    expect(c.courseService.getBookPuzzles).not.toHaveBeenCalled();
    expect(c.courseService.getEbookRefs).not.toHaveBeenCalled();
    next$.next(courseRes(P(11)));
    expect(c.courseService.getBookPuzzles).toHaveBeenCalledTimes(1);
    expect(c.courseService.getEbookRefs).toHaveBeenCalledOnceWith(7);
    // Die nächste Aufgabe lädt beides nicht erneut.
    c.courseService.getNext.and.returnValue(of(courseRes(P(12))));
    c.course.loadNext(11);
    expect(c.courseService.getBookPuzzles).toHaveBeenCalledTimes(1);
    expect(c.courseService.getEbookRefs).toHaveBeenCalledTimes(1);
  });

  it('1.088.1: schlägt die erste /next-Antwort fehl, laufen die Hintergrund-Aufrufe trotzdem', () => {
    const c = makeComponent({ params: { bookId: '7', mode: 'sequential' } });
    c.courseService.getNext = jasmine.createSpy('getNext').and.returnValue(throwError(() => new Error('down')));
    c.ngOnInit();
    expect(c.courseService.getEbookRefs).toHaveBeenCalledOnceWith(7);
    expect(c.courseService.getBookPuzzles).toHaveBeenCalledTimes(1);
  });

  it('abgeschlossen ohne vorheriges Puzzle → COURSE_DONE-Panel', () => {
    const c = makeComponent();
    c.inCourse = true; c.course.bookId = 7;
    c.courseService.getNext = () => of(courseRes(null, { completed: true }));
    c.course.loadNext();
    expect(c.course.completed).toBeTrue();
    expect(c.puzzle).toBeNull();
    expect(c.state).toBe('COURSE_DONE');
  });

  it('abgeschlossen nach gelöstem Puzzle → Brett bleibt stehen', () => {
    const c = makeComponent();
    c.inCourse = true; c.course.bookId = 7;
    c.puzzle = P(5); c.state = 'SOLVED';
    c.courseService.getNext = () => of(courseRes(null, { completed: true }));
    c.course.loadNext(5);
    expect(c.course.completed).toBeTrue();
    expect(c.puzzle.id).toBe(5);
    expect(c.state).toBe('SOLVED');
  });

  it('Netzfehler ohne Offline-Kopie → Ladefehler; „Erneut versuchen" lädt wieder', () => {
    const c = makeComponent();
    c.inCourse = true; c.course.bookId = 7;
    c.courseService.getNext = jasmine.createSpy('getNext').and.returnValue(throwError(() => new Error('x')));
    c.course.loadNext();
    expect(c.loadError).toBeTrue();
    expect(c.state).toBe('LOADING');
    c.retryLoad();
    expect(c.courseService.getNext).toHaveBeenCalledTimes(2);
  });

  it('Netzfehler mit Offline-Kopie → aus dem Cache bedient', () => {
    saveBookOffline('b.pgn', [P(1), P(2)], 7);
    const c = makeComponent();
    c.inCourse = true; c.course.bookId = 7;
    spyOn(c, 'setupPuzzle');
    c.courseService.getNext = () => throwError(() => new Error('x'));
    c.course.loadNext();
    expect(c.loadError).toBeFalse();
    expect(c.puzzle.id).toBe(1);
  });

  it('courseNext: sequenziell after=aktuelles, zufällig exclude=aktuelles', () => {
    const c = makeComponent();
    c.inCourse = true; c.course.bookId = 7; c.puzzle = P(4);
    spyOn(c.course as any, 'loadNext');
    c.course.next();
    expect(c.course.loadNext).toHaveBeenCalledWith(4, undefined);
    c.course.modeKind = 'random';
    c.course.next();
    expect(c.course.loadNext).toHaveBeenCalledWith(undefined, 4);
  });

  it('retryFailedCourse: Server-Topf auffüllen, dann weiter; Fehler → Warnung', () => {
    const c = makeComponent();
    c.inCourse = true; c.course.bookId = 7; c.course.completed = true;
    spyOn(c.course as any, 'loadNext');
    c.courseService.retryFailed = jasmine.createSpy('retryFailed').and.returnValue(of(undefined));
    c.course.retryFailed();
    expect(c.courseService.retryFailed).toHaveBeenCalledWith(7);
    expect(c.course.completed).toBeFalse();
    expect(c.course.loadNext).toHaveBeenCalledTimes(1);
    c.courseService.retryFailed = () => throwError(() => new Error('x'));
    c.course.retryFailed();
    expect(c.snackbar.warn).toHaveBeenCalled();
  });

  it('retryFailedCourse anonym: kein Server, einfach weiterladen', () => {
    const c = makeComponent({ loggedIn: false });
    c.inCourse = true; c.course.bookId = 7; c.course.completed = true;
    spyOn(c.course as any, 'loadNext');
    c.courseService.retryFailed = jasmine.createSpy('retryFailed');
    c.course.retryFailed();
    expect(c.courseService.retryFailed).not.toHaveBeenCalled();
    expect(c.course.completed).toBeFalse();
    expect(c.course.loadNext).toHaveBeenCalled();
  });

  it('restartCourse angemeldet: Server-Reset, Erfolgsmeldung, neu laden', () => {
    const c = makeComponent();
    c.inCourse = true; c.course.bookId = 7; c.course.completed = true;
    spyOn(c.course as any, 'loadNext');
    c.courseService.reset = jasmine.createSpy('reset').and.returnValue(of({}));
    c.course.restart();
    expect(c.courseService.reset).toHaveBeenCalledWith(7);
    expect(c.snackbar.success).toHaveBeenCalled();
    expect(c.course.completed).toBeFalse();
    expect(c.course.loadNext).toHaveBeenCalled();
  });

  it('restartCourse anonym: nur lokaler Fortschritt wird verworfen', () => {
    const c = makeComponent({ loggedIn: false });
    c.inCourse = true; c.course.bookId = 7;
    c.course.offlineSolvedIds.add(3);
    spyOn(c.course as any, 'loadNext');
    c.courseService.reset = jasmine.createSpy('reset');
    c.course.restart();
    expect(c.courseService.reset).not.toHaveBeenCalled();
    expect(c.course.offlineSolvedIds.size).toBe(0);
    expect(c.course.loadNext).toHaveBeenCalled();
  });

  it('recordCourseAttempt online: meldet Ergebnis und übernimmt den Serverstand (einmal je Durchgang)', () => {
    const c = makeComponent();
    c.inCourse = true; c.course.bookId = 7; c.puzzle = P(4); c.solveSeconds = 12;
    c.courseService.recordResult = jasmine.createSpy('recordResult').and.returnValue(of({ solvedCount: 5, total: 9 }));
    c.course.recordAttempt(true);
    c.course.recordAttempt(true);
    expect(c.courseService.recordResult).toHaveBeenCalledTimes(1);
    expect(c.courseService.recordResult).toHaveBeenCalledWith(7, 4, true, 'sequential', 12, undefined, 0, 'easy');
    expect(c.course.solved).toBe(5);
    expect(c.course.total).toBe(9);
  });

  it('recordCourseAttempt offline: Warteschlange + lokaler Zähler', () => {
    const c = makeComponent();
    c.inCourse = true; c.course.bookId = 7; c.puzzle = P(4); c.course.solved = 1; c.course.total = 3;
    offline(() => c.course.recordAttempt(true));
    expect(c.offlineQueue.enqueue).toHaveBeenCalledWith('POST', '/api/courses/7/results', jasmine.objectContaining({ bookPuzzleId: 4, solved: true }));
    expect(c.course.solved).toBe(2);
    expect(c.course.offlineSolvedIds.has(4)).toBeTrue();
  });
});

describe('BookPuzzle Modus Wochenpost (Charakterisierung Z18)', () => {
  beforeEach(() => sessionStorage.setItem('rookhub_weekly_mode_5', 'training'));
  afterEach(() => sessionStorage.removeItem('rookhub_weekly_mode_5'));

  it('ngOnInit /weekly/:id: Post laden, Fortschritt holen, beim ersten neuen Puzzle einsteigen', () => {
    const c = makeComponent({ params: { weeklyId: '5' } });
    c.weeklyService.getPlay = jasmine.createSpy('getPlay').and.returnValue(of({ title: 'W', puzzles: [P(0), P(1), P(2)] }));
    c.weeklyService.getProgress = () => of({ playedCount: 1, solvedCount: 1, totalSeconds: 30, trainingCount: 1, easyCount: 0, playedIndices: [0], completed: false });
    spyOn(c, 'setupPuzzle');
    c.ngOnInit();
    expect(c.inWeekly).toBeTrue();
    expect(c.weeklyService.getPlay).toHaveBeenCalledWith(5);
    expect(c.weekly.index).toBe(1);
    expect(c.puzzle.id).toBe(1);
    expect(c.weekly.played).toBe(1);
    expect(c.weekly.seconds).toBe(30);
    expect(c.setupPuzzle).toHaveBeenCalledWith(c.puzzle);
  });

  it('leerer Post → COURSE_DONE ohne Puzzle', () => {
    const c = makeComponent({ params: { weeklyId: '5' } });
    c.weeklyService.getPlay = () => of({ title: 'W', puzzles: [] });
    c.ngOnInit();
    expect(c.state).toBe('COURSE_DONE');
    expect(c.puzzle).toBeNull();
    expect(c.weekly.completed).toBeFalse();
  });

  it('weeklyNext über das Ende → abgeschlossen, letztes Puzzle bleibt', () => {
    const c = makeComponent();
    c.inWeekly = true; c.weekly.id = 5;
    c.weekly.puzzles = [P(0), P(1)];
    spyOn(c, 'setupPuzzle');
    c.weekly.loadAt(1);
    expect(c.puzzle.id).toBe(1);
    c.weekly.next();
    expect(c.weekly.completed).toBeTrue();
    expect(c.puzzle.id).toBe(1);
    expect(c.weekly.percent).toBe(100);
  });

  it('recordWeeklyAttempt online: meldet einmal je Puzzle mit Index und Spielweise', () => {
    const c = makeComponent();
    c.inWeekly = true; c.weekly.id = 5; c.puzzle = P(2); c.solveSeconds = 8;
    c.visualizationMode = 1;   // wirksame Stufe des Trainings-Modus (F2-010: gemeldet wird die wirksame Stufe)
    c.weeklyService.recordAttempt = jasmine.createSpy('recordAttempt').and.returnValue(of({ playedCount: 3, solvedCount: 2, totalSeconds: 40 }));
    c.weekly.recordAttempt(true);
    c.weekly.recordAttempt(true);
    expect(c.weeklyService.recordAttempt).toHaveBeenCalledTimes(1);
    expect(c.weeklyService.recordAttempt).toHaveBeenCalledWith(5, 2, true, 8, 0, 0, 0, 'training');
    expect(c.weekly.played).toBe(3);
    expect(c.weekly.seconds).toBe(40);
  });
});

describe('BookPuzzle Modus Tagespuzzle (Charakterisierung Z18)', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  it('online: lädt das Puzzle des Datums und legt es offline ab', () => {
    const c = makeComponent({ params: { date: '20260714' } });
    c.puzzleService.getDailyPuzzle = jasmine.createSpy('getDailyPuzzle').and.returnValue(of(P(42)));
    spyOn(c, 'setupPuzzle');
    c.ngOnInit();
    expect(c.daily.date).toBe('20260714');
    expect(c.puzzleService.getDailyPuzzle).toHaveBeenCalledWith('20260714');
    expect(c.puzzle.id).toBe(42);
    expect(getDailyOffline('20260714')?.id).toBe(42);
  });

  it('„today" wird zum heutigen UTC-Datum', () => {
    const c = makeComponent({ params: { date: 'today' } });
    c.puzzleService.getDailyPuzzle = jasmine.createSpy('getDailyPuzzle').and.returnValue(of(P(42)));
    spyOn(c, 'setupPuzzle');
    c.ngOnInit();
    expect(c.daily.date).toBe(formatUtcDate(new Date()));
  });

  it('Fehler mit Offline-Kopie → aus dem Cache; ohne → Ladefehler', () => {
    saveDailyOffline('20260714', P(42));
    const c = makeComponent();
    spyOn(c, 'setupPuzzle');
    c.puzzleService.getDailyPuzzle = () => throwError(() => new Error('x'));
    c.daily.load('20260714');
    expect(c.puzzle.id).toBe(42);
    expect(c.loadError).toBeFalse();
    c.daily.load('20260715');
    expect(c.puzzle).toBeNull();
    expect(c.loadError).toBeTrue();
  });

  it('offline: direkt aus dem Cache, ohne Netz', () => {
    saveDailyOffline('20260714', P(42));
    const c = makeComponent();
    spyOn(c, 'setupPuzzle');
    c.puzzleService.getDailyPuzzle = jasmine.createSpy('getDailyPuzzle');
    offline(() => c.daily.load('20260714'));
    expect(c.puzzleService.getDailyPuzzle).not.toHaveBeenCalled();
    expect(c.puzzle.id).toBe(42);
  });

  it('Datums-Navigation: zurück immer, vor nur bis heute', () => {
    const c = makeComponent();
    c.daily.date = '20260714';
    c.daily.prev();
    expect(c.router.navigate).toHaveBeenCalledWith(['/puzzles/daily', shiftDailyDate('20260714', -1)]);
    c.daily.next();
    expect(c.router.navigate).toHaveBeenCalledWith(['/puzzles/daily', shiftDailyDate('20260714', 1)]);
    c.router.navigate.calls.reset();
    c.daily.date = formatUtcDate(new Date());
    expect(c.daily.canGoForward).toBeFalse();
    c.daily.next();
    expect(c.router.navigate).not.toHaveBeenCalled();
  });
});

describe('BookPuzzle Modus einzelnes Buch-Puzzle (Charakterisierung Z18)', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  it('ngOnInit /puzzles/book/:id lädt das Puzzle', () => {
    const c = makeComponent({ params: { id: '42' } });
    c.puzzleService.getBookPuzzleById = jasmine.createSpy('getBookPuzzleById').and.returnValue(of(P(42)));
    spyOn(c, 'setupPuzzle');
    c.ngOnInit();
    expect(c.puzzleService.getBookPuzzleById).toHaveBeenCalledWith(42, 'en');
    expect(c.puzzle.id).toBe(42);
    expect(c.browseInBook).toBeTrue();
  });

  it('nächstes/zufälliges im Buch online: Server fragen, URL nachziehen', () => {
    const c = makeComponent();
    c.puzzle = P(42);
    spyOn(c, 'setupPuzzle');
    c.puzzleService.getNextBookPuzzle = jasmine.createSpy('next').and.returnValue(of(P(43)));
    c.puzzleService.getRandomBookPuzzle = jasmine.createSpy('random').and.returnValue(of(P(50)));
    c.book.next();
    expect(c.puzzleService.getNextBookPuzzle).toHaveBeenCalledWith(42, 'en');
    expect(c.router.navigate).toHaveBeenCalledWith(['/puzzles/book', 43]);
    expect(c.puzzle.id).toBe(43);
    expect(c.book.navLoading).toBeFalse();
    c.book.random();
    expect(c.puzzleService.getRandomBookPuzzle).toHaveBeenCalledWith(43, 'en');
    expect(c.puzzle.id).toBe(50);
  });

  it('Fehler beim Blättern gibt den Knopf wieder frei', () => {
    const c = makeComponent();
    c.puzzle = P(42);
    c.puzzleService.getNextBookPuzzle = () => throwError(() => new Error('x'));
    c.book.next();
    expect(c.book.navLoading).toBeFalse();
    expect(c.puzzle.id).toBe(42);
  });

  it('offline: nächstes aus dem gespeicherten Buch (mit Umlauf am Ende)', () => {
    saveBookOffline('b.pgn', [P(1), P(2), P(3)]);
    const c = makeComponent();
    c.puzzle = P(3);
    spyOn(c, 'setupPuzzle');
    offline(() => {
      c.book.next();
      expect(c.puzzle.id).toBe(1);
      c.book.random();
      expect(c.puzzle.id).not.toBe(1);
    });
  });

  it('offline ohne gespeichertes Buch: Hinweis, Puzzle bleibt', () => {
    const c = makeComponent();
    c.puzzle = P(3, { bookFileName: 'nicht-da.pgn' });
    offline(() => c.book.next());
    expect(c.snackbar.info).toHaveBeenCalled();
    expect(c.puzzle.id).toBe(3);
  });
});

describe('BookPuzzle Weiter-Ziel je Modus (Charakterisierung Z18)', () => {
  function spied(): any {
    const c = makeComponent();
    spyOn(c.course as any, 'next');
    spyOn(c.weekly as any, 'next');
    spyOn(c.book as any, 'next');
    return c;
  }
  const calls = (c: any) => [c.course.next.calls.count(), c.weekly.next.calls.count(), c.book.next.calls.count()];

  it('failedNext: Kurs → courseNext, Wochenpost → weeklyNext, Buch → nextInBook, Tagespuzzle → Zufallspuzzles', () => {
    let c = spied(); c.inCourse = true; c.failedNext(); expect(calls(c)).toEqual([1, 0, 0]);
    c = spied(); c.inWeekly = true; c.failedNext(); expect(calls(c)).toEqual([0, 1, 0]);
    c = spied(); c.failedNext(); expect(calls(c)).toEqual([0, 0, 1]);
    expect(c.router.navigate).not.toHaveBeenCalledWith(['/puzzles']);
    c = spied(); c.daily.date = '20260714'; c.failedNext(); expect(calls(c)).toEqual([0, 0, 0]);
    expect(c.router.navigate).toHaveBeenCalledWith(['/puzzles']);
  });

  it('solvedAutoNextPublic: wie failedNext, geteiltes Einzel-Puzzle bleibt stehen', () => {
    let c = spied(); c.inCourse = true; c.solvedAutoNextPublic(); expect(calls(c)).toEqual([1, 0, 0]);
    c = spied(); c.inWeekly = true; c.solvedAutoNextPublic(); expect(calls(c)).toEqual([0, 1, 0]);
    c = spied(); c.solvedAutoNextPublic(); expect(calls(c)).toEqual([0, 0, 1]);
    c = spied(); c.singlePuzzle = true; c.solvedAutoNextPublic(); expect(calls(c)).toEqual([0, 0, 0]);
    c = spied(); c.daily.date = '20260714'; c.solvedAutoNextPublic(); expect(calls(c)).toEqual([0, 0, 0]);
    // Tagespuzzle: „Nächstes Puzzle“ startet die Zufallspuzzles wie „Puzzles lösen“ auf der Startseite.
    expect(c.router.navigate).toHaveBeenCalledWith(['/puzzles']);
  });

  it('Enter nach dem Lösen: Wochenpost/Kurs/Buch-Blättern; Tagespuzzle tut nichts', () => {
    const press = (c: any) => {
      const e = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true });
      Object.defineProperty(e, 'target', { value: document.body });
      c.onKeyDown(e);
      return e.defaultPrevented;
    };
    let c = spied(); c.state = 'SOLVED'; c.inWeekly = true; expect(press(c)).toBeTrue(); expect(calls(c)).toEqual([0, 1, 0]);
    c = spied(); c.state = 'SOLVED'; c.inCourse = true; expect(press(c)).toBeTrue(); expect(calls(c)).toEqual([1, 0, 0]);
    c = spied(); c.state = 'SOLVED'; expect(press(c)).toBeTrue(); expect(calls(c)).toEqual([0, 0, 1]);
    c = spied(); c.state = 'SOLVED'; c.book.navLoading = true; expect(press(c)).toBeTrue(); expect(calls(c)).toEqual([0, 0, 0]);
    c = spied(); c.state = 'SOLVED'; c.daily.date = '20260714'; expect(press(c)).toBeFalse(); expect(calls(c)).toEqual([0, 0, 0]);
  });

});

/**
 * P-1 (Codereview F2-005): der erste Fehlzug meldet sofort — in allen vier Modi des Buch-Lösers. Danach ist
 * Weiterspielen Übung: Zurücksetzen, „Nochmal“ und Mausrutscher melden nichts, ein späteres Lösen zählt nicht als
 * gelöst. Vorher meldeten Kurs und Einzel-Buchpuzzle erst Matt/Aufgeben (Zurücksetzen löschte den Fehlzug), das
 * Tagespuzzle zählte den Mausrutscher zusätzlich als Fehlversuch.
 */
describe('BookPuzzle erster Fehlzug meldet sofort (P-1)', () => {
  const LINE = (id: number) => P(id, { moves: 'e2e4 e7e5 g1f3 b8c6' });
  const AFTER_E5 = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w';
  function start(c: any, puzzle: any): void {
    // Antwort auf den Fehlzug a7a6: Sf3 (legal) — der Buch-Löser wertet einen Engine-Fehler sonst als verloren.
    // Die Buchlinie (nach 1...e5) steht für Schwarz klar besser als a6 — sonst wäre a6 „auch gut“ (1.083.0) und die
    // Meldung bliebe aufgeschoben.
    c.stockfish.getBestMove = (fen: string) => Promise.resolve({ move: 'g1f3', eval: fen.startsWith(AFTER_E5) ? '-0.5' : '0.3' });
    c.puzzle = puzzle;
    c.setupPuzzle(puzzle);
    tick(600);   // Setup-Zug e2e4; Schwarz löst mit e7e5, dann b8c6
  }
  const wrong = (c: any) => { c.onMoveMade({ orig: 'a7', dest: 'a6' }); tick(500); };
  const solve = (c: any) => {
    c.onMoveMade({ orig: 'e7', dest: 'e5' }); tick(400);
    c.onMoveMade({ orig: 'b8', dest: 'c6' }); tick(400);
  };
  function done(c: any) { c.ngOnDestroy(); discardPeriodicTasks(); }

  it('Kurs: Fehlzug meldet sofort; Zurücksetzen + Lösen meldet nichts mehr', fakeAsync(() => {
    const c = makeComponent();
    c.inCourse = true; c.course.bookId = 7;
    const results: boolean[] = [];
    c.courseService.recordResult = jasmine.createSpy('recordResult')
      .and.callFake((_b: number, _p: number, solved: boolean) => { results.push(solved); return of({ solvedCount: 0, total: 9 }); });
    start(c, LINE(4));
    wrong(c);
    expect(results).toEqual([false]);
    c.resetPuzzle(); tick(600);
    solve(c);
    expect(c.state).toBe('SOLVED');
    expect(results).toEqual([false]);
    done(c);
  }));

  it('Kurs: das nächste Puzzle ist wieder meldbar', fakeAsync(() => {
    const c = makeComponent();
    c.inCourse = true; c.course.bookId = 7;
    const results: boolean[] = [];
    c.courseService.recordResult = jasmine.createSpy('recordResult')
      .and.callFake((_b: number, _p: number, solved: boolean) => { results.push(solved); return of({ solvedCount: 0, total: 9 }); });
    start(c, LINE(4));
    wrong(c);
    start(c, LINE(5));
    solve(c);
    expect(results).toEqual([false, true]);
    done(c);
  }));

  describe('Woodpecker: Mausrutscher verzeiht den ersten Fehlzug (1.124.0)', () => {
    let calls: { solved: boolean; seconds: number; hints: number }[];
    beforeEach(() => localStorage.removeItem('rookhub_woodpecker_slips'));
    afterEach(() => localStorage.removeItem('rookhub_woodpecker_slips'));
    function wp(id = 142) {
      const c = makeComponent();
      c.inWoodpecker = true; c.woodpecker.planId = 1; c.woodpecker.plan = { cycles: [{ number: 6 }] };
      calls = [];
      c.woodpeckerService.recordAttempt = (_p: number, _id: number, solved: boolean, seconds: number, hints: number) => {
        calls.push({ solved, seconds, hints });
        return of({ cycles: [{ number: 6 }] });
      };
      start(c, LINE(id));
      return c;
    }
    const solved = () => calls.map(x => x.solved);

    it('Fehlzug → Mausrutscher → gelöst; Tipp und Uhr laufen weiter', fakeAsync(() => {
      const c = wp();
      c.showNextHint();
      wrong(c);
      expect(calls).toEqual([]);
      expect(c.canForgiveSlip).toBeTrue();
      c.mouseslip();
      expect([c.wrongMoveCount, c.hintLevel, c.canForgiveSlip]).toEqual([0, 1, false]);
      solve(c);
      expect(calls.length).toBe(1);
      expect([calls[0].solved, calls[0].hints]).toEqual([true, 1]);
      done(c);
    }));

    it('schon vor der Antwort gedrückt: ebenso', fakeAsync(() => {
      const c = wp();
      c.onMoveMade({ orig: 'a7', dest: 'a6' });
      c.mouseslip(); tick(500);
      solve(c);
      expect(solved()).toEqual([true]);
      done(c);
    }));

    it('nur einmal je Aufgabe: zweiter Fehlzug zählt, auch nach Zurücksetzen und Neuladen', fakeAsync(() => {
      let c = wp();
      wrong(c); c.mouseslip(); wrong(c);
      expect(solved()).toEqual([false]);
      done(c);

      localStorage.removeItem('rookhub_woodpecker_slips');
      c = wp();
      wrong(c); c.mouseslip();
      c.resetPuzzle(); tick(600);
      expect(calls).toEqual([]);
      wrong(c);
      expect(solved()).toEqual([false]);
      c.mouseslip(); solve(c);
      expect(solved()).toEqual([false]);
      done(c);

      c = wp();   // Seite neu geladen, Verzeihen schon verbraucht
      wrong(c);
      expect(solved()).toEqual([false]);
      done(c);
    }));

    const after: [string, (c: any) => void][] = [
      ['weitergezogen', c => { c.onMoveMade({ orig: 'h7', dest: 'h6' }); }],
      ['Tipp zur Widerlegung', c => c.showNextHint()],
      ['Aufgeben', c => c.giveUp()],
      ['Zurücksetzen', c => c.resetPuzzle()],
      ['Verlassen', c => c.leaveAttempt()],
    ];
    for (const [name, act] of after) {
      it(`${name} nach dem Fehlzug: einmal verfehlt, mit der Zeit des Fehlzugs`, fakeAsync(() => {
        const c = wp();
        wrong(c);
        const seconds = c.slipHold.seconds;
        c.elapsedSeconds = seconds + 500;
        act(c);
        expect(calls).toEqual([{ solved: false, seconds, hints: 0 }]);
        expect(c.canForgiveSlip).toBeFalse();
        c.mouseslip(); tick(600);
        expect(calls.length).toBe(1);
        done(c);
      }));
    }

    it('nach dem Verzeihen verlassen: kein Versuch; aufgeben: verfehlt', fakeAsync(() => {
      let c = wp(1);
      wrong(c); c.mouseslip(); done(c);
      expect(calls).toEqual([]);
      c = wp(2);
      wrong(c); c.mouseslip(); c.giveUp();
      expect(solved()).toEqual([false]);
      done(c);
    }));

    it('Neuladen statt Mausrutscher: der Fehlversuch geht in die Warteschlange, einmal', fakeAsync(() => {
      const c = wp();
      const enqueue = c.offlineQueue.enqueue = jasmine.createSpy('enqueue').and.returnValue(true);
      c.onPageHide();
      expect(enqueue).not.toHaveBeenCalled();
      wrong(c);
      c.onPageHide();
      expect(enqueue).toHaveBeenCalledTimes(1);
      expect(enqueue.calls.mostRecent().args[2].solved).toBeFalse();
      c.mouseslip(); solve(c);
      expect(calls).toEqual([]);
      expect(enqueue).toHaveBeenCalledTimes(1);
      done(c);
    }));
  });

  it('Tagespuzzle: Fehlzug meldet ✗; Mausrutscher und späteres Lösen melden nichts', fakeAsync(() => {
    const c = makeComponent();
    c.daily.date = '20260714';
    const calls: boolean[] = [];
    c.puzzleService.recordBookAttempt = (_id: number, solved: boolean) => { calls.push(solved); return of(null); };
    start(c, LINE(42));
    wrong(c);
    expect(calls).toEqual([false]);
    c.mouseslip();
    solve(c);
    expect(c.state).toBe('SOLVED');
    expect(calls).toEqual([false]);
    done(c);
  }));

  it('Tagespuzzle: Zurücksetzen nach richtigen Zügen bleibt ein Fehlversuch (wie bisher), danach nichts mehr', fakeAsync(() => {
    const c = makeComponent();
    c.daily.date = '20260714';
    const calls: boolean[] = [];
    c.puzzleService.recordBookAttempt = (_id: number, solved: boolean) => { calls.push(solved); return of(null); };
    start(c, LINE(42));
    c.onMoveMade({ orig: 'e7', dest: 'e5' }); tick(400);
    c.resetPuzzle(); tick(600);
    solve(c);
    expect(calls).toEqual([false]);
    done(c);
  }));

  it('Wochenpost: Fehlzug meldet einmal mit 1 Fehlzug; Lösen nach Mausrutscher meldet nichts', fakeAsync(() => {
    sessionStorage.setItem('rookhub_weekly_mode_5', 'training');
    const c = makeComponent();
    c.inWeekly = true; c.weekly.id = 5;
    c.weeklyService.recordAttempt = jasmine.createSpy('recordAttempt').and.returnValue(of({ playedCount: 1, solvedCount: 0, totalSeconds: 3 }));
    start(c, LINE(2));
    wrong(c);
    expect(c.weeklyService.recordAttempt).toHaveBeenCalledTimes(1);
    expect(c.weeklyService.recordAttempt.calls.mostRecent().args[2]).toBeFalse();   // solved
    expect(c.weeklyService.recordAttempt.calls.mostRecent().args[5]).toBe(1);       // wrongAttempts
    c.mouseslip();
    solve(c);
    expect(c.weeklyService.recordAttempt).toHaveBeenCalledTimes(1);
    sessionStorage.removeItem('rookhub_weekly_mode_5');
    done(c);
  }));

  it('Einzel-Buchpuzzle: Fehlzug meldet sofort, „Nochmal“ und Lösen danach nicht', fakeAsync(() => {
    const c = makeComponent();
    const calls: boolean[] = [];
    c.puzzleService.recordBookAttempt = (_id: number, solved: boolean) => { calls.push(solved); return of(null); };
    start(c, LINE(9));
    wrong(c);
    expect(calls).toEqual([false]);
    c.giveUp();
    c.retry(); tick(600);
    solve(c);
    expect(calls).toEqual([false]);
    done(c);
  }));

  it('Kurs: Fehlzug → „Ganze Partie“ → „Zurück zum Puzzle“ → Lösen meldet nichts mehr (F1-012)', fakeAsync(() => {
    const c = makeComponent();
    c.inCourse = true; c.course.bookId = 7;
    const results: boolean[] = [];
    c.courseService.recordResult = jasmine.createSpy('recordResult')
      .and.callFake((_b: number, _p: number, solved: boolean) => { results.push(solved); return of({ solvedCount: 0, total: 9 }); });
    start(c, LINE(4));
    wrong(c);
    expect(results).toEqual([false]);
    c.enterReview();
    c.exitReview(); tick(600);
    solve(c);
    expect(c.state).toBe('SOLVED');
    expect(results).toEqual([false]);
    done(c);
  }));

  it('fehlerfrei gelöst: eine Meldung „gelöst“ (Einzel-Buchpuzzle)', fakeAsync(() => {
    const c = makeComponent();
    const calls: boolean[] = [];
    c.puzzleService.recordBookAttempt = (_id: number, solved: boolean) => { calls.push(solved); return of(null); };
    start(c, LINE(9));
    solve(c);
    expect(calls).toEqual([true]);
    done(c);
  }));
});

/**
 * Codereview F2-010: im Wochenpost ließ sich über ⋮ → Einstellungen die Stufe 0 (Figuren ziehbar) wählen, gemeldet
 * wurde aber weiter die beim Laden gewählte Spielweise („training“). Gemeldet wird jetzt die WIRKSAME Stufe, und die
 * Wochenpost-Stufe überschreibt nicht mehr die eigene, globale Visualisierungs-Einstellung.
 */
describe('BookPuzzle Wochenpost meldet die wirksame Stufe (F2-010)', () => {
  function weekly(): any {
    const c = makeComponent();
    c.inWeekly = true; c.weekly.id = 5; c.weekly.mode = 'training'; c.puzzle = P(2); c.solveSeconds = 8;
    c.visualizationMode = 1;
    c.prefs.setVisualization = jasmine.createSpy('setVisualization');
    c.weeklyService.recordAttempt = jasmine.createSpy('recordAttempt').and.returnValue(of({ playedCount: 1, solvedCount: 1, totalSeconds: 8 }));
    return c;
  }

  it('Training gewählt, im Dialog auf Stufe 0 gestellt → gemeldet wird „easy“', () => {
    const c = weekly();
    c.settings.setVisualizationLevel(0);
    c.weekly.recordAttempt(true);
    expect(c.weeklyService.recordAttempt.calls.mostRecent().args[7]).toBe('easy');
  });

  it('Training mit wirksamer Stufe ≥ 1 bleibt „training“', () => {
    const c = weekly();
    c.weekly.recordAttempt(true);
    expect(c.weeklyService.recordAttempt.calls.mostRecent().args[7]).toBe('training');
  });

  it('der Stufenwechsel im Wochenpost schreibt die globale Einstellung nicht', () => {
    const c = weekly();
    c.settings.setVisualizationLevel(0);
    expect(c.prefs.setVisualization).not.toHaveBeenCalled();
    expect(c.visualizationMode).toBe(0);
  });

  it('außerhalb des Wochenposts wird die Stufe wie bisher gespeichert', () => {
    const c = weekly();
    c.inWeekly = false;
    c.settings.setVisualizationLevel(2);
    expect(c.prefs.setVisualization).toHaveBeenCalledWith(2);
  });
});

describe('BookPuzzle Tagespuzzle schickt die Startmarke (A2-014)', () => {
  it('meldet den Versuch mit der Marke vom Laden — online und im Offline-Body', () => {
    const c = makeComponent();
    c.daily.date = '20260714';
    c.puzzle = P(42, { startToken: 'marke' });
    c.puzzleService.recordBookAttempt = jasmine.createSpy('recordBookAttempt').and.returnValue(of(null));
    c.book.recordAttempt(true);
    expect(c.puzzleService.recordBookAttempt.calls.mostRecent().args[5]).toBe('marke');

    const d = makeComponent();
    d.daily.date = '20260714';
    d.puzzle = P(43, { startToken: 'marke2' });
    offline(() => d.book.recordAttempt(true));
    expect(d.offlineQueue.enqueue).toHaveBeenCalledWith('POST', '/api/book-puzzles/43/attempt', jasmine.objectContaining({ startToken: 'marke2' }));
  });

  it('außerhalb des Tagespuzzles geht keine Marke mit', () => {
    const c = makeComponent();
    c.puzzle = P(9, { startToken: 'fremd' });
    c.puzzleService.recordBookAttempt = jasmine.createSpy('recordBookAttempt').and.returnValue(of(null));
    c.book.recordAttempt(true);
    expect(c.puzzleService.recordBookAttempt.calls.mostRecent().args[5]).toBeNull();
  });
});

describe('BookPuzzle Modus Woodpecker (0.882.0: dieselbe Oberfläche wie im Kurs)', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  const plan = (over: Record<string, unknown> = {}): any => ({
    id: 3, name: 'WP', createdAt: '', completedAt: null, books: [], setSize: 10, availableCount: 100,
    currentCycle: 2, maxCycles: 7, status: 'solving', nextCycleAt: null,
    cycles: [
      { number: 1, targetDays: 28, startedAt: '', deadline: '', finishedAt: '', attempted: 10, solved: 8, timeSeconds: 600 },
      { number: 2, targetDays: 14, startedAt: '', deadline: new Date(Date.now() + 14 * 86_400_000).toISOString(), finishedAt: null, attempted: 4, solved: 4, timeSeconds: 100 },
    ],
    ...over,
  });
  // Ta8# — ein Zug, Weiß am Zug.
  const WP = { id: 501, lineId: 'l', bookFileName: 'wp.pgn', round: '1', fen: '6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1', moves: 'a1a8', startPly: -1 };

  function make(next: any) {
    const svc: any = {
      next: jasmine.createSpy('next').and.returnValue(next),
      recordAttempt: jasmine.createSpy('recordAttempt').and.returnValue(
        of(plan({ cycles: [plan().cycles[0], { ...plan().cycles[1], attempted: 5 }] }))),
    };
    const c = makeComponent({ params: { planId: '3' }, woodpecker: svc });
    // Echter Lös-Automat: die Engine-Bewertung beim Start bleibt offen (im Test nicht nötig).
    c.stockfish.getBestMove = () => new Promise(() => {});
    c.ngOnInit();
    return { c, svc };
  }

  it('ngOnInit /woodpecker/:planId/solve lädt die nächste Aufgabe des Plans in den Kurs-Löser', () => {
    const { c, svc } = make(of({ puzzle: { ...WP }, plan: plan() }));
    expect(c.inWoodpecker).toBeTrue();
    expect(c.inCourse).toBeFalse();
    expect(c.standalone).toBeFalse();
    expect(svc.next).toHaveBeenCalledWith(3, 'en');   // mit Sprachwahl wie im Kurs
    expect(c.puzzle.id).toBe(501);
    expect(c.state).toBe('AWAITING_USER_MOVE');
    expect(c.woodpecker.plan.name).toBe('WP');
    expect(c.woodpecker.percent).toBe(40);
    expect(c.woodpecker.daysLeft).toBe(14);
    expect(c.lang.enabled).toBeTrue();
    expect(c.solveModes.scope).toBe('woodpecker:3');
  });

  it('richtiger Zug löst und meldet einmal als gelöst; der Kopf übernimmt den Serverstand', () => {
    const { c, svc } = make(of({ puzzle: { ...WP }, plan: plan() }));
    c.onMoveMade({ orig: 'a1', dest: 'a8' });
    expect(c.state).toBe('SOLVED');
    expect(svc.recordAttempt).toHaveBeenCalledOnceWith(3, 501, true, jasmine.any(Number), 0, 2);
    expect(c.woodpecker.cycle.attempted).toBe(5);
    c.ngOnDestroy();
  });

  // Issue 36: Zyklus mit vertauschten Farben.
  describe('vertauschte Farben', () => {
    const swapPlan = (over: Record<string, unknown> = {}) =>
      plan({ cycles: [plan().cycles[0], { ...plan().cycles[1], colorsSwapped: true }], ...over });
    const COMMENTED = { ...WP, moveComments: { 0: 'Turm nach a8, matt.' }, moveShapes: '{"0":[{"o":"a8","b":"green"}]}' };

    it('gelöst wird die gespiegelte Aufgabe, der Löser sitzt unten; gemeldet wird dieselbe', () => {
      const { c, svc } = make(of({ puzzle: { ...COMMENTED }, plan: swapPlan() }));
      expect(c.puzzle.fen).toBe('r5k1/5ppp/8/8/8/8/5PPP/6K1 b - - 0 1');
      expect(c.orientation).toBe('black');
      expect(c.turnColor).toBe('black');
      expect(c.swap.showsSwapped).toBeTrue();
      expect(c.puzzle.moveComments).toBeUndefined();   // kein Text mit fremden Feldern neben dem Brett
      expect(c.swap.offersOriginal).toBeFalse();       // vor dem Lösen auch kein Weg dorthin
      c.onMoveMade({ orig: 'a8', dest: 'a1' });
      expect(c.state).toBe('SOLVED');
      expect(svc.recordAttempt).toHaveBeenCalledOnceWith(3, 501, true, jasmine.any(Number), 0, 2);
      expect(c.lastSolved.fen).toBe(WP.fen);           // „Letztes Puzzle“ = Original
      expect(c.lastSolved.moves).toBe('a1a8');
      expect(c.lastSolved.orientation).toBe('white');
      c.ngOnDestroy();
    });

    it('nach dem Lösen: Kommentar nur mit der Originalstellung, zurück und „Nochmal“ wieder gespiegelt', () => {
      const { c, svc } = make(of({ puzzle: { ...COMMENTED }, plan: swapPlan() }));
      c.onMoveMade({ orig: 'a8', dest: 'a1' });
      expect(c.swap.offersOriginal).toBeTrue();
      expect(c.moveComment ?? '').toBe('');
      c.toggleOriginal();
      expect(c.swap.showsOriginal).toBeTrue();
      expect(c.orientation).toBe('white');
      expect(c.boardFen.split(' ')[0]).toBe('R5k1/5ppp/8/8/8/8/5PPP/6K1');
      expect(c.moveComment).toContain('Turm nach a8');
      expect(c.solvedCountdown).toBe(0);
      c.toggleOriginal();
      expect(c.swap.showsSwapped).toBeTrue();
      expect(c.orientation).toBe('black');
      expect(c.boardFen.split(' ')[0]).toBe('6k1/5ppp/8/8/8/8/5PPP/r5K1');
      expect(c.moveComment ?? '').toBe('');
      c.toggleOriginal();
      c.setupPuzzle(c.puzzle);
      expect(c.swap.showsSwapped).toBeTrue();
      expect(c.state).toBe('AWAITING_USER_MOVE');
      expect(c.orientation).toBe('black');
      expect(svc.recordAttempt).toHaveBeenCalledTimes(1);
      c.ngOnDestroy();
    });

    it('nur eine Einleitung: die Originalstellung zeigt sie am Anfang der Aufgabe', () => {
      const { c } = make(of({ puzzle: { ...WP, comment: 'Weiß zieht nach a8.' }, plan: swapPlan() }));
      c.onMoveMade({ orig: 'a8', dest: 'a1' });
      expect(c.comments.lines).toEqual([]);
      c.toggleOriginal();
      expect(c.boardFen.split(' ')[0]).toBe(WP.fen.split(' ')[0]);
      expect(c.comments.lines).toEqual(['Weiß zieht nach a8.']);
      c.ngOnDestroy();
    });

    // Drei Halbzüge, kein Text am letzten: im normalen Zyklus stand er beim Lösen da, hier erst hinter dem Knopf.
    const LONG = { ...WP, moves: 'a1a7 h7h6 a7a8' };
    const solveLong = (puzzle: any, swapped: boolean) => {
      const { c } = make(of({ puzzle, plan: swapped ? swapPlan() : plan() }));
      c.onMoveMade(swapped ? { orig: 'a8', dest: 'a2' } : { orig: 'a1', dest: 'a7' });
      for (let i = 0; i < 50 && c.state !== 'AWAITING_USER_MOVE'; i++) tick(100);
      c.onMoveMade(swapped ? { orig: 'a2', dest: 'a1' } : { orig: 'a7', dest: 'a8' });
      expect(c.state).toBe('SOLVED');
      const seconds = c.solvedCountdown;
      if (swapped) expect(c.swap.offersOriginal).toBeTrue();
      c.ngOnDestroy();
      discardPeriodicTasks();
      flush();
      return seconds;
    };

    it('Kommentar nur an einem früheren Zug: bleibt nach dem Lösen stehen (normaler Zyklus: Auto-Weiter)', fakeAsync(() => {
      const puzzle = { ...LONG, moveComments: { 0: 'Der Turm geht auf die 7. Reihe.' } };
      expect(solveLong({ ...puzzle }, true)).toBe(0);
      expect(solveLong({ ...puzzle }, false)).toBe(2);
    }));

    it('nur Einleitung, Floskel oder Partieangabe: Auto-Weiter wie sonst', fakeAsync(() => {
      for (const over of [{ comment: 'Away + Material' }, { moveComments: { 0: '✔' } }, { moveComments: { 2: 'Bayer - Kuenitz, Wiesbaden, 2015.' } }])
        expect(solveLong({ ...LONG, ...over }, true)).withContext(JSON.stringify(over)).toBe(2);
    }));

    it('Analyse öffnet, was auf dem Brett steht, und sagt es dazu', () => {
      const { c } = make(of({ puzzle: { ...COMMENTED }, plan: swapPlan() }));
      c.jump.current();
      let q = c.router.navigate.calls.mostRecent().args[1].queryParams;
      expect([q.fen, q.moves, q.orientation]).toEqual(['r5k1/5ppp/8/8/8/8/5PPP/6K1 b - - 0 1', 'a8a1', 'black']);
      expect(q.sub).toContain('woodpecker.swap.badge');
      c.onMoveMade({ orig: 'a8', dest: 'a1' });
      c.toggleOriginal();
      c.jump.current();
      q = c.router.navigate.calls.mostRecent().args[1].queryParams;
      expect([q.fen, q.orientation]).toEqual([WP.fen, 'white']);
      expect(q.sub ?? '').not.toContain('woodpecker.swap.badge');
      c.ngOnDestroy();
    });

    it('ohne Kommentar kein Knopf; Quiz, Erklärlinie und normaler Zyklus bleiben, wie sie sind', () => {
      let { c } = make(of({ puzzle: { ...WP }, plan: swapPlan() }));
      c.onMoveMade({ orig: 'a8', dest: 'a1' });
      expect(c.swap.offersOriginal).toBeFalse();
      c.ngOnDestroy();
      ({ c } = make(of({ puzzle: { ...COMMENTED, isInfoOnly: true }, plan: swapPlan() })));
      expect(c.puzzle.fen).toBe(WP.fen);
      expect(c.swap.showsSwapped).toBeFalse();
      c.ngOnDestroy();
      ({ c } = make(of({ puzzle: { ...COMMENTED }, plan: plan() })));
      expect(c.puzzle.fen).toBe(WP.fen);
      c.ngOnDestroy();
    });
  });

  // 0.993.0: das Tagesziel im Kopf läuft mit — der Plan aus der Antwort auf die Meldung trägt das neue „heute“.
  it('Tagesziel läuft mit: vor der Meldung 1 von 2 offen, mit der Antwort (heute 2) erreicht', () => {
    // Satz 10, Frist in 14 Tagen (≥ 14 Kalendertage): vorher 4 bearbeitet/heute 1 → Soll ⌈(6 + 1) / 14…15⌉ = 1 → erreicht wäre
    // schon 1; deshalb ein enger Plan: Frist heute Abend = letzter Tag, Soll = alles Offene.
    const d = new Date();
    const tonight = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999).toISOString();
    const thisMorning = new Date(d.getFullYear(), d.getMonth(), d.getDate()).toISOString();
    const running = (attempted: number, todayAttempted: number) => plan({
      setSize: 5, todayAttempted,
      cycles: [plan().cycles[0], { ...plan().cycles[1], startedAt: thisMorning, deadline: tonight, attempted }],
    });
    const svc: any = {
      next: jasmine.createSpy('next').and.returnValue(of({ puzzle: { ...WP }, plan: running(4, 1) })),
      recordAttempt: jasmine.createSpy('recordAttempt').and.returnValue(of(running(5, 2))),
    };
    const c = makeComponent({ params: { planId: '3' }, woodpecker: svc });
    c.stockfish.getBestMove = () => new Promise(() => {});
    c.ngOnInit();
    // letzter Tag: 1 offen + 1 heute → Soll 2, erst 1 erledigt
    expect(woodpeckerDailyGoal(c.woodpecker.plan)).toEqual({ today: 1, target: 2, open: 1, days: 1, reached: false });
    // Zeitplan (0.994.0) aus demselben Plan: Tag 1 von 1 → Soll = der ganze Satz, noch 1
    expect(woodpeckerSchedule(c.woodpecker.plan)).toEqual(jasmine.objectContaining({ day: 1, days: 1, target: 5, left: 1, reached: false }));
    const before = c.woodpecker.plan;
    c.onMoveMade({ orig: 'a1', dest: 'a8' });
    expect(c.woodpecker.plan).not.toBe(before);   // neuer Plan = neue Eingabe der Kontext-Karte (OnPush)
    expect(woodpeckerDailyGoal(c.woodpecker.plan)).toEqual({ today: 2, target: 2, open: 0, days: 1, reached: true });
    expect(woodpeckerSchedule(c.woodpecker.plan)).toEqual(jasmine.objectContaining({ left: 0, reached: true }));   // läuft mit
    c.ngOnDestroy();
  });

  // Wunsch 2026-11-18: „mach die Statistik als modales Overlay und pausiere das aktuelle Puzzle währenddessen“.
  describe('Statistik-Fenster hält die Aufgabe an', () => {
    beforeEach(() => { jasmine.clock().install(); jasmine.clock().mockDate(new Date(2026, 10, 18, 12)); });
    afterEach(() => jasmine.clock().uninstall());

    function withDialog() {
      const r = make(of({ puzzle: { ...WP }, plan: plan() }));
      const closed = new Subject<void>();
      r.c.dialog.open = jasmine.createSpy('open').and.returnValue({ afterClosed: () => closed });
      return { ...r, close: () => { closed.next(); closed.complete(); } };
    }

    it('die Zeit im Fenster zählt weder in der angezeigten Uhr noch in der gemeldeten Lösezeit; danach läuft sie weiter', () => {
      const { c, svc, close } = withDialog();
      jasmine.clock().tick(10_000);
      expect(c.elapsedSeconds).toBe(10);
      c.openWoodpeckerStats();
      expect(c.dialog.open).toHaveBeenCalledTimes(1);
      const [component, config] = c.dialog.open.calls.mostRecent().args;
      expect(component).toBe(WoodpeckerStatsDialogComponent);
      expect(config.data.plan).toBe(c.woodpecker.plan);
      expect(config.data.solving).toBeTrue();
      expect(config.disableClose).toBeFalsy();
      expect(c.timerPaused).toBeTrue();           // Brett unkenntlich (.board-paused)
      jasmine.clock().tick(300_000);              // 5 min im Fenster
      expect(c.elapsedSeconds).toBe(10);          // die Uhr steht
      c.openWoodpeckerStats();                    // kein zweites Fenster über dem ersten
      expect(c.dialog.open).toHaveBeenCalledTimes(1);
      close();
      expect(c.timerPaused).toBeFalse();
      jasmine.clock().tick(5_000);
      expect(c.elapsedSeconds).toBe(15);
      c.onMoveMade({ orig: 'a1', dest: 'a8' });
      expect(c.state).toBe('SOLVED');
      expect(svc.recordAttempt).toHaveBeenCalledOnceWith(3, 501, true, 15, 0, 2);   // 315 s wären es ohne Pause
      c.ngOnDestroy();
    });

    it('lädt hinter dem Fenster die nächste Aufgabe, beginnt deren Uhr angehalten', () => {
      const { c, close } = withDialog();
      jasmine.clock().tick(4_000);
      c.openWoodpeckerStats();
      c.woodpecker.next();                        // z. B. Auto-Weiter
      expect(c.state).toBe('AWAITING_USER_MOVE');
      jasmine.clock().tick(60_000);
      expect(c.elapsedSeconds).toBe(0);
      close();
      jasmine.clock().tick(3_000);
      expect(c.elapsedSeconds).toBe(3);
      c.ngOnDestroy();
    });

    it('nach dem Lösen geöffnet: der Countdown zur nächsten Aufgabe steht; erst nach dem Schließen lädt sie', () => {
      const { c, svc, close } = withDialog();
      c.onMoveMade({ orig: 'a1', dest: 'a8' });
      expect(c.solvedCountdown).toBe(2);
      c.openWoodpeckerStats();
      jasmine.clock().tick(30_000);
      expect(c.solvedCountdown).toBe(2);
      expect(svc.next).toHaveBeenCalledTimes(1);   // nur der Start
      close();
      jasmine.clock().tick(2_000);
      expect(svc.next).toHaveBeenCalledTimes(2);
      c.ngOnDestroy();
    });

    it('nach dem Lösen geöffnet: nichts wird angehalten gemeldet („solving“ false), Schließen nach dem Verlassen der Seite ist harmlos', () => {
      const { c, close } = withDialog();
      c.onMoveMade({ orig: 'a1', dest: 'a8' });
      c.openWoodpeckerStats();
      expect(c.dialog.open.calls.mostRecent().args[1].data.solving).toBeFalse();
      c.ngOnDestroy();
      expect(() => close()).not.toThrow();
      expect(c.timerPaused).toBeFalse();
    });

    it('ohne Plan (Training noch nicht geladen) öffnet nichts', () => {
      const { c } = withDialog();
      c.woodpecker.plan = null;
      c.openWoodpeckerStats();
      expect(c.dialog.open).not.toHaveBeenCalled();
      expect(c.timerPaused).toBeFalse();
      c.ngOnDestroy();
    });
  });

  // 1.007.0: „wenn ein Woodpecker-Zyklus fertig ist, ich aber nicht alles gemacht habe, soll er fragen …“
  describe('Frist um: erst fragen, dann die Aufgabe', () => {
    function withPrompt(answer: Subject<any>) {
      const due = plan({ deadlinePassed: true, suggestedExtensionDays: 5 });
      const svc: any = {
        next: jasmine.createSpy('next').and.returnValue(of({ puzzle: { ...WP }, plan: due })),
        recordAttempt: jasmine.createSpy('recordAttempt'),
      };
      const prompt: any = {
        shouldAsk: jasmine.createSpy('shouldAsk').and.callFake((p: any) => !!p?.deadlinePassed),
        askIfDue: jasmine.createSpy('askIfDue').and.returnValue(answer),
      };
      const c = makeComponent({ params: { planId: '3' }, woodpecker: svc, deadlinePrompt: prompt });
      c.stockfish.getBestMove = () => new Promise(() => {});
      c.ngOnInit();
      return { c, svc, prompt, due };
    }

    it('während das Fenster offen ist, steht keine Aufgabe (keine Uhr); verlängert → die geholte Aufgabe mit neuem Plan', () => {
      const answer = new Subject<any>();
      const { c, svc, prompt, due } = withPrompt(answer);
      expect(prompt.askIfDue).toHaveBeenCalledOnceWith(due);
      expect(c.puzzle).toBeFalsy();
      expect(c.state).toBe('LOADING');
      const extended = plan({ deadlinePassed: false });
      answer.next(extended); answer.complete();
      expect(c.puzzle.id).toBe(501);
      expect(c.state).toBe('AWAITING_USER_MOVE');
      expect(c.woodpecker.plan).toBe(extended);
      expect(svc.next).toHaveBeenCalledTimes(1);
      c.ngOnDestroy();
    });

    it('„Später“ → die Aufgabe kommt trotzdem (Zyklus läuft weiter)', () => {
      const answer = new Subject<any>();
      const { c } = withPrompt(answer);
      answer.next(null); answer.complete();
      expect(c.puzzle.id).toBe(501);
      c.ngOnDestroy();
    });

    it('abgeschlossen → neu laden; ohne Aufgabe die Abschlussansicht', () => {
      const answer = new Subject<any>();
      const { c, svc } = withPrompt(answer);
      const closed = plan({ status: 'break', cycles: [plan().cycles[0], { ...plan().cycles[1], finishedAt: new Date().toISOString() }] });
      svc.next.and.returnValue(of({ puzzle: null, plan: closed }));
      answer.next(closed); answer.complete();
      expect(svc.next).toHaveBeenCalledTimes(2);
      expect(c.state).toBe('COURSE_DONE');
      expect(c.woodpecker.plan).toBe(closed);
      c.ngOnDestroy();
    });
  });

  it('meldet die höchste aufgedeckte Tipp-Stufe mit (0.956.0, „mit Tipp“ in der Statistik)', () => {
    const { c, svc } = make(of({ puzzle: { ...WP }, plan: plan() }));
    c.maxHintLevel = 2;
    c.giveUp();
    expect(svc.recordAttempt).toHaveBeenCalledOnceWith(3, 501, false, jasmine.any(Number), 2, 2);
    c.ngOnDestroy();
  });

  it('Aufgeben meldet genau einen Fehlversuch; „Nochmal“ zeigt den Hinweis und meldet nichts mehr', () => {
    const { c, svc } = make(of({ puzzle: { ...WP }, plan: plan() }));
    c.giveUp();
    expect(svc.recordAttempt).toHaveBeenCalledOnceWith(3, 501, false, jasmine.any(Number), 0, 2);
    c.retry();
    expect(c.woodpecker.repeatHint).toBeTrue();
    c.giveUp();
    expect(svc.recordAttempt).toHaveBeenCalledTimes(1);
    c.ngOnDestroy();
  });

  it('„Ganze Partie“ → „Zurück zum Puzzle“ nach dem Aufgeben: Hinweis, kein zweiter Versuch (F1-012)', () => {
    const { c, svc } = make(of({ puzzle: { ...WP }, plan: plan() }));
    c.giveUp();
    c.enterReview();
    c.exitReview();
    expect(c.woodpecker.repeatHint).toBeTrue();
    c.giveUp();
    expect(svc.recordAttempt).toHaveBeenCalledTimes(1);
    c.ngOnDestroy();
  });

  it('Meldung scheitert (Netz/5xx): Versuch in die Warteschlange, „Nochmal“ + Lösen meldet nichts mehr (F1-013)', () => {
    const { c, svc } = make(of({ puzzle: { ...WP }, plan: plan() }));
    c.offlineQueue.enqueue.and.returnValue(true);
    c.offlineQueue.has = () => c.offlineQueue.enqueue.calls.any();
    svc.recordAttempt.and.returnValue(throwError(() => new HttpErrorResponse({ status: 503 })));
    c.giveUp();
    expect(c.offlineQueue.enqueue).toHaveBeenCalledOnceWith('POST', '/api/woodpecker/3/attempts',
      { bookPuzzleId: 501, solved: false, timeSeconds: jasmine.any(Number), hintsUsed: 0, cycle: 2 });
    expect(c.snackbar.warn).not.toHaveBeenCalled();
    c.retry();
    expect(c.woodpecker.repeatHint).toBeTrue();
    c.onMoveMade({ orig: 'a1', dest: 'a8' });
    expect(c.state).toBe('SOLVED');
    expect(svc.recordAttempt).toHaveBeenCalledTimes(1);
    expect(c.offlineQueue.enqueue).toHaveBeenCalledTimes(1);
    // liefert der Server dieselbe Aufgabe noch einmal (der Versuch ist noch nicht dort), zählt der wartende Versuch
    c.woodpecker.next();
    expect(c.woodpecker.repeatHint).toBeTrue();
    c.onMoveMade({ orig: 'a1', dest: 'a8' });
    expect(svc.recordAttempt).toHaveBeenCalledTimes(1);
    c.ngOnDestroy();
  });

  it('Seite bei offener Zeit-Nachfrage verlassen: der Versuch wird gemeldet, genau einmal', () => {
    const { c, svc } = make(of({ puzzle: { ...WP }, plan: plan() }));
    const answer = new Subject<number>();
    c.longSolve = { resolve: () => answer, leave: () => answer.next(900) };
    c.onMoveMade({ orig: 'a1', dest: 'a8' });
    expect(svc.recordAttempt).not.toHaveBeenCalled();
    c.ngOnDestroy();
    expect(svc.recordAttempt).toHaveBeenCalledOnceWith(3, 501, true, 900, 0, 2);
  });

  it('offline: Versuch direkt in die Warteschlange; Warteschlange voll → Warnung (F1-013)', () => {
    const { c, svc } = make(of({ puzzle: { ...WP }, plan: plan() }));
    c.offlineQueue.enqueue.and.returnValue(false);
    offline(() => c.giveUp());
    expect(svc.recordAttempt).not.toHaveBeenCalled();
    expect(c.offlineQueue.enqueue).toHaveBeenCalledTimes(1);
    expect(c.snackbar.warn).toHaveBeenCalledWith('woodpecker.saveFailed');
    c.ngOnDestroy();
  });

  it('Server lehnt ab (409): Meldung mit Grund, kein Nachsenden (F1-013)', () => {
    const { c, svc } = make(of({ puzzle: { ...WP }, plan: plan() }));
    svc.recordAttempt.and.returnValue(throwError(() => new HttpErrorResponse({ status: 409, error: { message: 'Zyklus vorbei' } })));
    c.giveUp();
    expect(c.offlineQueue.enqueue).not.toHaveBeenCalled();
    expect(c.snackbar.warn).toHaveBeenCalledWith('Zyklus vorbei');
    c.ngOnDestroy();
  });

  it('„Weiter“ während die Meldung unterwegs ist: die nächste Aufgabe wird erst nach der Antwort geholt (F1-013)', () => {
    const { c, svc } = make(of({ puzzle: { ...WP }, plan: plan() }));
    const answer = new Subject<any>();
    svc.recordAttempt.and.returnValue(answer);
    c.onMoveMade({ orig: 'a1', dest: 'a8' });
    expect(c.state).toBe('SOLVED');
    c.woodpecker.next();
    expect(svc.next).toHaveBeenCalledTimes(1);
    answer.next(plan()); answer.complete();
    expect(svc.next).toHaveBeenCalledTimes(2);
    c.ngOnDestroy();
  });

  it('Zurücksetzen nach einem Zug zählt als Fehlversuch', () => {
    const two = { ...WP, fen: '6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1', moves: 'a1a7 g8f8 a7a8' };
    const { c, svc } = make(of({ puzzle: two, plan: plan() }));
    c.moveLog.push('a1a7');
    c.resetPuzzle();
    expect(svc.recordAttempt).toHaveBeenCalledOnceWith(3, 501, false, jasmine.any(Number), 0, 2);
    c.ngOnDestroy();
  });

  it('Weiter (Leertaste/Auto-Weiter) holt die nächste Aufgabe vom Plan', () => {
    const { c, svc } = make(of({ puzzle: { ...WP }, plan: plan() }));
    c.solvedAutoNextPublic();
    expect(svc.next).toHaveBeenCalledTimes(2);
    c.ngOnDestroy();
  });

  it('keine Aufgabe mehr → Abschlusskarte (COURSE_DONE) mit Zyklus-Text', () => {
    const { c } = make(of({ puzzle: null, plan: plan({ status: 'break' }) }));
    expect(c.puzzle).toBeNull();
    expect(c.state).toBe('COURSE_DONE');
    expect(c.woodpecker.missing).toBeFalse();
    expect(c.woodpecker.doneText).toBe('woodpecker.doneCycle');
    c.woodpecker.backToOverview();
    expect(c.router.navigate).toHaveBeenCalledWith(['/woodpecker']);
  });

  // c1-wp-loeser-404-verbindung: fremdes/gelöschtes Training ist kein Verbindungsfehler.
  for (const status of [404, 403]) {
    it(`${status}: „gibt es nicht (mehr)“ statt Ladefehler`, () => {
      const { c } = make(throwError(() => new HttpErrorResponse({ status })));
      expect(c.woodpecker.missing).toBeTrue();
      expect(c.state).toBe('COURSE_DONE');
      expect(c.loadError).toBeFalse();
    });
  }

  it('Netz/5xx bleibt Ladefehler mit „Erneut versuchen“', () => {
    const { c, svc } = make(throwError(() => new HttpErrorResponse({ status: 0 })));
    expect(c.loadError).toBeTrue();
    svc.next.and.returnValue(of({ puzzle: { ...WP }, plan: plan() }));
    c.retryLoad();
    expect(c.puzzle.id).toBe(501);
    c.ngOnDestroy();
  });

  // Wunsch 30.11.: Redeploy während des Lösens — Ergebnis bekam 502, „nächste Aufgabe“ auch.
  it('Deploy: Ergebnis 502 → Warteschlange; „Weiter“ 502 → Neustart-Warten (Fehler wird durchgereicht); danach nächste Aufgabe, nichts doppelt', () => {
    const { c, svc } = make(of({ puzzle: { ...WP }, plan: plan() }));
    const bad = new HttpErrorResponse({ status: 502, error: '<html>502 Bad Gateway</html>' });
    c.offlineQueue.enqueue.and.returnValue(true);
    svc.recordAttempt.and.returnValue(throwError(() => bad));
    c.onMoveMade({ orig: 'a1', dest: 'a8' });
    expect(c.state).toBe('SOLVED');
    expect(c.offlineQueue.enqueue).toHaveBeenCalledOnceWith('POST', '/api/woodpecker/3/attempts',
      { bookPuzzleId: 501, solved: true, timeSeconds: jasmine.any(Number), hintsUsed: 0, cycle: 2 });   // Ergebnis nicht verloren

    svc.next.and.returnValue(throwError(() => bad));
    c.woodpecker.next();
    expect(c.loadError).toBeTrue();
    expect(c.loadErrorCause).toBe(bad);                        // app-load-error erkennt daran den Neustart
    expect(isServerRestartError(c.loadErrorCause, true)).toBeTrue();

    // Server zurück: app-load-error meldet „retry“ → derselbe Ladevorgang
    svc.next.and.returnValue(of({ puzzle: { ...WP, id: 502 }, plan: plan() }));
    c.retryLoad();
    expect(c.loadError).toBeFalse();
    expect(c.loadErrorCause).toBeNull();
    expect(c.puzzle.id).toBe(502);
    expect(svc.recordAttempt).toHaveBeenCalledTimes(1);
    expect(c.offlineQueue.enqueue).toHaveBeenCalledTimes(1);
    c.ngOnDestroy();
  });

  it('500 beim Laden der nächsten Aufgabe: Fehler wird durchgereicht, ist aber kein Neustart', () => {
    const err = new HttpErrorResponse({ status: 500, error: 'boom' });
    const { c } = make(throwError(() => err));
    expect(c.loadError).toBeTrue();
    expect(c.loadErrorCause).toBe(err);
    expect(isServerRestartError(c.loadErrorCause, true)).toBeFalse();
  });
});

describe('BookPuzzle „Uhr auf 0 setzen“', () => {
  const ONE = { id: 501, bookFileName: 'wp.pgn', fen: '6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1', moves: 'a1a8', startPly: -1 };
  beforeEach(() => { localStorage.clear(); jasmine.clock().install(); jasmine.clock().mockDate(new Date(2026, 11, 8, 12)); });
  afterEach(() => { jasmine.clock().uninstall(); localStorage.clear(); });

  function woodpecker(plan: Record<string, unknown> = {}): any {
    const full = { id: 3, cycles: [{ number: 2, attempted: 0 }], setSize: 5, ...plan };
    const svc = { next: () => of({ puzzle: { ...ONE }, plan: full }), recordAttempt: jasmine.createSpy('recordAttempt').and.returnValue(of(full)) };
    const c = makeComponent({ params: { planId: '3' }, woodpecker: svc });
    c.stockfish.getBestMove = () => new Promise(() => {});
    c.ngOnInit();
    return { c, svc };
  }

  it('Kurs: der gemerkte Zwischenstand ist mit weg — auch nach sofortigem Neuladen; danach zählt die neue Zeit', () => {
    const open = () => {
      const c = makeComponent({ params: { bookId: '7', mode: 'random' } });
      c.stockfish.getBestMove = () => new Promise(() => {});
      c.courseService.getNext = () => of({ solvedCount: 0, total: 1, puzzle: { ...ONE }, completed: false });
      c.ngOnInit();
      return c;
    };
    const first = open();
    jasmine.clock().tick(900_000);
    expect(first.canResetClock).toBeTrue();
    first.resetClock();
    first.ngOnDestroy();
    const second = open();
    expect(second.elapsedSeconds).toBe(0);
    jasmine.clock().tick(5000);
    second.ngOnDestroy();
    const third = open();
    expect(third.elapsedSeconds).toBe(5);
    third.ngOnDestroy();
  });

  it('Woodpecker meldet nur die Zeit ab dem Reset', () => {
    const { c, svc } = woodpecker();
    jasmine.clock().tick(900_000);
    c.resetClock();
    jasmine.clock().tick(6000);
    c.onMoveMade({ orig: 'a1', dest: 'a8' });
    expect(svc.recordAttempt).toHaveBeenCalledOnceWith(3, 501, true, 6, 0, 2);
    expect(c.canResetClock).toBeFalse();
    c.ngOnDestroy();
  });

  it('Woodpecker-Herausforderung: im Zyklus kein Knopf, im Recap schon', () => {
    const { c } = woodpecker({ inChallenge: true });
    expect(c.canResetClock).toBeFalse();
    c.woodpecker.recapId = 4;
    expect(c.canResetClock).toBeTrue();
    c.ngOnDestroy();
  });

  it('einzelnes Buch-Puzzle ja, mit offener Freundes-Challenge und als Tagespuzzle nein', () => {
    const c = makeComponent();
    c.stockfish.getBestMove = () => new Promise(() => {});
    c.puzzle = { ...ONE };
    c.setupPuzzle(c.puzzle);
    expect(c.canResetClock).toBeTrue();
    c.book.challengeId = 8;
    expect(c.canResetClock).toBeFalse();
    c.book.challengeId = null;
    c.daily.date = '20261208';
    expect(c.canResetClock).toBeFalse();
    c.ngOnDestroy();
  });
});
