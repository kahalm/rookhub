import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialog, MatDialogRef } from '@angular/material/dialog';
import { provideRouter } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { BoardGameTime } from './board-game-time.service';
import { BoardGameTimeComponent } from './board-game-time.component';
import { BoardGameTimeDialogComponent } from './board-game-time-dialog.component';
import { UndatedBoardGamesComponent } from '../training-goals/undated-board-games.component';

const time = (over: Partial<BoardGameTime> = {}): BoardGameTime => ({
  gameId: 7, white: 'Anna', black: 'Bernd', date: '2026-03-14', seconds: 10440, origin: 'clock', reason: null, duplicateOf: null,
  autoSeconds: 10440, autoOrigin: 'clock', ...over,
});

describe('Partien am Brett als Trainingszeit', () => {
  let http: HttpTestingController;
  const close = jasmine.createSpy('close');
  const setup = (data?: BoardGameTime) => {
    close.calls.reset();
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideTranslateService({ fallbackLang: 'en' }),
      { provide: MAT_DIALOG_DATA, useValue: data }, { provide: MatDialogRef, useValue: { close } }] });
    http = TestBed.inject(HttpTestingController);
  };
  afterEach(() => http.verify());

  describe('Zeile auf der Partieseite', () => {
    const mount = async (answer: BoardGameTime | null) => {
      setup();
      const f = TestBed.createComponent(BoardGameTimeComponent);
      f.componentRef.setInput('gameId', 7);
      f.detectChanges();
      http.expectOne('/api/games/7/board-time').flush(answer);
      await f.whenStable();
      f.detectChanges();
      return f;
    };

    it('nennt Dauer und Herkunft', async () => {
      const f = await mount(time());
      expect(f.componentInstance.hours(time())).toBe(2);
      expect(f.componentInstance.minutes(time())).toBe('54');
      expect(f.nativeElement.textContent).toContain('games.boardTime.origin.clock');
    });

    it('nennt den Grund, wenn sie nicht zählt', async () => {
      const f = await mount(time({ seconds: 0, date: null, reason: 'noDate' }));
      expect(f.nativeElement.textContent).toContain('games.boardTime.off.noDate');
    });

    it('zeigt bei Online- und fremden Partien nichts', async () => {
      expect((await mount(null)).nativeElement.querySelector('button')).toBeNull();
    });

    it('übernimmt die geänderte Dauer aus dem Dialog', async () => {
      const f = await mount(time());
      const next = time({ seconds: 3600, origin: 'own' });
      spyOn(TestBed.inject(MatDialog), 'open').and.returnValue({ afterClosed: () => of(next) } as never);
      f.nativeElement.querySelector('button').click();
      expect(f.componentInstance.time()).toEqual(next);
    });
  });

  describe('Dialog', () => {
    const mount = (data: BoardGameTime) => {
      setup(data);
      const f = TestBed.createComponent(BoardGameTimeDialogComponent);
      f.detectChanges();
      return f;
    };

    it('eine Partie ohne Beleg lässt sich von Hand eintragen, „Nicht mitzählen“ fehlt dort', () => {
      const f = mount(time({ seconds: 0, autoSeconds: 14400, reason: 'unproven' }));
      expect(f.nativeElement.textContent).toContain('games.boardTime.info.unproven');
      expect(f.nativeElement.querySelector('.exclude')).toBeNull();
      f.nativeElement.querySelector('.save').click();
      const req = http.expectOne('/api/games/7/board-time');
      expect(req.request.body).toEqual({ minutes: 240 });
      req.flush(time());
    });

    it('speichert Stunden und Minuten als Minuten', () => {
      const f = mount(time());
      expect([f.componentInstance.hours(), f.componentInstance.minutes()]).toEqual([2, 54]);
      f.componentInstance.hours.set(5);
      f.detectChanges();
      f.nativeElement.querySelector('.save').click();
      const req = http.expectOne('/api/games/7/board-time');
      expect([req.request.method, req.request.body]).toEqual(['PUT', { minutes: 354 }]);
      req.flush(time({ seconds: 354 * 60, origin: 'own' }));
      expect(close).toHaveBeenCalledWith(jasmine.objectContaining({ origin: 'own' }));
    });

    it('nimmt nur gültige Dauern bis 12 Stunden', () => {
      const c = mount(time()).componentInstance;
      for (const [h, m, sum] of [[12, 0, 720], [12, 1, null], [0, 0, null], [1, 60, null], [-1, 30, null], [null, 45, 45]] as const) {
        c.hours.set(h); c.minutes.set(m);
        expect(c.total()).withContext(`${h}:${m}`).toBe(sum);
      }
    });

    it('schickt 0 für „nicht mitzählen“ und null für automatisch', () => {
      const f = mount(time({ origin: 'own' }));
      f.nativeElement.querySelector('.exclude').click();
      const off = http.expectOne('/api/games/7/board-time');
      expect(off.request.body).toEqual({ minutes: 0 });
      off.flush({}, { status: 500, statusText: 'x' });
      f.detectChanges();
      f.nativeElement.querySelector('.auto').click();
      expect(http.expectOne('/api/games/7/board-time').request.body).toEqual({ minutes: null });
    });

    it('führt ohne Datum zum Korrigieren statt eine Dauer anzubieten', () => {
      const f = mount(time({ reason: 'noDate', date: null, seconds: 0 }));
      expect(f.nativeElement.querySelector('.save')).toBeNull();
      expect(f.nativeElement.querySelector('a.fix').getAttribute('href')).toBe('/games/7/edit');
    });
  });

  it('Trainingsziele: nennt nur die Partien ohne Datum, mit Link zum Nachtragen', async () => {
    setup();
    const f = TestBed.createComponent(UndatedBoardGamesComponent);
    f.detectChanges();
    http.expectOne('/api/games/board-time').flush([time(), time({ gameId: 8, reason: 'noDate' }), time({ gameId: 9, reason: 'notOwn' })]);
    await f.whenStable();
    f.detectChanges();
    const links = [...f.nativeElement.querySelectorAll('a')].map((a: HTMLAnchorElement) => a.getAttribute('href'));
    expect(links).toEqual(['/games/8/edit']);
  });
});
