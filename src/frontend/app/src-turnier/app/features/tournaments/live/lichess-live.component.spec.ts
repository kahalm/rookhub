import { ComponentFixture, TestBed, discardPeriodicTasks, fakeAsync, tick } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { BehaviorSubject } from 'rxjs';
import { LICHESS_PAGE_POLL_MS, LichessLiveComponent } from './lichess-live.component';
import { EVENT_SOURCE_FACTORY } from './live-boards.service';
import { FakeEventSource } from './fake-event-source';
import { LichessRoundPage, LiveGame } from './live-boards.models';
import { LIVE_EVAL_KEY } from './live-boards.util';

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
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(LichessLiveComponent);
    fixture.autoDetectChanges();
  }

  const el = () => fixture.nativeElement as HTMLElement;

  beforeEach(() => { try { localStorage.setItem(LIVE_EVAL_KEY, '0'); } catch { /* egal */ } });
  afterEach(() => { try { localStorage.removeItem(LIVE_EVAL_KEY); } catch { /* egal */ } });

  it('lädt die Runde, streamt ihre Partien über EINEN Strom und zeigt Sindarov unten', fakeAsync(async () => {
    await setup();
    tick();
    http.expectOne('/api/live-boards/lichess/b0ACq4LF').flush(PAGE);
    tick();
    expect(el().querySelector('h1')?.textContent).toContain('FIDE World Chess Championship 2026');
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
    tick(LICHESS_PAGE_POLL_MS);
    http.expectNone('/api/live-boards/lichess/UnKnOwN1');
    fixture.destroy();
    discardPeriodicTasks();
  }));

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

  it('ungültige Kennung fragt gar nicht', fakeAsync(async () => {
    await setup('../etc');
    tick();
    http.expectNone(() => true);
    expect(el().querySelector('p.ll-empty')).not.toBeNull();
    fixture.destroy();
  }));

  it('Serverliste voll (ext-error) → Hinweis', fakeAsync(async () => {
    await setup();
    tick();
    http.expectOne('/api/live-boards/lichess/b0ACq4LF').flush(PAGE);
    tick();
    FakeEventSource.last().emit('ext-error', { round: 'b0ACq4LF', code: 'live_ext_limit' });
    fixture.detectChanges();
    expect(el().querySelector('.ll-error')?.textContent).toContain('tournaments.live.extError.limit');
    fixture.destroy();
    discardPeriodicTasks();
  }));
});
