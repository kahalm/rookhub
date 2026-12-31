import { TestBed } from '@angular/core/testing';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { PlanColor, PlanRule } from './plans.models';
import { PlanRuleComponent, sentenceParts } from './plan-rule.component';
import { testRule } from './plans.util.spec';

const TEXTS = {
  plans: {
    rule: { where: '[a], [c].', and: 'and', order: '[a] only after [b].', reply: 'Against [b], play [a].', pair: 'When the opponent plays [b], [a] belongs with it.' },
    feature: { white: { N: 'when a white knight is on {{square}}', short: 'when White has castled short' }, justPlayed: 'right after {{move}}' },
    stat: {
      where: 'holds in {{hits}} of {{total}} positions', whereMissed: 'also {{count}} times without', otherwise: 'otherwise {{moves}}',
      orderAll: 'in all {{total}} lines with {{move}}', linesWith: 'in {{hits}} of {{total}} lines with {{move}}',
      inLines: '{{move}} is in {{count}} of {{total}} lines', reply: 'in {{hits}} of {{total}} positions', pairAlways: 'anyway', weak: 'not quite certain',
    },
  },
};

describe('PlanRuleComponent', () => {
  function render(rule: PlanRule, color: PlanColor = 'b', lineCount = 9) {
    TestBed.configureTestingModule({ providers: [provideTranslateService()] });
    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('en', TEXTS);
    translate.use('en');
    const fixture = TestBed.createComponent(PlanRuleComponent);
    fixture.componentRef.setInput('rule', rule);
    fixture.componentRef.setInput('color', color);
    fixture.componentRef.setInput('lineCount', lineCount);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    const text = (sel: string) => (el.querySelector(sel)?.textContent ?? '').trim();
    return { el, sentence: text('.sentence'), stat: [...el.querySelectorAll('.stat span')].map(s => (s.textContent ?? '').trim()) };
  }

  it('zerlegt einen Satz an seinen Platzhaltern', () => {
    expect(sentenceParts('Against [b], play [a].')).toEqual([
      { slot: null, text: 'Against ' }, { slot: 'b', text: '' }, { slot: null, text: ', play ' }, { slot: 'a', text: '' }, { slot: null, text: '.' },
    ]);
    expect(sentenceParts('[a] [c].').map(p => p.slot)).toEqual(['a', null, 'c', null]);
  });

  it('Wohin: Zug mit „…“ für Schwarz, Bedingung, Zahlen und „sonst“', () => {
    const r = render(testRule({ feature: 'o:Nc3', hits: 6, total: 6, missed: 1, otherwise: ['Bb4+', 'Bd6'] }));
    expect(r.sentence).toBe('…Be7, when a white knight is on c3.');
    expect(r.stat).toEqual(['holds in 6 of 6 positions', 'also 1 times without', 'otherwise …Bb4+, …Bd6']);
    expect(r.el.classList.contains('weak')).toBeFalse();
  });

  it('mehrere Bedingungen stehen mit „und“ im Satz', () => {
    const r = render(testRule({ feature: 'o:Nc3', and: [{ feature: 'o:O-O', negated: false }] }));
    expect(r.sentence).toBe('…Be7, when a white knight is on c3 and when White has castled short.');
  });

  it('Wohin für Weiß ohne „…“, der letzte Zug des Gegners mit', () => {
    const r = render(testRule({ san: 'Bf4', feature: 'z:c5', weak: true }), 'w');
    expect(r.sentence).toBe('Bf4, right after …c5.');
    expect(r.el.classList.contains('weak')).toBeTrue();
    expect(r.stat[0]).withContext('nicht nur die Farbe sagt es').toBe('not quite certain');
  });

  it('Reihenfolge: beide Züge der eigenen Seite, ohne Ausnahme „in allen“', () => {
    const all = render(testRule({ kind: 'order', san: 'b5', other: 'Rb8', hits: 4, total: 4, base: 5 }));
    expect(all.sentence).toBe('…b5 only after …Rb8.');
    expect(all.stat).toEqual(['in all 4 lines with …b5', '…Rb8 is in 5 of 9 lines']);
    TestBed.resetTestingModule();
    expect(render(testRule({ kind: 'order', san: 'b5', other: 'Rb8', hits: 3, total: 4, base: 5 })).stat[0]).toBe('in 3 of 4 lines with …b5');
  });

  it('Antworten und Zugpaare nennen den Zug des Gegners ohne „…“, wenn man Schwarz spielt', () => {
    const reply = render(testRule({ kind: 'reply', san: 'Nf6', other: 'Nc3', hits: 3, total: 4 }));
    expect(reply.sentence).toBe('Against Nc3, play …Nf6.');
    expect(reply.stat).toEqual(['in 3 of 4 positions']);
    TestBed.resetTestingModule();
    const pair = render(testRule({ kind: 'pair', san: 'a5', other: 'a4', hits: 3, total: 3, base: 4, weak: true }));
    expect(pair.sentence).toBe('When the opponent plays a4, …a5 belongs with it.');
    expect(pair.stat).toEqual(['in 3 of 3 lines with a4', '…a5 is in 4 of 9 lines', 'anyway']);
  });
});
