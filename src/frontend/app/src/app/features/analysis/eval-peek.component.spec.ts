import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { BehaviorSubject } from 'rxjs';
import { AnalysisState } from './analysis-engine.service';
import { EVAL_PEEK_DEPTH, EvalPeekComponent } from './eval-peek.component';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const AFTER_E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
const MATED = 'rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3';

describe('EvalPeekComponent', () => {
  let fixture: ComponentFixture<EvalPeekComponent>;
  let c: EvalPeekComponent;
  let state$: BehaviorSubject<AnalysisState>;
  let engine: { analysis$: BehaviorSubject<AnalysisState>; setDepth: jasmine.Spy; setMultiPv: jasmine.Spy; analyze: jasmine.Spy; stop: jasmine.Spy; destroy: jasmine.Spy };

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [EvalPeekComponent], providers: [provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' })],
    }).compileComponents();
    state$ = new BehaviorSubject<AnalysisState>({ fen: '', depth: 0, lines: [], running: false, nodes: 0, nps: 0 });
    engine = {
      analysis$: state$, setDepth: jasmine.createSpy('setDepth'), setMultiPv: jasmine.createSpy('setMultiPv'),
      analyze: jasmine.createSpy('analyze').and.returnValue(Promise.resolve()), stop: jasmine.createSpy('stop'), destroy: jasmine.createSpy('destroy'),
    };
    fixture = TestBed.createComponent(EvalPeekComponent);
    c = fixture.componentInstance;
    c.createEngine = () => engine as never;
    fixture.componentRef.setInput('fen', START);
    fixture.detectChanges();
  });

  const line = (depth: number, cp: number) => ({ multipv: 1, depth, scoreType: 'cp' as const, score: cp, evalText: (cp >= 0 ? '+' : '') + (cp / 100).toFixed(2), pvUci: ['e2e4'] });

  it('erst auf Knopfdruck, kurze feste Tiefe, eine Linie; zeigt nur Zahl + Balken, keine Züge', () => {
    expect(engine.analyze).not.toHaveBeenCalled();
    (fixture.nativeElement.querySelector('button') as HTMLButtonElement).click();
    expect(engine.setDepth).toHaveBeenCalledWith(EVAL_PEEK_DEPTH);
    expect(engine.setMultiPv).toHaveBeenCalledWith(1);
    expect(c.loading()).toBeTrue();
    state$.next({ fen: START, depth: 8, lines: [line(8, 20)], running: true, nodes: 1, nps: 1 });
    expect(c.result()).toBeNull();
    state$.next({ fen: START, depth: EVAL_PEEK_DEPTH, lines: [line(EVAL_PEEK_DEPTH, 31)], running: true, nodes: 1, nps: 1 });
    fixture.detectChanges();
    expect(c.result()?.text).toBe('+0.31');
    expect(engine.stop).toHaveBeenCalled();
    const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
    expect(text).toContain('+0.31');
    expect(text).not.toContain('e4');                         // kein Bestzug
    expect(fixture.nativeElement.querySelector('.peek-bar')).not.toBeNull();
  });

  it('andere Stellung: Bewertung wieder weg, Knopf zurück', () => {
    c.show();
    state$.next({ fen: START, depth: EVAL_PEEK_DEPTH, lines: [line(EVAL_PEEK_DEPTH, 31)], running: false, nodes: 1, nps: 1 });
    expect(c.result()).not.toBeNull();
    fixture.componentRef.setInput('fen', AFTER_E4);
    fixture.detectChanges();
    expect(c.result()).toBeNull();
    expect(fixture.nativeElement.querySelector('button')).not.toBeNull();
  });

  it('Matt auf dem Brett: Ergebnis sofort, ohne Engine', () => {
    fixture.componentRef.setInput('fen', MATED);
    fixture.detectChanges();
    c.show();
    expect(engine.analyze).not.toHaveBeenCalled();
    expect(c.result()?.text).toBe('0-1');
  });
});
