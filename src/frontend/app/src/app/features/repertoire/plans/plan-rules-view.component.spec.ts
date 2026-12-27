import { TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { signal } from '@angular/core';
import { PlanRulesViewComponent } from './plan-rules-view.component';
import { PlanSavedStore } from './plan-saved.store';
import { SavedPlanRule } from './plans.models';
import { testChapter, testRule } from './plans.util.spec';

/** Speicher ohne Server: nur die Liste, wie sie die Ansichten lesen. */
export function fakeSavedStore(items: SavedPlanRule[] = []) {
  const list = signal<readonly SavedPlanRule[]>(items);
  const get = (key: string) => list().find(i => i.key === key) ?? null;
  const store = {
    items: list, busy: signal<ReadonlySet<string>>(new Set()),
    kept: () => list().filter(i => !i.dismissed), dismissed: () => list().filter(i => i.dismissed),
    get, isKept: (key: string) => get(key)?.dismissed === false, isDismissed: (key: string) => get(key)?.dismissed === true,
    keep: jasmine.createSpy('keep'), dismiss: jasmine.createSpy('dismiss'), save: jasmine.createSpy('save'),
    release: jasmine.createSpy('release'), load: jasmine.createSpy('load'),
  };
  return store;
}
export const savedRule = (part: Partial<SavedPlanRule>): SavedPlanRule =>
  ({ id: 1, key: 'w|f8|Be7|o:Nc3|+', dismissed: false, updatedAt: '2026-01-01T00:00:00Z', rule: testChapter().rules[0], ...part });

describe('PlanRulesViewComponent', () => {
  function create(level = 0, change?: (c: ReturnType<typeof testChapter>) => void, store?: ReturnType<typeof fakeSavedStore>) {
    TestBed.configureTestingModule({
      providers: [provideTranslateService(), ...(store ? [{ provide: PlanSavedStore, useValue: store }] : [])],
    });
    const fixture = TestBed.createComponent(PlanRulesViewComponent);
    const chapter = testChapter();
    change?.(chapter);
    fixture.componentRef.setInput('chapter', chapter);
    fixture.componentRef.setInput('level', level);
    fixture.detectChanges();
    return fixture;
  }
  const count = (el: HTMLElement, sel: string) => el.querySelectorAll(sel).length;

  it('zeigt vier Abschnitte und nur die Regeln bis zur Reglerstellung', () => {
    const fixture = create(0);
    const el: HTMLElement = fixture.nativeElement;
    expect(count(el, 'section.kind')).toBe(4);
    expect(count(el, 'app-plan-rule')).toBe(1);
    expect(count(el, '.none')).toBe(3);
    fixture.componentRef.setInput('level', 2);
    fixture.detectChanges();
    expect(count(el, 'app-plan-rule')).toBe(3);
    expect(fixture.componentInstance.sections().map(s => s.groups.length)).toEqual([2, 0, 1, 0]);
  });

  it('sagt es, wenn bei der Einstellung gar keine Regel bleibt', () => {
    const fixture = create(-2, c => c.rules.forEach(r => r.level = 0));
    expect(fixture.nativeElement.querySelector('.empty-state')?.textContent).toContain('plans.rules.emptyAll');
    expect(fixture.componentInstance.total()).toBe(0);
  });

  it('legt Selbstverständliches eingeklappt ans Ende des Abschnitts und zählt es nicht mit', () => {
    const fixture = create(0, c => c.rules.filter(r => r.level <= 0).forEach(r => r.obvious = true));
    const el: HTMLElement = fixture.nativeElement;
    expect(count(el, 'app-plan-rule')).toBe(0);
    expect(fixture.componentInstance.total()).toBe(0);
    const toggle = el.querySelector<HTMLButtonElement>('button.obvious')!;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    toggle.click();
    fixture.detectChanges();
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(count(el, 'app-plan-rule')).toBe(1);
    expect(el.querySelector('app-plan-rule')!.textContent).toContain('plans.stat.obvious');
  });

  it('klappt Belege und andere Fälle als Stellungen auf, immer nur eine Liste je Regel', () => {
    const fixture = create(0);
    const el: HTMLElement = fixture.nativeElement;
    const buttons = [...el.querySelectorAll<HTMLButtonElement>('app-plan-rule-spots .tools > button')];
    expect(buttons.length).toBe(2);   // Belege und andere Fälle; Ausnahmen hat die Regel keine
    buttons[0].click();
    fixture.detectChanges();
    expect(count(el, 'app-plan-spot-card')).toBe(2);
    expect(buttons[0].getAttribute('aria-expanded')).toBe('true');
    buttons[1].click();
    fixture.detectChanges();
    expect(count(el, 'app-plan-spot-card')).toBe(1);
    buttons[1].click();
    fixture.detectChanges();
    expect(count(el, 'app-plan-spot-card')).toBe(0);
  });

  it('„Andere Begründung“ stellt die Formulierungen derselben Entscheidung zur Wahl und schließt die Stellen', () => {
    const fixture = create(0, c => c.rules.push(testRule({ key: 'w|f8|Be7|o:Nf3|-', group: 'w|f8|Be7', feature: 'o:Nf3', negated: true })));
    const c = fixture.componentInstance;
    const el: HTMLElement = fixture.nativeElement;
    const group = c.sections()[0].groups[0];
    expect(group.rules.length).toBe(2);
    expect(c.current(group).key).toBe('w|f8|Be7|o:Nc3|+');
    el.querySelector<HTMLButtonElement>('app-plan-rule-spots .tools > button')!.click();
    fixture.detectChanges();
    expect(count(el, 'app-plan-spot-card')).toBe(2);
    const toggle = el.querySelector<HTMLButtonElement>('button.reasons')!;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    toggle.click();
    fixture.detectChanges();
    const options = el.querySelectorAll<HTMLInputElement>('mat-radio-button input');
    expect([...options].map(o => o.checked)).toEqual([true, false]);
    options[1].click();
    fixture.detectChanges();
    expect(c.current(group).key).toBe('w|f8|Be7|o:Nf3|-');
    expect(count(el, 'app-plan-spot-card')).toBe(0);
    // Fällt die gewählte weg, steht wieder die beste.
    expect(c.current({ ...group, rules: group.rules.slice(0, 1) }).key).toBe('w|f8|Be7|o:Nc3|+');
  });

  it('bei nur einer Begründung gibt es nichts zu wählen', () => {
    expect(count(create(0).nativeElement, 'button.reasons')).toBe(0);
  });

  it('ohne Speicher gibt es weder „Übernehmen“ noch „Meine Merkregeln“', () => {
    const el: HTMLElement = create(0).nativeElement;
    expect(count(el, 'app-plan-saved-list')).toBe(0);
    expect(count(el, 'button.keep')).toBe(0);
  });

  it('„Übernehmen“ und „Verwerfen“ gehen mit der Kennung der Regel an den Speicher', () => {
    const store = fakeSavedStore();
    const el: HTMLElement = create(0, undefined, store).nativeElement;
    el.querySelector<HTMLButtonElement>('button.keep')!.click();
    el.querySelector<HTMLButtonElement>('button.dismiss')!.click();
    expect(store.keep).toHaveBeenCalledOnceWith('w|f8|Be7|o:Nc3|+');
    expect(store.dismiss).toHaveBeenCalledOnceWith('w|f8|Be7|o:Nc3|+');
  });

  it('eine übernommene Regel nimmt ihre ganze Entscheidung aus den Vorschlägen, eine verworfene nur sich', () => {
    const other = testRule({ key: 'w|f8|Be7|o:Nf3|-', group: 'w|f8|Be7', feature: 'o:Nf3', negated: true });
    const store = fakeSavedStore([savedRule({ dismissed: true })]);
    const fixture = create(0, c => c.rules.push(other), store);
    const c = fixture.componentInstance;
    expect(c.sections()[0].groups.map(g => g.rules.map(r => r.key))).toEqual([['w|f8|Be7|o:Nf3|-']]);

    store.items.set([savedRule({ dismissed: false })]);
    fixture.detectChanges();
    expect(c.total()).toBe(0);
    expect(c.taken()).toBeTrue();
    expect(fixture.nativeElement.querySelector('.empty-state')?.textContent).toContain('plans.rules.emptyTaken');
    expect(count(fixture.nativeElement, 'app-plan-saved-list app-plan-rule')).toBe(1);
  });
});
