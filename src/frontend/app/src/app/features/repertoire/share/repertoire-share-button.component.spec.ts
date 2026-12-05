import { TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { createRoot } from '../../analysis/analysis-tree';
import { SnackbarService } from '../../../core/snackbar.service';
import { RepertoireShareButtonComponent } from './repertoire-share-button.component';
import { RepertoireShareService } from './repertoire-share.service';
import { RepertoireShareTarget } from './repertoire-share.util';

describe('RepertoireShareButtonComponent', () => {
  const root = createRoot('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
  const t: RepertoireShareTarget = { repertoireId: 1, repertoireName: 'R', lineName: 'L', root, current: root, flipped: false };
  let share: jasmine.SpyObj<RepertoireShareService>;
  let snackbar: jasmine.SpyObj<SnackbarService>;

  function create(offline = false, value: RepertoireShareTarget | null = t) {
    TestBed.resetTestingModule();
    share = jasmine.createSpyObj<RepertoireShareService>('RepertoireShareService', ['openRoom', 'shareLink', 'copyPgn']);
    snackbar = jasmine.createSpyObj<SnackbarService>('SnackbarService', ['info']);
    TestBed.configureTestingModule({
      imports: [RepertoireShareButtonComponent],
      providers: [provideTranslateService({ fallbackLang: 'en' }), provideNoopAnimations(),
        { provide: RepertoireShareService, useValue: share }, { provide: SnackbarService, useValue: snackbar }],
    });
    const fixture = TestBed.createComponent(RepertoireShareButtonComponent);
    fixture.componentRef.setInput('target', () => value);
    fixture.componentRef.setInput('offline', offline);
    fixture.detectChanges();
    (fixture.nativeElement.querySelector('.rep-share-btn') as HTMLButtonElement).click();
    fixture.detectChanges();
    return fixture;
  }

  const item = (cls: string) => document.querySelector(`.rep-share-menu .${cls}`) as HTMLButtonElement;

  afterEach(() => document.querySelectorAll('.cdk-overlay-container').forEach(e => e.remove()));

  it('Menü mit drei Wegen; jeder liest das Ziel beim Klick', () => {
    create();
    item('share-room').click();
    expect(share.openRoom).toHaveBeenCalledWith(t);
    create();
    item('share-link').click();
    expect(share.shareLink).toHaveBeenCalledWith(t, false);
    create();
    item('share-pgn').click();
    expect(share.copyPgn).toHaveBeenCalledWith(t);
  });

  it('offline: Raum gesperrt, Link geht als Analysebrett-Link', () => {
    create(true);
    expect(item('share-room').disabled).toBeTrue();
    item('share-link').click();
    expect(share.shareLink).toHaveBeenCalledWith(t, true);
  });

  it('nichts Lesbares: Hinweis statt stiller Klick', () => {
    create(false, null);
    item('share-pgn').click();
    expect(share.copyPgn).not.toHaveBeenCalled();
    expect(snackbar.info).toHaveBeenCalled();
  });
});
