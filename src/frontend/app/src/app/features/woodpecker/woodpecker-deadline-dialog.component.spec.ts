import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialog, MatDialogRef } from '@angular/material/dialog';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { HttpErrorResponse } from '@angular/common/http';
import { of, throwError } from 'rxjs';
import { OfflineQueueService } from '../../core/offline-queue.service';
import { SnackbarService } from '../../core/snackbar.service';
import { inFrame } from '../../testing/phone-frame';
import { useRealTranslations } from '../../testing/real-translations';
import { WoodpeckerDeadlineDialogComponent, WoodpeckerDeadlinePrompt } from './woodpecker-deadline-dialog.component';
import { WoodpeckerCycle, WoodpeckerPlan, WoodpeckerService } from './woodpecker.service';

const DAY = 86_400_000;

const cycle2 = (over: Partial<WoodpeckerCycle> = {}): WoodpeckerCycle => ({
  number: 2, targetDays: 14, startedAt: new Date(Date.now() - 15 * DAY).toISOString(),
  deadline: new Date(Date.now() - DAY).toISOString(), finishedAt: null, attempted: 241, solved: 200, timeSeconds: 9000, ...over,
});

const duePlan = (over: Partial<WoodpeckerPlan> = {}): WoodpeckerPlan => ({
  id: 1, name: 'The Woodpecker Method', createdAt: '', completedAt: null, books: [], setSize: 388, availableCount: 1128,
  currentCycle: 2, maxCycles: 7, status: 'solving', nextCycleAt: null, deadlinePassed: true, suggestedExtensionDays: 8,
  cycles: [{ ...cycle2(), number: 1, targetDays: 28, finishedAt: '2026-11-06T22:00:00Z', attempted: 388 }, cycle2()], ...over,
});

describe('WoodpeckerDeadlineDialogComponent (1.007.0: Frist um – verlängern oder abschließen?)', () => {
  let service: jasmine.SpyObj<WoodpeckerService>;
  let ref: jasmine.SpyObj<MatDialogRef<WoodpeckerDeadlineDialogComponent>>;
  let snackbar: jasmine.SpyObj<SnackbarService>;
  let queue: jasmine.SpyObj<OfflineQueueService>;

  function render(plan: WoodpeckerPlan) {
    service = jasmine.createSpyObj<WoodpeckerService>('WoodpeckerService', ['extendCycle', 'finishCycle']);
    ref = jasmine.createSpyObj('MatDialogRef', ['close']);
    queue = jasmine.createSpyObj<OfflineQueueService>('OfflineQueueService', ['has', 'flushAndWait']);
    queue.has.and.returnValue(false);
    queue.flushAndWait.and.resolveTo();
    snackbar = jasmine.createSpyObj<SnackbarService>('SnackbarService', ['warn', 'success']);
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [WoodpeckerDeadlineDialogComponent],
      providers: [
        provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: MAT_DIALOG_DATA, useValue: { plan } },
        { provide: MatDialogRef, useValue: ref },
        { provide: WoodpeckerService, useValue: service },
        { provide: SnackbarService, useValue: snackbar },
        { provide: OfflineQueueService, useValue: queue },
      ],
    });
    const fixture = TestBed.createComponent(WoodpeckerDeadlineDialogComponent);
    fixture.detectChanges();
    return { fixture, c: fixture.componentInstance, el: fixture.nativeElement as HTMLElement };
  }

  it('d14: Tage-Feld in voller Breite — der Hinweis mit der neuen Frist bleibt einzeilig', () => {
    const { el } = render(duePlan());
    el.style.cssText = 'display:block;width:320px';
    const field = el.querySelector('.wdl-days')!, box = el.querySelector('.wdl-intro')!;
    expect(field.getBoundingClientRect().width).toBeCloseTo(box.getBoundingClientRect().width, 0);
  });

  it('Einleitung und neue Frist nennen das Datum mit vierstelligem Jahr (DESIGN 5.13)', async () => {
    const c1 = { ...cycle2(), number: 1, targetDays: 28, attempted: 250 };
    for (const plan of [duePlan(), duePlan({ currentCycle: 1, setSize: 250, cycles: [c1] })]) {
      const { el, fixture } = render(plan);
      await useRealTranslations('en');
      fixture.changeDetectorRef.markForCheck();
      fixture.detectChanges();
      for (const sel of ['.wdl-intro', 'mat-hint']) expect(el.querySelector(sel)!.textContent).withContext(sel).toMatch(/\b20\d\d, \d/);
    }
  });

  it('belegt die Tage mit dem Vorschlag des Servers und rechnet die offenen Aufgaben (Satz − bearbeitet)', () => {
    const { c, el } = render(duePlan());
    expect(c.days()).toBe(8);
    expect(c.open).toBe(147);
    expect(c.nextDays).toBe(7);
    expect(el.querySelector('.wdl-intro')!.textContent).toContain('woodpecker.deadline.intro');
    expect(el.querySelectorAll('mat-dialog-actions button').length).toBe(3);
  });

  it('Zyklus 1: offen = Kursaufgaben außerhalb des Satzes, eigener Text', () => {
    const c1 = { ...cycle2(), number: 1, targetDays: 28, attempted: 250 };
    const { c, el } = render(duePlan({ currentCycle: 1, setSize: 250, cycles: [c1], suggestedExtensionDays: null }));
    expect(c.open).toBe(878);
    expect(c.days()).toBe(28);   // ohne Vorschlag: Zieldauer
    expect(el.querySelector('.wdl-intro')!.textContent).toContain('woodpecker.deadline.introSet');
  });

  it('„Verlängern“ speichert die Tage und gibt den neuen Plan zurück', () => {
    const { c, el } = render(duePlan());
    const after = duePlan({ deadlinePassed: false });
    service.extendCycle.and.returnValue(of(after));
    c.days.set(3);
    el.querySelector<HTMLButtonElement>('.wdl-extend')!.click();
    expect(service.extendCycle).toHaveBeenCalledOnceWith(1, 3);
    expect(ref.close).toHaveBeenCalledOnceWith(after);
    expect(snackbar.success).toHaveBeenCalled();
  });

  it('ungültige Tage sperren „Verlängern“', () => {
    const { c, el, fixture } = render(duePlan());
    c.days.set(0);
    fixture.detectChanges();
    expect(el.querySelector<HTMLButtonElement>('.wdl-extend')!.disabled).toBeTrue();
    c.days.set(29);
    fixture.detectChanges();
    expect(el.querySelector<HTMLButtonElement>('.wdl-extend')!.disabled).toBeTrue();
    c.extend();
    expect(service.extendCycle).not.toHaveBeenCalled();
  });

  it('„Zyklus abschließen“ sendet erst vorgemerkte Versuche; bleibt etwas liegen, wird nicht abgeschlossen', async () => {
    const { c } = render(duePlan());
    const after = duePlan({ deadlinePassed: false });
    service.finishCycle.and.returnValue(of(after));
    let pending = true;
    queue.has.and.callFake((method: string, url: string) => method === 'POST' && url === '/api/woodpecker/1/attempts' && pending);
    await c.finish();
    expect(queue.flushAndWait).toHaveBeenCalledTimes(1);
    expect(service.finishCycle).not.toHaveBeenCalled();
    expect(snackbar.warn).toHaveBeenCalledOnceWith('woodpecker.fixed.pending');
    expect(c.busy()).toBeFalse();
    queue.flushAndWait.and.callFake(async () => { pending = false; });
    await c.finish();
    expect(service.finishCycle).toHaveBeenCalledOnceWith(1);
    expect(ref.close).toHaveBeenCalledOnceWith(after);
  });

  it('„Zyklus abschließen“ ruft finish-cycle und gibt den Plan zurück', async () => {
    const { el, fixture } = render(duePlan());
    const closed = duePlan({ deadlinePassed: false, status: 'ready' });
    service.finishCycle.and.returnValue(of(closed));
    el.querySelector<HTMLButtonElement>('.wdl-finish')!.click();
    await fixture.whenStable();
    expect(service.finishCycle).toHaveBeenCalledOnceWith(1);
    expect(ref.close).toHaveBeenCalledOnceWith(closed);
  });

  it('Fehler: Fenster bleibt mit der Wahl offen, Warnung', async () => {
    const { c, el, fixture } = render(duePlan());
    service.finishCycle.and.returnValue(throwError(() => new HttpErrorResponse({ status: 500 })));
    el.querySelector<HTMLButtonElement>('.wdl-finish')!.click();
    await fixture.whenStable();
    expect(ref.close).not.toHaveBeenCalled();
    expect(snackbar.warn).toHaveBeenCalled();
    expect(c.busy()).toBeFalse();
  });

  it('offline: nichts gesendet, Hinweis, Fenster bleibt offen', () => {
    const { el } = render(duePlan());
    const spy = spyOnProperty(navigator, 'onLine', 'get').and.returnValue(false);
    try {
      el.querySelector<HTMLButtonElement>('.wdl-extend')!.click();
    } finally { spy.and.callThrough(); }
    expect(service.extendCycle).not.toHaveBeenCalled();
    expect(snackbar.warn).toHaveBeenCalledWith('woodpecker.deadline.offline');
    expect(ref.close).not.toHaveBeenCalled();
  });

  it('„Später“ schließt ohne Ergebnis', () => {
    const { el } = render(duePlan());
    el.querySelector<HTMLButtonElement>('.wdl-later')!.click();
    expect(ref.close).toHaveBeenCalledOnceWith();
    expect(service.extendCycle).not.toHaveBeenCalled();
    expect(service.finishCycle).not.toHaveBeenCalled();
  });
});

describe('Woodpecker „Zeit ist um“ als echtes Fenster (d15-rk-woodpecker-dialoge-hauptknopf-zeile-zwei)', () => {
  afterEach(async () => {
    TestBed.inject(MatDialog).closeAll();
    await Promise.resolve();
  });

  it('drei Knöpfe: ab Tablet in einer Zeile, bei 390 px untereinander mit „Verlängern“ oben', async () => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      providers: [
        provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: WoodpeckerService, useValue: {} }, { provide: SnackbarService, useValue: {} }, { provide: OfflineQueueService, useValue: {} },
      ],
    });
    await useRealTranslations('de');
    TestBed.inject(WoodpeckerDeadlinePrompt).open(duePlan()).subscribe();
    await document.fonts.load('500 14px Roboto');
    for (let i = 0; i < 3; i++) { TestBed.tick(); await new Promise(r => setTimeout(r, 30)); }
    const buttons = (width: number) => inFrame(document.querySelector<HTMLElement>('.cdk-overlay-container .cdk-overlay-pane')!, width, root =>
      Array.from(root.querySelectorAll<HTMLElement>('mat-dialog-actions button'))
        .map(b => ({ name: ['wdl-later', 'wdl-finish', 'wdl-extend'].find(c => b.classList.contains(c)), top: Math.round(b.getBoundingClientRect().top) }))
        .sort((a, b) => a.top - b.top));
    for (const width of [768, 1366]) expect(new Set(buttons(width).map(b => b.top)).size).withContext(`${width} px`).toBe(1);
    const phone = buttons(390);
    expect(phone.map(b => b.name)).toEqual(['wdl-extend', 'wdl-finish', 'wdl-later']);
    expect(new Set(phone.map(b => b.top)).size).toBe(3);
  });
});

describe('WoodpeckerDeadlinePrompt', () => {
  let open: jasmine.Spy;
  let prompt: WoodpeckerDeadlinePrompt;

  beforeEach(() => {
    open = jasmine.createSpy('open').and.returnValue({ afterClosed: () => of(undefined) });
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({ providers: [{ provide: MatDialog, useValue: { open } }] });
    prompt = TestBed.inject(WoodpeckerDeadlinePrompt);
  });

  it('fragt nur bei laufendem Zyklus mit abgelaufener Frist', () => {
    expect(prompt.shouldAsk(duePlan())).toBeTrue();
    expect(prompt.shouldAsk(duePlan({ deadlinePassed: false }))).toBeFalse();
    expect(prompt.shouldAsk(duePlan({ deadlinePassed: undefined }))).toBeFalse();   // älterer Server
    expect(prompt.shouldAsk(duePlan({ status: 'archived' }))).toBeFalse();
    expect(prompt.shouldAsk(null)).toBeFalse();
  });

  it('von selbst nur einmal je Plan und Frist; „Später“ → null; neue Frist fragt wieder', () => {
    // Feste Uhr: die Fristen der Testpläne hängen an Date.now() — sprang die Millisekunde zwischen zwei duePlan(),
    // war es eine „neue Frist“, und die CI fragte doppelt (rot auf addcdedf8).
    jasmine.clock().install();
    jasmine.clock().mockDate(new Date('2026-11-25T12:00:00Z'));
    try { deadlineOnce(); } finally { jasmine.clock().uninstall(); }
  });

  function deadlineOnce(): void {
    let result: WoodpeckerPlan | null | undefined;
    prompt.askIfDue(duePlan()).subscribe(p => result = p);
    expect(open).toHaveBeenCalledTimes(1);
    expect(open.calls.mostRecent().args[1].data.plan.id).toBe(1);
    // 560 px: die drei Knöpfe passen in eine Zeile (d15-rk-woodpecker-dialoge-hauptknopf-zeile-zwei)
    expect(open.calls.mostRecent().args[1]).toEqual(jasmine.objectContaining({ width: '560px', maxWidth: '94vw' }));
    expect(result).toBeNull();
    prompt.askIfDue(duePlan()).subscribe();
    expect(open).toHaveBeenCalledTimes(1);
    const later = duePlan({ cycles: [duePlan().cycles[0], cycle2({ deadline: new Date(Date.now() - 1000).toISOString() })] });
    prompt.askIfDue(later).subscribe();
    expect(open).toHaveBeenCalledTimes(2);
    prompt.open(later).subscribe();   // Knopf auf der Karte öffnet immer
    expect(open).toHaveBeenCalledTimes(3);
  }

  it('gibt den neuen Plan nach einer Entscheidung weiter', () => {
    const after = duePlan({ deadlinePassed: false });
    open.and.returnValue({ afterClosed: () => of(after) });
    let result: WoodpeckerPlan | null | undefined;
    prompt.askIfDue(duePlan()).subscribe(p => result = p);
    expect(result).toBe(after);
  });
});
