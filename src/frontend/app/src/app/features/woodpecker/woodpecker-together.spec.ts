import { TestBed } from '@angular/core/testing';
import { inFrame } from '../../testing/phone-frame';
import { useRealTranslations } from '../../testing/real-translations';
import { MAT_DIALOG_DATA, MatDialog, MatDialogRef } from '@angular/material/dialog';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideRouter } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { FriendsService } from '../../core/friends.service';
import { SnackbarService } from '../../core/snackbar.service';
import { ConfirmService } from '../../shared/confirm-dialog/confirm-dialog.component';
import { WoodpeckerShareDialogComponent } from './woodpecker-share-dialog.component';
import { WoodpeckerTogetherComponent } from './woodpecker-together.component';
import { WoodpeckerPlan, WoodpeckerService } from './woodpecker.service';

const invite = { id: 7, title: 'Duell', fromUsername: 'anna', count: 5 };
const collection = { id: 4, name: 'Geheimer Kurs', createdAt: '', count: 5, playable: 5, canShare: true };

describe('Woodpecker gemeinsam', () => {
  function setup(opts: { invites?: object[]; running?: object[]; active?: Partial<WoodpeckerPlan>[]; ok?: boolean } = {}) {
    const service = {
      getCollections: () => of([collection]), getChallenges: () => of({ invites: opts.invites ?? [], running: opts.running ?? [] }),
      acceptChallenge: jasmine.createSpy().and.returnValue(of({ id: 99 })), startCollection: jasmine.createSpy().and.returnValue(of({ id: 98 })),
      getChallenge: jasmine.createSpy().and.returnValue(of({ id: 1, title: 'Duell', pending: ['cora'], members: [
        { username: 'anna', isMe: true, cycles: [] },
        { username: 'ben', isMe: false, cycles: [{ number: 1, attempted: 140, total: 500, finished: true, solved: 70, timeSeconds: 60, versusMe: { count: 2, solved: 1, thenSolved: 2, timeSeconds: 8, thenTimeSeconds: 20 } }] },
      ] })),
    };
    const ask = jasmine.createSpy().and.returnValue(of(opts.ok ?? true));
    TestBed.configureTestingModule({ imports: [WoodpeckerTogetherComponent], providers: [provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
      { provide: WoodpeckerService, useValue: service }, { provide: ConfirmService, useValue: { ask } }, { provide: MatDialog, useValue: {} }, { provide: SnackbarService, useValue: { warn: () => {} } }] });
    const f = TestBed.createComponent(WoodpeckerTogetherComponent);
    f.componentRef.setInput('active', opts.active ?? []);
    const started: unknown[] = [];
    f.componentInstance.started.subscribe(p => started.push(p));
    f.detectChanges();
    return { f, el: f.nativeElement as HTMLElement, service, ask, started };
  }

  it('Annehmen fragt erst und archiviert nur mit Hinweis', () => {
    const { el, service, ask, started } = setup({ invites: [invite], active: [{ id: 1, name: 'Alt' }] });
    el.querySelector<HTMLButtonElement>('.accept')!.click();
    expect(ask.calls.mostRecent().args[0]).toContain('woodpecker.share.acceptConfirm');
    expect(ask.calls.mostRecent().args[0]).toContain('woodpecker.create.archiveNote');
    expect(service.acceptChallenge).toHaveBeenCalledOnceWith(7, true);
    expect(started.length).toBe(1);
  });

  it('abgebrochene Rückfrage startet nichts; ohne aktives Training ohne Archiv', () => {
    const a = setup({ invites: [invite], ok: false });
    a.el.querySelector<HTMLButtonElement>('.accept')!.click();
    expect(a.service.acceptChallenge).not.toHaveBeenCalled();
    TestBed.resetTestingModule();
    const b = setup();
    b.el.querySelector<HTMLButtonElement>('.collection .start')!.click();
    expect(b.service.startCollection).toHaveBeenCalledOnceWith(4, false);
  });

  it('Vergleich lädt erst beim Aufklappen', async () => {
    const { f, el, service } = setup({ running: [{ id: 1, title: 'Duell', isOwner: true, members: 2 }] });
    expect(service.getChallenge).not.toHaveBeenCalled();
    f.componentInstance.open({ id: 1, title: 'Duell', isOwner: true, members: 2 }, true);
    f.detectChanges();
    const rows = [...el.querySelectorAll('.challenge tbody tr')].map(r => r.textContent!);
    expect(rows[0]).toContain('woodpecker.share.notStarted');
    expect(rows[1]).toContain('woodpecker.share.pair');
    await useRealTranslations('de');
    f.componentInstance.open({ id: 1, title: 'Duell', isOwner: true, members: 2 }, true);
    f.detectChanges();
    const parts = [...el.querySelectorAll('.versus.rh-dots > *')].map(s => s.textContent!);
    expect(parts[0]).toMatch(/^50.?% gegen 100.?%$/);
    expect(parts[1]).toBe('0:08 gegen 0:20');
  });

  it('Vergleich am Handy: der Name bleibt beim Wischen links stehen, der Kasten zeigt, dass es weitergeht', () => {
    const { f, el } = setup({ running: [{ id: 1, title: 'Duell', isOwner: true, members: 2 }] });
    f.componentInstance.open({ id: 1, title: 'Duell', isOwner: true, members: 2 }, true);
    f.detectChanges();
    el.querySelector<HTMLDetailsElement>('.challenge')!.open = true;
    inFrame(el, 358, root => {
      const wrap = root.querySelector<HTMLElement>('.wrap.rh-scroll-hint-x')!;
      expect(wrap.scrollWidth).toBeGreaterThan(wrap.clientWidth);
      wrap.scrollLeft = 80;
      const name = [...root.querySelectorAll('tbody td:first-child')].find(td => td.textContent === 'ben')!;
      expect(name.getAttribute('title')).toBe('ben');
      expect(Math.abs(name.getBoundingClientRect().left - wrap.getBoundingClientRect().left)).toBeLessThan(1);
    });
  });

  it('Herausfordern schlägt einen neutralen Titel vor, nicht den Sammlungsnamen', () => {
    const send = jasmine.createSpy().and.returnValue(of({ sent: 1, skipped: 0 }));
    const close = jasmine.createSpy();
    TestBed.configureTestingModule({ imports: [WoodpeckerShareDialogComponent], providers: [provideNoopAnimations(), provideRouter([]), provideTranslateService({ fallbackLang: 'en' }),
      { provide: MAT_DIALOG_DATA, useValue: { mode: 'invite', collection } }, { provide: MatDialogRef, useValue: { close } }, { provide: SnackbarService, useValue: { info: () => {} } },
      { provide: WoodpeckerService, useValue: { invite: send } }, { provide: FriendsService, useValue: { getFriends: () => of([{ userId: 2, username: 'ben' }]) } }] });
    const f = TestBed.createComponent(WoodpeckerShareDialogComponent);
    f.detectChanges();
    const submit = (f.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.submit')!;
    expect(submit.disabled).toBeTrue();
    (f.nativeElement as HTMLElement).querySelector<HTMLInputElement>('.friend input')!.click();
    f.detectChanges();
    submit.click();
    expect(send).toHaveBeenCalledOnceWith(4, 'Woodpecker 5', [2]);
    expect(close).toHaveBeenCalledOnceWith(true);
  });
});
