import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA } from '@angular/material/dialog';
import { provideTranslateService } from '@ngx-translate/core';
import { SHORTCUTS, ShortcutId } from './shortcuts';
import { ShortcutOverviewComponent } from './shortcut-overview.component';

describe('Übersicht der Tasten', () => {
  function render(active: ReadonlySet<ShortcutId> | null): HTMLElement {
    TestBed.configureTestingModule({ imports: [ShortcutOverviewComponent], providers: [provideTranslateService(), { provide: MAT_DIALOG_DATA, useValue: active }] });
    const f = TestBed.createComponent(ShortcutOverviewComponent);
    f.detectChanges();
    return f.nativeElement;
  }
  const rows = (el: Element) => [...el.querySelectorAll('dl > div')].map(d => d.querySelector('dt')!.textContent + ' ' + [...d.querySelectorAll('.combo')].map(c => c.textContent).join('|'));

  it('oben steht, was hier wirkt, darunter alles', () => {
    const el = render(new Set<ShortcutId>(['star', 'first', 'advance']));
    expect(rows(el.querySelector('.here')!)).toEqual([
      'shortcuts.action.first shortcuts.key.Shift+←|shortcuts.key.Home', 'shortcuts.action.advance shortcuts.key.Space|shortcuts.key.Enter', 'shortcuts.action.star *']);
    expect(rows(el.querySelector('.groups')!).length).toBe(SHORTCUTS.length);
  });

  it('unterscheidet „gerade nichts“ von „nicht eingetragen“', () => {
    expect(render(new Set()).querySelector('.none')!.textContent).toBe('shortcuts.none');
    TestBed.resetTestingModule();
    expect(render(null).querySelector('.none')!.textContent).toBe('shortcuts.unknown');
  });
});
