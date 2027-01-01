import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { setDarkTheme, textContrast } from '../../../testing/contrast';
import { ConfirmService } from '../../../shared/confirm-dialog/confirm-dialog.component';
import { PlanSavedListComponent } from './plan-saved-list.component';
import { PlanSavedStore } from './plan-saved.store';
import { PlanOwnDrafts } from './plan-own-drafts.store';
import { PlanPins } from './plan-pins.store';
import { fakeSavedStore, savedRule } from './plan-rules-view.component.spec';
import { testChapter, testRule } from './plans.util.spec';

describe('PlanSavedListComponent', () => {
  function create(store: ReturnType<typeof fakeSavedStore>) {
    TestBed.configureTestingModule({
      providers: [provideTranslateService(), provideNoopAnimations(), PlanPins, PlanOwnDrafts, { provide: PlanSavedStore, useValue: store }],
    });
    const fixture = TestBed.createComponent(PlanSavedListComponent);
    fixture.componentRef.setInput('chapter', testChapter());
    fixture.detectChanges();
    return fixture;
  }
  const text = (el: Element | null) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim();

  it('bleibt leer, solange nichts festgehalten ist', () => {
    const el: HTMLElement = create(fakeSavedStore()).nativeElement;
    // Nur die Überschrift mit dem Weg zur eigenen Regel, keine Zahl 0 und keine Regel.
    expect(el.querySelectorAll('section').length).toBe(1);
    expect(el.querySelector('.n')).toBeNull();
    expect(el.querySelector('app-plan-rule, app-plan-own-rule')).toBeNull();
  });

  it('„Eigene Merkregel“ öffnet das Formular', () => {
    const fixture = create(fakeSavedStore());
    (fixture.nativeElement.querySelector('button.add') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('app-plan-own-rule form')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('button.add')).toBeNull();
  });

  it('leer sagt ein Satz, wie eine Regel hierher kommt; nicht vor dem Laden, nicht beim Formular, nicht mit einer Regel', () => {
    const store = fakeSavedStore();
    store.ready.set(false);
    const fixture = create(store);
    const none = () => fixture.nativeElement.querySelector('.none');
    expect(none()).toBeNull();
    store.ready.set(true);
    fixture.detectChanges();
    expect(text(none())).toBe('plans.saved.empty');
    fixture.nativeElement.querySelector('button.add').click();
    fixture.detectChanges();
    expect(none()).toBeNull();
    TestBed.inject(PlanOwnDrafts).close(testChapter().chapter, null);
    store.items.set([savedRule({})]);
    fixture.detectChanges();
    expect(none()).toBeNull();
  });

  it('Verworfenes steht im neutralen Kasten: Zahlen und „Zurückholen“ bleiben lesbar, nichts ragt über den Rand', () => {
    const fixture = create(fakeSavedStore([savedRule({ dismissed: true })]));
    const el: HTMLElement = fixture.nativeElement;
    const toggle = el.querySelector<HTMLButtonElement>('.dismissed > button')!;
    toggle.click();
    fixture.detectChanges();
    const left = el.getBoundingClientRect().left;
    expect(toggle.getBoundingClientRect().left).toBeGreaterThanOrEqual(left - 8.5);
    expect(Math.abs(toggle.querySelector('mat-icon')!.getBoundingClientRect().left - left)).toBeLessThanOrEqual(1);
    expect(el.querySelector('.dismissed')!.getBoundingClientRect().left).toBeCloseTo(left, 0);
    expect(getComputedStyle(el.querySelector('app-plan-rule.off')!).opacity).toBe('1');
    const was = document.documentElement.classList.contains('dark-theme');
    try {
      for (const dark of [false, true]) {
        setDarkTheme(dark);
        for (const sel of ['.off .stat', '.back button']) expect(textContrast(el.querySelector(sel)!)).withContext(`${sel} dunkel=${dark}`).toBeGreaterThanOrEqual(4.5);
      }
    } finally { setDarkTheme(was); }
  });

  it('solange die Regeln nicht geladen sind, legt der Knopf nichts Neues an', () => {
    const store = fakeSavedStore();
    store.ready.set(false);
    const add = create(store).nativeElement.querySelector('button.add') as HTMLButtonElement;
    expect(add.disabled).toBeTrue();
  });

  it('zeigt eine übernommene Regel mit eigenem Wortlaut, Notiz und den Zahlen von heute', () => {
    const rule = testRule({ key: 'k', feature: 'o:Nc3', hits: 5, total: 6, exceptions: [{ line: 1, ply: 7, lines: 1 }] });
    const el: HTMLElement = create(fakeSavedStore([savedRule({ text: 'Le7 nur gegen Sc3', note: 'aus der Stunde', rule })])).nativeElement;
    expect(text(el.querySelector('.sentence.own'))).toBe('Le7 nur gegen Sc3');
    expect(el.querySelector('.sentence.suggested')).not.toBeNull();
    expect(text(el.querySelector('.note'))).toBe('aus der Stunde');
    expect(text(el.querySelector('.stat'))).toContain('plans.stat.where');
    expect(el.querySelectorAll('app-plan-rule-spots .tools > button').length).toBe(3);   // Ausnahmen, Bearbeiten, Lösen
  });

  it('sagt, wenn eine Regel im Kapitel nicht mehr vorkommt', () => {
    const el: HTMLElement = create(fakeSavedStore([savedRule({ rule: testRule({ hits: 0, total: 0 }) })])).nativeElement;
    expect(text(el.querySelector('.gone'))).toBe('plans.saved.gone');
  });

  it('Bearbeiten: Wortlaut und Notiz gehen beschnitten an den Speicher, leer heißt „kein eigener Wortlaut“', () => {
    const store = fakeSavedStore([savedRule({ text: 'alt', note: null })]);
    const fixture = create(store);
    const c = fixture.componentInstance;
    c.startEdit(store.items()[0]);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('form.edit')).not.toBeNull();
    const drafts = TestBed.inject(PlanOwnDrafts);
    expect(drafts.get(testChapter().chapter, store.items()[0])!.text).toBe('alt');
    c.patch(store.items()[0], { text: '   ', note: ' neu ' });
    c.saveEdit(store.items()[0]);
    const [key, change, done] = store.save.calls.mostRecent().args;
    expect([key, change]).toEqual(['w|f8|Be7|o:Nc3|+', { text: null, note: 'neu' }]);
    done();
    expect(drafts.get(testChapter().chapter, store.items()[0])).toBeNull();
  });

  it('angefangenes Umformulieren übersteht, dass die Ansicht verschwindet, und bleibt in seinem Kapitel', async () => {
    const store = fakeSavedStore([savedRule({ text: 'alt' })]);
    const fixture = create(store);
    fixture.componentInstance.startEdit(store.items()[0]);
    fixture.detectChanges();
    await fixture.whenStable();
    const field = fixture.nativeElement.querySelector('input[name=text]') as HTMLInputElement;
    field.value = 'angefangen';
    field.dispatchEvent(new Event('input'));
    fixture.destroy();

    const again = TestBed.createComponent(PlanSavedListComponent);
    again.componentRef.setInput('chapter', { ...testChapter(), chapter: 'Anderes' });
    again.detectChanges();
    expect(again.nativeElement.querySelector('form.edit')).toBeNull();
    again.componentRef.setInput('chapter', testChapter());
    again.detectChanges();
    await again.whenStable();
    expect((again.nativeElement.querySelector('input[name=text]') as HTMLInputElement).value).toBe('angefangen');
  });

  it('„Wieder lösen“ und „Zurückholen“ geben die Regel an den Speicher', () => {
    const kept = savedRule({ id: 1 });
    const gone = savedRule({ id: 2, key: 'r|Nc3|Nf6', dismissed: true, rule: testChapter().rules[2] });
    const store = fakeSavedStore([kept, gone]);
    const fixture = create(store);
    const el: HTMLElement = fixture.nativeElement;
    const tools = [...el.querySelectorAll<HTMLButtonElement>('.mine app-plan-rule-spots .tools > button')];
    tools[tools.length - 1].click();
    expect(store.release).toHaveBeenCalledWith(kept);

    expect(el.querySelectorAll('.dismissed app-plan-rule').length).toBe(0);   // zugeklappt
    el.querySelector<HTMLButtonElement>('.dismissed > button')!.click();
    fixture.detectChanges();
    el.querySelector<HTMLButtonElement>('.dismissed .back button')!.click();
    expect(store.release).toHaveBeenCalledWith(gone);
  });

  it('„Wieder lösen“ fragt nach, wenn eigener Wortlaut oder Notiz verloren gingen', () => {
    for (const own of [{ text: 'mein Satz', note: null }, { text: null, note: 'aus der Stunde' }]) {
      TestBed.resetTestingModule();
      const store = fakeSavedStore([savedRule(own)]);
      const c = create(store).componentInstance;
      const ask = spyOn(TestBed.inject(ConfirmService), 'ask').and.returnValue(of(false));
      c.release(store.items()[0]);
      expect(ask).toHaveBeenCalledOnceWith('plans.saved.releaseConfirm', undefined, { confirm: 'plans.saved.release' });
      expect(store.release).not.toHaveBeenCalled();
      ask.and.returnValue(of(true));
      c.release(store.items()[0]);
      expect(store.release).toHaveBeenCalledOnceWith(store.items()[0]);
    }
  });
});
