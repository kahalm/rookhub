import { TestBed } from '@angular/core/testing';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { BehaviorSubject, of } from 'rxjs';
import { AuthService } from '../../../core/auth.service';
import { AnalysisEngineService, AnalysisState } from '../../analysis/analysis-engine.service';
import { ExternalEngineService } from '../../analysis/external-engine.service';
import { LiveEngineSession } from '../live-engine-session';
import { BoardArrow } from '../../../shared/pgn-viewer/chess-board.component';
import { SCAN_ENGINE_KEY, SheetEngineComponent, readScanEngineChoice } from './sheet-engine.component';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const AFTER_E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';

function fakeEngine() {
  const state$ = new BehaviorSubject<AnalysisState>({ fen: '', depth: 0, lines: [], running: false, nodes: 0, nps: 0 });
  const engine = {
    analysis$: state$.asObservable(),
    analyzed: [] as string[],
    remote: null as { id: string } | null, destroyed: 0,
    analyze(fen: string) { this.analyzed.push(fen); return Promise.resolve(); },
    setMultiPv() { /* */ }, setDepth() { /* */ },
    setRemoteEngine(info: { id: string } | null) { this.remote = info; },
    remoteFallback$: new BehaviorSubject<boolean>(false),
    stop() { /* */ }, destroy() { this.destroyed++; },
  };
  return { engine, state$ };
}

describe('SheetEngineComponent', () => {
  let fake: ReturnType<typeof fakeEngine>;
  let arrows: BoardArrow[][];

  function create(loggedIn = true) {
    fake = fakeEngine();
    arrows = [];
    TestBed.configureTestingModule({
      imports: [SheetEngineComponent],
      providers: [
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: AuthService, useValue: { get isLoggedIn() { return loggedIn; } } },
        { provide: ExternalEngineService, useValue: {
          listEngines: () => of({ hasCredentials: false, tokenInvalid: false, backgroundEngineIds: ['rhe_bg'], engines: [
            { id: 'rhe_lc0', name: 'RookHub Spark Lc0', maxThreads: 1, maxHash: 1, source: 'rookhub', online: true },
            { id: 'rhe_bg', name: 'Hintergrund 1', maxThreads: 1, maxHash: 1, source: 'rookhub', online: true },
            { id: 'rhe_off', name: 'PC', maxThreads: 1, maxHash: 1, source: 'rookhub', online: false },
          ] }),
          analyse: () => of(),
        } },
      ],
    });
    // Kein echter Stockfish: die Sitzung bekommt die Attrappe.
    spyOn(SheetEngineComponent.prototype as unknown as { createSession(): LiveEngineSession }, 'createSession')
      .and.callFake(() => new LiveEngineSession(() => fake.engine as unknown as AnalysisEngineService, 20));
    TestBed.inject(TranslateService).use('de');   // deutsche Figurenbuchstaben (SanPipe)
    const f = TestBed.createComponent(SheetEngineComponent);
    f.componentRef.setInput('fen', START);
    f.componentInstance.arrowsChange.subscribe(a => arrows.push(a));
    f.detectChanges();
    return f;
  }

  beforeEach(() => localStorage.removeItem(SCAN_ENGINE_KEY));
  afterEach(() => localStorage.removeItem(SCAN_ENGINE_KEY));

  // 0.738.0, Wunsch 2026-10-10: „immer 5 Linien, 10 wäre besser" — 10 im Browser, externe Engines liefern höchstens 5
  it('zeigt im Browser immer 10 Linien, mit einer externen Engine 5', () => {
    const f = create();
    f.componentInstance.toggle(true);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelectorAll('.se-lines li').length).toBe(10);
    f.componentInstance.choose('rhe_lc0');
    f.detectChanges();
    expect(el.querySelectorAll('.se-lines li').length).toBe(5);
  });

  // UI-Sweep 2026-10-11 (d2-l-korrigieren-engine-select): Auswahlfeld im LeagueHub-Stil (Fläche, 1 px Rahmen, Radius 6, 44 px)
  it('die Engine-Auswahl ist gestaltet wie die übrigen Auswahlfelder', () => {
    const f = create();
    const sel = (f.nativeElement as HTMLElement).querySelector('select.se-pick') as HTMLSelectElement;
    const cs = getComputedStyle(sel);
    expect(cs.borderTopLeftRadius).toBe('6px');
    expect(cs.borderTopWidth).toBe('1px');
    expect(parseFloat(cs.minHeight)).toBe(44);
    // d16-l-feldrahmen-kontrast: in LeagueHub die Farbe der Feldrahmen (≥ 3:1), nicht die der Trennlinien
    f.nativeElement.style.setProperty('--line', 'rgb(200, 200, 200)');
    expect(cs.borderTopColor).toBe('rgb(200, 200, 200)');
    f.nativeElement.style.setProperty('--field-line', 'rgb(1, 2, 3)');
    expect(cs.borderTopColor).toBe('rgb(1, 2, 3)');
  });

  // z3-l-engine-haekchen: Häkchen 18 px in --ink wie .anon-toggle, nicht das 13-px-Browserfeld
  it('das Engine-Häkchen ist 18 px groß und in --ink', () => {
    const f = create();
    const box = (f.nativeElement as HTMLElement).querySelector('.se-toggle input') as HTMLInputElement;
    const cs = getComputedStyle(box);
    expect(cs.width).toBe('18px');
    expect(cs.height).toBe('18px');
    expect(cs.accentColor).not.toBe('auto');
  });

  // d5-rk-edit-native-engine-select: in RookHub (material) Häkchen und Auswahl als Material-Felder, kein natives select
  it('material: mat-checkbox + mat-select (outline) statt nativer Felder, Schalten und Wählen wirken wie nativ', async () => {
    const f = create();
    f.componentRef.setInput('material', true);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelector('select')).toBeNull();
    expect(el.querySelector('input[type=checkbox]:not(.mdc-checkbox__native-control)')).toBeNull();
    expect(el.querySelector('mat-form-field.mat-form-field-appearance-outline mat-select')).toBeTruthy();
    expect(el.querySelector('mat-form-field mat-label')!.textContent).toContain('sheetEdit.engine.pick');
    (el.querySelector('mat-checkbox input') as HTMLInputElement).click();
    f.detectChanges();
    expect(f.componentInstance.on()).toBeTrue();
    // Auswahl öffnen: Browser-Stockfish + Engines ohne Hintergrund, offline gesperrt
    (el.querySelector('.mat-mdc-select-trigger') as HTMLElement).click();
    f.detectChanges();
    await f.whenStable();
    const opts = Array.from(document.querySelectorAll('mat-option')) as HTMLElement[];
    expect(opts.length).toBe(3);
    expect(opts[2].getAttribute('aria-disabled')).toBe('true');
    opts[1].click();
    f.detectChanges();
    expect(f.componentInstance.engine()).toBe('rhe_lc0');
    expect(readScanEngineChoice()).toEqual({ on: true, engine: 'rhe_lc0' });
  });

  it('material: „Stockfish (in the browser)“ steht ungekürzt im Feld, breit und am Handy (d15)', async () => {
    const f = create();
    const tr = TestBed.inject(TranslateService);
    tr.setTranslation('en', { sheetEdit: { engine: { title: 'Engine', pick: 'Choose engine', browser: 'Stockfish (in the browser)' } } });
    tr.use('en');
    f.componentRef.setInput('material', true);
    const el = f.nativeElement as HTMLElement;
    document.body.appendChild(el);
    for (const width of [600, 358]) {
      el.style.width = `${width}px`;
      f.detectChanges();
      await f.whenStable();
      f.detectChanges();
      const value = el.querySelector<HTMLElement>('.mat-mdc-select-value')!;
      expect(value.textContent).toContain('Stockfish (in the browser)');
      expect(value.scrollWidth).withContext(`${width} px`).toBeLessThanOrEqual(value.clientWidth);
      expect(value.clientWidth).withContext(`${width} px`).toBeGreaterThan(200);   // vorher 182 px, je nach Schrift abgeschnitten
      expect(el.scrollWidth).toBeLessThanOrEqual(width);
    }
    el.remove();
  });

  it('ohne material (LeagueHub) bleiben die nativen Felder', () => {
    const el = create().nativeElement as HTMLElement;
    expect(el.querySelector('select.se-pick')).toBeTruthy();
    expect(el.querySelector('mat-select')).toBeNull();
  });

  it('ist standardmäßig aus und rechnet nichts', () => {
    const f = create();
    expect(f.componentInstance.on()).toBeFalse();
    expect(f.componentInstance.session()).toBeNull();
    expect(fake.engine.analyzed).toEqual([]);
  });

  it('bietet die Engines ohne Hintergrund-Engines an, offline gesperrt', () => {
    const f = create();
    const options = Array.from(f.nativeElement.querySelectorAll('option') as NodeListOf<HTMLOptionElement>);
    expect(options.map(o => o.value)).toEqual(['wasm', 'rhe_lc0', 'rhe_off']);
    expect(options[2].disabled).toBeTrue();
  });

  it('eingeschaltet rechnet sie die Cursor-Stellung, folgt ihr und zeigt den besten Zug als Pfeil', () => {
    const f = create();
    f.componentInstance.toggle(true);
    f.detectChanges();
    expect(fake.engine.analyzed).toEqual([START]);
    expect(fake.engine.remote).toBeNull();
    fake.state$.next({ fen: START, depth: 12, running: true, nodes: 1, nps: 1, lines: [
      { multipv: 1, depth: 12, scoreType: 'cp', score: 30, evalText: '+0.30', pvUci: ['g1f3', 'g8f6'] },
    ] });
    f.detectChanges();
    expect(f.nativeElement.querySelector('.se-san').textContent).toContain('1. Sf3 Sf6');
    expect(arrows[arrows.length - 1]).toEqual([{ from: 'g1', to: 'f3', brush: 'blue' }]);
    f.componentRef.setInput('fen', AFTER_E4);
    f.detectChanges();
    expect(fake.engine.analyzed).toEqual([START, AFTER_E4]);
    expect(readScanEngineChoice()).toEqual({ on: true, engine: 'wasm' });
  });

  it('Engine-Wahl wird gemerkt und beim nächsten Öffnen wieder benutzt', () => {
    localStorage.setItem(SCAN_ENGINE_KEY, JSON.stringify({ on: true, engine: 'rhe_lc0' }));
    const f = create();
    expect(f.componentInstance.on()).toBeTrue();
    expect(fake.engine.remote?.id).toBe('rhe_lc0');
    f.componentInstance.choose('wasm');
    expect(fake.engine.remote).toBeNull();
    expect(readScanEngineChoice()).toEqual({ on: true, engine: 'wasm' });
  });

  it('ausschalten beendet die Engine und nimmt den Pfeil weg', () => {
    localStorage.setItem(SCAN_ENGINE_KEY, JSON.stringify({ on: true, engine: 'wasm' }));
    const f = create();
    f.componentInstance.toggle(false);
    f.detectChanges();
    expect(fake.engine.destroyed).toBe(1);
    expect(arrows[arrows.length - 1]).toEqual([]);
    expect(readScanEngineChoice().on).toBeFalse();
  });

  it('ohne Anmeldung nur Stockfish im Browser', () => {
    const f = create(false);
    const options = Array.from(f.nativeElement.querySelectorAll('option') as NodeListOf<HTMLOptionElement>);
    expect(options.map(o => o.value)).toEqual(['wasm']);
  });
});
