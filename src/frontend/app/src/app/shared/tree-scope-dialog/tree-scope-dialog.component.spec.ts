import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { MatDialog } from '@angular/material/dialog';
import { TreeScope, askTreeScope } from './tree-scope-dialog.component';

/** Rückfrage vor „Als Baum herunterladen“ (1.175.0): ganzer Kurs/ganzes Repertoire oder je Kapitel; Abbrechen = null. */
describe('askTreeScope', () => {
  beforeEach(() => TestBed.configureTestingModule({ providers: [provideNoopAnimations(), provideTranslateService()] }));
  afterEach(() => TestBed.inject(MatDialog).closeAll());

  async function pickAndRead(testId: string | null, kind: 'course' | 'repertoire' = 'course'): Promise<TreeScope | null | undefined> {
    let result: TreeScope | null | undefined;
    askTreeScope(TestBed.inject(MatDialog), kind).subscribe(r => result = r);
    await new Promise(r => setTimeout(r));
    if (testId) (document.querySelector(`[data-testid="${testId}"]`) as HTMLButtonElement).click();
    else TestBed.inject(MatDialog).closeAll();
    await new Promise(r => setTimeout(r, 300));
    return result;
  }

  it('returns chapter for „Je Kapitel ein Baum“', async () => {
    expect(await pickAndRead('tree-scope-chapter')).toBe('chapter');
  });

  it('returns course for the whole course / repertoire', async () => {
    expect(await pickAndRead('tree-scope-course', 'repertoire')).toBe('course');
  });

  it('lässt am Handy einen Seitenrand (94 % der Breite) und liegt nicht mit Fokus auf der ersten Wahl', async () => {
    const open = spyOn(TestBed.inject(MatDialog), 'open').and.callThrough();
    await pickAndRead(null);
    expect(open.calls.mostRecent().args[1]).toEqual(jasmine.objectContaining({ width: '560px', maxWidth: '94vw', autoFocus: 'dialog' }));
  });

  it('returns null when closed without a choice (nothing is downloaded)', async () => {
    expect(await pickAndRead(null)).toBeNull();
  });
});
