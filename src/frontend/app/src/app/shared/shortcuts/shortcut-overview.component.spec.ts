import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA } from '@angular/material/dialog';
import { provideTranslateService } from '@ngx-translate/core';
import { useRealTranslations } from '../../testing/real-translations';
import { loadChosenKeys } from './shortcut-storage';
import { LaterShortcuts, SHORTCUTS, ShortcutId, applyChosenKeys, shortcutOf } from './shortcuts';
import { ShortcutOverviewComponent } from './shortcut-overview.component';

describe('Übersicht der Tasten', () => {
  const STORE = 'rookhub_shortcuts';
  let f: ComponentFixture<ShortcutOverviewComponent>;
  beforeEach(() => { localStorage.removeItem(STORE); applyChosenKeys({}); });
  afterEach(() => { localStorage.removeItem(STORE); applyChosenKeys({}); });

  function render(active: ReadonlySet<ShortcutId> | null, later: LaterShortcuts | null = null): HTMLElement {
    TestBed.configureTestingModule({ imports: [ShortcutOverviewComponent], providers: [provideTranslateService(), { provide: MAT_DIALOG_DATA, useValue: active && { now: active, later } }] });
    f = TestBed.createComponent(ShortcutOverviewComponent);
    f.detectChanges();
    return f.nativeElement;
  }
  const rows = (el: Element) => [...el.querySelectorAll('dl > div')].map(d => d.querySelector('dt')!.textContent + ' ' + [...d.querySelectorAll('.combo')].map(c => c.textContent).join('|'));

  it('oben steht, was hier wirkt, darunter alles', () => {
    const el = render(new Set<ShortcutId>(['star', 'first', 'advance']));
    expect(rows(el.querySelector('.here')!)).toEqual([
      'shortcuts.action.first shortcuts.key.Shift+←|shortcuts.key.Home', 'shortcuts.action.advance shortcuts.key.Space|shortcuts.key.Enter', 'shortcuts.action.star *']);
    expect(el.querySelectorAll('.groups .entry').length).toBe(SHORTCUTS.length);
  });

  it('Taste P heißt wie der Schalter, den sie umlegt', async () => {
    TestBed.configureTestingModule({ providers: [provideTranslateService()] });
    for (const lang of ['en', 'de', 'hr', 'hu']) {
      const t = await useRealTranslations(lang);
      expect(t.instant('shortcuts.action.privateTry').startsWith(t.instant('analysisRoom.private.toggle'))).withContext(lang).toBeTrue();
    }
  });

  it('unterscheidet „gerade nichts“ von „nicht eingetragen“', () => {
    expect(render(new Set()).querySelector('.none')!.textContent).toBe('shortcuts.none');
    TestBed.resetTestingModule();
    expect(render(null).querySelector('.none')!.textContent).toBe('shortcuts.unknown');
  });

  it('nennt vor dem Lösen die Tasten für danach', () => {
    const here = render(new Set(), { when: 'solved', keys: ['previous', 'next'] }).querySelector('.here')!;
    expect(here.querySelector('.later')!.textContent).toBe('shortcuts.later.solved');
    expect(rows(here)).toEqual(['shortcuts.action.previous ←', 'shortcuts.action.next →']);
    expect(here.textContent).not.toContain('shortcuts.none');
  });

  const set = (id: ShortcutId, key: string, more: KeyboardEventInit = {}) => {
    (f.nativeElement as Element).querySelector<HTMLElement>(`.keys[data-id="${id}"]`)!.click();
    f.detectChanges();
    const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more });
    document.body.dispatchEvent(e);
    f.detectChanges();
    return e;
  };
  const stored = () => JSON.parse(localStorage.getItem(STORE) ?? 'null');

  it('Taste antippen, neue drücken: gilt sofort, wird gespeichert und lässt sich zurücknehmen', () => {
    localStorage.setItem(STORE, '{"ausNeuererFassung":"y"}');
    const el = render(null), outside = jasmine.createSpy('outside');
    window.addEventListener('keydown', outside);
    expect(set('hint', 't').defaultPrevented).toBeTrue();
    window.removeEventListener('keydown', outside);
    expect(outside).withContext('Fenster und Seite sehen den Druck nicht').not.toHaveBeenCalled();
    expect([shortcutOf({ key: 't' }), shortcutOf({ key: 'h' })]).toEqual(['hint', null]);
    expect(stored()).toEqual({ ausNeuererFassung: 'y', hint: 't' });
    applyChosenKeys({}); loadChosenKeys();
    expect(shortcutOf({ key: 't' })).withContext('nach dem Neuladen').toBe('hint');
    f.detectChanges();
    el.querySelector<HTMLElement>('.reset')!.click();
    f.detectChanges();
    expect(stored()).toEqual({ ausNeuererFassung: 'y' });
    expect(el.querySelector('.reset, .reset-all')).toBeNull();
  });

  it('belegte Taste: erst fragen, dann tauschen', () => {
    const el = render(null);
    set('hint', 's');
    expect(el.querySelector('.ask p')!.textContent).toBe('shortcuts.swap');
    expect(stored()).toBeNull();
    el.querySelector<HTMLElement>('.ask .yes')!.click();
    f.detectChanges();
    expect(stored()).toEqual({ hint: 's', skip: 'h' });
    expect(el.querySelector('.ask')).toBeNull();
  });

  it('Esc bricht ab, eine unmögliche Taste wird erklärt', () => {
    const el = render(null);
    set('hint', 'Escape');
    expect(el.querySelector('.press, .ask')).toBeNull();
    set('hint', 's', { ctrlKey: true });
    expect(el.querySelector('.ask')!.textContent).toContain('shortcuts.unusable');
    expect(stored()).toBeNull();
  });
});
