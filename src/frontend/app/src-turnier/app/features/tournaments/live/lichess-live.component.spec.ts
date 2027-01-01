import { ComponentFixture, TestBed, discardPeriodicTasks, fakeAsync, tick } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { BehaviorSubject } from 'rxjs';
import { AuthService } from '@rh/core/auth.service';
import { LICHESS_MAX_BOARDS, LICHESS_PAGE_POLL_MS, LichessLiveComponent } from './lichess-live.component';
import { EVENT_SOURCE_FACTORY } from './live-boards.service';
import { FakeEventSource } from './fake-event-source';
import { ExternalGameRow, LichessRoundPage, LiveGame } from './live-boards.models';
import { LIVE_EVAL_KEY, LIVE_LOST_GRACE_MS } from './live-boards.util';

/** Die WM 2026 bei Lichess (30.11.2026): Partie 6 läuft, Gukesh Weiß, Sindarov Schwarz. */
const PAGE: LichessRoundPage = {
  tourId: 'qfkdt8mn', tourName: 'FIDE World Chess Championship 2026', roundId: 'b0ACq4LF', roundName: 'Game 6',
  url: 'https://lichess.org/broadcast/-/-/b0ACq4LF', ongoing: true, finished: false,
  rounds: [
    { id: 'ueVpeXxW', name: 'Game 5', startsAt: null, ongoing: false, finished: true },
    { id: 'b0ACq4LF', name: 'Game 6', startsAt: null, ongoing: true, finished: false },
  ],
  games: [{ id: 'q6Dz7E8d', white: 'Gukesh D', black: 'Sindarov, Javokhir', whiteTitle: 'GM', blackTitle: 'GM', whiteElo: 2710, blackElo: 2782, result: '*' }],
};

const GAME: LiveGame = {
  id: 'q6Dz7E8d', boardTag: '6.1', fen: 'r1bq2k1/pp2p1bp/1nn2rp1/3p4/8/2N1BNQ1/PPP2PPP/2KR1B1R b - - 1 13', lastMove: 'd2e3', plies: 25,
  result: '*', eval: null, finished: false, whiteToMove: false,
  white: { name: 'Gukesh D', title: 'GM', elo: 2710, fideId: '46616543', team: null, clockSeconds: 4891 },
  black: { name: 'Sindarov, Javokhir', title: 'GM', elo: 2782, fideId: '14205483', team: null, clockSeconds: 5979 },
};

describe('LichessLiveComponent (Lichess-Übertragung live, 1.068.0)', () => {
  let fixture: ComponentFixture<LichessLiveComponent>;
  let http: HttpTestingController;
  let params: BehaviorSubject<ReturnType<typeof convertToParamMap>>;
  let query: BehaviorSubject<ReturnType<typeof convertToParamMap>>;

  async function setup(roundId = 'b0ACq4LF', fide: string | null = '14205483'): Promise<void> {
    FakeEventSource.reset();
    params = new BehaviorSubject(convertToParamMap({ roundId }));
    query = new BehaviorSubject(convertToParamMap(fide ? { fide } : {}));
    await TestBed.configureTestingModule({
      imports: [LichessLiveComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: EVENT_SOURCE_FACTORY, useValue: FakeEventSource.factory },
        { provide: ActivatedRoute, useValue: { paramMap: params, queryParamMap: query } },
      ],
    }).compileComponents();
    spyOnProperty(TestBed.inject(AuthService), 'isLoggedIn', 'get').and.callFake(() => signedInNow);
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(LichessLiveComponent);
    fixture.autoDetectChanges();
  }

  const el = () => fixture.nativeElement as HTMLElement;

  let signedInNow = false;
  beforeEach(() => { signedInNow = false; });
  beforeEach(() => { try { localStorage.setItem(LIVE_EVAL_KEY, '0'); } catch { /* egal */ } });
  afterEach(() => { try { localStorage.removeItem(LIVE_EVAL_KEY); } catch { /* egal */ } });

  it('lädt die Runde, streamt ihre Partien über EINEN Strom und zeigt Sindarov unten', fakeAsync(async () => {
    await setup();
    tick();
    http.expectOne('/api/live-boards/lichess/b0ACq4LF').flush(PAGE);
    tick();
    expect(el().querySelector('h1')?.textContent).toContain('FIDE World Chess Championship 2026');
    const title = getComputedStyle(el().querySelector('h1')!);
    expect([title.fontSize, title.fontWeight]).withContext('wie „Live-Bretter“').toEqual(['22.4px', '500']);
    expect(el().querySelector('.ll-wait')?.textContent).toContain('Gukesh D – Sindarov, Javokhir');
    expect(el().querySelector<HTMLAnchorElement>('.ll-sources a')!.href).toBe('https://lichess.org/broadcast/-/-/b0ACq4LF');
    const es = FakeEventSource.last();
    expect(es.url).toContain('/api/live-boards/external/stream?');
    expect(es.url).toContain('extra=b0ACq4LF.q6Dz7E8d');

    es.emit('ext-snapshot', { round: 'b0ACq4LF', tourName: 'WM', roundName: 'Game 6', url: '', state: 'live', games: [GAME] });
    fixture.detectChanges();
    expect(el().querySelector('app-live-board-card')).not.toBeNull();
    expect(fixture.componentInstance.isFollowedBlack(GAME)).toBeTrue();

    // Nachfragen im Takt behält die Verbindung, solange sich die Bretter nicht ändern.
    tick(LICHESS_PAGE_POLL_MS);
    http.expectOne('/api/live-boards/lichess/b0ACq4LF').flush(PAGE);
    expect(FakeEventSource.all.length).toBe(1);
    fixture.destroy();
    expect(es.closed).toBeTrue();
    discardPeriodicTasks();
  }));

  /** Offenes Turnier: mehr Partien als Bretter; Partie Nr. i hat die FIDE-Ids 1000+i (Weiß) und 2000+i (Schwarz). */
  function openPage(count: number): LichessRoundPage {
    const games = Array.from({ length: count }, (_, i): ExternalGameRow => ({
      id: `game${String(i + 1).padStart(4, '0')}`, white: `W${i + 1}`, black: `S${i + 1}`, whiteTitle: null, blackTitle: null,
      whiteElo: null, blackElo: null, result: '*', whiteFideId: `${1001 + i}`, blackFideId: `${2001 + i}`,
    }));
    return { ...PAGE, games };
  }
  /** Partien der Strom-Adresse, in ihrer Reihenfolge. */
  const streamed = (es: FakeEventSource) => (new URL(es.url, 'http://x').searchParams.getAll('extra').join(',')).split(',').map(r => r.split('.')[1]);
  const names = () => [...el().querySelectorAll('.ll-wait-names')].map(n => n.textContent!.trim());

  it('Partie des Spielers auf Brett 13: erste Karte und im Strom; „weitere“ zählt die übrigen', fakeAsync(async () => {
    await setup('b0ACq4LF', '2013');
    tick();
    http.expectOne('/api/live-boards/lichess/b0ACq4LF').flush(openPage(14));
    tick();
    const es = FakeEventSource.last();
    expect(streamed(es).length).toBe(LICHESS_MAX_BOARDS);
    expect(streamed(es)[0]).toBe('game0013');
    expect(names()[0]).toBe('W13 – S13');
    expect(names().length).toBe(LICHESS_MAX_BOARDS);
    expect(names()).not.toContain('W12 – S12');
    expect(fixture.componentInstance.hidden()).toBe(2);
    fixture.destroy();
    discardPeriodicTasks();
  }));

  it('anderer Spieler in der Adresse verbindet neu, derselbe Stand nicht', fakeAsync(async () => {
    await setup('b0ACq4LF', '1013');
    tick();
    http.expectOne('/api/live-boards/lichess/b0ACq4LF').flush(openPage(14));
    tick();
    const first = FakeEventSource.last();
    query.next(convertToParamMap({ fide: '1013', main: 'x' }));
    tick();
    expect(FakeEventSource.all.length).toBe(1);
    query.next(convertToParamMap({ fide: '1014' }));
    tick();
    fixture.detectChanges();
    expect(first.closed).toBeTrue();
    expect(FakeEventSource.all.length).toBe(2);
    expect(streamed(FakeEventSource.last())[0]).toBe('game0014');
    expect(names()[0]).toBe('W14 – S14');
    fixture.destroy();
    discardPeriodicTasks();
  }));

  it('Spieler unter den ersten 12: die Partien im Strom bleiben dieselben, kein Neuverbinden beim ersten Stand', fakeAsync(async () => {
    await setup('b0ACq4LF', '1002');
    tick();
    http.expectOne('/api/live-boards/lichess/b0ACq4LF').flush(openPage(13));
    tick();
    const es = FakeEventSource.last();
    expect(streamed(es)[0]).toBe('game0002');
    es.emit('ext-snapshot', { round: 'b0ACq4LF', tourName: 'WM', roundName: 'Game 6', url: '', state: 'live',
      games: [{ ...GAME, id: 'game0002', white: { ...GAME.white, fideId: '1002' } }] });
    tick(LICHESS_PAGE_POLL_MS);
    http.expectOne('/api/live-boards/lichess/b0ACq4LF').flush(openPage(13));
    expect(FakeEventSource.all.length).toBe(1);
    fixture.destroy();
    discardPeriodicTasks();
  }));

  it('andere Runde läuft → Knopf dorthin; Rundenwechsel lädt neu', fakeAsync(async () => {
    await setup('ueVpeXxW', null);
    tick();
    http.expectOne('/api/live-boards/lichess/ueVpeXxW').flush({ ...PAGE, roundId: 'ueVpeXxW', roundName: 'Game 5', ongoing: false, finished: true });
    tick();
    expect(fixture.componentInstance.ongoingOther()?.id).toBe('b0ACq4LF');
    expect(el().querySelector('a.ll-jump')).not.toBeNull();
    params.next(convertToParamMap({ roundId: 'b0ACq4LF' }));
    tick();
    http.expectOne('/api/live-boards/lichess/b0ACq4LF').flush(PAGE);
    expect(fixture.componentInstance.ongoingOther()).toBeNull();
    fixture.destroy();
    discardPeriodicTasks();
  }));

  it('unbekannte Runde → Hinweis statt Ladekreis, keine Nachfrage mehr', fakeAsync(async () => {
    await setup('UnKnOwN1');
    tick();
    http.expectOne('/api/live-boards/lichess/UnKnOwN1').flush({ message: 'x' }, { status: 404, statusText: 'Not Found' });
    tick();
    expect(el().querySelector('p.ll-empty')?.textContent).toContain('tournaments.live.lichess.notFound');
    expect(el().querySelector('h1')?.textContent).toContain('tournaments.live.lichess.title');
    expect(el().querySelector('a.ll-calendar')?.getAttribute('href')).toBe('/tournaments/calendar');
    expect(el().querySelector('a.ll-back')?.getAttribute('href')).toBe('/tournaments/calendar');
    tick(LICHESS_PAGE_POLL_MS);
    http.expectNone('/api/live-boards/lichess/UnKnOwN1');
    fixture.destroy();
    discardPeriodicTasks();
  }));

  // d15-t-lichess-live-ohne-zurueck-pfeil
  for (const [signedIn, target, label] of [
    [false, '/tournaments/calendar', 'tournamentDirectory.title'], [true, '/tournaments/history', 'turnier.history.title'],
  ] as const) {
    it(`Zurück-Pfeil neben dem Titel (${signedIn ? 'angemeldet: Turnierverlauf' : 'Gast: Turnierkalender'})`, fakeAsync(async () => {
      signedInNow = signedIn;
      await setup();
      tick();
      http.expectOne('/api/live-boards/lichess/b0ACq4LF').flush(PAGE);
      tick();
      const back = el().querySelector('.ll-top > a.ll-back')!;
      expect(back.getAttribute('href')).toBe(target);
      expect(back.getAttribute('aria-label')).toBe(label);
      expect(back.nextElementSibling?.tagName).toBe('H1');
      fixture.destroy();
      discardPeriodicTasks();
    }));
  }

  it('Lichess bremst (503) → Fehler mit „Erneut versuchen“, kein „nicht gefunden“; das Nachfragen läuft weiter', fakeAsync(async () => {
    await setup();
    tick();
    http.expectOne('/api/live-boards/lichess/b0ACq4LF')
      .flush({ message: 'busy', code: 'live_lichess_busy' }, { status: 503, statusText: 'Service Unavailable' });
    tick();
    expect(el().querySelector('app-load-error')).not.toBeNull();
    expect(el().querySelector('app-load-error')?.textContent).toContain('apiErrors.live_lichess_busy');
    expect(el().querySelector('p.ll-empty')).toBeNull();
    tick(LICHESS_PAGE_POLL_MS);
    http.expectOne('/api/live-boards/lichess/b0ACq4LF').flush(PAGE);
    tick();
    expect(el().querySelector('app-load-error')).toBeNull();
    expect(el().querySelector('h1')?.textContent).toContain('FIDE World Chess Championship 2026');
    fixture.destroy();
    discardPeriodicTasks();
  }));

  // d14-t-lichess-brettnummer-ist-runde: Round-Kopf „6“ ohne Brett — die Karte hieß „Brett 6“
  it('Kopf ohne Brettangabe: Nummer aus der Lage in der Runde, auch wenn das Brett des Spielers vorn steht', fakeAsync(async () => {
    await setup('b0ACq4LF', '1002');
    tick();
    http.expectOne('/api/live-boards/lichess/b0ACq4LF').flush(openPage(2));
    tick();
    FakeEventSource.last().emit('ext-snapshot', { round: 'b0ACq4LF', tourName: 'WM', roundName: 'Game 6', url: '', state: 'live',
      games: [{ ...GAME, id: 'game0001', boardTag: '6' }, { ...GAME, id: 'game0002', boardTag: '6' }] });
    fixture.detectChanges();
    expect(fixture.componentInstance.boards().map(b => [b.id, b.board])).toEqual([['game0002', 2], ['game0001', 1]]);
    fixture.destroy();
    discardPeriodicTasks();
  }));

  // d14-t-live-einzelbrett-klein (DESIGN 4.6): eine Partie stand als 254-px-Karte links oben auf leerer Seite
  // Breite aus der Fensterhöhe (Karma-Fenster je nach Browser 700–900 px hoch); zwei Partien stehen im normalen Raster unter 300 px.
  const single = Math.max(240, Math.min(640, window.innerHeight - 380));
  for (const [count, host, min, max] of [[1, 1920, Math.max(300, single - 1), single + 1], [2, 1920, 240, 300], [1, 390, 240, 390]]) {
    it(`${count} Partie(n) bei ${host} px: ${count === 1 ? 'die Karte wächst mit der Fensterhöhe' : 'normales Raster'}, kein Seiten-Scroll`, fakeAsync(async () => {
      await setup();
      el().style.cssText = `display: block; width: ${host}px`;
      document.body.appendChild(el());
      tick();
      http.expectOne('/api/live-boards/lichess/b0ACq4LF').flush(openPage(count));
      tick();
      FakeEventSource.last().emit('ext-snapshot', { round: 'b0ACq4LF', tourName: 'WM', roundName: 'Game 6', url: '', state: 'live',
        games: openPage(count).games.map(g => ({ ...GAME, id: g.id })) });
      fixture.detectChanges();
      const width = el().querySelector('.lb-card')!.getBoundingClientRect().width;
      const overflow = el().scrollWidth - el().clientWidth;
      el().remove();
      fixture.destroy();
      discardPeriodicTasks();
      expect(width).toBeGreaterThan(min);
      expect(width).toBeLessThanOrEqual(max);
      expect(overflow).toBeLessThanOrEqual(0);
    }));
  }

  it('ungültige Kennung fragt gar nicht', fakeAsync(async () => {
    await setup('../etc');
    tick();
    http.expectNone(() => true);
    expect(el().querySelector('p.ll-empty')).not.toBeNull();
    fixture.destroy();
  }));

  it('Strom abgerissen: Hinweis nach der Schonfrist, weg mit dem nächsten Stand; ein Hinweis der Quelle geht vor', fakeAsync(async () => {
    await setup();
    tick();
    http.expectOne('/api/live-boards/lichess/b0ACq4LF').flush(PAGE);
    tick();
    const snapshot = { round: 'b0ACq4LF', tourName: 'WM', roundName: 'Game 6', url: '', state: 'live', games: [GAME] };
    FakeEventSource.last().emit('ext-snapshot', snapshot);
    FakeEventSource.last().emit('ext-state', { round: 'b0ACq4LF', state: 'reconnecting' });
    fixture.detectChanges();
    expect(el().querySelector('.ll-error')).toBeNull();
    tick(LIVE_LOST_GRACE_MS);
    fixture.detectChanges();
    expect(el().querySelector('.ll-error')?.textContent).toContain('tournaments.live.state.reconnecting');
    FakeEventSource.last().emit('ext-error', { round: 'b0ACq4LF', code: 'live_lichess_busy' });
    fixture.detectChanges();
    expect(el().querySelector('.ll-error')?.textContent).toContain('apiErrors.live_lichess_busy');
    FakeEventSource.last().emit('ext-snapshot', snapshot);
    fixture.detectChanges();
    expect(el().querySelector('.ll-error')).toBeNull();
    fixture.destroy();
    discardPeriodicTasks();
  }));

  it('Serverliste voll (ext-error) → Hinweis', fakeAsync(async () => {
    await setup();
    tick();
    http.expectOne('/api/live-boards/lichess/b0ACq4LF').flush(PAGE);
    tick();
    FakeEventSource.last().emit('ext-error', { round: 'b0ACq4LF', code: 'live_ext_limit' });
    fixture.detectChanges();
    expect(el().querySelector('.ll-error')?.textContent).toContain('tournaments.live.extError.limit');
    // Quelle gerade gestört: der Server holt nach — kommt der Stand, ist der Hinweis weg.
    FakeEventSource.last().emit('ext-error', { round: 'b0ACq4LF', code: 'live_lichess_busy' });
    fixture.detectChanges();
    expect(el().querySelector('.ll-error')?.textContent).toContain('apiErrors.live_lichess_busy');
    FakeEventSource.last().emit('ext-snapshot', { round: 'b0ACq4LF', tourName: 'WM', roundName: 'Game 6', url: '', state: 'live', games: [] });
    fixture.detectChanges();
    expect(el().querySelector('.ll-error')).toBeNull();
    fixture.destroy();
    discardPeriodicTasks();
  }));
});
