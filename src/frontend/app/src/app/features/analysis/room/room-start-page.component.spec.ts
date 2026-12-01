import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { AuthService } from '../../../core/auth.service';
import { RoomStartPageComponent, seedFromPgn } from './room-start-page.component';
import { ROOM_KEYS_KEY } from './analysis-room.service';
import { uciPath } from './analysis-room-state';

const PGN = '[Event "Live"]\n[White "A"]\n[Black "B"]\n\n1. e4 e5 2. Nf3 (2. f4 exf4) 2... Nc6 3. Bb5 *';

describe('RoomStartPageComponent (/analysis/room/new)', () => {
  it('seedFromPgn: Hauptlinie bis zum Halbzug, ohne Varianten; ohne/zu großer Halbzug = alles', () => {
    const s = seedFromPgn(PGN, 3)!;
    expect(uciPath(s.current)).toEqual(['e2e4', 'e7e5', 'g1f3']);
    expect(s.root.children.length).toBe(1);
    expect(s.root.children[0].children[0].children.length).toBe(1);   // 2. f4 fehlt
    expect(s.current.children.length).toBe(0);                        // nichts nach dem aktuellen Zug
    expect(uciPath(seedFromPgn(PGN, null)!.current)).toEqual(['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1b5']);
    expect(uciPath(seedFromPgn(PGN, 99)!.current).length).toBe(5);
    expect(seedFromPgn(PGN, 0)!.current.parent).toBeNull();          // Halbzug 0 = Ausgangsstellung
    expect(seedFromPgn('kein pgn', null)).toBeNull();
  });

  async function setup(query: Record<string, string>) {
    localStorage.removeItem(ROOM_KEYS_KEY);
    await TestBed.configureTestingModule({
      imports: [RoomStartPageComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideTranslateService({ fallbackLang: 'en' }),
        { provide: AuthService, useValue: { isLoggedIn: true } },
        { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap(query) } } }],
    }).compileComponents();
    const router = TestBed.inject(Router);
    const nav = spyOn(router, 'navigate').and.resolveTo(true);
    const fixture = TestBed.createComponent(RoomStartPageComponent);
    fixture.detectChanges();
    return { fixture, http: TestBed.inject(HttpTestingController), nav };
  }

  afterEach(() => localStorage.removeItem(ROOM_KEYS_KEY));

  it('Live-Partie: holt das PGN, legt den Raum bis zum Zug an und geht mit Teilen-Dialog hinein (ersetzt die Adresse)', async () => {
    const { http, nav } = await setup({ live: 'AbCdEfGh.XyZ12345', ply: '2' });
    http.expectOne('/api/live-boards/pgn/AbCdEfGh/XyZ12345').flush(PGN);
    const create = http.expectOne('/api/analysis-rooms');
    expect(create.request.body.current).toEqual(['e2e4', 'e7e5']);
    expect(create.request.body.tree.n.map((n: { u: string }) => n.u)).toEqual(['e2e4', 'e7e5']);
    create.flush({ token: 'RoomRoom01', editKey: 'k'.repeat(24) });
    expect(nav).toHaveBeenCalledWith(['/analysis/room', 'RoomRoom01'], { replaceUrl: true, state: { share: true } });
    expect(localStorage.getItem(ROOM_KEYS_KEY)).toContain('RoomRoom01');
  });

  it('ohne Parameter (ClubHub): leeres Brett aus der Grundstellung; Fehler zeigt Wiederholen', async () => {
    const { fixture, http, nav } = await setup({});
    const create = http.expectOne('/api/analysis-rooms');
    expect(create.request.body.tree.n).toEqual([]);
    expect(create.request.body.current).toEqual([]);
    create.flush({ code: 'room_bad_request' }, { status: 400, statusText: 'Bad Request' });
    fixture.detectChanges();
    expect(nav).not.toHaveBeenCalled();
    expect((fixture.nativeElement as HTMLElement).querySelector('[role=alert]')).not.toBeNull();
  });
});
