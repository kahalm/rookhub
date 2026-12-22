import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialog, MatDialogRef } from '@angular/material/dialog';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { MergedTreeRepertoire } from '../../../core/repertoire.service';
import { TrainLinesDialogComponent, openTrainLinesDialog } from './train-lines-dialog.component';

describe('TrainLinesDialogComponent', () => {
  const rep = (id: number, mainlineCount: number): MergedTreeRepertoire =>
    ({ id, name: `Rep ${id}`, shared: false, prep: false, selected: true, pending: false, mainlineCount });

  function make() {
    const close = jasmine.createSpy('close');
    TestBed.configureTestingModule({
      imports: [TrainLinesDialogComponent],
      providers: [provideNoopAnimations(), provideTranslateService(), { provide: MatDialogRef, useValue: { close } },
        { provide: MAT_DIALOG_DATA, useValue: [rep(1, 12), rep(2, 1)] }],
    });
    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('de', { repertoire: { mergedTree: { repeatCount: 'bis zu {{count}} Linien', repeatCountOne: 'bis zu {{count}} Linie' } } });
    translate.use('de');
    const f = TestBed.createComponent(TrainLinesDialogComponent);
    document.body.appendChild(f.nativeElement);
    f.detectChanges();
    return { f, close, el: f.nativeElement as HTMLElement };
  }

  it('nennt je Repertoire Name und „bis zu N“, mit Einzahl', () => {
    const { f, el } = make();
    const rows = [...el.querySelectorAll<HTMLElement>('.rep')];
    expect(rows.map(r => r.querySelector('.name')!.textContent)).toEqual(['Rep 1', 'Rep 2']);
    expect(rows.map(r => r.querySelector('.count')!.textContent)).toEqual(['bis zu 12 Linien', 'bis zu 1 Linie']);
    expect(rows.every(r => r.getBoundingClientRect().height >= 44)).toBeTrue();
    f.nativeElement.remove();
  });

  it('ein Klick schließt mit der Id', async () => {
    const { f, close, el } = make();
    el.querySelectorAll<HTMLElement>('.rep')[1].click();
    expect(close.calls.mostRecent().args[0]).toBe(2);
    f.nativeElement.remove();
  });

  it('Abbrechen ergibt null', () => {
    const dialog = { open: () => ({ afterClosed: () => of('') }) } as unknown as MatDialog;
    let result: number | null | undefined;
    openTrainLinesDialog(dialog, [rep(1, 1)]).subscribe(r => (result = r));
    expect(result).toBeNull();
  });
});
