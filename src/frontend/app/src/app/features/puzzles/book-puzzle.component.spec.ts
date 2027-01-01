import { Injector, runInInjectionContext } from '@angular/core';
import { fakeAsync, tick, discardPeriodicTasks } from '@angular/core/testing';
import { WoodpeckerService } from '../woodpecker/woodpecker.service';
import { Chess } from 'chess.js';
import { of, Subject, throwError } from 'rxjs';
import { BookPuzzleComponent } from './book-puzzle.component';
import { shallowBookPuzzle } from '../../testing/book-puzzle-shallow';
import { saveBookOffline, getBookOfflineByBookId, getBookOfflineLanguageByBookId, isBookCacheComplete, markBookCacheComplete } from './book-offline.util';
import { saveDailyElapsed, loadDailyElapsed } from './daily-elapsed.util';
import { saveSolveElapsed, loadSolveElapsed } from './solve-elapsed.util';
import { CommentSegment } from './comment-variation.util';
import { CourseLanguageService } from '../courses/course-language.service';
import { saveLastSolved, loadLastSolved, clearLastSolved } from './last-solved-store';
import { NO_ERRORS_SCHEMA } from '@angular/core';
import { CommonModule } from '@angular/common';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { MatDialog } from '@angular/material/dialog';
import { provideTranslateService, TranslatePipe, TranslateService } from '@ngx-translate/core';
import { PuzzleService } from './puzzle.service';
import { StockfishService } from './stockfish.service';
import { PreferencesService } from '../../core/preferences.service';
import { CourseService } from '../courses/course.service';
import { WeeklyService } from '../weekly/weekly.service';
import { AuthService } from '../../core/auth.service';
import { SnackbarService } from '../../core/snackbar.service';
import { OfflineQueueService } from '../../core/offline-queue.service';
import { ChallengeService } from '../../core/challenge.service';
import { LongSolveService } from './long-solve.service';
import { FavoritesService } from '../../core/favorites.service';
import { SolveModeService } from '../../core/solve-mode.service';
import { WorksheetService } from '../worksheets/worksheet.service';

/**
 * Fokussierter Test der Lade-Epoche (loadEpoch) ohne TestBed/Template: eine veraltete,
 * langsamer auflösende Puzzle-Antwort darf das inzwischen geladene Puzzle nicht überschreiben.
 */
/**
 * Doppel des SolveModeService mit demselben Vertrag: `ensure` fragt nur beim ersten Mal je Bereich
 * und merkt die Antwort. `asked` protokolliert die echten Abfragen (Scope + Dialog-Daten).
 */
function makeSolveModeStub(prefs: any): any {
  const store: Record<string, 'training' | 'easy'> = {};
  return {
    asked: [] as Array<{ scope: string; data: any }>,
    /** Antwort, die eine Abfrage liefert (Tests setzen sie auf 'easy'). */
    answer: 'training' as 'training' | 'easy',
    /** Auf true → `ensure` antwortet erst, wenn `resolve()` gerufen wird (blockierender Dialog). */
    defer: false,
    pending: null as null | ((m: 'training' | 'easy') => void),
    get(scope: string) { return store[scope] ?? null; },
    set(scope: string, mode: 'training' | 'easy') { store[scope] = mode; },
    clear(scope: string) { delete store[scope]; },
    ensure(scope: string, data?: any) {
      const gemerkt = store[scope];
      if (gemerkt) return of(gemerkt);
      this.asked.push({ scope, data });
      if (this.defer) {
        const s = new Subject<'training' | 'easy'>();
        this.pending = (m: 'training' | 'easy') => { store[scope] = m; s.next(m); s.complete(); };
        return s;
      }
      store[scope] = this.answer;
      return of(this.answer);
    },
    levelFor(mode: 'training' | 'easy') { return mode === 'easy' ? 0 : Math.max(1, prefs.visualization); },
    modeForLevel(level: number) { return level > 0 ? 'training' : 'easy'; },
  };
}

function makeComponent(): any {
  const prefs: any = { boardTheme: 'green', pieceSet: 'cburnett', themeMode: 'fixed', stockfishDepth: 12, visualization: 0 };
  const stockfish: any = { init: () => Promise.resolve(), getEval: () => Promise.resolve('') };
  const puzzleService: any = {};
  const route: any = { snapshot: { paramMap: { get: () => null }, queryParamMap: { get: () => null } }, paramMap: { subscribe: () => ({ unsubscribe() {} }) } };
  const dialog: any = {};
  const courseService: any = {};
  const weeklyService: any = {};
  const router: any = { navigate: jasmine.createSpy('navigate'), url: '/puzzles/book/1' };
  // gibt den Key zurück; Params werden angehängt (damit Tipp-Stufe 2/3 mit {piece}/{move} prüfbar sind).
  const translate: any = { instant: (k: string, p?: object) => (p ? k + ' ' + JSON.stringify(p) : k), currentLang: () => null, getFallbackLang: () => null };
  const auth: any = { isLoggedIn: false };
  const snackbar: any = { info: () => {} };
  const offlineQueue: any = { enqueue: () => {}, sendBefore: (_u: string, load: () => void) => load(), has: () => false };
  const challengeService: any = { resolve: () => ({ subscribe: () => {} }) };
  // Default: keine Kappung — gibt die gemessene Zeit unverändert zurück (Tests überschreiben bei Bedarf).
  const longSolve: any = { resolve: (s: number) => of(s), leave: () => {} };
  const favorites: any = { contains: () => of(false), add: () => of(true), remove: () => of(false), count: () => of(0), list: () => of([]) };
  const solveMode: any = makeSolveModeStub(prefs);
  const worksheets: any = { sendAndNotify: jasmine.createSpy('sendAndNotify') };
  return runInInjectionContext(
    Injector.create({ providers: [{ provide: WoodpeckerService, useValue: {} }] }),
    () => new BookPuzzleComponent(
    puzzleService, stockfish, prefs, route, dialog, courseService, weeklyService,
    router, translate, auth, snackbar, offlineQueue, challengeService, longSolve, favorites,
    solveMode, worksheets, new CourseLanguageService(translate),
  ));
}

const FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

describe('BookPuzzleComponent load race (loadEpoch)', () => {
  it('a stale getBookPuzzleById response does not overwrite a newer one', () => {
    const c = makeComponent();
    spyOn(c as any, 'setupPuzzle');

    const emits: Array<(v: any) => void> = [];
    c.puzzleService.getBookPuzzleById = () => ({
      subscribe: (h: any) => { emits.push((v: any) => (typeof h === 'function' ? h : h.next)(v)); return { unsubscribe() {} }; }
    });

    (c as any).book.load(1);   // Epoch 1 → emits[0]
    (c as any).book.load(2);   // Epoch 2 → emits[1]

    emits[1]({ id: 222, fen: FEN, moves: 'e2e4 e7e5', bookFileName: 'b' });   // neuere zuerst
    expect(c.puzzle.id).toBe(222);
    emits[0]({ id: 111, fen: FEN, moves: 'e2e4 e7e5', bookFileName: 'b' });   // ältere danach
    expect(c.puzzle.id).toBe(222);   // bleibt das neuere
  });
});

describe('BookPuzzleComponent Fehlversuch-Erfassung (Daily, v0.309.0 → P-1)', () => {
  function makeDaily(): any {
    const c: any = makeComponent();
    c.puzzle = { id: 42, fen: FEN, moves: 'e2e4 e7e5', bookFileName: 'b' };
    c.daily.date = '20260714';           // isDaily = true; standalone-Getter: kein Kurs/Weekly-Kontext
    return c;
  }

  it('P-1: nach dem Fehlversuch meldet derselbe Durchgang nichts mehr; ein neuer Durchgang (Spätlöser) schon', () => {
    const c = makeDaily();
    const calls: boolean[] = [];
    c.puzzleService.recordBookAttempt = (_id: number, solved: boolean) => { calls.push(solved); return { subscribe: () => {} }; };
    c.auth = { isLoggedIn: true };
    (c as any).book.recordAttempt(false);   // Fehlzug
    (c as any).book.recordAttempt(false);   // zweiter Fehler im selben Durchgang: nicht doppelt
    (c as any).book.recordAttempt(true);    // Lösen danach: Übung, nicht gemeldet
    expect(calls).toEqual([false]);
    (c as any).book.resetAttempt();         // neues Laden des Tagespuzzles
    (c as any).book.recordAttempt(true);    // Spätlöser (Server: 5 statt 10 Punkte)
    (c as any).book.recordAttempt(true);    // zweiter Solve: einmalig
    expect(calls).toEqual([false, true]);
  });

  it('Reset mitten im Lauf meldet einen Fehlversuch, Reset nach FAILED nicht', () => {
    const c = makeDaily();
    const spy = spyOn(c.book as any, 'recordAttempt');
    // Reset mitten im Lauf (Zug gespielt, nicht FAILED) → Fehlversuch
    c.moveLog = [{ ok: true }];
    c.state = 'PLAYING';
    spyOn(c as any, 'setupPuzzle');
    (c as any).resetPuzzle();
    expect(spy).toHaveBeenCalledWith(false);
    expect((c as any).setupPuzzle).toHaveBeenCalledWith(c.puzzle, true);   // derselbe Durchgang
    spy.calls.reset();
    // Reset NACH FAILED (Fehlzug schon erfasst) → KEINE Doppelmeldung
    c.state = 'FAILED';
    (c as any).resetPuzzle();
    expect(spy).not.toHaveBeenCalled();
  });

  it('P-1: der Mausrutscher meldet nichts (der Fehlzug selbst hat schon gemeldet)', () => {
    const c = makeDaily();
    const spy = spyOn(c.book as any, 'recordAttempt');
    spyOn(Object.getPrototypeOf(Object.getPrototypeOf(c)), 'mouseslip');
    (c as any).onSolutionPath = false;
    c.state = 'PLAYING';
    c.mouseslip();
    expect(spy).not.toHaveBeenCalled();
  });
});

describe('BookPuzzleComponent letztes Puzzle (analysieren/teilen)', () => {
  it('handleSolved merkt das gelöste Puzzle als lastSolved', () => {
    const c = makeComponent();
    spyOn(c as any, 'enterSolutionReview');
    spyOn(c as any, 'startSolvedCountdown');
    spyOn(c as any, 'updateBoard');
    spyOn(c as any, 'stopTimer');
    spyOn(c.book as any, 'recordAttempt');
    spyOn(c.course as any, 'recordAttempt');
    spyOn(c.weekly as any, 'recordAttempt');
    c.puzzle = { id: 42, fen: FEN, moves: 'e2e4 e7e5', bookFileName: 'b' };
    (c as any).orientation = 'black';

    (c as any).handleSolved();

    expect(c.lastSolved.id).toBe(42);
    expect((c as any).lastSolved.fen).toBe(FEN);
    expect((c as any).lastSolved.moves).toBe('e2e4 e7e5');
    expect((c as any).lastSolved.orientation).toBe('black');
  });

  it('reviewLastPuzzle öffnet die Analyse mit dem zuletzt gelösten Puzzle', () => {
    const c = makeComponent();
    spyOn(c as any, 'stopCountdown');
    (c as any).lastSolved.fen = FEN;
    (c as any).lastSolved.moves = 'e2e4 e7e5';
    (c as any).lastSolved.orientation = 'white';

    c.jump.last();

    const [path, extras] = c.router.navigate.calls.mostRecent().args;
    expect(path).toEqual(['/analysis']);
    expect(extras.queryParams.fen).toBe(FEN);
    expect(extras.queryParams.moves).toBe('e2e4,e7e5');
    expect(extras.queryParams.orientation).toBe('white');
  });

  // 2026-11-29: das Analysebrett nennt oben Buch/Kurs, darunter Kapitel · Titel des Puzzles.
  it('analyze gibt dem Analysebrett Buch · Kapitel · Titel mit; im Tagespuzzle steht „Tagespuzzle <Datum>“ oben', () => {
    const c = makeComponent();
    c.puzzle = { id: 4, lineId: 'l', bookFileName: 'mein_buch.pgn', bookTitle: 'Mein Buch', round: '1', fen: FEN, moves: 'e2e4 e7e5',
      chapter: 'Kapitel 2', title: 'Aufgabe 17' } as never;
    c.jump.current();
    let q = c.router.navigate.calls.mostRecent().args[1].queryParams;
    expect(q.title).toBe('Mein Buch');
    expect(q.sub).toBe('Kapitel 2 · Aufgabe 17');
    (c as any).daily.date = '20261129';
    c.jump.current();
    q = c.router.navigate.calls.mostRecent().args[1].queryParams;
    expect(q.title).toBe('book.dailyChip 2026-11-29');
    expect(q.sub).toBe('Mein Buch · Kapitel 2 · Aufgabe 17');
  });

  it('reviewLastPuzzle ohne gelöstes Puzzle navigiert nicht', () => {
    const c = makeComponent();
    spyOn(c as any, 'stopCountdown');
    c.jump.last();
    expect(c.router.navigate).not.toHaveBeenCalled();
  });

  it('sharePuzzle reicht das vorherige (zuletzt gelöste) Puzzle an den Dialog', () => {
    const c = makeComponent();
    (c as any).dialog = { open: jasmine.createSpy('open') };
    c.puzzle = { id: 200, fen: FEN, moves: 'e2e4', bookFileName: 'b' };
    c.lastSolved.id = 100;

    c.sharePuzzle();

    const data = (c as any).dialog.open.calls.mostRecent().args[1].data;
    // Teilen-Link markiert das Einzel-Puzzle als „single" → Empfänger bleibt am Ende stehen.
    expect(data.url.endsWith('/puzzles/book/200?single=1')).toBeTrue();
    expect(data.previousUrl.endsWith('/puzzles/book/100?single=1')).toBeTrue();
    expect(data.previousPuzzleId).toBe(100);
  });

  it('sharePuzzle ohne abweichendes Vorgänger-Puzzle setzt kein previousUrl', () => {
    const c = makeComponent();
    (c as any).dialog = { open: jasmine.createSpy('open') };
    c.puzzle = { id: 200, fen: FEN, moves: 'e2e4', bookFileName: 'b' };
    c.lastSolved.id = 200;   // = aktuelles Puzzle (z.B. Tagespuzzle, kein Auto-Advance)

    c.sharePuzzle();

    const data = (c as any).dialog.open.calls.mostRecent().args[1].data;
    expect(data.previousUrl).toBeUndefined();
    expect(data.previousPuzzleId).toBeUndefined();
  });
});

describe('BookPuzzleComponent Wochenpost: Sequenz-Index ist keine BookPuzzle-Id', () => {
  // Wochenpost-Puzzles tragen als id den 0-basierten Index der Sequenz. Als BookPuzzle-Id gelesen,
  // zeigten Teilen, „♥ Letztes Puzzle" und „Letztes aufs Blatt" auf eine fremde Buchlinie.
  const COURSE_LAST = { id: 1234, fen: FEN, moves: 'd2d4 d7d5', orientation: 'white' as const };
  beforeEach(() => clearLastSolved('book'));
  afterEach(() => clearLastSolved('book'));

  function makeWeekly(): any {
    const c = makeComponent();
    c.inWeekly = true;
    c.weekly.id = 12;
    return c;
  }

  it('handleSolved im Wochenpost merkt keine Id und lässt das Buch-/Kurs-„Letzte" unangetastet', () => {
    saveLastSolved('book', COURSE_LAST);   // zuletzt im Kurs gelöst
    const c = makeWeekly();
    spyOn(c as any, 'enterSolutionReview');
    spyOn(c as any, 'updateBoard');
    spyOn(c as any, 'stopTimer');
    spyOn(c as any, 'finalizeSolve');
    c.puzzle = { id: 2, fen: FEN, moves: 'e2e4 e7e5', bookFileName: '' };   // id = Index 2

    (c as any).handleSolved(false);

    expect(c.lastSolved.id).toBeNull();
    expect(loadLastSolved('book')?.id).toBe(1234);
    // Ansehen/aufs Blatt bleiben im Post möglich — nur ohne (falsche) Quell-Id.
    expect(c.lastSolved.has).toBeTrue();
    c.sendLastToWorksheet(null);
    const items = c.worksheets.sendAndNotify.calls.mostRecent().args[1];
    expect(items.length).toBe(1);
    expect(items[0].sourceId).toBeNull();
  });

  it('sharePuzzle im Wochenpost teilt den Post statt /puzzles/book/<index>', () => {
    const c = makeWeekly();
    (c as any).auth.isLoggedIn = true;
    (c as any).dialog = { open: jasmine.createSpy('open') };
    c.puzzle = { id: 3, fen: FEN, moves: 'e2e4', bookFileName: '' };
    c.lastSolved.id = 2;   // Altlast aus einer früheren Fassung

    c.sharePuzzle();

    const data = (c as any).dialog.open.calls.mostRecent().args[1].data;
    expect(data.url.endsWith('/weekly/12')).toBeTrue();
    expect(data.url).not.toContain('/puzzles/book/');
    expect(data.previousUrl).toBeUndefined();
    expect(data.puzzleId).toBeUndefined();
    expect(data.previousPuzzleId).toBeUndefined();
    expect(data.canChallenge).toBeFalse();
  });

  it('ngOnInit im Wochenpost übernimmt kein Buch-/Kurs-„Letztes" aus der Sitzung', () => {
    saveLastSolved('book', COURSE_LAST);
    const c = makeComponent();
    c.route.snapshot.paramMap = { get: (k: string) => (k === 'weeklyId' ? '12' : null), has: () => false };
    spyOn(c.weekly as any, 'load');

    c.ngOnInit();

    expect(c.inWeekly).toBeTrue();
    expect(c.lastSolved.id).toBeNull();
    expect(c.lastSolved.has).toBeFalse();
  });

  it('ngOnInit außerhalb des Wochenposts stellt das „Letzte" weiterhin wieder her', () => {
    saveLastSolved('book', COURSE_LAST);
    const c = makeComponent();
    c.route.snapshot.paramMap = { get: (k: string) => (k === 'id' ? '77' : null), has: () => false };
    spyOn(c.book as any, 'load');

    c.ngOnInit();

    expect(c.lastSolved.id).toBe(1234);
    expect(c.lastSolved.has).toBeTrue();
  });
});

describe('BookPuzzleComponent direkt geteiltes Einzel-Puzzle (single)', () => {
  it('singlePuzzle: kein Auto-Advance-Countdown nach dem Lösen', () => {
    const c = makeComponent();
    spyOn(c as any, 'enterSolutionReview');
    spyOn(c as any, 'updateBoard');
    spyOn(c as any, 'stopTimer');
    spyOn(c.book as any, 'recordAttempt');
    spyOn(c.course as any, 'recordAttempt');
    spyOn(c.weekly as any, 'recordAttempt');
    const countdown = spyOn(c as any, 'startSolvedCountdown');
    c.singlePuzzle = true;
    c.puzzle = { id: 7, fen: FEN, moves: 'e2e4 e7e5', bookFileName: 'b' };

    (c as any).handleSolved();   // ruft finalizeSolve (longSolve synchron)

    expect(countdown).not.toHaveBeenCalled();
  });

  it('singlePuzzle: solvedAutoNext springt nicht ins Buch', () => {
    const c = makeComponent();
    const next = spyOn(c.book as any, 'next');
    c.singlePuzzle = true;
    c.puzzle = { id: 7, fen: FEN, moves: 'e2e4 e7e5', bookFileName: 'b' };

    (c as any).solvedAutoNext();

    expect(next).not.toHaveBeenCalled();
  });

  it('browseInBook ist false für ein single-Puzzle, sonst true im Standalone', () => {
    const c = makeComponent();
    c.singlePuzzle = true;
    expect(c.browseInBook).toBeFalse();
    c.singlePuzzle = false;
    expect(c.browseInBook).toBeTrue();   // standalone, kein Daily/Kurs/Weekly
  });

  // d15-rk-buchaufgabe-ohne-leserecht-weiter-tut-nichts: /next antwortete 404, der Knopf tat nichts.
  it('ohne Leserecht am Buch: kein Durchlaufen, kein Weiter, kein Countdown', () => {
    const c = makeComponent();
    const next = spyOn(c.book as any, 'next');
    const countdown = spyOn(c as any, 'startSolvedCountdown');
    for (const m of ['enterSolutionReview', 'updateBoard', 'stopTimer']) spyOn(c as any, m);
    for (const part of [c.book, c.course, c.weekly]) spyOn(part as any, 'recordAttempt');
    for (const open of [undefined, null, true]) {
      c.puzzle = { id: 7, fen: FEN, moves: 'e2e4 e7e5', bookFileName: 'b', canBrowseBook: open };
      expect(c.browseInBook).withContext(String(open)).toBeTrue();
    }
    c.puzzle = { ...c.puzzle, canBrowseBook: false };
    expect(c.browseInBook).toBeFalse();
    (c as any).handleSolved();
    (c as any).solvedAutoNext();
    c.failedNext();
    expect(next).not.toHaveBeenCalled();
    expect(countdown).not.toHaveBeenCalled();
    c.inCourse = true;                   // im Kurs entscheidet der Kurs-Zugang
    expect(c.bookLocked).toBeFalse();
  });

  it('Durchsicht springt an Anfang und Ende', () => {
    const c = makeComponent();
    const step = spyOn(c, 'reviewStep');
    c.reviewIndex = 1;
    c.reviewLast();
    c.reviewFirst();
    expect(step.calls.allArgs()).toEqual([[c.reviewTotal - 1], [-1]]);
  });
});

describe('BookPuzzleComponent track solves', () => {
  it('recordTrack meldet einmalig und übernimmt die Zähler', () => {
    const c = makeComponent();
    const spy = jasmine.createSpy('track').and.returnValue(of({ solved: 3, failed: 2 }));
    c.puzzleService.trackSharedAttempt = spy;
    c.book.trackSolves = true;
    c.puzzle = { id: 9, fen: FEN, moves: 'e2e4', bookFileName: 'b' };

    (c as any).book.recordTrack(true);
    (c as any).book.recordTrack(false);   // zweiter Aufruf wird vom Guard verschluckt

    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith(9, true, 0);   // 3. Arg = genutzte Tipp-Stufe (seit v0.202.0)
    expect(c.book.sharedCounts).toEqual({ solved: 3, failed: 2 });
  });

  it('recordTrack tut nichts ohne trackSolves', () => {
    const c = makeComponent();
    const spy = jasmine.createSpy('track').and.returnValue(of({ solved: 0, failed: 0 }));
    c.puzzleService.trackSharedAttempt = spy;
    c.book.trackSolves = false;
    c.puzzle = { id: 9, fen: FEN, moves: 'e2e4', bookFileName: 'b' };

    (c as any).book.recordTrack(false);

    expect(spy).not.toHaveBeenCalled();
  });

  it('resetPuzzle meldet einen failed-Track (Reset zählt als failed)', () => {
    const c = makeComponent();
    const spy = jasmine.createSpy('track').and.returnValue(of({ solved: 0, failed: 1 }));
    c.puzzleService.trackSharedAttempt = spy;
    spyOn(c as any, 'setupPuzzle');
    c.book.trackSolves = true;
    c.puzzle = { id: 9, fen: FEN, moves: 'e2e4', bookFileName: 'b' };

    c.resetPuzzle();

    expect(spy).toHaveBeenCalledWith(9, false, 0);   // 3. Arg = genutzte Tipp-Stufe (seit v0.202.0)
  });
});

describe('BookPuzzleComponent lange Lösezeit-Nachfrage', () => {
  function solvedComp(elapsed: number, resolvedSeconds: number) {
    const c = makeComponent();
    spyOn(c as any, 'enterSolutionReview');
    spyOn(c as any, 'updateBoard');
    spyOn(c as any, 'stopTimer');
    spyOn(c as any, 'startSolvedCountdown');
    spyOn(c.book as any, 'recordAttempt');
    spyOn(c.course as any, 'recordAttempt');
    spyOn(c.weekly as any, 'recordAttempt');
    c.puzzle = { id: 7, fen: FEN, moves: 'e2e4 e7e5', bookFileName: 'b' };
    c.elapsedSeconds = elapsed;
    // LongSolveService kapselt Schwellwert/Nachfrage — hier nur das Ergebnis simulieren.
    const resolve = jasmine.createSpy('resolve').and.returnValue(of(resolvedSeconds));
    (c as any).longSolve = { resolve };
    return { c, resolve };
  }

  it('wertet die vom LongSolveService gelieferte (ggf. gekappte) Zeit + zeichnet auf', () => {
    const { c, resolve } = solvedComp(900, 300);   // „war weg" → Service kappt auf 300
    (c as any).handleSolved(false);
    expect(resolve).toHaveBeenCalledWith(900, jasmine.any(Function));
    expect((c as any).solveSeconds).toBe(300);
    expect((c as any).course.recordAttempt).toHaveBeenCalled();
    expect((c as any).startSolvedCountdown).toHaveBeenCalled();
  });

  it('übernimmt die volle Zeit, wenn der Service sie unverändert zurückgibt', () => {
    const { c } = solvedComp(120, 120);
    (c as any).handleSolved(false);
    expect((c as any).solveSeconds).toBe(120);
  });
});

describe('BookPuzzleComponent Tipps (gestuft 1→3)', () => {
  const HINTS = { de: ['Motiv', 'Figur', 'Erster Zug'], en: ['Motif', 'Piece', 'First move'] };

  it('hat keine Tipps, wenn das Puzzle keine trägt', () => {
    const c = makeComponent();
    c.puzzle = { id: 1, fen: FEN, moves: 'e2e4', bookFileName: 'b' };
    expect(c.hasHints).toBeFalse();
    expect(c.availableHints.length).toBe(0);
  });

  it('wählt die aktive Sprache (Fallback en, da Mock kein currentLang hat)', () => {
    const c = makeComponent();
    c.puzzle = { id: 1, fen: FEN, moves: 'e2e4', bookFileName: 'b', hints: HINTS };
    (c as any).startPly = -1;   // FEN ist Trainingsstellung → moveIndex 0 = erster Löserzug (LLM-Tipps greifen)
    expect(c.hasHints).toBeTrue();
    expect(c.availableHints).toEqual(HINTS.en);
  });

  it('fällt auf de zurück, wenn nur de vorhanden ist', () => {
    const c = makeComponent();
    c.puzzle = { id: 1, fen: FEN, moves: 'e2e4', bookFileName: 'b', hints: { de: HINTS.de } };
    (c as any).startPly = -1;
    expect(c.availableHints).toEqual(HINTS.de);
  });

  it('deckt mit jedem Tipp eine Stufe mehr auf und stoppt bei 3', () => {
    const c = makeComponent();
    c.puzzle = { id: 1, fen: FEN, moves: 'e2e4', bookFileName: 'b', hints: HINTS };
    (c as any).startPly = -1;
    expect(c.hintLevel).toBe(0);
    expect(c.shownHints).toEqual([]);

    c.showNextHint();
    expect(c.hintLevel).toBe(1);
    expect(c.shownHints).toEqual(['Motif']);

    c.showNextHint(); c.showNextHint();
    expect(c.hintLevel).toBe(3);
    expect(c.shownHints).toEqual(HINTS.en);
    expect(c.canShowMoreHints).toBeFalse();

    c.showNextHint();           // über das Maximum hinaus → bleibt 3
    expect(c.hintLevel).toBe(3);
  });
});

describe('BookPuzzleComponent on-the-fly Tipps (Fallback ohne vorberechnete, z. B. Wochenpost)', () => {
  // Solver-Zustand direkt setzen (Basis-`chess` ist die Grundstellung = FEN); der erste erwartete
  // Löserzug ist solutionMoves[moveIndex]. FEN ist die Trainingsstellung → startPly -1, moveIndex 0.
  function atMove(c: any, moves: string[], moveIndex: number): void {
    (c as any).startPly = -1;
    (c as any).solutionMoves = moves;
    (c as any).moveIndex = moveIndex;
  }

  it('klassifiziert den aktuell erwarteten Löserzug, wenn keine vorberechneten Tipps da sind', () => {
    const c = makeComponent();
    const puzzle = { id: 1, fen: FEN, moves: 'e2e4 e7e5', bookFileName: 'b' };
    c.puzzle = puzzle;
    atMove(c, ['e2e4', 'e7e5'], 0);   // erster Löserzug e2e4 (ruhiger Bauernzug)

    expect(c.hints.hasPrecomputed).toBeFalse();
    expect(c.hasHints).toBeTrue();                    // on-the-fly Fallback greift
    expect(c.availableHints.length).toBe(3);
    expect(c.availableHints[0]).toBe('puzzles.hints.t1Quiet');   // translate-Mock gibt den Key zurück
  });

  it('liefert on-the-fly Tipps auch für einen SPÄTEREN Zug (nicht nur den ersten)', () => {
    const c = makeComponent();
    const puzzle = { id: 1, fen: FEN, moves: 'e2e4 e7e5 g1f3 b8c6', bookFileName: 'b' };
    c.puzzle = puzzle;
    atMove(c, ['e2e4', 'e7e5', 'g1f3', 'b8c6'], 2);   // dritter Zug g1f3 (Springer, ruhig)

    expect(c.availableHints.length).toBe(3);
    expect(c.availableHints[0]).toBe('puzzles.hints.t1Quiet');
    // Figur-Tipp (Stufe 2) nennt den Springer, nicht den Bauern vom ersten Zug
    expect(c.availableHints[1]).toContain('knight');
  });

  it('vorberechnete Tipps haben Vorrang vor dem on-the-fly Fallback — aber nur am ersten Löserzug', () => {
    const c = makeComponent();
    const HINTS = { en: ['Motif', 'Piece', 'Move'] };
    const puzzle = { id: 1, fen: FEN, moves: 'e2e4 e7e5', bookFileName: 'b', hints: HINTS };
    c.puzzle = puzzle;
    atMove(c, ['e2e4', 'e7e5'], 0);

    expect(c.hints.hasPrecomputed).toBeTrue();
    expect(c.availableHints).toEqual(HINTS.en);

    // an einem späteren Zug greifen die (nur für den Schlüsselzug erzeugten) LLM-Tipps NICHT mehr
    (c as any).moveIndex = 1;
    expect(c.availableHints).not.toEqual(HINTS.en);
  });
});

describe('BookPuzzleComponent alternative Lösung (kein Auto-Advance)', () => {
  function solvedComponent() {
    const c = makeComponent();
    spyOn(c as any, 'enterSolutionReview');
    spyOn(c as any, 'updateBoard');
    spyOn(c as any, 'stopTimer');
    spyOn(c.book as any, 'recordAttempt');
    spyOn(c.course as any, 'recordAttempt');
    spyOn(c.weekly as any, 'recordAttempt');
    spyOn(c as any, 'startSolvedCountdown');
    c.puzzle = { id: 7, fen: FEN, moves: 'e2e4 e7e5', bookFileName: 'b' };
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
});

describe('BookPuzzleComponent canFlagHints (Flag-Button-Sichtbarkeit)', () => {
  it('flaggbar im Buchmodus bei on-the-fly Tipps (echte BookPuzzle-Id, kein vorberechneter Tipp)', () => {
    const c = makeComponent();
    c.auth.isLoggedIn = true;
    spyOn(c as any, 'setupSolver');
    const puzzle = { id: 1, fen: FEN, moves: 'e2e4 e7e5', bookFileName: 'b' };
    (c as any).setupPuzzle(puzzle);
    c.puzzle = puzzle;
    // setupSolver ist gespiegelt → Solver-Zustand für die on-the-fly Tipps von Hand setzen
    (c as any).solutionMoves = ['e2e4', 'e7e5'];
    (c as any).moveIndex = 0;
    (c as any).startPly = -1;
    c.hintLevel = 1;                       // ein Tipp aufgedeckt

    expect(c.hints.hasPrecomputed).toBeFalse();
    expect(c.hints.canFlag).toBeTrue();
  });

  it('nicht flaggbar, solange kein Tipp aufgedeckt wurde', () => {
    const c = makeComponent();
    c.auth.isLoggedIn = true;
    spyOn(c as any, 'setupSolver');
    const puzzle = { id: 1, fen: FEN, moves: 'e2e4 e7e5', bookFileName: 'b' };
    (c as any).setupPuzzle(puzzle);
    c.puzzle = puzzle;
    c.hintLevel = 0;

    expect(c.hints.canFlag).toBeFalse();
  });

  it('NICHT flaggbar im Wochenpost-Modus (puzzle.id = Index, keine echte BookPuzzle-Id)', () => {
    const c = makeComponent();
    c.auth.isLoggedIn = true;
    c.inWeekly = true;
    spyOn(c as any, 'setupSolver');
    const puzzle = { id: 0, fen: FEN, moves: 'e2e4 e7e5', bookFileName: 'b' };
    (c as any).setupPuzzle(puzzle);
    c.puzzle = puzzle;
    (c as any).solutionMoves = ['e2e4', 'e7e5'];
    (c as any).moveIndex = 0;
    (c as any).startPly = -1;
    c.hintLevel = 1;

    expect(c.hasHints).toBeTrue();
    expect(c.hints.canFlag).toBeFalse();
  });

  it('nicht flaggbar, wenn nicht eingeloggt', () => {
    const c = makeComponent();
    c.auth.isLoggedIn = false;
    spyOn(c as any, 'setupSolver');
    const puzzle = { id: 1, fen: FEN, moves: 'e2e4 e7e5', bookFileName: 'b' };
    (c as any).setupPuzzle(puzzle);
    c.puzzle = puzzle;
    c.hintLevel = 1;

    expect(c.hints.canFlag).toBeFalse();
  });
});

describe('BookPuzzleComponent „dumme Tipps" markieren (Admin)', () => {
  it('toggleHintsFlag setzt das Flag und ruft den Service mit true', () => {
    const c = makeComponent();
    c.auth.isAdmin = true;
    c.snackbar.success = jasmine.createSpy('success');
    const spy = jasmine.createSpy('flag').and.returnValue(of({ id: 5, hintsFlagged: true }));
    c.puzzleService.flagBookPuzzleHints = spy;
    c.puzzle = { id: 5, fen: FEN, moves: 'e2e4', bookFileName: 'b', hintsFlagged: false };

    c.hints.toggleFlag();

    expect(spy).toHaveBeenCalledWith(5, true);
    expect(c.puzzle.hintsFlagged).toBeTrue();
    expect(c.hints.flagSaving).toBeFalse();
  });

  it('toggleHintsFlag hebt eine bestehende Markierung wieder auf', () => {
    const c = makeComponent();
    c.auth.isAdmin = true;
    c.snackbar.success = jasmine.createSpy('success');
    const spy = jasmine.createSpy('flag').and.returnValue(of({ id: 5, hintsFlagged: false }));
    c.puzzleService.flagBookPuzzleHints = spy;
    c.puzzle = { id: 5, fen: FEN, moves: 'e2e4', bookFileName: 'b', hintsFlagged: true };

    c.hints.toggleFlag();

    expect(spy).toHaveBeenCalledWith(5, false);
    expect(c.puzzle.hintsFlagged).toBeFalse();
  });
});

describe('BookPuzzleComponent Offline-Kursmodus', () => {
  const FILE = 'course-book.pgn';
  const BOOK_ID = 77;
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  function offlineCourse(mode: 'sequential' | 'random'): any {
    // Buch offline ablegen (bookId-Index inklusive).
    saveBookOffline(FILE, [
      { id: 1, fen: FEN, moves: 'e2e4', bookFileName: FILE },
      { id: 2, fen: FEN, moves: 'd2d4', bookFileName: FILE },
      { id: 3, fen: FEN, moves: 'c2c4', bookFileName: FILE },
    ] as any, BOOK_ID);
    const c = makeComponent();
    spyOn(c as any, 'setupPuzzle');
    c.inCourse = true;
    c.course.bookId = BOOK_ID;
    c.course.modeKind = mode;
    return c;
  }

  it('serviert offline das erste Buch-Puzzle aus dem Cache (sequenziell)', () => {
    const spy = spyOnProperty(navigator, 'onLine', 'get').and.returnValue(false);
    try {
      const c = offlineCourse('sequential');
      (c as any).course.loadNext();
      expect(c.puzzle?.id).toBe(1);
      expect(c.course.total).toBe(3);
      expect(c.loadError).toBeFalse();
    } finally { spy.and.callThrough(); }
  });

  it('rückt offline ans nächste ungelöste Puzzle vor', () => {
    const spy = spyOnProperty(navigator, 'onLine', 'get').and.returnValue(false);
    try {
      const c = offlineCourse('sequential');
      (c as any).course.offlineSolvedIds.add(1);
      (c as any).course.loadNext(1);   // nach Puzzle 1
      expect(c.puzzle?.id).toBe(2);
    } finally { spy.and.callThrough(); }
  });

  it('zeigt einen Fehler, wenn offline kein Buch gespeichert ist', () => {
    const spy = spyOnProperty(navigator, 'onLine', 'get').and.returnValue(false);
    try {
      const c = makeComponent();
      spyOn(c as any, 'setupPuzzle');
      c.inCourse = true;
      c.course.bookId = 999;   // nicht gecacht
      (c as any).course.loadNext();
      expect(c.loadError).toBeTrue();
      expect(c.puzzle).toBeNull();
    } finally { spy.and.callThrough(); }
  });
});

describe('BookPuzzleComponent anonymer öffentlicher Kurs', () => {
  const FILE = 'public-course.pgn';
  const BOOK_ID = 55;
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  function anonCourse(mode: 'sequential' | 'random'): any {
    const c = makeComponent();
    spyOn(c as any, 'setupPuzzle');
    c.auth.isLoggedIn = false;   // anonym
    c.inCourse = true;
    c.course.bookId = BOOK_ID;
    c.course.modeKind = mode;
    c.courseService.getPublicCourse = jasmine.createSpy('getPublicCourse').and.returnValue(of([
      { id: 1, fen: FEN, moves: 'e2e4', bookFileName: FILE },
      { id: 2, fen: FEN, moves: 'd2d4', bookFileName: FILE },
    ]));
    return c;
  }

  it('lädt die öffentlichen Puzzles und serviert das erste (ohne Login)', () => {
    const c = anonCourse('sequential');
    (c as any).course.loadNext();
    // Seitenweises Laden: erste Seite ab skip 0 mit einer Seitengröße — in der gewählten Sprache
    // (ohne Wahl die der Oberfläche; der Stub kennt keine, also 'en').
    expect(c.courseService.getPublicCourse).toHaveBeenCalledWith(BOOK_ID, 0, jasmine.any(Number), 'en');
    expect(c.puzzle?.id).toBe(1);
    expect(c.course.total).toBe(2);
    expect(c.loadError).toBeFalse();
  });

  it('merkt gelöste Puzzles lokal (persistiert, kein Server-Call)', () => {
    const c = anonCourse('sequential');
    (c as any).course.loadNext();
    c.puzzle = { id: 1, fen: FEN, moves: 'e2e4', bookFileName: FILE };
    (c as any).course.recordAttempt(true);
    expect((c as any).course.offlineSolvedIds.has(1)).toBeTrue();
    expect(c.course.solved).toBe(1);
    // Frisch aufgesetzte Komponente übernimmt den lokal gemerkten Fortschritt.
    const c2 = anonCourse('sequential');
    c2.course.bookId = BOOK_ID;
    (c2 as any).course.offlineSolvedIds = new Set<number>();
    // Re-Hydration wie im courseSub-Handler:
    const solved = JSON.parse(localStorage.getItem('rookhub_course_local_solved_' + BOOK_ID) || '[]');
    expect(solved).toContain(1);
  });

  it('zeigt „nicht verfügbar", wenn der Kurs nicht öffentlich ist (404)', () => {
    const c = anonCourse('sequential');
    c.courseService.getPublicCourse = jasmine.createSpy('getPublicCourse')
      .and.returnValue({ subscribe: (h: any) => { (h.error ?? (() => {}))(new Error('404')); return { unsubscribe() {} }; } });
    (c as any).course.loadNext();
    expect(c.loadError).toBeTrue();
  });
});

describe('BookPuzzleComponent Rückweg aus dem Kurs (UX-024)', () => {
  // Gäste spielen nur öffentliche Kurse (Kurz-URL); /courses hat für sie keine Seite, nur die Anmeldemaske.
  it('führt Gäste zur Startseite und beschriftet Pfeil und „Zur Übersicht“ entsprechend', () => {
    const c = makeComponent();
    c.auth.isLoggedIn = false;
    c.inCourse = true;
    c.course.backToCourse();
    expect(c.router.navigate).toHaveBeenCalledWith(['/']);
    expect(c.course.backKey('book.course.backToCourse')).toBe('book.course.toStart');
    expect(c.course.backKey('book.course.toOverview')).toBe('book.course.toStart');
  });

  it('führt Angemeldete eine Stufe hoch zur Seite des Kurses (Kapitel und Linien), nicht zur Kursliste', () => {
    const c = makeComponent();
    c.auth.isLoggedIn = true;
    c.inCourse = true;
    c.course.bookId = 42;
    c.course.chapterIndex = null;
    c.course.backToCourse();
    expect(c.router.navigate).toHaveBeenCalledWith(['/courses', 42], {});
    expect(c.course.backKey('book.course.backToCourse')).toBe('book.course.backToCourse');
    expect(c.course.backKey('book.course.toOverview')).toBe('book.course.toOverview');
  });

  it('nimmt im Kapitel-Modus das Kapitel als ?chapter= mit (dort aufgeklappt)', () => {
    const c = makeComponent();
    c.auth.isLoggedIn = true;
    c.inCourse = true;
    c.course.bookId = 42;
    c.course.chapterIndex = 3;
    c.course.backToCourse();
    expect(c.router.navigate).toHaveBeenCalledWith(['/courses', 42], { queryParams: { chapter: 3 } });
  });
});

describe('BookPuzzleComponent Info-/Erklärlinien (kein Quiz)', () => {
  it('eine IsInfoOnly-Linie geht in den INFO-Durchklick-Modus statt ins Quiz', () => {
    const c = makeComponent();
    const setup = spyOn(c as any, 'setupSolver');   // darf für Info-Linien NICHT laufen
    const puzzle = { id: 7, fen: FEN, moves: 'e2e4 e7e5 g1f3', bookFileName: 'b', isInfoOnly: true };
    c.puzzle = puzzle;
    (c as any).setupPuzzle(puzzle);
    expect(setup).not.toHaveBeenCalled();
    expect(c.state).toBe('INFO');
    expect(c.reviewMode).toBeTrue();
    expect(c.reviewIndex).toBe(0);
    expect(c.reviewTotal).toBe(3);   // ganze Linie durchklickbar
  });

  it('eine normale Linie startet den Solver und geht NICHT in INFO', () => {
    const c = makeComponent();
    const setup = spyOn(c as any, 'setupSolver');
    const puzzle = { id: 8, fen: FEN, moves: 'e2e4 e7e5 g1f3', bookFileName: 'b' };
    c.puzzle = puzzle;
    (c as any).setupPuzzle(puzzle);
    expect(setup).toHaveBeenCalled();
    expect(c.state).not.toBe('INFO');
  });

  it('eine Info-Linie mit ILLEGALER Chessable-Diagramm-FEN (kein König) rendert statisch, ohne zu werfen', () => {
    const c = makeComponent();
    // Muster-Einleitungsdiagramm ohne Könige — chess.js würde werfen; muss trotzdem angezeigt werden.
    const badFen = '8/2p1n3/3b1n2/3pp3/3PP3/2P5/1P3P2/8 w - - 0 1';
    const puzzle = { id: 13, fen: badFen, moves: '', startPly: -1, bookFileName: 'b', isInfoOnly: true,
                     comment: 'PATTERN 1. Increasing pawn tension …' };
    c.puzzle = puzzle;
    expect(() => (c as any).setupPuzzle(puzzle)).not.toThrow();
    expect(c.state).toBe('INFO');
    expect(c.reviewMode).toBeTrue();
    expect(c.boardFen).toBe(badFen);           // chessground zeigt das Diagramm verbatim
    expect(c.turnColor).toBe('white');
    expect(c.dests.size).toBe(0);              // keine Zug-Logik
    // Klicken der (leeren) Navigation darf ebenfalls nicht werfen.
    expect(() => c.reviewNext()).not.toThrow();
    expect(() => c.reviewPrev()).not.toThrow();
  });

  it('Kommentar einer Info-Linie mit illegaler FEN wird als Text geliefert (Getter wirft NICHT)', () => {
    const c = makeComponent();
    // Echte Info-Linie „📝64" (Buch 16): Stellung ohne Könige, Kommentar MIT Zugfolgen. Der
    // Kommentar-Varianten-Parser lief bis 0.317.1 ungeschützt in chess.js → der commentBlocks-Getter
    // warf mitten in der Change-Detection und riss Kommentar, Info-Card, „Weiter" und Teilen mit.
    const badFen = 'rn6/pp6/1P6/8/Q7/8/8/8 w - - 0 1';
    const intro = 'PATTERN 64. Sacrificing the queen …';
    const puzzle = {
      id: 64, fen: badFen, moves: '', startPly: -1, bookFileName: 'b', isInfoOnly: true,
      comment: intro,
      moveComments: { '-1': intro, '0': 'If the rook captures the queen, 1...Rxa7 2.bxa7 …' },
    };
    c.puzzle = puzzle;
    (c as any).setupPuzzle(puzzle);
    expect(c.state).toBe('INFO');
    expect(() => c.comments.blocks).not.toThrow();
    expect(c.comments.lines.length).toBe(1);
    // Der Text kommt vollständig durch; klickbare Zug-Chips gibt es hier (nicht validierbar) nicht.
    const segs: CommentSegment[] = c.comments.blocks[0];
    expect(segs.map(s => s.text ?? s.move).join('')).toBe(intro);
    expect(segs.every(s => !s.move)).toBeTrue();
  });

  it('eine Info-Linie mit illegaler FEN UND Demozügen lässt sich durchklicken (per Koordinaten)', () => {
    const c = makeComponent();
    // „📝65. Lasker-Loman" ohne weißen König; Demozüge Rh8+ Kxh8 gxf7 als UCI.
    const badFen = '6k1/5pp1/6P1/8/8/8/8/7R w - - 0 1';
    const puzzle = { id: 65, fen: badFen, moves: 'h1h8 g8h8 g6f7', startPly: -1, bookFileName: 'b', isInfoOnly: true };
    c.puzzle = puzzle;
    (c as any).setupPuzzle(puzzle);
    expect(c.state).toBe('INFO');
    expect(c.reviewTotal).toBe(3);            // 3 Halbzüge durchklickbar
    expect(c.boardFen).toBe(badFen);          // Index 0 = Ausgangsstellung
    c.reviewNext();
    expect(c.reviewIndex).toBe(1);
    expect(c.boardFen).toBe('6kR/5pp1/6P1/8/8/8/8/8 b - - 0 1');   // nach Rh8
    expect(c.lastMove).toEqual(['h1', 'h8']);
    c.reviewNext(); c.reviewNext();
    expect(c.reviewIndex).toBe(3);
    expect(c.boardFen).toBe('7k/5Pp1/8/8/8/8/8/8 b - - 0 1');      // nach Kxh8 gxf7
    c.reviewPrev();
    expect(c.reviewIndex).toBe(2);
  });

  it('courseNext auf einer Info-Linie merkt sie serverseitig + offline (überspringen beim Wiedereinstieg)', () => {
    const c = makeComponent();
    c.auth.isLoggedIn = true;   // serverseitiges Merken (markInfoSeen) ist ein eingeloggtes Verhalten
    spyOn(c.course as any, 'loadNext');   // eigentliches Nachladen unterbinden
    const seen = jasmine.createSpy('markInfoSeen').and.returnValue(of(undefined));
    c.courseService.markInfoSeen = seen;
    c.inCourse = true;
    c.course.bookId = 5;
    c.course.modeKind = 'sequential';
    c.puzzle = { id: 7, fen: FEN, moves: 'e2e4', bookFileName: 'b', isInfoOnly: true };

    c.course.next();

    expect(seen).toHaveBeenCalledWith(5, 7);
    expect((c as any).course.offlineSolvedIds.has(7)).toBeTrue();
  });

  it('courseNext auf einer Quiz-Linie merkt NICHT als Info-View', () => {
    const c = makeComponent();
    spyOn(c.course as any, 'loadNext');
    const seen = jasmine.createSpy('markInfoSeen').and.returnValue(of(undefined));
    c.courseService.markInfoSeen = seen;
    c.inCourse = true;
    c.course.bookId = 5;
    c.course.modeKind = 'sequential';
    c.puzzle = { id: 9, fen: FEN, moves: 'e2e4', bookFileName: 'b' };   // kein isInfoOnly

    c.course.next();
    expect(seen).not.toHaveBeenCalled();
  });
});

describe('BookPuzzleComponent Kommentar-Anzeige (displayComment)', () => {
  it('außerhalb des Reviews zeigt sie den Puzzle-Kommentar', () => {
    const c = makeComponent();
    c.puzzle = { id: 1, fen: FEN, moves: 'e2e4', bookFileName: 'b', comment: 'Einleitung' };
    c.reviewMode = false;
    c.moveComment = 'sollte-ignoriert-werden';
    expect(c.comments.display).toBe('Einleitung');
  });

  it('im Review bevorzugt sie den Zug-Kommentar, fällt sonst auf den Puzzle-Kommentar zurück', () => {
    const c = makeComponent();
    c.puzzle = { id: 1, fen: FEN, moves: 'e2e4', bookFileName: 'b', comment: 'Einleitung' };
    c.reviewMode = true;
    c.moveComment = 'Zug-Kommentar';
    expect(c.comments.display).toBe('Zug-Kommentar');
    c.moveComment = null;
    expect(c.comments.display).toBe('Einleitung');
  });

  it('ohne Puzzle ist sie null', () => {
    const c = makeComponent();
    c.puzzle = null;
    expect(c.comments.display).toBeNull();
  });

  it('während des Lösens STAPELT commentLines die Zug-Kommentare (kein Intro-Rückfall)', () => {
    const c = makeComponent();
    c.puzzle = { id: 1, fen: FEN, moves: 'e2e4 e7e5 g1f3 b8c6', bookFileName: 'b', startPly: 0,
      comment: 'Einleitung', moveComments: { '0': 'Guter erster Zug', '2': 'Springer raus' } };
    c.reviewMode = false;
    (c as any).onSolutionPath = true;
    (c as any).startPly = 0;
    (c as any).state = 'AWAITING_USER_MOVE';

    (c as any).moveIndex = 0;                                  // vor dem ersten Zug → Einleitung
    expect(c.comments.lines).toEqual(['Einleitung']);
    (c as any).moveIndex = 1;                                  // erster Löserzug noch ausstehend → Einleitung bleibt oben (linger), ply-0-Kommentar darunter
    expect(c.comments.lines).toEqual(['Einleitung', 'Guter erster Zug']);
    (c as any).moveIndex = 2;                                  // 1. Löserzug gemacht → Einleitung weg, ply 1 KEIN Kommentar → bleibt beim einen
    expect(c.comments.lines).toEqual(['Guter erster Zug']);
    (c as any).moveIndex = 3;                                  // ply 2 hat Kommentar → darunter gestapelt
    expect(c.comments.lines).toEqual(['Guter erster Zug', 'Springer raus']);
    (c as any).moveIndex = 4;                                  // ply 3 KEIN Kommentar → KEIN Intro-Rückfall
    expect(c.comments.lines).toEqual(['Guter erster Zug', 'Springer raus']);
    (c as any).onSolutionPath = false;                         // off-path (Fehlzug) → KEIN Intro-Rückfall
    expect(c.comments.lines).toEqual([]);
  });

  it('commentLines: nach einem Fehlzug (off-path) kein Rückfall auf die Einleitung', () => {
    const c = makeComponent();
    c.puzzle = { id: 1, fen: FEN, moves: 'e2e4 e7e5 g1f3 b8c6', bookFileName: 'b', startPly: 0,
      comment: 'Einleitung', moveComments: { '0': 'Guter erster Zug' } } as any;
    c.reviewMode = false;
    (c as any).startPly = 0;
    (c as any).state = 'AWAITING_USER_MOVE';

    // Vor dem 1. Zug: Einleitung.
    (c as any).onSolutionPath = true;
    (c as any).moveIndex = 0;
    expect(c.comments.lines).toEqual(['Einleitung']);

    // Erster Löserzug ausstehend: Einleitung bleibt einen Halbzug länger stehen, ply-0-Kommentar darunter.
    (c as any).moveIndex = 1;
    expect(c.comments.lines).toEqual(['Einleitung', 'Guter erster Zug']);

    // 1. Löserzug gemacht → Einleitung weg, nur noch der Zug-Kommentar.
    (c as any).moveIndex = 2;
    expect(c.comments.lines).toEqual(['Guter erster Zug']);

    // Danach FALSCH → off-path: die Einleitung darf NICHT wieder auftauchen (Bug-Report Buch 84572).
    (c as any).onSolutionPath = false;
    expect(c.comments.lines).toEqual([]);
  });

  it('commentLines: Mid-Line-Puzzle (startPly ≥ 1) zeigt den Kommentar NICHT zu früh', () => {
    // Regression: `moveIndex` ist absolut (nach Setup = startPly+1). Die Stapel-Schleife addierte
    // `start` erneut dazu → bei startPly ≥ 1 erschienen Kommentare um startPly Halbzüge zu früh
    // (Daily 2026-07-05: Zug-31-Kommentar bei absolutem ply 59 tauchte schon nach De7/ply 58 auf).
    const c = makeComponent();
    // comment=null → keine Einleitung, damit dieser Test rein die Zug-Kommentar-Terminierung prüft
    // (der Einleitungs-Linger ist separat abgedeckt).
    c.puzzle = { id: 1, fen: FEN, moves: 'e2e4 e7e5 g1f3 b8c6 f1c4', bookFileName: 'b', startPly: 2,
      comment: null, moveComments: { '3': 'Springer-Kommentar' } } as any;
    c.reviewMode = false;
    (c as any).onSolutionPath = true;
    (c as any).startPly = 2;
    (c as any).state = 'AWAITING_USER_MOVE';

    (c as any).moveIndex = 3;   // nach Setup: letzter gespielter Halbzug = ply 2 (ohne Kommentar)
    expect(c.comments.lines).toEqual([]);        // KEIN verfrühter Kommentar
    (c as any).moveIndex = 4;   // ply 3 gespielt → dessen Kommentar erscheint
    expect(c.comments.lines).toEqual(['Springer-Kommentar']);
  });

  it('commentLines: leer ohne jeden Kommentar während des Lösens (kein Intro)', () => {
    const c = makeComponent();
    c.puzzle = { id: 1, fen: FEN, moves: 'e2e4 e7e5', bookFileName: 'b', startPly: 0, comment: 'Einleitung' };
    c.reviewMode = false;
    (c as any).onSolutionPath = true;
    (c as any).startPly = 0;
    (c as any).state = 'AWAITING_USER_MOVE';
    (c as any).moveIndex = 2;                                  // gespielt, aber keine moveComments
    expect(c.comments.lines).toEqual([]);                        // → Block ausgeblendet, KEIN Intro
  });
});

describe('BookPuzzleComponent Abschlusskommentar nach der Lösung', () => {
  it('enterSolutionReview zeigt den Kommentar NACH dem letzten Zug (statt der Einleitung)', () => {
    const c = makeComponent();
    c.puzzle = {
      id: 1, fen: FEN, moves: 'e2e4', bookFileName: 'b', startPly: 0,
      comment: 'Only after...', moveComments: { '-1': 'Only after...', '0': 'Abschlusstext' },
    };
    (c as any).enterSolutionReview();
    expect(c.reviewMode).toBeTrue();
    expect(c.comments.display).toBe('Abschlusstext');   // Schlusstext, nicht die Einleitung
  });

  it('erkennt einen Abschlusskommentar nach dem letzten Zug', () => {
    const c = makeComponent();
    c.puzzle = { id: 1, fen: FEN, moves: 'e2e4', bookFileName: 'b', moveComments: { '0': 'Ende' } };
    expect((c as any).hasTrailingSolutionComment).toBeTrue();
  });

  it('ohne Kommentar nach dem letzten Zug ist es kein Trailing-Kommentar (nur Einleitung zählt nicht)', () => {
    const c = makeComponent();
    c.puzzle = { id: 2, fen: FEN, moves: 'e2e4', bookFileName: 'b', moveComments: { '-1': 'nur intro' } };
    expect((c as any).hasTrailingSolutionComment).toBeFalse();
  });

  it('finalizeSolve springt bei Abschlusstext NICHT automatisch weiter (kein Countdown)', () => {
    const c = makeComponent();
    const countdown = spyOn(c as any, 'startSolvedCountdown');
    spyOn(c.course as any, 'recordAttempt');
    spyOn(c.weekly as any, 'recordAttempt');
    spyOn(c.book as any, 'recordAttempt');
    spyOn(c.book as any, 'recordTrack');
    c.puzzle = { id: 1, fen: FEN, moves: 'e2e4', bookFileName: 'b', moveComments: { '0': 'Abschlusstext' } };
    (c as any).finalizeSolve();
    expect(countdown).not.toHaveBeenCalled();
  });

  it('finalizeSolve springt ohne Abschlusstext wie bisher automatisch weiter (Countdown)', () => {
    const c = makeComponent();
    const countdown = spyOn(c as any, 'startSolvedCountdown');
    spyOn(c.course as any, 'recordAttempt');
    spyOn(c.weekly as any, 'recordAttempt');
    spyOn(c.book as any, 'recordAttempt');
    spyOn(c.book as any, 'recordTrack');
    c.puzzle = { id: 1, fen: FEN, moves: 'e2e4', bookFileName: 'b' };   // keine moveComments
    (c as any).finalizeSolve();
    expect(countdown).toHaveBeenCalled();
  });

  /** Beide Vollbild-Arten setzen `document.fullscreenElement` — nur das Brett-Vollbild versteckt den Text. */
  function finalizeWithTrailingCommentIn(fsElement: Element | null): jasmine.Spy {
    const c = makeComponent();
    const countdown = spyOn(c as any, 'startSolvedCountdown');
    spyOn(c.course as any, 'recordAttempt');
    spyOn(c.weekly as any, 'recordAttempt');
    spyOn(c.book as any, 'recordAttempt');
    spyOn(c.book as any, 'recordTrack');
    spyOnProperty(document, 'fullscreenElement', 'get').and.returnValue(fsElement);
    c.puzzle = { id: 1, fen: FEN, moves: 'e2e4', bookFileName: 'b', moveComments: { '0': 'Abschlusstext' } };
    (c as any).finalizeSolve();
    return countdown;
  }

  it('finalizeSolve bleibt im APP-Vollbild bei Abschlusstext stehen (Text und „Weiter" sind sichtbar)', () => {
    expect(finalizeWithTrailingCommentIn(document.documentElement)).not.toHaveBeenCalled();
  });

  it('finalizeSolve springt im BRETT-Vollbild trotz Abschlusstext weiter (dort gibt es kein „Weiter")', () => {
    expect(finalizeWithTrailingCommentIn(document.createElement('div'))).toHaveBeenCalled();
  });

  /** Tagespuzzle (Wunsch 25.11.2026): kein Countdown, auch nicht im Brett-Vollbild — die Lösung bleibt stehen,
   *  „Nächstes Puzzle“ (ohne Zahl) führt erst auf Klick zu den Zufallspuzzles. */
  function finalizeDailyIn(fsElement: Element | null): { countdown: jasmine.Spy; c: any } {
    const c = makeComponent();
    const countdown = spyOn(c as any, 'startSolvedCountdown');
    spyOn(c.course as any, 'recordAttempt');
    spyOn(c.weekly as any, 'recordAttempt');
    spyOn(c.book as any, 'recordAttempt');
    spyOn(c.book as any, 'recordTrack');
    spyOnProperty(document, 'fullscreenElement', 'get').and.returnValue(fsElement);
    c.daily.date = '20260714';
    c.puzzle = { id: 1, fen: FEN, moves: 'e2e4', bookFileName: 'b' };
    (c as any).finalizeSolve();
    return { countdown, c };
  }

  it('finalizeSolve startet beim Tagespuzzle keinen Countdown und verlässt die Seite nicht', () => {
    const { countdown, c } = finalizeDailyIn(null);
    expect(countdown).not.toHaveBeenCalled();
    expect(c.router.navigate).not.toHaveBeenCalled();
    expect(c.solvedCountdown).toBe(0);
  });

  it('finalizeSolve startet beim Tagespuzzle auch im BRETT-Vollbild keinen Countdown', () => {
    expect(finalizeDailyIn(document.createElement('div')).countdown).not.toHaveBeenCalled();
  });
});

/**
 * Kumulierte Tagespuzzle-Lösezeit: Wiederbesuch führt die gemerkte Zeit fort, der Sekunden-Tick
 * persistiert den Zwischenstand, ein erfasster Versuch beendet das Kumulieren.
 */
describe('BookPuzzleComponent Daily kumulierte Lösezeit', () => {
  const DATE = '20260718';
  beforeEach(() => localStorage.removeItem('rookhub_daily_elapsed'));
  afterEach(() => localStorage.removeItem('rookhub_daily_elapsed'));

  function makeDaily(): any {
    const c: any = makeComponent();
    c.puzzle = { id: 42, fen: FEN, moves: 'e2e4 e7e5', bookFileName: 'b' };
    c.daily.date = DATE;
    return c;
  }

  it('resumes the stored time when solving begins again (revisit)', () => {
    saveDailyElapsed(DATE, 120);
    const c = makeDaily();
    (c as any).onSolvingBegins();
    expect(c.elapsedSeconds).toBe(120);
    (c as any).stopTimer();
  });

  it('starts at 0 without a stored time and outside the daily mode', () => {
    const c = makeDaily();
    (c as any).onSolvingBegins();
    expect(c.elapsedSeconds).toBe(0);
    (c as any).stopTimer();
    saveDailyElapsed(DATE, 99);
    const plain = makeComponent();
    (plain as any).puzzle = { id: 1, fen: FEN, moves: 'e2e4 e7e5', bookFileName: 'b' };
    (plain as any).onSolvingBegins();          // kein Daily → keine Fortführung
    expect((plain as any).elapsedSeconds).toBe(0);
    (plain as any).stopTimer();
  });

  it('the timer tick persists the current stand', () => {
    const c = makeDaily();
    c.elapsedSeconds = 42;
    (c as any).onTimerTick();
    expect(loadDailyElapsed(DATE)).toBe(42);
  });

  it('a recorded attempt (logged in) clears the stored time', () => {
    saveDailyElapsed(DATE, 99);
    const c = makeDaily();
    c.auth = { isLoggedIn: true };
    c.puzzleService.recordBookAttempt = () => ({ subscribe: () => {} });
    (c as any).book.recordAttempt(false);
    expect(loadDailyElapsed(DATE)).toBe(0);
  });

  it('an anonymous FAIL keeps accumulating (nothing recorded server-side), a solve clears', () => {
    saveDailyElapsed(DATE, 99);
    const c = makeDaily();                      // auth.isLoggedIn = false
    c.puzzleService.ensureSessionId = () => 's1';
    c.puzzleService.recordBookAttemptAnonymous = () => ({ subscribe: () => {} });
    (c as any).book.recordAttempt(false);        // anon-Fail wird nicht gemeldet
    expect(loadDailyElapsed(DATE)).toBe(99);
    (c as any).book.recordAttempt(true);         // P-1: derselbe Durchgang zählt nach dem Fehlversuch nicht als gelöst
    expect(loadDailyElapsed(DATE)).toBe(99);
    (c as any).book.resetAttempt();              // neuer Durchgang (z. B. Neuladen)
    (c as any).book.recordAttempt(true);         // anon-Solve wird gemeldet → Ende der Kumulation
    expect(loadDailyElapsed(DATE)).toBe(0);
  });

  it('leaving mid-run stores the final stand; after SOLVED it does not resurrect', () => {
    const c = makeDaily();
    c.state = 'AWAITING_USER_MOVE';
    (c as any).startTimer(33);      // laufende Stoppuhr mit fortgeführtem Stand (ngOnDestroy stoppt sie)
    c.ngOnDestroy();
    expect(loadDailyElapsed(DATE)).toBe(33);
    localStorage.removeItem('rookhub_daily_elapsed');
    const done = makeDaily();
    done.state = 'SOLVED';
    done.elapsedSeconds = 50;
    done.ngOnDestroy();
    expect(loadDailyElapsed(DATE)).toBe(0);     // erfasster Versuch bleibt gelöscht
  });
});

describe('BookPuzzleComponent Kurs kumulierte Lösezeit', () => {
  const KEY = 'course:77';
  beforeEach(() => localStorage.removeItem('rookhub_solve_elapsed'));
  afterEach(() => localStorage.removeItem('rookhub_solve_elapsed'));

  function makeCourse(): any {
    const c: any = makeComponent();
    c.puzzle = { id: 77, fen: FEN, moves: 'e2e4 e7e5', bookFileName: 'b' };
    c.inCourse = true;
    c.course.bookId = 5;
    return c;
  }

  it('resumes the stored time when solving begins again (refresh)', () => {
    saveSolveElapsed(KEY, 60);
    const c = makeCourse();
    (c as any).onSolvingBegins();
    expect(c.elapsedSeconds).toBe(60);
    (c as any).stopTimer();
  });

  it('starts at 0 without a stored time; a plain book puzzle never resumes', () => {
    const c = makeCourse();
    (c as any).onSolvingBegins();
    expect(c.elapsedSeconds).toBe(0);
    (c as any).stopTimer();
    saveSolveElapsed(KEY, 99);
    const plain = makeComponent();
    (plain as any).puzzle = { id: 77, fen: FEN, moves: 'e2e4 e7e5', bookFileName: 'b' };
    (plain as any).onSolvingBegins();          // kein Kursmodus → keine Fortführung
    expect((plain as any).elapsedSeconds).toBe(0);
    (plain as any).stopTimer();
  });

  it('the timer tick persists the current stand (course mode only)', () => {
    const c = makeCourse();
    c.elapsedSeconds = 42;
    (c as any).onTimerTick();
    expect(loadSolveElapsed(KEY)).toBe(42);
    const plain = makeComponent();
    (plain as any).puzzle = { id: 78, fen: FEN, moves: 'e2e4 e7e5', bookFileName: 'b' };
    (plain as any).elapsedSeconds = 33;
    (plain as any).onTimerTick();              // außerhalb des Kurses wird nichts gemerkt
    expect(loadSolveElapsed('course:78')).toBe(0);
  });

  it('a recorded course attempt (logged in) clears the stored time', () => {
    saveSolveElapsed(KEY, 99);
    const c = makeCourse();
    c.auth = { isLoggedIn: true };
    c.courseService.recordResult = () => ({ subscribe: () => {} });
    (c as any).course.recordAttempt(false);
    expect(loadSolveElapsed(KEY)).toBe(0);
  });

  it('an anonymous course attempt clears too (retry starts fresh)', () => {
    saveSolveElapsed(KEY, 99);
    const c = makeCourse();                    // auth.isLoggedIn = false → isAnonCourse
    (c as any).course.recordAttempt(false);
    expect(loadSolveElapsed(KEY)).toBe(0);
  });

  it('leaving mid-run stores the final stand; after SOLVED it does not resurrect', () => {
    const c = makeCourse();
    c.state = 'AWAITING_USER_MOVE';
    (c as any).startTimer(33);      // laufende Stoppuhr mit fortgeführtem Stand (ngOnDestroy stoppt sie)
    c.ngOnDestroy();
    expect(loadSolveElapsed(KEY)).toBe(33);
    localStorage.removeItem('rookhub_solve_elapsed');
    const done = makeCourse();
    done.state = 'SOLVED';
    done.elapsedSeconds = 50;
    done.ngOnDestroy();
    expect(loadSolveElapsed(KEY)).toBe(0);     // erfasster Versuch bleibt gelöscht
  });
});

/**
 * Wochenpost-Spielweise (v0.341.0): Trainingsmodus (Brett eingefroren) vs. Einfachmodus
 * (Figuren ziehbar). Geprüft wird, was die WERTUNG betrifft — welcher Modus am Puzzle
 * hängt, wann das Auge ihn kippt, und dass das Umschalten die Wahl für den Post festhält.
 */
describe('BookPuzzleComponent Wochenpost-Spielweise', () => {
  const KEY = 'rookhub_weekly_mode_7';

  function makeWeekly(): any {
    const c = makeComponent();
    c.inWeekly = true;
    c.weekly.id = 7;
    c.auth.isLoggedIn = true;
    c.puzzle = { id: 2, fen: FEN, moves: 'e2e4 e7e5', bookFileName: 'b' };
    c.weeklyService.recordAttempt = jasmine.createSpy('recordAttempt').and.returnValue(of({
      weeklyPostId: 7, total: 5, playedCount: 1, solvedCount: 1, completed: false,
      totalSeconds: 10, trainingCount: 1, easyCount: 0,
    }));
    return c;
  }

  afterEach(() => sessionStorage.removeItem(KEY));

  it('Trainingsmodus friert das Brett ein, Einfachmodus nicht', () => {
    const c = makeWeekly();
    c.weekly.mode = 'training';
    c.weekly.applyMode();
    expect(c.visualizationMode).toBe(1);

    c.weekly.mode = 'easy';
    c.weekly.applyMode();
    expect(c.visualizationMode).toBe(0);
  });

  it('gemeldet wird der eingestellte Modus', () => {
    const c = makeWeekly();
    c.weekly.mode = 'easy';
    c.weekly.applyMode();
    c.weekly.recordAttempt(true);
    expect(c.weeklyService.recordAttempt).toHaveBeenCalledWith(
      7, 2, true, jasmine.any(Number), 0, 0, 0, 'easy');
  });

  it('Auge NACH dem ersten Zug kippt das Puzzle auf „einfach"', () => {
    const c = makeWeekly();
    c.weekly.mode = 'training';
    c.weekly.applyMode();
    c.moveLog = ['e2e4'];        // erster Zug ist gespielt
    c.onVizShow();               // aufgedeckt
    c.weekly.recordAttempt(false);
    expect(c.weeklyService.recordAttempt).toHaveBeenCalledWith(
      7, 2, false, jasmine.any(Number), 0, 0, 0, 'easy');
  });

  it('Auge VOR dem ersten Zug ist normale Vorbereitung und kippt nichts', () => {
    const c = makeWeekly();
    c.weekly.mode = 'training';
    c.weekly.applyMode();
    c.moveLog = [];              // noch kein Zug
    c.onVizShow();
    c.weekly.recordAttempt(true);
    expect(c.weeklyService.recordAttempt).toHaveBeenCalledWith(
      7, 2, true, jasmine.any(Number), 0, 0, 0, 'training');
  });

  it('das nächste Puzzle startet wieder unaufgedeckt (Kipp-Marke gilt je Puzzle)', () => {
    const c = makeWeekly();
    c.weekly.mode = 'training';
    c.moveLog = ['e2e4'];
    c.onVizShow();
    c.weekly.applyMode();         // neues Puzzle setzt die Spielweise frisch
    c.weekly.recordAttempt(true);
    expect(c.weeklyService.recordAttempt).toHaveBeenCalledWith(
      7, 2, true, jasmine.any(Number), 0, 0, 0, 'training');
  });

  it('Umschalten wechselt den Modus und merkt ihn für diesen Wochenpost', () => {
    const c = makeWeekly();
    c.weekly.mode = 'training';
    c.weekly.toggleMode();
    expect(c.weekly.mode).toBe('easy');
    expect(sessionStorage.getItem(KEY)).toBe('easy');

    c.weekly.toggleMode();
    expect(c.weekly.mode).toBe('training');
    expect(sessionStorage.getItem(KEY)).toBe('training');
  });

  it('gemerkte Wahl wird übernommen, ohne erneut zu fragen', () => {
    sessionStorage.setItem(KEY, 'easy');
    const c = makeWeekly();
    c.dialog.open = jasmine.createSpy('open');
    c.weekly.askMode();
    expect(c.dialog.open).not.toHaveBeenCalled();
    expect(c.weekly.mode).toBe('easy');
    expect(c.visualizationMode).toBe(0);
  });

  // UI-Sweep 2026-10-11 (r2-rk-weekly-mode-dialog): der Wochenpost fragt über den GEMEINSAMEN Spielweisen-Dialog,
  // nur Titel/Einleitung/Hinweis sind seine — Kacheln und Erklärtexte sind die der Puzzles (kein Entwicklertext).
  it('fragt über den gemeinsamen Spielweisen-Dialog mit Wochenpost-Titel und merkt die Wahl', () => {
    const c = makeWeekly();
    c.dialog.open = jasmine.createSpy('open');
    c.solveMode.openDialog = jasmine.createSpy('openDialog').and.returnValue(of({ mode: 'easy', applyAll: false }));
    const setup = spyOn(c, 'setupPuzzle');   // das erste Puzzle wird mit der Wahl neu aufgesetzt (ohne Engine im Test)
    c.weekly.askMode();
    expect(setup).toHaveBeenCalledWith(c.puzzle);
    expect(c.dialog.open).not.toHaveBeenCalled();
    const data = c.solveMode.openDialog.calls.mostRecent().args[0];
    expect(data).toEqual({ title: 'weekly.mode.title', intro: 'weekly.mode.intro', hint: 'weekly.mode.switchHint' });
    expect(data.trainingDesc).toBeUndefined();   // gleiche Beschreibung wie bei den Puzzles
    expect(c.weekly.mode).toBe('easy');
    expect(sessionStorage.getItem(KEY)).toBe('easy');
    expect(c.visualizationMode).toBe(0);
  });

  it('ohne Wahl geschlossen: Training für jetzt, aber nichts gemerkt (K13)', () => {
    const c = makeWeekly();
    c.solveMode.openDialog = jasmine.createSpy('openDialog').and.returnValue(of(undefined));
    const setup = spyOn(c, 'setupPuzzle');
    c.weekly.askMode();
    expect(c.weekly.mode).toBe('training');
    expect(c.visualizationMode).toBe(1);
    expect(setup).toHaveBeenCalledWith(c.puzzle);
    expect(sessionStorage.getItem(KEY)).toBeNull();
  });

  it('anonyme Besucher werden nicht gefragt (für sie wird nichts gewertet)', () => {
    const c = makeWeekly();
    c.auth.isLoggedIn = false;
    c.dialog.open = jasmine.createSpy('open');
    c.weekly.askMode();
    expect(c.dialog.open).not.toHaveBeenCalled();
    expect(c.weekly.mode).toBe('training');
  });
});

/**
 * Spielweisen-Abfrage der drei Bereiche Kurs / Tagespuzzle / einzelnes Buch-Puzzle.
 * Die Wochenpost hat ihre eigene Abfrage (weiter oben getestet) und bleibt unberührt.
 */
describe('BookPuzzleComponent Spielweise (Kurs/Tagespuzzle/Buch)', () => {
  const P: any = { id: 5, fen: FEN, moves: 'e2e4 e7e5', bookFileName: 'b.pgn', bookTitle: 'Mein Kurs' };

  /** Komponente mit stillgelegtem Solver-Aufbau (setupPuzzle selbst bleibt echt). */
  function makeSolver(): any {
    const c = makeComponent();
    spyOn(c, 'setupSolver');
    spyOn(c, 'clearSolutionPlay');
    c.prefs.setVisualization = (v: number) => { c.prefs.visualization = v; };
    return c;
  }

  function makeCourse(): any {
    const c = makeSolver();
    c.inCourse = true;
    c.course.bookId = 12;
    c.puzzle = P;
    return c;
  }

  it('Kurs: fragt beim ersten Puzzle — je Kurs eigener Bereich, „Kurse" im Titel, Kursname als Unterzeile', () => {
    // UI-Sweep 2026-10-11 (r2-rp-mode-title): der lange Buchtitel stand vorher in der Überschrift.
    const c = makeCourse();
    c.setupPuzzle(P);
    expect(c.solveMode.asked.length).toBe(1);
    expect(c.solveMode.asked[0].scope).toBe('course:12');
    expect(c.solveMode.asked[0].data.title).toBe('solveMode.titleCourses');
    expect(c.solveMode.asked[0].data.subtitle).toBe('Mein Kurs');
    expect(c.solveMode.asked[0].data.scopeLabel).toBeUndefined();
  });

  it('Kurs: fragt beim zweiten Puzzle nicht erneut', () => {
    const c = makeCourse();
    c.setupPuzzle(P);
    c.setupPuzzle({ ...P, id: 6 });
    c.setupPuzzle({ ...P, id: 7 });
    expect(c.solveMode.asked.length).toBe(1);
  });

  it('Kurs: ein anderer Kurs wird eigens gefragt', () => {
    const c = makeCourse();
    c.setupPuzzle(P);
    c.course.bookId = 13;
    c.setupPuzzle(P);
    expect(c.solveMode.asked.map((a: any) => a.scope)).toEqual(['course:12', 'course:13']);
  });

  it('wendet die Stufe der Wahl an: einfach = 0, Training = eingestellte Stufe (mind. 1)', () => {
    const easy = makeCourse();
    easy.solveMode.answer = 'easy';
    easy.setupPuzzle(P);
    expect(easy.visualizationMode).toBe(0);
    expect(easy.solveModes.choice).toBe('easy');

    const training = makeCourse();
    training.prefs.visualization = 3;      // Blind/Unsichtbar bleibt erhalten
    training.solveMode.answer = 'training';
    training.setupPuzzle(P);
    expect(training.visualizationMode).toBe(3);

    const minimum = makeCourse();
    minimum.prefs.visualization = 0;       // Training hebt mindestens auf Stufe 1
    minimum.setupPuzzle(P);
    expect(minimum.visualizationMode).toBe(1);
  });

  it('setzt das Puzzle erst nach der Antwort auf (Stoppuhr läuft nicht hinter dem Dialog)', () => {
    const c = makeCourse();
    c.solveMode.defer = true;
    c.setupPuzzle(P);
    expect(c.setupSolver).not.toHaveBeenCalled();
    c.solveMode.pending('easy');
    expect(c.setupSolver).toHaveBeenCalled();
    expect(c.visualizationMode).toBe(0);
  });

  // Codereview UX-045: hinter dem Dialog stand die Grundstellung und „Puzzle wird geladen…", obwohl Titel und
  // Kommentar schon da waren.
  it('zeigt hinter dem Dialog schon die Aufgabe (statt Grundstellung) und meldet das Warten auf die Wahl', () => {
    const c = makeCourse();
    c.solveMode.defer = true;
    const AUFGABE = 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3';
    c.setupPuzzle({ ...P, fen: AUFGABE, moves: 'f1b5 a7a6' });
    expect(c.awaitingSolveMode).toBeTrue();
    expect(c.boardFen).toBe(AUFGABE);
    expect(c.orientation).toBe('black');
    expect(c.setupSolver).not.toHaveBeenCalled();

    c.solveMode.pending('training');
    expect(c.awaitingSolveMode).toBeFalse();
    expect(c.setupSolver).toHaveBeenCalled();
  });

  // Nacharbeit UX-045: Kommt der Dialog nach einer Info-Linie (Kurs-Einführung, „Weiter im Buch"), blieben deren
  // INFO-Karte, Pfeile, Kommentar und Varianten-Vorschau über der neuen Aufgabe stehen.
  it('verlässt hinter dem Dialog den Review-/INFO-Zustand der vorigen Info-Linie', () => {
    const c = makeCourse();
    c.solveMode.defer = true;
    const info = { ...P, id: 4, moves: 'e2e4 e7e5 g1f3', isInfoOnly: true };
    c.puzzle = info;
    c.setupPuzzle(info);
    expect(c.state).toBe('INFO');
    expect(c.solveMode.asked.length).toBe(0);
    c.reviewShapes = [{ orig: 'e2', dest: 'e4', brush: 'green' }];
    c.moveComment = 'Erklärung der Info-Linie';
    c.variationPreview = { fen: FEN, lastMove: ['e2', 'e4'] };

    const AUFGABE = 'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3';
    const quiz = { ...P, id: 5, fen: AUFGABE, moves: 'f1b5 a7a6' };
    c.puzzle = quiz;
    c.setupPuzzle(quiz);

    expect(c.solveMode.asked.length).toBe(1);
    expect(c.awaitingSolveMode).toBeTrue();
    expect(c.state).toBe('LOADING');           // Status-Karte bittet um die Wahl statt der INFO-Karte
    expect(c.reviewMode).toBeFalse();
    expect(c.solutionReview).toBeFalse();
    expect(c.reviewShapes).toEqual([]);
    expect(c.moveComment).toBeNull();
    expect(c.variationPreview).toBeNull();
    expect(c.boardFen).toBe(AUFGABE);
    expect(c.setupSolver).not.toHaveBeenCalled();

    c.solveMode.pending('training');
    expect(c.awaitingSolveMode).toBeFalse();
    expect(c.setupSolver).toHaveBeenCalledWith(AUFGABE, 'f1b5 a7a6', 0);
  });

  it('Tagespuzzle nutzt den Bereich „daily", das Einzel-Buch-Puzzle „book"', () => {
    const daily = makeSolver();
    daily.daily.date = '20260808';
    daily.puzzle = P;
    daily.setupPuzzle(P);
    expect(daily.solveMode.asked[0].scope).toBe('daily');
    expect(daily.solveMode.asked[0].data.scopeLabel).toBe('solveMode.scope.daily');

    const book = makeSolver();
    book.puzzle = P;
    book.setupPuzzle(P);
    expect(book.solveMode.asked[0].scope).toBe('book');
    expect(book.solveMode.asked[0].data.scopeLabel).toBe('solveMode.scope.book');
  });

  it('fragt NICHT, wenn die Ansicht per Link festgelegt ist (?visualmode=)', () => {
    const c = makeSolver();
    c.route.snapshot.queryParamMap = { get: (k: string) => (k === 'visualmode' ? '2' : null) };
    c.applyShareViewOverrides();
    c.puzzle = P;
    c.setupPuzzle(P);
    expect(c.solveMode.asked.length).toBe(0);
    expect(c.visualizationMode).toBe(2);      // Stufe aus dem Link bleibt
    expect(c.solveModes.showSwitch).toBeFalse();
  });

  it('fragt NICHT bei Challenge/Revanche', () => {
    const c = makeSolver();
    c.route.snapshot.queryParamMap = { get: (k: string) => (k === 'challengeId' ? '9' : null) };
    c.applyShareViewOverrides();
    c.puzzle = P;
    c.setupPuzzle(P);
    expect(c.solveMode.asked.length).toBe(0);
  });

  it('fragt NICHT bei einem direkt geteilten Einzel-Puzzle (?single=1)', () => {
    const c = makeComponent();
    spyOn(c, 'setupSolver');
    spyOn(c, 'clearSolutionPlay');
    c.route.snapshot.paramMap = { get: (k: string) => (k === 'id' ? '5' : null), has: () => false };
    c.route.snapshot.queryParamMap = { get: (k: string) => (k === 'single' ? '1' : null) };
    c.puzzleService.getBookPuzzleById = () => of(P);
    c.puzzleService.getSharedCounts = () => of({ solved: 0, failed: 0 });
    c.ngOnInit();
    expect(c.singlePuzzle).toBeTrue();
    expect(c.solveMode.asked.length).toBe(0);
  });

  it('Wochenpost bleibt unberührt: kein eigener Bereich, keine Abfrage', () => {
    const c = makeSolver();
    c.inWeekly = true;
    c.weekly.id = 7;
    c.puzzle = P;
    c.visualizationMode = 1;                 // von applyWeeklyMode gesetzt
    c.setupPuzzle(P);
    expect(c.solveModes.scope).toBeNull();
    expect(c.solveMode.asked.length).toBe(0);
    expect(c.visualizationMode).toBe(1);
    expect(c.solveModes.showSwitch).toBeFalse();
  });

  it('Info-/Erklärlinien fragen nicht (dort gibt es nichts zu lösen)', () => {
    const c = makeCourse();
    spyOn(c, 'enterInfoReview');
    c.setupPuzzle({ ...P, isInfoOnly: true });
    expect(c.solveMode.asked.length).toBe(0);
  });

  it('Umschalten merkt die neue Spielweise, wirkt aber erst beim nächsten Puzzle', () => {
    const c = makeCourse();
    c.prefs.visualization = 2;
    c.setupPuzzle(P);
    expect(c.visualizationMode).toBe(2);
    const snack = spyOn(c.snackbar, 'info');

    c.solveModes.toggle();
    expect(c.solveModes.choice).toBe('easy');
    expect(c.solveMode.get('course:12')).toBe('easy');
    expect(snack).toHaveBeenCalledWith('solveMode.switchedEasy', jasmine.any(Object));
    expect(c.visualizationMode).toBe(2);      // laufender Versuch bleibt, wie er ist

    c.setupPuzzle({ ...P, id: 6 });
    expect(c.visualizationMode).toBe(0);      // erst das nächste Puzzle spielt einfach

    c.solveModes.toggle();
    expect(c.solveMode.get('course:12')).toBe('training');
  });

  it('eine direkt gesetzte Visualisierungsstufe zieht die gemerkte Spielweise mit', () => {
    const c = makeCourse();
    c.setupPuzzle(P);
    c.settings.setVisualizationLevel(0);
    expect(c.solveMode.get('course:12')).toBe('easy');
    expect(c.solveModes.choice).toBe('easy');
    c.settings.setVisualizationLevel(2);
    expect(c.solveMode.get('course:12')).toBe('training');
    expect(c.solveModes.choice).toBe('training');
  });

  it('Buch-Versuch meldet die Spielweise mit — online und offline derselbe Body', () => {
    const c = makeSolver();
    c.daily.date = '20260808';
    c.puzzle = P;
    c.auth = { isLoggedIn: true };
    c.solveMode.answer = 'easy';
    c.setupPuzzle(P);
    c.puzzleService.recordBookAttempt = jasmine.createSpy('recordBookAttempt').and.returnValue(of(null));
    c.book.recordAttempt(true);
    expect(c.puzzleService.recordBookAttempt).toHaveBeenCalledWith(5, true, jasmine.any(Number), 0, 'easy', null);

    const off = makeSolver();
    off.daily.date = '20260808';
    off.puzzle = P;
    off.auth = { isLoggedIn: true };
    off.solveMode.answer = 'easy';
    off.setupPuzzle(P);
    const enqueue = spyOn(off.offlineQueue, 'enqueue');
    const spy = spyOnProperty(navigator, 'onLine', 'get').and.returnValue(false);
    try { off.book.recordAttempt(true); } finally { spy.and.callThrough(); }
    expect(enqueue).toHaveBeenCalledWith('POST', '/api/book-puzzles/5/attempt',
      jasmine.objectContaining({ solved: true, mode: 'easy' }));
  });

  it('anonymer Buch-Versuch meldet die Spielweise ebenfalls mit', () => {
    const c = makeSolver();
    c.daily.date = '20260808';
    c.puzzle = P;
    c.auth = { isLoggedIn: false };
    c.puzzleService.ensureSessionId = () => 's1';
    c.puzzleService.recordBookAttemptAnonymous = jasmine.createSpy('anon').and.returnValue(of(null));
    c.setupPuzzle(P);                          // Antwort: 'training' (Standard)
    c.book.recordAttempt(true);
    expect(c.puzzleService.recordBookAttemptAnonymous)
      .toHaveBeenCalledWith(5, true, jasmine.any(Number), 'training');
  });

  it('Kurs-Versuch meldet die Spielweise als solveMode (mode bleibt die Durchlaufart)', () => {
    const c = makeCourse();
    c.auth = { isLoggedIn: true };
    c.solveMode.answer = 'easy';
    c.setupPuzzle(P);
    c.courseService.recordResult = jasmine.createSpy('recordResult').and.returnValue(of({ solvedCount: 1, total: 3 }));
    c.course.recordAttempt(true);
    expect(c.courseService.recordResult).toHaveBeenCalledWith(
      12, 5, true, 'sequential', jasmine.any(Number), undefined, 0, 'easy');

    const off = makeCourse();
    off.auth = { isLoggedIn: true };
    off.solveMode.answer = 'easy';
    off.setupPuzzle(P);
    const enqueue = spyOn(off.offlineQueue, 'enqueue');
    const spy = spyOnProperty(navigator, 'onLine', 'get').and.returnValue(false);
    try { off.course.recordAttempt(true); } finally { spy.and.callThrough(); }
    expect(enqueue).toHaveBeenCalledWith('POST', '/api/courses/12/results',
      jasmine.objectContaining({ bookPuzzleId: 5, mode: 'sequential', solveMode: 'easy' }));
  });
});

/**
 * Wochenpost über einen geteilten Link: durchspielen muss ohne Konto gehen. Der Server liefert
 * Post, Puzzles und Bestenliste ohnehin anonym aus — gewertet wird aber nur eingeloggt.
 */
describe('BookPuzzleComponent Wochenpost als Gast', () => {
  function makeGast(): any {
    const c = makeComponent();
    c.inWeekly = true;
    c.weekly.id = 42;
    c.auth.isLoggedIn = false;
    c.puzzle = { id: 0, fen: FEN, moves: 'e2e4 e7e5', bookFileName: 'b' };
    c.weeklyService.getProgress = jasmine.createSpy('getProgress');
    c.weeklyService.recordAttempt = jasmine.createSpy('recordAttempt');
    c.dialog.open = jasmine.createSpy('open');
    return c;
  }

  it('fragt Gäste nicht nach der Spielweise (für sie wird nichts gewertet)', () => {
    const c = makeGast();
    c.weekly.askMode();
    expect(c.dialog.open).not.toHaveBeenCalled();
  });

  it('meldet keinen Versuch und ruft den Server nicht', () => {
    const c = makeGast();
    c.weekly.recordAttempt(true);
    expect(c.weeklyService.recordAttempt).not.toHaveBeenCalled();
    expect(c.weeklyService.getProgress).not.toHaveBeenCalled();
  });

  it('führt Anmelden/Registrieren auf genau diese Wochenpost zurück', () => {
    const c = makeGast();
    expect(c.weekly.returnUrl).toBe('/weekly/42');
  });

  it('fällt ohne Wochenpost-Id auf die Übersicht zurück', () => {
    const c = makeGast();
    c.weekly.id = null;
    expect(c.weekly.returnUrl).toBe('/weekly');
  });
});

// Anonymer Kurs, seitenweises Laden: der wachsende Akkumulator wird NICHT nach jeder Seite
// komplett ins localStorage geschrieben — bei 3000 Puzzles wären das 300+600+…+3000 serialisierte
// Puzzles (quadratisch, mehrere MB Main-Thread-Blockade auf Mobilgeräten). Geschrieben wird nur
// nach der ERSTEN Seite (sofort spielbar) und am ENDE der Kette (bzw. beim Fehler einer Folgeseite).
describe('BookPuzzleComponent anonymer Kurs — gedrosseltes Cache-Schreiben', () => {
  const FILE = 'paged-course.pgn';
  const BOOK_ID = 66;
  const PAGE = 300;   // = ANON_COURSE_PAGE_SIZE in book-puzzle.component.ts

  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  function pageOf(start: number, count: number): any[] {
    return Array.from({ length: count }, (_, i) => ({ id: start + i, fen: FEN, moves: 'e2e4', bookFileName: FILE }));
  }

  function anonPagedCourse(pages: Array<any[] | 'error'>): any {
    const c = makeComponent();
    spyOn(c as any, 'setupPuzzle');
    c.auth.isLoggedIn = false;   // anonym
    c.inCourse = true;
    c.course.bookId = BOOK_ID;
    c.course.modeKind = 'sequential';
    let call = 0;
    c.courseService.getPublicCourse = jasmine.createSpy('getPublicCourse').and.callFake(() => {
      const p = pages[Math.min(call++, pages.length - 1)];
      return p === 'error' ? throwError(() => new Error('boom')) : of(p);
    });
    return c;
  }

  it('schreibt den Buch-Cache nur nach der ersten Seite und am Ende (nicht je Seite)', () => {
    const setItem = spyOn(localStorage, 'setItem').and.callThrough();
    const c = anonPagedCourse([pageOf(1, PAGE), pageOf(1 + PAGE, PAGE), pageOf(1 + 2 * PAGE, 5)]);
    (c as any).course.loadNext();
    const bookWrites = setItem.calls.allArgs().filter(([k]) => String(k).startsWith('rookhub_book_offline_'));
    expect(bookWrites.length).toBe(2);   // 1× erste Seite (sofort spielbar) + 1× letzte Seite
    expect(getBookOfflineByBookId(BOOK_ID)?.length).toBe(2 * PAGE + 5);   // am Ende vollständig
    expect(c.puzzle?.id).toBe(1);
    expect(c.loadError).toBeFalse();
  });

  it('schreibt beim Fehler einer Folgeseite den aufgelaufenen Stand fest (bleibt spielbar)', () => {
    const c = anonPagedCourse([pageOf(1, PAGE), pageOf(1 + PAGE, PAGE), 'error']);
    (c as any).course.loadNext();
    expect(getBookOfflineByBookId(BOOK_ID)?.length).toBe(2 * PAGE);   // beide geladenen Seiten persistiert
    expect(c.puzzle?.id).toBe(1);
    expect(c.loadError).toBeFalse();
  });

  it('ein stehengebliebener „vollständig"-Marker macht einen neuen, abgebrochenen Torso nicht zum ganzen Kurs (F1-009)', () => {
    // Gemeldet im Codereview 2026-09-29 (F1-009): Abmelden / „Cache leeren" / Quota-Räumung löschten die
    // Kursinhalte, ließen den Marker aber stehen. Die neue Kette schrieb nach Seite 1 den Cache, brach dann
    // ab — und die 300 Linien galten dauerhaft als ganzer Kurs (nie mehr fortgesetzt, „Kurs abgeschlossen").
    markBookCacheComplete(BOOK_ID, true);
    const c = anonPagedCourse([pageOf(1, PAGE), 'error']);
    (c as any).course.loadNext();
    expect(getBookOfflineByBookId(BOOK_ID)?.length).toBe(PAGE);   // Torso liegt (spielbar) ...
    expect(isBookCacheComplete(BOOK_ID)).toBeFalse();             // ... gilt aber nicht als vollständig
  });

  it('meldet den Kurs am Ende der Kette weiterhin vollständig', () => {
    const c = anonPagedCourse([pageOf(1, PAGE), pageOf(1 + PAGE, 5)]);
    (c as any).course.loadNext();
    expect(isBookCacheComplete(BOOK_ID)).toBeTrue();
  });

  it('zeigt „nicht verfügbar", wenn der Cache der ersten Seite nicht geschrieben werden kann', () => {
    spyOn(localStorage, 'setItem').and.throwError('QuotaExceededError');
    const c = anonPagedCourse([pageOf(1, 5)]);
    (c as any).course.loadNext();
    expect(c.loadError).toBeTrue();   // anonym wird NUR aus dem Cache bedient — ehrlich melden
  });
});

/** Kurs-Übersetzung (Stufe C, 0.549.0): Sprache mitschicken, Texte tauschen, Labels anzeigen. */
describe('BookPuzzleComponent Sprache der Kurs-Kommentare', () => {
  const FILE = 'lang-course.pgn';
  const BOOK_ID = 88;
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  function course(): any {
    const c = makeComponent();
    spyOn(c as any, 'setupPuzzle');
    c.auth.isLoggedIn = true;
    c.inCourse = true;
    c.course.bookId = BOOK_ID;
    c.course.modeKind = 'sequential';
    return c;
  }

  it('Kurs: das nächste Puzzle kommt in der gewählten Sprache (Vorgabe = Oberfläche)', () => {
    const c = course();
    const calls: any[][] = [];
    c.courseService.getNext = (...args: any[]) => {
      calls.push(args);
      return of({ puzzle: { id: 1, fen: FEN, moves: 'e2e4', bookFileName: FILE, commentLanguages: ['en', 'de'] },
        solvedCount: 0, total: 1, completed: false });
    };
    (c as any).course.loadNext();
    expect(calls[0][5]).toBe('en');   // Oberflächensprache des Stubs (keine gesetzt → en)
    c.courseLang.setChoice({ bookId: BOOK_ID }, 'de');
    (c as any).course.loadNext();
    expect(calls[1][5]).toBe('de');
    // Die Linie meldet ihre Sprachen an die Auswahl, und Kurs-Id ↔ Dateiname werden verknüpft.
    expect(c.courseLang.languages({ bookId: BOOK_ID })).toEqual(['en', 'de']);
    expect(c.courseLang.key({ fileName: FILE })).toBe('b' + BOOK_ID);
  });

  it('Tagespuzzle und Wochenpost bleiben im Original (keine Sprachwahl)', () => {
    const daily = makeComponent();
    daily.daily.date = '20260926';
    expect(daily.lang.enabled).toBeFalse();
    expect((daily as any).requestLang).toBeNull();
    const weekly = makeComponent();
    weekly.inWeekly = true;
    expect(weekly.lang.enabled).toBeFalse();
    const book = makeComponent();   // Einzel-Linie im Buch
    expect(book.lang.enabled).toBeTrue();
  });

  it('zeigt Titel und Kapitel mit Label; Kapitel-Statistik nur, wenn sie zum Puzzle gehört', () => {
    const c = course();
    c.puzzle = { id: 1, fen: FEN, moves: 'e2e4', bookFileName: FILE,
      title: 'Main line', titleLabel: 'Hauptvariante', chapter: 'Openings', chapterLabel: 'Eröffnungen' };
    expect(c.titleDisplay).toBe('Hauptvariante');
    expect(c.chapterDisplay).toBe('Eröffnungen');
    c.course.chapterName = 'Openings';        // Original-Schlüssel vom Server
    expect(c.course.chapterDisplay).toBe('Eröffnungen');
    c.course.chapterName = 'Endgames';        // anderes Kapitel → Original stehen lassen
    expect(c.course.chapterDisplay).toBe('Endgames');
    c.puzzle.titleLabel = null;
    expect(c.titleDisplay).toBe('Main line');
  });

  it('Sprachwahl tauscht nur die TEXTE der aktuellen Linie — der Versuch startet nicht neu', () => {
    const c = course();
    c.puzzle = { id: 7, fen: FEN, moves: 'e2e4 e7e5', bookFileName: FILE, comment: 'Original',
      moveComments: { '0': 'orig' }, commentLanguages: ['en', 'de'] };
    const requested: any[] = [];
    c.puzzleService.getBookPuzzleById = (id: number, lang: string) => {
      requested.push([id, lang]);
      return of({ id: 7, fen: FEN, moves: 'e2e4 e7e5', bookFileName: FILE, comment: 'Übersetzt',
        moveComments: { '0': 'übersetzt' }, chapterLabel: 'Kapitel', commentLanguage: 'de',
        commentLanguages: ['en', 'de'], commentMachine: true });
    };
    c.courseService.getBookPuzzles = () => of([]);   // Offline-Kopie in der neuen Sprache (autoCache)
    (c as any).setupPuzzle.calls.reset();
    c.lang.pick('de');
    expect(requested).toEqual([[7, 'de']]);
    expect(c.puzzle.comment).toBe('Übersetzt');
    expect(c.puzzle.moveComments['0']).toBe('übersetzt');
    expect(c.puzzle.commentMachine).toBeTrue();
    expect((c as any).setupPuzzle).not.toHaveBeenCalled();
    expect(c.courseLang.choice({ bookId: BOOK_ID })).toBe('de');

    // „maschinell übersetzt" angeklickt → zurück aufs Original (die Quelle).
    c.puzzleService.getBookPuzzleById = (_id: number, lang: string) => {
      requested.push([7, lang]);
      return of({ id: 7, fen: FEN, moves: 'e2e4 e7e5', bookFileName: FILE, comment: 'Original',
        commentLanguages: ['en', 'de'], commentMachine: false });
    };
    c.lang.showOriginal();
    expect(requested[1]).toEqual([7, 'en']);
    expect(c.puzzle.comment).toBe('Original');
  });

  it('Einzel-Linie im Buch: Wahl am Dateinamen → Texte werden in ihr nachgeholt', () => {
    const c = makeComponent();
    spyOn(c as any, 'setupPuzzle');
    c.courseLang.setChoice({ fileName: FILE }, 'fr');
    const requested: any[] = [];
    c.puzzleService.getBookPuzzleById = (id: number, lang: string) => {
      requested.push(lang);
      return of({ id, fen: FEN, moves: 'e2e4', bookFileName: FILE, comment: lang === 'fr' ? 'français' : 'english',
        commentLanguages: ['en', 'fr'] });
    };
    (c as any).book.load(3);
    expect(requested).toEqual(['en', 'fr']);   // erst ohne Kurs-Wissen, dann in der gemerkten Wahl
    expect(c.puzzle.comment).toBe('français');
  });

  it('offline: meldet eine Kopie in anderer Sprache als der gewählten', () => {
    saveBookOffline(FILE, [{ id: 1, fen: FEN, moves: 'e2e4', bookFileName: FILE, commentLanguages: ['en', 'de'] }] as any,
      BOOK_ID, 'de');
    const spy = spyOnProperty(navigator, 'onLine', 'get').and.returnValue(false);
    try {
      const c = course();
      c.courseLang.setChoice({ bookId: BOOK_ID }, 'de');
      (c as any).course.loadNext();
      expect(c.course.offlineLangStale).toBeFalse();
      c.courseLang.setChoice({ bookId: BOOK_ID }, 'en');
      (c as any).course.loadNext();
      expect(c.course.offlineLangStale).toBeTrue();
    } finally { spy.and.callThrough(); }
  });

  it('anonym: eine Kopie in anderer Sprache wird online im Hintergrund ersetzt (erst am Ende geschrieben)', () => {
    saveBookOffline(FILE, [{ id: 1, fen: FEN, moves: 'e2e4', bookFileName: FILE, commentLanguages: ['en', 'de'] }] as any,
      BOOK_ID, 'en');
    markBookCacheComplete(BOOK_ID, true);
    const c = course();
    c.auth.isLoggedIn = false;
    c.courseLang.setChoice({ bookId: BOOK_ID }, 'de');
    const calls: any[][] = [];
    c.courseService.getPublicCourse = (...args: any[]) => {
      calls.push(args);
      return of([{ id: 1, fen: FEN, moves: 'e2e4', bookFileName: FILE, comment: 'de', commentLanguages: ['en', 'de'] }]);
    };
    (c as any).course.loadNext();
    expect(c.puzzle?.id).toBe(1);             // sofort aus der alten Kopie spielbar
    expect(calls.length).toBe(1);
    expect(calls[0][3]).toBe('de');           // neu geholt in der gewählten Sprache
    expect(getBookOfflineLanguageByBookId(BOOK_ID)?.lang).toBe('de');
    expect(isBookCacheComplete(BOOK_ID)).toBeTrue();
    expect(c.course.offlineLangStale).toBeFalse();
  });
});

// Codereview N9-001 (Client-Teil): der Buch-Solver schickte /resolve sogar VOR dem Versuchs-POST — der Server fand
// keinen gelösten Versuch und buchte echte Lösungen als „nicht gelöst". Jetzt erst im next-Zweig des Versuchs.
describe('BookPuzzleComponent Challenge erst nach dem gespeicherten Versuch', () => {
  function challengeComponent() {
    const c: any = makeComponent();
    c.puzzle = { id: 42, fen: FEN, moves: 'e2e4 e7e5', bookFileName: 'b' };
    c.auth = { isLoggedIn: true };
    c.book.challengeId = 7;
    c.solveSeconds = 21;
    const attempt$ = new Subject<unknown>();
    c.puzzleService.recordBookAttempt = jasmine.createSpy('recordBookAttempt').and.returnValue(attempt$);
    const resolve = jasmine.createSpy('resolve').and.returnValue(of({}));
    c.challengeService = { resolve };
    c.offlineQueue = { enqueue: jasmine.createSpy('enqueue'), sendBefore: (_u: string, load: () => void) => load(), has: () => false };
    return { c, attempt$, resolve };
  }

  it('meldet die Challenge erst, wenn der Versuchs-POST geantwortet hat', () => {
    const { c, attempt$, resolve } = challengeComponent();
    (c as any).book.recordAttempt(true);

    expect(c.puzzleService.recordBookAttempt).toHaveBeenCalled();
    expect(resolve).not.toHaveBeenCalled();

    attempt$.next({});
    expect(resolve).toHaveBeenCalledOnceWith(7, true, 21);
  });

  it('scheitert der Versuch, geht nur er in die Schlange — kein /resolve', () => {
    const { c, attempt$, resolve } = challengeComponent();
    (c as any).book.recordAttempt(true);
    attempt$.error(new Error('500'));

    expect(resolve).not.toHaveBeenCalled();
    expect(c.offlineQueue.enqueue).toHaveBeenCalledTimes(1);
  });

  it('der erste gemeldete Versuch entscheidet: ein späterer Solve meldet nicht noch einmal', () => {
    const { c, resolve } = challengeComponent();
    // je Versuch eine eigene, einmal antwortende Anfrage (wie HttpClient)
    c.puzzleService.recordBookAttempt.and.callFake(() => of({}));
    (c as any).book.recordAttempt(false);   // Fehlzug zuerst
    (c as any).book.recordAttempt(true);    // Spätlöser

    expect(resolve).toHaveBeenCalledOnceWith(7, false, 21);
  });
});

/** Einstellungsdialog-Doppel: `open()` liefert sofort das Ergebnis (Brett/Figuren geändert, Rest wie vorher). */
function stubSettingsDialog(c: any, overrides: Record<string, unknown> = {}): void {
  const p: any = c.prefs;
  Object.assign(p, {
    offPathWarnMoves: 3, enPassantForced: true,
    setBoardTheme: (t: string) => { p.boardTheme = t; }, setPieceSet: (s: string) => { p.pieceSet = s; },
    setThemeMode: (m: string) => { p.themeMode = m; }, setVizArrow: () => {}, setVisualization: (v: number) => { p.visualization = v; },
    setBookStockfishDepth: () => {}, setOffPathWarnMoves: () => {}, setEnPassantForced: (v: boolean) => { p.enPassantForced = v; },
  });
  const result = {
    boardTheme: 'blue', pieceSet: 'alpha', themeMode: c.themeMode, visualizationMode: c.visualizationMode,
    vizArrowEnabled: c.vizArrowEnabled, enPassantForced: true, ...overrides,
  };
  c.dialog.open = () => ({ afterClosed: () => of(result) });
}

// Codereview F2-009: Speichern im Einstellungsdialog setzte das Buch-Puzzle IMMER neu auf — auch wenn nur
// Brett/Figuren wechselten (Versuch neu, nach Gelöst zurück ins Setup); die e.p.-Zeile überschrieb ?anarchy=max.
describe('BookPuzzleComponent Einstellungen speichern (F2-009)', () => {
  const PZ = { id: 1, fen: FEN, moves: 'e2e4 e7e5 g1f3' };

  it('nur Brett/Figuren geändert: der laufende Versuch bleibt stehen', () => {
    const c = makeComponent();
    c.puzzle = { ...PZ };
    c.state = 'AWAITING_USER_MOVE';
    spyOn(c as any, 'setupPuzzle');
    stubSettingsDialog(c);

    c.settings.openDialog();

    expect((c as any).setupPuzzle).not.toHaveBeenCalled();
    expect(c.boardTheme).toBe('blue');
  });

  it('geänderte Stufe nach Gelöst springt NICHT zurück ins Setup', () => {
    const c = makeComponent();
    c.puzzle = { ...PZ };
    c.state = 'SOLVED';
    spyOn(c as any, 'setupPuzzle');
    stubSettingsDialog(c, { visualizationMode: 2 });

    c.settings.openDialog();

    expect(c.visualizationMode).toBe(2);
    expect((c as any).setupPuzzle).not.toHaveBeenCalled();
  });

  it('geänderte Stufe während des Lösens setzt das Puzzle neu auf', () => {
    const c = makeComponent();
    c.puzzle = { ...PZ };
    c.state = 'AWAITING_USER_MOVE';
    spyOn(c as any, 'setupPuzzle');
    stubSettingsDialog(c, { visualizationMode: 2 });

    c.settings.openDialog();

    expect((c as any).setupPuzzle).toHaveBeenCalledWith(c.puzzle, true);   // derselbe Durchgang (P-1)
  });

  it('?anarchy=max erzwingt e.p. weiter, auch wenn es in den Einstellungen aus ist', () => {
    const c = makeComponent();
    (c as any).anarchyForcedByUrl = true;      // wie nach ngOnInit mit ?anarchy=max
    c.enPassantForced = true;                  // wie nach onSetupStart
    stubSettingsDialog(c, { enPassantForced: false });

    c.settings.openDialog();

    expect(c.enPassantForced).toBeTrue();
  });
});

// Codereview UX-009: Gäste dürfen /weekly/:id spielen, die Übersicht /weekly steht aber hinter authGuard — Pfeil
// und „Zur Übersicht" führten ungefragt auf die Anmeldeseite. Gerendert (Template), Kindkomponenten ausgeblendet.
describe('BookPuzzleComponent Wochenpost als Gast: keine Knöpfe zur Übersicht (UX-009)', () => {
  beforeEach(() => spyOn(BookPuzzleComponent.prototype, 'ngOnInit'));   // nichts laden — den Zustand setzt der Test

  function render(loggedIn: boolean, completed = false): HTMLElement {
    const prefs: any = {
      boardTheme: 'green', pieceSet: 'cburnett', themeMode: 'fixed', stockfishDepth: 12, bookStockfishDepth: 12,
      visualization: 0, vizArrow: true, offPathWarnMoves: 3, enPassantForced: true,
    };
    const route: any = {
      snapshot: { paramMap: { get: () => null }, queryParamMap: { get: () => null } },
      paramMap: { subscribe: () => ({ unsubscribe() {} }) },
    };
    TestBed.configureTestingModule({
      imports: [BookPuzzleComponent],
      providers: [
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: PuzzleService, useValue: {} },
        { provide: StockfishService, useValue: { init: () => Promise.resolve(), getEval: () => Promise.resolve('') } },
        { provide: PreferencesService, useValue: prefs },
        { provide: ActivatedRoute, useValue: route },
        { provide: MatDialog, useValue: {} },
        { provide: CourseService, useValue: {} },
        { provide: WeeklyService, useValue: {} },
        { provide: Router, useValue: { navigate: jasmine.createSpy('navigate'), url: '/weekly/5' } },
        { provide: AuthService, useValue: { isLoggedIn: loggedIn } },
        { provide: SnackbarService, useValue: { info: () => {} } },
        { provide: OfflineQueueService, useValue: { enqueue: () => {}, sendBefore: (_u: string, load: () => void) => load(), has: () => false } },
        { provide: ChallengeService, useValue: {} },
        { provide: LongSolveService, useValue: { resolve: (s: number) => of(s), leave: () => {} } },
        { provide: FavoritesService, useValue: { contains: () => of(false), add: () => of(true), remove: () => of(false), count: () => of(0), list: () => of([]) } },
        { provide: SolveModeService, useValue: makeSolveModeStub(prefs) },
        { provide: WorksheetService, useValue: {} },
      ],
    });
    shallowBookPuzzle();
    const fixture = TestBed.createComponent(BookPuzzleComponent);
    const c: any = fixture.componentInstance;
    c.inWeekly = true;
    c.weekly.id = 5;
    const pz = (id: number, moves: string) => ({ id, lineId: `l${id}`, bookFileName: 'wochenpost.pgn', bookTitle: 'Wochenpost', round: '1', fen: FEN, moves });
    c.weekly.puzzles = [pz(0, 'e2e4 e7e5'), pz(1, 'd2d4 d7d5')];
    c.puzzle = { ...c.weekly.puzzles[0] };
    c.weekly.completed = completed;
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }
  const overviewButtons = (el: HTMLElement) =>
    [...el.querySelectorAll('button')].filter(b => b.textContent?.includes('book.course.toOverview'));

  it('angemeldet: Pfeil zur Wochenpost-Übersicht', () => {
    expect(render(true).querySelector('.ctx-back')).not.toBeNull();
  });

  it('Gast: kein Pfeil zur (geschützten) Übersicht', () => {
    expect(render(false).querySelector('.ctx-back')).toBeNull();
  });

  it('Gast nach „alle gelöst": kein „Zur Übersicht", angemeldet schon', () => {
    expect(overviewButtons(render(false, true)).length).toBe(0);
    TestBed.resetTestingModule();
    expect(overviewButtons(render(true, true)).length).toBe(1);
  });
});

/**
 * Rendert die Löser-Seite (Template) mit ausgeblendeten Kindkomponenten: Eingaben landen als DOM-Eigenschaft,
 * Ausgaben als DOM-Ereignis am Element. ngOnInit muss der Aufrufer stilllegen; den Zustand setzt `setup`.
 */
function renderBookPuzzle(setup: (c: any) => void, url = '/puzzles/book/1'): { el: HTMLElement; c: any } {
  const prefs: any = {
    boardTheme: 'green', pieceSet: 'cburnett', themeMode: 'fixed', stockfishDepth: 12, bookStockfishDepth: 12,
    visualization: 0, vizArrow: true, offPathWarnMoves: 3, enPassantForced: true,
  };
  const route: any = {
    snapshot: { paramMap: { get: () => null }, queryParamMap: { get: () => null } },
    paramMap: { subscribe: () => ({ unsubscribe() {} }) },
  };
  TestBed.configureTestingModule({
    imports: [BookPuzzleComponent],
    providers: [
      provideTranslateService({ fallbackLang: 'en' }),
      { provide: PuzzleService, useValue: {} },
      { provide: StockfishService, useValue: { init: () => Promise.resolve(), getEval: () => Promise.resolve('') } },
      { provide: PreferencesService, useValue: prefs },
      { provide: ActivatedRoute, useValue: route },
      { provide: MatDialog, useValue: {} },
      { provide: CourseService, useValue: {} },
      { provide: WeeklyService, useValue: {} },
      { provide: Router, useValue: { navigate: jasmine.createSpy('navigate'), url } },
      { provide: AuthService, useValue: { isLoggedIn: false } },
      { provide: SnackbarService, useValue: { info: () => {} } },
      { provide: OfflineQueueService, useValue: { enqueue: () => {}, sendBefore: (_u: string, load: () => void) => load(), has: () => false } },
      { provide: ChallengeService, useValue: {} },
      { provide: LongSolveService, useValue: { resolve: (s: number) => of(s), leave: () => {} } },
      { provide: FavoritesService, useValue: { contains: () => of(false), add: () => of(true), remove: () => of(false), count: () => of(0), list: () => of([]) } },
      { provide: SolveModeService, useValue: makeSolveModeStub(prefs) },
      { provide: WorksheetService, useValue: {} },
    ],
  });
  shallowBookPuzzle();
  const fixture = TestBed.createComponent(BookPuzzleComponent);
  const c: any = fixture.componentInstance;
  c.puzzle = { id: 42, fen: FEN, moves: 'e2e4 e7e5', bookFileName: 'b' };
  setup(c);
  fixture.detectChanges();
  return { el: fixture.nativeElement as HTMLElement, c };
}

// Codereview UX-005: Der Spielweise-Dialog verweist aufs ⋮-Menü — beim Tages- und Buch-Puzzle fehlte der Punkt
// dort, und der Kartenknopf trug den ZUSTAND („Trainingsmodus") als Beschriftung, sah also wie eine Statusanzeige aus.
describe('BookPuzzleComponent Spielweise-Umschalter im ⋮-Menü und als Handlung (UX-005)', () => {
  beforeEach(() => spyOn(BookPuzzleComponent.prototype, 'ngOnInit'));   // nichts laden — den Zustand setzt der Test

  // Tagespuzzle: eigener Bereich „daily"
  const render = (setup: (c: any) => void) =>
    renderBookPuzzle(c => { c.daily.date = '20260714'; setup(c); }, '/puzzles/daily/20260714');
  const bar = (el: HTMLElement) => el.querySelector('app-puzzle-action-bar') as any;

  it('Tagespuzzle: die Aktionsleiste bekommt die Spielweise (Punkt im ⋮-Menü)', () => {
    const { el } = render(c => { c.solveModes.choice = 'training'; });
    expect(bar(el).solveModeChoice).toBe('training');
  });

  it('der ⋮-Punkt schaltet die Spielweise um', () => {
    const { el, c } = render(c => { c.solveModes.choice = 'training'; });
    const toggle = spyOn(c.solveModes as any, 'toggle');
    bar(el).dispatchEvent(new CustomEvent('solveModeToggle'));
    expect(toggle).toHaveBeenCalledTimes(1);
  });

  it('kein eigener Kartenknopf mehr — die Spielweise steht nur im ⋮-Menü (Wunsch 2026-10-20)', () => {
    const { el } = render(c => { c.solveModes.choice = 'training'; });
    expect(el.querySelector('.ctx-mode-btn')).toBeNull();
    expect(bar(el).solveModeChoice).toBe('training');
  });

  it('per Link festgelegte Ansicht: weder Kartenknopf noch ⋮-Punkt', () => {
    const { el } = render(c => { c.solveModes.choice = 'training'; c.solveModes.suppressed = true; });
    expect(el.querySelector('.ctx-mode-btn')).toBeNull();
    expect(bar(el).solveModeChoice).toBeNull();
  });
});

// UI-Sweep 2026-11-10 (d10-rk-woodpecker-nicht-gefunden-mit-brett): gelöschtes/fremdes Training ohne Brett.
describe('BookPuzzleComponent Woodpecker-Training gibt es nicht (mehr) (d10)', () => {
  beforeEach(() => spyOn(BookPuzzleComponent.prototype, 'ngOnInit'));

  it('missing: zentrierter Leerzustand mit Satz + „Zur Übersicht“, kein Brett, keine Kontextkarte', () => {
    const { el, c } = renderBookPuzzle(c => {
      c.inWoodpecker = true; c.woodpecker.missing = true; c.puzzle = null; c.state = 'COURSE_DONE';
    }, '/woodpecker/3/solve');
    const empty = el.querySelector('app-share-unavailable.wp-missing-state');
    expect(empty?.getAttribute('role')).toBe('status');
    expect(empty?.getAttribute('textKey')).toBe('woodpecker.notFound');   // flach gerendert: den Satz setzt der Baustein
    expect(empty?.textContent).toContain('woodpecker.toOverview');
    expect(el.querySelector('app-gold-icon')).toBeNull();
    expect(el.querySelector('app-puzzle-board')).toBeNull();
    expect(el.querySelector('.puzzle-layout')).toBeNull();
    const back = spyOn(c.woodpecker, 'backToOverview');
    (empty!.querySelector('button') as HTMLButtonElement).click();
    expect(back).toHaveBeenCalledTimes(1);
  });

  it('Training vorhanden: Brett wie gewohnt, kein Leerzustand', () => {
    const { el } = renderBookPuzzle(c => { c.inWoodpecker = true; c.woodpecker.missing = false; }, '/woodpecker/3/solve');
    expect(el.querySelector('.wp-missing-state')).toBeNull();
    expect(el.querySelector('.puzzle-layout')).not.toBeNull();
  });
});

// Wunsch 2026-11-18: Woodpecker-Statistik als Fenster, die Aufgabe steht so lange (Zeit: book-puzzle-modes.spec).
describe('BookPuzzleComponent Woodpecker-Statistik: Knopf der Karte und unkenntliches Brett', () => {
  beforeEach(() => spyOn(BookPuzzleComponent.prototype, 'ngOnInit'));

  const wpPlan = () => ({ id: 3, name: 'WP', setSize: 10, availableCount: 100, currentCycle: 2, maxCycles: 7, status: 'solving', cycles: [] });

  it('„Statistik“ der Kontext-Karte öffnet das Fenster über den Löser', () => {
    const { el, c } = renderBookPuzzle(c => {
      c.inWoodpecker = true; c.state = 'AWAITING_USER_MOVE'; c.woodpecker.plan = wpPlan();
    }, '/woodpecker/3/solve');
    const open = spyOn(c, 'openWoodpeckerStats');
    (el.querySelector('app-book-context-card .wp-stats-open') as HTMLButtonElement).click();
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('angehalten: die Brett-Spalte trägt .board-paused (Stellung unkenntlich), sonst nicht', () => {
    const paused = renderBookPuzzle(c => { c.inWoodpecker = true; c.state = 'AWAITING_USER_MOVE'; c.timerPaused = true; }, '/woodpecker/3/solve');
    expect(paused.el.querySelector('.board-section')?.classList).toContain('board-paused');
    TestBed.resetTestingModule();
    const running = renderBookPuzzle(c => { c.inWoodpecker = true; c.state = 'AWAITING_USER_MOVE'; }, '/woodpecker/3/solve');
    expect(running.el.querySelector('.board-section')?.classList).not.toContain('board-paused');
  });
});

// Codereview UX-047: mat-progress-bar ohne Namen (axe aria-progressbar-name, serious, auf /weekly/:id) — ein
// Screenreader sagte nur „Fortschrittsbalken". Dieselbe Form hatten die Buch-, Kapitel- und Kursbalken.
describe('BookPuzzleComponent Fortschrittsbalken mit Namen (UX-047)', () => {
  beforeEach(() => spyOn(BookPuzzleComponent.prototype, 'ngOnInit'));

  const bars = (el: HTMLElement) => [...el.querySelectorAll('mat-progress-bar')];

  it('Wochenpost: der Balken trägt den Fortschrittstext als Namen', () => {
    const { el } = renderBookPuzzle(c => {
      c.inWeekly = true; c.weekly.id = 5;
      c.weekly.puzzles = [{ ...c.puzzle }, { ...c.puzzle, id: 43 }];
      c.weekly.played = 1; c.weekly.solved = 1;
    }, '/weekly/5');
    expect(bars(el).length).toBe(1);
    expect(bars(el)[0].getAttribute('aria-label')).toBe('book.weekly.progress');
  });

  it('Kurs: Buch- und Kapitelbalken tragen „Ganzes Buch" bzw. den Kapitelnamen', () => {
    const { el } = renderBookPuzzle(c => {
      c.inCourse = true; c.course.total = 10;
      const stats = { total: 10, solvedCount: 3, attemptedCount: 0, progressPercent: 30, accuracyPercent: 0, totalSeconds: 0 };
      c.course.bookStats = stats; c.course.chapterStats = stats;
      spyOnProperty(c.course as any, 'chapterDisplay', 'get').and.returnValue('Kapitel 2');
      c.statsOpen.set(true);                   // Fortschritt liegt hinter dem ⓘ (2026-10-20)
    }, '/courses/7/solve');
    // Seit der Dreiteilung (2026-10-15) eine eigene Leiste; ihr Name beginnt mit Buch bzw. Kapitel, dann die Zahlen.
    // (Der Helfer rendert Kindkomponenten nicht — geprüft wird der übergebene Name; die Leiste selbst testet
    // course-progress-split.component.spec.)
    const split = [...el.querySelectorAll('app-course-progress-split')].map(b => (b as any).ariaPrefix);
    expect(split).toEqual(['book.course.wholeBook', 'Kapitel 2']);
  });

  it('Kurs ohne Buchstatistik: der Sammelbalken hat ebenfalls einen Namen', () => {
    const { el } = renderBookPuzzle(c => {
      c.inCourse = true; c.course.total = 10; c.course.solved = 3; c.course.bookStats = null;
      c.statsOpen.set(true);
    }, '/courses/7/solve');
    expect(bars(el).length).toBe(1);
    expect(bars(el)[0].getAttribute('aria-label')).toBe('book.course.wholeBook');
  });
});

/**
 * Tasten im Einstellungsdialog (⋮ → Einstellungen, jederzeit erreichbar) blaetterten das geloeste Kurs-Puzzle
 * dahinter: Pfeil rechts auf einem Auswahlfeld = reviewNext(), Enter auf einer Option = naechstes Puzzle.
 */
describe('BookPuzzleComponent Tastatur hinter offenem Dialog', () => {
  let overlay: HTMLElement;
  afterEach(() => overlay?.remove());

  function solvedInCourse(): any {
    const c: any = makeComponent();
    c.state = 'SOLVED';
    c.inCourse = true;
    spyOn(c, 'reviewNext');
    spyOn(c.course as any, 'next');
    return c;
  }

  function press(c: any, key: string, target: EventTarget, prevented = false): KeyboardEvent {
    const e = new KeyboardEvent('keydown', { key, cancelable: true });
    Object.defineProperty(e, 'target', { value: target });
    if (prevented) e.preventDefault();
    c.onKeyDown(e);
    return e;
  }

  function dialogOption(): HTMLElement {
    overlay = document.createElement('div');
    overlay.className = 'cdk-overlay-container';
    const pane = document.createElement('div');
    pane.className = 'cdk-overlay-pane';
    const option = document.createElement('mat-option');
    pane.appendChild(option);
    overlay.appendChild(pane);
    document.body.appendChild(overlay);
    return option;
  }

  it('auf der Seite: Pfeil rechts blaettert, Enter laedt das naechste Kurs-Puzzle', () => {
    const c = solvedInCourse();
    press(c, 'ArrowRight', document.body);
    press(c, 'Enter', document.body);
    expect(c.reviewNext).toHaveBeenCalledTimes(1);
    expect(c.course.next).toHaveBeenCalledTimes(1);
  });

  it('im offenen Dialog: weder Blaettern noch naechstes Puzzle', () => {
    const c = solvedInCourse();
    const option = dialogOption();
    press(c, 'ArrowRight', option);
    press(c, 'Enter', option);
    expect(c.reviewNext).not.toHaveBeenCalled();
    expect(c.course.next).not.toHaveBeenCalled();
  });

  it('schon verarbeitete Taste (mat-select ruft preventDefault) blaettert nicht noch einmal', () => {
    const c = solvedInCourse();
    press(c, 'ArrowRight', document.createElement('mat-select'), true);
    expect(c.reviewNext).not.toHaveBeenCalled();
  });
});

// Wochenpost-Chip im Kontext (Review-Fund weekly-orphan): ein rein numerischer Titel bekommt die Beschriftung.
describe('BookPuzzleComponent Wochenpost-Chip', () => {
  it('beschriftet einen rein numerischen Titel', () => {
    const c = makeComponent();
    c.weekly.title = '3';
    expect(c.weekly.chipLabel).toBe('weekly.titleLabel {"title":"3"}');
  });

  it('lässt einen Titel, der schon mit dem Wort beginnt, unverändert', () => {
    const c = makeComponent();
    c.translate.instant = (k: string, p?: object) => (k === 'weekly.title' ? 'Wochenpost' : k + JSON.stringify(p ?? {}));
    c.weekly.title = 'Wochenpost 3';
    expect(c.weekly.chipLabel).toBe('Wochenpost 3');
  });
});

// Kurslinie → E-Book (Wunsch 2026-10-15): der Knopf „Im Buch“ erscheint nur für Linien mit Verweis.
describe('BookPuzzleComponent Im Buch', () => {
  beforeEach(() => spyOn(BookPuzzleComponent.prototype, 'ngOnInit'));
  it('zeigt „Im Buch“ mit Seite, wenn die aktuelle Linie im E-Book steht', () => {
    const { el } = renderBookPuzzle(c => {
      c.inCourse = true; c.course.total = 1;
      c.course.ebookRefs.set([{ lineId: 42, ebookId: 7, ebookTitle: 'WP', diagramId: 99, page: 123, label: '5' }]);
    }, '/courses/7/solve');
    const a = el.querySelector('a.ctx-in-book');
    expect(a).not.toBeNull();
    expect(a!.textContent).toContain('book.course.inBook');
  });

  it('ohne Verweis kein Knopf', () => {
    const { el } = renderBookPuzzle(c => { c.inCourse = true; c.course.total = 1; }, '/courses/7/solve');
    expect(el.querySelector('a.ctx-in-book')).toBeNull();
  });
});


// Wunsch 2026-10-20: Kurs-Fortschritt (ganzes Buch + Kapitel) erst auf das ⓘ neben der Sprachwahl.
describe('BookPuzzleComponent Kurs-Fortschritt hinter ⓘ', () => {
  beforeEach(() => spyOn(BookPuzzleComponent.prototype, 'ngOnInit'));

  it('zu: nur das ⓘ im Kopf; Klick klappt die Statistik auf (aria-expanded), zweiter Klick zu', () => {
    const { el, c } = renderBookPuzzle(c => {
      c.inCourse = true; c.course.total = 10; c.course.solved = 3; c.course.bookStats = null;
    }, '/courses/7/solve');
    const btn = el.querySelector('.context-card .ctx-head .ctx-stats-btn') as HTMLButtonElement;
    expect(btn).withContext('ⓘ im Kopf').not.toBeNull();
    expect(btn.getAttribute('aria-expanded')).toBe('false');
    expect(el.querySelector('.course-stats')).toBeNull();
    btn.click();
    expect(c.statsOpen()).toBeTrue();
  });
});

// Fehlzug, die Antwort setzt matt (Wunsch 2026-10-23): das Matt bleibt stehen, die Lösung erst auf Wunsch.
describe('BookPuzzleComponent Matt nach Fehlzug', () => {
  beforeEach(() => spyOn(BookPuzzleComponent.prototype, 'ngOnInit'));

  it('bleibt in der Mattstellung; „Lösung zeigen“ spielt sie vor', () => {
    const { c } = renderBookPuzzle(() => {});
    c.orientation = 'white';
    c.chess = new Chess('rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3');   // Narrenmatt, Weiß matt
    const mateFen = c.chess.fen();
    c.handleFailed();
    expect(c.state).toBe('FAILED');
    expect(c.solutionHidden).toBeTrue();
    expect(c.reviewMode).toBeFalse();
    expect(c.boardFen.split(' ')[0]).toBe(mateFen.split(' ')[0]);
    const play = spyOn(c, 'playSolutionFromStart');
    c.revealSolution();
    expect(c.solutionHidden).toBeFalse();
    expect(play).toHaveBeenCalled();
  });

  it('ohne Matt (normaler Fehlzug) wie bisher in die Lösungsansicht', () => {
    const { c } = renderBookPuzzle(() => {});
    c.orientation = 'white';
    c.chess = new Chess();
    c.handleFailed();
    expect(c.solutionHidden).toBeFalse();
    expect(c.reviewMode).toBeTrue();
  });
});

// Wunsch 2026-11-30 (Woodpecker Aufgabe 36): abgewichen, aber noch auf Gewinn → Tipp „… du stehst aber noch auf Gewinn“
// + „Zurück zur Lösung“; der Rücksprung kostet nichts, danach zählt der Buchweg als gelöst.
describe('BookPuzzleComponent „Zurück zur Lösung“ (abseits, aber noch auf Gewinn)', () => {
  const LINE = 'e2e4 e7e5 g1f3 b8c6';
  function engine(evals: string[], moves: string[]): any {
    let i = 0;
    return {
      init: () => Promise.resolve(), getEval: () => Promise.resolve(''),
      getBestMove: () => {
        const r = { move: moves[Math.min(i, moves.length - 1)], eval: evals[Math.min(i, evals.length - 1)] };
        i++;
        return Promise.resolve(r);
      },
    };
  }
  function woodpeckerSolver(evals: string[], moves: string[]): any {
    const c = makeComponent();
    c.stockfish = engine(evals, moves);
    c.inWoodpecker = true;
    c.woodpecker.planId = 7;
    spyOn(c.woodpecker as any, 'recordAttempt');
    spyOn(c as any, 'enterSolutionReview');
    spyOn(c as any, 'startSolvedCountdown');
    const puzzle = { id: 36, fen: FEN, moves: LINE, startPly: -1, bookFileName: 'woodpecker.pgn' };
    c.puzzle = puzzle;
    c.setupPuzzle(puzzle);
    return c;
  }

  // Bewertungen der Reihe nach: Startstellung (Off-Path-Warnung), Stellung nach dem eigenen Zug (mit Gegnerzug), dann
  // die Buchlinie (nach e2e4).
  it('Gewinnstellung nach der Abweichung: Zustandszeile „noch auf Gewinn“, kein Fehlversuch gemeldet', fakeAsync(() => {
    const c = woodpeckerSolver(['+3.9', '+3.0', '+6.5'], ['-', 'd7d5']);
    c.onMoveMade({ orig: 'd2', dest: 'd4' });
    tick(400);
    expect(c.canReturnToLine).toBeTrue();
    expect(c.returnToLineNote).toBe('puzzles.offPath.stillWinning');
    expect(c.shownHints).not.toContain('puzzles.offPath.stillWinning');   // kein Tipp der Leiter
    expect(c.woodpecker.recordAttempt).not.toHaveBeenCalled();
    c.ngOnDestroy();
    discardPeriodicTasks();
  }));

  it('Knopf: Stellung vor dem abweichenden Zug, kein Fehler; danach Buchweg → gelöst gemeldet', fakeAsync(() => {
    const c = woodpeckerSolver(['+3.9', '+3.0', '+6.5'], ['-', 'd7d5']);
    c.onMoveMade({ orig: 'd2', dest: 'd4' });
    tick(400);
    c.returnToLine();
    expect(c.boardFen).toBe(FEN);
    expect(c.state).toBe('AWAITING_USER_MOVE');
    expect(c.wrongMoveCount).toBe(0);
    c.onMoveMade({ orig: 'e2', dest: 'e4' });
    tick(400);
    c.onMoveMade({ orig: 'g1', dest: 'f3' });
    tick(400);
    expect(c.state).toBe('SOLVED');
    expect(c.woodpecker.recordAttempt).toHaveBeenCalledTimes(1);
    expect(c.woodpecker.recordAttempt).toHaveBeenCalledWith(true);
    expect(c.hintsUsed).toBe(0);
    c.ngOnDestroy();
    discardPeriodicTasks();
  }));

  it('keine Gewinnstellung: altes Verhalten — Off-Path-Tipps, Fehlversuch gemeldet, kein Rücksprung', fakeAsync(() => {
    const c = woodpeckerSolver(['+3.0', '+0.8', '+3.0'], ['-', 'd7d5']);
    c.onMoveMade({ orig: 'd2', dest: 'd4' });
    tick(400);
    expect(c.canReturnToLine).toBeFalse();
    expect(c.woodpecker.recordAttempt).not.toHaveBeenCalled();   // der Mausrutscher verzeiht noch (1.124.0)
    expect(c.returnToLineNote).toBeNull();
    c.showNextHint();
    expect(c.woodpecker.recordAttempt).toHaveBeenCalledOnceWith(false);
    expect(c.shownHints).toEqual(['puzzles.offPath.h1']);
    c.ngOnDestroy();
    discardPeriodicTasks();
  }));

  // Wunsch 2026-12-01 (Woodpecker Aufgabe 286: 5...Tb2+ statt 5...Tb4, −1,1 statt −1,3): auch gut → kein Fehlversuch.
  // Wunsch 2026-12-03: der Knopf springt zur Stellung vor dem eigenen Zug — den Buchzug spielt der Löser selbst.
  it('auch gut (nah an der Buchlinie): Text mit beiden Bewertungen, Knopf springt zurück ohne den Buchzug → selbst gelöst', fakeAsync(() => {
    const c = woodpeckerSolver(['+1.3', '+1.1', '+1.3'], ['-', 'd7d5', 'x']);
    c.onMoveMade({ orig: 'd2', dest: 'd4' });
    tick(400);
    expect(c.canReturnToLine).toBeTrue();
    expect(c.returnToLineKind).toBe('close');
    expect(c.backOfferEvals).toEqual({ now: '+1.1', book: '+1.3' });
    expect(c.returnToLineNote).toBe('puzzles.offPath.alsoGood {"now":"+1.1","book":"+1.3"}');
    expect(c.woodpecker.recordAttempt).not.toHaveBeenCalled();
    c.returnToLine();
    expect(c.chess.fen()).toBe(new Chess(FEN).fen());   // Stellung vor d4, e4 NICHT gespielt
    expect(c.state).toBe('AWAITING_USER_MOVE');
    expect(c.wrongMoveCount).toBe(0);
    tick(400);
    expect(c.chess.fen()).toBe(new Chess(FEN).fen());
    c.onMoveMade({ orig: 'e2', dest: 'e4' });
    tick(400);   // Buchantwort e7e5
    const after = new Chess(FEN); after.move('e4'); after.move('e5');
    expect(c.chess.fen()).toBe(after.fen());
    c.onMoveMade({ orig: 'g1', dest: 'f3' });
    tick(400);
    expect(c.state).toBe('SOLVED');
    expect(c.woodpecker.recordAttempt).toHaveBeenCalledOnceWith(true);
    c.ngOnDestroy();
    discardPeriodicTasks();
  }));

  it('d14: Matt steht im Satz ausgeschrieben, bei einem Matt gegen den Löser ohne Klammer', () => {
    const c = woodpeckerSolver([''], ['-']);
    let ev = { now: '#4', book: '#1' };
    spyOnProperty(c, 'returnToLineKind').and.returnValue('close');
    spyOnProperty(c, 'backOfferEvals').and.callFake(() => ev);
    expect(c.returnToLineNote).toContain('puzzles.offPath.alsoGood ');
    expect(c.returnToLineNote).not.toContain('#');
    ev = { now: '#-2', book: '#1' };
    expect(c.returnToLineNote).toBe('puzzles.offPath.alsoGoodPlain');
    c.ngOnDestroy();
  });

  it('deutlich schlechter als die Buchlinie und nicht auf Gewinn: Fehlversuch wie bisher', fakeAsync(() => {
    const c = woodpeckerSolver(['+1.3', '+0.6', '+1.3'], ['-', 'd7d5']);
    c.onMoveMade({ orig: 'd2', dest: 'd4' });
    tick(400);
    expect(c.canReturnToLine).toBeFalse();
    expect(c.canForgiveSlip).toBeTrue();
    c.ngOnDestroy();   // verlassen ohne Mausrutscher (1.124.0)
    expect(c.woodpecker.recordAttempt).toHaveBeenCalledOnceWith(false);
    discardPeriodicTasks();
  }));

  // Meldung 2026-12-01: guter Zug abseits der Linie → „… du stehst aber noch auf Gewinn“, und der Tipp-Zähler sprang
  // von „1/3“ auf „1/1“ (die Zustandszeile war als einziger Tipp in die Leiter gerutscht). Stufe und Gesamtzahl bleiben.
  it('Regression: falscher, aber gewinnender Zug → Tipp-Zähler bleibt „1/3“', fakeAsync(() => {
    const c = woodpeckerSolver(['+3.9', '+3.0', '+6.5'], ['-', 'd7d5']);
    expect([c.hintLevel + 1, c.totalHints]).toEqual([1, 3]);
    const before = c.availableHints;
    c.onMoveMade({ orig: 'd2', dest: 'd4' });
    expect([c.hintLevel + 1, c.totalHints]).toEqual([1, 3]);   // Bewertung steht noch aus
    tick(400);
    expect(c.returnToLineKind).toBe('winning');
    expect([c.hintLevel + 1, c.totalHints]).toEqual([1, 3]);
    expect(c.canShowMoreHints).toBeTrue();
    // die Tipps gelten weiter dem erwarteten Buchzug an der Abzweigung, nicht dem Brett nach dem eigenen Zug
    expect(c.availableHints).toEqual(before);
    c.showNextHint();
    expect(c.shownHints).toEqual(before.slice(0, 1));   // Stufe 1 der Buchzug-Leiter, kein „falsch abgebogen“-Tipp
    expect([c.hintLevel + 1, c.totalHints]).toEqual([2, 3]);
    c.ngOnDestroy();
    discardPeriodicTasks();
  }));

  it('Regression: aufgedeckte Stufe bleibt beim Verlassen und nach „Zurück zur Lösung“ (2/3 bleibt 2/3)', fakeAsync(() => {
    const c = woodpeckerSolver(['+3.9', '+3.0', '+6.5'], ['-', 'd7d5']);
    c.showNextHint();
    const shown = c.shownHints;
    expect(shown.length).toBe(1);
    c.onMoveMade({ orig: 'd2', dest: 'd4' });
    tick(400);
    expect(c.canReturnToLine).toBeTrue();
    expect(c.hintLevel).toBe(1);
    expect(c.totalHints).toBe(3);
    expect(c.shownHints).toEqual(shown);
    c.showNextHint();   // abseits aufgedeckt: zählt wie auf dem Pfad (kein Gratis-Tipp über den Umweg)
    expect(c.hintLevel).toBe(2);
    expect(c.maxHintLevel).toBe(2);
    c.returnToLine();
    expect(c.state).toBe('AWAITING_USER_MOVE');
    expect(c.hintLevel).toBe(2);
    expect(c.totalHints).toBe(3);
    expect(c.shownHints.length).toBe(2);
    c.ngOnDestroy();
    discardPeriodicTasks();
  }));

  it('Regression: „auch gut“ → Zähler bleibt; nach „Zurück zur Lösung“ dieselbe Leiter des Buchzugs (1/3)', fakeAsync(() => {
    const c = woodpeckerSolver(['+1.3', '+1.1', '+1.3'], ['-', 'd7d5', 'x']);
    const before = c.availableHints;
    c.onMoveMade({ orig: 'd2', dest: 'd4' });
    tick(400);
    expect(c.returnToLineKind).toBe('close');
    expect([c.hintLevel + 1, c.totalHints]).toEqual([1, 3]);
    c.returnToLine();
    expect(c.state).toBe('AWAITING_USER_MOVE');
    expect([c.hintLevel + 1, c.totalHints]).toEqual([1, 3]);
    expect(c.availableHints).toEqual(before);   // Tipps weiter zum ausgelassenen Buchzug
    c.ngOnDestroy();
    discardPeriodicTasks();
  }));

  it('Regression: als Fehlversuch gewertet → erst dann die „falsch abgebogen“-Tipps ab Stufe 1', fakeAsync(() => {
    const c = woodpeckerSolver(['+3.0', '+0.8', '+3.0'], ['-', 'd7d5']);
    c.showNextHint();
    c.onMoveMade({ orig: 'd2', dest: 'd4' });
    tick(400);
    expect(c.canReturnToLine).toBeFalse();
    expect(c.hintLevel).toBe(0);
    expect(c.totalHints).toBe(3);
    expect(c.shownHints).toEqual([]);
    c.ngOnDestroy();
    discardPeriodicTasks();
  }));

  it('Aufgabe im Abseits auf Gewinn verlassen: der aufgeschobene Fehlversuch wird gemeldet', fakeAsync(() => {
    const c = woodpeckerSolver(['+6.5'], ['d7d5']);
    c.onMoveMade({ orig: 'd2', dest: 'd4' });
    tick(400);
    c.ngOnDestroy();
    expect(c.woodpecker.recordAttempt).toHaveBeenCalledOnceWith(false);
    discardPeriodicTasks();
  }));
});

describe('BookPuzzleComponent „Zurück zur Lösung“ im Template', () => {
  beforeEach(() => spyOn(BookPuzzleComponent.prototype, 'ngOnInit'));

  function render(offer: boolean | 'close'): { el: HTMLElement; c: any } {
    const stillWinning = offer !== false;
    const prefs: any = {
      boardTheme: 'green', pieceSet: 'cburnett', themeMode: 'fixed', stockfishDepth: 12, bookStockfishDepth: 12,
      visualization: 0, vizArrow: true, offPathWarnMoves: 3, enPassantForced: true,
    };
    const route: any = {
      snapshot: { paramMap: { get: () => null }, queryParamMap: { get: () => null } },
      paramMap: { subscribe: () => ({ unsubscribe() {} }) },
    };
    TestBed.configureTestingModule({
      imports: [BookPuzzleComponent],
      providers: [
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: PuzzleService, useValue: {} },
        { provide: StockfishService, useValue: { init: () => Promise.resolve(), getEval: () => Promise.resolve('') } },
        { provide: PreferencesService, useValue: prefs },
        { provide: ActivatedRoute, useValue: route },
        { provide: MatDialog, useValue: {} },
        { provide: CourseService, useValue: {} },
        { provide: WeeklyService, useValue: {} },
        { provide: Router, useValue: { navigate: jasmine.createSpy('navigate'), url: '/woodpecker/7' } },
        { provide: AuthService, useValue: { isLoggedIn: true } },
        { provide: SnackbarService, useValue: { info: () => {} } },
        { provide: OfflineQueueService, useValue: { enqueue: () => {}, sendBefore: (_u: string, load: () => void) => load(), has: () => false } },
        { provide: ChallengeService, useValue: {} },
        { provide: LongSolveService, useValue: { resolve: (s: number) => of(s), leave: () => {} } },
        { provide: FavoritesService, useValue: { contains: () => of(false), add: () => of(true), remove: () => of(false), count: () => of(0), list: () => of([]) } },
        { provide: SolveModeService, useValue: makeSolveModeStub(prefs) },
        { provide: WorksheetService, useValue: {} },
      ],
    });
    shallowBookPuzzle();
    const fixture = TestBed.createComponent(BookPuzzleComponent);
    const c: any = fixture.componentInstance;
    c.puzzle = { id: 36, fen: FEN, moves: LINE_T, bookFileName: 'woodpecker.pgn' };
    // Zustand „abgewichen, Bewertung da“ von Hand (den Ablauf prüfen die Specs oben und base-puzzle-solver.spec)
    c.solutionMoves = LINE_T.split(' ');
    c.state = 'PLAYING';
    c.onSolutionPath = false;
    c.offPathStartPlies = 0;
    c.wrongReportPending = stillWinning;
    c.backOffer = offer === 'close' ? 'close' : stillWinning ? 'winning' : null;
    c.backOfferEval = '-1.1';
    c.bookLineEval = '-1.3';
    if (offer === 'close') {
      const tr = TestBed.inject(TranslateService);
      spyOn(tr, 'instant').and.callFake(((k: string, p?: any) => p ? `${k}:${p.now}/${p.book}` : k) as any);
    }
    c.hintLevel = 1;
    fixture.detectChanges();
    return { el: fixture.nativeElement as HTMLElement, c };
  }
  const LINE_T = 'e2e4 e7e5 g1f3 b8c6';

  it('auch gut: Text „Auch gut (… statt …)“ mit den Bewertungen und derselbe Knopf', () => {
    const { el, c } = render('close');
    expect(el.querySelector('[data-testid="back-to-line-note"]')?.textContent).toContain('puzzles.offPath.alsoGood:-1.1/-1.3');
    expect(el.querySelector('[data-testid="back-to-line"]')).not.toBeNull();
    c.wrongReportPending = false;
  });

  it('noch auf Gewinn: Text und Knopf „Zurück zur Lösung“, der Knopf ruft returnToLine', () => {
    const { el, c } = render(true);
    expect(el.querySelector('[data-testid="back-to-line-note"]')?.textContent).toContain('puzzles.offPath.stillWinning');
    // d12: Zustandsmeldung ohne Listennummer
    const list = el.querySelector('.hint-list--board [data-testid="back-to-line-note"]') as HTMLElement;
    expect(list.classList).toContain('hint-list--note');
    expect(list.closest('ol')).toBeNull();   // keine Stufe der Tipp-Leiter
    // d16: Rückfrage und Knopf gehören zusammen, die Tipps folgen darunter
    for (const note of el.querySelectorAll('[data-testid="back-to-line-note"]')) {
      expect(note.nextElementSibling?.getAttribute('data-testid')).toBe('back-to-line');
      const hints = note.parentElement!.querySelector('ol.hint-list');
      if (hints) expect(note.compareDocumentPosition(hints) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    expect(c.totalHints).toBe(3);            // Leiter des erwarteten Zugs bleibt (Meldung 2026-12-01)
    const btn = el.querySelector('[data-testid="back-to-line"]') as HTMLButtonElement | null;
    expect(btn).not.toBeNull();
    // d12: der Knopf unter dem Brett gehört zur Brett-Fassung (ab 900 px ausgeblendet), nicht doppelt sichtbar
    const board = Array.from(el.querySelectorAll('[data-testid="back-to-line"]')).filter(b => b.closest('.hint-list--board'));
    expect(board.length).toBeLessThanOrEqual(1);
    expect(btn!.textContent).toContain('puzzles.offPath.backToLine');
    spyOn(c, 'returnToLine');
    btn!.click();
    expect(c.returnToLine).toHaveBeenCalled();
    c.wrongReportPending = false;   // Aufräumen ohne Meldung (der Spion hat den echten Rücksprung ersetzt)
  });

  it('d12-rk-zurueck-zur-loesung-doppelt: „Zurück zur Lösung“ ist genau einmal sichtbar (Liste und Knopf schalten gemeinsam um)', () => {
    const { el, c } = render(true);
    document.body.appendChild(el);
    try {
      const visible = Array.from(el.querySelectorAll<HTMLElement>('[data-testid="back-to-line"]'))
        .filter(b => !b.closest('[data-fs-only]') && b.getClientRects().length > 0);
      expect(visible.length).toBe(1);
      // beide Orte liegen je im umgeschalteten Behälter
      for (const b of Array.from(el.querySelectorAll('[data-testid="back-to-line"]')).filter(b => !b.closest('[data-fs-only]'))) {
        expect(b.closest('.hint-list--board, .hint-list--side')).not.toBeNull();
      }
    } finally {
      el.remove();
      c.wrongReportPending = false;
    }
  });

  it('nicht mehr auf Gewinn: die bisherigen Off-Path-Tipps, kein Knopf', () => {
    const { el } = render(false);
    expect(el.querySelector('.hint-list')?.textContent).toContain('puzzles.offPath.h1');
    expect(el.querySelector('.hint-list')!.classList).not.toContain('hint-list--note');
    expect(el.querySelector('[data-testid="back-to-line"]')).toBeNull();
  });
});

describe('BookPuzzleComponent Quiz (Chessly, 1.176.0)', () => {
  const QFEN = 'r3k1r1/p2n4/1q2pp1p/2Nb4/3P4/4Q1B1/5PPP/R1R3K1 b q - 1 1';
  const choice = JSON.stringify({ kind: 'choice', question: 'Which capture?', shapes: [{ o: 'c7', d: 'c6', b: 'red' }],
    options: [{ text: 'Rxc5', correct: true, feedback: 'Good', move: 'c1c5' }, { text: 'dxc5', correct: false, feedback: 'No', move: 'd4c5' }] });

  it('stellt die Frage NACH dem vorgespielten Gegnerzug, Brett aus Sicht des Lernenden, ohne Solver', () => {
    const c = makeComponent();
    const setup = spyOn(c as any, 'setupSolver');
    const puzzle = { id: 70, fen: QFEN, moves: 'd7c5 c1c5', startPly: 0, bookFileName: 'b', quiz: choice };
    c.puzzle = puzzle;
    (c as any).setupPuzzle(puzzle);
    expect(setup).not.toHaveBeenCalled();
    expect(c.state).toBe('QUIZ');
    expect(c.reviewMode).toBeTrue();
    expect(c.orientation).toBe('white');
    expect(c.lastMove).toEqual(['d7', 'c5']);
    expect(c.quizCtl.order.length).toBe(2);
    expect(c.reviewShapes).toEqual([{ orig: 'c7', dest: 'c6', brush: 'red' } as any]);
  });

  it('die erste Antwort wird gewertet, weitere nur angezeigt; SAN-Antwort zeigt den Zug', () => {
    const c = makeComponent();
    const puzzle = { id: 71, fen: QFEN, moves: 'd7c5 c1c5', startPly: 0, bookFileName: 'b', quiz: choice };
    c.puzzle = puzzle;
    (c as any).setupPuzzle(puzzle);
    const rec = spyOn(c as any, 'recordAttempt');
    c.onQuizOption(1);
    expect(rec).toHaveBeenCalledOnceWith(false);
    expect(c.lastMove).toEqual(['d4', 'c5']);
    c.onQuizOption(0);
    expect(rec).toHaveBeenCalledTimes(1);
    expect(c.lastMove).toEqual(['c1', 'c5']);
    expect(c.quizCtl.chosen).toBe(0);
  });

  it('Felderfrage: Felder anklicken, prüfen, gewertet', () => {
    const c = makeComponent();
    const quiz = JSON.stringify({ kind: 'squares', question: 'Safe?', squares: ['d4', 'd2'], feedbackCorrect: 'Yes' });
    const puzzle = { id: 72, fen: FEN, moves: '', startPly: -1, bookFileName: 'b', quiz };
    c.puzzle = puzzle;
    (c as any).setupPuzzle(puzzle);
    const rec = spyOn(c as any, 'recordAttempt');
    c.onQuizSquare('d2');
    c.onQuizSquare('d4');
    c.onQuizCheck();
    expect(rec).toHaveBeenCalledOnceWith(true);
    expect(c.quizCtl.squaresOk).toBeTrue();
    c.onQuizSquare('e4');   // nach der Wertung keine Änderung mehr
    expect(c.quizCtl.picked).toEqual(['d2', 'd4']);
  });

  it('ein kaputtes Quiz-JSON lässt die Linie eine Zugaufgabe bleiben', () => {
    const c = makeComponent();
    const setup = spyOn(c as any, 'setupSolver');
    const puzzle = { id: 73, fen: FEN, moves: 'e2e4 e7e5', bookFileName: 'b', quiz: '{kaputt' };
    c.puzzle = puzzle;
    (c as any).setupPuzzle(puzzle);
    expect(setup).toHaveBeenCalled();
    expect(c.state).not.toBe('QUIZ');
  });
});

// K13: /weekly → „Durchspielen“ → Browser-Zurück, bevor die Antwort da ist: der Dialog lag über der Wochenpost-Liste.
describe('BookPuzzleComponent verlassen, bevor nach der Spielweise gefragt wurde (K13)', () => {
  const PUZZLE = { id: 1, fen: FEN, moves: 'e2e4 e7e5', bookFileName: 'b' };

  it('Wochenpost: kommt die Antwort erst nach dem Verlassen, fragt niemand mehr', () => {
    const play = new Subject<any>();
    const c = makeComponent();
    c.auth = { isLoggedIn: true };
    c.route.snapshot.paramMap = { get: (k: string) => (k === 'weeklyId' ? '777013' : null), has: () => false };
    c.weeklyService.getPlay = () => play;
    c.weeklyService.getProgress = () => new Subject();
    c.solveMode.openDialog = jasmine.createSpy('openDialog').and.returnValue(new Subject());
    c.ngOnInit();
    c.ngOnDestroy();
    play.next({ title: '3', puzzles: [PUZZLE] });
    expect(c.solveMode.openDialog).not.toHaveBeenCalled();
  });

  it('Wochenpost: ein durch „Zurück“ geschlossener Dialog merkt sich keine Wahl und setzt nichts mehr auf', () => {
    const closed = new Subject<any>();
    const c = makeComponent();
    c.auth = { isLoggedIn: true };
    c.inWeekly = true;
    c.weekly.id = 777014;
    c.solveMode.openDialog = () => closed;
    c.weekly.askMode();
    c.puzzle = PUZZLE;
    const setup = spyOn(c, 'setupPuzzle');
    c.ngOnDestroy();
    closed.next(undefined);
    expect(sessionStorage.getItem('rookhub_weekly_mode_777014')).toBeNull();
    expect(setup).not.toHaveBeenCalled();
  });

  it('Kurs/Buch: das Warten auf das Profil (solveMode.ensure) endet mit der Seite', () => {
    const ask = new Subject<any>();
    const c = makeComponent();
    c.solveMode.ensure = () => ask;
    c.setupPuzzle(PUZZLE);
    expect(ask.observed).toBeTrue();
    c.ngOnDestroy();
    expect(ask.observed).withContext('abgemeldet: der Dialog geht nicht mehr auf').toBeFalse();
  });
});

describe('BookPuzzleComponent: Aufgabenwechsel, während ein Alternativzug gezeigt wird', () => {
  const ALT = { id: 80, fen: FEN, moves: 'e2e4 e7e5 g1f3', bookFileName: 'b', altMoves: '{"1":["d7d5"]}' };
  function duringHold(): any {
    const c = makeComponent();
    c.prefs.offPathWarnMoves = 0;
    c.book.mode = 'explore';
    c.solveMode.set('book:b', 'easy');
    c.puzzle = ALT;
    c.setupPuzzle(ALT);
    tick(600);
    c.altMovesByPly = { 1: ['d7d5'] };
    c.onMoveMade({ orig: 'd7', dest: 'd5' });
    expect(c.state).toBe('THINKING');
    return c;
  }

  it('Erklärlinie: bleibt in der Durchsicht', fakeAsync(() => {
    const c = duringHold();
    const info = { id: 81, fen: FEN, moves: 'e2e4 e7e5 g1f3', bookFileName: 'b', isInfoOnly: true };
    c.puzzle = info;
    c.setupPuzzle(info);
    const state = c.state;
    tick(1500);
    expect(c.state).toBe(state);
    expect(c.state).not.toBe('AWAITING_USER_MOVE');
    discardPeriodicTasks();
  }));

  it('Rückfrage zur Spielweise: das Brett bleibt bis zur Antwort zu', fakeAsync(() => {
    const c = duringHold();
    c.holdForSolveMode({ id: 82, fen: FEN, moves: 'e2e4 e7e5', bookFileName: 'b' });
    tick(1500);
    expect(c.state).toBe('LOADING');
    discardPeriodicTasks();
  }));
});
