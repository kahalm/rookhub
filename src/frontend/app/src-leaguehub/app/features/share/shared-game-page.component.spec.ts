import { TestBed } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { AuthService } from '@rh/core/auth.service';
import { LeagueApiService } from '../../core/league-api.service';
import { SharedLeagueGame } from '../../core/league.models';
import { SharedGamePageComponent } from './shared-game-page.component';

// Erfundene Spieler.
const GAME: SharedLeagueGame = { league: 'Landesliga', season: '2026/27', round: 3, board: 2, home: 'Testdorf', away: 'Bergheim',
  white: 'Ackermann, Anna', whiteElo: 1800, black: 'Brunner, Bert', blackElo: null, result: '1 - 0', pgn: '1.e4 e5 *', expires: '2027-02-09' };

describe('SharedGamePageComponent', () => {
  let api: jasmine.SpyObj<LeagueApiService>;
  let auth: { has: (p: string) => boolean };

  async function create() {
    TestBed.configureTestingModule({ imports: [SharedGamePageComponent], providers: [provideRouter([]), provideTranslateService({ fallbackLang: 'de' }),
      { provide: LeagueApiService, useValue: api }, { provide: AuthService, useValue: auth },
      { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ token: 'T' }) } } }] });
    const f = TestBed.createComponent(SharedGamePageComponent);
    f.detectChanges();
    await f.whenStable();
    f.detectChanges();
    return f.nativeElement as HTMLElement;
  }

  beforeEach(() => { api = jasmine.createSpyObj<LeagueApiService>('LeagueApiService', ['sharedGame']); auth = { has: () => false }; });

  it('zeigt die eine Partie samt Nachspielen, nur lesend', async () => {
    api.sharedGame.and.resolveTo(GAME);
    const el = await create();
    expect(api.sharedGame).toHaveBeenCalledOnceWith('T');
    expect(el.textContent).toContain('Ackermann, Anna');
    expect(el.textContent).toContain('Runde 3 · Brett 2');
    expect(el.textContent).toContain('gültig bis 09.02.2027');
    expect(el.querySelector('lh-game-replay')).not.toBeNull();
  });

  // UI-Sweep 2026-11-30 (d12-l-partie-link-saison-doppelt / -steuerung-ueberlappt-hinweis)
  it('Saison nur, wenn der Liganame sie nicht schon trägt; Hinweiszeile mit eigener Klasse', async () => {
    api.sharedGame.and.resolveTo({ ...GAME, league: 'TMM 1.Klasse 2026/2027' });
    const el = await create();
    expect(el.querySelector('.when')!.textContent).toContain('TMM 1.Klasse 2026/2027 · Runde 3');
    expect(el.textContent).not.toContain('2026/27');
    expect(el.querySelector('.share-stand.game-stand')).not.toBeNull();
    expect(el.querySelector('.match .elo')!.textContent).toBe('1800');
  });

  for (const [raw, shown] of [['1 - 0', '1–0'], ['½ - ½', '½–½'], ['+ - -', '+\u00a0:\u00a0\u2212']]) {
    it(`Ergebnis „${raw}“ steht als „${shown}“ da`, async () => {
      api.sharedGame.and.resolveTo({ ...GAME, result: raw });
      expect((await create()).querySelector('.score')!.textContent).toBe(shown);
    });
  }

  it('anonymisierte Partie: ohne Brett und Mannschaften', async () => {
    api.sharedGame.and.resolveTo({ ...GAME, board: null, home: null, away: null, white: 'Testdorf' });
    const el = await create();
    expect(el.textContent).not.toContain('Brett');
    expect(el.textContent).not.toContain('Bergheim');
  });

  it('404 = „Link ungültig", anderer Fehler bietet „Neu laden"', async () => {
    api.sharedGame.and.rejectWith(new HttpErrorResponse({ status: 404 }));
    expect((await create()).textContent).toContain('Link ungültig');
    TestBed.resetTestingModule();
    api.sharedGame.and.rejectWith(new HttpErrorResponse({ status: 429 }));
    const el = await create();
    expect(el.textContent).not.toContain('Link ungültig');
    expect(el.textContent).toContain('Neu laden');
  });

  // UI-Sweep 2026-11-10 (d10-l-partie-link-ungueltig-ohne-weg): „Link ungültig“ bietet immer einen Weg zurück.
  it('„Link ungültig“: mit Leserecht zu den Vereinspartien, sonst zur Startseite', async () => {
    api.sharedGame.and.rejectWith(new HttpErrorResponse({ status: 404 }));
    auth.has = p => p === 'league.view';
    let a = (await create()).querySelector<HTMLAnchorElement>('.gate .actions a.btn-sec');
    expect(a?.textContent).toContain('Zu den Vereinspartien');
    expect(a?.getAttribute('href')).toBe('/verein');
    TestBed.resetTestingModule();
    auth.has = () => false;
    a = (await create()).querySelector<HTMLAnchorElement>('.gate .actions a.btn-sec');
    expect(a?.textContent).toContain('Zur Startseite');
    expect(a?.getAttribute('href')).toBe('/');
  });

  it('die Paarung steht nur im Kopf der Karte, nicht noch einmal über dem Brett (d14)', async () => {
    api.sharedGame.and.resolveTo({ ...GAME, pgn: '[White "Ackermann, Anna"]\n[Black "Brunner, Bert"]\n\n1. e4 e5 *' });
    const el = await create();
    expect(el.querySelector('lh-game-replay .replay-moves')).not.toBeNull();
    expect(el.querySelector('.replay-head')).toBeNull();
  });
});
