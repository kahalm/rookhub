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
  it('Datum ohne Umbruch; am Handy bricht die Zeile um, statt den Namen zu kürzen', () => {
    const base = css.slice(0, css.indexOf('@media'));
    expect(base).toContain('.date{white-space:nowrap;}');
    expect(css).not.toContain('.meta{flex-wrap:nowrap;}');
    expect(css).not.toContain('text-overflow:ellipsis');
  });
  it('stapelt unter 900 px, Brett höchstens bis zur Fensterhöhe', () => {
    expect(block('max-width:899.98px')).toMatch(/--board-size:max\(360px,(calc\()?100vh-260px\)?\)/);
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
    c.loadPgn(chapterPgn);
    c.loading = false;
    fixture.detectChanges();
    return { fixture, c };
  }

  it('zeigt eine Auswahl mit allen Linien, letzter Zug unterscheidet gleiche Titel', async () => {
    const { fixture, c } = await setup();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('select')).toBeNull();
    expect(el.querySelector('.line-select')!.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
    expect(el.querySelector('mat-select')!.getAttribute('aria-label')).toBe('repertoire.shareLine.pickLine');
    el.querySelector<HTMLElement>('.mat-mdc-select-trigger')!.click();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const options = Array.from(document.querySelectorAll<HTMLElement>('mat-option'));
    expect(options.map(o => o.textContent?.trim())).toEqual(['1. Najdorf — 2…d6', '2. Najdorf — 2…Nc6', '3. Alapin — 2. c3']);
    expect(c.index).toBe(0);
    options[2].click();
    fixture.detectChanges();
    expect(c.index).toBe(2);
  });

  it('langer Repertoirename steht auf 390 px ganz da, Datum und Gültigkeit bleiben je einzeilig', async () => {
    const { fixture, c } = await setup();
    c.line = { ...c.line!, repertoireName: 'Ein erfundenes Repertoire mit einem wirklich langen Namen gegen alles' };
    fixture.changeDetectorRef.markForCheck();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    el.style.cssText = 'display: block; width: 390px;';
    const rep = el.querySelector<HTMLElement>('.rep')!;
    expect(rep.scrollWidth).toBeLessThanOrEqual(rep.clientWidth);
    expect(getComputedStyle(rep).whiteSpace).toBe('normal');
    const dates = [...el.querySelectorAll<HTMLElement>('.date')];
    expect(dates.length).toBe(2);
    for (const d of dates) expect(d.offsetHeight).toBeLessThan(26);
    expect(el.querySelector('.meta')!.classList).toContain('rh-dots');
  });

  it('Titel in der Notation der Oberfläche', async () => {
    const { fixture, c } = await setup();
    TestBed.inject(TranslateService).use('de');
    c.line = { ...c.line!, title: '1. e4 e5 2. Nf3' };
    fixture.changeDetectorRef.markForCheck();
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelector('.header .title')!.textContent!.trim()).toBe('1. e4 e5 2. Sf3');
  });

  it('Pfeil hoch/runter: Varianten zuerst, die Linie wechselt nur ohne Variante', async () => {
    const { c } = await setup();
    c.loadPgn('[Event "a"]\n\n1. e4 e5 (1... c5) (1... e6) 2. Nf3 *\n\n[Event "b"]\n\n1. d4 *');
    const press = (key: string) => window.dispatchEvent(new KeyboardEvent('keydown', { key, cancelable: true }));
    c.reading.goTo(0, 1);
    press('ArrowDown'); press('ArrowDown');
    expect([c.index, c.reading.move()?.san]).toEqual([0, 'e6']);
    press('ArrowDown');
    expect(c.index).withContext('aus der letzten Variante springt nichts weg').toBe(0);
    press('Escape');
    expect([c.reading.lineId(), c.reading.index()]).toEqual([0, 1]);
    press('ArrowDown');
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', shiftKey: true, cancelable: true }));
    expect(c.index).withContext('Umschalt+↓ wechselt auch aus der Variante').toBe(1);
    c.pickLine(0);
    c.reading.goTo(0, 0);
    press('ArrowDown');
    expect(c.index).toBe(1);
  });

  it('vor/zurück und Pfeil runter wechseln die Linie, nie über den Rand', async () => {
    const { c } = await setup();
    c.pickLine(-1);
    expect(c.index).toBe(0);
    c.onKeyDown(new KeyboardEvent('keydown', { key: 'ArrowDown', cancelable: true }));
    expect(c.index).toBe(1);
    expect(c.shortcuts()).withContext('das Blättern in der Linie meldet die Leseansicht').toEqual(['nextLine', 'previousLine']);
    c.onKeyDown(new KeyboardEvent('keydown', { key: 'ArrowUp', shiftKey: true, cancelable: true }));
    expect(c.index).withContext('Umschalt+↑').toBe(0);
    c.pickLine(2);
    c.pickLine(3);
    expect(c.index).toBe(2);
    expect(c.reading.index()).toBe(-1);
  });

  it('eine einzelne Linie zeigt keine Auswahl', async () => {
    const { fixture, c } = await setup();
    c.loadPgn('[Event "x"]\n\n1. e4 *');
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelector('.line-picker')).toBeNull();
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

  it('angemeldet: der Knopf zu den Repertoires nutzt den Link-Text, nicht den Seitentitel (d16)', async () => {
    spyOnProperty(SharedLineComponent.prototype, 'loggedIn').and.returnValue(true);
    expect((await render(404)).querySelector('a.to-repertoires')!.textContent!.trim()).toBe('repertoire.list.link');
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
