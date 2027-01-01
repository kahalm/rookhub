import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { AuthService } from '@rh/core/auth.service';
import { TournamentPlayer } from '@rh/core/models';
import { PlayerEncountersDialogComponent, PlayerEncountersData } from './player-encounters-dialog.component';

function player(snr: number, name: string, extra: Partial<TournamentPlayer> = {}): TournamentPlayer {
  return { id: snr, snr, name, title: null, fideId: null, elo: 1800 + snr, country: null, teamName: null, boardNumber: null, ...extra };
}

describe('PlayerEncountersDialogComponent', () => {
  let http: HttpTestingController;
  let loggedIn = false;

  function create(data: PlayerEncountersData) {
    TestBed.configureTestingModule({
      imports: [PlayerEncountersDialogComponent],
      providers: [
        provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]),
        { provide: MatDialogRef, useValue: { close: () => {} } },
        { provide: MAT_DIALOG_DATA, useValue: data },
        { provide: AuthService, useValue: { get isLoggedIn() { return loggedIn; } } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(PlayerEncountersDialogComponent);
    fixture.detectChanges();
    return fixture;
  }

  afterEach(() => http.verify());

  it('Einzelturnier: laedt ALLE Runden auf einmal, zeigt Farbe, Gegner, Ergebnis und die naechste Runde', () => {
    const players = [player(1, 'Anna'), player(2, 'Bert'), player(3, 'Cleo')];
    const fixture = create({ tournamentId: '10', chessResultsId: '123', player: players[0], players });
    http.expectOne('/api/tournaments/10/pairings').flush([
      { id: 1, roundNumber: 1, boardNumber: 1, white: 'Anna', black: 'Bert', result: '1-0' },
      { id: 2, roundNumber: 2, boardNumber: 1, white: 'Cleo', black: 'Anna', result: null },
    ]);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const rows = Array.from(el.querySelectorAll('.enc-row'));
    expect(rows.length).toBe(2);
    expect(rows[0].querySelector('.enc-white')).not.toBeNull();
    expect(rows[0].querySelector('.enc-opp')?.textContent?.trim()).toBe('Bert');
    expect(rows[0].querySelector('.enc-result')?.textContent?.trim()).toBe('1');
    expect(rows[1].classList).toContain('enc-next');
    expect(rows[1].querySelector('.enc-black')).not.toBeNull();
    expect(rows[1].querySelector('.enc-chip')).not.toBeNull();
    // Kein Mannschaftsturnier: keine Spielerseite, kein Holen-Knopf.
    expect(el.querySelector('.enc-fetch')).toBeNull();
  });

  it('Elo und Verein als eigene Angaben mit Trennpunkt (rh-dots)', () => {
    const me = player(1, 'Anna', { club: 'SK Muster' });
    const fixture = create({ tournamentId: '10', chessResultsId: null, player: me, players: [me] });
    http.expectOne('/api/tournaments/10/pairings').flush([]);
    fixture.detectChanges();
    const sub = (fixture.nativeElement as HTMLElement).querySelector('.enc-sub')!;
    expect(sub.classList).toContain('rh-dots');
    expect(Array.from(sub.children).map(c => c.textContent)).toEqual(['1801', 'SK Muster']);
  });

  // d15-t-begegnungen-titel-eingerueckt, d15-t-begegnungen-leerzustand-zentriert
  for (const [title, want] of [[null, 'Anna'], ['FM', 'FM\xa0Anna']] as const) {
    it(`Titel ohne führenden Leerraum (${title ?? 'ohne'} FIDE-Titel), Leersatz linksbündig`, () => {
      const me = player(1, 'Anna', { title });
      const fixture = create({ tournamentId: '10', chessResultsId: null, player: me, players: [me] });
      http.expectOne('/api/tournaments/10/pairings').flush([]);
      fixture.detectChanges();
      const el = fixture.nativeElement as HTMLElement;
      expect(el.querySelector('h2')!.textContent).toBe(want);
      const empty = getComputedStyle(el.querySelector('.empty-state')!);
      expect(empty.textAlign).toBe('left');
      expect(empty.paddingLeft).toBe('0px');
    });
  }

  it('Klick auf den Gegner wechselt auf dessen Begegnungen, ohne die Paarungen neu zu laden', () => {
    const players = [player(1, 'Anna'), player(2, 'Bert')];
    const fixture = create({ tournamentId: '10', chessResultsId: null, player: players[0], players });
    http.expectOne('/api/tournaments/10/pairings').flush([
      { id: 1, roundNumber: 1, boardNumber: 1, white: 'Anna', black: 'Bert', result: '1-0' },
    ]);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    (el.querySelector('button.enc-opp') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.querySelector('h2')?.textContent).toContain('Bert');
    expect(el.querySelector('.enc-opp')?.textContent?.trim()).toBe('Anna');
    expect(el.querySelector('.enc-result')?.textContent?.trim()).toBe('0');
  });

  it('Mannschaftsturnier ohne Spielerseite: Mannschaftskaempfe + Hinweis + „Einzelpartien holen"', () => {
    const me = player(1, 'Embacher, Gregor', { teamName: 'Absam' });
    const fixture = create({ tournamentId: '12', chessResultsId: '1479344', player: me, players: [me] });
    http.expectOne('/api/tournaments/12/pairings').flush([
      { id: 1, roundNumber: 1, matchNumber: 4, homeTeam: 'Fügen', awayTeam: 'Absam', homeScore: 2.5, awayScore: 3.5 },
      { id: 2, roundNumber: 2, matchNumber: 1, homeTeam: 'Absam', awayTeam: 'Reutte', homeScore: null, awayScore: null },
    ]);
    http.expectOne('/api/tournaments/12/players/1/results').flush([]);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const rows = Array.from(el.querySelectorAll('.enc-row'));
    expect(rows.map(r => r.querySelector('.enc-team')?.textContent?.trim())).toEqual(['Fügen', 'Reutte']);
    expect(rows[1].classList).toContain('enc-next');
    expect(el.querySelector('.enc-hint')).not.toBeNull();
    expect(el.querySelector('.enc-fetch')).not.toBeNull();
  });

  it('„Einzelpartien holen" beauftragt den Crawler und zeigt die Spielerseite, sobald sie da ist', fakeAsync(() => {
    loggedIn = true;
    const me = player(1, 'Embacher, Gregor', { teamName: 'Absam' });
    const fixture = create({ tournamentId: '12', chessResultsId: '1479344', player: me, players: [me] });
    http.expectOne('/api/tournaments/12/pairings').flush([
      { id: 1, roundNumber: 1, matchNumber: 4, homeTeam: 'Fügen', awayTeam: 'Absam', homeScore: 2.5, awayScore: 3.5 },
    ]);
    http.expectOne('/api/tournaments/12/players/1/results').flush([]);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    (el.querySelector('.enc-fetch') as HTMLButtonElement).click();
    const post = http.expectOne('/api/tournaments/crawl/player-details');
    expect(post.request.body).toEqual({ chessResultsId: '1479344', playerSnrs: [1] });
    post.flush({});
    tick(3000);
    http.expectOne('/api/tournaments/12/players/1/results').flush([]);
    tick(3000);
    http.expectOne('/api/tournaments/12/players/1/results').flush([
      { roundNumber: 1, boardNumber: 1, opponentSnr: 130, opponentName: 'Simenon, Jozef', opponentElo: 2261, points: '1', result: '1' },
    ]);
    fixture.detectChanges();
    expect(el.querySelector('.enc-opp')?.textContent?.trim()).toBe('Simenon, Jozef');
    expect(el.querySelector('.enc-result')?.textContent?.trim()).toBe('1');
    tick(60000);
    http.expectNone('/api/tournaments/12/players/1/results');
    loggedIn = false;
  }));

  const TEAM_ROUND = [{ id: 1, roundNumber: 1, matchNumber: 4, homeTeam: 'Fügen', awayTeam: 'Absam', homeScore: 2.5, awayScore: 3.5 }];
  const rowOf = (opponentName: string) => [{ roundNumber: 1, boardNumber: 1, opponentSnr: 130, opponentName, opponentElo: 2261, points: '1', result: '1' }];
  const resultsUrl = (snr: number) => `/api/tournaments/12/players/${snr}/results`;

  it('Spielerwechsel während des Holens: es bleiben die Partien des neuen Spielers', fakeAsync(() => {
    loggedIn = true;
    const [a, b] = [player(1, 'Embacher, Gregor', { teamName: 'Absam' }), player(2, 'Simenon, Jozef', { teamName: 'Fügen' })];
    const c = create({ tournamentId: '12', chessResultsId: '1479344', player: a, players: [a, b] }).componentInstance;
    http.expectOne('/api/tournaments/12/pairings').flush(TEAM_ROUND);
    http.expectOne(resultsUrl(1)).flush([]);
    c.fetchDetails();
    const post = http.expectOne('/api/tournaments/crawl/player-details');
    c.switchTo(b);
    http.expectOne(resultsUrl(2)).flush(rowOf('Bert'));
    if (!post.cancelled) post.flush({});
    tick(60000);
    http.expectNone(resultsUrl(1));
    expect(c.encounters()!.rows[0].opponent).toBe('Bert');
    expect(c.fetching()).toBeFalse();
    loggedIn = false;
  }));

  it('Spielerwechsel während des Ladens: die Antwort für den vorigen Spieler zählt nicht mehr', () => {
    const [a, b] = [player(1, 'Embacher, Gregor', { teamName: 'Absam' }), player(2, 'Simenon, Jozef', { teamName: 'Fügen' })];
    const c = create({ tournamentId: '12', chessResultsId: null, player: a, players: [a, b] }).componentInstance;
    http.expectOne('/api/tournaments/12/pairings').flush(TEAM_ROUND);
    const first = http.expectOne(resultsUrl(1));
    c.switchTo(b);
    http.expectOne(resultsUrl(2)).flush(rowOf('Bert'));
    if (!first.cancelled) first.flush(rowOf('Anna'));
    expect(c.encounters()!.rows[0].opponent).toBe('Bert');
  });

  it('„Einzelpartien holen“ endet auch, wenn ein Abruf hängt: Knopf wieder frei, Hinweis', fakeAsync(() => {
    loggedIn = true;
    const me = player(1, 'Embacher, Gregor', { teamName: 'Absam' });
    const c = create({ tournamentId: '12', chessResultsId: '1479344', player: me, players: [me] }).componentInstance;
    http.expectOne('/api/tournaments/12/pairings').flush(TEAM_ROUND);
    http.expectOne(resultsUrl(1)).flush([]);
    c.fetchDetails();
    http.expectOne('/api/tournaments/crawl/player-details').flush({});
    tick(3000);
    const slow = http.expectOne(resultsUrl(1));
    tick(4000);
    if (!slow.cancelled) slow.flush([]);
    http.match(resultsUrl(1)).filter(r => !r.cancelled).forEach(r => r.flush([]));
    for (let i = 0; i < 15; i++) {
      tick(3000);
      http.match(resultsUrl(1)).filter(r => !r.cancelled).forEach(r => r.flush([]));
    }
    expect(c.fetching()).toBeFalse();
    expect(c.fetchState()).toBe('timeout');
    loggedIn = false;
  }));

  it('Einzelturnier mit gleichnamigen Teilnehmern: keine Begegnungen, sondern der Grund; als Gegner nicht anklickbar', () => {
    const players = [player(1, 'Anna'), player(2, 'Huber, Max'), player(3, 'huber, max ')];
    const fixture = create({ tournamentId: '10', chessResultsId: '123', player: players[1], players });
    http.expectOne('/api/tournaments/10/pairings').flush([
      { id: 1, roundNumber: 1, boardNumber: 1, white: 'Anna', black: 'Huber, Max', result: '1-0' },
      { id: 2, roundNumber: 1, boardNumber: 2, white: 'Huber, Max', black: 'Cleo', result: '1-0' },
    ]);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelectorAll('.enc-row').length).toBe(0);
    expect(el.querySelector('.enc-same-name')?.textContent).toContain('tournaments.encounters.sameName');
    expect(el.querySelector('.enc-points')).toBeNull();
    fixture.componentInstance.switchTo(players[0]);
    fixture.detectChanges();
    expect(el.querySelectorAll('.enc-row').length).toBe(1);
    expect(el.querySelector('button.enc-opp')).toBeNull();
    expect(el.querySelector('.enc-opp')?.textContent?.trim()).toBe('Huber, Max');
    expect(el.querySelector('.enc-elo')).toBeNull();
  });
});
