import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { of } from 'rxjs';
import { provideRouter } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { AuthService } from '@rh/core/auth.service';
import { HandoffService } from '@rh/core/handoff.service';
import { ClubOverview, LineupsApiService, brilliantMoves } from '../../core/lineups';
import { GameEvals } from '@rh/features/games/game-review.util';
import { COLLAPSED_KEY, ClubOverviewPageComponent, NEWEST_FIRST_KEY } from './club-overview-page.component';

// Erfundene Vereine und Spieler.
const DATA: ClubOverview = {
  season: '2026/27',
  leagues: [{ tnr: 4711, name: 'Landesliga', rounds: [
    { number: 3, date: '2026-10-24', matches: [
      { matchNo: 1, home: 'Testdorf', away: 'Bergheim', homePts: 2.5, awayPts: 1.5, own: true, boards: [
        { board: 1, homePlayer: 'Ackermann, Anna', homeTitle: null, homeElo: 2001, awayPlayer: 'Brunner, Bert', awayTitle: null, awayElo: 1950,
          homeColor: 'w', result: '1 - 0', forfeit: 0, moves: null, canEditMoves: false,
          game: { source: 'club', clubGameId: 77, plies: 40, result: '1-0', white: 'Ackermann, Anna', black: 'Brunner, Bert', firstMoves: ['e4'], canEdit: false } },
        { board: 2, homePlayer: 'Clauss, Carl', homeTitle: null, homeElo: null, awayPlayer: 'Dorn, Dora', awayTitle: null, awayElo: null,
          homeColor: 's', result: '½ - ½', forfeit: 0, moves: null, canEditMoves: false,
          game: { source: 'club', clubGameId: 78, plies: 30, result: '1/2-1/2', white: 'Dorn, Dora', black: 'Clauss, Carl', firstMoves: ['d4'], canEdit: false } },
      ] },
    ] },
    { number: 4, date: null, matches: [
      { matchNo: 2, home: 'Seewinkel', away: 'Testdorf', homePts: null, awayPts: null, own: true, boards: [
        { board: 1, homePlayer: 'Fink, Franz', homeTitle: null, homeElo: null, awayPlayer: 'Gruber, Gerd', awayTitle: null, awayElo: null,
          homeColor: 'w', result: '', forfeit: 0, moves: null, canEditMoves: false, game: null },
      ] },
    ] },
  ] }],
  marks: { '77': 3 },
};

// Griechisches Geschenk: 7.Lxh7+ opfert den Läufer, Bestzug, Zweitbester +0,50 → brillant (wie game-review.util.spec)
const GREEK_PGN = '[SetUp "1"]\n[FEN "rnbq1rk1/pppnbppp/4p3/3pP3/3P4/2NB1N2/PPP2PPP/R1BQK2R w KQ - 5 7"]\n\n7. Bxh7+ *\n';
const GREEK_EVALS: GameEvals = { status: 'done', analyzed: 1, total: 1, targetDepth: 20, final: { cp: 150 },
  plies: [{ ply: 0, cp: 150, depth: 20, bestUci: 'd3h7', playedUci: 'd3h7', playedCp: 150, secondCp: 50 }] };

describe('ClubOverviewPageComponent', () => {
  let api: jasmine.SpyObj<LineupsApiService>;
  let fixture: ComponentFixture<ClubOverviewPageComponent>;
  let dialog: { open: jasmine.Spy };

  async function create(allowed = true): Promise<HTMLElement> {
    return createWith(DATA, { '78': { pgn: GREEK_PGN, evals: GREEK_EVALS } }, allowed);
  }

  async function createWith(data: typeof DATA, reviews: Record<string, unknown>, allowed = true): Promise<HTMLElement> {
    api = jasmine.createSpyObj<LineupsApiService>('LineupsApiService', ['overview', 'clubGame', 'clubGameMarks', 'clubGameReviews', 'fixturePgn']);
    api.overview.and.resolveTo(data);
    dialog = { open: jasmine.createSpy('open').and.returnValue({ afterClosed: () => of(undefined) }) };
    api.clubGameReviews.and.resolveTo(reviews as never);
    TestBed.configureTestingModule({ imports: [ClubOverviewPageComponent], providers: [
      { provide: LineupsApiService, useValue: api }, { provide: MatDialog, useValue: dialog },
      { provide: AuthService, useValue: { has: () => allowed, isLoggedIn: true } },
      { provide: HandoffService, useValue: jasmine.createSpyObj('HandoffService', ['jumpToRookHub']) },
      provideRouter([]), provideTranslateService({ fallbackLang: 'de' })] });
    fixture = TestBed.createComponent(ClubOverviewPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  it('Brettergebnisse „1–0“, „½–½“, kampflos „+ : −“, ohne Ergebnis „–“ (d15)', async () => {
    const data = structuredClone(DATA);
    const boards = data.leagues[0].rounds[0].matches[0].boards;
    boards.push({ ...boards[0], board: 3, result: '+ - -', forfeit: 1, game: null });
    const el = await createWith(data, {});
    expect(Array.from(el.querySelectorAll('.lu-res')).map(r => r.textContent)).toEqual(['1–0', '½–½', '+\u00a0:\u00a0\u2212', '–']);
  });

  // 0.848.0, Wunsch 2026-10-26: „Übersichtsseite für den Verein — alle Begegnungen + Partien + Marker neben Partien mit
  // interessanten Stellungen"
  it('zeigt Ligen, Runden, Begegnungen mit Brettern und Partien, Marker nur an Partien mit markierten Stellungen', async () => {
    const el = await create();
    expect(el.querySelector('h1')?.textContent).toContain('2026/27');
    expect(el.querySelector('.ov-league h2')?.textContent).toContain('Landesliga');
    expect(Array.from(el.querySelectorAll('.ov-round')).map(h => h.textContent?.replace(/\s+/g, ' ').trim())).toEqual(['Runde 3 · 24.10.2026+3', 'Runde 4']);
    expect(el.querySelectorAll('.lu-match').length).toBe(2);
    // d7-l-uebersicht-begegnungskarte-rahmen: hier gehören alle Begegnungen dem eigenen Verein — kein schwerer „own“-Rahmen
    expect(el.querySelector('.lu-match.own')).toBeNull();
    expect(getComputedStyle(el.querySelector('.lu-match')!).borderTopWidth).toBe('1px');
    expect(el.querySelector('.lu-score')?.textContent).toContain('2½ : 1½');
    const boards = el.querySelectorAll('.lu-match')[0].querySelectorAll('.lu-board');
    expect(boards.length).toBe(2);
    expect(boards[0].querySelector('.gb-mark')?.textContent?.trim()).toBe('+3');
    expect(boards[1].querySelector('.gb-mark')).toBeNull();
    // 0.851.1, Wunsch 2026-10-27: „da nur schreiben Partie vorhanden“ — ohne Halbzüge und erste Züge
    expect(boards[1].querySelector('.bg-what')?.textContent?.trim()).toBe('Partie vorhanden');
    expect(el.querySelector('.ov-filter')?.textContent).toContain('(2)');
  });

  it('Kopf der Begegnung am Handy: Ergebnis rechts in der ersten Titelzeile, auch bei langen Namen', async () => {
    const data = structuredClone(DATA);
    Object.assign(data.leagues[0].rounds[0].matches[0], { home: 'Spielgemeinschaft Oberbergheim/Seewinkel', away: 'Schachfreunde Testdorf am Berg' });
    const el = await createWith(data, {});
    document.body.appendChild(el);
    for (const width of [330, 358]) {
      const head = el.querySelector<HTMLElement>('.lu-head')!;
      head.style.width = `${width}px`;
      const score = head.querySelector('.lu-score')!.getBoundingClientRect(), box = head.getBoundingClientRect();
      const lines = head.querySelector('.lu-teams')!.getClientRects();
      const team = lines[0];
      expect(box.height).withContext('Name bricht um').toBeGreaterThan(30);
      expect(Math.abs(score.top - team.top)).toBeLessThanOrEqual(2);
      expect(Math.abs(score.right - box.right)).toBeLessThanOrEqual(1);
    }
  });

  // 0.862.0, Wunsch 2026-10-27: „je Runde und je Liga eine Anzeige +30, Klick bringt diese 30 Stellungen, jeweils mit
  // ‚in der Partie zeigen'"
  it('„+n" an Liga und Runde öffnet das Stellungsfenster über deren Partien; „In der Partie zeigen" klappt das Brett auf', async () => {
    const el = await create();
    expect(el.querySelector('.ov-league h2 .gb-mark')?.textContent?.trim()).toBe('+3');
    api.clubGame.and.resolveTo({ pgn: '1. e4 e5 *' });
    api.clubGameMarks.and.resolveTo([]);
    dialog.open.and.returnValue({ afterClosed: () => of({ clubGameId: 77, mark: { ply: 1 } }) });
    (el.querySelector('.ov-round .gb-mark') as HTMLButtonElement).click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(dialog.open.calls.mostRecent().args[1].data.games).toEqual([
      { clubGameId: 77, flipped: false, subtitle: 'Brett 1: Ackermann, Anna – Brunner, Bert' }]);
    expect(el.querySelector('.lu-board .bg-replay')?.getAttribute('aria-expanded')).toBe('true');

    (el.querySelector('.ov-league h2 .gb-mark') as HTMLButtonElement).click();
    expect(dialog.open.calls.mostRecent().args[1].data.games[0].subtitle).toBe('Runde 3 · Brett 1: Ackermann, Anna – Brunner, Bert');
  });

  // 0.849.0, Wunsch 2026-10-27: „in der Übersicht … zeige auch !! an"
  it('lädt PGN + Bewertungen in einem Aufruf und zeigt „!! n" an Partien mit brillanten Zügen', async () => {
    const el = await create();
    expect(api.clubGameReviews).toHaveBeenCalledOnceWith([77, 78]);
    const boards = el.querySelectorAll('.lu-board');
    expect(boards[0].querySelector('.gb-brilliant')).toBeNull();
    expect(boards[1].querySelector('.gb-brilliant')?.textContent?.trim()).toBe('!!');
    expect(boards[1].querySelector('.gb-brilliant')?.getAttribute('title')).toBe('1 brillanter Zug — anspringen');
    expect(brilliantMoves(GREEK_PGN, { ...GREEK_EVALS, plies: [{ ...GREEK_EVALS.plies[0], secondCp: 800 }] })).toBe(0);   // ohnehin gewonnen
    expect(brilliantMoves('kein PGN', GREEK_EVALS)).toBe(0);
  });

  it('„Nur mit interessanten Stellungen oder !!" blendet Bretter und Begegnungen ohne Marker aus', async () => {
    const el = await create();
    (el.querySelector('.ov-filter input') as HTMLInputElement).click();
    fixture.detectChanges();
    expect(el.querySelectorAll('.lu-match').length).toBe(1);
    expect(el.querySelectorAll('.lu-board').length).toBe(2);                 // Brett 1 mit ◆, Brett 2 mit !!
    expect(Array.from(el.querySelectorAll('.ov-round')).map(h => h.textContent?.replace(/\s+/g, ' ').trim())).toEqual(['Runde 3 · 24.10.2026+3']);
  });

  // Codereview F4-014: Filter ohne Treffer zeigte leere Liga-Aufklapper statt eines Satzes.
  it('Filter ohne Treffer: Leer-Satz statt leerer Liga-Köpfe', async () => {
    const el = await createWith({ ...DATA, marks: {} }, {});
    (el.querySelector('.ov-filter input') as HTMLInputElement).click();
    fixture.detectChanges();
    expect(el.querySelector('.ov-none')?.textContent).toContain('Keine Partie mit + oder !!');
    expect(el.querySelectorAll('details.ov-league').length).toBe(0);
    (el.querySelector('.ov-filter input') as HTMLInputElement).click();
    fixture.detectChanges();
    expect(el.querySelector('.ov-none')).toBeNull();
    expect(el.querySelectorAll('details.ov-league').length).toBeGreaterThan(0);
  });

  // 0.855.1, Wunsch 2026-10-27: „sortiere die übersicht auch umgekehrt"
  it('„Neueste zuerst" dreht die Runden um und merkt sich die Wahl', async () => {
    localStorage.removeItem(NEWEST_FIRST_KEY);
    try {
      const el = await create();
      const rounds = () => Array.from(el.querySelectorAll('.ov-round')).map(h => h.textContent?.replace(/\s+/g, ' ').trim());
      expect(rounds()).toEqual(['Runde 3 · 24.10.2026+3', 'Runde 4']);
      (el.querySelectorAll('.ov-filter input')[1] as HTMLInputElement).click();
      fixture.detectChanges();
      expect(rounds()).toEqual(['Runde 4', 'Runde 3 · 24.10.2026+3']);
      expect(localStorage.getItem(NEWEST_FIRST_KEY)).toBe('1');
      TestBed.resetTestingModule();
      const again = await create();
      expect(Array.from(again.querySelectorAll('.ov-round')).map(h => h.textContent?.replace(/\s+/g, ' ').trim())).toEqual(['Runde 4', 'Runde 3 · 24.10.2026+3']);
    } finally {
      localStorage.removeItem(NEWEST_FIRST_KEY);
    }
  });

  // 0.866.0, Wunsch 2026-10-28: „Landesliga, darunter Erste und dann Gebietsklasse — mach die jeweils einklappbar, vor allem
  // für mobile feiner"
  it('jede Liga ist ein Aufklapper; zugeklappt merkt sich der Browser, „+n" im Kopf klappt nicht', async () => {
    localStorage.removeItem(COLLAPSED_KEY);
    try {
      const el = await create();
      const league = el.querySelector('details.ov-league') as HTMLDetailsElement;
      expect(league.open).toBeTrue();
      expect(league.querySelector(':scope > summary h2')?.textContent).toContain('Landesliga');
      expect(getComputedStyle(league.querySelector('summary')!).minHeight).toBe('44px');

      // „+3" im Kopf öffnet das Stellungsfenster, die Liga bleibt offen
      (league.querySelector('summary .gb-mark') as HTMLButtonElement).click();
      await fixture.whenStable();
      fixture.detectChanges();
      expect(dialog.open).toHaveBeenCalled();
      expect(league.open).toBeTrue();

      (league.querySelector('summary') as HTMLElement).click();
      await new Promise(r => setTimeout(r));   // toggle-Ereignis kommt asynchron
      fixture.detectChanges();
      expect(league.open).toBeFalse();
      expect(JSON.parse(localStorage.getItem(COLLAPSED_KEY)!)).toEqual([4711]);

      TestBed.resetTestingModule();
      const again = await create();
      expect((again.querySelector('details.ov-league') as HTMLDetailsElement).open).toBeFalse();
    } finally {
      localStorage.removeItem(COLLAPSED_KEY);
    }
  });

  it('„In der Partie zeigen" klappt eine zugeklappte Liga erst auf', async () => {
    localStorage.setItem(COLLAPSED_KEY, '[4711]');
    try {
      const el = await create();
      const league = el.querySelector('details.ov-league') as HTMLDetailsElement;
      expect(league.open).toBeFalse();
      api.clubGame.and.resolveTo({ pgn: '1. e4 e5 *' });
      api.clubGameMarks.and.resolveTo([]);
      dialog.open.and.returnValue({ afterClosed: () => of({ clubGameId: 77, mark: { ply: 1 } }) });
      await fixture.componentInstance.openMarks(DATA.leagues[0].rounds[0].matches, false);
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
      expect(league.open).toBeTrue();
      expect(localStorage.getItem(COLLAPSED_KEY)).toBeNull();
    } finally {
      localStorage.removeItem(COLLAPSED_KEY);
    }
  });

  it('ohne league.view die Sperrkarte und keine Abfrage', async () => {
    const el = await create(false);
    expect(el.querySelector('lh-access-gate')).not.toBeNull();
    expect(api.overview).not.toHaveBeenCalled();
  });

  // UI-Sweep d14: dieselben Regeln wie in „Aufstellungen“ (core/lineups.ts)
  it('leerer Platz ohne Ergebnis heißt „offen“, unbekannte Farbe zeigt keinen Punkt', async () => {
    const data: ClubOverview = JSON.parse(JSON.stringify(DATA));
    Object.assign(data.leagues[0].rounds[1].matches[0].boards[0], { awayPlayer: null, homeColor: null });
    const el = await createWith(data, {});
    const row = Array.from(el.querySelectorAll('.lu-board')).find(b => b.textContent!.includes('Fink, Franz'))!;
    expect(row.querySelector('.lu-away')!.textContent!.trim()).toBe('offen');
    expect(row.querySelector('.sq.w, .sq.s')).toBeNull();
  });
});
