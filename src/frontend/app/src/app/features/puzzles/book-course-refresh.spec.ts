import { HttpErrorResponse } from '@angular/common/http';
import { convertToParamMap } from '@angular/router';
import { Observable, Subject, of, throwError } from 'rxjs';
import { BookCourseMode } from './book-course-mode';
import {
  getBookOfflineByBookId, getBookOfflineLanguageByBookId, isBookCacheComplete, loadCourseLocalSolved, markBookCacheComplete,
  saveBookOffline, saveCourseLocalSolved,
} from './book-offline.util';
import { BookPuzzleDto } from './puzzle.service';

const FILE = 'public.pgn';
const BOOK = 77;
const HOUR = 3_600_000;
const FEN = '8/8/8/8/8/8/8/8 w - - 0 1';

function line(id: number, lineId: string, moves: string, over: Partial<BookPuzzleDto> = {}): BookPuzzleDto {
  return { id, lineId: `${FILE}:${lineId}`, bookFileName: FILE, round: lineId, fen: FEN, moves, ...over };
}

/** Tägliche Erneuerung der Gerätekopie eines Kurses im Löser — Gäste (öffentlicher Kurs) und Angemeldete. */
describe('BookCourseMode Gerätekopie erneuern', () => {
  let now: number;
  let online: boolean;

  beforeEach(() => {
    localStorage.clear();
    now = 1_800_000_000_000;
    online = true;
    spyOn(Date, 'now').and.callFake(() => now);
    spyOnProperty(navigator, 'onLine', 'get').and.callFake(() => online);
  });
  afterEach(() => localStorage.clear());

  /** Ein geöffneter Kurs (= ein Tab); `answer` beantwortet jeden Abruf der Linien. */
  function open(answer: () => Observable<BookPuzzleDto[]>, loggedIn = false) {
    const fetchLines = jasmine.createSpy('fetchLines').and.callFake(answer);
    const h: any = {
      puzzle: null, state: 'LOADING', loadError: false, gaveUp: false, loadEpoch: 0, retryFn: null, inCourse: true, isLoggedIn: loggedIn,
      requestLang: 'en', langRef: { bookId: BOOK }, solveSeconds: 5, hintsUsed: 0, attemptSolveMode: 'easy',
      courseLang: { languages: () => [], noteLines: () => {}, ensureLanguages: () => {} },
      courseService: {
        getPublicCourse: fetchLines, getBookPuzzles: fetchLines, getEbookRefs: () => of([]),
        getLink: () => of({ linkedBookId: null, linkedDisplayName: null }),
        getNext: () => of({ puzzle: line(1, '1', 'e2e4'), solvedCount: 0, total: 3, completed: false }),
      },
      offlineQueue: { sendBefore: (_: string, run: () => void) => run() },
      snackbar: { info: () => {} }, translate: { instant: (k: string) => k },
      setupPuzzle: jasmine.createSpy('setupPuzzle'), afterLineLoaded: () => {},
    };
    const course = new BookCourseMode(h);
    course.start(convertToParamMap({ bookId: String(BOOK), mode: 'sequential' }));
    return { h, course, fetchLines };
  }

  const OLD = [line(1, '1', 'e2e4'), line(2, '2', 'd2d4'), line(3, '3', 'c2c4')];

  function haveCopy(lines = OLD): void {
    saveBookOffline(FILE, lines, BOOK, 'en');
    markBookCacheComplete(BOOK, true);
  }

  it('Gast: am nächsten Tag im Hintergrund ersetzt, die gezeigte Aufgabe bleibt stehen', () => {
    haveCopy();
    now += 25 * HOUR;
    const answer = new Subject<BookPuzzleDto[]>();
    const { h, course, fetchLines } = open(() => answer);
    const shown = h.puzzle;
    expect(shown.id).toBe(1);                       // sofort aus der Kopie, ohne auf den Abruf zu warten
    expect(fetchLines).toHaveBeenCalledTimes(1);
    course.next();                                  // Abruf läuft noch: keine zweite Kette
    expect(fetchLines).toHaveBeenCalledTimes(1);
    const second = h.puzzle;
    h.setupPuzzle.calls.reset();

    answer.next([line(1, '1', 'e2e4'), line(2, '2', 'g1f3'), line(4, '4', 'b2b3')]);
    expect(h.puzzle).toBe(second);
    expect(h.puzzle.moves).toBe('d2d4');
    expect(h.setupPuzzle).not.toHaveBeenCalled();
    expect(getBookOfflineByBookId(BOOK)!.map(l => [l.id, l.moves])).toEqual([[1, 'e2e4'], [2, 'g1f3'], [4, 'b2b3']]);
    expect(isBookCacheComplete(BOOK)).toBeTrue();
  });

  it('Gast: am selben Tag kein zweiter Abruf, auch nicht beim nächsten Öffnen', () => {
    haveCopy();
    now += 25 * HOUR;
    open(() => of(OLD));
    now += 23 * HOUR;
    const again = open(() => of(OLD));
    again.course.next();
    expect(again.fetchLines).not.toHaveBeenCalled();
    now += 2 * HOUR;
    expect(open(() => of(OLD)).fetchLines).toHaveBeenCalledTimes(1);
  });

  it('Gast: eine Kopie ohne Zeitvermerk wird beim nächsten Besuch einmal erneuert und behält ihre Sprache', () => {
    haveCopy();
    localStorage.setItem('rookhub_book_lang_' + encodeURIComponent(FILE), JSON.stringify({ lang: 'en', langs: ['en'] }));
    const { course, fetchLines } = open(() => throwError(() => new Error('offline')));
    expect(getBookOfflineLanguageByBookId(BOOK)).toEqual({ lang: 'en', langs: ['en'] });
    course.next();
    expect(fetchLines).toHaveBeenCalledTimes(1);
  });

  it('Gast: zwei Tabs holen zusammen einmal', () => {
    haveCopy();
    now += 25 * HOUR;
    const a = open(() => new Subject<BookPuzzleDto[]>());
    const b = open(() => new Subject<BookPuzzleDto[]>());
    expect(a.fetchLines).toHaveBeenCalledTimes(1);
    expect(b.fetchLines).not.toHaveBeenCalled();
  });

  it('Gast: ohne Netz kein Abruf; ein Fehler lässt die Kopie liegen und wird später wiederholt', () => {
    haveCopy();
    now += 25 * HOUR;
    online = false;
    expect(open(() => of([])).fetchLines).not.toHaveBeenCalled();
    online = true;
    const { course, fetchLines } = open(() => throwError(() => new HttpErrorResponse({ status: 504 })));
    expect(fetchLines).toHaveBeenCalledTimes(1);
    course.next();
    expect(fetchLines).toHaveBeenCalledTimes(1);    // nicht bei jeder Aufgabe
    expect(getBookOfflineByBookId(BOOK)).toEqual(OLD);
    expect(isBookCacheComplete(BOOK)).toBeTrue();
    now += 2 * HOUR;
    expect(open(() => of(OLD)).fetchLines).toHaveBeenCalledTimes(1);
  });

  it('Gast: bricht die Kette auf einer Folgeseite ab, bleibt die alte Kopie ganz', () => {
    haveCopy();
    now += 25 * HOUR;
    let page = 0;
    const full = Array.from({ length: 300 }, (_, i) => line(100 + i, `n${i}`, 'e2e4'));
    const { fetchLines } = open(() => page++ === 0 ? of(full) : throwError(() => new HttpErrorResponse({ status: 0 })));
    expect(fetchLines).toHaveBeenCalledTimes(2);
    expect(getBookOfflineByBookId(BOOK)).toEqual(OLD);
    expect(isBookCacheComplete(BOOK)).toBeTrue();
  });

  for (const status of [404, 403]) {
    it(`Gast: ${status} verwirft die Kopie, der Fortschritt bleibt gemerkt`, () => {
      haveCopy();
      saveCourseLocalSolved(BOOK, [1]);
      now += 25 * HOUR;
      const { h, course } = open(() => throwError(() => new HttpErrorResponse({ status })));
      expect(h.puzzle.id).toBe(2);                  // die gezeigte Aufgabe bleibt
      expect(h.loadError).toBeFalse();
      expect(getBookOfflineByBookId(BOOK)).toBeNull();
      expect(isBookCacheComplete(BOOK)).toBeFalse();
      expect(loadCourseLocalSolved(BOOK)).toEqual([1]);
      course.next();
      expect(h.loadError).toBeTrue();               // „nicht verfügbar“
    });
  }

  it('Gast: bekommen Linien neue Ids, wandert der Fortschritt mit', () => {
    haveCopy([...OLD, line(9, '9', 'a2a3', { isInfoOnly: true })]);
    saveCourseLocalSolved(BOOK, [1, 2, 9]);
    now += 25 * HOUR;
    const answer = new Subject<BookPuzzleDto[]>();
    const { h, course } = open(() => answer);
    expect(h.puzzle.id).toBe(3);
    // Vorne kam eine Linie dazu (Nummern rücken nach), Linie 2 wurde dabei berichtigt.
    answer.next([line(20, '1', 'h2h4'), line(21, '2', 'e2e4'), line(22, '3', 'd2d3', { title: 'neu' }), line(23, '4', 'c2c4'),
      line(24, '9', 'a2a3', { isInfoOnly: true })]);
    expect(loadCourseLocalSolved(BOOK)).toContain(21);
    expect(loadCourseLocalSolved(BOOK)).toContain(24);
    expect(loadCourseLocalSolved(BOOK)).not.toContain(20);
    course.recordAttempt(true);                     // die noch gezeigte alte Linie 3 zählt für ihre neue Nummer
    expect(loadCourseLocalSolved(BOOK)).toContain(23);
    course.next();
    expect(h.puzzle.id).toBe(20);
  });

  it('Gast: hat ein anderer Tab die Kopie ersetzt, geht es an derselben Stelle weiter', () => {
    haveCopy();
    const { h, course } = open(() => of([]));
    expect(h.puzzle.id).toBe(1);
    saveCourseLocalSolved(BOOK, [22]);              // dort schon gelöst
    haveCopy([line(21, '1', 'e2e4'), line(22, '2', 'd2d4'), line(23, '3', 'c2c4')]);
    course.recordAttempt(true);
    course.next();
    expect(h.puzzle.id).toBe(23);
    expect(loadCourseLocalSolved(BOOK)).toEqual(jasmine.arrayContaining([21, 22]));
    expect(course.solved).toBe(2);
  });

  it('Gast: passt die neue Fassung nicht in den Speicher, bleibt die alte ganz und spielbar', () => {
    haveCopy();
    now += 25 * HOUR;
    const real = Storage.prototype.setItem;
    spyOn(Storage.prototype, 'setItem').and.callFake(function (this: Storage, k: string, v: string) {
      if (k.startsWith('rookhub_book_offline_')) throw new Error('QuotaExceededError');
      real.call(this, k, v);
    });
    const { course, fetchLines } = open(() => of([line(5, '5', 'g2g3')]));
    course.next();
    now += 2 * HOUR;
    course.next();
    expect(fetchLines).toHaveBeenCalledTimes(1);    // heute nicht noch einmal
    expect(getBookOfflineByBookId(BOOK)).toEqual(OLD);
    expect(isBookCacheComplete(BOOK)).toBeTrue();
  });

  it('Angemeldete: die Offline-Kopie wird höchstens einmal am Tag erneuert', () => {
    haveCopy();
    expect(open(() => of(OLD), true).fetchLines).not.toHaveBeenCalled();
    now += 25 * HOUR;
    const { h, fetchLines } = open(() => of([line(1, '1', 'e2e3')]), true);
    expect(fetchLines).toHaveBeenCalledTimes(1);
    expect(h.puzzle.moves).toBe('e2e4');
    expect(getBookOfflineByBookId(BOOK)!.map(l => l.moves)).toEqual(['e2e3']);
    expect(open(() => of(OLD), true).fetchLines).not.toHaveBeenCalled();
  });

  it('Angemeldete: ein Fehler lässt die Kopie liegen, 404 (kein Zugriff mehr) verwirft sie', () => {
    haveCopy();
    now += 25 * HOUR;
    open(() => throwError(() => new HttpErrorResponse({ status: 504 })), true);
    expect(getBookOfflineByBookId(BOOK)).toEqual(OLD);
    now += 2 * HOUR;
    open(() => throwError(() => new HttpErrorResponse({ status: 404 })), true);
    expect(getBookOfflineByBookId(BOOK)).toBeNull();
  });
});
