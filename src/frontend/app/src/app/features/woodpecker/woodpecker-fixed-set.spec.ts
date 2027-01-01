import { CUSTOM_ELEMENTS_SCHEMA } from '@angular/core';
import { WoodpeckerTogetherComponent } from './woodpecker-together.component';
import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialog, MatDialogRef } from '@angular/material/dialog';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { of, Subject } from 'rxjs';
import { OfflineQueueService } from '../../core/offline-queue.service';
import { SnackbarService } from '../../core/snackbar.service';
import { ConfirmService } from '../../shared/confirm-dialog/confirm-dialog.component';
import { CourseChapter, CourseListItem, CourseService } from '../courses/course.service';
import { EbookService } from '../ebooks/ebook.service';
import { WoodpeckerCreateDialogComponent } from './woodpecker-create-dialog.component';
import { WoodpeckerFinishService } from './woodpecker-finish.service';
import { WoodpeckerListComponent } from './woodpecker-list.component';
import { WoodpeckerSourcePickerComponent } from './woodpecker-source-picker.component';
import { woodpeckerCycleStats, woodpeckerDailyGoal, woodpeckerSchedule } from './woodpecker-stats.util';
import { isOpenEndedCycle, isOverdue, nextCycleDays, WoodpeckerCycle, WoodpeckerPlan, WoodpeckerService } from './woodpecker.service';

const DAY = 86_400_000;
const at = (d: number, h = 12) => new Date(2026, 10, d, h).getTime();

const fixedPlan = (cycle: Partial<WoodpeckerCycle> = {}, over: Partial<WoodpeckerPlan> = {}): WoodpeckerPlan => ({
  id: 5, name: 'Satz', createdAt: '', completedAt: null, books: [], mode: 'fixed', setSize: 500, availableCount: 500, currentCycle: 1,
  maxCycles: 7, status: 'solving', nextCycleAt: null, nextTargetDays: 6, todayAttempted: 4,
  cycles: [{ number: 1, targetDays: null, deadline: null, startedAt: new Date(at(1)).toISOString(), finishedAt: null,
    attempted: 140, solved: 100, timeSeconds: 4000, ...cycle }], ...over,
});

const chapter = (index: number, name: string | null, puzzleCount: number) => ({ index, name, puzzleCount } as CourseChapter);
const course = (bookId: number, puzzleCount: number) => ({ bookId, displayName: `Kurs ${bookId}`, puzzleCount } as CourseListItem);

// Der Bereich „gemeinsam“ hat eigene Tests (woodpecker-together.spec.ts) und eigene Abrufe.
const withoutTogether = () => TestBed.overrideComponent(WoodpeckerListComponent, { remove: { imports: [WoodpeckerTogetherComponent] }, add: { schemas: [CUSTOM_ELEMENTS_SCHEMA] } });

describe('Woodpecker „Fester Satz“: Rechnung ohne Frist', () => {
  it('kein Soll, kein Zeitplan, nie überfällig; offen und Ende aus dem Tempo', () => {
    const p = fixedPlan();
    expect(isOpenEndedCycle(p)).toBeTrue();
    expect(isOverdue(null)).toBeFalse();
    expect(woodpeckerSchedule(p, at(10))).toBeNull();
    expect(woodpeckerDailyGoal(p, at(10))).toEqual(jasmine.objectContaining({ today: 4, target: null }));
    const s = woodpeckerCycleStats(p, at(10))!;
    expect(s.open).toBe(360);
    expect(s.onTrack).toBeNull();
    expect(new Date(s.etaIso!).getTime()).toBeGreaterThan(at(30));
    expect(nextCycleDays(p)).toBe(6);
  });

  it('Ende erst ab 10 Aufgaben und 2 Tagen; Archivzeit zählt nicht zum Tempo', () => {
    expect(woodpeckerCycleStats(fixedPlan({ attempted: 9 }), at(5))!.etaIso).toBeNull();
    expect(woodpeckerCycleStats(fixedPlan(), at(1, 20))!.etaIso).toBeNull();
    const eta = (paused: number) => new Date(woodpeckerCycleStats(fixedPlan({ pausedSeconds: paused }), at(15))!.etaIso!).getTime();
    expect(eta(10 * DAY / 1000)).toBeLessThan(eta(0));
  });
});

describe('WoodpeckerSourcePickerComponent', () => {
  function setup() {
    const courses = jasmine.createSpyObj<CourseService>('CourseService', ['getChapters']);
    courses.getChapters.and.returnValue(of([chapter(0, 'A', 10), chapter(1, 'B', 20), chapter(2, null, 5)]));
    const ebooks = jasmine.createSpyObj<EbookService>('EbookService', ['list', 'createCourse']);
    TestBed.configureTestingModule({ imports: [WoodpeckerSourcePickerComponent], providers: [
      provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
      { provide: CourseService, useValue: courses }, { provide: EbookService, useValue: ebooks },
      { provide: SnackbarService, useValue: { warn: () => {}, success: () => {} } },
    ] });
    const f = TestBed.createComponent(WoodpeckerSourcePickerComponent);
    f.componentRef.setInput('courses', [course(1, 35), course(2, 100)]);
    const emitted: unknown[] = [];
    f.componentInstance.selectionChange.subscribe(s => emitted.push(s));
    f.detectChanges();
    return { f, c: f.componentInstance, courses, ebooks, last: () => emitted[emitted.length - 1] };
  }

  it('ganze Kurse und Kapitel gemischt; Summe läuft mit; alle Kapitel = ganzer Kurs', () => {
    const { c, courses, last } = setup();
    c.toggleCourse(2, true);
    c.toggleExpand(1);
    expect(courses.getChapters).toHaveBeenCalledTimes(1);
    c.toggleChapter(1, chapter(2, null, 5), true);
    expect(last()).toEqual({ sources: [{ bookId: 2, chapters: null }, { bookId: 1, chapters: [''] }], puzzles: 105, books: 2 });
    expect(c.isPartial(1)).toBeTrue();
    c.toggleChapter(1, chapter(0, 'A', 10), true);
    c.toggleChapter(1, chapter(1, 'B', 20), true);
    expect(c.isWhole(1)).toBeTrue();
    c.toggleChapter(1, chapter(1, 'B', 20), false);
    expect(last()).toEqual({ sources: [{ bookId: 2, chapters: null }, { bookId: 1, chapters: ['A', ''] }], puzzles: 115, books: 2 });
    c.toggleCourse(1, false);
    c.toggleCourse(2, false);
    expect(last()).toEqual({ sources: [], puzzles: 0, books: 0 });
  });

  it('Aufklappen am unteren Rand holt die Kapitel ins Bild, Zuklappen rollt nicht', async () => {
    const { f, courses } = setup();
    const later = new Subject<CourseChapter[]>();
    courses.getChapters.and.returnValue(later);
    f.componentRef.setInput('courses', Array.from({ length: 8 }, (_, i) => course(i + 1, 35)));
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    el.style.cssText = 'display: block; height: 240px; overflow-y: auto';
    const real = Element.prototype.scrollIntoView;
    const spy = spyOn(Element.prototype, 'scrollIntoView').and.callFake(function (this: Element, o?: boolean | ScrollIntoViewOptions) {
      real.call(this, { ...(o as ScrollIntoViewOptions), behavior: 'auto' });
    });
    const expand = el.querySelectorAll<HTMLButtonElement>('.expand')[4];
    el.scrollTop = expand.getBoundingClientRect().bottom - el.getBoundingClientRect().bottom;   // Zeile am unteren Rand
    expand.click();
    f.detectChanges();
    await f.whenStable();
    later.next([chapter(0, 'A', 10), chapter(1, 'B', 20)]);
    f.detectChanges();
    await f.whenStable();
    const box = el.getBoundingClientRect(), first = el.querySelector('.chapter')!.getBoundingClientRect();
    expect(first.top).toBeGreaterThanOrEqual(box.top);
    expect(first.bottom).toBeLessThanOrEqual(box.bottom);
    spy.calls.reset();
    const top = el.scrollTop;
    expand.click();
    f.detectChanges();
    await f.whenStable();
    expect(spy).not.toHaveBeenCalled();
    expect(el.scrollTop).toBe(top);
    // Passt alles ins Bild, bleibt die Liste stehen.
    el.scrollTop = 0;
    el.style.height = '800px';
    el.querySelectorAll<HTMLButtonElement>('.expand')[0].click();
    f.detectChanges();
    await f.whenStable();
    expect(spy).not.toHaveBeenCalled();
  });

  it('E-Book: vorhandener Kurs bleibt unverändert, wird gemeldet und ganz gewählt', () => {
    const { c, ebooks, last } = setup();
    ebooks.list.and.returnValue(of({ items: [{ id: 7, diagramState: 'done', diagramCount: 3 }, { id: 8, diagramState: 'unsupported', diagramCount: 0 }] } as any));
    c.searchEbooks(' taktik ');
    expect(c.ebooks()!.map(b => b.id)).toEqual([7]);
    ebooks.createCourse.and.returnValue(of({ bookId: 9, displayName: 'E', puzzleCount: 3 } as any));
    const added = jasmine.createSpy();
    c.courseAdded.subscribe(added);
    c.addEbook(c.ebooks()![0]);
    expect(ebooks.createCourse).toHaveBeenCalledOnceWith(7, true);
    expect(added).toHaveBeenCalledOnceWith({ bookId: 9, displayName: 'E', puzzleCount: 3 });
    expect(last()).toEqual({ sources: [{ bookId: 9, chapters: null }], puzzles: 3, books: 1 });
  });
});

describe('WoodpeckerCreateDialogComponent: Art des Trainings', () => {
  it('Vorgabe „sammeln“; fester Satz sendet Quellen, Auswahl überlebt das Umschalten, Höchstgröße sperrt', () => {
    const service = jasmine.createSpyObj<WoodpeckerService>('WoodpeckerService', ['create', 'createFixed']);
    service.createFixed.and.returnValue(new Subject());
    TestBed.configureTestingModule({ imports: [WoodpeckerCreateDialogComponent], providers: [
      provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
      { provide: MAT_DIALOG_DATA, useValue: { mode: 'create', current: [fixedPlan()] } }, { provide: MatDialogRef, useValue: { close: () => {} } },
      { provide: CourseService, useValue: { getCourses: () => of([course(1, 35), course(2, 20_000)]) } },
      { provide: EbookService, useValue: {} }, { provide: WoodpeckerService, useValue: service }, { provide: SnackbarService, useValue: {} },
    ] });
    const f = TestBed.createComponent(WoodpeckerCreateDialogComponent);
    f.detectChanges();
    const c = f.componentInstance, el = f.nativeElement as HTMLElement;
    expect(c.kind()).toBe('collect');
    expect(el.querySelector('app-woodpecker-source-picker')).toBeNull();
    c.setKind('fixed');
    f.detectChanges();
    expect(el.querySelector('.courses')).toBeNull();
    // d13: „Optional“ als Hinweis unter dem Feld statt im Label (DESIGN 5.6).
    expect(el.querySelector('.set-name mat-label')!.textContent).toContain('woodpecker.share.name');
    expect(el.querySelector('.set-name mat-hint')!.textContent).toContain('common.optional');
    expect(c.canSave()).toBeFalse();
    const boxes = () => el.querySelectorAll<HTMLInputElement>('app-woodpecker-source-picker .course input');
    boxes()[0].click();
    f.detectChanges();
    c.setKind('collect'); f.detectChanges();
    c.setKind('fixed'); f.detectChanges();
    expect(boxes()[0].checked).toBeTrue();
    boxes()[1].click();
    expect(c.canSave()).toBeFalse();   // 20 035 > 10 000
    boxes()[1].click();
    c.save();
    expect(service.create).not.toHaveBeenCalled();
    expect(service.createFixed).toHaveBeenCalledOnceWith([{ bookId: 1, chapters: null }], jasmine.any(String), true, '');
  });
});

describe('WoodpeckerFinishService', () => {
  function setup(opts: { pending?: boolean[]; fresh?: WoodpeckerPlan; answer?: boolean } = {}) {
    const service = jasmine.createSpyObj<WoodpeckerService>('WoodpeckerService', ['get', 'finishSet']);
    service.get.and.returnValue(of(opts.fresh ?? fixedPlan()));
    const done = fixedPlan({}, { setSize: 140, status: 'break' });
    service.finishSet.and.returnValue(of(done));
    const queue = jasmine.createSpyObj<OfflineQueueService>('OfflineQueueService', ['has', 'flushAndWait']);
    queue.has.and.returnValues(...(opts.pending ?? [false]));
    queue.flushAndWait.and.resolveTo();
    const confirm = jasmine.createSpyObj<ConfirmService>('ConfirmService', ['ask']);
    confirm.ask.and.returnValue(of(opts.answer ?? true));
    const snackbar = jasmine.createSpyObj<SnackbarService>('SnackbarService', ['warn']);
    TestBed.configureTestingModule({ providers: [provideTranslateService({ fallbackLang: 'en' }),
      { provide: WoodpeckerService, useValue: service }, { provide: OfflineQueueService, useValue: queue },
      { provide: ConfirmService, useValue: confirm }, { provide: SnackbarService, useValue: snackbar }] });
    return { s: TestBed.inject(WoodpeckerFinishService), service, queue, confirm, snackbar, done };
  }

  it('fragt mit den Zahlen des Servers und beendet', async () => {
    const t = setup();
    expect(await t.s.finish(fixedPlan({ attempted: 130 }))).toBe(t.done);
    expect(t.confirm.ask.calls.mostRecent().args.slice(0, 2)).toEqual(['woodpecker.fixed.finishConfirm', { done: '140', total: '500', days: 6 }]);
  });

  it('vorgemerkte Versuche: erst senden; bleibt etwas liegen, wird nicht beendet', async () => {
    const t = setup({ pending: [true, true] });
    expect(await t.s.finish(fixedPlan())).toBeNull();
    expect(t.queue.flushAndWait).toHaveBeenCalled();
    expect(t.service.finishSet).not.toHaveBeenCalled();
    expect(t.snackbar.warn).toHaveBeenCalledWith('woodpecker.fixed.pending');
  });

  it('Abbrechen ändert nichts; schon beendeter Zyklus kommt ohne Frage zurück', async () => {
    const t = setup({ answer: false });
    expect(await t.s.finish(fixedPlan())).toBeNull();
    const ended = fixedPlan({ finishedAt: new Date().toISOString() });
    t.service.get.and.returnValue(of(ended));
    t.queue.has.and.returnValue(false);
    expect(await t.s.finish(fixedPlan())).toBe(ended);
    expect(t.confirm.ask).toHaveBeenCalledTimes(1);
    expect(t.service.finishSet).not.toHaveBeenCalled();
  });
});

describe('WoodpeckerListComponent: fester Satz', () => {
  it('Zyklus 1: „x von y“ mit Balken, keine Frist, „Zyklus beenden“ sichtbar', async () => {
    const finish = jasmine.createSpy().and.resolveTo(fixedPlan({ finishedAt: new Date().toISOString() }, { status: 'break', setSize: 140 }));
    TestBed.configureTestingModule({ imports: [WoodpeckerListComponent], providers: [
      provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
      { provide: WoodpeckerService, useValue: { list: () => of([fixedPlan()]) } }, { provide: WoodpeckerFinishService, useValue: { finish } },
      { provide: MatDialog, useValue: {} }, { provide: SnackbarService, useValue: {} }, { provide: ConfirmService, useValue: {} }, { provide: CourseService, useValue: {} },
    ] });
    withoutTogether();
    const f = TestBed.createComponent(WoodpeckerListComponent);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    expect(el.textContent).toContain('woodpecker.cycleProgress');
    expect(el.textContent).not.toContain('woodpecker.setGrowing');
    expect(el.textContent).not.toContain('woodpecker.overdue');
    expect(el.querySelector('.time-bar')).toBeNull();
    el.querySelector<HTMLButtonElement>('.finish-btn')!.click();
    await f.whenStable();
    f.detectChanges();
    expect(finish).toHaveBeenCalled();
    expect(el.querySelector('.finish-btn')).toBeNull();
  });
});
