import { TestBed } from '@angular/core/testing';
import { textContrast } from '../../../testing/contrast';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { MergedTreeRepertoire } from '../../../core/repertoire.service';
import { MergedTreeSelectDialogComponent } from './merged-tree-select-dialog.component';

describe('MergedTreeSelectDialogComponent', () => {
  const rep = (id: number, shared: boolean, prep: boolean): MergedTreeRepertoire =>
    ({ id, name: `Rep ${id}`, shared, prep, selected: false, pending: false, mainlineCount: 0 });

  function make(repertoires: MergedTreeRepertoire[], selected: number[], writeTarget?: number) {
    const close = jasmine.createSpy('close');
    TestBed.configureTestingModule({
      imports: [MergedTreeSelectDialogComponent],
      providers: [provideNoopAnimations(), provideTranslateService(), { provide: MatDialogRef, useValue: { close } },
        { provide: MAT_DIALOG_DATA, useValue: { repertoires, selected: new Set(selected), writeTarget, fixed: writeTarget } }],
    });
    const f = TestBed.createComponent(MergedTreeSelectDialogComponent);
    f.detectChanges();
    return { f, close, el: f.nativeElement as HTMLElement };
  }

  it('gruppiert, jedes Repertoire steht genau einmal, leere Gruppen fehlen', () => {
    const { el } = make([rep(1, false, false), rep(2, true, false), rep(3, true, true), rep(4, false, true)], [1]);
    expect(el.querySelectorAll('section').length).toBe(3);
    expect([...el.querySelectorAll('.name')].map(n => n.textContent)).toEqual(['Rep 1', 'Rep 2', 'Rep 3', 'Rep 4']);
    TestBed.resetTestingModule();
    expect(make([rep(1, false, false)], []).el.querySelectorAll('section').length).toBe(1);
  });

  it('„Alle“ und „Keine“ gelten je Gruppe, Übernehmen gibt die Auswahl zurück', () => {
    const { f, close, el } = make([rep(1, false, false), rep(2, false, false), rep(3, true, false)], [3]);
    el.querySelector<HTMLElement>('.all')!.click();
    f.componentInstance.toggle(2, false);
    f.detectChanges();
    el.querySelector<HTMLElement>('.apply')!.click();
    expect([...close.calls.mostRecent().args[0]].sort()).toEqual([1, 3]);
    el.querySelector<HTMLElement>('.none')!.click();
    expect([...f.componentInstance.selected()]).toEqual([3]);
  });

  it('das Schreibziel bleibt angehakt, auch bei „Keine“', () => {
    const { f, el } = make([rep(1, false, false), rep(2, false, false)], [1, 2], 2);
    el.querySelector<HTMLElement>('.none')!.click();
    f.detectChanges();
    expect([...f.componentInstance.selected()]).toEqual([2]);
    expect([...el.querySelectorAll<HTMLInputElement>('input[type=checkbox]')].map(i => i.disabled)).toEqual([false, true]);
  });

  it('das feste Kästchen des Schreibziels bleibt lesbar und der Hinweis nennt den Grund — nur mit Schreibziel', () => {
    const { el } = make([rep(1, false, false), rep(2, false, false)], [1, 2], 2);
    expect(el.querySelector('.hint')!.textContent).toContain('repertoire.mergedTree.chooseHintTarget');
    expect(textContrast(el.querySelector('.mdc-checkbox--disabled ~ label, .rep:last-of-type label')!)).toBeGreaterThanOrEqual(4.5);
    TestBed.resetTestingModule();
    expect(make([rep(1, false, false)], [1]).el.querySelector('.hint')!.textContent).not.toContain('chooseHintTarget');
  });
});
