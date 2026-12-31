import { of } from 'rxjs';
import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { CourseService } from '../courses/course.service';
import { SnackbarService } from '../../core/snackbar.service';
import { WeeklyService } from './weekly.service';
import { WeeklyFromChapterDialogComponent } from './weekly-from-chapter-dialog.component';

describe('WeeklyFromChapterDialogComponent search filters', () => {
  let component: WeeklyFromChapterDialogComponent;

  beforeEach(() => {
    const ref = { close: () => {} } as any;
    const data = { date: '2026-07-10', time: '19:00' } as any;
    component = new WeeklyFromChapterDialogComponent(ref, data, {} as any, {} as any, {} as any, {} as any);
    component.books = [
      { bookId: 1, displayName: 'Tactics Booster', puzzleCount: 100 } as any,
      { bookId: 2, displayName: 'Endgame Essentials', puzzleCount: 50 } as any,
      { bookId: 3, displayName: 'Attacking Chess', puzzleCount: 30 } as any,
    ];
    component.chapters = [
      { index: 0, name: 'Pins', puzzleCount: 10 } as any,
      { index: 1, name: 'Forks', puzzleCount: 8 } as any,
      { index: 2, name: null, puzzleCount: 5 } as any,
    ];
  });

  it('returns all books when the filter is empty', () => {
    expect(component.filteredBooks.length).toBe(3);
  });

  it('filters books by displayName case-insensitively', () => {
    component.bookFilter = 'end';
    expect(component.filteredBooks.map(b => b.bookId)).toEqual([2]);
  });

  it('filters chapters by name and tolerates a null chapter name', () => {
    component.chapterFilter = 'for';
    expect(component.filteredChapters.map(c => c.index)).toEqual([1]);
  });

  it('resets the book filter when the panel closes', () => {
    component.bookFilter = 'end';
    component.onBookPanelToggle(false);
    expect(component.bookFilter).toBe('');
  });

  it('clears the chapter filter when the book changes', () => {
    component.chapterFilter = 'pin';
    component.bookId = null;
    component.onBookChange();
    expect(component.chapterFilter).toBe('');
  });
});

describe('WeeklyFromChapterDialogComponent Termin als UTC', () => {
  it('create schickt die eingegebene Wandzeit als UTC-ISO mit Z', () => {
    const weekly = { createFromChapter: jasmine.createSpy('createFromChapter').and.returnValue(of({ id: 9 })) };
    const ref = { close: jasmine.createSpy('close') };
    const c = new WeeklyFromChapterDialogComponent(ref as any, { date: '2026-07-10', time: '19:00' } as any,
      {} as any, weekly as any, {} as any, {} as any);
    c.bookId = 1;
    c.chapterIndex = 0;
    c.create();
    expect(weekly.createFromChapter.calls.mostRecent().args[2]).toBe(new Date(2026, 6, 10, 19, 0).toISOString());
    expect(ref.close).toHaveBeenCalled();
  });
});

describe('WeeklyFromChapterDialogComponent Vorbelegung aus dem Kapitel', () => {
  // Aus dem ⋮-Menü eines Kapitels auf der Kursseite: Buch und Kapitel stehen schon, Termin und Titel bleiben frei.
  function open(data: any) {
    const courses = {
      getCourses: () => of([{ bookId: 7, displayName: 'Kurs', puzzleCount: 20 }]),
      getChapters: jasmine.createSpy('getChapters').and.returnValue(of([
        { index: 0, name: 'Pins', puzzleCount: 10 }, { index: 3, name: 'Forks', puzzleCount: 8 },
      ])),
    };
    const c = new WeeklyFromChapterDialogComponent({ close: () => {} } as any, data, courses as any, {} as any, {} as any, {} as any);
    c.ngOnInit();
    return { c, courses };
  }

  it('wählt Buch und Kapitel vor, Termin aus den Daten', () => {
    const { c, courses } = open({ date: '2026-10-16', time: '18:30', bookId: 7, chapterIndex: 3 });
    expect(courses.getChapters).toHaveBeenCalledWith(7);
    expect(c.bookId).toBe(7);
    expect(c.chapterIndex).toBe(3);
    expect(c.date).toBe('2026-10-16');
    expect(c.time).toBe('18:30');
    expect(c.title).toBe('');
    expect(c.canCreate()).toBeTrue();
  });

  it('ein unbekanntes Kapitel wird nicht vorgewählt, ein unbekanntes Buch gar nicht geladen', () => {
    expect(open({ date: '2026-10-16', time: '18:30', bookId: 7, chapterIndex: 9 }).c.chapterIndex).toBeNull();
    const { c, courses } = open({ date: '2026-10-16', time: '18:30', bookId: 99, chapterIndex: 0 });
    expect(c.bookId).toBeNull();
    expect(courses.getChapters).not.toHaveBeenCalled();
  });
});

// d7-rk-gesperrter-knopf-ohne-grund: gesperrtes „Anlegen“ nennt, was fehlt (DESIGN 5.4).
describe('WeeklyFromChapterDialogComponent Grund für gesperrtes Anlegen', () => {
  it('nennt der Reihe nach Buch, Kapitel, Termin — und nichts, wenn alles gewählt ist', () => {
    const c = new WeeklyFromChapterDialogComponent({ close: () => {} } as any, { date: '2026-07-10', time: '19:00' } as any,
      {} as any, {} as any, {} as any, {} as any);
    expect(c.blockReason).toBe('weekly.fromChapter.needBook');
    c.bookId = 1;
    expect(c.blockReason).toBe('weekly.fromChapter.needChapter');
    c.chapterIndex = 0;
    c.date = '';
    expect(c.blockReason).toBe('weekly.fromChapter.needSchedule');
    c.date = '2026-07-10';
    expect(c.blockReason).toBeNull();
    expect(c.canCreate()).toBeTrue();
  });

  it('Vorlage: Grundzeile in der Knopfleiste, KEIN doppelter Hinweis „erst ein Buch“ am Kapitelfeld (d9)', async () => {
    const src = await (await fetch('/base/src/app/features/weekly/weekly-from-chapter-dialog.component.ts')).text();
    expect(src).toMatch(/@if \(blockReason && !saving\) \{ <span class="why" role="status">/);
    expect(src).not.toContain('pickBookFirst');
  });

  // UI-Sweep 2026-11-10 (d10-rk-wochenpost-optional-im-label)
  it('„Optional“ steht als Hinweis unter Titel und Beschreibung, nicht im Label (DESIGN 5.6)', async () => {
    for (const file of ['weekly-from-chapter-dialog.component.ts', 'weekly-list.component.ts']) {
      const src = await (await fetch('/base/src/app/features/weekly/' + file)).text();
      expect(src).withContext(file).not.toMatch(/weekly\.fields\.(title|description)Optional/);
      const fields = src.split('<mat-form-field').filter(f => /'weekly\.fields\.(title|description)'/.test(f));
      expect(fields.length).withContext(file).toBeGreaterThan(0);
      for (const f of fields) {
        expect(f.slice(0, f.indexOf('</mat-form-field>'))).withContext(file)
          .toContain("<mat-hint>{{ 'common.optional' | translate }}</mat-hint>");
      }
    }
    const load = async (l: string) => {
      for (const url of [`/i18n/${l}.json`, `/base/i18n/${l}.json`]) {
        const res = await fetch(url);
        if (res.ok) return res.json();
      }
      throw new Error(l + '.json nicht ladbar');
    };
    const [de, en] = await Promise.all(['de', 'en'].map(load));
    expect(de.weekly.fields.title).toBe('Titel');
    expect(de.weekly.fields.description).toBe('Beschreibung');
    expect(en.weekly.fields.title).toBe('Title');
  });
});

describe('WeeklyFromChapterDialogComponent Pflichtfelder', () => {
  it('Buch und Kapitel sind als Pflichtfelder ausgezeichnet', () => {
    TestBed.configureTestingModule({
      imports: [WeeklyFromChapterDialogComponent],
      providers: [provideNoopAnimations(), provideTranslateService(),
        { provide: MatDialogRef, useValue: { close: () => {} } }, { provide: MAT_DIALOG_DATA, useValue: { date: '2026-07-10', time: '19:00' } },
        { provide: CourseService, useValue: { getCourses: () => of([]) } }, { provide: WeeklyService, useValue: {} },
        { provide: SnackbarService, useValue: {} }],
    });
    const f = TestBed.createComponent(WeeklyFromChapterDialogComponent);
    f.detectChanges();
    expect([...(f.nativeElement as HTMLElement).querySelectorAll('mat-select')].map(s => s.getAttribute('aria-required'))).toEqual(['true', 'true']);
  });
});
