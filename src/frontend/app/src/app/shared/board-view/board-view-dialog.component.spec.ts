import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA } from '@angular/material/dialog';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { BoardViewDialogComponent } from './board-view-dialog.component';
import { BoardViewService, BoardViewSettings } from './board-view.service';
import { moveName } from './move-name';

describe('BoardViewDialogComponent', () => {
  function render(own: BoardViewSettings, area = 'ownGames') {
    const state = signal(own), changed: BoardViewSettings[] = [];
    TestBed.configureTestingModule({ imports: [BoardViewDialogComponent], providers: [provideNoopAnimations(), provideTranslateService(),
      { provide: BoardViewService, useValue: { device: signal('pc'), notSaved: signal(false), settings: () => state(), reset: () => state.set({}),
        set: (_: string, p: BoardViewSettings) => state.update(s => ({ ...s, ...p })) } },
      { provide: MAT_DIALOG_DATA, useValue: { area, defaults: { evals: true, split: false }, tabs: [{ id: 'moves', label: 'm' }], changed: (p: BoardViewSettings) => changed.push(p) } }] });
    const f = TestBed.createComponent(BoardViewDialogComponent);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    return { f, el, changed, state, reset: () => el.querySelector('button.reset') as HTMLButtonElement, flip: (id: string) => { (el.querySelector(`.set-${id} button`) as HTMLButtonElement).click(); f.detectChanges(); } };
  }

  it('zeigt die Vorgabe, ändert sofort und kennzeichnet nur echte Abweichungen', () => {
    const d = render({});
    expect(d.el.querySelector('.set-evals button')!.getAttribute('aria-checked')).toBe('true');
    expect(d.reset().disabled).toBeTrue();
    d.flip('evals');
    expect(d.changed).toEqual([{ evals: false }]);
    expect(d.el.querySelectorAll('.changed').length).toBe(1);
    d.flip('evals');
    expect(d.el.querySelectorAll('.changed').length).withContext('wieder wie die Vorgabe').toBe(0);
    expect(d.reset().disabled).toBeTrue();
  });

  it('Repertoires: wohin eigene Züge gehen; bei „direkt“ steht, dass es nur für komplett eigene gilt', () => {
    expect(render({}).el.querySelector('.set-save')).toBeNull();
    TestBed.resetTestingModule();
    const d = render({ save: 'direct' }, 'repertoires');
    expect([!!d.el.querySelector('.set-save'), d.el.querySelector('.direct-hint')?.textContent]).toEqual([true, 'boardView.save.directHint']);
    d.state.set({});
    d.f.detectChanges();
    expect(d.el.querySelector('.direct-hint')).toBeNull();
  });

  it('Zurücksetzen gilt auch für die gezogene Brettgröße', () => {
    const d = render({ size: 500, split: true });
    expect(d.el.querySelectorAll('.changed').length).toBe(2);
    d.reset().click();
    d.f.detectChanges();
    expect(d.state()).toEqual({});
    expect(d.changed).toEqual([{ evals: true, split: false }]);
    expect(d.reset().disabled).toBeTrue();
  });
});

describe('moveName', () => {
  it('nennt den Zug vor der Stellung mit Nummer', () => {
    expect(moveName('r/8 b - - 0 3', 'Bc4')).toBe('3.Bc4');
    expect(moveName('r/8 w - - 0 4', 'Nf6')).toBe('3…Nf6');
    expect(moveName('r/8 w - - 0 1', undefined)).toBe('');
  });
});
