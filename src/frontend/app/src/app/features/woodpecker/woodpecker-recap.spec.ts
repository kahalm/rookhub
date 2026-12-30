import { CUSTOM_ELEMENTS_SCHEMA } from '@angular/core';
import { WoodpeckerTogetherComponent } from './woodpecker-together.component';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter, Router } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { OfflineQueueService } from '../../core/offline-queue.service';
import { SnackbarService } from '../../core/snackbar.service';
import { ConfirmService } from '../../shared/confirm-dialog/confirm-dialog.component';
import { CourseService } from '../courses/course.service';
import { BookWoodpeckerMode } from '../puzzles/book-woodpecker-mode';
import { WoodpeckerFinishService } from './woodpecker-finish.service';
import { WoodpeckerListComponent } from './woodpecker-list.component';
import { WoodpeckerRecapsComponent } from './woodpecker-recaps.component';
import { WoodpeckerPlan, WoodpeckerRecap, WoodpeckerService } from './woodpecker.service';

const recap = (over: Partial<WoodpeckerRecap> = {}): WoodpeckerRecap =>
  ({ id: 31, number: 3, startedAt: '2026-12-08T10:00:00Z', finishedAt: null, attempted: 2, solved: 1, timeSeconds: 60, ...over });
const plan = (recaps: WoodpeckerRecap[], over: Partial<WoodpeckerPlan> = {}): WoodpeckerPlan => ({
  id: 5, name: 'Satz', createdAt: '', completedAt: '2026-12-01T10:00:00Z', books: [], setSize: 10, availableCount: 10, currentCycle: 7, maxCycles: 7,
  status: 'completed', nextCycleAt: null, recaps,
  cycles: [{ number: 7, targetDays: 1, deadline: '2026-12-02T10:00:00Z', startedAt: '2026-12-01T08:00:00Z', finishedAt: '2026-12-01T10:00:00Z', attempted: 10, solved: 9, timeSeconds: 100 }],
  ...over,
});

// Der Bereich „gemeinsam“ hat eigene Tests (woodpecker-together.spec.ts) und eigene Abrufe.
const withoutTogether = () => TestBed.overrideComponent(WoodpeckerListComponent, { remove: { imports: [WoodpeckerTogetherComponent] }, add: { schemas: [CUSTOM_ELEMENTS_SCHEMA] } });

describe('Woodpecker-Recaps', () => {
  function list(plans: WoodpeckerPlan[], startRecap = jasmine.createSpy()) {
    TestBed.configureTestingModule({ imports: [WoodpeckerListComponent], providers: [
      provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
      { provide: WoodpeckerService, useValue: { list: () => of(plans), startRecap } }, { provide: MatDialog, useValue: {} },
      { provide: SnackbarService, useValue: {} }, { provide: ConfirmService, useValue: {} }, { provide: CourseService, useValue: { getCourses: () => of([]) } },
    ] });
    withoutTogether();
    const f = TestBed.createComponent(WoodpeckerListComponent);
    f.detectChanges();
    const navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    return { f, el: f.nativeElement as HTMLElement, navigate };
  }

  it('fertiges Training: „Recap starten“ legt an und öffnet den Löser', () => {
    const start = jasmine.createSpy().and.returnValue(of(plan([recap({ number: 1 })])));
    const { el, navigate } = list([plan([])], start);
    const btn = el.querySelector<HTMLButtonElement>('.recap-btn')!;
    expect(btn.textContent).toContain('woodpecker.recap.start');
    btn.click();
    expect(start).toHaveBeenCalledOnceWith(5);
    expect(navigate).toHaveBeenCalledWith(['/woodpecker', 5, 'recap', 31]);
  });

  it('archiviert und fertig: offene Runde fortsetzen ohne Serveraufruf; archiviert und unfertig: kein Knopf', () => {
    const start = jasmine.createSpy();
    const { el, navigate } = list([plan([recap()], { status: 'archived', archivedAt: '2026-12-02T10:00:00Z' }),
      plan([], { id: 6, status: 'archived', archivedAt: '2026-12-02T10:00:00Z', completedAt: null })], start);
    const btns = el.querySelectorAll<HTMLButtonElement>('.archive .recap-btn');
    expect(btns.length).toBe(1);
    expect(btns[0].textContent).toContain('woodpecker.recap.continue');
    btns[0].click();
    expect(start).not.toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith(['/woodpecker', 5, 'recap', 31]);
  });

  it('Tabelle zeigt Runde und beide Vergleiche', () => {
    TestBed.configureTestingModule({ imports: [WoodpeckerRecapsComponent], providers: [provideTranslateService({ fallbackLang: 'en' }),
      { provide: WoodpeckerService, useValue: { getRecaps: () => of([recap({ versusCycle: { count: 2, solved: 2, thenSolved: 1, timeSeconds: 30, thenTimeSeconds: 60 } })]) } }] });
    const f = TestBed.createComponent(WoodpeckerRecapsComponent);
    f.componentRef.setInput('plan', plan([recap()]));
    f.detectChanges();
    const cells = [...(f.nativeElement as HTMLElement).querySelectorAll('tbody td')].map(c => c.textContent!.trim());
    expect(cells[0]).toBe('R3');
    expect(cells[5]).toMatch(/50.?% → 100.?%/);
    expect(cells[6]).toBe('–');
  });

  it('Löser: offline gehört der Versuch in die Adresse seiner Runde; Fortschritt aus der Runde', () => {
    const enqueue = jasmine.createSpy().and.returnValue(true);
    const svc = { recapNext: () => of({ puzzle: { id: 9 }, plan: plan([recap()], { cycles: [{ number: 2, colorsSwapped: true }] as any }) }) };
    const begin = jasmine.createSpy().and.callFake((p: unknown) => p);
    const h = { swap: { begin }, woodpeckerService: svc, inWoodpecker: true, loadEpoch: 0, puzzle: null, solveSeconds: 4, hintsUsed: 0, offlineQueue: { enqueue, has: () => false, sendBefore: (_u: string, load: () => void) => load() },
      afterLineLoaded: () => {}, setupPuzzle: () => {}, requestLang: null, translate: { instant: (k: string) => k } };
    const mode = new BookWoodpeckerMode(h as any);
    mode.start(5, 31);
    expect([mode.attempted, mode.percent]).toEqual([2, 20]);
    expect(begin).toHaveBeenCalledOnceWith({ id: 9 } as any, false);   // Recaps bleiben normal, auch nach einem getauschten Zyklus
    spyOnProperty(navigator, 'onLine').and.returnValue(false);
    mode.recordAttempt(true);
    expect(enqueue).toHaveBeenCalledOnceWith('POST', '/api/woodpecker/5/recaps/31/attempts', { bookPuzzleId: 9, solved: true, timeSeconds: 4, hintsUsed: 0 });
  });

  it('Beenden: ohne Versuch „verwerfen“, sonst mit Zahlen', async () => {
    const ask = jasmine.createSpy().and.returnValue(of(true));
    const get = jasmine.createSpy().and.returnValue(of(plan([recap()])));
    const finishRecap = jasmine.createSpy().and.returnValue(of(plan([])));
    TestBed.configureTestingModule({ providers: [provideTranslateService({ fallbackLang: 'en' }), { provide: WoodpeckerService, useValue: { get, finishRecap } },
      { provide: OfflineQueueService, useValue: { has: () => false } }, { provide: ConfirmService, useValue: { ask } }, { provide: SnackbarService, useValue: {} }] });
    const s = TestBed.inject(WoodpeckerFinishService);
    await s.finishRecap(plan([recap()]), 31);
    get.and.returnValue(of(plan([recap({ attempted: 0 })])));
    await s.finishRecap(plan([recap()]), 31);
    expect(ask.calls.allArgs().map(a => a[0])).toEqual(['woodpecker.recap.finishConfirm', 'woodpecker.recap.discardConfirm']);
    expect(finishRecap).toHaveBeenCalledTimes(2);
  });
});
