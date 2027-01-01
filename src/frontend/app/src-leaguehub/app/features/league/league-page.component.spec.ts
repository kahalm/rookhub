import { of } from 'rxjs';
import { ComponentFixture, TestBed, fakeAsync, flushMicrotasks, tick } from '@angular/core/testing';
import { provideTranslateService } from '@ngx-translate/core';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { AuthService } from '@rh/core/auth.service';
import { LineupsApiService } from '../../core/lineups';
import { LeagueApiService } from '../../core/league-api.service';
import { League, LeagueIndex } from '../../core/league.models';
import { LeaguePageComponent } from './league-page.component';
import { SOURCES_RETRIES, SOURCES_RETRY_MS } from '../../core/game-sources';
import { TEST_CLUB, provideTestClub } from '../../core/club-context.testing';

const INDEX: LeagueIndex = { season: '2026/27', generated: '27.09.2026, 21:00', leagues: [{ tnr: 10, name: 'Landesliga' }, { tnr: 20, name: '1. Klasse Ost' }],
  club: { id: 1, name: 'SK Testdorf', anonName: 'Testdorf', teamPrefix: 'Testdorf', region: 'tirol' } };

function league(tnr: number, teams: string[]): League {
  return {
    tnr, name: tnr === 10 ? 'Landesliga' : '1. Klasse Ost', season: '2026/27', level: 1, boards: 6, teams, source: '',
    rounds: [
      { round: 1, date: 'Sa 03.10.2026', played: true, open: false },
      { round: 2, date: 'So 04.10.2026', played: false, open: true },
      { round: 3, date: 'Sa 07.11.2026', played: false, open: false },
    ],
    fixtures: Object.fromEntries(teams.map(t => [t, {
      '1': { opp: 'X', home: true, status: 'played', boards: [], roster: [] },
      '2': { opp: `Gegner von ${t}`, home: false, status: 'open', boards: [], roster: [
        { rb: 1, n: 'Gast, Gerd', elo: 1800, p: 90, prev: '', cur: '', fide: `${t}-1`, g: 5, acc: [] },
        { rb: 2, n: 'Ohne, Fide', elo: null, p: 40, prev: '', cur: '', fide: null, g: 0, acc: [] },
      ] },
      '3': { opp: 'Y', home: true, status: 'locked', unlock_after: 2 },
    }])),
  };
}

describe('LeaguePageComponent', () => {
  let fixture: ComponentFixture<LeaguePageComponent>;
  let api: jasmine.SpyObj<LeagueApiService>;
  let router: jasmine.SpyObj<Router>;
  let lineupsApi: jasmine.SpyObj<LineupsApiService>;
  let perms: Set<string>;
  let query: Record<string, string>;

  beforeEach(() => {
    localStorage.removeItem('leaguehub');
    localStorage.removeItem('lh-all-leagues');
    sessionStorage.removeItem('leaguehub-round');
    perms = new Set(['league.view', 'league.manage']);
    query = {};
    api = jasmine.createSpyObj<LeagueApiService>('LeagueApiService', ['index', 'league', 'clearCache', 'startUpdate', 'updateStatus', 'createShare', 'deleteShare', 'card', 'pgn', 'sources', 'forecastStats', 'fixtureGames']);
    api.fixtureGames.and.resolveTo([]);
    api.forecastStats.and.resolveTo({ season: null, total: { fixtures: 0, top1: 0, top2: 0, top3: 0, of: 0 }, rounds: [], leagues: [] });
    api.index.and.resolveTo(INDEX);
    api.sources.and.callFake(async (_token: string | null = null, fides: string[] = [], tnr: number | null = null) => ({
      board: [{ key: 'Lumbra', label: 'Lumbras GigaBase', games: 34838 }, { key: 'Mega', label: 'ChessBase-Megabase', games: 18839 }], boardTotal: 53677,
      online: [{ key: 'lichess', label: 'Lichess', games: 667881 }, { key: 'chess.com', label: 'chess.com', games: 29528 }], onlineTotal: 697409,
      countedAt: '2026-10-01T13:00:00Z',
      league: tnr ? { players: 177, board: { Lumbra: 29982, Mega: 12311 }, boardTotal: 42293,
        online: { lichess: { games: 345890, accounts: 54 } }, onlineTotal: 345890, onlineAccounts: 54 } : undefined,
      opponent: fides.length ? { players: fides.length, board: { Lumbra: 187 }, boardTotal: 187, online: {}, onlineTotal: 0, onlineAccounts: 0 } : undefined,
    }));
    api.league.and.callFake(async (tnr: number) => league(tnr, tnr === 10 ? ['Kufstein', 'Testdorf', 'Wörgl'] : ['Absam', 'Hall']));
    api.updateStatus.and.resolveTo({ running: false, started: null, finished: null, ok: null, message: null });
    lineupsApi = jasmine.createSpyObj<LineupsApiService>('LineupsApiService', ['lineups', 'saveMoves']);
    lineupsApi.lineups.and.callFake(async (tnr: number, round: number) => ({ tnr, round, date: null, canEdit: false, matches: [
      { matchNo: 1, home: 'Testdorf', away: 'Kufstein', homePts: null, awayPts: null, own: true, boards: [] }] }));
    router = jasmine.createSpyObj<Router>('Router', ['navigate']);
    router.navigate.and.resolveTo(true);
  });

  function create(): HTMLElement {
    TestBed.configureTestingModule({
      imports: [LeaguePageComponent],
      providers: [
        // die Spielerkarte übersetzt (e1-rk-prep-card-german)
        provideTranslateService({ fallbackLang: 'de' }),
        { provide: LeagueApiService, useValue: api },
        { provide: LineupsApiService, useValue: lineupsApi },
        { provide: Router, useValue: router },
        { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap(query) } } },
        { provide: AuthService, useValue: { has: (p: string) => perms.has(p), currentUser: { username: 'patrik' }, currentUser$: of({ username: 'patrik' }) } },
        provideTestClub(TEST_CLUB),
      ],
    });
    fixture = TestBed.createComponent(LeaguePageComponent);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  const settle = async () => { for (let i = 0; i < 6; i++) { await fixture.whenStable(); fixture.detectChanges(); } };

  it('ohne league.view: nur der Hinweis, keine Abfrage', async () => {
    perms = new Set();
    const el = create();
    await settle();
    expect(el.textContent).toContain('Nicht freigeschaltet');
    expect(el.textContent).toContain('patrik');
    // UX-033: früher eine Sackgasse (auch direkt nach der Registrierung) — jetzt Anfrage und Kontowechsel.
    const gate = el.querySelector('lh-access-gate')!;
    expect(gate.textContent).toContain('LeagueHub sehen Admins und die Vereinsgruppen der teilnehmenden Vereine.');
    expect(gate.textContent).toContain('Freischaltung anfragen');
    expect(gate.textContent).toContain('Mit anderem Konto anmelden');
    expect(api.index).not.toHaveBeenCalled();
  });

  it('ein bayerischer Verein: Vorauswahl über den Mannschafts-Anfang („SK Weiler 1"), Quelle Ligamanager + Schachkreis (0.698.0/0.704.0)', async () => {
    api.index.and.resolveTo({ ...INDEX, leagues: [{ tnr: 30, name: 'Landesliga Süd' }],
      club: { id: 2, name: 'SK Weiler', anonName: 'Weiler', teamPrefix: 'SK Weiler', region: 'bayern' } });
    api.league.and.callFake(async (tnr: number) => league(tnr, ['SC Rum 1', 'SK Weiler 1', 'SK Weilerbach 1']));
    const el = create();
    await settle();
    expect(fixture.componentInstance.team()).toBe('SK Weiler 1');
    expect(el.textContent).toContain('Ligamanager des Bayerischen Schachbunds');
    expect(el.textContent).toContain('Schachkreis');
  });

  // d16-l-mannschaft-feld-heisst-verein: zur Wahl stehen Mannschaften („Testdorf 2“), nicht Vereine
  it('Auswahlfelder heißen Liga, Runde, Mannschaft', async () => {
    const el = create();
    await settle();
    expect(Array.from(el.querySelectorAll('form.pick label')).map(l => l.firstChild!.textContent!.trim())).toEqual(['Liga', 'Runde', 'Mannschaft']);
  });

  it('Fußnote: Tausenderpunkt wie überall sonst (d14)', async () => {
    const el = create();
    await settle();
    expect(el.querySelector('.foot-note')!.textContent).toContain('rund 50.000 Einsätzen');
  });

  it('ein oberösterreichischer Verein: Vorauswahl ohne Vereinsform („Hartkirchen 4"), Quelle + Tiroler Modell genannt (1.072.0)', async () => {
    api.index.and.resolveTo({ ...INDEX, leagues: [{ tnr: 40, name: 'OÖ 1. Klasse Mitte/West' }],
      club: { id: 3, name: 'Union Hartkirchen', anonName: 'Hartkirchen', teamPrefix: 'Union Hartkirchen', region: 'oberoesterreich' } });
    api.league.and.callFake(async (tnr: number) => league(tnr, ['Hartkirchen 4', 'SV Wels 5', 'Union Waizenkirchen 2']));
    const el = create();
    await settle();
    expect(fixture.componentInstance.team()).toBe('Hartkirchen 4');
    expect(el.textContent).toContain('oberösterreichischen Ligen von chess-results.com');
    expect(el.textContent).toContain('Für Oberösterreich rechnet LeagueHub mit dem an den Tiroler Ligen gelernten Modell');
  });

  it('UI-Sweep 2026-10-11 (r2-l-default-verein): die eigene Mannschaft laut Server schlägt den ersten Verein der Liste', async () => {
    api.index.and.resolveTo({ ...INDEX, leagues: [{ tnr: 10, name: '1. Bundesliga', own: ['Schachklub Testdorf'] }] });
    api.league.and.callFake(async (tnr: number) => league(tnr, ['1. SK Absam', 'Pinggau', 'Schachklub Testdorf']));
    create();
    await settle();
    expect(fixture.componentInstance.team()).toBe('Schachklub Testdorf');
  });

  // Wunsch 2026-10-07 (0.710.0): „Zeig bei der Ligaauswahl nur die Ligen, in denen der Verein vertreten ist."
  describe('nur Ligen mit eigener Mannschaft', () => {
    const ALL: LeagueIndex = { ...INDEX, filtered: false, total: 3,
      leagues: [{ tnr: 10, name: 'Landesliga' }, { tnr: 20, name: '1. Klasse Ost' }, { tnr: 30, name: '2. Klasse West' }] };
    const OWN: LeagueIndex = { ...INDEX, filtered: true, total: 3, leagues: [{ tnr: 10, name: 'Landesliga' }] };
    const options = (el: HTMLElement) => Array.from(el.querySelectorAll('form.pick select')[0].querySelectorAll('option')).map(o => o.textContent!.trim());

    beforeEach(() => api.index.and.callFake(async (all = false) => all ? ALL : OWN));

    it('die Liste zeigt nur die gefilterten Ligen; ohne Schalter fragt die Seite gefiltert', async () => {
      const el = create();
      await settle();
      expect(api.index).toHaveBeenCalledWith(false);
      expect(options(el)).toEqual(['Landesliga']);
      expect(fixture.componentInstance.team()).toBe('Testdorf');
    });

    it('gemerkte fremde Liga (Gerät oder ?liga=) fällt auf die erste eigene', async () => {
      localStorage.setItem('leaguehub', JSON.stringify({ liga: 20, verein: 'Hall' }));
      create();
      await settle();
      expect([fixture.componentInstance.tnr(), fixture.componentInstance.team()]).toEqual([10, 'Testdorf']);
      expect(JSON.parse(localStorage.getItem('leaguehub')!)).toEqual({ liga: 10, verein: 'Testdorf' });
      fixture.destroy();
      TestBed.resetTestingModule();
      query = { liga: '30' };
      create();
      await settle();
      expect(fixture.componentInstance.tnr()).toBe(10);
    });

    it('Verwalter-Schalter „alle Ligen der Region": holt alle, wird gemerkt, die gewählte Liga bleibt', async () => {
      const el = create();
      await settle();
      const box = el.querySelector('.all-leagues input') as HTMLInputElement;
      expect(box.checked).toBeFalse();
      expect(el.querySelector('.all-leagues')!.textContent).toContain('alle Ligen der Region (3)');
      box.checked = true;
      box.dispatchEvent(new Event('change'));
      await settle();
      expect(api.index).toHaveBeenCalledWith(true);
      expect(options(el)).toEqual(['Landesliga', '1. Klasse Ost', '2. Klasse West']);
      expect(localStorage.getItem('lh-all-leagues')).toBe('true');
      expect(fixture.componentInstance.tnr()).toBe(10);
      await fixture.componentInstance.pickLeague(20);
      await settle();
      // zurück auf „nur eigene": die fremde Liga fällt auf die erste eigene
      await fixture.componentInstance.toggleAll(false);
      await settle();
      expect(options(el)).toEqual(['Landesliga']);
      expect(fixture.componentInstance.tnr()).toBe(10);
      expect(localStorage.getItem('lh-all-leagues')).toBe('false');
    });

    it('der gemerkte Schalter gilt beim nächsten Öffnen — für Nicht-Verwalter nie, und ohne Schalter im Bild', async () => {
      localStorage.setItem('lh-all-leagues', 'true');
      let el = create();
      await settle();
      expect(api.index).toHaveBeenCalledWith(true);
      expect((el.querySelector('.all-leagues input') as HTMLInputElement).checked).toBeTrue();
      fixture.destroy();
      TestBed.resetTestingModule();
      api.index.calls.reset();
      perms = new Set(['league.view']);
      el = create();
      await settle();
      expect(api.index).toHaveBeenCalledWith(false);
      expect(el.querySelector('.all-leagues')).toBeNull();
    });

    it('keine Liga mit eigener Mannschaft: Hinweis mit Vereinsnamen; Verwalter kann alle zeigen', async () => {
      api.index.and.callFake(async (all = false) => all ? ALL : { ...OWN, leagues: [] });
      const el = create();
      await settle();
      expect(el.textContent).toContain('Noch keine Liga mit einer Mannschaft von SK Testdorf');
      expect(el.textContent).not.toContain('Noch keine Daten');
      expect(api.league).not.toHaveBeenCalled();
      const btn = Array.from(el.querySelectorAll('.no-own button')).find(b => b.textContent?.includes('Alle Ligen zeigen')) as HTMLButtonElement;
      btn.click();
      await settle();
      expect(options(el)).toEqual(['Landesliga', '1. Klasse Ost', '2. Klasse West']);
      expect(fixture.componentInstance.tnr()).toBe(10);
    });

    it('keine Liga mit eigener Mannschaft, ohne league.manage: Hinweis ohne Knopf', async () => {
      perms = new Set(['league.view']);
      api.index.and.resolveTo({ ...OWN, leagues: [] });
      const el = create();
      await settle();
      expect(el.textContent).toContain('Noch keine Liga mit einer Mannschaft von SK Testdorf');
      expect(el.textContent).toContain('Ein Verwalter des Vereins spielt die Daten ein.');
      expect(el.querySelector('.no-own button')).toBeNull();
    });

    it('gar kein Bestand der Region: weiter „Noch keine Daten"', async () => {
      api.index.and.resolveTo({ ...OWN, leagues: [], total: 0 });
      const el = create();
      await settle();
      expect(el.textContent).toContain('Noch keine Daten');
      expect(el.textContent).not.toContain('Noch keine Liga mit einer Mannschaft');
    });
  });

  it('wählt ohne Vorgabe die erste Liga, die erste offene Runde und den eigenen Verein', async () => {
    const el = create();
    await settle();
    const c = fixture.componentInstance;
    expect(c.tnr()).toBe(10);
    expect(c.round()).toBe(2);
    expect(c.team()).toBe('Testdorf');
    expect(el.querySelector('lh-fixture .match')?.textContent).toContain('Gegner von Testdorf');
    expect(router.navigate).toHaveBeenCalledWith([], jasmine.objectContaining({
      queryParams: { liga: 10, runde: 2, verein: 'Testdorf' }, replaceUrl: true }));
    expect(JSON.parse(localStorage.getItem('leaguehub')!)).toEqual({ liga: 10, verein: 'Testdorf' });
    expect(el.textContent).toContain('Stand der Daten: 27.09.2026, 21:00');
    // Partien je Quelle (0.626.0) als Tabelle mit Liga und Begegnung (0.628.0): die Liga + die Meldeliste des Gegners, ohne leere FIDE-IDs.
    expect(api.sources).toHaveBeenCalledWith(null, ['Testdorf-1'], 10);
    // seit 0.650.0 hinter dem (i) „Partien"
    (el.querySelector('button[aria-label="Partien je Quelle"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    const rows = Array.from(el.querySelectorAll('.src-tbl tbody tr')).map(r => Array.from(r.children).map(c => c.textContent!.trim()));
    expect(rows).toEqual([
      ['Brett', '53.677', '42.293', '187'], ['Lumbras GigaBase', '34.838', '29.982', '187'], ['ChessBase-Megabase', '18.839', '12.311', '0'],
      ['Online', '697.409', '345.890', '–'], ['Lichess', '667.881', '345.890', '–'], ['chess.com', '29.528', '–', '–'],
    ]);
    const head = el.querySelector('.src-tbl thead')!.textContent!;
    expect(head).toContain('Landesliga177\xa0Spieler');
    expect(head).toContain('Gegner von Testdorf1\xa0Spieler');
    // Anderer Verein → andere Meldeliste → neu geholt.
    c.pickTeam('Wörgl');
    await settle();
    expect(api.sources).toHaveBeenCalledWith(null, ['Wörgl-1'], 10);
    expect(el.querySelector('.src-tbl thead')!.textContent).toContain('Gegner von Wörgl');
  });

  // UI-Sweep 2026-10-11 (d2-l-prognosen-filter): am Handy die Auswahl als eine Zeile; z1-l-prognosen-filter-zu: auch beim
  // ersten Besuch zu (die Vorwahl steht in der Zeile). z1-l-prognosen-vorlauf-laptop: Schalter, Datenstand und
  // „Alle Aufstellungen" in EINER Zeile.
  it('Auswahl-Zeile: zeigt Liga · Runde · Verein; auch ohne gemerkte Auswahl zu; „Ändern" klappt auf', async () => {
    let el = create();
    await settle();
    expect(el.querySelector('.pick-bar .pick-sum')?.textContent?.trim()).toBe('Landesliga · R2 · Testdorf');
    expect(el.querySelector('.pick-area')?.classList).not.toContain('open');
    // die Felder, der Schalter und der Datenstand stehen IN der aufklappbaren Fläche
    expect(el.querySelector('.pick-area form.pick')).not.toBeNull();
    expect(el.querySelector('.pick-area .stand .all-leagues')).not.toBeNull();
    expect(el.querySelector('.pick-area .stand .lineups-toggle button')).not.toBeNull();

    TestBed.resetTestingModule();
    localStorage.setItem('leaguehub', JSON.stringify({ liga: 10, verein: 'Testdorf' }));
    el = create();
    await settle();
    const area = el.querySelector('.pick-area')!;
    expect(area.classList).not.toContain('open');
    const change = el.querySelector('.pick-bar .pick-change') as HTMLButtonElement;
    expect(change.getAttribute('aria-expanded')).toBe('false');
    change.click();
    fixture.detectChanges();
    expect(area.classList).toContain('open');
    expect(change.getAttribute('aria-expanded')).toBe('true');
  });

  it('Knopf „Aufstellungen": klappt alle Aufstellungen der gewählten Runde auf, steht in der Adresse und im Tab (2026-10-08)', async () => {
    const el = create();
    await settle();
    expect(el.querySelector('lh-round-lineups')).toBeNull();
    const btn = el.querySelector('.lineups-toggle button') as HTMLButtonElement;
    expect(btn.textContent).toContain('Alle Aufstellungen der Runde 2');
    expect(btn.getAttribute('aria-expanded')).toBe('false');
    btn.click();
    await settle();
    expect(lineupsApi.lineups).toHaveBeenCalledWith(10, 2);
    expect(el.querySelector('lh-round-lineups .lu-match')?.textContent).toContain('Noch keine Aufstellung');
    expect(router.navigate).toHaveBeenCalledWith([], jasmine.objectContaining({
      queryParams: { liga: 10, runde: 2, verein: 'Testdorf', aufstellungen: 1 } }));
    expect(JSON.parse(sessionStorage.getItem('leaguehub-round')!)).toEqual({ liga: 10, runde: 2, aufstellungen: true });
    // andere Runde: bleibt offen, lädt die neue
    fixture.componentInstance.pickRound(1);
    await settle();
    expect(lineupsApi.lineups).toHaveBeenCalledWith(10, 1);
    // Reiterwechsel ohne Adresse: wieder offen
    fixture.destroy();
    TestBed.resetTestingModule();
    create();
    await settle();
    expect(fixture.componentInstance.showLineups()).toBeTrue();
    expect(fixture.componentInstance.round()).toBe(1);
  });

  it('die gewählte Runde bleibt beim Zurückkommen ohne Adresse (Reiterwechsel), aber nur für dieselbe Liga', async () => {
    create();
    await settle();
    fixture.componentInstance.pickRound(1);
    expect(JSON.parse(sessionStorage.getItem('leaguehub-round')!)).toEqual({ liga: 10, runde: 1 });
    fixture.destroy();
    TestBed.resetTestingModule();
    create();                                   // „Prognosen" ohne ?runde= wieder geöffnet
    await settle();
    expect(fixture.componentInstance.round()).toBe(1);
    sessionStorage.setItem('leaguehub-round', JSON.stringify({ liga: 20, runde: 3 }));
    fixture.destroy();
    TestBed.resetTestingModule();
    create();
    await settle();
    expect(fixture.componentInstance.round()).toBe(2);   // andere Liga: erste offene Runde
  });

  it('ohne Zählung (Fehler) fehlt nur die Tabelle', async () => {
    api.sources.and.rejectWith(new Error('x'));
    const el = create();
    await settle();
    expect(el.querySelector('.src-tbl')).toBeNull();
    expect(el.querySelector('lh-fixture')).not.toBeNull();
  });

  /** Versprechen auflösen, Effekte laufen lassen (die Zählung hängt am Effekt auf Liga + Gegner), wieder auflösen. */
  const step = () => { flushMicrotasks(); fixture.detectChanges(); flushMicrotasks(); };

  it('Zählung läuft am Server noch (pending, 28.10.2026): fragt nach, bis sie da ist — höchstens ein paar Mal', fakeAsync(() => {
    let pending = 2;
    api.sources.and.callFake(async (_t: string | null = null, fides: string[] = []) => pending-- > 0
      ? { board: [], boardTotal: 0, online: [], onlineTotal: 0, countedAt: null, pending: true,
          opponent: { players: fides.length, board: { Lumbra: 187 }, boardTotal: 187, online: {}, onlineTotal: 0, onlineAccounts: 0 } }
      : { board: [{ key: 'Lumbra', label: 'Lumbras GigaBase', games: 900 }], boardTotal: 900, online: [], onlineTotal: 0, countedAt: 'x' });
    create();
    step();
    expect(api.sources).toHaveBeenCalledTimes(1);
    expect(fixture.componentInstance.sources()?.pending).toBeTrue();
    tick(SOURCES_RETRY_MS); step();
    expect(api.sources).toHaveBeenCalledTimes(2);
    tick(SOURCES_RETRY_MS); step();
    expect(api.sources).toHaveBeenCalledTimes(3);
    expect(fixture.componentInstance.sources()?.boardTotal).toBe(900);
    tick(SOURCES_RETRY_MS * 3); step();
    expect(api.sources).toHaveBeenCalledTimes(3);                 // fertig — keine weitere Nachfrage
    fixture.destroy();
  }));

  it('Zählung bleibt pending: hört nach SOURCES_RETRIES Nachfragen auf', fakeAsync(() => {
    api.sources.and.resolveTo({ board: [], boardTotal: 0, online: [], onlineTotal: 0, countedAt: null, pending: true });
    create();
    step();
    for (let i = 0; i < SOURCES_RETRIES + 3; i++) { tick(SOURCES_RETRY_MS); step(); }
    expect(api.sources).toHaveBeenCalledTimes(SOURCES_RETRIES + 1);
    fixture.destroy();
  }));

  it('nimmt Liga, Runde und Verein aus der Adresse; ein unbekannter Verein fällt zurück', async () => {
    query = { liga: '20', runde: '3', verein: 'Hall' };
    create();
    await settle();
    const c = fixture.componentInstance;
    expect([c.tnr(), c.round(), c.team()]).toEqual([20, 3, 'Hall']);

    await c.pickLeague(10);   // Hall gibt es in der Landesliga nicht, Testdorf schon
    await settle();
    expect([c.tnr(), c.round(), c.team()]).toEqual([10, 2, 'Testdorf']);
  });

  // F7-010: Funkloch beim Ligawechsel — früher ersetzte „Daten nicht geladen" die ganze Seite bis zum Browser-Reload.
  it('Ligawechsel scheitert: Auswahl bleibt, Fehler an Stelle der Begegnung, „Erneut versuchen" lädt nach', async () => {
    const el = create();
    await settle();
    const c = fixture.componentInstance;
    let fail = true;
    api.league.and.callFake(async (tnr: number) => {
      if (tnr === 20 && fail) throw new HttpErrorResponse({ status: 0 });
      return league(tnr, tnr === 10 ? ['Kufstein', 'Testdorf', 'Wörgl'] : ['Absam', 'Hall']);
    });

    await c.pickLeague(20);
    await settle();
    expect(el.textContent).not.toContain('Daten nicht geladen');
    expect(el.querySelectorAll('form.pick select').length).toBe(3);
    expect(el.textContent).toContain('Liga nicht geladen');
    expect(el.textContent).toContain('nicht erreichbar');
    const retry = Array.from(el.querySelectorAll('button')).find(b => b.textContent?.includes('Erneut versuchen'));
    expect(retry).toBeTruthy();

    fail = false;
    retry!.click();
    await settle();
    expect(el.textContent).not.toContain('Liga nicht geladen');
    expect([c.tnr(), c.round(), c.team()]).toEqual([20, 2, 'Absam']);
    expect(el.querySelector('lh-fixture .match')?.textContent).toContain('Gegner von Absam');
  });

  it('Ligawechsel scheitert: eine andere Liga lässt sich trotzdem wählen', async () => {
    const el = create();
    await settle();
    const c = fixture.componentInstance;
    api.league.and.callFake(async (tnr: number) => {
      if (tnr === 20) throw new HttpErrorResponse({ status: 500 });
      return league(tnr, ['Kufstein', 'Testdorf', 'Wörgl']);
    });
    await c.pickLeague(20);
    await settle();
    expect(el.textContent).toContain('Liga nicht geladen');
    await c.pickLeague(10);
    await settle();
    expect(el.textContent).not.toContain('Liga nicht geladen');
    expect(el.querySelector('lh-fixture .match')?.textContent).toContain('Gegner von Testdorf');
  });

  // UX-034 (d): kam der Bestand nicht, stand nur „Fehler 500." da — ohne Knopf, bis zum Browser-Reload.
  it('Bestand kommt nicht: Klartext und „Neu laden" holt ihn noch einmal', async () => {
    api.index.and.returnValues(Promise.reject(new HttpErrorResponse({ status: 500 })), Promise.resolve(INDEX));
    const el = create();
    await settle();
    expect(el.textContent).toContain('Daten nicht geladen');
    expect(el.textContent).toContain('Der Server hatte ein Problem (500). Bitte gleich noch einmal versuchen.');
    expect(el.textContent).not.toContain('Fehler 500.');
    const btn = Array.from(el.querySelectorAll('.gate button')).find(b => b.textContent?.includes('Neu laden')) as HTMLButtonElement;
    expect(btn).toBeTruthy();
    btn.click();
    await settle();
    expect(api.index).toHaveBeenCalledTimes(2);
    expect(el.textContent).not.toContain('Daten nicht geladen');
    expect(el.querySelectorAll('form.pick select').length).toBe(3);
    expect(el.querySelector('lh-fixture .match')?.textContent).toContain('Gegner von Testdorf');
  });

  it('ohne league.manage kein Knopf „Daten aktualisieren" und kein Teilen-Link', async () => {
    perms = new Set(['league.view']);
    const el = create();
    await settle();
    expect(el.textContent).not.toContain('Daten aktualisieren');
    expect(el.textContent).not.toContain('Link teilen');
    expect(api.updateStatus).not.toHaveBeenCalled();
  });

  // 0.896.1, Wunsch 2026-11-08: „auf Daten aktualisieren geklickt, aber es passiert nix" — der Knopf sagt, dass es läuft und seit wann
  it('Aktualisieren: Knopf zeigt „Aktualisiere … (läuft seit n Min.)" nach der Startzeit des Servers, danach wieder den alten Text', fakeAsync(() => {
    const el = create();
    flushMicrotasks();
    fixture.detectChanges();
    const started = new Date(Date.now() - 3 * 60000 - 5000).toISOString();
    api.startUpdate.and.resolveTo({ running: true, started, finished: null, ok: null, message: null });
    api.updateStatus.and.returnValues(
      Promise.resolve({ running: true, started, finished: null, ok: null, message: null }),
      Promise.resolve({ running: false, started, finished: 'y', ok: true, message: '4 Ligen neu geholt' }),
    );
    const btn = () => el.querySelector('.stand button.btn-sec')!.textContent!.trim();
    expect(btn()).toBe('Daten aktualisieren');
    void fixture.componentInstance.startUpdate();
    flushMicrotasks();
    fixture.detectChanges();
    expect(btn()).toBe('Aktualisiere … (läuft seit 3 Min.)');
    tick(4000); flushMicrotasks();
    tick(4000); flushMicrotasks();
    fixture.detectChanges();
    expect(btn()).toBe('Daten aktualisieren');
  }));

  it('Aktualisieren: frisch gestartet ohne Startzeit „gerade gestartet"', () => {
    create();
    const c = fixture.componentInstance;
    c.updating.set(true);
    expect(c.updateLabel()).toBe('Aktualisiere … (gerade gestartet)');
  });

  it('Aktualisieren: fragt nach, bis der Lauf fertig ist, und lädt dann frisch', fakeAsync(() => {
    const el = create();
    flushMicrotasks();
    fixture.detectChanges();
    api.startUpdate.and.resolveTo({ running: true, started: 'x', finished: null, ok: null, message: null });
    api.updateStatus.and.returnValues(
      Promise.resolve({ running: true, started: 'x', finished: null, ok: null, message: null }),
      Promise.resolve({ running: false, started: 'x', finished: 'y', ok: true, message: '4 Ligen neu geholt' }),
    );
    void fixture.componentInstance.startUpdate();
    flushMicrotasks();
    fixture.detectChanges();
    expect(fixture.componentInstance.updating()).toBeTrue();
    expect(el.querySelector('.stand button')?.hasAttribute('disabled')).toBeTrue();
    tick(4000); flushMicrotasks();
    expect(api.clearCache).not.toHaveBeenCalled();
    tick(4000); flushMicrotasks();
    fixture.detectChanges();
    expect(api.clearCache).toHaveBeenCalled();
    expect(api.league).toHaveBeenCalledWith(10, true);
    expect(fixture.componentInstance.updating()).toBeFalse();
    expect(el.querySelector('.update-msg')?.textContent).toContain('4 Ligen neu geholt');
  }));

  it('Aktualisieren zu früh: Hinweis statt Fehlerseite', async () => {
    api.startUpdate.and.rejectWith(new HttpErrorResponse({ status: 429 }));
    const el = create();
    await settle();
    await fixture.componentInstance.startUpdate();
    fixture.detectChanges();
    expect(el.querySelector('.update-msg.err')?.textContent).toContain('in zwei Minuten');
    expect(fixture.componentInstance.updating()).toBeFalse();
  });

  it('läuft beim Öffnen schon ein Lauf, wird nachgefragt — bis die Seite geschlossen wird', fakeAsync(() => {
    api.updateStatus.and.resolveTo({ running: true, started: 'x', finished: null, ok: null, message: null });
    create();
    flushMicrotasks();
    expect(fixture.componentInstance.updating()).toBeTrue();
    tick(4000); flushMicrotasks();
    const calls = api.updateStatus.calls.count();
    expect(calls).toBeGreaterThanOrEqual(2);
    fixture.destroy();
    tick(20000); flushMicrotasks();
    expect(api.updateStatus.calls.count()).toBe(calls);
  }));

  describe('Eigene Aufstellung (Wunsch 2026-11-09)', () => {
    const board = (name: string) => ({ board: 1, opp_color: 'w' as const, other: 0, cand: [{ n: name, elo: 2000, rb: 1, p: 0.8, fide: name }] });
    function paired(): League {
      const L = league(10, ['Kufstein', 'Testdorf', 'Wörgl']);
      L.fixtures['Testdorf']['2'] = { opp: 'Kufstein', home: true, status: 'open', boards: [board('Gegner, Gustav')],
        roster: [{ rb: 1, n: 'Gegner, Gustav', elo: 2000, p: 0.8, prev: '', cur: '', fide: 'gg', g: 0, acc: [] }] };
      L.fixtures['Kufstein']['2'] = { opp: 'Testdorf', home: false, status: 'open', boards: [board('Heim, Hanna')],
        roster: [{ rb: 1, n: 'Heim, Hanna', elo: 2000, p: 0.8, prev: '', cur: '', fide: 'hh', g: 0, acc: [] }] };
      L.fixtures['Testdorf']['1'] = { opp: 'Kufstein', home: true, status: 'played', boards: [board('Gegner, Runde1')], roster: [] };
      L.fixtures['Kufstein']['1'] = { opp: 'Testdorf', home: false, status: 'played', boards: [board('Heim, Runde1')], roster: [] };
      return L;
    }
    const lastParams = () => router.navigate.calls.mostRecent().args[1]!.queryParams as Record<string, unknown>;

    beforeEach(() => {
      api.league.and.callFake(async () => paired());
      perms = new Set(['league.view']);
    });

    it('Standard Gegner, Adresse ohne Zusatz; Umschalten zeigt die Sicht des Gegners und merkt sie beim Rundenwechsel', async () => {
      query = { liga: '10', runde: '2', verein: 'Testdorf' };
      const el = create();
      await settle();
      expect(el.querySelector('.boards')!.textContent).toContain('Gegner, Gustav');
      expect(lastParams()['sicht']).toBeUndefined();
      (el.querySelector('.side-own') as HTMLButtonElement).click();
      fixture.detectChanges();
      expect(el.querySelector('.boards')!.textContent).toContain('Heim, Hanna');
      expect(lastParams()['sicht']).toBe('eigene');
      fixture.componentInstance.pickRound(1);
      fixture.detectChanges();
      expect(el.querySelector('.boards')!.textContent).toContain('Heim, Runde1');
      expect(lastParams()['sicht']).toBe('eigene');
    });

    it('holt die Partienzahl für die Meldeliste der gezeigten Seite', async () => {
      query = { liga: '10', runde: '2', verein: 'Testdorf' };
      const el = create();
      await settle();
      (el.querySelector('.side-own') as HTMLButtonElement).click();
      fixture.detectChanges();
      await settle();
      expect(api.sources.calls.mostRecent().args[1]).toEqual(['hh']);
    });

    it('`sicht=eigene` in der Adresse stellt die Sicht wieder her', async () => {
      query = { liga: '10', runde: '2', verein: 'Testdorf', sicht: 'eigene' };
      const el = create();
      await settle();
      expect(el.querySelector('.boards')!.textContent).toContain('Heim, Hanna');
    });

    // Wunsch 2026-11-10: die Wahl bleibt gemerkt (localStorage), auch wenn die Seite ohne Adresse neu geöffnet wird.
    it('merkt die eigene Sicht im localStorage und stellt sie beim frischen Öffnen wieder her', async () => {
      query = { liga: '10', runde: '2', verein: 'Testdorf' };
      const el = create();
      await settle();
      (el.querySelector('.side-own') as HTMLButtonElement).click();
      fixture.detectChanges();
      expect(JSON.parse(localStorage.getItem('leaguehub')!)).toEqual({ liga: 10, verein: 'Testdorf', sicht: 'eigene' });
      fixture.destroy();
      TestBed.resetTestingModule();
      query = {};
      const el2 = create();
      await settle();
      expect(fixture.componentInstance.forecastSide()).toBe('own');
      expect(el2.querySelector('.boards')!.textContent).toContain('Heim, Hanna');
      (el2.querySelector('.side-opp') as HTMLButtonElement).click();
      fixture.detectChanges();
      expect(JSON.parse(localStorage.getItem('leaguehub')!)).toEqual({ liga: 10, verein: 'Testdorf' });
    });

    it('ein Link mit Liga, aber ohne `sicht` zeigt den Gegner, auch wenn „Eigene" gemerkt ist', async () => {
      localStorage.setItem('leaguehub', JSON.stringify({ liga: 10, verein: 'Testdorf', sicht: 'eigene' }));
      query = { liga: '10', runde: '2', verein: 'Testdorf' };
      const el = create();
      await settle();
      expect(fixture.componentInstance.forecastSide()).toBe('opp');
      expect(el.querySelector('.boards')!.textContent).toContain('Gegner, Gustav');
    });

    it('ein Gegner ohne passende Gegenrichtung liefert keine fremde Prognose', async () => {
      const L = paired();
      L.fixtures['Kufstein']['2'] = { opp: 'Wörgl', home: true, status: 'open', boards: [board('Falsch, Franz')], roster: [] };
      api.league.and.callFake(async () => L);
      query = { liga: '10', runde: '2', verein: 'Testdorf', sicht: 'eigene' };
      const el = create();
      await settle();
      expect(el.querySelector('.own-missing')).not.toBeNull();
      expect(el.textContent).not.toContain('Falsch, Franz');
    });
  });
});
