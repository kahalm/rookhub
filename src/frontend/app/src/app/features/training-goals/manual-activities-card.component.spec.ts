import { LOCALE_ID } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { SnackbarService } from '../../core/snackbar.service';
import { ConfirmService } from '../../shared/confirm-dialog/confirm-dialog.component';
import { TrainingGoalService } from './training-goals.service';
import { registerFormatLocaleData } from '../../core/locale-data';
import { ManualActivitiesCardComponent } from './manual-activities-card.component';

function make(confirmAnswer = true) {
  const service = {
    addManual: jasmine.createSpy('addManual').and.returnValue(of({})),
    updateManual: jasmine.createSpy('updateManual').and.returnValue(of({})),
    deleteManual: jasmine.createSpy('deleteManual').and.returnValue(of({})),
  } as any;
  const snackbar = { success: () => {}, warn: () => {} } as any;
  const translate = { instant: (k: string) => k } as any;
  const confirm = { ask: jasmine.createSpy('ask').and.returnValue(of(confirmAnswer)) } as any;
  registerFormatLocaleData();
  return { c: TestBed.configureTestingModule({ providers: [{ provide: LOCALE_ID, useValue: 'de' }] })
    .runInInjectionContext(() => new ManualActivitiesCardComponent(service, snackbar, translate, confirm)), service, confirm };
}

describe('ManualActivitiesCardComponent', () => {
  it('manualMinutes is false for OtbGame, true otherwise', () => {
    const { c } = make();
    c.manualEdit.kind = 'OtbGame';
    expect(c.manualMinutes).toBeFalse();
    c.manualEdit.kind = 'OfflineStudy';
    expect(c.manualMinutes).toBeTrue();
  });

  it('saveManual adds and emits changed', () => {
    const { c, service } = make();
    const spy = jasmine.createSpy('changed');
    c.changed.subscribe(spy);
    c.manualEdit = { kind: 'OfflineStudy', date: '2026-07-02', amount: 30, note: '', theme: null };
    c.saveManual();
    expect(service.addManual).toHaveBeenCalled();
    expect(spy).toHaveBeenCalled();
  });

  it('editManual then cancel resets the form and edit id', () => {
    const { c } = make();
    c.editManual({ id: 5, kind: 'Coaching', date: '2026-07-01', amount: 60, note: 'x', theme: null } as any);
    expect(c.editingManualId).toBe(5);
    c.cancelManualEdit();
    expect(c.editingManualId).toBeNull();
    expect(c.manualEdit.kind).toBe('OtbGame');
  });

  // F5-016: Löschen ist hart und ohne Rückgängig → erst nach Rückfrage.
  it('deleteManual: Abbrechen der Rückfrage löscht nichts', () => {
    const { c, service, confirm } = make(false);
    const spy = jasmine.createSpy('changed');
    c.changed.subscribe(spy);
    c.deleteManual({ id: 5, kind: 'OtbGame', date: '2026-07-01', amount: 90, note: null, theme: null } as any);
    expect(confirm.ask).toHaveBeenCalledWith('trainingGoals.manual.deleteConfirm',
      { kind: 'trainingGoals.manual.kinds.OtbGame', date: '01.07.2026' });
    expect(service.deleteManual).not.toHaveBeenCalled();
    expect(spy).not.toHaveBeenCalled();
  });

  it('deleteManual: nach Bestätigung gelöscht, laufende Bearbeitung beendet, changed gemeldet', () => {
    const { c, service } = make(true);
    const spy = jasmine.createSpy('changed');
    c.changed.subscribe(spy);
    const m = { id: 5, kind: 'Coaching', date: '2026-07-01', amount: 60, note: 'x', theme: null } as any;
    c.editManual(m);
    c.deleteManual(m);
    expect(service.deleteManual).toHaveBeenCalledWith(5);
    expect(c.editingManualId).toBeNull();
    expect(spy).toHaveBeenCalled();
  });
});

describe('ManualActivitiesCardComponent Art-Feld (d12-rk-offline-aktivitaet-art-abgeschnitten)', () => {
  it('geschlossen steht der Kurzname (mat-select-trigger), in jeder gepflegten Sprache kürzer als der volle Text', async () => {
    const html = await (await fetch('/base/src/app/features/training-goals/manual-activities-card.component.html')).text();
    expect(html).toMatch(/<mat-select-trigger>\{\{ \('trainingGoals\.manual\.kindsShort\.' \+ manualEdit\.kind\) \| translate \}\}<\/mat-select-trigger>/);
    for (const lang of ['de', 'en', 'hr', 'hu']) {
      const res = await fetch(`/i18n/${lang}.json`).then(r => r.ok ? r : fetch(`/base/i18n/${lang}.json`));
      const m = (await res.json()).trainingGoals.manual as { kinds: Record<string, string>; kindsShort: Record<string, string> };
      for (const k of ['OtbGame', 'OfflinePuzzle', 'OfflineStudy', 'Coaching', 'Blitz', 'Rapid', 'Classical']) {
        expect(m.kindsShort[k]).withContext(`${lang}.${k}`).toBeTruthy();
        expect(m.kindsShort[k].length).withContext(`${lang}.${k}`).toBeLessThanOrEqual(m.kinds[k].length);
        expect(m.kindsShort[k].length).withContext(`${lang}.${k} kurz`).toBeLessThanOrEqual(16);
      }
    }
  });
});

describe('ManualActivitiesCardComponent Anzahlfeld (d15-rk-aktivitaet-feldname-klein-en)', () => {
  it('am Anzahlfeld steht je Art „Partien“ oder „Minuten“', () => {
    registerFormatLocaleData();
    for (const [kind, key] of [['OtbGame', 'amountGames'], ['OfflineStudy', 'amountMinutes']] as const) {
      TestBed.configureTestingModule({
        imports: [ManualActivitiesCardComponent],
        providers: [provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }), { provide: LOCALE_ID, useValue: 'de' },
          { provide: TrainingGoalService, useValue: {} }, { provide: SnackbarService, useValue: {} }, { provide: ConfirmService, useValue: {} }],
      });
      const fixture = TestBed.createComponent(ManualActivitiesCardComponent);
      fixture.componentInstance.manualEdit.kind = kind;
      fixture.detectChanges();
      const field = (fixture.nativeElement as HTMLElement).querySelector('input[type=number]')!.closest('mat-form-field')!;
      expect(field.querySelector('mat-label')!.textContent!.trim()).withContext(kind).toBe('trainingGoals.manual.' + key);
      TestBed.resetTestingModule();
    }
  });

  it('beide Feldnamen in jeder gepflegten Sprache großgeschrieben', async () => {
    for (const lang of ['de', 'en', 'hr', 'hu']) {
      const res = await fetch(`/i18n/${lang}.json`).then(r => r.ok ? r : fetch(`/base/i18n/${lang}.json`));
      const m = (await res.json()).trainingGoals.manual;
      for (const v of [m.amountGames, m.amountMinutes] as string[]) expect(v).withContext(lang).toMatch(/^\p{Lu}/u);
    }
  });
});
