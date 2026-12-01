import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { MatDialog } from '@angular/material/dialog';
import { Router } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { AuthService } from '../../../core/auth.service';
import { createRoot, playUci } from '../analysis-tree';
import { ROOM_KEYS_KEY } from './analysis-room.service';
import { StartRoomButtonComponent } from './start-room-button.component';

describe('StartRoomButtonComponent', () => {
  afterEach(() => localStorage.removeItem(ROOM_KEYS_KEY));

  it('legt den Raum mit Baum und Stelle an, merkt den Schlüssel, zeigt den Link und führt auf Wunsch hinein', () => {
    const dialog = { open: jasmine.createSpy('open').and.returnValue({ afterClosed: () => of('open') }) };
    const router = { navigate: jasmine.createSpy('navigate').and.returnValue(Promise.resolve(true)) };
    TestBed.configureTestingModule({
      imports: [StartRoomButtonComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: MatDialog, useValue: dialog }, { provide: Router, useValue: router },
        { provide: AuthService, useValue: { isLoggedIn: true } }],
    });
    const root = createRoot('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
    const e4 = playUci(root, 'e2e4')!;
    const fixture = TestBed.createComponent(StartRoomButtonComponent);
    fixture.componentRef.setInput('root', root);
    fixture.componentRef.setInput('current', e4);
    fixture.detectChanges();
    (fixture.nativeElement.querySelector('button') as HTMLButtonElement).click();
    const req = TestBed.inject(HttpTestingController).expectOne('/api/analysis-rooms');
    expect(req.request.body.tree).toEqual({ n: [{ p: -1, u: 'e2e4' }] });
    expect(req.request.body.current).toEqual(['e2e4']);
    expect(req.request.body.name).toBeNull();
    req.flush({ token: 'AbCdEfGhIj', editKey: 'k'.repeat(24) });
    expect(JSON.parse(localStorage.getItem(ROOM_KEYS_KEY)!)).toEqual({ AbCdEfGhIj: 'k'.repeat(24) });
    expect(dialog.open.calls.mostRecent().args[1].data).toEqual({ token: 'AbCdEfGhIj', editKey: 'k'.repeat(24), created: true });
    expect(router.navigate).toHaveBeenCalledWith(['/analysis/room', 'AbCdEfGhIj']);
  });
});
