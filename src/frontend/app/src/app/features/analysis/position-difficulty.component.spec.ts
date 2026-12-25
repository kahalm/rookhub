import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import type { LiveEngineSession } from '../games/live-engine-session';
import { PositionDifficultyComponent } from './position-difficulty.component';

const W = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const B = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';

describe('PositionDifficultyComponent', () => {
  function setup(lc0 = false) {
    const depth = signal(0), nodes = signal(0), rated = signal<unknown>(null);
    const session = { depth, nodes, rated, isLc0: () => lc0 } as unknown as LiveEngineSession;
    TestBed.configureTestingModule({ imports: [PositionDifficultyComponent],
      providers: [provideTranslateService(), provideHttpClient(), provideHttpClientTesting()] });
    const f = TestBed.createComponent(PositionDifficultyComponent), http = TestBed.inject(HttpTestingController);
    const show = (fen: string) => { f.componentRef.setInput('fen', fen); f.detectChanges(); };
    const lines = (fen: string, d: number, n = 1000) => {
      depth.set(d); nodes.set(n);
      rated.set({ fen, lines: [{ scoreType: 'cp', score: 30, pvUci: ['e2e4', 'e7e5'] }, { scoreType: 'mate', score: -3, pvUci: ['f2f3'] }] });
      f.detectChanges();
    };
    f.componentRef.setInput('session', session);
    show(W);
    return { f, http, show, lines, rated, text: () => (f.nativeElement as HTMLElement).querySelector('.text')?.textContent?.replace(/\s+/g, ' ').trim() };
  }

  it('fragt erst ab Tiefe 14, einmal je Stellung, und zeigt Stufe und Info-Knopf', () => {
    const { f, http, lines, show, text } = setup();
    lines(W, 13);
    http.expectNone('/api/position-character');
    expect(text()).toBe('positionDifficulty.white …');
    lines(W, 14);
    const req = http.expectOne('/api/position-character');
    expect(req.request.body).toEqual({ fen: W, lines: [{ uci: 'e2e4', cp: 30 }, { uci: 'f2f3', mate: -3 }] });
    lines(W, 15);
    req.flush({ level: 'hard', expectedLoss: 0.092 });
    f.detectChanges();
    expect(text()).toContain('positionDifficulty.hard');
    expect(f.componentInstance.percent()).toBe('9');
    expect((f.nativeElement as HTMLElement).querySelector('app-help-hint button')!.getAttribute('aria-label')).toContain('positionDifficulty.info');
    show(B);
    expect(text()).toBe('positionDifficulty.black …');   // die Linien gehören noch zur alten Stellung
    show(W);
    lines(W, 16);
    http.verify();
    expect(text()).toContain('positionDifficulty.hard');
  });

  it('unter einem Prozent steht „< 1“, bei Lc0 zählen Knoten statt Tiefe', () => {
    const { f, http, lines } = setup(true);
    lines(W, 20, 9_999);
    http.expectNone('/api/position-character');
    lines(W, 5, 10_000);
    http.expectOne('/api/position-character').flush({ level: 'easy', expectedLoss: 0.004 });
    f.detectChanges();
    expect(f.componentInstance.percent()).toBe('< 1');
  });

  for (const [name, fail] of [['Maia aus', false], ['Serverfehler', true]] as const) {
    it(`${name}: die Zeile verschwindet`, () => {
      const { f, http, lines, text } = setup();
      lines(W, 14);
      const req = http.expectOne('/api/position-character');
      if (fail) req.flush(null, { status: 500, statusText: 'x' }); else req.flush({ level: null, expectedLoss: null });
      f.detectChanges();
      expect(text()).toBeUndefined();
      expect((f.nativeElement as HTMLElement).querySelector('app-help-hint')).toBeNull();
    });
  }
});
