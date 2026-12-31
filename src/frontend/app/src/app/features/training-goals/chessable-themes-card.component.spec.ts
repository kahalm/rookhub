import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { Subject, of, throwError } from 'rxjs';
import { MenuService } from '../../core/menu.service';
import { SnackbarService } from '../../core/snackbar.service';
import { mountWithComponentStyles, setDarkTheme, textContrast } from '../../testing/contrast';
import { TrainingGoalService } from './training-goals.service';
import { ChessableThemesCardComponent } from './chessable-themes-card.component';

function make() {
  const service = {
    listChessableCourses: jasmine.createSpy('listChessableCourses').and.returnValue(of([
      { courseId: '111', courseName: 'Endgames', totalSeconds: 3600, assignedTheme: null, autoTheme: 'endgame', isAssigned: false },
    ])),
    setChessableCourseTheme: jasmine.createSpy('setChessableCourseTheme').and.returnValue(of({})),
    clearChessableCourseTheme: jasmine.createSpy('clearChessableCourseTheme').and.returnValue(of({})),
  } as any;
  const snackbar = { success: () => {}, warn: () => {} } as any;
  const translate = { instant: (k: string) => k, currentLang: () => 'en', getFallbackLang: () => 'en' } as any;
  return { c: TestBed.configureTestingModule({ providers: [{ provide: MenuService, useValue: { isVisible: () => true } }] })
    .runInInjectionContext(() => new ChessableThemesCardComponent(service, snackbar, translate)), service };
}

describe('ChessableThemesCardComponent', () => {
  it('loads courses on init', () => {
    const { c, service } = make();
    c.ngOnInit();
    expect(service.listChessableCourses).toHaveBeenCalledWith(false);
    expect(c.chessableCourses.length).toBe(1);
  });

  it('toggleUnassignedFilter reloads with the flag', () => {
    const { c, service } = make();
    c.toggleUnassignedFilter(true);
    expect(c.chessableUnassignedOnly).toBeTrue();
    expect(service.listChessableCourses).toHaveBeenCalledWith(true);
  });

  it('selectedTheme capitalizes the stored theme', () => {
    const { c } = make();
    expect(c.selectedTheme({ assignedTheme: 'opening' } as any)).toBe('Opening');
    expect(c.selectedTheme({ assignedTheme: null } as any)).toBeNull();
  });

  it('assignTheme sets a theme, reloads and emits changed', () => {
    const { c, service } = make();
    const emit = spyOn(c.changed, 'emit');
    c.assignTheme({ courseId: '111' } as any, 'Tactics');
    expect(service.setChessableCourseTheme).toHaveBeenCalledWith('111', 'Tactics');
    expect(c.savingCourseId).toBeNull();
    expect(service.listChessableCourses).toHaveBeenCalled();
    expect(emit).toHaveBeenCalled();
  });

  it('assignTheme with null clears the theme', () => {
    const { c, service } = make();
    c.assignTheme({ courseId: '222' } as any, null);
    expect(service.clearChessableCourseTheme).toHaveBeenCalledWith('222');
  });
});

describe('ChessableThemesCardComponent Darstellung (d15)', () => {
  const COURSE = { courseId: '111', courseName: 'Endgames', totalSeconds: 3600, totalLines: 0, assignedTheme: null, autoTheme: null, isAssigned: false };

  function render(courses: unknown[], menuVisible = true) {
    const list = jasmine.createSpy('listChessableCourses').and.returnValue(of(courses));
    TestBed.configureTestingModule({
      imports: [ChessableThemesCardComponent],
      providers: [provideNoopAnimations(), provideRouter([]), provideTranslateService({ fallbackLang: 'en' }),
        { provide: TrainingGoalService, useValue: { listChessableCourses: list } },
        { provide: SnackbarService, useValue: {} },
        { provide: MenuService, useValue: { isVisible: () => menuVisible } }],
    });
    const fixture = TestBed.createComponent(ChessableThemesCardComponent);
    fixture.detectChanges();
    return { fixture, list, el: fixture.nativeElement as HTMLElement };
  }

  it('leer ohne Filter: Satz mit dem Weg über RepCheck, eine Aktion, kein Filter', () => {
    const { el } = render([]);
    expect(el.querySelector('.empty-state')?.textContent).toContain('trainingGoals.chessable.none');
    expect(el.querySelector('.empty-state a')?.getAttribute('href')).toBe('/chessable');
    expect(el.querySelector('.filter-toggle')).toBeNull();
  });

  it('ohne den Menüpunkt Chessable kein Knopf', () => {
    expect(render([], false).el.querySelector('.empty-state a')).toBeNull();
  });

  it('leer mit Filter: „alle haben ein Thema“, der Filter bleibt erreichbar', () => {
    const { fixture, el } = render([]);
    fixture.componentInstance.toggleUnassignedFilter(true);
    fixture.detectChanges();
    expect(el.textContent).toContain('trainingGoals.chessable.noneUnassigned');
    expect(el.querySelector('mat-checkbox.filter-toggle')).not.toBeNull();
    expect(el.querySelector('.empty-state')).toBeNull();
  });

  it('Ladefehler: Meldung mit „Erneut versuchen“ statt „noch keine Zeit erfasst“', () => {
    const { fixture, list, el } = render([]);
    list.and.returnValue(throwError(() => ({ status: 500 })));
    fixture.componentInstance.loadChessableCourses();
    fixture.detectChanges();
    expect(el.querySelector('app-load-error')).not.toBeNull();
    expect(el.querySelector('.empty-state')).toBeNull();

    list.and.returnValue(of([COURSE]));
    (el.querySelector('app-load-error button') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.querySelector('app-load-error')).toBeNull();
    expect(el.querySelectorAll('.course-list li').length).toBe(1);
  });

  it('Haken heraus bei leerer gefilterter Liste: das Kästchen bleibt beim Nachladen dasselbe Element', () => {
    const { fixture, list, el } = render([COURSE]);
    const box = el.querySelector('mat-checkbox.filter-toggle')!;
    const input = box.querySelector('input')!;
    list.and.returnValue(of([]));
    input.click();
    fixture.detectChanges();
    const answer = new Subject<unknown[]>();
    list.and.returnValue(answer);
    input.click();
    fixture.detectChanges();
    expect(el.querySelector('mat-checkbox.filter-toggle')).withContext('während des Ladens').toBe(box);
    answer.next([COURSE]);
    fixture.detectChanges();
    expect(el.querySelector('mat-checkbox.filter-toggle')).withContext('danach').toBe(box);
  });

  it('Erklärung steht im ? am Titel, nicht als Absatz', () => {
    const { el } = render([COURSE]);
    expect(el.querySelector('mat-card-title app-help-hint')).not.toBeNull();
    expect(el.querySelector('p.intro')).toBeNull();
  });

  it('Filter ist ein mat-checkbox mit 44 px Höhe und lädt gefiltert', () => {
    const { el, list } = render([COURSE]);
    const box = el.querySelector('mat-checkbox.filter-toggle') as HTMLElement;
    expect(box.getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
    (box.querySelector('input') as HTMLInputElement).click();
    expect(list.calls.mostRecent().args).toEqual([true]);
  });

  it('leise Texte: mindestens 4,5:1 auf der Karte, hell und dunkel', () => {
    const was = setDarkTheme(false);
    const clean = mountWithComponentStyles(ChessableThemesCardComponent,
      '<div class="probe course-list"><p class="muted">x</p><span class="c-id">#1</span></div>', 'var(--mat-sys-surface-container-low)');
    try {
      for (const dark of [false, true]) {
        setDarkTheme(dark);
        for (const e of Array.from(document.querySelectorAll('.probe > *'))) expect(textContrast(e)).withContext(e.className).toBeGreaterThanOrEqual(4.5);
      }
    } finally { clean(); setDarkTheme(was); }
  });
});
