import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { RoomEngineCardComponent, sharedDisplayLines, sharedEvalText, sharedToAnalysisLines, toSharedLines } from './room-engine-card.component';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

describe('RoomEngineCardComponent (Engine im Raum, Phase 3)', () => {
  it('Umrechnung: eigene Linien → geteilte (≤ 5, ≤ 24 Halbzüge) → Anzeige/Pfeile', () => {
    const own = Array.from({ length: 6 }, (_, i) => ({ multipv: i + 1, depth: 9, scoreType: 'cp' as const, score: 12.4 - i, evalText: '', pvUci: Array(30).fill('e2e4') }));
    const shared = toSharedLines([{ multipv: 1, depth: 9, scoreType: 'mate', score: -3, evalText: '#-3', pvUci: ['e2e4'] }, ...own]);
    expect(shared.length).toBe(5);
    expect(shared[0]).toEqual({ mate: -3, pv: ['e2e4'] });
    expect(shared[1].pv.length).toBe(24);
    expect(shared[1].cp).toBe(12);
    expect(sharedEvalText({ cp: 31, pv: [] })).toBe('+0.31');
    expect(sharedEvalText({ mate: -2, pv: [] })).toBe('#-2');
    const s = { by: 'x', name: 'Anna', path: [], depth: 7, lines: [{ cp: -40, pv: ['e2e4', 'e7e5'] }] };
    expect(sharedDisplayLines(START, s)).toEqual([{ evalText: '-0.40', positive: false, san: '1. e4 e5' }]);
    expect(sharedToAnalysisLines(s)[0]).toEqual(jasmine.objectContaining({ depth: 7, score: -40, pvUci: ['e2e4', 'e7e5'] }));
  });

  async function make(inputs: Record<string, unknown>) {
    await TestBed.configureTestingModule({
      imports: [RoomEngineCardComponent], providers: [provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' })],
    }).compileComponents();
    const f = TestBed.createComponent(RoomEngineCardComponent);
    for (const [k, v] of Object.entries(inputs)) f.componentRef.setInput(k, v);
    f.detectChanges();
    return f;
  }

  it('freier Raum ohne Leitung und ohne geteilte Linien: keine Karte', async () => {
    const f = await make({});
    expect((f.nativeElement as HTMLElement).querySelector('mat-card')).toBeNull();
  });

  it('Leitung: Stufe wählen, „Meine Engine zeigen“ erst mit eigener Engine', async () => {
    const f = await make({ canSetLevel: true, canShare: true, ownEngineOn: false });
    const el = f.nativeElement as HTMLElement;
    const levels: string[] = [];
    f.componentInstance.levelChange.subscribe(l => levels.push(l));
    (el.querySelectorAll('mat-button-toggle button')[2] as HTMLButtonElement).click();
    expect(levels).toEqual(['off']);
    expect(el.querySelector('.share-toggle input, .share-toggle button')!.hasAttribute('disabled')).toBeTrue();
    expect(el.textContent).toContain('analysisRoom.engine.shareNeedsEngine');
  });

  it('gesperrt (Nicht-Leiter): Hinweis statt Steuerung', async () => {
    const f = await make({ level: 'eval' });
    expect((f.nativeElement as HTMLElement).querySelector('.locked')!.textContent).toContain('analysisRoom.engine.lockedEval');
  });
});
