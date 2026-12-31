import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { provideTranslateService } from '@ngx-translate/core';
import { ShareRepertoireDialogComponent } from './share-repertoire-dialog.component';
import { RepertoireService } from '../../core/repertoire.service';
import { FriendsService } from '../../core/friends.service';
import { SnackbarService } from '../../core/snackbar.service';

describe('ShareRepertoireDialogComponent', () => {
  let fixture: ComponentFixture<ShareRepertoireDialogComponent>;
  let component: ShareRepertoireDialogComponent;
  let repertoireService: jasmine.SpyObj<RepertoireService>;
  let friendsService: jasmine.SpyObj<FriendsService>;
  const dialogRef = { close: jasmine.createSpy('close') };

  const friend = (userId: number, username: string) => ({
    friendshipId: userId, userId, username, displayName: null,
    chessComUsername: null, lichessUsername: null, fideId: null, chessResultsId: null,
  });

  beforeEach(async () => {
    repertoireService = jasmine.createSpyObj('RepertoireService', ['getShareRecipients', 'share', 'unshare', 'update']);
    friendsService = jasmine.createSpyObj('FriendsService', ['getFriends']);
    friendsService.getFriends.and.returnValue(of([friend(2, 'alice'), friend(3, 'bob')]));
    repertoireService.getShareRecipients.and.returnValue(of([]));

    await TestBed.configureTestingModule({
      imports: [ShareRepertoireDialogComponent],
      providers: [provideTranslateService({ fallbackLang: 'en' }), 
        { provide: MatDialogRef, useValue: dialogRef },
        { provide: MAT_DIALOG_DATA, useValue: { repertoireId: 10, repertoireName: 'X' } },
        { provide: RepertoireService, useValue: repertoireService },
        { provide: FriendsService, useValue: friendsService },
        { provide: SnackbarService, useValue: jasmine.createSpyObj('SnackbarService', ['info', 'success']) },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(ShareRepertoireDialogComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('loads friends and recipients on init', () => {
    expect(component.loading).toBeFalse();
    expect(component.selectableFriends.length).toBe(2);
  });

  it('„Ergänzungen mitgeben“: an nach Vorgabe, sofort gespeichert, nach einem Fehler zurück', () => {
    const seen: boolean[] = [];
    component.ownLinesChanged = p => seen.push(p);
    const toggle = () => (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('.share-option button')!;
    expect(toggle().getAttribute('aria-checked')).toBe('true');
    repertoireService.update.and.returnValue(of({}) as never);
    toggle().click();
    expect(repertoireService.update).toHaveBeenCalledOnceWith(10, { ownLinesPrivate: true });
    repertoireService.update.and.returnValue(throwError(() => new Error('x')));
    component.setOption(true);
    fixture.detectChanges();
    expect(toggle().getAttribute('aria-checked')).toBe('false');
    expect(seen).toEqual([true]);
  });

  it('excludes already-shared friends', () => {
    repertoireService.getShareRecipients.and.returnValue(of([{ userId: 2, username: 'alice', displayName: null, sharedAt: '' }]));
    const f = TestBed.createComponent(ShareRepertoireDialogComponent);
    f.detectChanges();
    expect(f.componentInstance.selectableFriends.map(x => x.userId)).toEqual([3]);
  });

  it('shares selected friends and moves them to recipients', () => {
    repertoireService.share.and.returnValue(of({ shared: 1, skipped: [] }));
    component.toggle(2, true);
    component.share();
    expect(repertoireService.share).toHaveBeenCalledWith(10, [2]);
    expect(component.recipients.some(r => r.userId === 2)).toBeTrue();
  });

  it('unshares a recipient', () => {
    component.recipients = [{ userId: 2, username: 'alice', displayName: null, sharedAt: '' }];
    repertoireService.unshare.and.returnValue(of(void 0));
    component.unshare(component.recipients[0]);
    expect(repertoireService.unshare).toHaveBeenCalledWith(10, 2);
    expect(component.recipients.length).toBe(0);
  });

  // Template/Logik teilt er sich mit dem Kurs-Dialog — nur der i18n-Namensraum unterscheidet sie.
  it('uses the repertoire i18n namespace in the shared template', () => {
    expect(component.tk('hint')).toBe('repertoire.share.hint');
    const el = fixture.nativeElement as HTMLElement;
    // Kurzer Titel, der Name steht als Unterzeile (ohne geladene Übersetzung liefert die Pipe den Key).
    expect(el.querySelector('h2')?.textContent?.trim()).toBe('repertoire.share.action');
    expect(el.querySelector('.subtitle')?.textContent).toBe('X');
  });

  it('closes when loading fails', () => {
    friendsService.getFriends.and.returnValue(throwError(() => new Error('x')));
    const f = TestBed.createComponent(ShareRepertoireDialogComponent);
    f.detectChanges();
    expect(dialogRef.close).toHaveBeenCalled();
  });

  it('d9: gesperrtes „Teilen (0)“ nennt den Grund, bis ein Freund angehakt ist; ohne Freunde keiner', () => {
    const el = fixture.nativeElement as HTMLElement;
    const why = () => el.querySelector('mat-dialog-actions > .why');
    expect(why()?.textContent).toContain('common.pickFriendFirst');
    expect(why()?.getAttribute('role')).toBe('status');
    component.toggle(2, true);
    fixture.detectChanges();
    expect(why()).toBeNull();

    friendsService.getFriends.and.returnValue(of([]));
    const f = TestBed.createComponent(ShareRepertoireDialogComponent);
    f.detectChanges();
    expect((f.nativeElement as HTMLElement).querySelector('mat-dialog-actions > .why')).toBeNull();
  });
});
