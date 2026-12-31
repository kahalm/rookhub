import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { LinkCourseDialogComponent } from './link-course-dialog.component';

describe('LinkCourseDialogComponent', () => {
  it('creates (template AOT-compiles + DI resolves)', async () => {
    await TestBed.configureTestingModule({
      imports: [LinkCourseDialogComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: MatDialogRef, useValue: { close: () => {} } },
        { provide: MAT_DIALOG_DATA, useValue: {} },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(LinkCourseDialogComponent);
    expect(fixture.componentInstance).toBeTruthy();
  });

  describe('Grund des gesperrten Knopfs (d13-rk-kurs-verknuepfen-gesperrt-ohne-grund)', () => {
    function render(candidates: { bookId: number; displayName: string }[]) {
      TestBed.configureTestingModule({
        imports: [LinkCourseDialogComponent],
        providers: [
          provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
          provideTranslateService({ fallbackLang: 'en' }),
          { provide: MatDialogRef, useValue: { close: () => {} } },
          { provide: MAT_DIALOG_DATA, useValue: { bookId: 1, displayName: 'A', currentLinkedBookId: null, currentLinkedName: null, candidates } },
        ],
      });
      const fixture = TestBed.createComponent(LinkCourseDialogComponent);
      return { fixture, el: fixture.nativeElement as HTMLElement };
    }

    it('ohne Auswahl genannt', () => {
      const { fixture, el } = render([{ bookId: 2, displayName: 'B' }]);
      fixture.detectChanges();
      expect(el.querySelector('mat-dialog-actions > .why[role="status"]')!.textContent).toContain('courses.link.needCourse');
      expect((el.querySelector('.link-btn') as HTMLButtonElement).disabled).toBeTrue();
    });

    it('Kursname unter dem Titel statt darin, Auswahl als Pflichtfeld', () => {
      const { fixture, el } = render([{ bookId: 2, displayName: 'B' }]);
      const t = TestBed.inject(TranslateService);
      t.setTranslation('en', { courses: { link: { title: 'Link course' } } });
      t.use('en');
      fixture.detectChanges();
      expect(el.querySelector('[mat-dialog-title]')!.textContent).toBe('Link course');
      expect(el.querySelector('mat-dialog-content > .subtitle')!.textContent).toBe('A');
      expect(el.querySelector('mat-select')!.getAttribute('aria-required')).toBe('true');
    });

    it('mit Auswahl weg, Knopf frei', () => {
      const { fixture, el } = render([{ bookId: 2, displayName: 'B' }]);
      fixture.componentInstance.selected = 2;
      fixture.detectChanges();
      expect(el.querySelector('.why')).toBeNull();
      expect((el.querySelector('.link-btn') as HTMLButtonElement).disabled).toBeFalse();
    });

    it('ohne Kandidaten steht der Grund im Inhalt: weder Knopf noch zweiter Grund', () => {
      const { fixture, el } = render([]);
      fixture.detectChanges();
      expect(el.querySelector('.empty')).not.toBeNull();
      expect(el.querySelector('.link-btn')).toBeNull();
      expect(el.querySelector('.why')).toBeNull();
    });
  });
});
