import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { AuthService } from '@rh/core/auth.service';
import { provideTranslateService } from '@ngx-translate/core';
import { provideRouter } from '@angular/router';
import { HandoffService } from '@rh/core/handoff.service';
import { LeagueApiService } from '../core/league-api.service';
import { LineupsApiService } from '../core/lineups';
import { Fixture } from '../core/league.models';
import { ShareRevokeFailures } from '../core/share-revoke-failures';
import { TEST_CLUB, provideTestClub } from '../core/club-context.testing';
import { FixtureViewComponent } from './fixture-view.component';

const OPEN: Fixture = {
  opp: 'Spg Kufstein/Wörgl', home: true, date: 'Sa 03.10.2026', time: '14:00', venue: 'Kursaal, 6323 Bad Häring',
  status: 'open', phase: 'R2+', hit: 5.2,
  boards: [
    { board: 1, opp_color: 's', other: 0.05, cand: [
      { n: 'Polterauer, Chiara', elo: 2112, rb: 1, p: 0.7, fide: '111', g: 12 },
      { n: 'Kleissl, Helmut', elo: 2238, rb: 2, p: 0.2, fide: '222' },
      { n: 'Tabernig, Bernhard', elo: null, rb: 3, p: 0.05, fide: null }] },
    { board: 2, opp_color: 'w', other: 0, cand: [{ n: 'Kleissl, Helmut', elo: 2238, rb: 2, p: 0.6, fide: '222' }] },
  ],
  roster: [
    { rb: 1, n: 'Polterauer, Chiara', elo: 2112, p: 0.7, prev: '7/7', cur: '1/1', fide: '111', g: 12,
      acc: [{ site: 'lichess', user: 'chiara', url: 'https://lichess.org/@/chiara', conf: 'sicher' }] },
  ],
};

describe('FixtureViewComponent', () => {
  let fixture: ComponentFixture<FixtureViewComponent>;
  let api: jasmine.SpyObj<LeagueApiService>;
  let lineupsApi: jasmine.SpyObj<LineupsApiService>;

  function render(e: Fixture | undefined, opts: { tnr?: number | null; token?: string | null } = {}): HTMLElement {
    fixture.componentRef.setInput('leagueName', 'Landesliga');
    fixture.componentRef.setInput('round', 1);
    fixture.componentRef.setInput('team', 'Schwaz');
    fixture.componentRef.setInput('fixture', e);
    fixture.componentRef.setInput('tnr', opts.tnr ?? null);
    fixture.componentRef.setInput('shareToken', opts.token ?? null);
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  beforeEach(() => {
    api = jasmine.createSpyObj<LeagueApiService>('LeagueApiService', ['createShare', 'deleteShare', 'shareTarget', 'card', 'pgn', 'forecastStats', 'fixtureGames']);
    api.fixtureGames.and.resolveTo([]);
    lineupsApi = jasmine.createSpyObj<LineupsApiService>('LineupsApiService', ['lineups', 'saveMoves', 'clubGameMarks', 'clubGameMarkCounts', 'clubGameReviews']);
    lineupsApi.clubGameMarks.and.resolveTo([]);
    lineupsApi.clubGameMarkCounts.and.resolveTo({});
    lineupsApi.clubGameReviews.and.resolveTo({});
    lineupsApi.lineups.and.resolveTo({ tnr: 1479345, round: 1, date: null, canEdit: false, matches: [] });
    api.forecastStats.and.resolveTo({
      season: '2026/27', total: { fixtures: 4, top1: 10, top2: 18, top3: 22, of: 30, e1: 9000, e2: 16500, e3: 21000, pa: 6300, pb: 1800 },
      rounds: [{ round: 1, fixtures: 3, top1: 6, top2: 13, top3: 15, of: 22, e1: 6600, e2: 12000, e3: 15400 },
        { round: 2, fixtures: 1, top1: 4, top2: 5, top3: 7, of: 8, e1: 2400, e2: 4500, e3: 5600 }],
      leagues: [
        { tnr: 10, name: 'Landesliga', fixtures: 3, top1: 9, top2: 15, top3: 18, of: 24, e1: 7200, e2: 13000, e3: 17000,
          rounds: [{ round: 1, fixtures: 2, top1: 5, top2: 10, top3: 11, of: 16 }, { round: 2, fixtures: 1, top1: 4, top2: 5, top3: 7, of: 8 }] },
        { tnr: 11, name: '1. Klasse Ost', fixtures: 1, top1: 1, top2: 3, top3: 4, of: 6, rounds: [{ round: 1, fixtures: 1, top1: 1, top2: 3, top3: 4, of: 6 }] },
      ],
      calibration: [
        { from: 0, n: 100, p: 5000, hits: 6 }, { from: 10, n: 0, p: 0, hits: 0 }, { from: 50, n: 20, p: 11000, hits: 10 },
        { from: 80, n: 10, p: 8500, hits: 9 },
      ],
    });
    TestBed.configureTestingModule({
      imports: [FixtureViewComponent],
      providers: [{ provide: LeagueApiService, useValue: api }, { provide: LineupsApiService, useValue: lineupsApi }, { provide: AuthService, useValue: { has: () => false, currentUser$: of({ userId: 7 }) } },
        provideTestClub(TEST_CLUB),
        { provide: HandoffService, useValue: jasmine.createSpyObj('HandoffService', ['jumpToRookHub', 'jumpToLeagueHub']) },
        provideTranslateService({ fallbackLang: 'de' }), provideRouter([])],
    });
    fixture = TestBed.createComponent(FixtureViewComponent);
  });

  it('gespielte Runde: Paarungen unter dem Ergebnis, „Partie" nur mit PGN, klappt das Nachspielen auf (0.673.0)', async () => {
    api.fixtureGames.and.resolveTo([
      { board: 1, white: 'Hess, Max', whiteElo: 2040, black: 'Binder, Moriz', blackElo: 2100, result: '½ - ½', forfeit: false,
        pgn: '[White "Hess, Max"]\n[Black "Schwaz"]\n\n1. e4 e5 1/2-1/2', source: 'club', clubGameId: 10, canEdit: true },
      { board: 2, white: 'Gruber, Michael', whiteElo: null, black: 'Ciolek, Andreas', blackElo: 1900, result: '0 - 1', forfeit: false,
        pgn: null, source: null, clubGameId: null, homeWhite: false },
    ]);
    fixture.componentRef.setInput('leagueTnr', 1479345);
    render({ ...OPEN, status: 'played', score: '3 : 3' });
    await fixture.whenStable();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;

    expect(api.fixtureGames).toHaveBeenCalledWith(1479345, 1, 'Schwaz', null);
    const rows = el.querySelectorAll('.pairings tbody tr');
    expect(rows.length).toBe(2);
    expect(rows[0].textContent).toContain('Hess, Max');
    expect(rows[0].querySelector('.pr')!.textContent!.trim()).toBe('½–½');
    // 0.910.0, Wunsch 2026-11-08: Farbpunkte wie in der Vereinsübersicht — Weiß links vorn, Schwarz rechts hinten
    expect(rows[0].querySelector('.pw')!.firstElementChild!.matches('.sq.w[aria-label="Weiß"]')).toBeTrue();
    expect(rows[0].querySelector('.pb-in')!.lastElementChild!.matches('.sq.s[aria-label="Schwarz"]')).toBeTrue();
    // 0.912.0, Wunsch 2026-11-08: Heim links, Gast rechts — an Brett 2 hatte Heim Schwarz: Ciolek links mit schwarzem Punkt,
    // das Ergebnis aus Sicht Heim (Schwarz gewann → „1–0“)
    expect(rows[1].querySelector('.pw')!.textContent).toContain('Ciolek, Andreas');
    expect(rows[1].querySelector('.pw')!.firstElementChild!.matches('.sq.s[aria-label="Schwarz"]')).toBeTrue();
    expect(rows[1].querySelector('.pb')!.textContent).toContain('Gruber, Michael');
    expect(rows[1].querySelector('.pb-in')!.lastElementChild!.matches('.sq.w[aria-label="Weiß"]')).toBeTrue();
    expect(rows[1].querySelector('.pr')!.textContent!.trim()).toBe('1–0');
    expect(rows[1].querySelector('.pg button')).toBeNull();
    // 0.679.2: „Analyse" nur als Symbol (ohne RookHub-Adresse in Tests nicht da), alles andere im ⋮
    expect(rows[0].querySelectorAll('.pg .icon-btn').length).toBe(0);
    (rows[0].querySelector('.pg .more-btn') as HTMLButtonElement).click();
    fixture.detectChanges();
    const items = Array.from(document.querySelectorAll('.mat-mdc-menu-item'));
    expect(items.map(i => i.textContent?.trim())).toEqual(['Nachspielen', 'Bearbeiten (Namen, Ergebnis)', 'Korrigieren (Züge)']);
    // d8-l-lh-brettmenue-flaeche: LeagueHub-Fläche statt Material-Grau
    expect(document.querySelector('.mat-mdc-menu-panel')?.classList).toContain('lh-menu');
    expect(items.slice(1).map(a => a.getAttribute('href'))).toEqual(['/verein?bearbeiten=10', '/verein/partie/10/korrigieren']);
    (items[0] as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.querySelector('.pairings lh-game-replay')).not.toBeNull();
  });

  // 0.851.1, Wunsch 2026-10-27: „in der Prognose fehlt mir + und !! info"
  it('Brettpaarungen: „◆ n" und „!! n" an Vereinspartien, nur angemeldet', async () => {
    api.fixtureGames.and.resolveTo([
      { board: 1, white: 'Hess, Max', whiteElo: 2040, black: 'Binder, Moriz', blackElo: 2100, result: '1 - 0', forfeit: false,
        pgn: '1. e4 1-0', source: 'club', clubGameId: 10 },
      { board: 2, white: 'Gruber, Michael', whiteElo: null, black: 'Ciolek, Andreas', blackElo: 1900, result: '0 - 1', forfeit: false,
        pgn: null, source: null, clubGameId: null },
    ]);
    lineupsApi.clubGameMarkCounts.and.resolveTo({ '10': 2 });
    lineupsApi.clubGameReviews.and.resolveTo({ '10': {
      pgn: '[SetUp "1"]\n[FEN "rnbq1rk1/pppnbppp/4p3/3pP3/3P4/2NB1N2/PPP2PPP/R1BQK2R w KQ - 5 7"]\n\n7. Bxh7+ *\n',
      evals: { status: 'done', analyzed: 1, total: 1, targetDepth: 20, final: { cp: 150 },
        plies: [{ ply: 0, cp: 150, depth: 20, bestUci: 'd3h7', playedUci: 'd3h7', playedCp: 150, secondCp: 50 }] } } });
    fixture.componentRef.setInput('leagueTnr', 1479345);
    render({ ...OPEN, status: 'played', score: '3 : 3' });
    for (let i = 0; i < 3; i++) { await fixture.whenStable(); await new Promise(r => setTimeout(r)); }
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(lineupsApi.clubGameMarkCounts).toHaveBeenCalledOnceWith([10]);
    const rows = el.querySelectorAll('.pairings tbody tr');
    // 0.852.0: Abzeichen vor dem Analyse-Symbol, nicht mehr am Ergebnis
    expect(rows[0].querySelector('.pr lh-game-badges')).toBeNull();
    expect(rows[0].querySelector('.pg .gb-mark')?.textContent?.trim()).toBe('+2');
    expect(rows[0].querySelector('.pg .gb-brilliant')?.textContent?.trim()).toBe('!!');
    expect(rows[1].querySelector('.gb-mark')).toBeNull();
    // Klick aufs „!!": Nachspielen klappt auf und steht am brillanten Zug
    (rows[0].querySelector('.gb-brilliant') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.querySelector('.pairings lh-game-replay')).not.toBeNull();
    expect(fixture.componentInstance.replayStart()).toEqual({ kind: 'ply', ply: 0 });
  });

  // 0.869.5, UI-Sweep 28.10. (lh-brettmenue): am Handy war die Paarungstabelle 461 px breit, Analyse + ⋮ außerhalb
  for (const width of [390, 360, 328]) {
    it(`Brettpaarungen am Handy (${width} px): nichts ragt raus, Analyse und ⋮ ganz sichtbar und ≥ 44 px`, async () => {
      api.fixtureGames.and.resolveTo([
        { board: 1, white: 'Wirtenberger, Markus Mag.', whiteElo: 1863, black: 'Baumgartner, Armin Mag.', blackElo: 1904, result: '½ - ½',
          forfeit: false, pgn: '1. e4 1/2-1/2', source: 'club', clubGameId: 10, canEdit: true },
        { board: 2, white: 'Mitteregger, Gottfried', whiteElo: 1826, black: 'Niedermayer, Anton', blackElo: 1987, result: '1 - 0',
          forfeit: false, pgn: '1. d4 1-0', source: 'club', clubGameId: 11 },
      ]);
      lineupsApi.clubGameMarkCounts.and.resolveTo({ '10': 2, '11': 1 });
      (fixture.componentInstance as unknown as { rookHub: string }).rookHub = 'https://rookhub.example';
      const host = fixture.nativeElement as HTMLElement;
      host.style.display = 'block';
      host.style.width = `${width}px`;
      fixture.componentRef.setInput('leagueTnr', 1479345);
      render({ ...OPEN, status: 'played', score: '3 : 3' });
      for (let i = 0; i < 3; i++) { await fixture.whenStable(); await new Promise(r => setTimeout(r)); }
      fixture.detectChanges();

      const art = host.querySelector('article.fixture') as HTMLElement;
      expect(art.scrollWidth).toBeLessThanOrEqual(art.clientWidth);
      const box = art.getBoundingClientRect();
      // Farbpunkt des Gasts in seiner ersten Namenszeile, auf der Höhe des linken
      const mid = (x: Element) => { const r = x.getBoundingClientRect(); return (r.top + r.bottom) / 2; };
      const pb = host.querySelector('.pairings .pb-in')!, dot = pb.querySelector('.pb-sq')!;
      expect(mid(dot)).toBeLessThan(pb.querySelector('.elo')!.getBoundingClientRect().top);
      expect(dot.getBoundingClientRect().right).toBeCloseTo(pb.getBoundingClientRect().right, 0);
      const row2 = host.querySelectorAll('.pairings tbody tr')[1];
      const name = (cell: string) => { const n = Array.from(row2.querySelector(cell)!.childNodes).find(x => x.nodeType === 3 && x.textContent!.trim())!;
        const r = document.createRange(); r.selectNodeContents(n); return r.getClientRects()[0]; };
      const off = (dotSel: string, cell: string) => mid(row2.querySelector(dotSel)!) - name(cell).top;
      const first = name('.pb-in');
      expect(mid(row2.querySelector('.pb-sq')!)).toBeGreaterThan(first.top);
      expect(mid(row2.querySelector('.pb-sq')!)).toBeLessThan(first.bottom);
      // bei 328 px bricht links der lange Name schon hinter dem Punkt um
      if (width > 328) expect(Math.abs(off('.pb-sq', '.pb-in') - off('.pw .sq', '.pw'))).toBeLessThanOrEqual(1);
      const btns = Array.from(host.querySelectorAll<HTMLElement>('.pairings td.pg .icon-btn, .pairings td.pg button.more-btn'));
      expect(btns.length).toBe(4);
      for (const b of btns) {
        const r = b.getBoundingClientRect();
        expect(r.right).toBeLessThanOrEqual(box.right + 0.5);
        expect(r.left).toBeGreaterThanOrEqual(box.left - 0.5);
        expect(r.width).toBeGreaterThanOrEqual(44);
        expect(r.height).toBeGreaterThanOrEqual(44);
      }
    });
  }

  // d9-l-prognose-brettpaarung-handy-namen-umbruch: ohne Abzeichen keine unsichtbaren Platzhalter im Stapel (~147 → ~100 px)
  it('Brettpaarungen am Handy ohne Abzeichen: Zeile ≤ 110 px, Abzeichen-Baustein belegt keinen Platz', async () => {
    api.fixtureGames.and.resolveTo([
      { board: 1, white: 'Baumgartner, Armin', whiteElo: 1904, black: 'Köll, Hannes', blackElo: 1850, result: '1 - 0',
        forfeit: false, pgn: '1. e4 1-0', source: 'club', clubGameId: 10 },
      { board: 2, white: 'Mitteregger, Gottfried', whiteElo: 1826, black: 'Niedermayer, Anton', blackElo: 1987, result: '0 - 1',
        forfeit: false, pgn: '1. d4 0-1', source: 'club', clubGameId: 11 },
    ]);
    lineupsApi.clubGameMarkCounts.and.resolveTo({ '11': 1 });
    (fixture.componentInstance as unknown as { rookHub: string }).rookHub = 'https://rookhub.example';
    const host = fixture.nativeElement as HTMLElement;
    host.style.display = 'block';
    host.style.width = '390px';
    fixture.componentRef.setInput('leagueTnr', 1479345);
    render({ ...OPEN, status: 'played', score: '3 : 3' });
    for (let i = 0; i < 3; i++) { await fixture.whenStable(); await new Promise(r => setTimeout(r)); }
    fixture.detectChanges();
    const rows = host.querySelectorAll<HTMLElement>('.pairings tbody tr');
    const bare = rows[0].querySelector('lh-game-badges') as HTMLElement;
    expect(bare).not.toBeNull();
    expect(getComputedStyle(bare).display).toBe('none');
    expect(rows[0].getBoundingClientRect().height).toBeLessThanOrEqual(110);
    // mit einem Abzeichen: nur das echte steht im Stapel, der leere „!!"-Platz nicht
    const slot = rows[1].querySelector('.gb-slot') as HTMLElement;
    expect(getComputedStyle(slot).display).toBe('none');
    expect(rows[1].querySelector('.gb-mark')).not.toBeNull();
  });

  // d9-l-ergebnis-zeilenumbruch-gespielt: „1 : 0“ mit geschützten Leerzeichen und nowrap
  it('Gespielt-Zeile: Ergebnis bleibt zusammen („1 : 0“, kein Umbruch, Strich nicht am Zeilenanfang)', () => {
    const el = render({ ...OPEN, status: 'played', boards: [
      { ...OPEN.boards![0], actual: { n: 'Baumgartner, Armin', elo: 1904, rank: 1, score: '1', own: '0', vs: 'Köll, Hannes', vs_elo: null } },
    ] });
    const res = el.querySelector('.played .res') as HTMLElement;
    expect(res.textContent).toBe('1\u00a0:\u00a00');
    expect(getComputedStyle(res).whiteSpace).toBe('nowrap');
    expect(el.querySelector('.played')!.textContent).toContain('(1904)\u00a0– ');
  });

  it('Gespielt-Abgleich über den Rang des Servers: Titel im Namen stört nicht, „nicht besetzt“ zählt nicht', () => {
    const actual = (n: string, rank: number | null) => ({ n, elo: 1904, rank, score: '1', own: '0', vs: 'Köll, Hannes', vs_elo: null });
    const cand = OPEN.boards![0].cand.map((c, i) => (i ? c : { ...c, n: 'Baumgartner, Armin Mag.' }));
    const el = render({ ...OPEN, status: 'played', boards: [
      { ...OPEN.boards![0], cand, actual: actual('Baumgartner, Armin', 1), actual_p: 0.61 },
      { ...OPEN.boards![0], board: 2, cand, actual: actual('Sailer, Hannes', 4), actual_p: 0.03 },
      { ...OPEN.boards![0], board: 3, cand, actual: actual('nicht besetzt', null) },
    ] });
    const boards = Array.from(el.querySelectorAll('.board'));
    expect(boards.map(b => b.querySelectorAll('.hit').length)).toEqual([1, 0, 0]);
    expect(boards[0].querySelector('.cand.first .hit')?.textContent).toBe('gespielt');
    expect(boards.map(b => b.querySelector('.miss')?.textContent ?? null)).toEqual([null, jasmine.stringContaining('nicht unter den Vorschlägen'), null]);
  });

  it('Meldeliste: Spalte „Online“ nur, wenn jemand ein Konto hat', () => {
    const cols = (el: HTMLElement) => [el.querySelectorAll('.roster thead th').length, el.querySelectorAll('.roster tbody tr:first-child td').length];
    const withAcc = render(OPEN);
    expect(withAcc.querySelector('.roster thead')!.textContent).toContain('Online');
    expect(cols(withAcc)).toEqual([8, 8]);
    const without = render({ ...OPEN, roster: [{ ...OPEN.roster![0], acc: [] }] });
    expect(without.querySelector('.roster thead')!.textContent).not.toContain('Online');
    expect(without.querySelector('.acc-cell')).toBeNull();
    expect(cols(without)).toEqual([7, 7]);
  });

  it('gespielte Runde: erste Züge je Brett aus den Aufstellungen, „Züge eingeben" wo erlaubt (2026-10-08)', async () => {
    api.fixtureGames.and.resolveTo([
      { board: 1, white: 'Ackermann, Anna', whiteElo: 2040, black: 'Brunner, Bert', blackElo: 2100, result: '1 - 0', forfeit: false,
        pgn: null, source: null, clubGameId: null },
      { board: 2, white: 'Clauss, Carl', whiteElo: null, black: 'Dorn, Dora', blackElo: 1900, result: '0 - 1', forfeit: false,
        pgn: null, source: null, clubGameId: null },
    ]);
    lineupsApi.lineups.and.resolveTo({ tnr: 1479345, round: 1, date: null, canEdit: true, matches: [
      { matchNo: 4, home: 'Spg Kufstein/Wörgl', away: 'Schwaz', homePts: 3, awayPts: 3, own: true, boards: [
        { board: 1, homePlayer: 'Brunner, Bert', homeTitle: null, homeElo: 2100, awayPlayer: 'Ackermann, Anna', awayTitle: null, awayElo: 2040,
          homeColor: 's', result: '0 - 1', forfeit: 0, moves: 'd4 Nf6 c4', canEditMoves: false },
        { board: 2, homePlayer: 'Clauss, Carl', homeTitle: null, homeElo: null, awayPlayer: 'Dorn, Dora', awayTitle: null, awayElo: 1900,
          homeColor: 'w', result: '0 - 1', forfeit: 0, moves: null, canEditMoves: true },
      ] }] });
    fixture.componentRef.setInput('leagueTnr', 1479345);
    render({ ...OPEN, status: 'played', score: '3 : 3' });
    for (let i = 0; i < 3; i++) { await fixture.whenStable(); fixture.detectChanges(); }
    const el = fixture.nativeElement as HTMLElement;
    expect(lineupsApi.lineups).toHaveBeenCalledWith(1479345, 1);
    const rows = el.querySelectorAll('.pairings .moves-row');
    expect(rows.length).toBe(2);
    expect(rows[0].textContent).toContain('1.d4 Sf6 2.c4');
    expect(rows[0].querySelector('.bm-edit')).toBeNull();
    expect(rows[1].querySelector('.bm-edit')?.textContent).toContain('Züge eingeben');
  });

  it('0.724.0: an Brettern MIT Partie keine Zug-Zeile mit „Züge eingeben", alter Eintrag nur „ersetzt"', async () => {
    api.fixtureGames.and.resolveTo([
      { board: 1, white: 'Ackermann, Anna', whiteElo: 2040, black: 'Brunner, Bert', blackElo: 2100, result: '1 - 0', forfeit: false,
        pgn: '[White "Ackermann, Anna"]\n\n1. e4 e5 1-0', source: 'club', clubGameId: 168 },
      { board: 2, white: 'Clauss, Carl', whiteElo: null, black: 'Dorn, Dora', blackElo: 1900, result: '0 - 1', forfeit: false,
        pgn: null, source: null, clubGameId: null },
    ]);
    lineupsApi.lineups.and.resolveTo({ tnr: 1479345, round: 1, date: null, canEdit: true, matches: [
      { matchNo: 4, home: 'Spg Kufstein/Wörgl', away: 'Schwaz', homePts: 3, awayPts: 3, own: true, boards: [
        { board: 1, homePlayer: 'Brunner, Bert', homeTitle: null, homeElo: 2100, awayPlayer: 'Ackermann, Anna', awayTitle: null, awayElo: 2040,
          homeColor: 's', result: '0 - 1', forfeit: 0, moves: 'e4 e5', canEditMoves: false, canDeleteMoves: true,
          game: { source: 'club', clubGameId: 168, plies: 2, result: '1-0', white: 'Ackermann, Anna', black: 'Brunner, Bert',
            firstMoves: ['e4', 'e5'], canEdit: false } },
        { board: 2, homePlayer: 'Clauss, Carl', homeTitle: null, homeElo: null, awayPlayer: 'Dorn, Dora', awayTitle: null, awayElo: 1900,
          homeColor: 'w', result: '0 - 1', forfeit: 0, moves: null, canEditMoves: true },
      ] }] });
    fixture.componentRef.setInput('leagueTnr', 1479345);
    render({ ...OPEN, status: 'played', score: '3 : 3' });
    for (let i = 0; i < 3; i++) { await fixture.whenStable(); fixture.detectChanges(); }
    const el = fixture.nativeElement as HTMLElement;
    const rows = el.querySelectorAll('.pairings .moves-row');
    expect(rows.length).toBe(2);
    expect(rows[0].classList).toContain('replaced');
    expect(rows[0].querySelector('.bm-edit')).toBeNull();
    expect(rows[0].textContent).toContain('ersetzt durch die Partie');
    expect(rows[1].querySelector('.bm-edit')?.textContent).toContain('Züge eingeben');
  });

  it('über einen Teilen-Link keine Züge (keine Abfrage der Aufstellungen)', async () => {
    fixture.componentRef.setInput('leagueTnr', 1479345);
    render({ ...OPEN, status: 'played', score: '3 : 3' }, { token: 'abc' });
    await fixture.whenStable();
    expect(lineupsApi.lineups).not.toHaveBeenCalled();
  });

  it('offene Runde ohne zugeordnete Partie: keine Paarungen', async () => {
    fixture.componentRef.setInput('leagueTnr', 1479345);
    const el = render(OPEN);
    await fixture.whenStable();
    fixture.detectChanges();
    expect(el.querySelector('.pairings')).toBeNull();
  });

  // 0.739.0, Wunsch 2026-10-10: die laufende Runde aus den zugeordneten Vereinspartien
  it('offene Runde mit zugeordneten Partien: vorläufige Aufstellung mit Hinweis, leere Bretter „offen"', async () => {
    fixture.componentRef.setInput('leagueTnr', 1479345);
    api.fixtureGames.and.resolveTo([
      { board: 1, white: 'Kobold, Jonathan', whiteElo: 1935, black: 'Niedermayer, Anton', blackElo: 1987, result: '1 - 0', forfeit: false,
        pgn: '1. e4 1-0', source: 'club', clubGameId: 171, provisional: true },
      { board: 5, white: null, whiteElo: null, black: null, blackElo: null, result: '', forfeit: true, pgn: null, source: null, clubGameId: null },
    ]);
    const el = render(OPEN);
    await fixture.whenStable();
    fixture.detectChanges();
    expect(el.querySelector('.provisional-note')?.textContent).toContain('vorläufig');
    const rows = el.querySelectorAll('.pairings tbody tr');
    expect(rows[0].textContent).toContain('Kobold, Jonathan');
    expect(rows[0].textContent).toContain('Niedermayer, Anton');
    expect(el.querySelector('.pairings')!.textContent).toContain('offen');
  });

  // 1.020.4 (gemeldet 25.11.): chess-results hat die Bretter besetzt, aber noch kein Ergebnis — weder gespielt noch vorläufig.
  // Die zugeordneten Vereinspartien müssen trotzdem erscheinen.
  it('offene Runde, Bretter besetzt ohne Ergebnis, mit Vereinspartien: Paarungen werden gezeigt', async () => {
    fixture.componentRef.setInput('leagueTnr', 1404438);
    api.fixtureGames.and.resolveTo([
      { board: 6, white: 'Fuchs, Georg', whiteElo: 2144, black: 'Ivanisevic, Ivan', blackElo: 2493, result: '', forfeit: false,
        pgn: '1. e4 *', source: 'club', clubGameId: 264, provisional: false },
    ]);
    const el = render(OPEN);
    await fixture.whenStable();
    fixture.detectChanges();
    expect(el.querySelector('.pairings tbody tr')?.textContent).toContain('Fuchs, Georg');
    expect(el.querySelector('.provisional-note')?.textContent).toContain('Ergebnisse folgen');
  });

  // 0.838.2, Wunsch 2026-10-25: „seh ich die Paarungen von Runde 3 nicht im shared link" — die vorläufige Aufstellung
  // einer offenen Runde kommt auch über den Teilen-Link (Server anonymisiert die eigene Seite), ohne Analyse-Wege.
  it('offene Runde über den Teilen-Link: vorläufige Aufstellung wird geladen und gezeigt', async () => {
    api.fixtureGames.and.resolveTo([
      { board: 1, white: 'Kobold, Jonathan', whiteElo: 1935, black: 'Schwaz', blackElo: null, result: '1 - 0', forfeit: false,
        pgn: '1. e4 1-0', source: 'club', clubGameId: 171, provisional: true },
    ]);
    // RookHub-Adresse VOR dem ersten Rendern (OnPush: ein nacktes Feld markiert die Ansicht nicht)
    (fixture.componentInstance as { rookHub: string | null }).rookHub = 'https://rookhub.example';
    const el = render(OPEN, { token: 'TOK' });
    await fixture.whenStable();
    fixture.detectChanges();
    expect(api.fixtureGames).toHaveBeenCalledWith(null, 1, 'Schwaz', 'TOK');
    expect(el.querySelector('.provisional-note')?.textContent).toContain('hochgeladenen Partien');
    expect(el.querySelector('.pairings tbody tr')?.textContent).toContain('Kobold, Jonathan');
    expect(lineupsApi.lineups).not.toHaveBeenCalled();
    expect(lineupsApi.clubGameMarkCounts).not.toHaveBeenCalled();   // Marker nur angemeldet
    // 0.838.3: „Analyse" auch über den Link — RookHubs Partieseite über den Link, ohne Einmal-Code
    const handoff = TestBed.inject(HandoffService) as jasmine.SpyObj<HandoffService>;
    (el.querySelector('.pairings .icon-btn') as HTMLButtonElement).click();
    expect(handoff.jumpToRookHub).toHaveBeenCalledWith('s/TOK/club-games/171');
  });

  // UI-Sweep 2026-10-10 (l-fixture-head, l-names-mobile)
  it('Kopf: Paarung zuerst, dann Runde · Datum, das Spiellokal vollständig in eigener Zeile; Kandidaten mit Elo · Partien', () => {
    const el = render(OPEN);
    const art = el.querySelector('article.fixture')!;
    const kids = Array.from(art.children).slice(0, 3);
    expect(kids.map(k => k.className)).toEqual(['match', 'when', 'venue']);
    expect(art.querySelector('.when')?.textContent?.trim()).toBe('Runde 1 · Sa 03.10.2026');
    expect(art.querySelector('.venue')?.textContent).toContain('Kursaal, 6323 Bad Häring');
    expect(art.querySelector('.venue svg')?.getAttribute('aria-hidden')).toBe('true');
    expect(art.querySelector('.venue')?.textContent?.trim()).toBe('Kursaal, 6323 Bad Häring');   // kein Emoji davor
    expect(art.querySelector('.when')?.textContent).not.toContain('Kursaal');
    const metas = Array.from(el.querySelectorAll('.board')[0].querySelectorAll('.cand .meta')).map(m => m.textContent?.trim());
    expect(metas).toEqual(['2112 · 12 Partien', '2238']);           // ohne Elo und Partien keine Zeile nur mit „–“
    expect(Array.from(el.querySelectorAll('.board')[0].querySelectorAll('.cand .elo')).map(m => m.textContent?.trim())).toEqual(['2112', '2238', '–']);
    expect(fixture.componentInstance.candMeta({ n: 'X', elo: null, rb: 1, p: 0.4, fide: null, g: 12 })).toBe('12 Partien');
    expect(fixture.componentInstance.candMeta({ n: 'X', elo: 2302, rb: 1, p: 0.4, fide: null, g: 1259 })).toBe('2302 · 1.259 Partien');
    render({ ...OPEN, venue: null as unknown as string });
    expect(el.querySelector('.venue')).toBeNull();
  });

  it('zeigt je Brett die Kandidaten, den ersten hervorgehoben, Balken nach Prozent', () => {
    const el = render(OPEN);
    expect(el.querySelector('.match')?.textContent).toContain('Schwaz');
    expect(el.querySelector('.match')?.textContent).toContain('Spg Kufstein/Wörgl');
    const boards = el.querySelectorAll('.board');
    expect(boards.length).toBe(2);
    const first = boards[0].querySelector('.cand.first')!;
    expect(first.textContent).toContain('Polterauer, Chiara');
    expect(first.querySelector('.pct')?.textContent?.trim()).toBe('70\u00a0%');   // d8: geschütztes Leerzeichen
    expect((first.querySelector('.bar i') as HTMLElement).style.width).toBe('70%');
    expect(boards[0].querySelector('.sq.s')).not.toBeNull();
    expect(boards[1].querySelector('.sq.w')).not.toBeNull();
    // z1-l-farbquadrat: die Farbe wird einmal über den Brettern erklärt (am Handy gibt es keinen Tooltip)
    expect(el.querySelector('.sq-legend')?.textContent).toContain('Gegner hat Weiß');
    expect(el.querySelector('.sq-legend')?.textContent).toContain('Gegner hat Schwarz');
    // d16-l-farblegende-umbruch-im-eintrag: je Eintrag ein eigenes Kind, den Trennpunkt setzt .rh-dots
    const legend = el.querySelector('.sq-legend')!;
    expect(legend.classList).toContain('rh-dots');
    expect(Array.from(legend.children).map(k => [k.tagName, k.querySelectorAll('.sq.mini').length, k.textContent!.trim()]))
      .toEqual([['SPAN', 1, 'Gegner hat Weiß'], ['SPAN', 1, 'Gegner hat Schwarz']]);
    expect(legend.textContent).not.toContain('·');
    // ohne FIDE-ID kein Knopf zur Spielerkarte
    expect(boards[0].querySelectorAll('button.pl').length).toBe(2);
    // der Erklärtext steht hinter dem (i) „Prognose" (0.650.0)
    expect(el.querySelector('.note')).toBeNull();
    (el.querySelector('button[aria-label="Wie die Prognose zustande kommt"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.querySelector('.info-panel .note')?.textContent).toContain('5,2 von 2');
    expect(el.querySelector('.info-panel')!.textContent).not.toContain('In Klammer');
    // Partien im Bestand in Klammer hinter dem Namen (0.649.0); ohne Partien nichts
    expect(first.querySelector('.name .g')?.textContent?.trim()).toBe('(12)');
    expect(boards[0].querySelectorAll('.name .g').length).toBe(1);
    // b1-l-partienzahl-format: mit Tausenderpunkt wie „3.115 Partien“ am Handy
    expect(fixture.componentInstance.thousands(3115)).toBe('3.115');
    expect(first.querySelector('.name .g')?.getAttribute('title')).toBe('12 Partien im Bestand');
  });

  // d6-l-partien-tausendertrenner: „Alle Gemeldeten" zeigte die Partienzahl roh (3115), die Bretter darüber „3.115".
  it('Meldeliste: Partienzahl mit Tausenderpunkt wie an den Brettern, ohne Partien „–"', () => {
    const el = render({ ...OPEN, roster: [
      { ...OPEN.roster![0], g: 3115 },
      { rb: 3, n: 'Tabernig, Bernhard', elo: null, p: 0.05, prev: '', cur: '', fide: null, g: 0, acc: [] }] });
    const rows = Array.from(el.querySelectorAll('details.roster tbody tr'));
    expect(rows.length).toBe(2);
    const games = (tr: Element) => tr.querySelectorAll('td')[4].textContent!.trim();
    expect(games(rows[0])).toBe('3.115');
    expect(games(rows[1])).toBe('–');
  });

  it('0.730.0: Spieler ohne FIDE-ID öffnen die Karte über ihren n-Schlüssel (Meldeliste und Kandidat)', async () => {
    api.card.and.resolveTo({ fide: '', key: 'n-0123456789abcd', name: 'Tabernig, Bernhard', n: 0, accounts: [] } as never);
    const el = render({ ...OPEN,
      boards: [{ ...OPEN.boards![0], cand: [{ n: 'Tabernig, Bernhard', elo: null, rb: 3, p: 0.4, fide: null, key: 'n-0123456789abcd' }] }],
      roster: [{ rb: 3, n: 'Tabernig, Bernhard', elo: null, p: 0.4, prev: '', cur: '', fide: null, key: 'n-0123456789abcd', g: 0,
        acc: [{ site: 'chess.com', user: 'tabi', url: 'https://www.chess.com/member/tabi', conf: 'wahrscheinlich' }] }] });
    expect(el.querySelector('.board button.pl')?.textContent?.trim()).toBe('Tabernig, Bernhard');
    const rosterButton = [...el.querySelectorAll('button.pl')].find(b => !b.closest('.board')) as HTMLButtonElement;
    rosterButton.click();
    await fixture.whenStable();
    expect(api.card).toHaveBeenCalledWith('n-0123456789abcd', null);
  });

  it('zwei (i) am Anfang: Partien der Begegnung und Prognose mit Treffern je Runde, Liga, gesamt (0.650.0)', async () => {
    fixture.componentRef.setInput('sources', {
      board: [{ key: 'Lumbra', label: 'Lumbras GigaBase', games: 900 }], boardTotal: 900, online: [], onlineTotal: 300, countedAt: '',
      opponent: { players: 8, board: { Lumbra: 120 }, boardTotal: 120, online: { lichess: { games: 1500, accounts: 2 } }, onlineTotal: 1500, onlineAccounts: 2 },
    });
    let el = render(OPEN);
    await fixture.whenStable();
    fixture.detectChanges();
    const lines = Array.from(el.querySelectorAll('.info-line')).map(x => x.textContent!.replace(/\s+/g, ' ').trim());
    expect(lines[0]).toContain('Partien Spg Kufstein/Wörgl: 1.620');
    expect(lines[1]).toBe('Prognose (Top 3: 73 %)i');                                    // 0.659.4: Top 3 statt „% korrekt"
    expect(el.querySelector('lh-game-sources')).toBeNull();                                  // Tabelle erst hinter dem (i)
    (el.querySelector('button[aria-label="Partien je Quelle"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.querySelector('.info-panel lh-game-sources')).not.toBeNull();
    (el.querySelector('button[aria-label="Wie die Prognose zustande kommt"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.querySelector('lh-game-sources')).toBeNull();                                  // immer nur ein (i) offen
    const rows = Array.from(el.querySelectorAll('.stats-tbl:not(.cal-tbl) tbody tr'))
      .map(r => Array.from(r.children).map(c => c.textContent!.replace(/\s+/g, ' ').trim()).join(' '));
    expect(rows).toContain('Runde 1 3 27 %erw. 30 % 59 %erw. 55 % 68 %erw. 70 %');
    expect(rows.find(r => r.startsWith('Landesliga'))).toBe('LandesligaR1 31 % · R2 50 % 3 38 %erw. 30 % 63 %erw. 54 % 75 %erw. 71 %');
    expect(rows[rows.length - 1]).toBe('Gesamt 4 33 %erw. 30 % 60 %erw. 55 % 73 %erw. 70 %');
    // Kalibrierung: angesagt gegen eingetroffen je Stufe, leere Stufen fallen weg, mittlere Abweichung nach Fällen gewichtet
    const cal = Array.from(el.querySelectorAll('.cal-tbl tbody tr'))
      .map(r => Array.from(r.children).map(c => c.textContent!.trim()).join(' '));
    expect(cal).toEqual(['0–10 % 100 5 % 6 %', '50–60 % 20 55 % 50 %', '80–90 % 10 85 % 90 %']);
    // nach angesagter Wahrscheinlichkeit gewichtet: (1·5000 + 5·11000 + 5·8500) / 24500 = 4,2 Prozentpunkte
    expect(el.querySelector('.cal-h')?.textContent).toContain('Im Schnitt liegen angesagt und eingetroffen 4,2 Prozentpunkte');
    expect(el.querySelector('.cal-h')?.textContent).toContain('gab die Prognose im Schnitt 21\xa0%; Raten über die Meldeliste gäbe 6\xa0%');
    for (const n of Array.from(el.querySelectorAll('.info-panel .note'))) expect(n.textContent).not.toMatch(/\d\s*[ \n]%/);
    expect(el.querySelector('.stats-tbl tr.mine')?.textContent).toContain('Landesliga');   // eigene Liga hervorgehoben
    expect(api.forecastStats).toHaveBeenCalledOnceWith(null);
    // gespielt: diese Begegnung mit ihren Treffern
    el = render({ ...OPEN, status: 'played', eval: { top1: 3, top2: 5, top3: 6, of: 8 } });
    fixture.componentInstance.openInfo.set('forecast');                                   // (i) ist schon offen bzw. bleibt offen
    fixture.detectChanges();
    expect(el.querySelector('.info-panel')!.textContent).toContain('an 3 von 8 Brettern genau der erste Vorschlag');
  });

  // d8-l-prognose-info-zahlen-ohne-tausenderpunkt: „Fälle“ über 999 mit Tausenderpunkt wie die übrigen Zahlen
  it('Kalibrierung: Fälle mit Tausenderpunkt', async () => {
    api.forecastStats.and.resolveTo({
      season: '2026/27', total: { fixtures: 4, top1: 10, top2: 18, top3: 22, of: 30 }, rounds: [], leagues: [],
      calibration: [{ from: 30, n: 3258, p: 3258 * 350, hits: 1140 }],
    } as never);
    const el = render(OPEN);
    await fixture.whenStable();
    (el.querySelector('button[aria-label="Wie die Prognose zustande kommt"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.querySelector('.cal-tbl tbody tr td.num')?.textContent?.trim()).toBe('3.258');
  });

  it('über den Teilen-Link holt die Statistik über den Link', async () => {
    render(OPEN, { token: 'TOK' });
    await fixture.whenStable();
    expect(api.forecastStats).toHaveBeenCalledWith('TOK');
  });

  it('spätere Runde: vorläufige Prognose mit Hinweis und Brettern (2026-10-06)', () => {
    const el = render({ ...OPEN, provisional: true, unlock_after: 3 });
    expect(el.querySelector('.note.provisional')?.textContent).toContain('sobald Runde 3 gespielt ist');
    expect(el.querySelectorAll('.board').length).toBe(2);
  });

  it('gesperrte Runde nennt, wann die Prognose kommt, und zeigt keine Bretter', () => {
    const el = render({ opp: 'Wörgl', home: false, status: 'locked', unlock_after: 3 });
    expect(el.querySelector('.note')?.textContent).toContain('sobald Runde 3 gespielt ist');
    expect(el.querySelector('.boards')).toBeNull();
    expect(el.textContent).not.toContain('WhatsApp');
  });

  it('spielfrei und fehlende Daten', () => {
    expect(render({ bye: true }).textContent).toContain('Schwaz ist spielfrei.');
    expect(render(undefined).textContent).toContain('keine Daten');
  });

  it('„Link teilen" nur im Admin-Bereich, nicht auf einem geteilten Link', () => {
    expect(render(OPEN, { tnr: 42 }).textContent).toContain('Link teilen');
    expect(render(OPEN, { tnr: null }).textContent).not.toContain('Link teilen');
    expect(render(OPEN, { tnr: 42, token: 'abc' }).textContent).not.toContain('Link teilen');
  });

  it('WhatsApp-Text: am PC in die Zwischenablage und darunter zum Markieren', async () => {
    spyOn(window, 'matchMedia').and.returnValue({ matches: false } as MediaQueryList);
    const write = jasmine.createSpy('writeText').and.resolveTo();
    spyOnProperty(navigator, 'clipboard', 'get').and.returnValue({ writeText: write } as unknown as Clipboard);
    render(OPEN);
    await fixture.componentInstance.shareWhatsApp();
    fixture.detectChanges();
    const text = write.calls.mostRecent().args[0] as string;
    expect(text).toContain('*Landesliga R1');
    expect(text).toContain('Polterauer');
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.share-text')?.textContent).toBe(text);
    expect(el.querySelector('.share-out a')?.getAttribute('href')).toContain('https://wa.me/?text=');
  });

  it('Teilen-Link: legt ihn an, zeigt Adresse und Ablauf, Widerruf ersetzt die Anzeige', async () => {
    api.createShare.and.resolveTo({ token: 'TOKEN123', expires: '2026-10-10' });
    api.deleteShare.and.resolveTo({});
    render(OPEN, { tnr: 42 });
    await fixture.componentInstance.shareLink();
    fixture.detectChanges();
    expect(api.createShare).toHaveBeenCalledWith(42, 1, 'Schwaz');
    const el = fixture.nativeElement as HTMLElement;
    expect((el.querySelector('.linkrow input') as HTMLInputElement).value).toBe(`${location.origin}/s/TOKEN123`);
    expect(el.textContent).toContain('läuft am 10.10.2026 ab');
    await fixture.componentInstance.revoke();
    fixture.detectChanges();
    expect(api.deleteShare).toHaveBeenCalledWith('TOKEN123', 1);
    expect(el.textContent).toContain('Link widerrufen');
    expect(el.querySelector('.linkrow')).toBeNull();
  });

  it('Teilen-Link: während der Anfrage gesperrt, ein Doppeltipp legt nur EINEN Link an (G1-006)', async () => {
    let answer!: (r: { token: string; expires: string }) => void;
    api.createShare.and.returnValue(new Promise(r => { answer = r; }));
    render(OPEN, { tnr: 42 });
    const el = fixture.nativeElement as HTMLElement;
    const button = Array.from(el.querySelectorAll<HTMLButtonElement>('.share button')).find(b => b.textContent?.trim() === 'Link teilen')!;
    button.click();
    const second = fixture.componentInstance.shareLink();   // vor dem nächsten Zeichnen: der Knopf ist noch nicht gesperrt
    fixture.detectChanges();
    expect(button.disabled).toBeTrue();
    expect(button.getAttribute('aria-busy')).toBe('true');
    expect(api.createShare).toHaveBeenCalledTimes(1);

    answer({ token: 'TOKEN123', expires: '2026-10-10' });
    await second;
    await fixture.whenStable();
    fixture.detectChanges();
    expect(button.disabled).toBeFalse();
    expect(button.hasAttribute('aria-busy')).toBeFalse();
    expect(el.querySelector('.linkrow')).not.toBeNull();
  });

  for (const [input, value] of [['team', 'Absam'], ['round', 2], ['tnr', 43]] as const) {
    it(`Teilen-Link: Wechsel (${input}) während der Anfrage — die späte Antwort der alten Begegnung erscheint nicht (K40)`, async () => {
      const answers: ((r: { token: string; expires: string }) => void)[] = [];
      api.createShare.and.callFake(() => new Promise(r => { answers.push(r); }));
      render(OPEN, { tnr: 42 });
      const c = fixture.componentInstance;
      const old = c.shareLink();
      fixture.componentRef.setInput(input, value);
      fixture.detectChanges();
      expect(c.sharing()).withContext('Knopf der neuen Begegnung ist frei').toBeFalse();
      const next = c.shareLink();

      answers[0]({ token: 'ALT', expires: '2026-10-10' });
      await old;
      expect(c.shareOut()?.kind).toBe('info');
      expect(c.sharing()).withContext('die neue Anfrage läuft noch').toBeTrue();

      answers[1]({ token: 'NEU', expires: '2026-10-11' });
      await next;
      expect(c.shareOut()?.token).toBe('NEU');
      expect(c.sharing()).toBeFalse();
    });
  }

  it('Teilen-Link: späte Absage der alten Begegnung erscheint nicht unter der neuen (K40)', async () => {
    let fail!: (e: unknown) => void;
    api.createShare.and.returnValue(new Promise((_, no) => { fail = no; }));
    render(OPEN, { tnr: 42 });
    const old = fixture.componentInstance.shareLink();
    fixture.componentRef.setInput('team', 'Absam');
    fixture.detectChanges();
    fail({ error: { message: 'Runde ist gesperrt' } });
    await old;
    expect(fixture.componentInstance.shareOut()).toBeNull();
  });

  describe('Widerruf eines Teilen-Links', () => {
    /** Link zu Schwaz angelegt, Widerruf unterwegs. */
    async function revoking() {
      let done!: () => void, fail!: () => void;
      api.createShare.and.resolveTo({ token: 'ALT', expires: '2026-10-10' });
      api.deleteShare.and.returnValue(new Promise((yes, no) => { done = () => yes({}); fail = () => no(new Error('500')); }));
      render(OPEN, { tnr: 42 });
      const c = fixture.componentInstance;
      await c.shareLink();
      return { c, revoked: c.revoke(), done, fail, failures: TestBed.inject(ShareRevokeFailures) };
    }
    async function otherFixtureWithLink(c: FixtureViewComponent) {
      fixture.componentRef.setInput('team', 'Absam');
      fixture.detectChanges();
      api.createShare.and.resolveTo({ token: 'NEU', expires: '2026-10-11' });
      await c.shareLink();
    }

    it('scheitert er, bleibt der Link mit der Meldung stehen und lässt sich noch einmal widerrufen', async () => {
      const { c, revoked, fail, failures } = await revoking();
      fail(); await revoked; fixture.detectChanges();
      const el = fixture.nativeElement as HTMLElement;
      expect(el.querySelector('.share-out .err')?.textContent).toContain('Der Link gilt weiter');
      expect(c.shareOut()?.token).toBe('ALT');
      expect(failures.shown()).withContext('steht schon im Kasten').toEqual([]);
      const button = Array.from(el.querySelectorAll<HTMLButtonElement>('.share-out button')).find(b => b.textContent?.trim() === 'Link widerrufen')!;
      expect(button.disabled).toBeFalse();
      fixture.componentRef.setInput('team', 'Absam'); fixture.detectChanges();
      expect(failures.shown().map(f => f.token)).withContext('Kasten weg, Hinweis in der Hülle').toEqual(['ALT']);
    });

    it('während der Anfrage gesperrt, ein Doppelklick fragt nur einmal', async () => {
      const { c, revoked, done } = await revoking();
      fixture.detectChanges();
      const button = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('.share-out button')).find(b => b.textContent?.trim() === 'Link widerrufen')!;
      expect([button.disabled, button.getAttribute('aria-busy')]).toEqual([true, 'true']);
      await c.revoke();
      expect(api.deleteShare).toHaveBeenCalledTimes(1);
      done(); await revoked;
      expect(c.shareOut()?.kind).toBe('info');
    });

    it('schon widerrufen (404, und es gibt ihn nicht mehr): gilt als erledigt', async () => {
      api.createShare.and.resolveTo({ token: 'ALT', expires: '2026-10-10' });
      api.deleteShare.and.rejectWith({ status: 404 });
      api.shareTarget.and.rejectWith({ status: 404 });
      render(OPEN, { tnr: 42 });
      const c = fixture.componentInstance;
      await c.shareLink(); await c.revoke();
      expect(c.shareOut()?.text).toContain('Link widerrufen');
    });

    it('Erfolg nach einem Wechsel lässt den Kasten der neuen Begegnung in Ruhe', async () => {
      const { c, revoked, done, failures } = await revoking();
      await otherFixtureWithLink(c);
      done(); await revoked;
      expect([c.shareOut()?.kind, c.shareOut()?.token]).toEqual(['link', 'NEU']);
      expect(failures.shown()).toEqual([]);
    });

    it('scheitert er nach einem Wechsel, nennt die Meldung die alte Begegnung, der neue Kasten bleibt', async () => {
      const { c, revoked, fail, failures } = await revoking();
      await otherFixtureWithLink(c);
      fail(); await revoked;
      expect(c.shareOut()?.token).toBe('NEU');
      expect(failures.shown().map(f => [f.token, f.name])).toEqual([['ALT', 'Schwaz – Kufstein/Wörgl (Landesliga, Runde 1)']]);
    });

    it('auch wenn die Seite schon verlassen ist', async () => {
      const { revoked, fail, failures } = await revoking();
      fixture.destroy();
      fail(); await revoked;
      expect(failures.shown().length).toBe(1);
    });
  });

  it('Teilen-Link: nach einer Absage ist der Knopf wieder frei', async () => {
    api.createShare.and.rejectWith({ error: { message: 'Runde ist gesperrt' } });
    render(OPEN, { tnr: 42 });
    await fixture.componentInstance.shareLink();
    expect(fixture.componentInstance.sharing()).toBeFalse();
  });

  it('Wechsel auf eine andere Begegnung räumt den Teilen-Kasten weg', async () => {
    api.createShare.and.resolveTo({ token: 'TOKEN123', expires: '2026-10-10' });
    render(OPEN, { tnr: 42 });
    await fixture.componentInstance.shareLink();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.linkrow')).not.toBeNull();
    fixture.componentRef.setInput('team', 'Absam');     // der Link gehört zu Schwaz, nicht zu Absam
    fixture.detectChanges();
    expect(el.querySelector('.share-out')).toBeNull();
  });

  // 0.967.0, Wunsch 2026-11-14: „neben den Partien einen Eintrag für Summary — nur sichtbar, wenn eine vorhanden ist"
  describe('⋮ „Zusammenfassung"', () => {
    const game = { board: 1, white: 'Hess, Max', whiteElo: 2040, black: 'Binder, Moriz', blackElo: 2100, result: '½ - ½', forfeit: false,
      pgn: '1. e4 e5 1/2-1/2', source: 'club' as const, clubGameId: 10 };

    async function menuItems(pairing: object, opts: { token?: string; rookHub?: string | null } = {}): Promise<string[]> {
      document.querySelectorAll('.cdk-overlay-container').forEach(o => o.replaceChildren());
      api.fixtureGames.and.resolveTo([pairing as never]);
      fixture = TestBed.createComponent(FixtureViewComponent);
      // RookHub-Adresse VOR dem ersten Rendern (OnPush: ein nacktes Feld markiert die Ansicht nicht)
      (fixture.componentInstance as { rookHub: string | null }).rookHub = opts.rookHub === undefined ? 'https://rookhub.example' : opts.rookHub;
      fixture.componentRef.setInput('leagueTnr', 42);
      const el = render({ ...OPEN, status: 'played' }, { token: opts.token ?? null });
      await fixture.whenStable();
      fixture.detectChanges();
      (el.querySelector('.pg .more-btn') as HTMLButtonElement).click();
      fixture.detectChanges();
      return Array.from(document.querySelectorAll('.mat-mdc-menu-item')).map(i => i.textContent?.trim() ?? '');
    }

    it('nur mit fertiger Zusammenfassung; angemeldet führt er auf RookHubs club-games/{id}/summary', async () => {
      expect(await menuItems(game)).withContext('ohne Kennzeichen').toEqual(['Nachspielen']);
      expect(await menuItems({ ...game, hasSummary: false })).withContext('hasSummary false').toEqual(['Nachspielen']);
      expect(await menuItems({ ...game, hasSummary: true })).toEqual(['Nachspielen', 'Zusammenfassung']);
      (document.querySelector('.game-summary') as HTMLButtonElement).click();
      const handoff = TestBed.inject(HandoffService) as jasmine.SpyObj<HandoffService>;
      expect(handoff.jumpToRookHub).toHaveBeenCalledOnceWith('club-games/10/summary');
    });

    it('über den Teilen-Link: derselbe Eintrag, Ziel s/{token}/club-games/{id}/summary (ohne Anmeldung)', async () => {
      expect(await menuItems({ ...game, hasSummary: true }, { token: 'TOK' })).toEqual(['Nachspielen', 'Zusammenfassung']);
      (document.querySelector('.game-summary') as HTMLButtonElement).click();
      const handoff = TestBed.inject(HandoffService) as jasmine.SpyObj<HandoffService>;
      expect(handoff.jumpToRookHub).toHaveBeenCalledOnceWith('s/TOK/club-games/10/summary');
    });

    it('nicht ohne Vereinspartie und nicht ohne bekannte RookHub-Adresse', async () => {
      expect(await menuItems({ ...game, source: 'profile', clubGameId: null, hasSummary: true })).toEqual(['Nachspielen']);
      expect(await menuItems({ ...game, hasSummary: true }, { rookHub: null })).toEqual(['Nachspielen']);
    });
  });

  it('„Partie teilen" nur angemeldet mit Liga-Leserecht und nie auf einem Teilen-Link', async () => {
    const pairing = { board: 1, white: 'A', whiteElo: null, black: 'B', blackElo: null, result: '1 - 0', forfeit: false, pgn: '1.e4 *', source: 'profile' as const, clubGameId: null };
    api.fixtureGames.and.resolveTo([pairing]);
    const auth = TestBed.inject(AuthService) as unknown as { has: (p: string) => boolean };
    fixture.componentRef.setInput('leagueTnr', 42);
    const played: Fixture = { ...OPEN, status: 'played' };
    render(played);
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.componentInstance.canShareGame()).withContext('ohne Recht').toBeFalse();

    fixture = TestBed.createComponent(FixtureViewComponent);
    auth.has = p => p === 'league.view';
    fixture.componentRef.setInput('leagueTnr', 42);
    render(played);
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.componentInstance.canShareGame()).toBeTrue();
    ((fixture.nativeElement as HTMLElement).querySelector('.more-btn') as HTMLElement).click();
    fixture.detectChanges();
    await fixture.whenStable();
    expect(document.querySelector('.share-game')?.textContent).toContain('Partie teilen');

    const viaLink = TestBed.createComponent(FixtureViewComponent);
    fixture = viaLink;
    fixture.componentRef.setInput('leagueTnr', 42);
    render(played, { token: 'TOK' });
    expect(viaLink.componentInstance.canShareGame()).withContext('auf einem Teilen-Link').toBeFalse();
  });

  it('Teilen-Link: Absage des Servers steht als Fehler da', async () => {
    api.createShare.and.rejectWith({ error: { message: 'Runde ist gesperrt' } });
    render(OPEN, { tnr: 42 });
    await fixture.componentInstance.shareLink();
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelector('.share-out .err')?.textContent).toContain('Runde ist gesperrt');
  });

  describe('Umschalter „Gegner | Eigene Aufstellung" (Wunsch 2026-11-09)', () => {
    const OWN: Fixture = { ...OPEN, opp: 'Schwaz', home: false, hit: 4.1, boards: [
      { board: 1, opp_color: 'w', other: 0, cand: [{ n: 'Eigen, Erste', elo: 2000, rb: 1, p: 0.8, fide: '901' }] },
    ], roster: [{ rb: 1, n: 'Eigen, Erste', elo: 2000, p: 0.8, prev: '', cur: '', fide: '901', g: 0, acc: [] }] };
    const allow = () => { (TestBed.inject(AuthService) as unknown as { has: (p: string) => boolean }).has = p => p === 'league.view'; };
    function renderSide(e: Fixture, own: Fixture | undefined, side: 'opp' | 'own' = 'own'): HTMLElement {
      fixture.componentRef.setInput('leagueTnr', 1479345);
      fixture.componentRef.setInput('ownFixture', own);
      fixture.componentRef.setInput('side', side);
      return render(e, { tnr: 1479345 });
    }
    const sw = (el: HTMLElement) => el.querySelector('.forecast-side');

    it('Standard „Gegner": Bretter des Gegners, Knopf meldet die Wahl, Text bleibt', () => {
      allow();
      const el = renderSide(OPEN, OWN, 'opp');
      expect(sw(el)!.querySelector('.side-opp')!.getAttribute('aria-pressed')).toBe('true');
      expect(el.querySelector('.boards')!.textContent).toContain('Polterauer');
      expect(el.querySelector('.sq-legend')!.textContent).toContain('Gegner hat Weiß');
      const seen: string[] = [];
      fixture.componentInstance.sideChange.subscribe(s => seen.push(s));
      (el.querySelector('.side-own') as HTMLButtonElement).click();
      expect(seen).toEqual(['own']);
    });

    it('ohne Anmeldung (kein league.view) kein Umschalter, auch nicht bei gesetztem side', () => {
      const el = renderSide(OPEN, OWN);
      expect(sw(el)).toBeNull();
      expect(el.querySelector('.boards')!.textContent).toContain('Polterauer');
    });

    it('auf dem Teilen-Link kein Umschalter und immer die Gegner-Bretter', () => {
      allow();
      fixture.componentRef.setInput('leagueTnr', null);
      fixture.componentRef.setInput('ownFixture', OWN);
      fixture.componentRef.setInput('side', 'own');
      const el = render(OPEN, { token: 'abc' });
      expect(sw(el)).toBeNull();
      expect(el.querySelector('.boards')!.textContent).toContain('Polterauer');
    });

    it('eigene Sicht: Bretter der eigenen Mannschaft, passende Texte, ohne WhatsApp und Link teilen', () => {
      allow();
      const el = renderSide(OPEN, OWN);
      expect(el.querySelector('.side-own')!.getAttribute('aria-pressed')).toBe('true');
      const boards = el.querySelector('.boards')!.textContent!;
      expect(boards).toContain('Eigen, Erste');
      expect(boards).not.toContain('Polterauer');
      expect(el.querySelector('.sq-legend')!.textContent).toContain('Eigene Mannschaft hat Weiß');
      expect(el.querySelector('.board .sq')!.getAttribute('aria-label')).toBe('Eigene Mannschaft hat Weiß');
      expect(el.querySelector('.roster summary')!.textContent).toContain('Schwaz');
      expect(el.querySelector('.share')).toBeNull();
      // Kopf bleibt die Begegnung, aus Sicht der gewählten Mannschaft
      expect(el.querySelector('.match .me')!.textContent).toContain('Schwaz');
      fixture.componentInstance.toggleInfo('forecast');
      fixture.detectChanges();
      const info = el.querySelector('.info-panel')!.textContent!;
      expect(info).toContain('Prognose für Schwaz: pro Brett die drei wahrscheinlichsten eigenen Spieler');
      expect(info).not.toContain('Spg Kufstein');
      expect(info).toContain('Farbe der eigenen Mannschaft');
    });

    it('gespielte Runde: Paarungen bleiben oben (mit Partie teilen fürs gewählte Team), darunter die eigene Prognose mit „Gespielt"', async () => {
      allow();
      api.fixtureGames.and.resolveTo([{ board: 1, white: 'Hess, Max', whiteElo: 2040, black: 'Binder, Moriz', blackElo: 2100, result: '1 - 0', forfeit: false,
        pgn: '1. e4 e5 1-0', source: 'club', clubGameId: 10, canEdit: false }]);
      const own: Fixture = { ...OWN, status: 'played', score: '3 : 3', boards: [{ ...OWN.boards![0],
        actual: { n: 'Eigen, Erste', elo: 2000, rank: 1, score: '1', own: '0', vs: 'Hess, Max', vs_elo: 2040 } }] };
      const el = renderSide({ ...OPEN, status: 'played', score: '3 : 3' }, own);
      await fixture.whenStable();
      fixture.detectChanges();
      expect(el.querySelector('.pairings')!.textContent).toContain('Binder, Moriz');
      expect(el.querySelector('.boards .played')!.textContent).toContain('Eigen, Erste');
      expect(api.fixtureGames).toHaveBeenCalledWith(1479345, 1, 'Schwaz', null);
    });

    it('vorläufige Runde: eigene Sicht nimmt den Hinweis der eigenen Prognose', () => {
      allow();
      const el = renderSide({ ...OPEN, provisional: true, unlock_after: 2 }, { ...OWN, provisional: true, unlock_after: 2 });
      expect(el.querySelector('.note.provisional')!.textContent).toContain('Runde 2');
      expect(el.querySelector('.boards')!.textContent).toContain('Eigen, Erste');
    });

    it('gesperrte Runde: kein Umschalter, die Sperr-Notiz bleibt, auch mit gemerkter eigener Sicht', () => {
      allow();
      const el = renderSide({ opp: 'X', home: true, status: 'locked', unlock_after: 2 }, undefined);
      expect(sw(el)).toBeNull();
      expect(el.textContent).toContain('erscheint, sobald Runde 2');
      expect(el.querySelector('.own-missing')).toBeNull();
    });

    it('spielfrei: kein Umschalter', () => {
      allow();
      const el = renderSide({ bye: true }, undefined);
      expect(sw(el)).toBeNull();
      expect(el.textContent).toContain('spielfrei');
    });

    it('fehlt die eigene Prognose: Hinweis statt leerer Fläche', () => {
      allow();
      for (const own of [undefined, { ...OWN, boards: [] }] as (Fixture | undefined)[]) {
        const el = renderSide(OPEN, own);
        expect(el.querySelector('.own-missing')!.textContent).toContain('keine Prognose');
        expect(el.querySelector('.boards')).toBeNull();
      }
    });

    it('Meldeliste fehlt nur beim Gegner: Umschalter bleibt, eigene Bretter kommen', () => {
      allow();
      const el = renderSide({ opp: 'X', home: true, status: 'nodata' }, OWN);
      expect(sw(el)).not.toBeNull();
      expect(el.querySelector('.boards')!.textContent).toContain('Eigen, Erste');
    });
  });
});
