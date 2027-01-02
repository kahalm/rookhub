import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { LiveEnginePanelComponent } from './live-engine-panel.component';
import { LiveEngineSession } from './live-engine-session';

describe('LiveEnginePanelComponent', () => {
  // Gemeldet 2026-10-06: beim Zugwechsel leert die Sitzung die Linien — ohne feste Zeilenzahl sprang die Seite.
  it('zeigt immer drei Zeilen, auch solange noch keine Linie da ist', () => {
    const lines = signal<{ evalText: string; san: string; positive: boolean }[]>([]);
    const session = {
      fallback: () => false, engineName: () => null, depth: () => 0, isLc0: () => false, nodes: () => 0,
      variation: () => [], canRedo: () => false, variationSan: () => '', activeLine: () => null, lines, fen: (g: string) => g, lineSlots: () => 3,
    } as unknown as LiveEngineSession;
    TestBed.configureTestingModule({ imports: [LiveEnginePanelComponent], providers: [provideTranslateService({ fallbackLang: 'de' }), provideHttpClient(), provideHttpClientTesting()] });
    const f = TestBed.createComponent(LiveEnginePanelComponent);
    f.componentRef.setInput('session', session);
    f.componentRef.setInput('gameFen', 'start');
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelectorAll('.lines li').length).toBe(3);
    expect(el.querySelectorAll('.lines li.empty').length).toBe(3);
    lines.set([{ evalText: '+0.3', san: '1. e4 e5', positive: true }]);
    f.detectChanges();
    expect(el.querySelectorAll('.lines li').length).toBe(3);
    expect(el.querySelectorAll('.lines li.empty').length).toBe(2);
    expect(el.querySelector('.head .line-eval, .fold')).toBeNull();

    // Knapp über der Zugliste: Bewertung im Kopf, auf die beste Linie einklappbar, gemerkt.
    f.componentRef.setInput('foldable', true);
    f.detectChanges();
    expect(el.querySelector('.head .line-eval')!.textContent).toBe('+0.3');
    expect(el.querySelector('.hint')).toBeNull();
    (el.querySelector('.fold') as HTMLButtonElement).click();
    f.detectChanges();
    expect(el.querySelectorAll('.lines li').length).toBe(1);
    expect(localStorage.getItem('rookhub_game_live_folded')).toBe('1');
    (el.querySelector('.fold') as HTMLButtonElement).click();
    f.detectChanges();
    expect(el.querySelectorAll('.lines li').length).toBe(3);
  });

  // Nebenbefund Nachprüfung v1: Engine-Linien in der Oberflächensprache (DESIGN 5.14), nur Anzeige.
  it('zeigt die Linien mit deutschen Figurenbuchstaben', () => {
    const lines = signal([{ evalText: '+0.3', san: '1. Nf3 d5 2. g3 Bb4+', positive: true }]);
    const session = {
      fallback: () => false, engineName: () => null, depth: () => 0, isLc0: () => false, nodes: () => 0,
      variation: () => [], canRedo: () => false, variationSan: () => '', activeLine: () => null, lines, fen: (g: string) => g, lineSlots: () => 3,
    } as unknown as LiveEngineSession;
    TestBed.configureTestingModule({ imports: [LiveEnginePanelComponent], providers: [provideTranslateService({ fallbackLang: 'en' }), provideHttpClient(), provideHttpClientTesting()] });
    TestBed.inject(TranslateService).use('de');
    const f = TestBed.createComponent(LiveEnginePanelComponent);
    f.componentRef.setInput('session', session);
    f.componentRef.setInput('gameFen', 'start');
    f.detectChanges();
    expect((f.nativeElement as HTMLElement).querySelector('.lines .line-san')!.textContent!.trim()).toBe('1. Sf3 d5 2. g3 Lb4+');
  });

  it('external: meldet die Züge bis zum angeklickten, die Sitzung bleibt ohne Nebenvariante', () => {
    const fen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1', extend = jasmine.createSpy('extend');
    const session = {
      fallback: () => false, engineName: () => null, depth: () => 0, isLc0: () => false, nodes: () => 0, extend,
      variation: () => [], canRedo: () => false, variationSan: () => '', activeLine: () => null,
      lines: signal([{ evalText: '+0.3', san: '1. e4 e5 2. Nf3', positive: true }]), fen: (g: string) => g, lineSlots: () => 3,
    } as unknown as LiveEngineSession;
    TestBed.configureTestingModule({ imports: [LiveEnginePanelComponent], providers: [provideTranslateService(), provideHttpClient(), provideHttpClientTesting()] });
    const f = TestBed.createComponent(LiveEnginePanelComponent), picked: string[][] = [];
    f.componentRef.setInput('session', session);
    f.componentRef.setInput('gameFen', fen);
    f.componentRef.setInput('external', true);
    f.componentInstance.movesPicked.subscribe(m => picked.push(m));
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelector('.hint, .variation')).toBeNull();
    el.querySelectorAll<HTMLButtonElement>('.mv')[1].click();
    expect(picked).toEqual([['e4', 'e5']]);
    expect(extend).not.toHaveBeenCalled();
  });

  // Live-Bretter im Vollbild (1.036.0): Linienzahl wählbar, Nebenvariante zeigt dort der Aufrufer.
  it('zeigt so viele Zeilen, wie die Sitzung rechnet, und blendet die Nebenvariante auf Wunsch aus', () => {
    const lines = signal<{ evalText: string; san: string; positive: boolean }[]>([]);
    const slots = signal(5);
    const session = {
      fallback: () => false, engineName: () => null, depth: () => 0, isLc0: () => false, nodes: () => 0,
      variation: () => [{ san: 'e4' }], canRedo: () => false, variationSan: () => '1. e4', activeLine: () => null, lines, fen: (g: string) => g,
      lineSlots: slots,
    } as unknown as LiveEngineSession;
    TestBed.configureTestingModule({ imports: [LiveEnginePanelComponent], providers: [provideTranslateService({ fallbackLang: 'de' }), provideHttpClient(), provideHttpClientTesting()] });
    const f = TestBed.createComponent(LiveEnginePanelComponent);
    f.componentRef.setInput('session', session);
    f.componentRef.setInput('gameFen', 'start');
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelectorAll('.lines li').length).toBe(5);
    expect(el.querySelector('.variation')).not.toBeNull();
    slots.set(1);
    f.componentRef.setInput('showVariation', false);
    f.detectChanges();
    expect(el.querySelectorAll('.lines li').length).toBe(1);
    expect(el.querySelector('.variation')).toBeNull();
    expect(el.querySelector('.hint')).toBeNull();
  });
});
