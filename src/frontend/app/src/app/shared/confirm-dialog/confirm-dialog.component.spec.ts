import { TestBed } from '@angular/core/testing';
import { MatDialog, MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateService, provideTranslateService } from '@ngx-translate/core';
import { OverlayContainer } from '@angular/cdk/overlay';
import { of, Subject } from 'rxjs';
import { CONFIRM_LABELS, ConfirmData, ConfirmDialogComponent, ConfirmService, isDeleteConfirmKey } from './confirm-dialog.component';

/**
 * Die EINE Rückfrage aller Oberflächen (Codereview W5 F8-005). LeagueHub und ClubHub stellen keine
 * Sprache ein — ihre Knöpfe kommen deshalb aus `CONFIRM_LABELS`, sonst stünde unter der deutschen
 * Frage „Cancel"/„OK" aus der englischen Rückfall-Übersetzung.
 */
describe('ConfirmService', () => {
  function setup(labels?: { confirm: string; cancel: string }) {
    TestBed.configureTestingModule({
      providers: [
        provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
        ...(labels ? [{ provide: CONFIRM_LABELS, useValue: labels }] : []),
      ],
    });
    const open = spyOn(TestBed.inject(MatDialog), 'open')
      .and.returnValue({ afterClosed: () => of(true) } as MatDialogRef<unknown>);
    return { service: TestBed.inject(ConfirmService), open };
  }

  it('ohne Vorgabe: Knöpfe aus der Übersetzung, ein schon übersetzter Text geht unverändert durch', () => {
    const { service, open } = setup();
    let answer: boolean | undefined;
    service.ask('Dieses Foto löschen?').subscribe(ok => answer = ok);

    expect(answer).toBeTrue();
    const data = open.calls.mostRecent().args[1]!.data as ConfirmData;
    expect(data.message).toBe('Dieses Foto löschen?');
    expect(data.confirmLabel).toBeUndefined();
    expect(data.cancelLabel).toBeUndefined();
  });

  // d16-rk-rueckfrage-nur-280-breit / -handy-randlos (DESIGN 5.6)
  it('öffnet 440 px breit, am Handy mit Seitenrand', () => {
    const { service, open } = setup();
    service.ask('Dieses Foto löschen?').subscribe();
    expect(open.calls.mostRecent().args[1]).toEqual(jasmine.objectContaining({ width: '440px', maxWidth: '94vw' }));
  });

  // b1-rk-games-loeschen-ok: der rote Knopf sagt bei Lösch-Rückfragen „Löschen“, nicht „OK“ (DESIGN 5.6).
  it('Lösch-Rückfrage (….delete…Confirm): Bestätigen heißt „Löschen“; eigene Beschriftung geht vor', () => {
    const { service, open } = setup();
    TestBed.inject(TranslateService).setTranslation('en', { common: { delete: 'Delete' } });
    TestBed.inject(TranslateService).use('en');
    service.ask('games.deleteConfirm').subscribe();
    expect((open.calls.mostRecent().args[1]!.data as ConfirmData).confirmLabel).toBe('Delete');
    service.ask('courses.detail.deleteLineConfirm', undefined, { confirm: 'Remove' }).subscribe();
    expect((open.calls.mostRecent().args[1]!.data as ConfirmData).confirmLabel).toBe('Remove');
    service.ask('courses.resetConfirm').subscribe();
    expect((open.calls.mostRecent().args[1]!.data as ConfirmData).confirmLabel).toBeUndefined();
  });

  it('isDeleteConfirmKey erkennt nur Schlüssel von Lösch-Rückfragen', () => {
    for (const k of ['games.deleteConfirm', 'courses.detail.deleteLineConfirm', 'admin.books.deleteConfirmOne', 'reconstruct.deletePartConfirm']) {
      expect(isDeleteConfirmKey(k)).withContext(k).toBeTrue();
    }
    for (const k of ['courses.resetConfirm', 'admin.users.confirmDemote', 'games.undeleteConfirm', 'Diese Notiz löschen?', 'deleteConfirm fehlt?']) {
      expect(isDeleteConfirmKey(k)).withContext(k).toBeFalse();
    }
  });

  it('aus einem modalen <dialog> heraus: Rückfrage hängt im Dialog (klickbar), Esc schließt den Dialog nicht, danach zurück (0.659.1)', () => {
    TestBed.configureTestingModule({ providers: [provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' })] });
    const closed = new Subject<boolean>();
    spyOn(TestBed.inject(MatDialog), 'open').and.returnValue({ afterClosed: () => closed } as unknown as MatDialogRef<unknown>);
    const container = TestBed.inject(OverlayContainer).getContainerElement();
    const before = container.parentElement;
    const dlg = document.createElement('dialog');
    document.body.appendChild(dlg);
    dlg.showModal();
    try {
      let answer: boolean | undefined;
      TestBed.inject(ConfirmService).ask('Konto entfernen?').subscribe(ok => answer = ok);
      expect(container.parentElement).toBe(dlg);
      const cancel = new Event('cancel', { cancelable: true });
      dlg.dispatchEvent(cancel);
      expect(cancel.defaultPrevented).toBeTrue();
      closed.next(true);
      closed.complete();
      expect(answer).toBeTrue();
      expect(container.parentElement).toBe(before);
      const later = new Event('cancel', { cancelable: true });
      dlg.dispatchEvent(later);
      expect(later.defaultPrevented).toBeFalse();
    } finally {
      dlg.close();
      dlg.remove();
    }
  });

  it('mit CONFIRM_LABELS: die festen Knöpfe der Oberfläche', () => {
    const { service, open } = setup({ confirm: 'OK', cancel: 'Abbrechen' });
    service.ask('Diese Notiz löschen?').subscribe();

    const data = open.calls.mostRecent().args[1]!.data as ConfirmData;
    expect(data.confirmLabel).toBe('OK');
    expect(data.cancelLabel).toBe('Abbrechen');
  });

  it('zeigt die Knöpfe, die die Daten nennen', () => {
    TestBed.configureTestingModule({
      imports: [ConfirmDialogComponent],
      providers: [
        provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: MAT_DIALOG_DATA, useValue: { message: 'Löschen?', confirmLabel: 'OK', cancelLabel: 'Abbrechen' } },
        { provide: MatDialogRef, useValue: { close: () => {} } },
      ],
    });
    const fixture = TestBed.createComponent(ConfirmDialogComponent);
    fixture.detectChanges();

    const buttons = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('button')).map(b => b.textContent?.trim());
    expect(buttons).toEqual(['Abbrechen', 'OK']);
  });
});
