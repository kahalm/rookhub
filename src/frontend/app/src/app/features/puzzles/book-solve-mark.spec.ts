import { fakeAsync, flush, TestBed, tick } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { MatDialog } from '@angular/material/dialog';
import { provideTranslateService } from '@ngx-translate/core';
import { By } from '@angular/platform-browser';
import { of, Subject } from 'rxjs';
import { shallowBookPuzzle } from '../../testing/book-puzzle-shallow';
import { AuthService } from '../../core/auth.service';
import { ChallengeService } from '../../core/challenge.service';
import { FavoritesService } from '../../core/favorites.service';
import { OfflineQueueService } from '../../core/offline-queue.service';
import { PreferencesService } from '../../core/preferences.service';
import { SnackbarService } from '../../core/snackbar.service';
import { SolveModeService } from '../../core/solve-mode.service';
import { CourseService } from '../courses/course.service';
import { WeeklyService } from '../weekly/weekly.service';
import { WoodpeckerService } from '../woodpecker/woodpecker.service';
import { WorksheetService } from '../worksheets/worksheet.service';
import { BoardFsActionsComponent } from './board-fs-actions.component';
import { BookPuzzleComponent } from './book-puzzle.component';
import { LongSolveService } from './long-solve.service';
import { PuzzleBoardComponent } from './puzzle-board.component';
import { PuzzleService } from './puzzle.service';
import { PuzzleStatusCardComponent } from './puzzle-status-card.component';
import { loadSolveElapsed } from './solve-elapsed.util';
import { regradeAttempt, solvePointAt } from './solve-point.util';
import { StockfishService } from './stockfish.service';

/**
 * „✔“-Lösungsende (Woodpecker Aufgabe 289) mit Abfrage des Rests (Wunsch 07.12.2026): am „✔“ gewertet und gespeichert,
 * die Uhr steht; danach werden die übrigen Züge ohne Folgen weiter abgefragt, überspringbar.
 */
describe('Buch-Löser: Rest der Linie nach dem „✔“', () => {
  // Prusa – Lasker 1924: ✔ nach 4.Qxf6, danach die Partiezüge 4...Bd7 5.Qf7 Qg8 6.g5+.
  const FEN = 'r1bq1r2/ppp1npk1/1b4pp/3P4/2Q1N1P1/P3BN1P/1P3P2/R4RK1 w - - 0 1';
  const LINE = 'c4c3 f7f6 e4f6 f8f6 e3h6 g7h6 c3f6 c8d7 f6f7 d8g8 g4g5';
  const TO_MARK = ['c4c3', 'e4f6', 'e3h6', 'c3f6'];
  const COMMENTS: Record<string, string> = { '6': '✔ Many ways to win:', '7': 'Nach Bd7.', '8': 'Nach Qf7.' };

  let fs: Element | null;
  let info: jasmine.Spy;
  let record: jasmine.Spy;
  let next: jasmine.Spy;
  let enqueue: jasmine.Spy;
  let enqueueLatest: jasmine.Spy;
  let setSolvePoint: jasmine.Spy;
  let longSolve: jasmine.Spy;

  function make(opts: { board?: boolean; level?: number; comments?: Record<string, string>; moves?: string; fen?: string } = {}) {
    const level = opts.level ?? 0;
    const prefs = { boardTheme: 'green', pieceSet: 'cburnett', themeMode: 'fixed', bookStockfishDepth: 12, visualization: level,
                    offPathWarnMoves: 0, setVisualization: () => {} };
    TestBed.configureTestingModule({
      imports: [BookPuzzleComponent],
      providers: [
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: WoodpeckerService, useValue: { recordAttempt: record, next, setSolvePoint } },
        { provide: PuzzleService, useValue: {} },
        { provide: StockfishService, useValue: { init: () => Promise.resolve(), getBestMove: () => Promise.reject('x') } },
        { provide: PreferencesService, useValue: prefs },
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: { get: () => null, has: () => false }, queryParamMap: { get: () => null } } } },
        { provide: MatDialog, useValue: {} },
        { provide: CourseService, useValue: {} },
        { provide: WeeklyService, useValue: {} },
        { provide: Router, useValue: { navigate: () => {}, url: '/woodpecker/1/solve' } },
        { provide: AuthService, useValue: { isLoggedIn: true } },
        { provide: SnackbarService, useValue: { info, warn: () => {} } },
        { provide: OfflineQueueService, useValue: { enqueue, enqueueLatest, has: (m: string) => m === 'POST' && enqueue.calls.any(), sendBefore: (_u: string, load: () => void) => load() } },
        { provide: ChallengeService, useValue: {} },
        { provide: LongSolveService, useValue: { resolve: longSolve, leave: () => {} } },
        { provide: FavoritesService, useValue: { contains: () => of(false) } },
        { provide: SolveModeService, useValue: { ensure: () => of(level ? 'training' : 'easy'), levelFor: () => level,
          modeForLevel: (l: number) => l ? 'training' : 'easy', set: () => {} } },
        { provide: WorksheetService, useValue: {} },
      ],
    });
    shallowBookPuzzle();
    if (opts.board) TestBed.overrideComponent(BookPuzzleComponent, { add: { imports: [PuzzleBoardComponent] } });
    const fixture = TestBed.createComponent(BookPuzzleComponent);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const c = fixture.componentInstance as any;
    c.inWoodpecker = true;
    c.woodpecker.planId = 1;
    c.puzzle = { id: 289, fen: opts.fen ?? FEN, moves: opts.moves ?? LINE, startPly: -1, bookFileName: 'w.pgn', moveComments: opts.comments ?? COMMENTS };
    c.setupPuzzle(c.puzzle);
    return { c, fixture, el: fixture.nativeElement as HTMLElement };
  }
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  function play(c: any, ...ucis: string[]): void {
    for (const u of ucis) { c.onMoveMade({ orig: u.slice(0, 2), dest: u.slice(2, 4) }); tick(400); }
  }

  beforeEach(() => {
    fs = null;
    spyOnProperty(document, 'fullscreenElement', 'get').and.callFake(() => fs);
    spyOnProperty(navigator, 'onLine', 'get').and.returnValue(true);
    info = jasmine.createSpy('info');
    record = jasmine.createSpy('recordAttempt').and.returnValue(of({ cycles: [] }));
    next = jasmine.createSpy('next').and.returnValue(new Subject());
    enqueue = jasmine.createSpy('enqueue').and.returnValue(true);
    enqueueLatest = jasmine.createSpy('enqueueLatest').and.returnValue(true);
    setSolvePoint = jasmine.createSpy('setSolvePoint').and.callFake((_p: number, _id: number, b: { attempt: { solved: boolean } | null }) =>
      of({ plan: { cycles: [{ number: 2 }] }, attemptSolved: b.attempt?.solved ?? true }));
    longSolve = jasmine.createSpy('resolve').and.callFake((s: number) => of(s));
  });

  it('am ✔ sofort und genau einmal gewertet, Uhr steht, dann geht die Abfrage weiter — bis zum normalen Ende', fakeAsync(() => {
    const { c } = make();
    play(c, 'c4c3', 'e4f6', 'e3h6');
    expect(record).not.toHaveBeenCalled();
    tick(5000);
    c.onMoveMade({ orig: 'c3', dest: 'f6' });
    expect(record).toHaveBeenCalledOnceWith(1, 289, true, jasmine.any(Number), 0, undefined);
    const seconds = c.elapsedSeconds;
    expect(seconds).toBeGreaterThan(0);
    tick(400);
    expect(c.state).toBe('AWAITING_USER_MOVE');
    expect(c.restPhase).toBeTrue();
    expect(c.moveIndex).toBe(8);   // 4...Bd7 gespielt
    tick(20000);
    expect(c.elapsedSeconds).toBe(seconds);
    expect(c.solvedCountdown).toBe(0);

    play(c, 'f6f7', 'g4g5');
    expect(c.state).toBe('SOLVED');
    expect(c.restPhase).toBeFalse();
    expect(c.reviewIndex).toBe(11);
    expect(c.solvedCountdown).toBeGreaterThan(0);
    tick(3000);
    expect(next).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledTimes(1);
    flush();
  }));

  it('Kommentare wie beim Lösen: ✔-Kommentar sofort, spätere erst nach ihrem Zug, Chips nur bis zum gespielten Zug', fakeAsync(() => {
    const { c } = make();
    play(c, 'c4c3', 'e4f6', 'e3h6');
    c.onMoveMade({ orig: 'c3', dest: 'f6' });
    expect(c.comments.lines).toEqual(['✔ Many ways to win:']);
    expect(c.comments.spoilerPlayed).toBe(7);
    tick(400);
    expect(c.comments.lines).toEqual(['✔ Many ways to win:', 'Nach Bd7.']);
    flush();
  }));

  it('Abschlusskommentar am Linienende: kein Auto-Weiter', fakeAsync(() => {
    const { c } = make({ comments: { '6': '✔', '10': 'White wins because the king is trapped.' } });
    play(c, ...TO_MARK, 'f6f7', 'g4g5');
    expect(c.state).toBe('SOLVED');
    expect(c.solvedCountdown).toBe(0);
    flush();
  }));

  it('anderer Zug im Rest: zurückgenommen mit Hinweis, kein Fehlversuch; Tipps, Mausrutscher, Zurücksetzen ohne Folgen', fakeAsync(() => {
    const { c } = make();
    play(c, ...TO_MARK);
    c.onMoveMade({ orig: 'g4', dest: 'g5' });
    expect(info).toHaveBeenCalledWith('book.rest.otherMove', jasmine.anything());
    tick(1400);
    expect(c.state).toBe('AWAITING_USER_MOVE');
    expect(c.onSolutionPath).toBeTrue();
    expect(c.wrongMoveCount).toBe(0);
    expect(c.moveIndex).toBe(8);
    for (let i = 0; i < 3; i++) c.showNextHint();
    expect(c.hintLevel).toBe(3);
    expect(c.hintsUsed).toBe(0);
    c.mouseslip();
    c.resetPuzzle();
    expect(c.moveIndex).toBe(8);
    play(c, 'f6f7', 'g4g5');
    expect(c.state).toBe('SOLVED');   // alle drei Tipps im Rest kippen die Wertung nicht
    expect(record).toHaveBeenCalledTimes(1);
    c.stopCountdown();
    flush();
  }));

  for (const level of [1, 2, 3, 4]) {
    it(`Stufe ${level}: am ✔ normales Brett mit sichtbaren Figuren und Zugzielen, Reset wieder in der Stufe`, fakeAsync(() => {
      const { c } = make({ level });
      play(c, 'c4c3', 'e4f6', 'e3h6');
      tick(4000);
      expect(c.boardFen).toBe(FEN);
      expect(c.vizPiecesHidden).toBe(level >= 2);
      c.onMoveMade({ orig: 'c3', dest: 'f6' });
      expect(c.boardFen).toBe(c.actualFen);
      expect(c.vizLevel).toBe(0);
      expect(c.vizPiecesHidden).toBeFalse();
      expect(document.getElementById('viz-hide-css')).toBeNull();
      tick(400);
      expect(c.boardFen).toBe(c.actualFen);   // 4...Bd7 fährt mit
      expect(c.dests.get('f6')).toContain('f7');
      expect(c.vizMoveHtml).toBe('');
      expect(c.vizOpponentLastMove).toBeUndefined();
      expect(c.visualizationMode).toBe(level);
      play(c, 'f6f7', 'g4g5');
      c.stopCountdown();
      c.resetPuzzle();
      expect(c.vizLevel).toBe(level);
      tick(4000);
      play(c, 'c4c3');
      expect(c.boardFen).toBe(FEN);
      expect(c.vizPiecesHidden).toBe(level >= 2);
      c.stopTimer();
      c.endVisualizationHide();
      flush();
    }));
  }

  it('✔ noch während des Verdeck-Countdowns: die Figuren verschwinden nicht nachträglich', fakeAsync(() => {
    const { c } = make({ level: 4, comments: { '0': '✔' } });
    play(c, 'c4c3');
    tick(5000);
    expect(c.vizPiecesHidden).toBeFalse();
    expect(document.getElementById('viz-hide-css')).toBeNull();
    flush();
  }));

  it('Stufenwechsel im Rest startet die gelöste Aufgabe nicht neu', fakeAsync(() => {
    const { c } = make({ level: 1 });
    play(c, ...TO_MARK);
    c.settings.setVisualizationLevel(3);
    expect(c.moveIndex).toBe(8);
    expect(c.restPhase).toBeTrue();
    expect(c.boardFen).toBe(c.actualFen);
    flush();
  }));

  it('„Rest überspringen“: Durchsicht an der erreichten Stelle, kein Auto-Weiter, auch während der Gegner zieht', fakeAsync(() => {
    const { c } = make();
    play(c, 'c4c3', 'e4f6', 'e3h6');
    c.onMoveMade({ orig: 'c3', dest: 'f6' });
    c.skipRest();
    tick(5000);
    expect(c.state).toBe('SOLVED');
    expect(c.reviewIndex).toBe(7);
    expect(c.moveComment).toBe('✔ Many ways to win:');
    expect(c.solvedCountdown).toBe(0);
    expect(next).not.toHaveBeenCalled();
    c.reviewNext();
    expect(c.moveComment).toBe('Nach Bd7.');
    expect(record).toHaveBeenCalledTimes(1);
    flush();
  }));

  it('„Rest zeigen“ spielt ab der erreichten Stelle im Tempo von „Aufgeben“ bis zum Ende, bleibt „Gelöst“ und stehen', fakeAsync(() => {
    const { c } = make();
    play(c, ...TO_MARK);
    c.onMoveMade({ orig: 'g4', dest: 'g5' });   // anderer Zug steht noch kurz auf dem Brett
    c.showRest();
    expect(c.reviewIndex).toBe(8);              // nach 4...Bd7, ohne den eigenen Zug
    expect(c.boardFen).toContain(' w ');
    tick(900);
    expect(c.reviewIndex).toBe(9);
    expect(c.moveComment).toBe('Nach Qf7.');
    tick(900 * 5);
    expect(c.reviewIndex).toBe(11);
    expect(c.solutionPlayTimer).toBeUndefined();
    expect([c.state, c.gaveUp, c.showSolvePoint]).toEqual(['SOLVED', false, true]);
    tick(5000);
    expect(next).not.toHaveBeenCalled();
    expect(record).toHaveBeenCalledTimes(1);
    flush();
  }));

  it('„Rest zeigen“ vor der Gegnerantwort; ◀ hält an, „Nächstes Puzzle“, Nochmal und Verlassen beenden das Abspielen', fakeAsync(() => {
    const { c, fixture } = make();
    const showAtMark = () => { play(c, 'c4c3', 'e4f6', 'e3h6'); c.onMoveMade({ orig: 'c3', dest: 'f6' }); c.showRest(); };
    showAtMark();
    expect(c.reviewIndex).toBe(7);
    tick(900);
    expect(c.reviewIndex).toBe(8);
    c.reviewPrev();
    tick(5000);
    expect(c.reviewIndex).toBe(7);
    for (const stop of [() => c.solvedAutoNextPublic(), () => c.retry()]) {
      c.setupPuzzle(c.puzzle);
      showAtMark();
      stop();
      expect(c.solutionPlayTimer).toBeUndefined();
    }
    c.setupPuzzle(c.puzzle);
    showAtMark();
    fixture.destroy();
    expect(c.solutionPlayTimer).toBeUndefined();
    flush();
  }));

  it('„Nächstes Puzzle“ mitten im Rest lädt einmal weiter', fakeAsync(() => {
    const { c } = make();
    play(c, ...TO_MARK);
    c.restNext();
    tick(5000);
    expect(next).toHaveBeenCalledTimes(1);
    expect(record).toHaveBeenCalledTimes(1);
    flush();
  }));

  it('Brett-Vollbild: kein Auto-Weiter bei offenem Rest, „Rest überspringen“ geht weiter', fakeAsync(() => {
    const { c } = make();
    fs = document.createElement('div');
    play(c, ...TO_MARK);
    tick(10000);
    expect(next).not.toHaveBeenCalled();
    c.skipRest();
    tick(3000);
    expect(next).toHaveBeenCalledTimes(1);
    flush();
  }));

  it('Rest ist nur ein Gegnerzug: er wird gespielt, danach stehen bleiben (✔-Kommentar lesbar)', fakeAsync(() => {
    const { c } = make({ moves: LINE.split(' ').slice(0, 8).join(' '), comments: { '6': '✔' } });
    play(c, ...TO_MARK);
    expect(c.state).toBe('SOLVED');
    expect(c.reviewIndex).toBe(8);
    expect(c.solvedCountdown).toBe(0);
    flush();
  }));

  it('lange Lösezeit: erst die Nachfrage, dann gewertet und der Rest angespielt', fakeAsync(() => {
    const answer = new Subject<number>();
    longSolve.and.returnValue(answer);
    const { c } = make();
    play(c, ...TO_MARK);
    tick(2000);
    expect(record).not.toHaveBeenCalled();
    expect(c.moveIndex).toBe(7);
    answer.next(300);
    expect(record).toHaveBeenCalledOnceWith(1, 289, true, 300, 0, undefined);
    tick(400);
    expect(c.moveIndex).toBe(8);
    flush();
  }));

  it('alle drei Tipps vor dem ✔: als nicht gelöst gewertet, Rest läuft, Ende „Correct (kind of)“', fakeAsync(() => {
    const { c } = make();
    for (let i = 0; i < 3; i++) c.showNextHint();
    play(c, ...TO_MARK);
    expect(record).toHaveBeenCalledOnceWith(1, 289, false, jasmine.any(Number), 3, undefined);
    expect(c.restPhase).toBeTrue();
    play(c, 'f6f7', 'g4g5');
    expect(c.state).toBe('FAILED');
    expect(c.kindOfSolved).toBeTrue();
    expect(record).toHaveBeenCalledTimes(1);
    flush();
  }));

  it('anderes Matt im Rest beendet ihn, gewertet bleibt der ✔', fakeAsync(() => {
    // 1.Kg6 ✔ Kg8 2.Ra1 Kf8 3.Ra8#; im Rest setzt 2.Re8# sofort matt.
    const { c } = make({ fen: '7k/8/5K2/8/8/8/8/4R3 w - - 0 1', moves: 'f6g6 h8g8 e1a1 g8f8 a1a8', comments: { '0': '✔' } });
    play(c, 'f6g6', 'e1e8');
    expect(c.state).toBe('SOLVED');
    expect(c.alternativeSolve).toBeTrue();
    expect(info).toHaveBeenCalledWith('book.alsoMate', jasmine.anything());
    expect(record).toHaveBeenCalledTimes(1);
    flush();
  }));

  it('offline: der Versuch liegt ab dem ✔ in der Warteschlange, einmal', fakeAsync(() => {
    (Object.getOwnPropertyDescriptor(navigator, 'onLine')!.get as jasmine.Spy).and.returnValue(false);
    const { c } = make();
    play(c, ...TO_MARK);
    expect(enqueue).toHaveBeenCalledOnceWith('POST', '/api/woodpecker/1/attempts', jasmine.objectContaining({ bookPuzzleId: 289, solved: true }));
    play(c, 'f6f7', 'g4g5');
    expect(enqueue).toHaveBeenCalledTimes(1);
    c.stopCountdown();
    flush();
  }));

  it('Seite im Rest verlassen: im Kurs keine Zwischenzeit mehr gemerkt, nichts zweites gemeldet', fakeAsync(() => {
    const { c, fixture } = make();
    play(c, ...TO_MARK);
    c.inWoodpecker = false;
    c.inCourse = true;
    c.elapsedSeconds = 42;
    fixture.destroy();
    expect(loadSolveElapsed('course:289')).toBe(0);
    expect(record).toHaveBeenCalledTimes(1);
    flush();
  }));

  it('ohne ✔: gewertet erst am Linienende', fakeAsync(() => {
    const { c } = make({ comments: {} });
    play(c, ...TO_MARK);
    expect(c.restPhase).toBeFalse();
    expect(record).not.toHaveBeenCalled();
    play(c, 'f6f7', 'g4g5');
    expect(record).toHaveBeenCalledTimes(1);
    c.stopCountdown();
    flush();
  }));

  it('einspaltig steht „Gelöst“ in der Zeile unter dem Brett, im Vollbild im Balken; sonst nur in der Karte', fakeAsync(() => {
    const { c, fixture, el } = make();
    play(c, ...TO_MARK);
    c.singleColumn = () => false;
    fixture.detectChanges();
    expect(el.querySelector('[data-testid="rest-solved"]')).toBeNull();
    expect(el.querySelector('[data-testid="rest-solved-fs"]')).not.toBeNull();
    c.singleColumn = () => true;
    fixture.changeDetectorRef.markForCheck();
    fixture.detectChanges();
    expect(el.querySelector('[data-testid="rest-solved"]')?.textContent).toContain('book.rest.solved');
    fixture.destroy();
    flush();
  }));

  // Meldung 08.12.2026: „Dg5 ✔, dann kann ich nicht direkt h5 anklicken“. Echtes Brett, echte Zeiger-/Maus-Ereignisse.
  describe('Ein-Klick über das „✔“ hinweg (echtes Brett)', () => {
    const wait = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
    async function board(level: number) {
      const { c, fixture, el } = make({ board: true, level });
      el.style.cssText = 'display:block;width:400px';
      const settle = async (ms = 30) => { fixture.changeDetectorRef.markForCheck(); fixture.detectChanges(); await wait(ms); fixture.detectChanges(); };
      await settle(60);
      const b = fixture.debugElement.query(By.directive(PuzzleBoardComponent)).componentInstance;
      b.ground.state.trustAllEvents = true;
      const click = async (key: string) => {
        const t = el.querySelector('cg-board') as HTMLElement, r = t.getBoundingClientRect();
        const at = { bubbles: true, cancelable: true, button: 0, clientX: r.left + (key.charCodeAt(0) - 96.5) * r.width / 8, clientY: r.top + (8.5 - +key[1]) * r.height / 8 };
        const mouse = t.dispatchEvent(new PointerEvent('pointerdown', { ...at, pointerId: 1 }));   // verhindert = kein Maus-Ereignis
        if (mouse) t.dispatchEvent(new MouseEvent('mousedown', { ...at, buttons: 1 }));
        t.dispatchEvent(new PointerEvent('pointerup', { ...at, pointerId: 1 }));
        if (mouse) document.dispatchEvent(new MouseEvent('mouseup', at));
        await settle();
      };
      const toMark = async () => {
        for (const m of TO_MARK) { await click(m.slice(0, 2)); await click(m.slice(2)); if (m !== 'c3f6') await settle(450); }
        expect(c.restPhase).toBeTrue();
      };
      return { c, b, click, settle, toMark };
    }

    for (const level of [0, 1, 2]) {
      it(`Stufe ${level}: nach der Antwort zieht ein Klick aufs Zielfeld die Dame weiter`, async () => {
        const { c, b, click, settle, toMark } = await board(level);
        await toMark();
        await settle(450);
        expect(c.moveIndex).toBe(8);
        expect(b.vizSelectedSquare).toBeNull();
        expect(b.currentPieceMark).toBe('f6');
        await click('f7');
        expect(c.moveIndex).toBe(9);
      });

      it(`Stufe ${level}: Klick während der Antwort = Vorzug`, async () => {
        const { c, click, settle, toMark } = await board(level);
        await toMark();
        await click('f7');
        expect(c.moveIndex).toBe(7);
        await settle(450);
        await settle(100);
        expect(c.moveIndex).toBeGreaterThanOrEqual(9);
      });
    }

    it('anderer Zug im Rest zurückgenommen: die Dame bleibt die aktuelle Figur', async () => {
      const { c, b, click, settle, toMark } = await board(0);
      await toMark();
      await settle(450);
      await click('g1'); await click('h1');
      await settle(1500);
      expect(c.moveIndex).toBe(8);
      expect(b.currentPieceMark).toBe('f6');
      await click('f7');
      expect(c.moveIndex).toBe(9);
    });
  });

  describe('Leertaste = „Nächstes Puzzle“', () => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    function press(c: any, init: KeyboardEventInit = {}, target: HTMLElement = document.body): KeyboardEvent {
      const e = new KeyboardEvent('keydown', { key: ' ', cancelable: true, bubbles: true, ...init });
      Object.defineProperty(e, 'target', { value: target });
      c.onKeyDown(e);
      return e;
    }

    for (const fullscreen of [false, true]) {
      it(`im Rest${fullscreen ? ' (Brett-Vollbild)' : ''}: ein Sprung, Versuch vorher gespeichert, gehalten kein zweiter und kein Scrollen`, fakeAsync(() => {
        const { c } = make();
        play(c, 'c4c3');
        expect(press(c).defaultPrevented).toBeFalse();   // vor der Wertung wie bisher
        play(c, 'e4f6', 'e3h6', 'c3f6');
        if (fullscreen) fs = document.createElement('div');
        expect(press(c, { key: 'Enter' }).defaultPrevented).toBeFalse();
        expect(press(c, { repeat: true }).defaultPrevented).toBeFalse();
        expect(next).not.toHaveBeenCalled();
        expect(press(c).defaultPrevented).toBeTrue();
        expect(record).toHaveBeenCalledTimes(1);
        expect(record).toHaveBeenCalledBefore(next);
        c.reviewMode = false;   // nächste Aufgabe steht, Taste noch unten
        expect(press(c, { repeat: true }).defaultPrevented).toBeTrue();
        tick(10000);
        expect(next).toHaveBeenCalledTimes(1);
        flush();
      }));
    }

    it('Meldung noch unterwegs: der Sprung wartet auf die Antwort', fakeAsync(() => {
      const answer = new Subject<{ cycles: never[] }>();
      record.and.returnValue(answer);
      const { c } = make();
      play(c, ...TO_MARK);
      press(c);
      expect(next).not.toHaveBeenCalled();
      answer.next({ cycles: [] });
      expect(next).toHaveBeenCalledTimes(1);
      flush();
    }));

    it('nach „Rest zeigen“ und nach dem Ende des Rests ebenso, ohne zweiten Sprung durch den Countdown', fakeAsync(() => {
      const { c } = make();
      play(c, ...TO_MARK);
      c.showRest();
      tick(900);
      press(c);   // mitten im Abspielen
      expect(next).toHaveBeenCalledTimes(1);
      expect(c.solutionPlayTimer).toBeUndefined();
      c.setupPuzzle(c.puzzle);
      play(c, ...TO_MARK, 'f6f7', 'g4g5');
      expect(c.solvedCountdown).toBeGreaterThan(0);
      press(c);
      tick(5000);
      expect(next).toHaveBeenCalledTimes(2);
      flush();
    }));

    it('nicht in der Nachfrage bei langer Lösezeit, nicht hinter einem offenen Dialog oder Menü', fakeAsync(() => {
      const answer = new Subject<number>();
      longSolve.and.returnValue(answer);
      const { c } = make();
      play(c, ...TO_MARK);
      press(c);
      answer.next(300);
      tick(400);
      const backdrop = document.createElement('div');
      backdrop.className = 'cdk-overlay-backdrop-showing';
      document.body.appendChild(backdrop);
      press(c);
      backdrop.remove();
      expect(next).not.toHaveBeenCalled();
      expect(c.restPhase).toBeTrue();
      press(c);
      expect(next).toHaveBeenCalledTimes(1);
      flush();
    }));

    it('Textfelder: nur das leere Feld „Zug eingeben“ lässt weiterschalten; ein Knopf mit Fokus klickt nicht zusätzlich', fakeAsync(() => {
      const { c } = make();
      play(c, ...TO_MARK);
      const input = document.createElement('input');
      press(c, {}, input);
      input.className = 'kbd-input';
      input.value = 'Qf7';
      press(c, {}, input);
      expect(next).not.toHaveBeenCalled();
      input.value = '';
      expect(press(c, {}, input).defaultPrevented).toBeTrue();
      expect(next).toHaveBeenCalledTimes(1);

      c.setupPuzzle(c.puzzle);
      play(c, ...TO_MARK);
      const button = document.createElement('button');
      const blur = spyOn(button, 'blur');
      expect(press(c, {}, button).defaultPrevented).toBeTrue();
      expect(blur).toHaveBeenCalled();
      expect(next).toHaveBeenCalledTimes(2);
      flush();
    }));

    it('Tagespuzzle und geteiltes Einzel-Puzzle: weiterhin nichts, der Rest bleibt offen', fakeAsync(() => {
      const { c } = make();
      play(c, ...TO_MARK);
      c.inWoodpecker = false;
      c.singlePuzzle = true;
      expect(press(c).defaultPrevented).toBeFalse();
      c.singlePuzzle = false;
      c.daily.date = '20261208';
      expect(press(c).defaultPrevented).toBeFalse();
      expect(c.restPhase).toBeTrue();
      flush();
    }));
  });

  describe('„Ab hier gelöst“ (Woodpecker)', () => {
    /** Ohne ✔, Zyklus 2: 1.Qc3+ nach 3 s, 2.Nxf6 nach 6 s, dann im dritten Zug gescheitert (4 Halbzüge richtig). */
    function failAtThird(end: 'giveUp' | 'wrong' = 'giveUp') {
      const m = make({ comments: {} });
      const c = m.c;
      c.woodpecker.plan = { cycles: [{ number: 2 }] };
      record.and.returnValue(of({ cycles: [{ number: 2 }] }));
      tick(3000);
      play(c, 'c4c3');
      tick(3000);
      c.showNextHint();
      play(c, 'e4f6');
      tick(3000);
      c.showNextHint(); c.showNextHint();
      expect(c.showSolvePoint).toBeFalse();   // vor der Wertung nichts verraten
      if (end === 'giveUp') c.giveUp();
      else { c.onMoveMade({ orig: 'g4', dest: 'g5' }); tick(0); if (c.state !== 'FAILED') c.giveUp(); }
      c.clearSolutionPlay();
      expect(c.state).toBe('FAILED');
      expect(record).toHaveBeenCalledOnceWith(1, 289, false, jasmine.any(Number), 2, 2);
      return m;
    }
    const sent = () => setSolvePoint.calls.mostRecent().args[2];

    it('Fehler nach dem Punkt → dieser Versuch zählt als gelöst, mit Zeit und Tipps bis dahin; Verschieben stellt zurück', fakeAsync(() => {
      for (const how of ['giveUp', 'wrong'] as const) {
        TestBed.resetTestingModule();
        record.calls.reset();
        const { c } = failAtThird(how);
        const seconds = c.elapsedSeconds;
        c.solutionReviewGoTo(1);
        expect(c.solvePointRow.candidate).toBe(1);
        c.setSolvePoint(1);
        expect(sent()).toEqual({ moveCount: 1, attempt: { cycle: 2, timeSeconds: seconds, hintsUsed: 2, solved: true, solvedSeconds: jasmine.any(Number), solvedHints: 0 } });
        expect(c.state).toBe('SOLVED');
        expect(c.gaveUp).toBeFalse();
        expect(c.elapsedSeconds).toBeLessThan(seconds);
        expect(info).toHaveBeenCalledWith('woodpecker.solvePoint.countsSolved', jasmine.anything());

        c.setSolvePoint(3);
        expect(sent().attempt).toEqual(jasmine.objectContaining({ solved: true, solvedHints: 1 }));
        c.setSolvePoint(5);   // genau der Zug, an dem der Fehler war
        expect(sent().attempt.solved).toBeFalse();
        expect(c.state).toBe('FAILED');
        expect(c.elapsedSeconds).toBe(seconds);
        c.setSolvePoint(1);
        c.setSolvePoint(null);   // Buch ohne ✔ = ganze Linie
        expect(sent()).toEqual(jasmine.objectContaining({ moveCount: null }));
        expect(c.state).toBe('FAILED');
        expect(record).toHaveBeenCalledTimes(1);
        flush();
      }
    }));

    it('wirkt beim nächsten Lösen wie ein ✔, „ganze Linie“ überstimmt das ✔; im normalen Buch-Löser gilt nichts davon', fakeAsync(() => {
      const { c } = failAtThird();
      c.setSolvePoint(1);
      c.retry();
      play(c, 'c4c3');
      expect(c.restPhase).toBeTrue();
      c.skipRest();
      expect(c.showSolvePoint).toBeTrue();
      expect(c.solvePointRow.move).toBe('1.Qc3+');
      c.puzzle.moveComments = COMMENTS;
      c.setupPuzzle(c.puzzle);
      expect(c.solveEnd).toBe(1);
      c.woodpecker.solvePoint = 11;
      c.setupPuzzle(c.puzzle);
      expect(c.solveEnd).toBeNull();
      c.inWoodpecker = false;
      c.setupPuzzle(c.puzzle);
      expect(c.solveEnd).toBe(7);
      c.ngOnDestroy();
      flush();
    }));

    it('Wiederholung nach der Wertung: umgewertet wird der gewertete Versuch, die Anzeige der Übung bleibt', fakeAsync(() => {
      const { c } = failAtThird();
      c.retry();
      c.giveUp();
      c.clearSolutionPlay();
      c.setSolvePoint(1);
      expect(sent().attempt.solved).toBeTrue();
      expect(c.state).toBe('FAILED');
      flush();
    }));

    it('gelöster Versuch: nur der Punkt wird gespeichert; Blättern stoppt das Auto-Weiter', fakeAsync(() => {
      const { c } = make({ comments: {} });
      play(c, ...TO_MARK, 'f6f7', 'g4g5');
      expect(c.solvedCountdown).toBeGreaterThan(0);
      c.reviewPrev();
      tick(5000);
      expect(next).not.toHaveBeenCalled();
      c.setSolvePoint(3);
      expect(sent()).toEqual({ moveCount: 3, attempt: null });
      expect(info).toHaveBeenCalledWith('woodpecker.solvePoint.saved', jasmine.anything());
      expect(c.state).toBe('SOLVED');
      flush();
    }));

    it('Versuch noch in der Warteschlange: der Punkt geht hinter ihm hinein, die Anzeige stimmt sofort', fakeAsync(() => {
      (Object.getOwnPropertyDescriptor(navigator, 'onLine')!.get as jasmine.Spy).and.returnValue(false);
      const { c } = make({ comments: {} });
      play(c, 'c4c3');
      c.giveUp();
      c.clearSolutionPlay();
      (Object.getOwnPropertyDescriptor(navigator, 'onLine')!.get as jasmine.Spy).and.returnValue(true);
      c.setSolvePoint(1);
      expect(setSolvePoint).not.toHaveBeenCalled();
      expect(enqueueLatest).toHaveBeenCalledOnceWith('PUT', '/api/woodpecker/1/solve-points/289',
        jasmine.objectContaining({ moveCount: 1, attempt: jasmine.objectContaining({ solved: true }) }));
      expect(c.state).toBe('SOLVED');
      flush();
    }));

    it('solvePointAt: nur eigene Züge, der letzte eigene Zug heißt ganze Linie', () => {
      expect([0, 1, 2, 3, 4, 5, 6].map(n => solvePointAt(n, 5, -1))).toEqual([null, 1, null, 3, null, 5, null]);
      expect([1, 2, 3, 4, 5].map(n => solvePointAt(n, 5, 0))).toEqual([null, 2, null, 5, 5]);   // Linie endet mit Gegnerzug
    });

    it('drei Tipps zu einem Zug vor dem Punkt: bleibt nicht gelöst; ohne Zwischenzeit die gespeicherten Werte', () => {
      const a = { puzzleId: 1, cycle: 1, timeSeconds: 50, hintsUsed: 2, completed: 4, splits: { 1: { seconds: 5, hints: 3 } } };
      expect(regradeAttempt(a, 1).solved).toBeFalse();
      expect(regradeAttempt(a, 3)).toEqual({ solved: true, seconds: 50, hints: 2 });
      expect(regradeAttempt(a, 5).solved).toBeFalse();
    });
  });
});

describe('Rest nach dem „✔“: Karte, Brett und Vollbild-Leiste', () => {
  const FEN_START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  beforeEach(() => TestBed.configureTestingModule({ providers: [provideTranslateService({ fallbackLang: 'en' })] }));

  it('Status-Karte: Zeit, „Rest zeigen“ und „Nächstes Puzzle“ statt Aufgeben/Zurücksetzen; passt auf 320 px', () => {
    const f = TestBed.createComponent(PuzzleStatusCardComponent);
    f.componentRef.setInput('mode', 'book');
    f.componentRef.setInput('state', 'THINKING');
    f.componentRef.setInput('elapsedSeconds', 65);
    f.componentRef.setInput('rest', true);
    const el = f.nativeElement as HTMLElement;
    el.style.cssText = 'display:block;width:320px';
    f.detectChanges();
    expect(el.querySelector('.psc-rest-head')?.textContent).toContain('book.rest.solved');
    expect(el.querySelector('.psc-timer')?.textContent).toContain('1:05');
    expect(el.querySelector('app-puzzle-your-turn')).toBeNull();
    expect(el.scrollWidth).toBeLessThanOrEqual(320);
    const out: string[] = [];
    f.componentInstance.skipRestClicked.subscribe(() => out.push('show'));
    f.componentInstance.restNextClicked.subscribe(() => out.push('next'));
    el.querySelectorAll('button').forEach(b => b.click());
    expect(out).toEqual(['show', 'next']);
  });

  it('Brett: mit dem Trainingsmodus enden Feldauswahl und Vorzug, auch wenn weiter gespielt wird', () => {
    const f = TestBed.createComponent(PuzzleBoardComponent);
    for (const [k, v] of Object.entries({ fen: FEN_START, actualFen: FEN_START, visualization: 1, viewOnly: false, premovable: true })) f.componentRef.setInput(k, v);
    f.detectChanges();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const b = f.componentInstance as any;
    b.handleVizTap('e2');
    expect(b.vizSelectedSquare).toBe('e2');
    b.vizPremove = { orig: 'e2', dest: 'e4' };
    f.componentRef.setInput('visualization', 0);
    f.detectChanges();
    expect(b.vizSelectedSquare).toBeNull();
    expect(b.vizFrom).toBeUndefined();
    expect(b.vizPremove).toBeNull();
    expect(b.ground.state.premovable.enabled).toBeTrue();
    f.destroy();
  });

  it('Vollbild-Leiste: nur „Rest überspringen“', () => {
    const f = TestBed.createComponent(BoardFsActionsComponent);
    f.componentRef.setInput('state', 'AWAITING_USER_MOVE');
    f.componentRef.setInput('hasMadeFirstMove', true);
    f.componentRef.setInput('showMouseslip', true);
    f.componentRef.setInput('rest', true);
    f.detectChanges();
    const buttons = (f.nativeElement as HTMLElement).querySelectorAll('button');
    expect(buttons.length).toBe(1);
    expect(buttons[0].getAttribute('aria-label')).toBe('book.rest.skip');
    const skipped = jasmine.createSpy('skip');
    f.componentInstance.skipRestClicked.subscribe(skipped);
    buttons[0].click();
    expect(skipped).toHaveBeenCalled();
  });
});
