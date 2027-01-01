import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialog, MatDialogRef } from '@angular/material/dialog';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import type { MergedTreeRepertoire, RepertoireService } from '../../../core/repertoire.service';
import { CreateRepertoireDialogComponent } from '../create-repertoire-dialog.component';
import { WriteTargetDialogComponent, WriteTargetRef, chooseWriteTarget } from './write-target-dialog.component';

const rep = (id: number, over: Partial<MergedTreeRepertoire> = {}): MergedTreeRepertoire =>
  ({ id, name: `Rep ${id}`, shared: false, prep: false, selected: true, pending: false, mainlineCount: 0, ...over });

describe('chooseWriteTarget', () => {
  let onlyColor: jasmine.Spy;
  let setWriteTarget: jasmine.Spy, create: jasmine.Spy, open: jasmine.Spy;

  /** `choice` = Ergebnis des Auswahlfensters, `form` = Ergebnis des Anlegen-Dialogs. */
  function run(repertoires: MergedTreeRepertoire[], choice: unknown, form?: unknown, locked: number[] = [], stillThere = true,
    colors: Record<number, string> = {}) {
    setWriteTarget = jasmine.createSpy('setWriteTarget').and.returnValue(of(null));
    create = jasmine.createSpy('create').and.returnValue(of({ id: 9, name: 'Neu' }));
    onlyColor = jasmine.createSpy('onlyColor');
    open = jasmine.createSpy('open').and.callFake((component: unknown) =>
      ({ componentInstance: component === CreateRepertoireDialogComponent ? { onlyColor: { set: onlyColor } } : {}, afterClosed: () => of(component === CreateRepertoireDialogComponent ? form : choice) }));
    const api = { setWriteTarget, create, list: () => of(repertoires.map(r => ({ id: r.id, ownEditsLocked: locked.includes(r.id), color: colors[r.id] ?? null }))) };
    const out: (WriteTargetRef | null)[] = [];
    chooseWriteTarget(api as unknown as RepertoireService, { open } as unknown as MatDialog, repertoires, 'w', () => stillThere).subscribe(t => out.push(t));
    return out;
  }
  const offered = () => open.calls.first().args[1].data.candidates.map((c: WriteTargetRef) => c.id);

  it('bietet weder geteilte noch Vorbereitungen noch gesperrte an', () => {
    run([rep(1), rep(2, { shared: true }), rep(3, { prep: true }), rep(4), rep(5)], null, undefined, [4]);
    expect(offered()).toEqual([1, 5]);
  });

  it('bietet ein auf die andere Farbe festgelegtes nicht an', () => {
    run([rep(1), rep(2), rep(3)], null, undefined, [], true, { 1: 'w', 2: 'b' });
    expect(offered()).toEqual([1, 3]);
  });

  it('nimmt die Farbe dazu: schon Ziel für Schwarz wird „both“', () => {
    expect(run([rep(1, { writeTarget: 'b' })], 1)).toEqual([{ id: 1, name: 'Rep 1' }]);
    expect(setWriteTarget).toHaveBeenCalledOnceWith(1, 'both');
  });

  it('„nicht mehr schreiben“ schickt die verbleibende Farbe', () => {
    expect(run([rep(1, { writeTarget: 'both' })], 'none')).toEqual([null]);
    expect(setWriteTarget).toHaveBeenCalledOnceWith(1, 'b');
  });

  it('Abbrechen und das schon geltende Ziel ändern nichts', () => {
    expect(run([rep(1, { writeTarget: 'w' })], null)).toEqual([]);
    expect(setWriteTarget).not.toHaveBeenCalled();
    expect(run([rep(1, { writeTarget: 'w' })], 1)).toEqual([]);
    expect(setWriteTarget).not.toHaveBeenCalled();
  });

  it('ist die Seite schon verlassen, geht kein Fenster mehr auf', () => {
    expect(run([rep(1)], 1, undefined, [], false)).toEqual([]);
    expect(open).not.toHaveBeenCalled();
  });

  it('„Neues anlegen“ legt an und macht es zum Ziel; abgebrochen passiert nichts', () => {
    expect(run([], 'new', { name: 'Neu' })).toEqual([{ id: 9, name: 'Neu' }]);
    expect(create).toHaveBeenCalledOnceWith({ name: 'Neu' });
    expect(setWriteTarget).toHaveBeenCalledOnceWith(9, 'w');
    expect(onlyColor).withContext('die andere Farbe steht nicht zur Wahl').toHaveBeenCalledOnceWith('w');
    expect(run([], 'new', undefined)).toEqual([]);
    expect(create).not.toHaveBeenCalled();
  });
});

describe('WriteTargetDialogComponent', () => {
  it('zeigt Kandidaten mit dem geltenden Ziel, „Neues anlegen“ und Tippziele ab 44 px', () => {
    TestBed.configureTestingModule({
      imports: [WriteTargetDialogComponent],
      providers: [provideNoopAnimations(), provideTranslateService(), { provide: MatDialogRef, useValue: { close: () => {} } },
        { provide: MAT_DIALOG_DATA, useValue: { candidates: [{ id: 1, name: 'A' }, { id: 2, name: 'B' }], current: 2 } }],
    });
    const f = TestBed.createComponent(WriteTargetDialogComponent);
    document.body.appendChild(f.nativeElement);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    const rows = [...el.querySelectorAll<HTMLElement>('.rep')];
    expect(rows.map(r => r.getAttribute('aria-pressed'))).toEqual(['false', 'true']);
    expect(rows.every(r => r.getBoundingClientRect().height >= 44)).toBeTrue();
    expect(el.querySelector('.new')).not.toBeNull();
    expect([...el.querySelectorAll('mat-dialog-actions button')].map(b => b.className.match(/\b(stop|new)\b/)?.[0] ?? 'cancel')).toEqual(['cancel', 'stop', 'new']);
    f.nativeElement.remove();
  });
});
