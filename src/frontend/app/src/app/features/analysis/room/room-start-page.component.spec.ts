import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { TranslateLoader, TranslateService, TranslationObject, provideTranslateService } from '@ngx-translate/core';
import { Subject } from 'rxjs';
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

  function submit(fixture: { nativeElement: HTMLElement; detectChanges(): void }) {
    fixture.detectChanges();
    (fixture.nativeElement.querySelector('.create-btn') as HTMLButtonElement).click();
  }

  it('Live-Partie: holt das PGN, schlägt den Namen aus den Kopfzeilen vor, legt den Raum bis zum Zug an und geht hinein', async () => {
    const { fixture, http, nav } = await setup({ live: 'AbCdEfGh.XyZ12345', ply: '2' });
    http.expectOne('/api/live-boards/pgn/AbCdEfGh/XyZ12345').flush(PGN);
    fixture.detectChanges();
    expect(fixture.componentInstance.title).toBe('A – B · Live');
    expect(http.match('/api/analysis-rooms').length).toBe(0);   // erst nach „Raum eröffnen“
    fixture.componentInstance.title = 'Mein Raum';
    submit(fixture);
    const create = http.expectOne('/api/analysis-rooms');
    expect(create.request.body.current).toEqual(['e2e4', 'e7e5']);
    expect(create.request.body.title).toBe('Mein Raum');
    expect(create.request.body.tree.n.map((n: { u: string }) => n.u)).toEqual(['e2e4', 'e7e5']);
    create.flush({ token: 'RoomRoom01', editKey: 'k'.repeat(24) });
    expect(nav).toHaveBeenCalledWith(['/analysis/room', 'RoomRoom01'], { replaceUrl: true, state: { share: true } });
    expect(localStorage.getItem(ROOM_KEYS_KEY)).toContain('RoomRoom01');
  });

  it('ohne Parameter (ClubHub): leeres Brett, Name aus ?title=; Fehler bleibt mit Hinweis stehen', async () => {
    const { fixture, http, nav } = await setup({ title: 'U12 · 05.12.2026' });
    expect(fixture.componentInstance.title).toBe('U12 · 05.12.2026');
    submit(fixture);
    const create = http.expectOne('/api/analysis-rooms');
    expect(create.request.body.tree.n).toEqual([]);
    expect(create.request.body.current).toEqual([]);
    create.flush({ code: 'room_bad_request' }, { status: 400, statusText: 'Bad Request' });
    fixture.detectChanges();
    expect(nav).not.toHaveBeenCalled();
    expect((fixture.nativeElement as HTMLElement).querySelector('[role=alert]')).not.toBeNull();
  });

  // d13-rk-raum-neu-roher-schluessel: Kaltstart in einem neuen Tab — die Sprachdatei ist noch unterwegs.
  for (const arrives of [true, false]) {
    it(`Kaltstart: Namensfeld erst nach der Sprachdatei${arrives ? ', nie der rohe Schlüssel' : ' — auch wenn sie ausfällt'}`, async () => {
      const file = new Subject<TranslationObject>();
      await TestBed.configureTestingModule({
        imports: [RoomStartPageComponent],
        providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
          provideTranslateService({ loader: { provide: TranslateLoader, useValue: { getTranslation: () => file } } }),
          { provide: AuthService, useValue: { isLoggedIn: true } },
          { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap({}) } } }],
      }).compileComponents();
      TestBed.inject(TranslateService).use('en').subscribe({ error: () => undefined });
      const fixture = TestBed.createComponent(RoomStartPageComponent);
      fixture.detectChanges();
      const el: HTMLElement = fixture.nativeElement;
      expect(el.querySelector('.name-card')).toBeNull();
      expect(el.querySelector('.busy')).not.toBeNull();
      if (arrives) { file.next({ analysisRoom: { defaultTitle: 'Analysis {{date}}' } }); file.complete(); } else file.error(new Error('weg'));
      fixture.detectChanges();
      expect(el.querySelector('.name-card')).not.toBeNull();
      if (arrives) expect(fixture.componentInstance.title).toMatch(/^Analysis [A-Z][a-z]{2} \d{1,2}, \d{4}$/);
    });
  }

  it('Kopf mit Zurück-Pfeil zum Analysebrett, Namensfeld mit Zähler', async () => {
    const { fixture } = await setup({ title: 'U12' });
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const back = el.querySelector('.header a.back')!;
    expect(back.getAttribute('href')).toBe('/analysis');
    expect(back.getAttribute('aria-label')).toBe('analysisRoom.toBoard');
    expect(el.querySelector('mat-hint')!.textContent).toBe('3 / 120');
    expect(el.querySelector('input')!.maxLength).toBe(120);
  });
});
