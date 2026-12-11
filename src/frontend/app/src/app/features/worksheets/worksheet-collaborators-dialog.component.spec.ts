import { ChangeDetectorRef } from '@angular/core';
import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { TranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { FriendsService } from '../../core/friends.service';
import { SnackbarService } from '../../core/snackbar.service';
import { WorksheetCollaboratorsDialogComponent } from './worksheet-collaborators-dialog.component';
import { WorksheetService } from './worksheet.service';

describe('WorksheetCollaboratorsDialogComponent (1.144.0)', () => {
  const user = (userId: number, username: string) => ({
    userId, username, displayName: null, chessComUsername: null, lichessUsername: null, fideId: null, chessResultsId: null,
  });
  let worksheets: { collaborators: jasmine.Spy; addCollaborators: jasmine.Spy; removeCollaborator: jasmine.Spy };
  let friends: { getFriends: jasmine.Spy; search: jasmine.Spy };

  function make(): WorksheetCollaboratorsDialogComponent {
    worksheets = {
      collaborators: jasmine.createSpy('collaborators').and.returnValue(of([
        { userId: 2, username: 'schon', displayName: null, sharedAt: '' },
      ])),
      addCollaborators: jasmine.createSpy('addCollaborators').and.returnValue(of({ shared: 1, skipped: [] })),
      removeCollaborator: jasmine.createSpy('removeCollaborator').and.returnValue(of(undefined)),
    };
    friends = {
      getFriends: jasmine.createSpy('getFriends').and.returnValue(of([])),
      search: jasmine.createSpy('search').and.returnValue(of([user(2, 'schon'), user(5, 'kollegin')])),
    };
    TestBed.configureTestingModule({
      providers: [
        { provide: MAT_DIALOG_DATA, useValue: { worksheetId: 4, worksheetName: 'Gabeln' } },
        { provide: MatDialogRef, useValue: { close: jasmine.createSpy('close') } },
        { provide: WorksheetService, useValue: worksheets },
        { provide: FriendsService, useValue: friends },
        { provide: SnackbarService, useValue: { success: () => {}, info: () => {} } },
        { provide: TranslateService, useValue: { instant: (k: string) => k } },
        { provide: ChangeDetectorRef, useValue: { markForCheck: () => {} } },
      ],
    });
    const c = TestBed.runInInjectionContext(() => new WorksheetCollaboratorsDialogComponent());
    c.ngOnInit();
    return c;
  }

  it('findet auch Nicht-Freunde, blendet schon Beteiligte aus und fügt den Gefundenen hinzu', fakeAsync(() => {
    const c = make();
    expect(c.recipients.map(r => r.userId)).toEqual([2]);

    c.onSearch('kol');
    tick(300);
    expect(friends.search).toHaveBeenCalledWith('kol');
    expect(c.searchResults.map(u => u.userId)).withContext('schon dabei = ausgeblendet').toEqual([5]);

    c.pickFound(c.searchResults[0], true);
    c.share();
    expect(worksheets.addCollaborators).toHaveBeenCalledWith(4, [5]);
    expect(c.recipients.map(r => r.userId)).toEqual([2, 5]);
    expect(c.searchResults).toEqual([]);
  }));

  it('sucht erst ab zwei Zeichen', fakeAsync(() => {
    const c = make();
    c.onSearch('k');
    tick(300);
    expect(friends.search).not.toHaveBeenCalled();
    expect(c.searchDone).toBeFalse();
  }));
});
