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

  it('returns null when closed without a choice (nothing is downloaded)', async () => {
    expect(await pickAndRead(null)).toBeNull();
  });
});
