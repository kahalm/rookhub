import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { HandoffService } from '@rh/core/handoff.service';
import { LineupGame, LineupsApiService } from '../core/lineups';
import { BoardGameComponent } from './board-game.component';
import { AuthService } from '@rh/core/auth.service';
import { LeagueApiService } from '../core/league-api.service';

// Erfundene Spieler.
const GAME: LineupGame = { source: 'club', clubGameId: 168, plies: 61, result: '1/2-1/2', white: 'Ackermann, Anna', black: 'Brunner, Bert',
  firstMoves: ['d4', 'Nf6', 'c4', 'e6'], canEdit: true };

describe('BoardGameComponent', () => {
  let fixture: ComponentFixture<BoardGameComponent>;
  let allowed = false;
  const auth = { has: (p: string) => allowed && p === 'league.view' };
  const leagueApi = jasmine.createSpyObj<LeagueApiService>('LeagueApiService', ['createGameShare']);

  function render(game: LineupGame, rookHub: string | null): HTMLElement {
    fixture = TestBed.createComponent(BoardGameComponent);
    (fixture.componentInstance as { rookHub: string | null }).rookHub = rookHub;
    fixture.componentRef.setInput('game', game);
    fixture.componentRef.setInput('tnr', 4711);
    fixture.componentRef.setInput('round', 2);
    fixture.componentRef.setInput('team', 'Bergheim');
    fixture.componentRef.setInput('board', 1);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [BoardGameComponent], providers: [
      { provide: LineupsApiService, useValue: jasmine.createSpyObj('LineupsApiService', ['clubGame', 'clubGameMarks', 'fixturePgn', 'sharedPgn']) },
      { provide: HandoffService, useValue: jasmine.createSpyObj('HandoffService', ['jumpToRookHub']) },
      { provide: AuthService, useValue: auth }, { provide: LeagueApiService, useValue: leagueApi },
      provideRouter([]), provideTranslateService({ fallbackLang: 'de' })] });
  });

  afterEach(() => { allowed = false; });

  it('„Teilen" nur mit Liga-Leserecht und nie auf einem Teilen-Link; der Klick erzeugt den Link der Partie', async () => {
    expect(render(GAME, null).querySelector('.bg-share')).withContext('ohne Recht/Anmeldung').toBeNull();
    allowed = true;
    fixture.componentRef.setInput('shareToken', 'TOK');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.bg-share')).withContext('auf einem Teilen-Link').toBeNull();

    leagueApi.createGameShare.and.resolveTo({ token: 'abc', expires: '2027-02-09' });
    const el = render(GAME, null);
    (el.querySelector('.bg-share') as HTMLElement).click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(leagueApi.createGameShare).toHaveBeenCalledOnceWith(4711, 2, 'Bergheim', 1);
    expect((el.querySelector('lh-game-share input') as HTMLInputElement).value).toBe(`${location.origin}/partie/abc`);
    expect(el.querySelector('lh-game-share')?.textContent).toContain('09.02.2027');
  });

  // 0.727.2, Nutzer 2026-10-09: „die 4 links sind verschoben" — Nachspielen/Analyse waren .btn-link-Knöpfe,
  // Bearbeiten/Korrigieren nackte <a> in Browser-Linkfarbe und ohne Polster.
  it('alle vier Aktionen sind dieselbe Art (.btn-link) auf einer Grundlinie', () => {
    const el = render(GAME, 'https://rookhub.example');
    const acts = Array.from(el.querySelectorAll('.bg-actions > *')) as HTMLElement[];
    expect(acts.map(a => a.textContent?.trim())).toEqual(['Nachspielen', 'Analyse', 'Bearbeiten', 'Korrigieren']);
    expect(acts.every(a => a.classList.contains('btn-link'))).toBeTrue();
    expect(getComputedStyle(el.querySelector('.bg-actions')!).alignItems).toBe('baseline');
    expect(el.querySelector('.bg-edit')?.getAttribute('href')).toBe('/verein?bearbeiten=168');
    expect(el.querySelector('.bg-fix')?.getAttribute('href')).toBe('/verein/partie/168/korrigieren');
  });

  // 0.967.0, Wunsch 2026-11-14: „Zusammenfassung" nur, wenn die Vereinspartie eine fertige hat (hasSummary aus den Aufstellungen)
  it('„Zusammenfassung" nur mit hasSummary, hinter „Analyse"; Ziel RookHubs Seite, über den Link nur an der geteilten Begegnung', () => {
    const handoff = TestBed.inject(HandoffService) as jasmine.SpyObj<HandoffService>;
    expect(render({ ...GAME, hasSummary: false }, 'https://rookhub.example').querySelector('.bg-summary')).toBeNull();
    expect(render({ ...GAME, hasSummary: true }, null).querySelector('.bg-summary')).withContext('ohne RookHub-Adresse').toBeNull();
    expect(render({ ...GAME, source: 'profile', clubGameId: null, hasSummary: true }, 'https://rookhub.example').querySelector('.bg-summary')).toBeNull();

    const el = render({ ...GAME, hasSummary: true }, 'https://rookhub.example');
    const acts = Array.from(el.querySelectorAll('.bg-actions > *')) as HTMLElement[];
    expect(acts.map(a => a.textContent?.trim())).toEqual(['Nachspielen', 'Analyse', 'Zusammenfassung', 'Bearbeiten', 'Korrigieren']);
    expect(acts.every(a => a.classList.contains('btn-link'))).toBeTrue();
    (el.querySelector('.bg-summary') as HTMLButtonElement).click();
    expect(handoff.jumpToRookHub).toHaveBeenCalledWith('club-games/168/summary');

    fixture.componentRef.setInput('shareToken', 'TOK');
    fixture.detectChanges();
    expect(el.querySelector('.bg-summary')).withContext('Teilen-Link, andere Begegnung').toBeNull();
    fixture.componentRef.setInput('shared', true);
    fixture.detectChanges();
    (el.querySelector('.bg-summary') as HTMLButtonElement).click();
    expect(handoff.jumpToRookHub).toHaveBeenCalledWith('s/TOK/club-games/168/summary');
  });

  it('ohne Bearbeitungsrecht und ohne RookHub nur „Nachspielen"', () => {
    const el = render({ ...GAME, canEdit: false }, null);
    const acts = Array.from(el.querySelectorAll('.bg-actions > *'));
    expect(acts.map(a => a.textContent?.trim())).toEqual(['Nachspielen']);
    expect(el.querySelector('.bg-what')?.textContent).toContain('Partie vorhanden · 31\xa0Züge · 1.d4 Sf6 2.c4 e6 …');
  });

  it('Partielänge in ganzen Zügen, Einzahl ausgeschrieben', () => {
    const el = render({ ...GAME, plies: 2 }, null);
    expect(el.querySelector('.bg-what')?.textContent).toContain('· 1\xa0Zug ·');
  });

  // 0.838.0: über einen Teilen-Link gibt es ohne Anmeldung weder Analyse noch Bearbeiten; das PGN kennt der Link nur für
  // die geteilte Begegnung (`/s/{token}/games`), an anderen Brettern der Runde bleibt es bei „Partie vorhanden".
  it('über einen Teilen-Link: Nachspielen nur an der geteilten Begegnung, PGN über den Link, sonst keine Aktion', async () => {
    const api = TestBed.inject(LineupsApiService) as jasmine.SpyObj<LineupsApiService>;
    api.sharedPgn.and.resolveTo('1. d4 Nf6 2. c4 e6 1/2-1/2');
    const el = render(GAME, 'https://rookhub.example');
    fixture.componentRef.setInput('shareToken', 'TOK');
    fixture.componentRef.setInput('shared', true);
    fixture.detectChanges();
    // 0.838.3: „Analyse" auch über den Link (RookHubs Partieseite über den Link), Bearbeiten/Korrigieren nicht
    expect(Array.from(el.querySelectorAll('.bg-actions > *')).map(a => a.textContent?.trim())).toEqual(['Nachspielen', 'Analyse']);
    (el.querySelector('.bg-analysis') as HTMLButtonElement).click();
    expect((TestBed.inject(HandoffService) as jasmine.SpyObj<HandoffService>).jumpToRookHub).toHaveBeenCalledWith('s/TOK/club-games/168');
    (el.querySelector('.bg-replay') as HTMLButtonElement).click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(api.sharedPgn).toHaveBeenCalledWith('TOK', 1);
    expect(api.clubGame).not.toHaveBeenCalled();
    expect(el.querySelector('lh-game-replay')).not.toBeNull();
    expect(fixture.componentInstance.evalsUrl()).toBeNull();

    fixture.componentRef.setInput('shared', false);
    fixture.detectChanges();
    expect(el.querySelectorAll('.bg-actions > *').length).toBe(0);
    expect(el.querySelector('.bg-what')?.textContent).toContain('Partie vorhanden');
  });

  // 0.848.0: Marker „◆ n" (Vereinsübersicht) und die markierten Stellungen als Sprungmarken beim Nachspielen
  it('zeigt den Marker und gibt die Sprungmarken der Vereinspartie an das Nachspielen weiter', async () => {
    const api = TestBed.inject(LineupsApiService) as jasmine.SpyObj<LineupsApiService>;
    api.clubGame.and.resolveTo({ pgn: '1. d4 Nf6 1/2-1/2', analysis: null });
    const marks = [{ fen: 'x', positionKey: 'k', ply: 1, variationFromPly: null, variationUci: null, count: 3 }];
    api.clubGameMarks.and.resolveTo(marks);
    const el = render(GAME, null);
    expect(el.querySelector('.gb-mark')).toBeNull();
    fixture.componentRef.setInput('markCount', 2);
    fixture.detectChanges();
    expect(el.querySelector('.gb-mark')?.textContent?.trim()).toBe('+2');
    expect(el.querySelector('.gb-mark')?.getAttribute('title')).toBe('2 interessante Stellungen – anspringen');
    (el.querySelector('.bg-replay') as HTMLButtonElement).click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(api.clubGameMarks).toHaveBeenCalledWith(168);
    expect(fixture.componentInstance.marks()).toEqual(marks);
  });

  // 0.852.0: Klick aufs Abzeichen klappt das Nachspielen auf und gibt die Stelle mit
  it('Klick auf „!!" öffnet das Nachspielen am ersten brillanten Zug', async () => {
    const api = TestBed.inject(LineupsApiService) as jasmine.SpyObj<LineupsApiService>;
    api.clubGame.and.resolveTo({ pgn: '1. d4 Nf6 2. c4 e6 1/2-1/2', analysis: null });
    api.clubGameMarks.and.resolveTo([]);
    const el = render(GAME, null);
    fixture.componentRef.setInput('brilliantPlies', [3, 9]);
    fixture.detectChanges();
    (el.querySelector('.gb-brilliant') as HTMLButtonElement).click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.componentInstance.open()).toBeTrue();
    expect(fixture.componentInstance.start()).toEqual({ kind: 'ply', ply: 3 });
    expect(el.querySelector('lh-game-replay')).not.toBeNull();
  });
});
