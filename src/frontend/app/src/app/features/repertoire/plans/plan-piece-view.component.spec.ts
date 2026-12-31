import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideTranslateService } from '@ngx-translate/core';
import { ChessBoardComponent } from '../../../shared/pgn-viewer/chess-board.component';
import { of } from 'rxjs';
import { PlanPieceViewComponent } from './plan-piece-view.component';
import { PlanOwnRuleComponent } from './plan-own-rule.component';
import { PlanRuleSpotsComponent } from './plan-rule-spots.component';
import { PlanReasonsStore } from './plan-reasons.store';
import { RepertoirePlansService } from './plans.service';
import { testChapter } from './plans.util.spec';

describe('PlanPieceViewComponent', () => {
  function create(level = 0) {
    TestBed.configureTestingModule({ providers: [provideTranslateService(), PlanReasonsStore, { provide: RepertoirePlansService, useValue: { rule: () => of(testChapter().rules[0]) } }] });
    const fixture = TestBed.createComponent(PlanPieceViewComponent);
    fixture.componentRef.setInput('chapter', testChapter());
    fixture.componentRef.setInput('level', level);
    fixture.detectChanges();
    return fixture;
  }
  const text = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

  it('beginnt mit der Figur, die die meisten verschiedenen ersten Felder hat', () => {
    const fixture = create();
    const c = fixture.componentInstance;
    expect(c.origin()).toBe('f8');
    expect(c.movers().map(m => m.origin)).toEqual(['f8', 'g8', 'd7', 'e7']);
    const heads = [...fixture.nativeElement.querySelectorAll('.target h3')].map(text);
    expect(heads).toEqual(['…Be7', '…Bb4+']);
    expect(fixture.nativeElement.querySelectorAll('app-plan-spot-card').length).toBe(3);
  });

  it('zeichnet je Zielfeld einen Pfeil mit der Zahl der Stellungen und einen Kreis um die Figur', () => {
    const arrows = create().componentInstance.arrows();
    expect(arrows.filter(a => a.label).map(a => [a.from, a.to, a.label])).toEqual([['f8', 'b4', '1'], ['f8', 'e7', '2']]);
    expect(arrows[arrows.length - 1]).toEqual({ from: 'f8', to: 'f8', brush: 'blue' });
    const widths = arrows.filter(a => a.label).map(a => a.lineWidth!);
    expect(widths[1]).toBeGreaterThan(widths[0]);
  });

  it('wählt eine eigene Figur per Feld, fremde Felder ändern nichts', () => {
    const fixture = create();
    const c = fixture.componentInstance;
    c.pick('g8');
    fixture.detectChanges();
    expect(c.origin()).toBe('g8');
    expect(text(fixture.nativeElement.querySelector('.target h3'))).toBe('…Nf6');
    expect(text(fixture.nativeElement.querySelector('.note'))).toContain('plans.pieces.only');
    c.pick('e2');
    c.pick('e4');
    expect(c.origin()).toBe('g8');
  });

  it('gewählt wird am Brett; die Figurenliste ist unsichtbar, bis sie den Fokus hat', () => {
    const fixture = create();
    const el = fixture.nativeElement as HTMLElement;
    document.body.appendChild(el);
    try {
      fixture.debugElement.query(By.directive(ChessBoardComponent)).triggerEventHandler('squareSelect', 'g8');
      fixture.detectChanges();
      expect(fixture.componentInstance.origin()).toBe('g8');
      const list = el.querySelector('.pieces') as HTMLElement;
      expect(list.getBoundingClientRect().height).toBeLessThanOrEqual(1);
      const css = [...document.querySelectorAll('style')].map(x => x.textContent).join('');
      expect(css).toMatch(/\.pieces[^{,]*:not\(:focus-within\)/);
    } finally { el.remove(); }
  });

  it('eine Figur, die nie zieht, lässt sich wählen und sagt das', () => {
    const fixture = create();
    fixture.componentInstance.pick('a8');
    fixture.detectChanges();
    expect(text(fixture.nativeElement.querySelector('.info .meta'))).toBe('plans.pieces.never');
    expect(fixture.nativeElement.querySelectorAll('.target').length).toBe(0);
  });

  it('zeigt die Merkregel eines Zielfelds nur bis zur Reglerstellung', () => {
    const strict = create(0);
    expect(strict.nativeElement.querySelectorAll('app-plan-rule').length).toBe(1);
    expect(text(strict.nativeElement.querySelectorAll('.target')[1].querySelector('.note'))).toBe('plans.pieces.single');
    TestBed.resetTestingModule();
    expect(create(2).nativeElement.querySelectorAll('app-plan-rule').length).toBe(2);
  });

  it('lässt auch hier die Begründung wählen', () => {
    const fixture = create(0);
    const c = fixture.componentInstance;
    const target = c.overview()!.first[0];
    const first = c.ruleFor(target)!;
    const chapter = c.chapter();
    fixture.componentRef.setInput('chapter', { ...chapter, rules: [...chapter.rules, { ...first, key: 'w|f8|Be7|m:Pe6|+', feature: 'm:Pe6' }] });
    fixture.detectChanges();
    fixture.nativeElement.querySelector('button.reasons').click();
    fixture.detectChanges();
    fixture.nativeElement.querySelectorAll('mat-checkbox input')[1].click();
    fixture.detectChanges();
    fixture.nativeElement.querySelectorAll('mat-checkbox input')[0].click();
    fixture.detectChanges();
    expect(c.ruleFor(target)!.feature).toBe('m:Pe6');
  });

  it('Belegkarten bleiben höchstens 199 px breit, der Vergleichen-Knopf ragt höchstens 8 px über den Rand', () => {
    const fixture = create();
    const el = fixture.nativeElement as HTMLElement;
    for (const width of [788, 460]) {
      el.style.width = `${width}px`;
      for (const card of el.querySelectorAll('app-plan-spot-card')) expect(card.getBoundingClientRect().width).withContext(`${width}`).toBeLessThanOrEqual(199.5);
    }
    for (const cmp of [PlanPieceViewComponent, PlanRuleSpotsComponent, PlanOwnRuleComponent]) {
      const css = (cmp as unknown as { ɵcmp: { styles: string[] } }).ɵcmp.styles.join('\n').replace(/\[_ngcontent-%COMP%\]/g, '').replace(/\s+/g, ' ');
      const rules = [...css.matchAll(/\.cards \{[^}]*grid-template-columns:[^}]*\}/g)].map(m => m[0]);
      expect(rules.length).toBe(2);
      for (const r of rules) expect(r).not.toContain('1fr');
    }
    const button = el.querySelector('button.compare')!;
    expect(button.getBoundingClientRect().left).toBeGreaterThanOrEqual(el.querySelector('.info')!.getBoundingClientRect().left - 8.5);
  });

  it('der Satz „Immer …“ steht so groß wie in den anderen Kästen, nur die Begründung klein', () => {
    const fixture = create();
    fixture.componentInstance.pick('g8');
    fixture.detectChanges();
    const size = (sel: string) => getComputedStyle(fixture.nativeElement.querySelector(sel)).fontSize;
    expect(size('.note b span')).toBe('16px');
    expect(size('.note > span')).toBe('13px');
  });

  it('klappt lange Listen erst auf Wunsch ganz auf', () => {
    const fixture = create();
    const c = fixture.componentInstance;
    const target = c.overview()!.first[0];
    const long = { ...target, events: Array.from({ length: 6 }, () => target.events[0]) };
    expect(c.shown(long).length).toBe(4);
    c.toggle(long);
    expect(c.isOpen(long)).toBeTrue();
    expect(c.shown(long).length).toBe(6);
    c.toggle(long);
    expect(c.isOpen(long)).toBeFalse();
  });
});
