import { TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { Subject } from 'rxjs';
import { SnackbarService } from '../../../core/snackbar.service';
import { PlanRule } from './plans.models';
import { PlanReasonsStore } from './plan-reasons.store';
import { RepertoirePlansService } from './plans.service';
import { testRule } from './plans.util.spec';

describe('PlanReasonsStore', () => {
  const rules = ['m:Pd4|-', 'm:Pb3|+', 'o:Pg6|-', 'o:Pc5|+', 'o:Pe6|+'].map(f => testRule({ key: 'w|c1|Bb2|' + f, group: 'w|c1|Bb2', feature: f.split('|')[0] }));
  const [a, b, c] = rules.map(r => r.key);
  let answer: Subject<PlanRule>;
  let store: PlanReasonsStore;
  const warn = jasmine.createSpy('warn');

  beforeEach(() => {
    const api = { rule: () => answer = new Subject<PlanRule>() };
    TestBed.configureTestingModule({ providers: [provideTranslateService(), PlanReasonsStore,
      { provide: RepertoirePlansService, useValue: api }, { provide: SnackbarService, useValue: { warn } }] });
    store = TestBed.inject(PlanReasonsStore);
    store.load(1, 'Kapitel');
    warn.calls.reset();
  });

  it('zeigt bis zur Antwort die vorige Regel, eine überholte Antwort zählt nicht', () => {
    store.toggle(rules, b);
    expect(store.shown(rules)).toEqual({ keys: [a, b], rule: rules[0] });
    const first = answer;
    store.toggle(rules, c);
    first.next(testRule({ key: 'veraltet' }));
    expect(store.shown(rules).rule).toBe(rules[0]);
    const all = testRule({ key: 'alle drei' });
    answer.next(all);
    expect(store.shown(rules)).toEqual({ keys: [a, b, c], rule: all });
  });

  it('nimmt das Kreuz bei einem Fehler zurück', () => {
    store.toggle(rules, b);
    answer.error({ status: 500 });
    expect(store.shown(rules).keys).toEqual([a]);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('lässt das letzte Kreuz stehen und höchstens vier zu', () => {
    store.toggle(rules, a);
    expect(store.shown(rules).keys).toEqual([a]);
    rules.slice(1).forEach(r => store.toggle(rules, r.key));
    expect(store.shown(rules).keys.length).toBe(4);
  });

  it('ein anderes Kapitel oder eine weggefallene Begründung: wieder die beste', () => {
    store.toggle(rules, b);
    expect(store.shown([rules[0], rules[2]]).keys).toEqual([a]);
    store.load(1, 'anderes');
    expect(store.shown(rules).keys).toEqual([a]);
  });
});
