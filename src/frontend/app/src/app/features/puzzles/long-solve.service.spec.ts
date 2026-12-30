import { fakeAsync, TestBed, tick } from '@angular/core/testing';
import { SYNC_SEND_LOCK } from '../../testing/sync-send-lock';
import { HttpClientTestingModule, HttpTestingController } from '@angular/common/http/testing';
import { MatDialog } from '@angular/material/dialog';
import { TranslateService } from '@ngx-translate/core';
import { Subject } from 'rxjs';
import { OFFLINE_QUEUE_KEY, OfflineQueueService } from '../../core/offline-queue.service';
import { SnackbarService } from '../../core/snackbar.service';
import { BookCourseMode } from './book-course-mode';
import { BookStandaloneMode } from './book-standalone-mode';
import { BookWeeklyMode } from './book-weekly-mode';
import { BookWoodpeckerMode } from './book-woodpecker-mode';
import { LongSolveService } from './long-solve.service';
import { sendStandardAttempt } from './standard-attempt';

describe('LongSolveService', () => {
  let svc: LongSolveService;
  let queue: OfflineQueueService;
  let http: HttpTestingController;
  let answer: Subject<boolean | undefined>;
  let open: jasmine.Spy;
  let close: jasmine.Spy;
  let visibility: DocumentVisibilityState;

  beforeEach(() => {
    localStorage.clear();
    visibility = 'visible';
    spyOnProperty(document, 'visibilityState').and.callFake(() => visibility);
    answer = new Subject();
    close = jasmine.createSpy('close').and.callFake(() => answer.next(undefined));
    open = jasmine.createSpy('open').and.returnValue({ afterClosed: () => answer, close });
    TestBed.configureTestingModule({
      imports: [HttpClientTestingModule],
      providers: [
        SYNC_SEND_LOCK,
        { provide: MatDialog, useValue: { open } },
        { provide: SnackbarService, useValue: { warn: () => {} } },
        { provide: TranslateService, useValue: { instant: (k: string) => k } },
      ],
    });
    svc = TestBed.inject(LongSolveService);
    queue = TestBed.inject(OfflineQueueService);
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => { svc.leave(); localStorage.clear(); });

  const show = (state: DocumentVisibilityState) => { visibility = state; document.dispatchEvent(new Event('visibilitychange')); };
  const stored = () => JSON.parse(localStorage.getItem(OFFLINE_QUEUE_KEY) ?? '[]') as { url: string; body: any }[];

  /** Löser mit einer Meldung je Versuch; `sent` = direkt gemeldete Zeiten, sonst in der Warteschlange. */
  function solve(elapsed: number) {
    const sent: number[] = [];
    const got: number[] = [];
    let recorded = false;
    const record = (s: number) => {
      if (recorded) return;
      recorded = true;
      if (queue.deferring) queue.enqueue('POST', '/api/x/attempts', { solved: true, timeSeconds: s });
      else sent.push(s);
    };
    svc.resolve(elapsed, record).subscribe(s => { got.push(s); record(s); });
    return { sent, got };
  }

  it('gibt kurze Zeiten (≤ Schwellwert) unverändert zurück — ohne Nachfrage', () => {
    expect(solve(120)).toEqual({ sent: [120], got: [120] });
    expect(open).not.toHaveBeenCalled();
  });

  it('fragt bei langer Zeit nach und kappt bei „war weg" auf den Schwellwert', () => {
    const r = solve(900);
    expect(r.sent).toEqual([]);
    answer.next(false);
    expect(r).toEqual({ sent: [300], got: [300] });
  });

  it('übernimmt die volle Zeit bei „ja so lange"', () => {
    const r = solve(900);
    answer.next(true);
    expect(r.sent).toEqual([900]);
  });

  it('Löser in der App verlassen: sofort und einmal gemeldet, Fenster zu', () => {
    const r = solve(900);
    svc.leave();
    expect(r).toEqual({ sent: [900], got: [900] });
    expect(close).toHaveBeenCalledTimes(1);
    svc.leave();
    show('hidden');
    expect(r.sent).toEqual([900]);
    expect(stored()).toEqual([]);
  });

  it('verdeckt und beendet: der Versuch liegt genau einmal auf dem Gerät und wird nicht von selbst gesendet', fakeAsync(() => {
    const r = solve(900);
    show('hidden');
    window.dispatchEvent(new Event('pagehide'));
    tick(60000);
    http.expectNone('/api/x/attempts');
    expect(stored().map(e => e.body)).toEqual([{ solved: true, timeSeconds: 900 }]);
    expect(r).toEqual({ sent: [], got: [] });
  }));

  it('Neuladen meldet nur pagehide: ebenfalls gemerkt', () => {
    solve(900);
    window.dispatchEvent(new Event('pagehide'));
    expect(stored().length).toBe(1);
  });

  it('zurückgekommen und „war weg“: der gemerkte Versuch geht einmal mit der gekappten Zeit hinaus', fakeAsync(() => {
    const r = solve(900);
    show('hidden');
    show('visible');
    expect(r.got).toEqual([]);
    answer.next(false);
    const req = http.expectOne('/api/x/attempts');
    expect(req.request.body).toEqual({ solved: true, timeSeconds: 300 });
    req.flush({});
    tick(60000);
    http.verify();
    expect(r).toEqual({ sent: [], got: [300] });
    expect(stored()).toEqual([]);
  }));

  it('inzwischen anderswo gesendet: die späte Antwort meldet nichts zweites', fakeAsync(() => {
    const r = solve(900);
    show('hidden');
    queue.flush();
    http.expectOne('/api/x/attempts').flush({});
    tick(1000);
    answer.next(false);
    tick(60000);
    http.verify();
    expect(r).toEqual({ sent: [], got: [300] });
  }));

  it('Gerätespeicher gesperrt: Verdecken meldet nichts, die Antwort danach normal', () => {
    const r = solve(900);
    const full = spyOn(Storage.prototype, 'setItem').and.throwError('quota');
    show('hidden');
    full.and.stub();
    answer.next(true);
    expect(r.sent).toEqual([900]);
  });

  describe('beim Verdecken merkt jeder Löser vor, statt zu senden', () => {
    const host = (extra: object): any => ({
      puzzle: { id: 5 }, auth: { isLoggedIn: true }, isLoggedIn: true, solveSeconds: 900, hintsUsed: 1, attemptSolveMode: 'easy',
      visualizationMode: 0, wrongMoveCount: 0, daily: { date: null }, offlineQueue: queue,
      puzzleService: { ensureSessionId: () => 's' }, ...extra,
    });
    const cases: Record<string, { url: string; run: () => void }> = {
      Woodpecker: { url: '/api/woodpecker/1/attempts', run: () => {
        const m = new BookWoodpeckerMode(host({ inWoodpecker: true })); m.planId = 1; m.recordAttempt(true); m.recordAttempt(true);
      } },
      Recap: { url: '/api/woodpecker/1/recaps/2/attempts', run: () => {
        const m = new BookWoodpeckerMode(host({ inWoodpecker: true })); m.planId = 1; m.recapId = 2; m.recordAttempt(true); m.recordAttempt(true);
      } },
      Kurs: { url: '/api/courses/7/results', run: () => {
        const m = new BookCourseMode(host({ inCourse: true })); m.bookId = 7; m.recordAttempt(true); m.recordAttempt(true);
      } },
      Wochenpost: { url: '/api/weekly-posts/3/attempt', run: () => {
        const m = new BookWeeklyMode(host({ inWeekly: true })); m.id = 3; m.recordAttempt(true); m.recordAttempt(true);
      } },
      'Buch-Puzzle': { url: '/api/book-puzzles/5/attempt', run: () => {
        const m = new BookStandaloneMode(host({ standalone: true })); m.recordAttempt(true); m.recordAttempt(true);
      } },
      'geteiltes Puzzle (Zähler)': { url: '/api/book-puzzles/5/track', run: () => {
        const m = new BookStandaloneMode(host({})); m.trackSolves = true; m.recordTrack(true); m.recordTrack(true);
      } },
      'Standard-Puzzle': { url: '/api/puzzles/5/attempt', run: () => sendStandardAttempt({
        puzzleService: { ensureSessionId: () => 's' }, offlineQueue: queue, loggedIn: true,
        revenge: { claimChallenge: () => null, claimRevenge: () => null },
      } as any, { id: 5, solved: true, seconds: 900, moveLog: [], visualizationLevel: 0, evalShown: false, vizShowCount: 0, hintsUsed: 0 }) },
    };
    for (const [name, c] of Object.entries(cases)) {
      it(name, () => {
        const ids = queue.defer(c.run);
        expect(stored().map(e => e.url)).toEqual([c.url]);
        expect(ids.length).toBe(1);
        queue.release(ids, 300);
        const body = http.expectOne(c.url).request.body;
        if (!c.url.endsWith('/track')) expect(body.timeSeconds ?? body.timeSpentSeconds).toBe(300);
        http.verify();
      });
    }
  });

  it('sendBefore: erst das wartende Ergebnis, dann die nächste Aufgabe; ohne Wartendes sofort', fakeAsync(() => {
    const load = jasmine.createSpy('load');
    queue.sendBefore('/api/x/attempts', load);
    expect(load).toHaveBeenCalledTimes(1);
    queue.defer(() => queue.enqueue('POST', '/api/x/attempts', {}));
    queue.sendBefore('/api/x/attempts', load);
    tick();
    expect(load).toHaveBeenCalledTimes(1);
    http.expectOne('/api/x/attempts').flush({});
    tick();
    expect(load).toHaveBeenCalledTimes(2);
    tick(5000);
  }));
});
