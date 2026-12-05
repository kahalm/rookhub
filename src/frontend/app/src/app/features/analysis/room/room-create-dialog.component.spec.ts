import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { of, throwError } from 'rxjs';
import { AuthService } from '../../../core/auth.service';
import { AnalysisRoomService } from './analysis-room.service';
import { RoomCreateDialogComponent } from './room-create-dialog.component';
import { RoomLaunch } from './room-launch';

describe('RoomCreateDialogComponent (1.103.0)', () => {
  function setup(data: RoomLaunch, create = jasmine.createSpy('create').and.returnValue(of({ token: 'T1', editKey: 'K' }))) {
    const close = jasmine.createSpy('close');
    const remember = jasmine.createSpy('rememberKey');
    TestBed.configureTestingModule({
      imports: [RoomCreateDialogComponent],
      providers: [provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: MAT_DIALOG_DATA, useValue: data }, { provide: MatDialogRef, useValue: { close } },
        { provide: AuthService, useValue: { isLoggedIn: true } },
        { provide: AnalysisRoomService, useValue: { create, rememberKey: remember, guestName: () => '' } }],
    });
    const fixture = TestBed.createComponent(RoomCreateDialogComponent);
    fixture.detectChanges();
    return { fixture, c: fixture.componentInstance, create, close, remember };
  }

  it('Feld ist mit dem Vorschlag belegt; „Raum eröffnen“ legt mit Namen, Baum und Stelle an', () => {
    const { fixture, c, create, close, remember } = setup({ title: 'Anna – Ben, 05.12.2026', moves: ['e2e4', 'e7e5'], ply: 1 });
    expect(c.title).toBe('Anna – Ben, 05.12.2026');
    c.title = 'Mein Raum';
    (fixture.nativeElement.querySelector('.create-btn') as HTMLButtonElement).click();
    expect(create).toHaveBeenCalledWith(jasmine.any(String), jasmine.any(Object), ['e2e4'], null, 'Mein Raum');
    expect(remember).toHaveBeenCalledWith('T1', 'K');
    expect(close).toHaveBeenCalledWith({ token: 'T1' });
  });

  it('Fehler bleiben im Dialog stehen; Unlesbares wird gar nicht erst geschickt', () => {
    const failing = jasmine.createSpy('create').and.returnValue(throwError(() => ({ status: 500 })));
    const { fixture, c, close } = setup({ title: null, fen: 'kaputt' }, failing);
    c.create();
    expect(failing).not.toHaveBeenCalled();
    expect(c.error()).toBe('analysisRoom.create.unreadable');
    c.data.fen = null;
    c.create();
    fixture.detectChanges();
    expect(close).not.toHaveBeenCalled();
    expect(fixture.nativeElement.querySelector('.error')).not.toBeNull();
    expect(c.busy()).toBeFalse();
  });
});
