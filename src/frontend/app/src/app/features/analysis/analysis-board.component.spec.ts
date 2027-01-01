import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { setEinkActive } from '../../core/eink';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { By } from '@angular/platform-browser';
import { AnalysisBoardComponent } from './analysis-board.component';
import {
  BoardFullscreenButtonComponent,
} from '../../shared/fullscreen/board-fullscreen-button.component';

describe('AnalysisBoardComponent', () => {
  it('creates (template AOT-compiles + DI resolves)', async () => {
    await TestBed.configureTestingModule({
      imports: [AnalysisBoardComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(AnalysisBoardComponent);
    expect(fixture.componentInstance).toBeTruthy();
  });

  it('schickt die äußere Hülle ins Vollbild und hängt den Knopf ans Brett', async () => {
    await TestBed.configureTestingModule({
      imports: [AnalysisBoardComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(AnalysisBoardComponent);
    fixture.detectChanges();

    const target: HTMLElement =
      fixture.debugElement.query(By.directive(BoardFullscreenButtonComponent)).componentInstance.target();
    expect(target.classList).toContain('ab-fs-host');
    expect(fixture.nativeElement.querySelector('.ab-fs-host .board-fs-btn')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('.ab-wrap .board-fs-btn')).toBeNull();
  });

  it('200 bis unter 300 px: kleine Koordinaten (cg-small), ab 304 px nicht (d15-rk-koordinaten-kleine-bretter)', async () => {
    await TestBed.configureTestingModule({
      imports: [AnalysisBoardComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(AnalysisBoardComponent);
    const el = fixture.nativeElement as HTMLElement;
    el.style.display = 'block';
    el.style.width = '264px';
    fixture.detectChanges();
    const small = async () => {
      await new Promise(r => setTimeout(r, 80));
      return [el.querySelector('.cg-wrap')!.classList.contains('cg-small'), getComputedStyle(el.querySelector('coords')!).fontSize];
    };
    expect(await small()).toEqual([true, '9px']);
    el.style.width = '300px';   // gezeichnet 296 px
    expect(await small()).toEqual([true, '9px']);
    el.style.width = '304px';
    expect(await small()).toEqual([false, '12px']);
  });

  it('„FEN kopieren“ steht nur mit fenTool in der Brettzeile', async () => {
    await TestBed.configureTestingModule({
      imports: [AnalysisBoardComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(AnalysisBoardComponent);
    fixture.componentRef.setInput('fen', '4k3/8/8/8/8/8/8/4K3 w - - 0 1');
    fixture.detectChanges();
    const copy = () => (fixture.nativeElement as HTMLElement).querySelector('[data-testid="board-copy-fen"]');
    expect(copy()).toBeNull();
    fixture.componentRef.setInput('fenTool', true);
    fixture.detectChanges();
    expect(copy()).not.toBeNull();
  });

  it('Umwandlungs-Auswahl offen: keine Pfeile auf dem Brett, nach dem Abbruch wieder da', async () => {
    await TestBed.configureTestingModule({
      imports: [AnalysisBoardComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(AnalysisBoardComponent);
    (fixture.nativeElement as HTMLElement).style.width = '400px';
    fixture.componentRef.setInput('fen', '4k3/P7/8/8/8/8/8/4K3 w - - 0 1');
    fixture.componentRef.setInput('shapes', [{ orig: 'a7', dest: 'a8', brush: 'green' }]);
    fixture.detectChanges();
    const arrows = async () => {
      await new Promise(r => setTimeout(r, 60));
      return (fixture.nativeElement as HTMLElement).querySelectorAll('svg line').length;
    };
    expect(await arrows()).toBe(1);
    (fixture.componentInstance as unknown as { openPromotion(o: string, d: string): void }).openPromotion('a7', 'a8');
    expect(await arrows()).toBe(0);
    fixture.componentInstance.cancelPromotion();
    expect(await arrows()).toBe(1);
  });

  // a1-rk-svg-nan-pfeile: Engine-Pfeile auf ein noch ungemessenes/verborgenes Brett ergaben NaN-Koordinaten
  // („<line> attribute x1: Expected length, NaN“). Sie warten jetzt, bis das Brett eine Breite hat.
  it('setzt Pfeile erst, wenn das Brett eine Größe hat — nie mit NaN-Koordinaten', async () => {
    await TestBed.configureTestingModule({
      imports: [AnalysisBoardComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(AnalysisBoardComponent);
    const host = fixture.nativeElement as HTMLElement;
    host.style.display = 'none';
    host.style.width = '400px';
    document.body.appendChild(host);
    try {
      fixture.detectChanges();
      fixture.componentRef.setInput('shapes', [{ orig: 'e2', dest: 'e4', brush: 'green' }]);
      fixture.detectChanges();
      const nanLines = () => Array.from(host.querySelectorAll('svg line'))
        .filter(l => ['x1', 'y1', 'x2', 'y2'].some(a => (l.getAttribute(a) ?? '').includes('NaN')));
      expect(host.querySelectorAll('svg line').length).withContext('verborgen: noch kein Pfeil').toBe(0);

      host.style.display = 'block';
      await new Promise(r => setTimeout(r, 100));   // ResizeObserver meldet die neue Größe
      expect(host.querySelectorAll('svg line').length).withContext('sichtbar: Pfeil nachgeholt').toBeGreaterThan(0);
      expect(nanLines().length).toBe(0);
    } finally {
      host.remove();
    }
  });

  it('E-Ink: neue Stellung → schwarz/weiß über das Brett (Nachbilder), ein Zug nicht', fakeAsync(() => {
    TestBed.configureTestingModule({
      imports: [AnalysisBoardComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
      ],
    });
    const fixture = TestBed.createComponent(AnalysisBoardComponent);
    fixture.nativeElement.style.cssText = 'display:block;width:320px';
    document.body.appendChild(fixture.nativeElement);
    setEinkActive(true);
    try {
      fixture.componentRef.setInput('fen', 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
      fixture.detectChanges();
      fixture.componentRef.setInput('fen', 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1');
      fixture.detectChanges();
      expect(document.querySelectorAll('.eink-flash').length).toBe(0);
      fixture.componentRef.setInput('fen', '8/8/4k3/8/8/4K3/4P3/8 w - - 0 1');
      fixture.detectChanges();
      expect(document.querySelectorAll('.eink-flash').length).toBe(1);
      tick(1000);
      expect(document.querySelectorAll('.eink-flash').length).toBe(0);
    } finally {
      setEinkActive(false);
      fixture.destroy();
      fixture.nativeElement.remove();
    }
  }));

  // Analyse ohne Engine (2026-12-01): Inhalt über dem Brett erschien nachträglich (Banner, Kopfzeile), das Brett rutschte
  // nach unten, chessground rechnete mit der gemerkten alten Lage — man musste ein Feld über der Figur klicken.
  it('ein Klick nach einer Verschiebung des Bretts wählt die angeklickte Figur', async () => {
    await TestBed.configureTestingModule({
      imports: [AnalysisBoardComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
      ],
    }).compileComponents();
    const page = document.createElement('div');
    page.style.cssText = 'position:absolute;left:0;top:0;width:400px';
    const above = document.createElement('div');
    const fixture = TestBed.createComponent(AnalysisBoardComponent);
    fixture.nativeElement.style.cssText = 'display:block;width:400px';
    page.append(above, fixture.nativeElement);
    document.body.appendChild(page);
    try {
      fixture.componentRef.setInput('fen', 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
      fixture.componentRef.setInput('dests', new Map([['e2', ['e3', 'e4']]]));
      fixture.detectChanges();
      await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
      const ground = (fixture.componentInstance as unknown as { ground: { state: { selected?: string; trustAllEvents?: boolean; dom: { bounds(): DOMRect } } } }).ground;
      ground.state.trustAllEvents = true;    // synthetische Klicks annehmen (sonst nur isTrusted)
      ground.state.dom.bounds();             // gemerkt
      above.style.height = '80px';           // Banner erscheint — Brettgröße unverändert
      const board = fixture.nativeElement.querySelector('cg-board') as HTMLElement;
      const r = board.getBoundingClientRect();
      const x = r.left + 4.5 * r.width / 8, y = r.top + 6.5 * r.height / 8;   // Mitte von e2
      const opts: MouseEventInit = { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0, buttons: 1 };
      board.dispatchEvent(new MouseEvent('mousedown', opts));
      document.dispatchEvent(new MouseEvent('mouseup', { ...opts, buttons: 0 }));
      expect(ground.state.selected).toBe('e2');
    } finally {
      fixture.destroy();
      page.remove();
    }
  });

  it('Analyseraum: eigene Formen kommen von außen, bleiben über einen Stellungswechsel, Klick löscht sie nicht; Zeichnen wird gemeldet', async () => {
    await TestBed.configureTestingModule({
      imports: [AnalysisBoardComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' })],
    }).compileComponents();
    const fixture = TestBed.createComponent(AnalysisBoardComponent);
    const c = fixture.componentInstance;
    c.fen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    fixture.componentRef.setInput('userShapes', [{ orig: 'e2', dest: 'e4', brush: 'green' }]);
    fixture.componentRef.setInput('drawColor', '#c62828');
    fixture.componentRef.setInput('extraBrushes', { p1: '#c62828' });
    fixture.detectChanges();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const ground = (c as any).ground as { state: { drawable: { eraseOnClick: boolean; shapes: unknown[]; brushes: Record<string, { color: string }>; onChange?: (s: unknown[]) => void } } };
    expect(ground.state.drawable.eraseOnClick).toBeFalse();
    expect(ground.state.drawable.shapes.length).toBe(1);
    expect(ground.state.drawable.brushes['green'].color).toBe('#c62828');
    expect(ground.state.drawable.brushes['p1'].color).toBe('#c62828');

    fixture.componentRef.setInput('fen', 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1');
    fixture.detectChanges();
    expect(ground.state.drawable.shapes.length).toBe(1);   // chessground hätte sie beim Stellungswechsel geleert

    const drawn: unknown[][] = [];
    c.userShapesChange.subscribe(x => drawn.push(x));
    ground.state.drawable.onChange!([{ orig: 'd2', brush: 'green' }]);
    expect(drawn.length).toBe(1);
  });

  // d15-rk-pfeilziffern-serifen: chessground trägt am <text> nur „Noto Sans“ ein, ohne Rückfallschrift
  it('Zahlen an Brettpfeilen stehen in der App-Schrift', () => {
    const wrap = document.createElement('div');
    wrap.className = 'cg-wrap';
    wrap.innerHTML = '<svg><g><text font-family="Noto Sans">1</text></g></svg>';
    document.body.appendChild(wrap);
    try {
      const family = getComputedStyle(wrap.querySelector('text')!).fontFamily;
      expect(family).toContain('Roboto');
      expect(family).toMatch(/sans-serif$/);
    } finally { wrap.remove(); }
  });
});
