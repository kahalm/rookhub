import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { AnalysisEngineCardComponent, arrowBrush } from './analysis-engine-card.component';

describe('AnalysisEngineCardComponent', () => {
  // ngModel schreibt den Wert erst asynchron in Schalter und Auswahl — deshalb whenStable vor dem Prüfen.
  async function render(set: Partial<AnalysisEngineCardComponent>, signals: Record<string, unknown> = {}) {
    TestBed.configureTestingModule({
      imports: [AnalysisEngineCardComponent],
      providers: [provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' })],
    });
    const fixture = TestBed.createComponent(AnalysisEngineCardComponent);
    Object.assign(fixture.componentInstance, set);
    for (const [k, v] of Object.entries(signals)) fixture.componentRef.setInput(k, v);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  }

  it('zeigt die Linien mit dem Farbpunkt ihres Pfeils und die Vergleichs-Engine', async () => {
    const fixture = await render({
      displayLines: [{ evalText: '+0.33', san: 'e4 e5', positive: true }, { evalText: '-1.20', san: 'd4', positive: false }],
      compareOn: true, compareRunning: true, compareEngineName: 'RookHub PC', mainEngineName: 'Browser',
      compareLines: [{ evalText: '+0.10', san: 'c4', positive: true }],
    });
    const el = fixture.nativeElement as HTMLElement;
    const marks = el.querySelectorAll<HTMLElement>('.line-mark');
    expect(marks.length).toBe(2);                                   // nur die Haupt-Engine hat Pfeile
    expect(marks[0].style.background).not.toBe('');
    // d5-rk-analyse-pfeile-nur-farbe: die Marke trägt die Liniennummer (wie die Beschriftung des Pfeils).
    expect(Array.from(marks).map(m => m.textContent!.trim())).toEqual(['1', '2']);
    expect(getComputedStyle(marks[0]).width).toBe('16px');
    expect(el.querySelector('.line-eval.neg')?.textContent).toBe('-1.20');
    expect(el.querySelector('.cmp-block')?.textContent).toContain('RookHub PC');
    expect(fixture.componentInstance.lineColor(4)).toMatch(/^rgba\(/);   // 'purple' deckt nur teilweise
    expect(arrowBrush(9)).toBe('blue');
  });

  it('Vergleichs-Auswahl: Leerzeichen zwischen Name und Zusatz', async () => {
    const fixture = await render({ engineOn: true, compareOn: true, engines: [{ id: 'x', name: 'PC' } as never],
      engineChoices: [{ id: 'x', name: 'PC', tag: 'eigene' }] as never, compareEngineId: 'x', selectedEngineId: 'wasm' });
    const value = (fixture.nativeElement as HTMLElement).querySelector('.cmp-pick .mat-mdc-select-value-text')!;
    expect(value.textContent!.replace(/\s+/g, ' ').trim()).toBe('PC · eigene');
  });

  it('Partie-Ende statt Linien; im Sparring ist der Schalter gesperrt', async () => {
    const fixture = await render({ terminal: 'stalemate', terminalText: 'Patt', sparring: true });
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.terminal-state')?.textContent).toContain('Patt');
    expect(el.querySelector('.lines')).toBeNull();
    expect(el.querySelector('mat-slide-toggle button')?.hasAttribute('disabled')
      || el.querySelector('mat-slide-toggle')?.classList.contains('mat-mdc-slide-toggle-disabled')).toBeTrue();
  });

  it('meldet Schalter und Vergleichsknopf als Ereignis', async () => {
    const fixture = await render({ engines: [{ id: 'x', name: 'PC' } as never] });
    const c = fixture.componentInstance;
    const toggled: boolean[] = [];
    let compare = 0;
    c.engineToggle.subscribe(v => toggled.push(v));
    c.compareToggle.subscribe(() => compare++);
    const el = fixture.nativeElement as HTMLElement;
    (el.querySelector('mat-slide-toggle button') as HTMLButtonElement).click();
    (el.querySelector('.cmp-btn') as HTMLButtonElement).click();
    expect(toggled).toEqual([false]);
    expect(compare).toBe(1);
  });
  // UI-Sweep 2026-11-10 (d10-rk-engine-hilfe-info-statt-fragezeichen): Tiefe/Linien und Vergleichs-Engine zeigten ⓘ (info_outline)
  // — Hilfe von app-help-hint ist immer das Standard-? (DESIGN 5.11).
  it('alle Hilfe-Symbole der Karte zeigen das Standard-? (help_outline), auch beim Vergleich', async () => {
    const fixture = await render({
      engineOn: true, displayLines: [{ evalText: '+0.33', san: 'e4 e5', positive: true }],
      compareOn: true, compareRunning: true, compareEngineName: 'Test-PC', mainEngineName: 'Browser',
      compareLines: [{ evalText: '+0.10', san: 'c4', positive: true }],
    });
    const icons = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('app-help-hint mat-icon'))
      .map(i => i.textContent!.trim());
    expect(icons.length).toBe(2);
    expect(icons.every(i => i === 'help_outline')).toBeTrue();
  });

  it('Lc0: Knoten statt Tiefe im Kopf und an beiden Engine-Namen (1.133.1)', async () => {
    const fixture = await render({
      engineOn: true, depth: 15, depthSetting: 22, mainEngineName: 'Spark Lc0',
      compareOn: true, compareRunning: true, compareEngineName: 'Stockfish PC', compareDepth: 31,
      displayLines: [{ evalText: '+0.33', san: 'e4', positive: true }],
    }, { nodesLabel: '123K/500K nodes', compareNodesLabel: null });
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.engine-head .depth')?.textContent).toContain('123K/500K nodes');
    expect(el.querySelector('.engine-head .depth')?.textContent).not.toContain('15/22');
    expect(el.querySelector('.eng-label')?.textContent).toContain('123K/500K nodes');
    expect(el.querySelector('.cmp-block .eng-depth')?.textContent).toContain('31');   // Stockfish bleibt bei der Tiefe
  });

  it('Lc0: Knoten-Auswahl statt Tiefen-Auswahl, meldet die Wahl (1.134.0)', async () => {
    const fixture = await render({ engineOn: true, depthSetting: 22, depthOptions: [12, 22] },
      { nodesSetting: 500_000, nodeOptions: [100_000, 500_000, 2_000_000] });
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.nodes-field')).not.toBeNull();
    expect(el.querySelectorAll('.num-field').length).toBe(2);          // Knoten + Linien, keine Tiefe
    const got: number[] = [];
    fixture.componentInstance.nodesChange.subscribe(n => got.push(n));
    fixture.componentInstance.nodesChange.emit(2_000_000);
    expect(got).toEqual([2_000_000]);
    const sf = await (async () => { TestBed.resetTestingModule(); return render({ engineOn: true, depthSetting: 22, depthOptions: [12, 22] }); })();
    expect((sf.nativeElement as HTMLElement).querySelector('.nodes-field')).toBeNull();
  });

  // d13-rk-raum-verwaister-trennpunkt: der Analyseraum übergibt keine Suchzeit — dort stand „Tiefe 14/22 ·“.
  it('Trennpunkt und Suchzeit nur mit Wert', async () => {
    const without = await render({ engineOn: true, depth: 14, depthSetting: 22 });
    const text = (f: typeof without) => (f.nativeElement as HTMLElement).querySelector('.engine-head .depth')!.textContent!.trim();
    expect(text(without)).toMatch(/14\/22$/);
    TestBed.resetTestingModule();
    const withTime = await render({ engineOn: true, depth: 14, depthSetting: 22, searchTime: '0:12' });
    expect(text(withTime)).toMatch(/14\/22 · 0:12$/);
  });
});
