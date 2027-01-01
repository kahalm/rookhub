import { ComponentFixture, TestBed, discardPeriodicTasks, fakeAsync, tick } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { AuthService } from '@rh/core/auth.service';
import { FOLLOWED_POLL_MS, FollowedLiveComponent, FollowedLivePageComponent, boardNumber } from './followed-live.component';
import { EVENT_SOURCE_FACTORY } from './live-boards.service';
import { FakeEventSource } from './fake-event-source';
import { FollowedLiveResponse, LiveGame } from './live-boards.models';
import { LIVE_EVAL_KEY, LIVE_LOST_GRACE_MS } from './live-boards.util';

/** Die WM-Partie 6 (30.11.2026), die der User als Verfolger von Sindarov sehen wollte. */
const WM: FollowedLiveResponse = {
  more: 0,
  games: [{
    roundId: 'b0ACq4LF', gameId: 'q6Dz7E8d', tourName: 'FIDE World Chess Championship 2026', roundName: 'Game 6',
    url: 'https://lichess.org/broadcast/-/-/b0ACq4LF/q6Dz7E8d', white: 'Gukesh D', black: 'Sindarov, Javokhir',
    whiteTitle: 'GM', blackTitle: 'GM', whiteElo: 2710, blackElo: 2782, status: '*', followed: ['Sindarov, Javokhir'], followedIsBlack: true,
  }],
};

const GAME: LiveGame = {
  id: 'q6Dz7E8d', boardTag: '6.1', fen: 'r1bq2k1/pp2p1bp/1nn2rp1/3p4/8/2N1BNQ1/PPP2PPP/2KR1B1R b - - 1 13', lastMove: 'd2e3', plies: 25,
  result: '*', eval: null, finished: false, whiteToMove: false,
  white: { name: 'Gukesh D', title: 'GM', elo: 2710, fideId: '46616543', team: null, clockSeconds: 4891 },
  black: { name: 'Sindarov, Javokhir', title: 'GM', elo: 2782, fideId: '14205483', team: null, clockSeconds: 5979 },
};

describe('FollowedLiveComponent', () => {
  let fixture: ComponentFixture<FollowedLiveComponent>;
  let http: HttpTestingController;
  let signedIn = true;

  async function setup(page = false): Promise<void> {
    FakeEventSource.reset();
    await TestBed.configureTestingModule({
      imports: [FollowedLiveComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: EVENT_SOURCE_FACTORY, useValue: FakeEventSource.factory },
      ],
    }).compileComponents();
    spyOnProperty(TestBed.inject(AuthService), 'isLoggedIn', 'get').and.callFake(() => signedIn);
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(FollowedLiveComponent);
    fixture.componentRef.setInput('page', page);
    fixture.autoDetectChanges();
  }

  const el = () => fixture.nativeElement as HTMLElement;

  beforeEach(() => {
    signedIn = true;
    try { localStorage.setItem(LIVE_EVAL_KEY, '0'); } catch { /* egal */ }
  });
  afterEach(() => { try { localStorage.removeItem(LIVE_EVAL_KEY); } catch { /* egal */ } });

  it('zeigt die laufende Partie eines verfolgten Spielers live: ein Strom, verfolgte Seite unten, Link zur Übertragung', fakeAsync(async () => {
    await setup();
    tick();
    http.expectOne('/api/live-boards/followed').flush(WM);
    tick();
    const es = FakeEventSource.last();
    expect(es.url).toContain('/api/live-boards/external/stream?');
    expect(es.url).toContain('extra=b0ACq4LF.q6Dz7E8d');
    expect(es.url).not.toContain('eval=true');
    // Vor dem ersten Ereignis: Platzhalter mit den Namen
    expect(el().querySelector('.fl-wait')?.textContent).toContain('Gukesh D – Sindarov, Javokhir');
    expect(el().querySelector('h2')?.textContent).toContain('tournaments.live.followed.title');
    const link = el().querySelector<HTMLAnchorElement>('.fl-sources a')!;
    expect(link.href).toBe('https://lichess.org/broadcast/-/-/b0ACq4LF');
    expect(link.textContent).toContain('FIDE World Chess Championship 2026 · Game 6');

    es.emit('ext-snapshot', { round: 'b0ACq4LF', tourName: 'WM', roundName: 'Game 6', url: '', state: 'live', games: [GAME] });
    fixture.detectChanges();
    const card = el().querySelector('app-live-board-card');
    expect(card).not.toBeNull();
    expect(el().querySelector('.fl-wait')).toBeNull();
    // Sindarov spielt Schwarz und wird verfolgt → er steht unten
    expect(card!.querySelector('.lb-pbot .lb-name')?.textContent).toContain('Sindarov, Javokhir');

    // Nächste Abfrage mit denselben Brettern: keine neue Verbindung
    tick(FOLLOWED_POLL_MS);
    http.expectOne('/api/live-boards/followed').flush(WM);
    expect(FakeEventSource.all.length).toBe(1);
    fixture.destroy();
    expect(es.closed).toBeTrue();
    discardPeriodicTasks();
  }));

  it('Runde gerade nicht zu haben: der Platzhalter sagt warum, mit dem Stand ist der Hinweis weg', fakeAsync(async () => {
    await setup();
    tick();
    http.expectOne('/api/live-boards/followed').flush(WM);
    tick();
    const es = FakeEventSource.last();
    es.emit('ext-error', { round: 'b0ACq4LF', code: 'live_lichess_busy' });
    fixture.detectChanges();
    expect(el().querySelector('.fl-wait')?.textContent).toContain('apiErrors.live_lichess_busy');
    es.emit('ext-snapshot', { round: 'b0ACq4LF', tourName: 'WM', roundName: 'Game 6', url: '', state: 'live', games: [] });
    fixture.detectChanges();
    expect(el().querySelector('.fl-wait')?.textContent).toContain('tournaments.live.followed.connecting');
    fixture.destroy();
    discardPeriodicTasks();
  }));

  it('ohne Treffer bleibt der Abschnitt weg; die eigene Seite sagt es leise', fakeAsync(async () => {
    await setup();
    tick();
    http.expectOne('/api/live-boards/followed').flush({ games: [], more: 0 });
    tick();
    expect(el().textContent?.trim()).toBe('');
    expect(FakeEventSource.all.length).toBe(0);
    fixture.destroy();
    discardPeriodicTasks();

    TestBed.resetTestingModule();
    await setup(true);
    tick();
    http.expectOne('/api/live-boards/followed').flush({ games: [], more: 0 });
    tick();
    expect(el().querySelector('.fl-empty')?.textContent).toContain('tournaments.live.followed.none');
    const track = el().querySelector<HTMLAnchorElement>('a.fl-track')!;
    expect(track.getAttribute('href')).toBe('/tournaments/history');
    expect(track.textContent).toContain('turnier.history.track.add');
    fixture.destroy();
    discardPeriodicTasks();
  }));

  it('abgemeldet fragt er gar nicht', fakeAsync(async () => {
    signedIn = false;
    await setup();
    tick(FOLLOWED_POLL_MS);
    http.expectNone('/api/live-boards/followed');
    expect(el().textContent?.trim()).toBe('');
    fixture.destroy();
    discardPeriodicTasks();
  }));

  it('Engine-Balken schaltet den Strom mit Bewertung neu', fakeAsync(async () => {
    await setup();
    tick();
    http.expectOne('/api/live-boards/followed').flush({ ...WM, more: 3 });
    tick();
    expect(el().querySelector('.fl-more')?.textContent).toContain('tournaments.live.followed.more');
    fixture.componentInstance.setEval(true);
    expect(FakeEventSource.all.length).toBe(2);
    expect(FakeEventSource.all[0].closed).toBeTrue();
    expect(FakeEventSource.last().url).toContain('eval=true');
    fixture.destroy();
    discardPeriodicTasks();
  }));

  it('Brettnummer aus dem Lichess-Tag, sonst die Lage', () => {
    expect(boardNumber(GAME, 4)).toBe(1);
    expect(boardNumber({ ...GAME, boardTag: '7' }, 0)).toBe(1);                 // ohne Punkt ist die Zahl die Runde (d14)
    expect(boardNumber(null, 2)).toBe(3);
  });

  it('erster Abruf scheitert: Ladefehler mit „Erneut versuchen“ statt „niemand spielt“', fakeAsync(async () => {
    await setup(true);
    tick();
    http.expectOne('/api/live-boards/followed').flush('', { status: 500, statusText: 'Error' });
    tick();
    fixture.detectChanges();
    expect(el().querySelector('.fl-empty')).toBeNull();
    el().querySelector<HTMLButtonElement>('app-load-error button')!.click();
    tick();
    http.expectOne('/api/live-boards/followed').flush(WM);
    tick();
    fixture.detectChanges();
    expect(el().querySelector('app-load-error')).toBeNull();
    expect(el().querySelector('.fl-wait')).not.toBeNull();
    fixture.destroy();
    discardPeriodicTasks();
  }));

  it('Strom abgerissen: nach der Schonfrist steht es da, mit dem nächsten Stand ist es weg', fakeAsync(async () => {
    await setup();
    tick();
    http.expectOne('/api/live-boards/followed').flush(WM);
    tick();
    const snapshot = { round: 'b0ACq4LF', tourName: 'WM', roundName: 'Game 6', url: '', state: 'live', games: [GAME] };
    FakeEventSource.last().emit('ext-snapshot', snapshot);
    FakeEventSource.last().fail(true);
    fixture.detectChanges();
    expect(el().querySelector('.fl-state')).toBeNull();
    tick(LIVE_LOST_GRACE_MS);
    fixture.detectChanges();
    expect(el().querySelector('.fl-state')?.textContent).toContain('tournaments.live.state.offline');
    FakeEventSource.last().emit('ext-snapshot', snapshot);
    fixture.detectChanges();
    expect(el().querySelector('.fl-state')).toBeNull();
    fixture.destroy();
    discardPeriodicTasks();
  }));

  // d15-t-lichess-live-ohne-zurueck-pfeil
  it('eigene Seite: Zurück-Pfeil zum Turnierkalender neben dem Titel', async () => {
    await setup();
    const page = TestBed.createComponent(FollowedLivePageComponent);
    page.detectChanges();
    const back = (page.nativeElement as HTMLElement).querySelector('.fl-top > a.fl-back')!;
    expect(back.getAttribute('href')).toBe('/tournaments/calendar');
    expect(back.getAttribute('aria-label')).toBe('tournamentDirectory.title');
    expect(back.nextElementSibling?.tagName).toBe('H1');
    const title = getComputedStyle(back.nextElementSibling!);
    expect([title.fontSize, title.fontWeight]).withContext('wie „Live-Bretter“').toEqual(['22.4px', '500']);
    page.destroy();
  });
});
