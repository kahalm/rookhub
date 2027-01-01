import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { GuessBoardComponent } from './guess-board.component';
import { GuessHistoryMove, GuessSession } from './guess.service';
import { guessHistoryRows, skipReason } from './guess-history.util';
import { AuthService } from '../../core/auth.service';
import { setEinkActive } from '../../core/eink';
import { mountWithComponentStyles, setDarkTheme, textContrast } from '../../testing/contrast';
import { inFrame } from '../../testing/phone-frame';

function session(over: Partial<GuessSession> = {}): GuessSession {
  return {
    id: 3, gameAnalysisId: 1, title: 'A – B', white: 'A', black: 'B',
    guessWhite: true, startPly: 8, status: 'running',
    points: 0, maxPoints: 0, movesPlayed: 0, gameMoveHits: 0, secondsSpent: 0,
    position: { ply: 8, moveNumber: 5, whiteToMove: true, fen: 'fen-8', lastMoveUci: 'e7e5' },
    totalGuesses: 10, startFen: null, history: [], ...over,
  };
}

describe('GuessBoardComponent', () => {
  let http: HttpTestingController;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [GuessBoardComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ id: '3' }) } } },
        // Diese Suite beschreibt den ANGEMELDETEN Fall: ohne den Stub gilt der Nutzer als
        // abgemeldet, und der GuessService greift dann zu `…/anonymous` samt Sitzungskennung
        // (der anonyme Zweig hat eine eigene Suite in guess.service.spec.ts).
        { provide: AuthService, useValue: { isLoggedIn: true } },
      ],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  function load(over: Partial<GuessSession> = {}) {
    const fixture = TestBed.createComponent(GuessBoardComponent);
    fixture.detectChanges();
    http.expectOne(r => r.url === '/api/guess-sessions/3').flush(session(over));
    return fixture;
  }

  // Codereview F4-011: ein Ladefehler (Netz/5xx) ist kein „gibt es nicht" — Meldung + „Erneut versuchen".
  it('Ladefehler: zeigt „Erneut versuchen" statt „gibt es nicht" und lädt neu', () => {
    const fixture = TestBed.createComponent(GuessBoardComponent);
    fixture.detectChanges();
    http.expectOne(r => r.url === '/api/guess-sessions/3').flush(null, { status: 500, statusText: 'Server Error' });
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).not.toContain('guess.notFound');
    expect(el.querySelector('app-load-error')).toBeTruthy();

    (el.querySelector('app-load-error button') as HTMLButtonElement).click();
    http.expectOne(r => r.url === '/api/guess-sessions/3').flush(session());
    fixture.detectChanges();
    expect(el.querySelector('app-load-error')).toBeNull();
    expect(fixture.componentInstance.session).not.toBeNull();
  });

  it('404: bleibt bei „gibt es nicht"', () => {
    const fixture = TestBed.createComponent(GuessBoardComponent);
    fixture.detectChanges();
    http.expectOne(r => r.url === '/api/guess-sessions/3').flush(null, { status: 404, statusText: 'Not Found' });
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.textContent).toContain('guess.notFound');
    expect(el.querySelector('app-load-error')).toBeNull();
  });

  it('zeigt die zu ratende Stellung und hebt den Zug DAVOR hervor', () => {
    const c = load().componentInstance;
    expect(c.boardFen).toBe('fen-8');
    expect(c.lastMove).toEqual(['e7', 'e5']);   // der Gegenzug, nicht der gesuchte
    expect(c.canGuess).toBeTrue();
  });

  // d3-rk-punktepartie-null-von-null: vor dem ersten Zug stand „0 of 0 points“ — Fortschritt über nichts (DESIGN 5.10).
  it('zeigt die Punkte erst, wenn es welche zu holen gab', () => {
    const fixture = load();
    fixture.detectChanges();
    const meta = () => (fixture.nativeElement as HTMLElement).querySelector('.header p.muted')!.textContent!;
    expect(meta()).toContain('guess.playingWhite');
    expect(meta()).not.toContain('guess.score');
    fixture.componentInstance.session = session({ points: 3, maxPoints: 5, movesPlayed: 1 });
    fixture.detectChanges();
    expect(meta()).toContain('guess.score');
  });

  it('schickt den geratenen Zug und uebernimmt die Rueckmeldung', () => {
    const fixture = load();
    const c = fixture.componentInstance;

    c.onMove({ from: 'g1', to: 'f3', san: 'Nf3', fen: 'egal' });
    const req = http.expectOne(r => r.url === '/api/guess-sessions/3/guess');
    expect(req.request.body.uci).toBe('g1f3');
    req.flush({
      grade: 'gameMove', points: 5, playedSan: 'Nf3', gameMoveSan: 'Nf3', gameMoveUci: 'g1f3',
      replySan: 'Nc6', replyUci: 'b8c6', diffCp: 0, evalText: '+0.30',
      session: session({ points: 5, maxPoints: 10, movesPlayed: 1, gameMoveHits: 1,
        position: { ply: 10, moveNumber: 6, whiteToMove: true, fen: 'fen-10', lastMoveUci: 'b8c6' } }),
    });

    expect(c.last!.points).toBe(5);
    expect(c.boardFen).toBe('fen-10');           // Brett steht auf der nächsten Aufgabe
    expect(c.session!.points).toBe(5);
  });

  it('schickt bei einer Umwandlung die Figur mit', () => {
    // Das Brett meldet nur from/to; die Figur steht nur im SAN. Ohne sie ginge „e7e8" zum Server —
    // dort kein legaler Zug, und JEDE Umwandlung waere mit 400 abgeprallt.
    const c = load().componentInstance;
    c.onMove({ from: 'e7', to: 'e8', san: 'e8=Q+', fen: 'egal' });
    expect(http.expectOne(r => r.url === '/api/guess-sessions/3/guess').request.body.uci).toBe('e7e8q');
  });

  it('passen schickt einen leeren Zug (0 Punkte, keine Strafe)', () => {
    const c = load().componentInstance;
    c.skip();
    const req = http.expectOne(r => r.url === '/api/guess-sessions/3/guess');
    expect(req.request.body.uci).toBeNull();
    req.flush({
      grade: null, points: 0, playedSan: null, gameMoveSan: 'Nf3', gameMoveUci: 'g1f3',
      replySan: null, replyUci: null, diffCp: null, evalText: null,
      session: session({ movesPlayed: 1 }),
    });
    expect(c.last!.grade).toBeNull();
  });

  it('holt am Ende den Rueckblick und sperrt das Brett', () => {
    const fixture = load();
    const c = fixture.componentInstance;

    c.skip();
    http.expectOne(r => r.url === '/api/guess-sessions/3/guess').flush({
      grade: 'gameMove', points: 5, playedSan: 'Nf3', gameMoveSan: 'Nf3', gameMoveUci: 'g1f3',
      replySan: null, replyUci: null, diffCp: 0, evalText: null,
      session: session({ status: 'done', position: null, points: 5, maxPoints: 10, movesPlayed: 1 }),
    });
    http.expectOne(r => r.url === '/api/guess-sessions/3/review').flush([
      { ply: 8, moveNumber: 5, white: true, gameSan: 'Nf3', playedSan: 'Nf3', grade: 'gameMove', points: 5,
        diffCp: 0, secondsSpent: 9, bestSan: 'Nf3', bestEval: '+0.30', gameEval: '+0.30' },
    ]);

    expect(c.review.length).toBe(1);
    expect(c.canGuess).toBeFalse();   // beendet → keine Eingabe mehr
  });

  // Codereview W3 F4-004: der Rueckblick kam nur im Antwortpfad des Schlusszugs. Wer den beendeten
  // Lauf spaeter aus „Deine Durchlaeufe" oeffnete, sah nur noch die Punktekarte.
  it('holt beim Oeffnen eines beendeten Laufs den Rueckblick', () => {
    const fixture = load({ status: 'done', position: null, points: 5, maxPoints: 10, movesPlayed: 1 });
    const c = fixture.componentInstance;
    http.expectOne(r => r.url === '/api/guess-sessions/3/review').flush([
      { ply: 8, moveNumber: 5, white: true, gameSan: 'Nf3', playedSan: 'Nc3', grade: 'similar', points: 3,
        diffCp: -20, secondsSpent: 9, bestSan: 'Nf3', bestEval: '+0.30', gameEval: '+0.30' },
    ]);
    fixture.detectChanges();

    expect(c.review.length).toBe(1);
    expect((fixture.nativeElement as HTMLElement).querySelectorAll('.rev-row').length).toBe(1);
  });

  const doneHistory = [
    { ply: 0, moveNumber: 1, white: true, san: 'e4', uci: 'e2e4', fen: 'fen-1' },
    { ply: 1, moveNumber: 1, white: false, san: 'e5', uci: 'e7e5', fen: 'fen-end' },
  ] as GuessHistoryMove[];

  it('beendeter Lauf: das Brett zeigt die Schlussstellung samt letztem Zug', () => {
    const fixture = load({ status: 'done', position: null, history: doneHistory, movesPlayed: 1 });
    http.expectOne(r => r.url === '/api/guess-sessions/3/review').flush([]);
    expect(fixture.componentInstance.boardFen).toBe('fen-end');
    expect(fixture.componentInstance.lastMove).toEqual(['e7', 'e5']);
    expect(fixture.componentInstance.hasBoard).toBeTrue();
  });

  // Nach dem Schlusszug steht der eigene Zug auf dem Brett, der Verlauf reicht bis zum Ende der Partie.
  describe('Blättern direkt nach dem Schlusszug', () => {
    const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    const full = [
      { ply: 0, moveNumber: 1, white: true, san: 'e4', uci: 'e2e4', fen: 'fen-0' },
      { ply: 1, moveNumber: 1, white: false, san: 'e5', uci: 'e7e5', fen: 'fen-1' },
      { ply: 2, moveNumber: 2, white: true, san: 'Nf3', uci: 'g1f3', fen: 'fen-2' },
      { ply: 3, moveNumber: 2, white: false, san: 'Nc6', uci: 'b8c6', fen: 'fen-3' },
    ] as GuessHistoryMove[];

    function finish(from: string, to: string, history: GuessHistoryMove[]) {
      const fixture = load({ position: { ply: 2, moveNumber: 2, whiteToMove: true, fen: START } as GuessSession['position'] });
      const c = fixture.componentInstance;
      c.onMove({ from, to, san: 'N', fen: 'egal' });
      http.expectOne(r => r.url === '/api/guess-sessions/3/guess').flush({
        grade: 'similar', points: 1, playedSan: 'N', gameMoveSan: 'Nf3', gameMoveUci: 'g1f3', replySan: null, replyUci: null,
        diffCp: 0, evalText: null, session: session({ status: 'done', position: null, movesPlayed: 1, history }),
      });
      http.expectOne(r => r.url === '/api/guess-sessions/3/review').flush([]);
      return c;
    }

    it('zurück führt vor den letzten Rateversuch, vor und „Ende“ zur Schlussstellung', () => {
      const c = finish('b1', 'c3', full);
      expect(c.viewLastMove).withContext('eigener Zug').toEqual(['b1', 'c3']);
      expect(c.atTask).withContext('dahinter geht die Partie weiter').toBeFalse();
      c.step(-1);
      expect(c.viewFen).toBe('fen-1');
      c.step(1);
      expect(c.viewFen).toBe('fen-2');
      c.step(1);
      expect(c.viewFen).toBe('fen-3');
      expect(c.viewLastMove).toEqual(['b8', 'c6']);
      expect(c.atTask).toBeTrue();
      c.step(-1);
      c.onKey(new KeyboardEvent('keydown', { key: 'End' }));
      expect(c.viewFen).toBe('fen-3');
    });

    it('abweichender Zug am letzten Halbzug: „vor“ zeigt den Partiezug', () => {
      const c = finish('b1', 'c3', full.slice(0, 3));
      expect(c.atTask).toBeFalse();
      c.step(1);
      expect(c.viewFen).toBe('fen-2');
      expect(c.atTask).toBeTrue();
    });

    it('Partiezug am letzten Halbzug: das Brett steht schon am Ende', () => {
      expect(finish('g1', 'f3', full.slice(0, 3)).atTask).toBeTrue();
    });
  });

  it('beendeter Lauf ohne gewerteten Zug: öffnet auf der Schlussstellung, nicht auf der Grundstellung', () => {
    const fixture = load({ status: 'done', position: null, history: doneHistory, movesPlayed: 0 });
    http.expectOne(r => r.url === '/api/guess-sessions/3/review').flush([]);
    expect(fixture.componentInstance.viewFen).toBe('fen-end');
    expect(fixture.componentInstance.atTask).toBeTrue();
  });

  it('beendeter Lauf ohne Verlauf (gelöschte Partie): kein Brett statt der Grundstellung', () => {
    const fixture = load({ status: 'done', position: null, movesPlayed: 1 });
    http.expectOne(r => r.url === '/api/guess-sessions/3/review').flush([]);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('app-chess-board')).toBeNull();
    expect(el.querySelector('.done')).not.toBeNull();
  });

  it('Zurück-Pfeil vorn im Kopf, vor dem Titel; am Handy bleiben Pfeil, Titel und Zahnrad in einer Zeile', () => {
    const fixture = load({ title: 'Langername, Vorname – Nochlängername, Vorname' });
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const back = el.querySelector('.header > a.back')!;
    expect(el.querySelector('.header')!.firstElementChild).toBe(back);
    expect(back.getAttribute('href')).toBe('/guess');
    expect(back.getAttribute('aria-label')).toBe('guess.back');
    expect(back.textContent).toContain('arrow_back');
    expect(el.querySelectorAll('.header a').length).toBe(1);
    inFrame(el, 390, root => {
      const [b, t, m, h] = ['.back', '.head-main', '.head-actions', '.header'].map(s => root.querySelector(s)!.getBoundingClientRect());
      expect(b.right).toBeLessThanOrEqual(t.left);
      expect(t.right).toBeLessThanOrEqual(m.left);
      expect(m.top).toBeLessThan(b.bottom);
      expect(m.right).toBeLessThanOrEqual(h.right + 0.5);
    });
  });

  it('1366 × 768: die Seitenspalte reicht bis zur Kante des Kopfs, 1920 × 1080: ohne das Brett zu verkleinern; 480 × 640: das Brett steht mittig', () => {
    const fixture = load();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    inFrame(el, 1366, root => {
      const [side, head, board] = ['.side-col', '.header', '.board-col'].map(s => root.querySelector(s)!.getBoundingClientRect());
      expect(side.top).toBe(board.top);
      expect(Math.abs(side.right - head.right)).toBeLessThanOrEqual(1);
    }, 768);
    inFrame(el, 1920, root => {
      const [side, head, board] = ['.side-col', '.header', '.board-col'].map(s => root.querySelector(s)!.getBoundingClientRect());
      expect(board.width).toBeGreaterThanOrEqual(640);
      expect(side.width).toBeCloseTo(560, 0);
      expect(Math.abs(side.right - head.right)).toBeLessThanOrEqual(1);
    }, 1080);
    inFrame(el, 480, root => {
      const [board, body] = ['.board-col', '.body'].map(s => root.querySelector(s)!.getBoundingClientRect());
      expect(board.width).toBeLessThan(body.width - 20);
      expect(Math.abs((board.left + board.right) - (body.left + body.right))).toBeLessThanOrEqual(2);
    }, 640);
  });

  it('Rückblick: das Info-Symbol macht seine Zeile nicht höher und steht auf ihrer Mitte', () => {
    const fixture = load({ status: 'done', position: null, movesPlayed: 2 });
    const row = { white: true, gameSan: 'Re1', playedSan: 'd3', points: 1, grade: 'similar' };
    http.expectOne(r => r.url === '/api/guess-sessions/3/review').flush([
      { ...row, ply: 8, moveNumber: 5, bestSan: 'Bc4' }, { ...row, ply: 10, moveNumber: 6, bestSan: null }]);
    fixture.detectChanges();
    const rows = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('.rev-row'));
    const hint = rows[0].querySelector('app-help-hint')!.getBoundingClientRect();
    expect(rows[1].querySelector('app-help-hint')).toBeNull();
    const [a, b] = rows.map(r => r.getBoundingClientRect());
    expect(Math.abs(a.height - b.height)).toBeLessThanOrEqual(1);
    expect(Math.abs((hint.top + hint.bottom) - (a.top + a.bottom)) / 2).toBeLessThanOrEqual(1);
  });

  it('E-Ink: Unterzeile und Zugnummern mindestens 7:1', () => {
    const clean = mountWithComponentStyles(GuessBoardComponent,
      '<p class="muted small probe">Du spielst Weiß</p><div class="rev-row"><span class="no probe">5.</span></div>');
    setEinkActive(true);
    try {
      document.querySelectorAll('.probe').forEach(e => expect(textContrast(e)).withContext(e.className).toBeGreaterThanOrEqual(7));
    } finally { setEinkActive(false); clean(); }
  });

  it('Rückblick: Spaltenköpfe Zug, Partie, Du, Punkte über denselben Spalten wie die Zeilen', () => {
    const fixture = load({ status: 'done', position: null, movesPlayed: 1 });
    http.expectOne(r => r.url === '/api/guess-sessions/3/review').flush([
      { ply: 8, moveNumber: 5, white: true, gameSan: 'Re1', playedSan: 'd3', points: 1, grade: 'similar' }]);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const head = el.querySelector('.review[role=table] .rev-head')!, row = el.querySelector('.rev-row')!;
    expect(Array.from(head.querySelectorAll('[role=columnheader]')).map(x => x.textContent!.trim()))
      .toEqual(['guess.reviewCol.move', 'guess.reviewCol.game', 'guess.reviewCol.you', 'guess.reviewCol.points']);
    expect(row.children.length).toBe(head.children.length);
    expect(getComputedStyle(row).gridTemplateColumns).toBe(getComputedStyle(head).gridTemplateColumns);
  });

  it('Punkte eines gleichwertigen Zugs: mindestens 4,5:1 auf der Karte, hell und dunkel', () => {
    const was = setDarkTheme(false);
    const clean = mountWithComponentStyles(GuessBoardComponent,
      '<div class="rev-row g-similar"><span class="pts probe">+1</span></div>', 'var(--mat-sys-surface-container-low)');
    try {
      for (const dark of [false, true]) {
        setDarkTheme(dark);
        expect(textContrast(document.querySelector('.pts.probe')!)).withContext(dark ? 'dunkel' : 'hell').toBeGreaterThanOrEqual(4.5);
      }
    } finally { clean(); setDarkTheme(was); }
  });

  it('holt fuer einen laufenden Lauf keinen Rueckblick', () => {
    load();
    http.expectNone(r => r.url === '/api/guess-sessions/3/review');
  });

  it('meldet einen Fehler beim Werten sichtbar', () => {
    const c = load().componentInstance;
    c.onMove({ from: 'g1', to: 'f3', san: 'Nf3', fen: 'egal' });
    http.expectOne(r => r.url === '/api/guess-sessions/3/guess')
      .flush({ message: 'Dieser Zug ist in der Stellung nicht möglich.' }, { status: 400, statusText: 'Bad Request' });

    // Der Nutzer hat gerade gezogen — kein stiller Fehlschlag, und das Brett bleibt bedienbar.
    expect(c.busy).toBeFalse();
    expect(c.canGuess).toBeTrue();
    expect(c.boardFen).withContext('nicht gewerteter Zug bleibt nicht stehen').toBe('fen-8');
  });
});

/**
 * Ein Zug, der NICHT der Partiezug war, bleibt auf dem Brett stehen; darunter steht, was die Partie
 * gespielt hat, und erst „Weiter" holt die naechste Aufgabe. Der Abstand zum Partiezug wird nur bei
 * einem SCHLECHTEN Zug genannt — bei gleichwertig/besser genuegt der Partiezug selbst.
 */
describe('GuessBoardComponent Zug stehen lassen', () => {
  const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const FEN8 = 'rn1qkbnr/ppp2ppp/3p4/4P3/4P3/5b2/PPP2PPP/RNBQKB1R w KQkq - 0 5';
  // Wie der Server es liefert: je Zug die Stellung DANACH — die des letzten ist die Aufgabe selbst
  // (im Backend als `dto.Position.Fen == dto.Intro[^1].Fen` festgenagelt).
  const HISTORY: GuessHistoryMove[] = [
    { ply: 6, moveNumber: 4, white: true, san: 'dxe5', uci: 'd4e5', fen: 'nach-dxe5' },
    { ply: 7, moveNumber: 4, white: false, san: 'Bxf3', uci: 'g4f3', fen: FEN8 },
  ];
  const FEN9 = 'rn1qkbnr/ppp2ppp/3p4/4P3/4P3/5Q2/PPP2PPP/RNB1KB1R b KQkq - 0 5';   // nach 5.Qxf3
  const FEN10 = 'rn1qkbnr/ppp2ppp/8/4p3/4P3/5Q2/PPP2PPP/RNB1KB1R w KQkq - 0 6';   // nach 5...dxe5
  /** Der Verlauf, den der Server NACH dem Rateversuch liefert: die eben gespielten Halbzuege
   *  stehen mit drin — daraus baut das Brett seine Schrittfolge. */
  const PLAYED: GuessHistoryMove[] = [
    { ply: 8, moveNumber: 5, white: true, san: 'Qxf3', uci: 'd1f3', fen: FEN9 },
    { ply: 9, moveNumber: 5, white: false, san: 'dxe5', uci: 'd6e5', fen: FEN10 },
  ];
  let http: HttpTestingController;

  function base(over: Partial<GuessSession> = {}): GuessSession {
    return {
      id: 3, gameAnalysisId: 1, title: 'A - B', white: 'A', black: 'B',
      guessWhite: true, startPly: 8, status: 'running',
      points: 0, maxPoints: 0, movesPlayed: 0, gameMoveHits: 0, secondsSpent: 0,
      position: { ply: 8, moveNumber: 5, whiteToMove: true, fen: FEN8, lastMoveUci: 'c8g4' },
      totalGuesses: 10, startFen: START, history: HISTORY, ...over,
    };
  }
  const nextSession = base({
    points: 0, maxPoints: 10, movesPlayed: 1,
    position: { ply: 10, moveNumber: 6, whiteToMove: true, fen: FEN10, lastMoveUci: 'd6e5' },
    history: [...HISTORY, ...PLAYED],
  });

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [GuessBoardComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ id: '3' }) } } },
        { provide: AuthService, useValue: { isLoggedIn: true } },   // angemeldeter Fall, siehe oben
      ],
    }).compileComponents();
    http = TestBed.inject(HttpTestingController);
    localStorage.removeItem('rookhub_guess_comment_lang');
  });
  afterEach(() => http.verify());

  /** Laedt und geht auf die Aufgabe — beim Oeffnen steht das Brett jetzt auf der Grundstellung. */
  function load(over: Partial<GuessSession> = {}) {
    const c = loadAtStart(over);
    c.browse(null);
    return c;
  }

  function loadAtStart(over: Partial<GuessSession> = {}) {
    const fixture = TestBed.createComponent(GuessBoardComponent);
    fixture.detectChanges();
    http.expectOne(r => r.url === '/api/guess-sessions/3').flush(base(over));
    return fixture.componentInstance;
  }

  /** Ein Tastendruck, wie er vom Fenster kommt (das Ziel ist dann der Rumpf der Seite). */
  function key(c: any, k: string) {
    const e = new KeyboardEvent('keydown', { key: k });
    Object.defineProperty(e, 'target', { value: document.body });
    c.onKey(e);
  }

  function guess(c: any, from: string, to: string, san: string, res: Partial<any>) {
    c.onMove({ from, to, san, fen: 'egal' });
    http.expectOne(r => r.url === '/api/guess-sessions/3/guess').flush({
      grade: 'worse', points: 0, playedSan: san, gameMoveSan: 'Qxf3', gameMoveUci: 'd1f3',
      replySan: 'dxe5', replyUci: 'd6e5', diffCp: -120, evalText: '+1.83',
      session: nextSession, ...res,
    });
  }

  it('anderer Zug: bleibt stehen, naechste Aufgabe wartet hinter Weiter', fakeAsync(() => {
    const c = load();
    guess(c, 'f1', 'c4', 'Bc4', {});

    expect(c.holding).withContext('haelt').toBeTrue();
    expect(c.canGuess).withContext('kein zweiter Zug, solange gehalten').toBeFalse();
    // Brett zeigt MEINEN Zug: Laeufer auf c4, f1 leer — NICHT die naechste Aufgabe.
    expect(c.boardFen).toContain('2B1P3');
    expect(c.boardFen).not.toBe(FEN10);
    expect(c.lastMove).toEqual(['f1', 'c4']);

    // „Weiter" zeigt zuerst den PARTIEZUG — das ist die Korrektur, die man sehen will — und
    // erst nach der Pause die Antwort des Gegners (= die naechste Aufgabe). Beides im selben
    // Bild waere zwei Halbzuege auf einmal, und man saehe nie, was gespielt wurde.
    c.continueGame();
    expect(c.holding).toBeFalse();
    expect(c.boardFen).withContext('erst der Partiezug Qxf3').toBe(FEN9);
    expect(c.lastMove).toEqual(['d1', 'f3']);
    expect(c.canGuess).withContext('waehrend der Schrittfolge gesperrt').toBeFalse();

    tick(1000);
    expect(c.boardFen).withContext('dann die Antwort').toBe(FEN10);
    tick(500);
    expect(c.canGuess).withContext('jetzt ist wieder der Nutzer dran').toBeTrue();
  }));

  it('Partiezug: der eigene Zug steht, die Antwort kommt erst nach der Pause', fakeAsync(() => {
    const c = load();
    guess(c, 'd1', 'f3', 'Qxf3', { grade: 'gameMove', points: 5, playedSan: 'Qxf3', diffCp: 0 });
    expect(c.holding).toBeFalse();
    expect(c.boardFen).withContext('noch ohne die Antwort dxe5').toBe(FEN9);
    expect(c.lastMove).toEqual(['d1', 'f3']);

    tick(1000);
    expect(c.boardFen).toBe(FEN10);
    tick(500);
  }));

  it('Passen: erst der Partiezug, dann die Antwort', fakeAsync(() => {
    const c = load();
    c.skip();
    http.expectOne(r => r.url === '/api/guess-sessions/3/guess').flush({
      grade: null, points: 0, playedSan: null, gameMoveSan: 'Qxf3', gameMoveUci: 'd1f3',
      replySan: 'dxe5', replyUci: 'd6e5', diffCp: null, evalText: null, session: nextSession,
    });
    expect(c.holding).toBeFalse();
    expect(c.boardFen).withContext('der Partiezug steht zuerst').toBe(FEN9);
    expect(c.lastMove).toEqual(['d1', 'f3']);

    tick(1000);
    expect(c.boardFen).toBe(FEN10);
    tick(500);
  }));

  /** Ohne dazugekommene Halbzuege gibt es nichts abzuspielen — dann sofort die naechste Aufgabe. */
  it('ohne neue Halbzuege geht es ohne Pause weiter', () => {
    const c = load();
    c.skip();
    http.expectOne(r => r.url === '/api/guess-sessions/3/guess').flush({
      grade: null, points: 0, playedSan: null, gameMoveSan: 'Qxf3', gameMoveUci: 'd1f3',
      replySan: null, replyUci: null, diffCp: null, evalText: null,
      session: base({ points: 0, maxPoints: 10, movesPlayed: 1, history: HISTORY,
                      position: { ply: 10, moveNumber: 6, whiteToMove: true, fen: FEN10, lastMoveUci: 'd6e5' } }),
    });
    expect(c.boardFen).toBe(FEN10);
  });

  it('Abstand nur bei schlecht und bei deutlich besser', () => {
    const c1 = load();
    guess(c1, 'f1', 'c4', 'Bc4', { grade: 'muchWorse', points: -2, diffCp: -240 });
    expect(c1.showsDelta).toBeTrue();
    expect(c1.evalDelta).toBe('-2.40');

    // Deutlich besser: die Zahl sagt, wie viel man gefunden hat — mit Vorzeichen.
    const c2 = load();
    guess(c2, 'f1', 'c4', 'Bc4', { grade: 'clearlyBetter', points: 10, diffCp: 60 });
    expect(c2.showsDelta).toBeTrue();
    expect(c2.evalDelta).toBe('+0.60');

    // Dazwischen sagt die Zahl nichts, was die Stufe nicht schon sagt.
    const c3 = load();
    guess(c3, 'f1', 'c4', 'Bc4', { grade: 'similar', points: 2, diffCp: -5 });
    expect(c3.showsDelta).toBeFalse();
    expect(c3.evalDelta).toBeNull();

    const c4 = load();
    guess(c4, 'f1', 'c4', 'Bc4', { grade: 'better', points: 8, diffCp: 15 });
    expect(c4.evalDelta).withContext('knapp besser: nur der Partiezug').toBeNull();
  });

  it('die Eroeffnung laesst sich durchklicken, das Brett bleibt dabei gesperrt', () => {
    const c = load();
    expect(c.viewFen).withContext('zeigt zunaechst die Aufgabe').toBe(FEN8);
    expect(c.canGuess).toBeTrue();

    c.browse(0);                                  // 4.dxe5 anschauen — eine Stellung VOR der Aufgabe
    expect(c.viewFen).toBe('nach-dxe5');
    expect(c.viewLastMove).toEqual(['d4', 'e5']);
    expect(c.canGuess).withContext('kein Raten in einer alten Stellung').toBeFalse();

    c.browse(-1);                                 // Grundstellung
    expect(c.viewFen).toBe(START);
    expect(c.viewLastMove).withContext('davor wurde nichts gezogen').toBeUndefined();

    c.browse(null);                               // zurueck zur Aufgabe
    expect(c.browsing).toBeFalse();
    expect(c.viewFen).toBe(FEN8);
    expect(c.canGuess).toBeTrue();
  });

  it('waehrend des Durchklickens wird kein Zug angenommen', fakeAsync(() => {
    // Sonst wuerde ein Zug in einer ALTEN Stellung als Rateversuch fuer die aktuelle Aufgabe gewertet.
    const c = load();
    c.browse(0);
    c.onMove({ from: 'd1', to: 'f3', san: 'Qxf3', fen: 'egal' });
    http.expectNone('/api/guess-sessions/3/guess');

    c.skip();                                   // auch Passen muss waehrenddessen wirkungslos sein
    http.expectNone('/api/guess-sessions/3/guess');

    c.browse(null);
    guess(c, 'd1', 'f3', 'Qxf3', { grade: 'gameMove', points: 5, playedSan: 'Qxf3', diffCp: 0 });
    tick(1000);                                 // erst der Partiezug, dann die Antwort
    expect(c.browsing).withContext('nach dem Zug steht die naechste Aufgabe').toBeFalse();
    expect(c.viewFen).toBe(FEN10);
  }));

  it('startet bei Zug 1, nicht bei der ersten Aufgabe', () => {
    const c = loadAtStart();
    expect(c.browseIndex).withContext('Grundstellung').toBe(-1);
    expect(c.viewFen).toBe(START);
    expect(c.canGuess).withContext('erst durchklicken').toBeFalse();

    c.browse(0);                                   // 4.dxe5 — noch nicht die Aufgabe
    expect(c.canGuess).toBeFalse();

    c.browse(HISTORY.length - 1);                    // letzter Eroeffnungszug = die Aufgabe
    expect(c.viewFen).withContext('das ist die Aufgabenstellung').toBe(FEN8);
    expect(c.browsing).toBeFalse();
    expect(c.canGuess).withContext('ab hier darf gezogen werden').toBeTrue();
  });

  it('der letzte Zug bleibt auf dem Brett stehen', () => {
    // Ohne naechste Aufgabe fasste `apply` das Brett gar nicht an — die Figur sprang zurueck und
    // das Brett zeigte die Stellung VOR dem Schlusszug.
    const c = load();
    c.onMove({ from: 'd1', to: 'f3', san: 'Qxf3', fen: 'egal' });
    http.expectOne(r => r.url === '/api/guess-sessions/3/guess').flush({
      grade: 'onlyMove', points: 8, playedSan: 'Qxf3', gameMoveSan: 'Qxf3', gameMoveUci: 'd1f3',
      replySan: null, replyUci: null, diffCp: 0, evalText: null,
      session: base({ status: 'done', position: null, points: 8, maxPoints: 10, movesPlayed: 1 }),
    });
    http.expectOne(r => r.url === '/api/guess-sessions/3/review').flush([]);

    expect(c.session!.status).toBe('done');
    expect(c.boardFen).withContext('Dame steht auf f3').toContain('5Q2');
    expect(c.boardFen).not.toBe(FEN8);
    expect(c.lastMove).toEqual(['d1', 'f3']);
    expect(c.canGuess).toBeFalse();
  });

  it('das Info-Zeichen erscheint nur, wo es etwas Besseres gab', () => {
    const c = load();
    const row = (over: any) => ({
      ply: 8, moveNumber: 5, white: true, gameSan: 'Qxf3', playedSan: 'Qxf3', grade: 'gameMove',
      points: 5, diffCp: 0, secondsSpent: 9, bestSan: 'Qxf3', bestEval: '+1.75', gameEval: '+1.75', ...over,
    });

    expect(c.hasBetter(row({}))).withContext('Partiezug war der beste').toBeFalse();
    expect(c.hasBetter(row({ bestSan: 'Bc4' }))).toBeTrue();
    expect(c.hasBetter(row({ bestSan: null }))).withContext('keine Kandidatenliste').toBeFalse();

    // Eigener Zug abweichend -> beide Zeilen; eigener Zug = Partiezug -> nur der beste.
    const both = c.infoText(row({ bestSan: 'Bc4', bestEval: '+2.40', playedSan: 'Nc3' }));
    expect(both).toContain('guess.info.gameMove');
    expect(both).toContain('guess.info.bestMove');

    const only = c.infoText(row({ bestSan: 'Bc4', bestEval: '+2.40' }));
    expect(only).not.toContain('guess.info.gameMove');
    expect(only).toContain('guess.info.bestMove');

    // Figurenbuchstaben der Oberflächensprache (DESIGN 5.14)
    const tr = TestBed.inject(TranslateService);
    tr.setTranslation('de', { guess: { info: { gameMove: 'Partie {{move}}', bestMove: 'Bester {{move}}' } } });
    tr.use('de');
    const de = c.infoText(row({ bestSan: 'Bc4', playedSan: 'Nc3' }));
    expect(de).toContain('Partie Dxf3');
    expect(de).toContain('Bester Lc4');
  });

  it('der eigene Zug steht sofort, nicht erst mit der Antwort', () => {
    // Sonst setzt das Sperren des Bretts (busy) es kurz auf die alte Stellung zurueck und die
    // Figur zuckt: hin, zurueck, wieder hin.
    const c = load();
    c.onMove({ from: 'f1', to: 'c4', san: 'Bc4', fen: 'egal' });
    expect(c.boardFen).withContext('Laeufer schon auf c4').toContain('2B1P3');
    expect(c.lastMove).toEqual(['f1', 'c4']);
    http.expectOne(r => r.url === '/api/guess-sessions/3/guess').flush({
      grade: 'worse', points: 0, playedSan: 'Bc4', gameMoveSan: 'Qxf3', gameMoveUci: 'd1f3',
      replySan: 'dxe5', replyUci: 'd6e5', diffCp: -120, evalText: '+1.83', session: nextSession,
    });
    expect(c.holding).toBeTrue();
    expect(c.boardFen).withContext('bleibt dort stehen').toContain('2B1P3');
  });

  // UI-Sweep 2026-10-11 (r2-rg-guess-start): beim Durchsehen kein „am Zug", sondern Hinweis + Knopf zur Aufgabe.
  it('zeigt beim Durchsehen der Eroeffnung den Weg zur Aufgabe statt „am Zug"', () => {
    const fixture = TestBed.createComponent(GuessBoardComponent);
    fixture.detectChanges();
    http.expectOne(r => r.url === '/api/guess-sessions/3').flush(base());
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('.browse-actions')).withContext('Hinweis beim Durchsehen').not.toBeNull();
    expect(fixture.componentInstance.preMoves).toBe(4);           // Aufgabe bei Zug 5
    expect(el.querySelector('.actions:not(.browse-actions)')).withContext('kein „am Zug"/Passen').toBeNull();
    expect(el.querySelectorAll('.onav button[mat-stroked-button]').length)
      .withContext('kein zweites „Zur Aufgabe" in der Navigationszeile').toBe(0);
    expect(el.querySelectorAll('.to-task').length).withContext('genau ein Knopf zur Aufgabe').toBe(1);

    (el.querySelector('.to-task') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(fixture.componentInstance.browseIndex).toBeNull();
    expect(el.querySelector('.browse-actions')).toBeNull();
    expect(el.querySelector('.actions')).withContext('jetzt die Aufgabe').not.toBeNull();
  });

  it('die Pfeile fuehren nie ueber die Aufgabe hinaus', () => {
    // Der Verlauf endet beim Zug VOR der Aufgabe — ein Schritt weiter waere die Loesung.
    const c = loadAtStart();
    for (let i = 0; i < 10; i++) c.step(1);
    expect(c.atTask).toBeTrue();
    expect(c.viewFen).withContext('die Aufgabe, nicht die Stellung danach').toBe(FEN8);
    expect(c.browseIndex === null || c.browseIndex === HISTORY.length - 1).toBeTrue();
  });

  it('vor und zurueck blaettern durch den Verlauf', () => {
    const c = loadAtStart();
    expect(c.atStart).toBeTrue();
    expect(c.atTask).toBeFalse();

    c.step(1);
    expect(c.browseIndex).toBe(0);
    c.step(1);
    // Am Ende des Verlaufs steht die Aufgabe — dafuer ist `null` die kanonische Form.
    expect(c.browseIndex).toBeNull();
    expect(c.atTask).toBeTrue();

    c.step(-1);
    expect(c.browseIndex).toBe(0);
    c.step(-5);
    expect(c.browseIndex).withContext('nicht vor die Grundstellung').toBe(-1);
  });

  it('die Zugliste steht untereinander, je Zeile Weiss und Schwarz', () => {
    const c = loadAtStart();
    expect(guessHistoryRows(c.session!.history).length).toBe(1);              // 4.dxe5 Bxf3 = eine Zeile
    expect(guessHistoryRows(c.session!.history)[0].no).toBe(4);
    expect(guessHistoryRows(c.session!.history)[0].w).toBe('dxe5');
    expect(guessHistoryRows(c.session!.history)[0].b).toBe('Bxf3');
    expect(guessHistoryRows(c.session!.history)[0].wIdx).toBe(0);
    expect(guessHistoryRows(c.session!.history)[0].bIdx).toBe(1);
  });

  /**
   * Die Kommentare einer Meisterpartie sind der Grund, sie zu spielen — in der Zugliste muessen die
   * kommentierten Zuege deshalb erkennbar und wieder anklickbar sein.
   */
  it('markiert kommentierte Zuege und zeigt den Kommentar beim Anklicken', () => {
    const c = load({
      history: [
        { ...HISTORY[0], comment: 'der Schluesselzug' },
        { ...HISTORY[1] },
      ],
    });

    const rows = guessHistoryRows(c.session!.history);
    expect(rows[0].wNoted).withContext('4.dxe5 ist kommentiert').toBeTrue();
    expect(rows[0].bNoted).withContext('4...Bxf3 nicht').toBeFalse();

    // Auf der Aufgabe selbst gibt es nichts zu zeigen — dort waere ein Kommentar die Loesung.
    c.browse(null);
    expect(c.browsedComment).toBeNull();

    c.browse(0);
    expect(c.browsedComment).toEqual({ move: '4.dxe5', text: 'der Schluesselzug', language: undefined });

    c.browse(1);
    expect(c.browsedComment).withContext('dieser Zug hat keinen').toBeNull();
  });

  /**
   * Ein Kommentar am eben gespielten Partiezug ist der Grund, die Partie zu spielen — da darf das
   * Brett nicht nach einer Sekunde weiterspringen. Es haelt an, zeigt den Text, und erst „Weiter"
   * spielt die Antwort des Gegners.
   */
  it('haelt am kommentierten Partiezug an, statt weiterzuspringen', fakeAsync(() => {
    const c = load();
    const withNote = {
      ...nextSession,
      history: [...HISTORY,
        { ...PLAYED[0], comment: 'der entscheidende Zug' },
        PLAYED[1]],
    };
    guess(c, 'd1', 'f3', 'Qxf3', { grade: 'gameMove', points: 5, playedSan: 'Qxf3', diffCp: 0,
                                   session: withNote });

    expect(c.holding).withContext('haelt am Kommentar').toBeTrue();
    expect(c.holdingNote).toBeTrue();
    expect(c.browsedComment).toEqual({ move: '5.Qxf3', text: 'der entscheidende Zug' });

    tick(2000);                                  // keine Zeitschranke raeumt das weg
    expect(c.holding).withContext('immer noch da').toBeTrue();
    expect(c.boardFen).withContext('der Partiezug steht').toBe(FEN9);

    c.continueGame();
    expect(c.holdingNote).toBeFalse();
    expect(c.boardFen).withContext('jetzt die Antwort — und die ist schon die Aufgabe').toBe(FEN10);
    expect(c.canGuess).toBeTrue();
  }));

  /** Der Kommentar zur ANTWORT des Gegners blockiert nicht — er steht bei der neuen Aufgabe. */
  it('zeigt den Kommentar zur Antwort bei der naechsten Aufgabe', fakeAsync(() => {
    const c = load();
    const withReplyNote = {
      ...nextSession,
      history: [...HISTORY,
        { ply: 8, moveNumber: 5, white: true, san: 'Qxf3', uci: 'd1f3', fen: 'nach-Qxf3' },
        { ply: 9, moveNumber: 5, white: false, san: 'dxe5', uci: 'd6e5', fen: FEN10,
          comment: 'und jetzt steht Schwarz besser' }],
    };
    guess(c, 'd1', 'f3', 'Qxf3', { grade: 'gameMove', points: 5, playedSan: 'Qxf3', diffCp: 0,
                                   session: withReplyNote });
    expect(c.holdingNote).withContext('kein Halt, der Zug selbst ist unkommentiert').toBeFalse();

    tick(1000);
    expect(c.boardFen).toBe(FEN10);
    expect(c.browsedComment).toEqual({ move: '5…dxe5', text: 'und jetzt steht Schwarz besser' });
    // Beim LETZTEN Schritt steht die naechste Aufgabe schon auf dem Brett — dort waere „Weiter"
    // ein Klick, der nichts tut. Der Kommentar bleibt stehen, der Nutzer zieht.
    expect(c.holdingNote).withContext('kein Halt am letzten Schritt').toBeFalse();
    expect(c.canGuess).withContext('sofort wieder am Zug').toBeTrue();
  }));

  /**
   * Wird eine Stellung uebersprungen (die Engine fuehrt den Partiezug nicht unter ihren
   * Kandidaten), kommen MEHR als zwei Halbzuege dazu. Frueher sprang das Brett in einem Satz
   * darueber — gemeldet als „nach Bxe7 spielt er sofort 3 Zuege". Jetzt laeuft jeder einzeln.
   */
  it('spielt uebersprungene Zuege einzeln ab und markiert sie', fakeAsync(() => {
    const FEN11 = 'rn1qkbnr/ppp2ppp/8/4p3/4P3/5Q2/PPP2PPP/RNB1KB1R b KQkq - 1 6';
    const FEN12 = 'rn1qkb1r/ppp2ppp/5n2/4p3/4P3/5Q2/PPP2PPP/RNB1KB1R w KQkq - 2 7';
    const skippy = base({
      points: 5, maxPoints: 10, movesPlayed: 1,
      position: { ply: 12, moveNumber: 7, whiteToMove: true, fen: FEN12, lastMoveUci: 'g8f6' },
      history: [...HISTORY, ...PLAYED,
        // 6.Qf3-f4 wurde NICHT abgefragt: nicht wertbar.
        { ply: 10, moveNumber: 6, white: true, san: 'Qf4', uci: 'f3f4', fen: FEN11,
          skipped: 'notScorable' },
        { ply: 11, moveNumber: 6, white: false, san: 'Nf6', uci: 'g8f6', fen: FEN12 }],
    });
    const c = load();
    guess(c, 'd1', 'f3', 'Qxf3', { grade: 'gameMove', points: 5, playedSan: 'Qxf3', diffCp: 0,
                                   session: skippy });

    expect(c.boardFen).withContext('1. Schritt: der Partiezug').toBe(FEN9);
    tick(1000);
    expect(c.boardFen).withContext('2. Schritt: die Antwort').toBe(FEN10);
    tick(500);
    expect(c.boardFen).withContext('3. Schritt: der uebersprungene Zug').toBe(FEN11);
    tick(500);
    expect(c.boardFen).withContext('4. Schritt: und die Antwort darauf').toBe(FEN12);
    tick(500);
    expect(c.canGuess).withContext('erst jetzt ist der Nutzer dran').toBeTrue();

    // In der Zugliste ist der uebersprungene Zug als solcher erkennbar — samt Begruendung.
    const row = guessHistoryRows(c.session!.history).find(r => r.w === 'Qf4')!;
    expect(row.wSkipped).toBe('notScorable');
    c.browse(c.session!.history.findIndex((h: GuessHistoryMove) => h.ply === 10));
    // Den Text dazu zeigt seit der Zerlegung (Z24) die Zugliste (guess-history-panel.component.spec.ts).
    expect(skipReason(c.session!.history, c.browseIndex)).withContext('sagt, warum nicht gefragt wurde').toBeTruthy();
  }));

  /**
   * „Ich will den PARTIEZUG finden": ein guter Zug zaehlt dann nicht. Das Brett muss auf die
   * Aufgabe zurueck, nichts darf weiterruecken, und der Nutzer sieht, dass er weitersuchen soll.
   */
  it('nimmt einen abgelehnten Zug zurueck und laesst die Aufgabe stehen', () => {
    const c = load();
    c.accept = { better: false, similar: true };

    c.onMove({ from: 'd1', to: 'f3', san: 'Qxf3', fen: 'egal' });
    const req = http.expectOne(r => r.url === '/api/guess-sessions/3/guess');
    expect(req.request.body.acceptBetter).withContext('Einstellung geht mit').toBeFalse();
    expect(req.request.body.acceptSimilar).toBeTrue();
    req.flush({
      accepted: false, grade: 'clearlyBetter', points: 0, playedSan: 'Qxf3',
      gameMoveSan: '', gameMoveUci: '', replySan: null, replyUci: null,
      diffCp: 60, evalText: null, session: base(),
    });

    expect(c.rejected).withContext('sagt, welcher Zug es war').toBe('Qxf3');
    expect(c.boardFen).withContext('zurueck auf die Aufgabe').toBe(FEN8);
    expect(c.canGuess).withContext('gleich nochmal versuchen').toBeTrue();
    expect(c.last).withContext('keine Wertung angezeigt').toBeNull();
  });

  /**
   * Wer eine Partie nachspielt, hat die Hand nicht an der Maus. Die Pfeiltasten muessen dasselbe
   * tun wie die vier Knoepfe unter dem Brett — und dabei am letzten Eintrag des Verlaufs
   * anhalten, also an der Aufgabe: alles dahinter liegt gar nicht im Browser.
   */
  it('blaettert mit den Pfeiltasten', () => {
    const c = load();
    expect(c.browseIndex).withContext('steht auf der Aufgabe').toBeNull();

    key(c, 'ArrowLeft');
    expect(c.browseIndex).withContext('einen Halbzug zurueck').toBe(0);
    key(c, 'Home');
    expect(c.browseIndex).withContext('an den Anfang').toBe(-1);
    key(c, 'ArrowLeft');
    expect(c.browseIndex).withContext('vor dem Anfang ist nichts').toBe(-1);
    key(c, 'End');
    expect(c.browseIndex).withContext('zurueck zur Aufgabe').toBeNull();
    key(c, 'ArrowRight');
    expect(c.browseIndex).withContext('hinter die Aufgabe geht es nicht').toBeNull();
  });

  /** In einem offenen Menue bewegen die Pfeile die AUSWAHL — sonst blaetterte das Brett mit. */
  it('laesst die Pfeiltasten im Menue in Ruhe', () => {
    const c = load();
    const overlay = document.createElement('div');
    overlay.className = 'cdk-overlay-container';
    const item = document.createElement('button');
    overlay.appendChild(item);
    document.body.appendChild(overlay);

    const e = new KeyboardEvent('keydown', { key: 'ArrowLeft' });
    Object.defineProperty(e, 'target', { value: item });
    c.onKey(e);

    expect(c.browseIndex).withContext('das Menue behaelt die Taste').toBeNull();
    overlay.remove();
  });

  /**
   * Mehrsprachige Anmerkungen: die Umschaltung holt die SITZUNG neu, weil die Kommentare am
   * Verlauf haengen — im Browser liegt immer nur die eine gewaehlte Fassung, nie beide.
   */
  it('schaltet die Sprache der Anmerkungen um', () => {
    const c = load({ commentLanguages: ['de', 'en'], commentLanguage: 'en' });

    c.chooseLanguage('de');

    const req = http.expectOne(r => r.url === '/api/guess-sessions/3');
    expect(req.request.params.get('lang')).toBe('de');
    req.flush(base({ commentLanguages: ['de', 'en'], commentLanguage: 'de' }));
    expect(c.session!.commentLanguage).toBe("de");
  });

  /** Dieselbe Sprache noch einmal zu waehlen ist kein Umlauf wert. */
  it('holt nichts, wenn die Sprache schon steht', () => {
    const c = load({ commentLanguages: ['de', 'en'], commentLanguage: 'en' });

    c.chooseLanguage('en');

    http.expectNone(r => r.url === '/api/guess-sessions/3');
  });

  // „nennt die unbestimmte Sprache Original“ steht seit der Zerlegung (Z24) in guess-history-panel.component.spec.ts.
});

/** a1-rk-guess-brett-ultrawide: ab 2400 px wächst das Brett bis zur Fensterhöhe (darunter höchstens 820 px). */
describe('GuessBoardComponent Breitbild-Stufe', () => {
  const css = ((GuessBoardComponent as any).ɵcmp.styles as string[]).join('\n').replace(/%NS%/g, '').replace(/\s+/g, '')
    .replace(/\[_ngcontent-%COMP%\]/g, '');
  it('Brettspalte ab 2400 px calc(100vh - 250px), darunter min(…, 820px)', () => {
    const at = css.indexOf('@media(min-width:2400px)');
    expect(at).toBeGreaterThan(-1);
    expect(css.slice(at)).toMatch(/\.board-col\{flex:01calc\(100vh-250px\);max-width:calc\(100vh-250px\);\}/);
    expect(css.slice(0, at)).toMatch(/\.board-col\{flex:11320px;max-width:min\((calc\()?100vh-250px\)?,820px\);\}/);
  });
});
