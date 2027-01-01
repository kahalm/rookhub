import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideTranslateService } from '@ngx-translate/core';
import { signal } from '@angular/core';
import { of } from 'rxjs';
import { setDarkTheme, textContrast } from '../../../testing/contrast';
import { useRealTranslations } from '../../../testing/real-translations';
import { PlanOwnDrafts } from './plan-own-drafts.store';
import { PlanReasonsStore } from './plan-reasons.store';
import { RepertoirePlansService } from './plans.service';
import { PlanRuleSpotsComponent } from './plan-rule-spots.component';
import { PlanRulesViewComponent } from './plan-rules-view.component';
import { PlanSavedStore } from './plan-saved.store';
import { SavedPlanRule } from './plans.models';
import { testChapter, testRule } from './plans.util.spec';

/** Speicher ohne Server: nur die Liste, wie sie die Ansichten lesen. */
export function fakeSavedStore(items: SavedPlanRule[] = []) {
  const list = signal<readonly SavedPlanRule[]>(items);
  const get = (key: string) => list().find(i => i.key === key) ?? null;
  const store = {
    items: list, busy: signal<ReadonlySet<string>>(new Set()), ready: signal(true), loadError: signal<unknown>(null),
    locked: (key: string): boolean => !store.ready() || store.busy().has(key),
    kept: () => list().filter(i => !i.dismissed), dismissed: () => list().filter(i => i.dismissed),
    get, keptFor: (group: string) => list().find(i => !i.dismissed && i.key.startsWith(group)) ?? null, isKept: (key: string) => get(key)?.dismissed === false, isDismissed: (key: string) => get(key)?.dismissed === true,
    keep: jasmine.createSpy('keep'), dismiss: jasmine.createSpy('dismiss'), save: jasmine.createSpy('save'),
    release: jasmine.createSpy('release'), load: jasmine.createSpy('load'),
  };
  return store;
}
export const savedRule = (part: Partial<SavedPlanRule>): SavedPlanRule =>
  ({ id: 1, key: 'w|f8|Be7|o:Nc3|+', dismissed: false, updatedAt: '2026-01-01T00:00:00Z', rule: testChapter().rules[0], ...part });

describe('PlanRulesViewComponent', () => {
  const api = { rule: jasmine.createSpy('rule') };

  function create(level = 0, change?: (c: ReturnType<typeof testChapter>) => void, store?: ReturnType<typeof fakeSavedStore>) {
    TestBed.configureTestingModule({
      providers: [provideTranslateService(), PlanReasonsStore, PlanOwnDrafts, { provide: RepertoirePlansService, useValue: api }, ...(store ? [{ provide: PlanSavedStore, useValue: store }] : [])],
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

  it('nennt die ganze Zahl der Belege und sagt, wenn nur ein Teil gezeigt wird', () => {
    const fixture = create(0, c => { c.rules[0].evidenceCount = 57; });
    const el: HTMLElement = fixture.nativeElement;
    const spots = fixture.debugElement.query(By.directive(PlanRuleSpotsComponent)).componentInstance as PlanRuleSpotsComponent;
    expect([spots.total('evidence'), spots.total('counter')]).toEqual([57, 1]);
    spots.toggle('evidence');
    fixture.detectChanges();
    expect(el.querySelector('.some')!.textContent).toContain('plans.rules.shownOf');
    expect(count(el, 'app-plan-spot-card')).toBe(2);
    spots.toggle('counter');
    fixture.detectChanges();
    expect(el.querySelector('.some')).toBeNull();
  });

  it('legt Selbstverständliches eingeklappt ans Ende des Abschnitts und zählt es nicht mit', () => {
    const fixture = create(0, c => c.rules.filter(r => r.level <= 0).forEach(r => r.obvious = true));
    const el: HTMLElement = fixture.nativeElement;
    expect(count(el, 'app-plan-rule')).toBe(0);
    expect(fixture.componentInstance.total()).toBe(0);
    const toggle = el.querySelector<HTMLButtonElement>('button.obvious')!;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    const left = el.getBoundingClientRect().left;
    expect(toggle.getBoundingClientRect().left).toBeGreaterThanOrEqual(left - 8.5);
    expect(Math.abs(toggle.querySelector('mat-icon')!.getBoundingClientRect().left - left)).withContext('Symbol an der Kante der Überschrift').toBeLessThanOrEqual(1);
    toggle.click();
    fixture.detectChanges();
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(count(el, 'app-plan-rule')).toBe(1);
    expect(el.querySelector('app-plan-rule')!.textContent).toContain('plans.stat.obvious');
  });

  it('Selbstverständliches: der Grund steht nur an der Regel, nicht noch einmal am Abschnitt', async () => {
    const fixture = create(0, c => c.rules.filter(r => r.level <= 0).forEach(r => r.obvious = true));
    await useRealTranslations('de');
    fixture.nativeElement.querySelector('button.obvious').click();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent.split('kostete eine Figur').length - 1).toBe(1);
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
    const arrows = () => buttons.map(b => b.querySelector('mat-icon')!.textContent!.trim());
    expect(arrows()).toEqual(['expand_less', 'expand_more']);
    buttons[1].click();
    fixture.detectChanges();
    expect(arrows()).toEqual(['expand_more', 'expand_less']);
    expect(count(el, 'app-plan-spot-card')).toBe(1);
    buttons[1].click();
    fixture.detectChanges();
    expect(count(el, 'app-plan-spot-card')).toBe(0);
  });

  it('„Begründungen“ zum Ankreuzen: mehrere gelten zusammen, der Server zählt neu, eine bleibt stehen', () => {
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
    const boxes = () => [...el.querySelectorAll<HTMLInputElement>('mat-checkbox input')];
    expect(boxes().map(o => [o.checked, o.disabled])).toEqual([[true, true], [false, false]]);
    const both = testRule({ key: 'w|f8|Be7|o:Nc3|+|o:Nf3|-', group: 'w|f8|Be7', feature: 'o:Nc3', and: [{ feature: 'o:Nf3', negated: true }], hits: 1, total: 1 });
    api.rule.and.returnValue(of(both));
    boxes()[1].click();
    fixture.detectChanges();
    expect(api.rule.calls.mostRecent().args[2]).toBe('w|f8|Be7|o:Nc3|+|o:Nf3|-');
    expect(c.current(group)).toBe(both);
    expect(count(el, 'app-plan-spot-card')).toBe(0);
    boxes()[0].click();
    fixture.detectChanges();
    expect(c.current(group).key).toBe('w|f8|Be7|o:Nf3|-');
    expect(boxes().map(o => [o.checked, o.disabled])).toEqual([[false, false], [true, true]]);
    // Fällt die gewählte weg, steht wieder die beste.
    expect(c.current({ ...group, rules: group.rules.slice(0, 1) }).key).toBe('w|f8|Be7|o:Nc3|+');
  });

  it('die geltende, gesperrte Begründung und ihre Zahlen bleiben lesbar', () => {
    const fixture = create(0, c => c.rules.push(testRule({ key: 'w|f8|Be7|o:Nf3|-', group: 'w|f8|Be7', feature: 'o:Nf3', negated: true })));
    const el: HTMLElement = fixture.nativeElement;
    el.querySelector<HTMLButtonElement>('button.reasons')!.click();
    fixture.detectChanges();
    const locked = [...el.querySelectorAll('mat-checkbox')].find(b => b.querySelector<HTMLInputElement>('input')!.disabled)!;
    const was = document.documentElement.classList.contains('dark-theme');
    try {
      for (const dark of [false, true]) {
        setDarkTheme(dark);
        for (const sel of ['label', 'span.n']) expect(textContrast(locked.querySelector(sel)!)).withContext(`${sel} dunkel=${dark}`).toBeGreaterThanOrEqual(4.5);
      }
    } finally { setDarkTheme(was); }
  });

  it('Regelkasten: unten so viel sichtbares Polster wie oben, offene Belege und Felder behalten Luft', () => {
    const fixture = create(0, undefined, fakeSavedStore());
    const el: HTMLElement = fixture.nativeElement;
    const gap = (sel: string) => el.querySelector('section.kind app-plan-rule')!.getBoundingClientRect().bottom
      - el.querySelector(`section.kind app-plan-rule ${sel}`)!.getBoundingClientRect().bottom;
    expect(gap('.tools')).toBeCloseTo(2, 0);
    el.querySelector<HTMLButtonElement>('button.reword')!.click();
    fixture.detectChanges();
    expect(gap('form.edit button[type=submit]')).toBeGreaterThanOrEqual(10);
    el.querySelector<HTMLButtonElement>('section.kind .tools > button')!.click();
    fixture.detectChanges();
    expect(gap('.cards')).toBeGreaterThanOrEqual(9.5);
    const [tools, cards] = ['.tools', '.cards'].map(s => el.querySelector(`section.kind app-plan-rule ${s}`)!.getBoundingClientRect());
    expect(cards.top - tools.bottom).toBeCloseTo(4, 0);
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

  it('„Umformulieren“ öffnet den Satz als Feld und übernimmt ihn in eigenen Worten, unverändert ohne eigenen Wortlaut', async () => {
    const store = fakeSavedStore();
    const fixture = create(0, undefined, store);
    const el: HTMLElement = fixture.nativeElement;
    const open = async () => {
      el.querySelector<HTMLButtonElement>('button.reword')!.click();
      fixture.detectChanges();
      await fixture.whenStable();
      return el.querySelector<HTMLTextAreaElement>('form.edit textarea')!;
    };
    const submit = () => el.querySelector<HTMLButtonElement>('form.edit button[type=submit]')!.click();
    const keep = () => count(el, 'button.keep');
    expect(keep()).toBe(1);
    let area = await open();
    expect(keep()).withContext('nur noch das „Übernehmen“ im Formular').toBe(0);
    [...el.querySelectorAll<HTMLButtonElement>('form.edit button')].at(-1)!.click();
    fixture.detectChanges();
    expect(keep()).toBe(1);
    area = await open();
    expect(area.value).toBe(el.querySelector('.sentence')!.textContent!.trim());
    submit();
    expect(store.save.calls.mostRecent().args.slice(0, 2)).toEqual(['w|f8|Be7|o:Nc3|+', { dismissed: false, text: null }]);
    area.value = ' Mit Springer c3 nach e7 ';
    area.dispatchEvent(new Event('input'));
    submit();
    expect(store.save.calls.mostRecent().args[1]).toEqual({ dismissed: false, text: 'Mit Springer c3 nach e7' });
    store.save.calls.mostRecent().args[2]();
    fixture.detectChanges();
    expect(count(el, 'form.edit')).toBe(0);
  });

  // 390 px: Seite 358 px breit; 1240 px: Laptop.
  for (const width of [358, 1240]) it(`„Umformulieren“ offen bei ${width} px: es bleibt stehen, „Verwerfen“ rückt nicht darunter, keine Lücke in der Knopfzeile (d16)`, async () => {
    const fixture = create(0, c => c.rules.push(testRule({ key: 'w|f8|Be7|o:Nf3|-', group: 'w|f8|Be7', feature: 'o:Nf3', negated: true })), fakeSavedStore());
    await useRealTranslations('de');
    const el: HTMLElement = fixture.nativeElement;
    el.style.width = `${width}px`;
    fixture.detectChanges();
    const tools = el.querySelector<HTMLElement>('section.kind app-plan-rule .tools')!;
    const box = (sel: string) => { const r = tools.querySelector(sel)!.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; };
    const before = box('button.reword');
    tools.querySelector<HTMLButtonElement>('button.reword')!.click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(box('button.reword')).toEqual(before);
    const dismiss = box('button.dismiss');
    expect(dismiss.left >= before.right || dismiss.top >= before.bottom).withContext(JSON.stringify({ before, dismiss })).toBeTrue();
    const shown = [...tools.querySelectorAll<HTMLElement>('button')].filter(b => !b.closest('form') && getComputedStyle(b).visibility === 'visible').map(b => b.getBoundingClientRect());
    shown.forEach((r, i) => {
      const prev = shown[i - 1];
      const start = prev && Math.abs(prev.top - r.top) < 2 ? prev.right + 4 : tools.getBoundingClientRect().left;
      expect(r.left).withContext(`Knopf ${i + 1} ohne Lücke davor`).toBeCloseTo(start, 0);
    });
  });

  it('angefangenes Umformulieren eines Vorschlags steht nach dem Wechsel der Ansicht wieder da', async () => {
    const fixture = create(0, undefined, fakeSavedStore());
    fixture.nativeElement.querySelector('button.reword').click();
    fixture.detectChanges();
    await fixture.whenStable();
    const area = fixture.nativeElement.querySelector('form.edit textarea') as HTMLTextAreaElement;
    area.value = 'halber Satz';
    area.dispatchEvent(new Event('input'));
    fixture.destroy();

    const again = TestBed.createComponent(PlanRulesViewComponent);
    again.componentRef.setInput('chapter', testChapter());
    again.detectChanges();
    await again.whenStable();
    expect((again.nativeElement.querySelector('form.edit textarea') as HTMLTextAreaElement).value).toBe('halber Satz');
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
