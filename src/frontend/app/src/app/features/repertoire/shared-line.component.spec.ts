import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { SharedLineComponent } from './shared-line.component';

describe('SharedLineComponent', () => {
  it('creates (template AOT-compiles + DI resolves)', async () => {
    await TestBed.configureTestingModule({
      imports: [SharedLineComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(SharedLineComponent);
    expect(fixture.componentInstance).toBeTruthy();
  });

  it('arrow keys typed into an input or an open menu do not step the line', async () => {
    await TestBed.configureTestingModule({
      imports: [SharedLineComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
      ],
    }).compileComponents();
    const c = TestBed.createComponent(SharedLineComponent).componentInstance;
    const step = spyOn(c.service, 'goForward');
    const press = (target: EventTarget) => {
      const e = new KeyboardEvent('keydown', { key: 'ArrowRight', cancelable: true });
      Object.defineProperty(e, 'target', { value: target });
      c.onKeyDown(e);
    };
    const overlay = document.createElement('div');
    overlay.className = 'cdk-overlay-container';
    const item = document.createElement('button');
    overlay.appendChild(item);
    document.body.appendChild(overlay);
    try {
      press(item);
      press(document.createElement('input'));
      expect(step).not.toHaveBeenCalled();
    } finally {
      overlay.remove();
    }
    press(document.body);
    expect(step).toHaveBeenCalledTimes(1);
  });
});

/** UI-Sweep a1: Datum am Handy nie umbrechen (a1-rk-geteilte-linie-datum-handy), Tablet hochkant stapeln
 *  (a1-rk-geteilt-recon-tablet), ab 2400 px Brett bis Fensterhöhe (a1-rk-geteilt-brett-ultrawide). */
describe('SharedLineComponent Layout', () => {
  const css = ((SharedLineComponent as any).ɵcmp.styles as string[]).join('\n').replace(/%NS%/g, '').replace(/\s+/g, '')
    .replace(/\[_ngcontent-%COMP%\]/g, '');
  const block = (q: string) => {
    const at = css.indexOf(`@media(${q})`);
    expect(at).withContext(q).toBeGreaterThan(-1);
    const next = css.indexOf('@media', at + 6);
    return css.slice(at, next > -1 ? next : undefined);
  };
  it('Datum ohne Umbruch, Trenner „·“ vor dem Datum; am Handy eine Zeile mit gekürztem Namen', () => {
    const base = css.slice(0, css.indexOf('@media'));
    expect(base).toContain('.date{white-space:nowrap;}');
    expect(base).toMatch(/\.rep\+\.date::before\{content:["']·["'];/);
    const phone = block('max-width:768px');
    expect(phone).toContain('.meta{flex-wrap:nowrap;}');
    expect(phone).toContain('.rep{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}');
  });
  it('stapelt unter 900 px, Brett höchstens bis zur Fensterhöhe', () => {
    const tab = block('max-width:899.98px');
    expect(tab).toContain('.body{flex-direction:column;');
    expect(tab).toMatch(/\.board-wrap\{width:min\(100%,max\(360px,(calc\()?100vh-260px\)?\)\);\}/);
  });
  it('ab 2400 px Brett bis Fensterhöhe (höchstens 1080 px)', () => {
    expect(block('min-width:2400px')).toContain('--board-size:clamp(360px,calc(100vh-260px),1080px)');
  });
});

/** Geteiltes Kapitel (0.915.0): mehrere Partien im PGN → Linienauswahl; Ablaufdatum im Kopf. */
describe('SharedLineComponent Kapitel', () => {
  const chapterPgn = [
    '[Event "Najdorf"]\n\n1. e4 c5 2. Nf3 d6 *',
    '[Event "Najdorf"]\n\n1. e4 c5 2. Nf3 Nc6 *',
    '[Event "Alapin"]\n\n1. e4 c5 2. c3 *',
  ].join('\n\n');

  async function setup() {
    await TestBed.configureTestingModule({
      imports: [SharedLineComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(SharedLineComponent);
    const c = fixture.componentInstance;
    c.line = { shareToken: 't', title: 'Sicilian', repertoireName: 'Rep', pgn: chapterPgn,
      createdAt: '2026-11-09T10:00:00', expiresAt: '2026-12-09T10:00:00', isChapter: true };
    c.service.loadPgn(chapterPgn);
    c.loading = false;
    fixture.detectChanges();
    return { fixture, c };
  }

  it('zeigt eine Auswahl mit allen Linien, letzter Zug unterscheidet gleiche Titel', async () => {
    const { fixture, c } = await setup();
    const options = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('.line-select option')).map(o => o.textContent?.trim());
    expect(options).toEqual(['1. Najdorf — 2…d6', '2. Najdorf — 2…Nc6', '3. Alapin — 2. c3']);
    expect(c.service.currentGameIndex).toBe(0);
  });

  it('Titel in der Notation der Oberfläche', async () => {
    const { fixture, c } = await setup();
    TestBed.inject(TranslateService).use('de');
    c.line = { ...c.line!, title: '1. e4 e5 2. Nf3' };
    fixture.changeDetectorRef.markForCheck();
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelector('.header .title')!.textContent!.trim()).toBe('1. e4 e5 2. Sf3');
  });

  it('vor/zurück und Pfeil runter wechseln die Linie, nie über den Rand', async () => {
    const { c } = await setup();
    c.pickLine(-1);
    expect(c.service.currentGameIndex).toBe(0);
    c.onKeyDown(new KeyboardEvent('keydown', { key: 'ArrowDown', cancelable: true }));
    expect(c.service.currentGameIndex).toBe(1);
    expect(c.shortcuts()).toEqual(['previous', 'next', 'first', 'last', 'nextLine', 'previousLine']);
    c.onKeyDown(new KeyboardEvent('keydown', { key: 'ArrowUp', shiftKey: true, cancelable: true }));
    expect(c.service.currentGameIndex).withContext('Umschalt+↑').toBe(0);
    c.onKeyDown(new KeyboardEvent('keydown', { key: 'ArrowRight', shiftKey: true, cancelable: true }));
    expect(c.service.currentMoveIndex).withContext('Umschalt+→ = Ende').toBe(c.service.games[0].moves.length - 1);
    c.pickLine(2);
    c.pickLine(3);
    expect(c.service.currentGameIndex).toBe(2);
    expect(c.service.currentMoveIndex).toBe(-1);
  });

  it('eine einzelne Linie zeigt keine Auswahl', async () => {
    const { fixture, c } = await setup();
    c.service.loadPgn('[Event "x"]\n\n1. e4 *');
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelector('.line-picker')).toBeNull();
  });

  // Delta-Review 2026-11-09, F1-015: Navigation und „Brett drehen“ ohne zugänglichen Namen.
  it('alle Symbolknöpfe der Navigation tragen einen Namen', async () => {
    const { fixture } = await setup();
    const labels = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('.nav button')).map(b => b.getAttribute('aria-label'));
    expect(labels).toEqual(['pgnViewer.nav.first', 'pgnViewer.nav.previous', 'pgnViewer.nav.next', 'pgnViewer.nav.last']);
  });
});

/** d12: ungültiger Link → geteilter Zustand mit Weg zurück; Netzfehler → „Erneut versuchen“; Handy-Rand. */
describe('SharedLineComponent ungültiger Link', () => {
  async function render(status: number) {
    const { HttpTestingController } = await import('@angular/common/http/testing');
    await TestBed.configureTestingModule({
      imports: [SharedLineComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' })],
    }).compileComponents();
    const fixture = TestBed.createComponent(SharedLineComponent);
    fixture.detectChanges();
    const http = TestBed.inject(HttpTestingController);
    http.match(() => true).forEach(r => r.flush({}, { status, statusText: 'x' }));
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('404 zeigt app-share-unavailable mit Link zur Startseite, ohne Wiederholen', async () => {
    const el = await render(404);
    expect(el.querySelector('app-share-unavailable mat-icon')?.textContent).toContain('link_off');
    expect(el.querySelector('app-share-unavailable a.to-home')?.getAttribute('href')).toBe('/');
    expect(el.querySelector('app-load-error')).toBeNull();
  });

  it('500 zeigt den Ladefehler mit Wiederholen statt „gibt es nicht“', async () => {
    const el = await render(500);
    expect(el.querySelector('app-load-error')).not.toBeNull();
    expect(el.querySelector('app-share-unavailable')).toBeNull();
  });

  it('am Handy ist nur der Betrachter randlos', () => {
    const css = ((SharedLineComponent as any).ɵcmp.styles as string[]).join('\n').replace(/\s+/g, '')
      .replace(/\[_ngcontent-%COMP%\]/g, '');
    expect(css).toContain('.shared-page:has(>.viewer){padding:0;}');
    expect(css).not.toContain('.shared-page{padding:0;}');
  });
});
