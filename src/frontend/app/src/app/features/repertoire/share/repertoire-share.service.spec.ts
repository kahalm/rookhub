import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { MatDialog } from '@angular/material/dialog';
import { provideTranslateService } from '@ngx-translate/core';
import { of, throwError } from 'rxjs';
import { RepertoireService } from '../../../core/repertoire.service';
import { SnackbarService } from '../../../core/snackbar.service';
import { createRoot, playUci } from '../../analysis/analysis-tree';
import { RoomLauncherService } from '../../analysis/room/room-launcher.service';
import { ShareLineDialogComponent } from '../share-line-dialog.component';
import { RepertoireShareService } from './repertoire-share.service';
import { RepertoireShareTarget } from './repertoire-share.util';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

function target(extra: Partial<RepertoireShareTarget> = {}): RepertoireShareTarget {
  const root = createRoot(START);
  const e4 = playUci(root, 'e2e4')!;
  playUci(e4, 'c7c5');
  return { repertoireId: 5, repertoireName: 'Weiß', lineName: 'Sizilianisch', root, current: e4, flipped: false, ...extra };
}

describe('RepertoireShareService', () => {
  let launcher: { open: jasmine.Spy };
  let reps: { shareLine: jasmine.Spy };
  let dialog: { open: jasmine.Spy };
  let snackbar: jasmine.SpyObj<SnackbarService>;
  let clip: jasmine.Spy;
  let svc: RepertoireShareService;

  beforeEach(() => {
    launcher = { open: jasmine.createSpy('open') };
    reps = { shareLine: jasmine.createSpy('shareLine').and.returnValue(of({ shareToken: 'tok', expiresAt: null })) };
    dialog = { open: jasmine.createSpy('dialog') };
    snackbar = jasmine.createSpyObj<SnackbarService>('SnackbarService', ['copy', 'warn', 'info', 'offerCopy']);
    TestBed.configureTestingModule({
      providers: [
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: RoomLauncherService, useValue: launcher },
        { provide: RepertoireService, useValue: reps },
        { provide: MatDialog, useValue: dialog },
        { provide: SnackbarService, useValue: snackbar },
      ],
    });
    svc = TestBed.inject(RepertoireShareService);
    spyOn(svc, 'mobileShare').and.returnValue(false);
    clip = spyOn(navigator.clipboard, 'writeText').and.returnValue(Promise.resolve());
  });

  it('Gemeinsam analysieren: Baum, Stelle und Name „Repertoire · Linie · Zug“ an den Raum-Einstieg', () => {
    const t = target();
    svc.openRoom(t);
    expect(launcher.open).toHaveBeenCalledWith({ title: 'Weiß · Sizilianisch · 1.e4', root: t.root, current: t.current });
  });

  it('PGN kopieren schreibt synchron im Klick den Baum als PGN', async () => {
    svc.copyPgn(target());
    expect(clip).toHaveBeenCalledTimes(1);
    const pgn = clip.calls.mostRecent().args[0] as string;
    expect(pgn).toContain('[Event "Weiß · Sizilianisch"]');
    expect(pgn).toContain('1. e4 c5');
    await Promise.resolve(); await Promise.resolve();
    expect(snackbar.copy).toHaveBeenCalled();
  });

  it('Link als Besitzer: Nur-Ansehen-Link anlegen und im Link-Dialog zeigen', () => {
    svc.shareLink(target());
    expect(reps.shareLine).toHaveBeenCalledWith(5, jasmine.objectContaining({ title: 'Sizilianisch', chapter: false }));
    expect(dialog.open).toHaveBeenCalledWith(ShareLineDialogComponent, jasmine.objectContaining({
      data: jasmine.objectContaining({ url: `${location.origin}/l/tok` }),
    }));
  });

  it('Link ohne Besitz: Analysebrett-Link sofort kopieren, kein Serveraufruf', () => {
    svc.shareLink(target({ canPublish: false }));
    expect(reps.shareLine).not.toHaveBeenCalled();
    expect(clip).toHaveBeenCalledWith(jasmine.stringMatching(/\/analysis\?fen=.*moves=e2e4/));
  });

  it('Link offline: Analysebrett-Link, auch als Besitzer', () => {
    svc.shareLink(target(), true);
    expect(reps.shareLine).not.toHaveBeenCalled();
    expect(clip).toHaveBeenCalled();
  });

  it('Server lehnt ab (404, fremdes Repertoire): Analysebrett-Link mit Knopf „Kopieren“ statt ungefragt zu schreiben', () => {
    reps.shareLine.and.returnValue(throwError(() => new HttpErrorResponse({ status: 404 })));
    svc.shareLink(target());
    expect(clip).not.toHaveBeenCalled();
    expect(snackbar.offerCopy).toHaveBeenCalledWith(jasmine.stringMatching(/\/analysis\?/), jasmine.any(String));
  });

  it('zu groß für den Nur-Ansehen-Link (400): der Hinweis sagt, dass der Link nur die Stellung zeigt', () => {
    reps.shareLine.and.returnValue(throwError(() => new HttpErrorResponse({ status: 400 })));
    svc.shareLink(target());
    expect(snackbar.offerCopy).toHaveBeenCalledWith(jasmine.stringMatching(/\/analysis\?/), jasmine.any(String), 'repertoire.shareMenu.linkTooLarge');
  });

  it('nicht alle Linien im Baum: der Raum sagt, wie viele fehlen; das PGN enthält alle', () => {
    const t = target({ lineName: null, chapterPgn: '[Event "a"]\n\n1. e4 *\n', missingLines: 3 });
    svc.openRoom(t);
    expect(launcher.open).toHaveBeenCalledTimes(1);
    expect(snackbar.info).toHaveBeenCalledOnceWith('repertoire.shareMenu.missingInRoom', jasmine.anything());
    svc.copyPgn(t);
    expect(clip).toHaveBeenCalledWith(t.chapterPgn);
  });

  it('Baum mit mehreren Linien: Link als Kapitel', () => {
    svc.shareLink(target({ lineName: null, chapterPgn: '[Event "a"]\n\n1. e4 *\n' }));
    expect(reps.shareLine).toHaveBeenCalledWith(5, { pgn: '[Event "a"]\n\n1. e4 *\n', title: '1.e4', chapter: true });
  });
});
