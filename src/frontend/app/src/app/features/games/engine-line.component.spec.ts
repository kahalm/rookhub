import { TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { EngineLineComponent, EngineLinePick } from './engine-line.component';

describe('EngineLineComponent', () => {
  const start = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

  function setup(san: string) {
    TestBed.configureTestingModule({ imports: [EngineLineComponent], providers: [provideTranslateService({ fallbackLang: 'en' })] });
    const fixture = TestBed.createComponent(EngineLineComponent);
    fixture.componentRef.setInput('fen', start);
    fixture.componentRef.setInput('san', san);
    fixture.detectChanges();
    return { fixture, el: fixture.nativeElement as HTMLElement };
  }

  it('jeder Zug ist ein Knopf (Tastatur: Tab + Enter), der Text bleibt wörtlich', () => {
    const { el } = setup('1. e4 e5 2. Nf3');
    expect(el.textContent).toBe('1. e4 e5 2. Nf3');
    const b = Array.from(el.querySelectorAll('button.mv')) as HTMLButtonElement[];
    expect(b.map(x => x.textContent)).toEqual(['1. e4', 'e5', '2. Nf3']);
    expect(b.every(x => x.type === 'button')).toBeTrue();
  });

  it('Klick meldet die ganze Linie und den Platz des Zugs; der aktive Zug ist hervorgehoben', () => {
    const { fixture, el } = setup('1. e4 e5 2. Nf3');
    const picks: EngineLinePick[] = [];
    fixture.componentInstance.picked.subscribe(p => picks.push(p));
    (el.querySelectorAll('button.mv')[1] as HTMLButtonElement).click();
    expect(picks.length).toBe(1);
    expect(picks[0].fen).toBe(start);
    expect(picks[0].at).toBe(2);
    expect(picks[0].line.map(m => m.san)).toEqual(['e4', 'e5', 'Nf3']);

    fixture.componentRef.setInput('active', { key: 'e2e4 e7e5 g1f3', at: 3 });
    fixture.detectChanges();
    const on = el.querySelector('button.mv.on')!;
    expect(on.textContent).toBe('2. Nf3');
    expect(on.getAttribute('aria-current')).toBe('step');
  });
});
