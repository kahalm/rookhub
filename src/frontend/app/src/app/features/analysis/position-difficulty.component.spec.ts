import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed, fakeAsync, flushMicrotasks } from '@angular/core/testing';
import { TranslationObject, provideTranslateService } from '@ngx-translate/core';
import type { LiveEngineSession } from '../games/live-engine-session';
import { applyTranslations, loadTranslations } from '../../testing/real-translations';
import { StockfishService } from '../puzzles/stockfish.service';
import { PositionDifficultyComponent } from './position-difficulty.component';
import { rateMainLine, rateMove } from './position-difficulty.engine';

const W = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const B = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
const URL = '/api/position-character';
const KEY = 'positionDifficulty.';

describe('PositionDifficultyComponent', () => {
  let evaluate: jasmine.Spy, getTopMoves: jasmine.Spy;
  let de: TranslationObject;
  beforeAll(async () => { de = await loadTranslations('de'); });
  function setup(lc0 = false) {
    evaluate = jasmine.createSpy('evaluate').and.resolveTo({ cp: -40, depth: 14 });
    getTopMoves = jasmine.createSpy('getTopMoves');
    const depth = signal(0), nodes = signal(0), rated = signal<unknown>(null);
    const session = { depth, nodes, rated, isLc0: () => lc0 } as unknown as LiveEngineSession;
    TestBed.configureTestingModule({ imports: [PositionDifficultyComponent],
      providers: [provideTranslateService(), provideHttpClient(), provideHttpClientTesting()] });
    TestBed.overrideComponent(PositionDifficultyComponent, { set: { providers: [{ provide: StockfishService, useValue: { evaluate, getTopMoves } }] } });
    const f = TestBed.createComponent(PositionDifficultyComponent), http = TestBed.inject(HttpTestingController), el = f.nativeElement as HTMLElement;
    const settle = () => { flushMicrotasks(); f.detectChanges(); };
    const show = (fen: string) => { f.componentRef.setInput('fen', fen); f.detectChanges(); };
    const lines = (fen: string, d: number, n = 1000) => {
      depth.set(d); nodes.set(n);
      rated.set({ fen, lines: [{ scoreType: 'cp', score: 30, pvUci: ['e2e4', 'e7e5'] }, { scoreType: 'mate', score: -3, pvUci: ['f2f3'] }] });
      f.detectChanges();
    };
    const text = (row = 0) => el.querySelectorAll('.row')[row]?.querySelector('.text')?.textContent?.replace(/\s+/g, ' ').trim();
    f.componentRef.setInput('session', session);
    show(W);
    return { f, http, el, show, lines, settle, text };
  }

  it('fragt erst ab Tiefe 14, einmal je Stellung, und zeigt Stufe und Info-Knopf', fakeAsync(() => {
    const { http, lines, show, text, settle, el } = setup();
    lines(W, 13);
    http.expectNone(URL);
    expect(text()).toBe(KEY + 'white …');
    lines(W, 14);
    const req = http.expectOne(URL);
    expect(req.request.body).toEqual({ fen: W, lines: [{ uci: 'e2e4', cp: 30 }, { uci: 'f2f3', mate: -3 }] });
    lines(W, 15);
    req.flush({ level: 'hard', expectedLoss: 0.092, missing: [] });
    settle();
    expect(text()).toContain(KEY + 'hard');
    expect(el.querySelector('app-help-hint button')!.getAttribute('aria-label')).toContain(KEY + 'info');
    show(B);
    expect(text()).toBe(KEY + 'black …');   // die Linien gehören noch zur alten Stellung
    show(W);
    lines(W, 16);
    http.verify();
    expect(text()).toContain(KEY + 'hard');
    expect(evaluate).not.toHaveBeenCalled();
  }));

  it('steht ein Zug doppelt in den Linien, wartet es auf den nächsten Stand', fakeAsync(() => {
    const { f, http, lines } = setup();
    const line = (move: string, score: number) => ({ scoreType: 'cp', score, pvUci: [move] });
    const session = f.componentInstance.session() as unknown as { depth: { set(n: number): void }; rated: { set(v: unknown): void } };
    session.rated.set({ fen: W, lines: [line('e2e3', 37), line('b1c3', 27), line('b1c3', 24)] });
    session.depth.set(15);
    f.detectChanges();
    http.expectNone(URL);
    lines(W, 15);
    http.expectOne(URL);
  }));

  it('rechnet naheliegende Züge ohne Linie nach und zeigt erst dann den Wert', fakeAsync(() => {
    const { http, lines, text, settle } = setup();
    lines(W, 14);
    http.expectOne(URL).flush({ level: 'easy', expectedLoss: 0.004, missing: ['g2g4', 'a2a3'] });
    settle();
    expect(text()).toBe(KEY + 'white …');
    const second = http.expectOne(URL);
    expect(second.request.body.extra).toEqual([{ uci: 'g2g4', cp: -40 }, { uci: 'a2a3', cp: -40 }]);
    second.flush({ level: 'medium', expectedLoss: 0.02, missing: ['h2h4'] });
    settle();
    expect(text()).toContain(KEY + 'medium');
    http.verify();
  }));

  it('scheitert das Nachrechnen, gilt der erste Wert', fakeAsync(() => {
    const { http, lines, text, settle } = setup();
    evaluate.and.rejectWith('Stockfish timeout');
    lines(W, 14);
    http.expectOne(URL).flush({ level: 'easy', expectedLoss: 0.004, missing: ['g2g4'] });
    settle();
    expect(text()).toContain(KEY + 'easy');
  }));

  it('weitergeklickt beim Nachrechnen: verworfen, beim nächsten Besuch von vorn', fakeAsync(() => {
    const { http, lines, show, settle } = setup();
    lines(W, 14);
    const req = http.expectOne(URL);
    show(B);
    req.flush({ level: 'easy', expectedLoss: 0.004 });
    settle();
    show(W);
    lines(W, 15);
    expect(http.match(URL).length).toBe(1);
  }));

  it('am Handy steht nur die Stufe, ohne Mittelwert', fakeAsync(() => {
    const { f, el, http, lines, settle } = setup();
    f.componentRef.setInput('compact', true);
    lines(W, 14);
    http.expectOne(URL).flush({ level: 'easy', expectedLoss: 0.004 });
    settle();
    expect(el.querySelector('strong')!.textContent).toBe(KEY + 'easy');
    expect(el.querySelector('.loss')).toBeNull();
  }));

  it('unter einem Prozent steht „< 1“, bei Lc0 zählen Knoten statt Tiefe', () => {
    const { f, http, lines } = setup(true);
    lines(W, 20, 9_999);
    http.expectNone(URL);
    lines(W, 5, 10_000);
    http.expectOne(URL);
    expect([0.004, 0.092, null].map(x => f.componentInstance.percent(x))).toEqual(['<\u00a01', '9', '<\u00a01']);
  });

  for (const [name, fail] of [['Maia aus', false], ['Serverfehler', true]] as const) {
    it(`${name}: die Zeilen verschwinden`, fakeAsync(() => {
      const { http, lines, settle, el } = setup();
      lines(W, 14);
      const req = http.expectOne(URL);
      if (fail) req.flush(null, { status: 500, statusText: 'x' }); else req.flush({ level: null, expectedLoss: null });
      settle();
      expect(el.querySelector('.row')).toBeNull();
    }));
  }

  describe('beide Seiten', () => {
    const top = (fen: string) => Promise.resolve([{ move: fen.split(' ')[1] === 'w' ? 'g1f3' : 'g8f6', score: 20 }, { move: 'a2a3', score: -9998 }]);
    function ready() {
      const s = setup();
      s.lines(W, 14);
      s.http.expectOne(URL).flush({ level: 'easy', expectedLoss: 0.004 });
      s.settle();
      return s;
    }

    it('rechnet erst auf Knopfdruck, zeigt beide Stufen und merkt sie je Stellung', fakeAsync(() => {
      const { el, http, text, settle, show } = ready();
      const back = ['g1f3', 'g8f6', 'f3g1', 'f6g8', 'g1f3', 'g8f6'];
      getTopMoves.and.callFake(() => Promise.resolve([{ move: back[getTopMoves.calls.count() - 1], score: 20 }, { move: 'a2a3', score: -9998 }]));
      expect(getTopMoves).not.toHaveBeenCalled();
      el.querySelector<HTMLButtonElement>('.compare')!.click();
      settle();
      const req = http.expectOne(URL + '/line');
      expect(req.request.body.positions.length).toBe(6);
      expect(req.request.body.positions[1]).toEqual({ fen: 'rnbqkbnr/pppppppp/8/8/8/5N2/PPPPPPPP/RNBQKB1R b KQkq - 1 1',
        lines: [{ uci: 'g8f6', cp: -20 }, { uci: 'a2a3', mate: 2 }] });
      expect(text(1)).toBe(KEY + 'sides.running');
      req.flush({ white: { level: 'easy', expectedLoss: 0.002 }, black: { level: 'hard', expectedLoss: 0.06 } });
      settle();
      expect(text(1)).toBe(`${KEY}sides.next ${KEY}sides.white ${KEY}easy · ${KEY}sides.black ${KEY}hard`);
      show(B);
      expect(el.querySelector<HTMLButtonElement>('.compare')!.disabled).toBeTrue();
      show(W);
      expect(text(1)).toContain(KEY + 'hard');
    }));

    it('„Beide Seiten vergleichen“ steht mit Text da, am Handy nur als Symbol mit Namen', fakeAsync(() => {
      const { f, el } = ready();
      const button = () => el.querySelector<HTMLButtonElement>('.compare')!;
      expect(button().textContent).toContain(KEY + 'sides.button');
      f.componentRef.setInput('compact', true);
      f.detectChanges();
      expect(button().textContent!.trim()).toBe('compare_arrows');
      expect(button().getAttribute('aria-label')).toBe(KEY + 'sides.button');
    }));

    it('schmale Spalte am Tablet: der Knopf steht unter der Zeile bündig mit ihr, in der breiten daneben', fakeAsync(() => {
      const { f, el } = ready();
      applyTranslations('de', de);
      const at = (width: number) => {
        el.style.width = `${width}px`;
        f.detectChanges();
        const text = el.querySelector('.text')!.getBoundingClientRect(), button = el.querySelector('.compare')!.getBoundingClientRect();
        return { below: button.top >= text.bottom, icon: el.querySelector('.compare mat-icon')!.getBoundingClientRect().left - text.left, left: button.left - el.querySelector('app-help-hint')!.getBoundingClientRect().right };
      };
      const narrow = at(328), wide = at(740);
      expect(narrow.below).toBeTrue();
      expect(Math.abs(narrow.icon)).withContext('Symbol an der Kante des Textes').toBeLessThanOrEqual(1);
      expect(wide.below).toBeFalse();
      expect(wide.left).withContext('überdeckt das ⓘ nicht').toBeGreaterThanOrEqual(0);
    }));

    it('weitergeklickt: der Vergleich endet, ohne etwas zu zeigen', fakeAsync(() => {
      const { el, http, settle, show } = ready();
      getTopMoves.and.callFake(top);
      el.querySelector<HTMLButtonElement>('.compare')!.click();
      show(B);
      settle();
      http.expectNone(URL + '/line');
      expect(getTopMoves).toHaveBeenCalledTimes(1);
      show(W);
      expect(el.querySelector('.compare')).not.toBeNull();
    }));

    it('ohne Ergebnis steht ein Satz da', fakeAsync(() => {
      const { el, text, settle } = ready();
      getTopMoves.and.rejectWith('Stockfish timeout');
      el.querySelector<HTMLButtonElement>('.compare')!.click();
      settle();
      expect(text(1)).toBe(KEY + 'sides.none');
    }));
  });

  it('Hauptvariante endet mit der Partie; Matt und Remis brauchen keine Engine', async () => {
    const engine = { getTopMoves: () => Promise.resolve([{ move: 'd8h4', score: 9999 }]), evaluate: () => Promise.reject(new Error('unnötig')) } as unknown as StockfishService;
    const fool = 'rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq - 0 2', signal = new AbortController().signal;
    expect(await rateMainLine(engine, fool, signal, () => undefined)).toEqual([{ fen: fool, lines: [{ uci: 'd8h4', mate: -1 }] }]);
    expect(await rateMove(engine, fool, 'd8h4', signal)).toEqual({ uci: 'd8h4', mate: -1 });
    expect(await rateMove(engine, '7k/8/6K1/8/8/8/8/5Q2 w - - 0 1', 'f1f7', signal)).toEqual({ uci: 'f1f7', cp: 0 });
  });
});
