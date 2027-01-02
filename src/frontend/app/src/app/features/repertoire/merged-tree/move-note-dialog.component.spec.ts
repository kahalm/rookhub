import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialog, MatDialogRef } from '@angular/material/dialog';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { MoveNoteDialogComponent, openMoveNoteDialog } from './move-note-dialog.component';

describe('MoveNoteDialogComponent', () => {
  it('zeigt, was am Zug steht; ein zweiter Tipp nimmt ein Zeichen zurück', () => {
    const close = jasmine.createSpy('close');
    TestBed.configureTestingModule({ imports: [MoveNoteDialogComponent], providers: [provideNoopAnimations(), provideTranslateService(),
      { provide: MAT_DIALOG_DATA, useValue: { san: 'Nf3', note: { sign: '!', evaluation: null, comment: 'Zentrum' } } },
      { provide: MatDialogRef, useValue: { close } }] });
    const f = TestBed.createComponent(MoveNoteDialogComponent);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    const button = (text: string) => [...el.querySelectorAll<HTMLButtonElement>('.symbols button')].find(b => b.textContent!.trim() === text)!;
    const area = el.querySelector('textarea')!;
    document.body.appendChild(el);
    try { expect(getComputedStyle(button('⩲')).fontFamily).toContain('RookHub Symbols'); } finally { el.remove(); }
    expect(button('!').getAttribute('aria-pressed')).toBe('true');
    expect(area.value).toBe('Zentrum');
    button('!').click();
    button('±').click();
    area.value = '  Raum  ';
    area.dispatchEvent(new Event('input'));
    el.querySelector<HTMLButtonElement>('.done')!.click();
    expect(close).toHaveBeenCalledOnceWith({ sign: null, evaluation: '±', comment: 'Raum' });
  });

  // Handgespiegelt von `OwnLineNotes` (Server, dort ebenfalls mit literalen Werten geprüft).
  it('bietet genau die Zeichen an, die der Server schreibt', () => {
    TestBed.configureTestingModule({ imports: [MoveNoteDialogComponent], providers: [provideNoopAnimations(), provideTranslateService(),
      { provide: MAT_DIALOG_DATA, useValue: { san: 'e4', note: {} } }, { provide: MatDialogRef, useValue: {} }] });
    const page = TestBed.createComponent(MoveNoteDialogComponent).componentInstance;
    expect(page.signs.map(s => s[0]) as string[]).toEqual(['!!', '!', '!?', '?!', '?', '??']);
    expect(page.evaluations.map(e => e[0]) as string[]).toEqual(['+−', '±', '⩲', '=', '∞', '⩱', '∓', '−+']);
    expect(page.max).toBe(2000);
  });

  it('am Rechner steht der Cursor gleich im Kommentar (Taste „n“)', () => {
    const open = jasmine.createSpy('open').and.returnValue({ afterClosed: () => of(undefined) });
    openMoveNoteDialog({ open } as unknown as MatDialog, { san: 'e4', note: {} });
    expect(open.calls.mostRecent().args[1].autoFocus).toBe(matchMedia('(pointer: coarse)').matches ? 'dialog' : 'textarea');
  });
});
