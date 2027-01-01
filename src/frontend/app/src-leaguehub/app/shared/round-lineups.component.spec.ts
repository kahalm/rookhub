import { MatDialog } from '@angular/material/dialog';
import { of } from 'rxjs';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideTranslateService } from '@ngx-translate/core';
import { HandoffService } from '@rh/core/handoff.service';
import { LineupsApiService, RoundLineups, formatMoves, parseMoves, points } from '../core/lineups';
import { RoundLineupsComponent } from './round-lineups.component';
import { By } from '@angular/platform-browser';
import { AuthService } from '@rh/core/auth.service';
import { PLAYER_CARD_API } from '@rh/shared/player-card/player-card-api';
import { PlayerCardComponent } from '@rh/shared/player-card/player-card.component';

// Erfundene Vereine und Spieler.
const DATA: RoundLineups = {
  tnr: 4711, round: 2, date: '2026-10-11', canEdit: true,
  matches: [
    { matchNo: 1, home: 'Bergheim', away: 'Testdorf 1', homePts: 1.5, awayPts: 2.5, own: true, boards: [
      { board: 1, homePlayer: 'Ackermann, Anna', homeTitle: 'FM', homeElo: 2201, awayPlayer: 'Brunner, Bert', awayTitle: null, awayElo: 2105,
        homeFide: '1610001', awayFide: null, homeColor: 'w', result: '0 - 1', forfeit: 0, moves: 'e4 c5 Nf3', canEditMoves: true },
      { board: 2, homePlayer: 'Clauss, Carl', homeTitle: null, homeElo: null, awayPlayer: 'Dorn, Dora', awayTitle: null, awayElo: 1990,
        homeFide: null, awayFide: '1610002', homeColor: 's', result: '½ - ½', forfeit: 0, moves: null, canEditMoves: true },
    ] },
    { matchNo: 2, home: 'Talhausen', away: 'Seewinkel', homePts: 2, awayPts: 2, own: false, boards: [
      { board: 1, homePlayer: 'Fink, Franz', homeTitle: null, homeElo: 1800, awayPlayer: 'Gruber, Gerd', awayTitle: null, awayElo: 1750,
        homeColor: 'w', result: '1 - 0', forfeit: 0, moves: null, canEditMoves: false },
    ] },
    { matchNo: 3, home: 'Oberdorf', away: 'Unterdorf', homePts: null, awayPts: null, own: false, boards: [] },
  ],
};

describe('RoundLineupsComponent', () => {
  let dialog: { open: jasmine.Spy };
  let fixture: ComponentFixture<RoundLineupsComponent>;
  let api: jasmine.SpyObj<LineupsApiService>;

  async function render(): Promise<HTMLElement> {
    fixture.componentRef.setInput('tnr', 4711);
    fixture.componentRef.setInput('round', 2);
    fixture.componentRef.setInput('teamPrefix', 'Testdorf');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture.nativeElement as HTMLElement;
  }

  beforeEach(() => {
    api = jasmine.createSpyObj<LineupsApiService>('LineupsApiService', ['lineups', 'saveMoves', 'deleteMoves', 'clubGame', 'clubGameMarks',
      'clubGameMarkCounts', 'clubGameReviews', 'fixturePgn']);
    api.lineups.and.resolveTo(DATA);
    api.clubGameMarkCounts.and.resolveTo({});
    api.clubGameReviews.and.resolveTo({});
    dialog = { open: jasmine.createSpy('open').and.returnValue({ afterClosed: () => of(undefined) }) };
    TestBed.configureTestingModule({ imports: [RoundLineupsComponent], providers: [{ provide: LineupsApiService, useValue: api },
      { provide: MatDialog, useValue: dialog },
      { provide: HandoffService, useValue: jasmine.createSpyObj('HandoffService', ['jumpToRookHub']) },
      { provide: PLAYER_CARD_API, useValue: jasmine.createSpyObj('PlayerCardApi', ['card']) },
      { provide: AuthService, useValue: { has: () => false, isLoggedIn: true } },
      provideRouter([]), provideTranslateService({ fallbackLang: 'de' })] });
    fixture = TestBed.createComponent(RoundLineupsComponent);
  });

  // d8-l-fold-long-aufstellungen-handy: am Handy 7,8 Bildschirme lang — eigene Begegnung zuerst, Sprungleiste, fremde zugeklappt
  it('eigene Begegnung zuerst, Sprungchips, am Handy fremde zugeklappt; ein Chip klappt auf', async () => {
    api.lineups.and.resolveTo({ ...DATA, matches: [DATA.matches[1], DATA.matches[2], DATA.matches[0]] });
    fixture.componentInstance.compact.set(true);
    const el = await render();
    const matches = Array.from(el.querySelectorAll<HTMLDetailsElement>('details.lu-match'));
    expect(matches.map(m => m.querySelector('.lu-teams')!.textContent!.replace(/\s+/g, ' ').trim()))
      .toEqual(['Bergheim – Testdorf 1', 'Talhausen – Seewinkel', 'Oberdorf – Unterdorf']);
    expect(matches.map(m => m.open)).toEqual([true, false, false]);
    expect(matches.map(m => m.id)).toEqual(['lu-m-0', 'lu-m-1', 'lu-m-2']);
    const chips = Array.from(el.querySelectorAll<HTMLButtonElement>('.lu-jump .lu-chip'));
    expect(chips.map(c => c.textContent!.trim())).toEqual(['Bergheim – Testdorf 1', 'Talhausen – Seewinkel', 'Oberdorf – Unterdorf']);
    expect(chips[0].classList).toContain('own');
    chips[2].click();
    expect(matches[2].open).toBeTrue();
    // breit alle offen
    fixture.componentInstance.compact.set(false);
    fixture.detectChanges();
    expect(matches[1].open).toBeTrue();
  });

  it('zeigt alle Begegnungen mit Brettern, Titel, Elo, Ergebnis und hebt die eigene hervor', async () => {
    const el = await render();
    expect(api.lineups).toHaveBeenCalledWith(4711, 2);
    const matches = el.querySelectorAll('.lu-match');
    expect(matches.length).toBe(3);
    expect(matches[0].classList).toContain('own');
    expect(matches[1].classList).not.toContain('own');
    expect(matches[0].querySelector('.lu-score')?.textContent).toContain('1½ : 2½');
    const first = matches[0].querySelector('.lu-board')!;
    expect(first.querySelector('.lu-home')?.textContent).toContain('FM Ackermann, Anna');
    expect(first.querySelector('.lu-home')?.textContent).toContain('2201');
    expect(first.querySelector('.lu-res')?.textContent).toBe('0–1');
    expect(first.querySelector('.lu-away')?.textContent).toContain('Brunner, Bert');
    expect(first.querySelector('.sq.w')).toBeTruthy();
  });

  it('zeigt Züge deutsch mit Nummern, „Züge eingeben" nur wo erlaubt, und „noch keine Aufstellung"', async () => {
    const el = await render();
    const boards = el.querySelectorAll('.lu-board');
    expect(boards[0].querySelector('.bm-moves')?.textContent).toContain('1.e4 c5 2.Sf3');
    expect(boards[0].querySelector('.bm-edit')?.textContent).toContain('Züge ändern');
    expect(boards[1].querySelector('.bm-edit')?.textContent).toContain('Züge eingeben');
    expect(boards[2].querySelector('.bm-edit')).toBeNull();   // fremde Begegnung
    expect(el.querySelectorAll('.lu-match')[2].textContent).toContain('Noch keine Aufstellung');
  });

  // UI-Sweep d14 (aufstellung-offen-nicht-besetzt, -farbpunkt-unbekannt, -handy-gast-versetzt)
  describe('leere Plätze und Farbpunkte (d14)', () => {
    const board = (over: object) => ({ board: 1, homePlayer: 'Ackermann, Anna', homeTitle: null, homeElo: null, awayPlayer: 'Brunner, Bert',
      awayTitle: null, awayElo: null, homeColor: 'w', result: '', forfeit: 0, moves: null, canEditMoves: false, ...over });
    const withBoards = (over: object[], away = 'Bergheim') => api.lineups.and.resolveTo({ ...DATA, matches: [{ matchNo: 1, home: 'Testdorf 1', away,
      homePts: null, awayPts: null, own: true, boards: over.map(board) }] } as RoundLineups);

    it('offene Runde mit leeren Brettern: ein Satz statt „nicht besetzt“ je Brett', async () => {
      withBoards([1, 2].map(n => ({ board: n, homePlayer: null, awayPlayer: null, homeColor: null })));
      const el = await render();
      expect(el.querySelector('.lu-none')?.textContent).toContain('Noch keine Aufstellung.');
      expect(el.querySelector('.lu-board')).toBeNull();
      expect(el.textContent).not.toContain('nicht besetzt');
    });

    it('spielfrei: eigener Satz', async () => {
      withBoards([{ homePlayer: null, awayPlayer: null, homeColor: null }], 'spielfrei');
      const el = await render();
      expect(el.querySelector('.lu-none')?.textContent).toContain('Spielfrei in dieser Runde.');
      expect(el.querySelector('.lu-board')).toBeNull();
    });

    it('„offen“ ohne Ergebnis, „nicht besetzt“ mit Ergebnis', async () => {
      withBoards([{ awayPlayer: null }, { board: 2, awayPlayer: null, result: '+ - -', forfeit: 1 }]);
      const el = await render();
      const seats = Array.from(el.querySelectorAll('.lu-away')).map(s => s.textContent!.trim());
      expect(seats).toEqual(['offen', 'nicht besetzt']);
      expect(el.querySelectorAll('.lu-res')[1].textContent).toBe('+\u00a0:\u00a0\u2212');
    });

    it('Farbe unbekannt: kein Punkt; bekannt: Gast mit der Gegenfarbe', async () => {
      withBoards([{ homeColor: null }, { board: 2, homeColor: 'w' }]);
      const rows = (await render()).querySelectorAll('.lu-board');
      expect(rows[0].querySelector('.sq.w, .sq.s, [role="img"]')).toBeNull();
      expect(getComputedStyle(rows[0].querySelector('.lu-home .sq')!).visibility).toBe('hidden');
      expect(rows[1].querySelector('.lu-home .sq.w')?.getAttribute('aria-label')).toBe('Heim hat Weiß');
      expect(rows[1].querySelector('.lu-away .sq.s')?.getAttribute('aria-label')).toBe('Gast hat Schwarz');
    });

    it('am Handy beginnen beide Namen auf derselben Linie, Sprungchips ≥ 44 px; breit ohne Punkt beim Gast', async () => {
      withBoards([{}]);
      const one = await api.lineups(4711, 2);
      api.lineups.and.resolveTo({ ...one, matches: [...one.matches, DATA.matches[1], DATA.matches[2], DATA.matches[1]] });   // Chips erst ab zwei Begegnungen
      const el = await render();
      const measure = async (width: number) => {
        const frame = document.createElement('iframe');
        frame.style.cssText = `width:${width}px;height:844px`;
        document.body.appendChild(frame);
        const doc = frame.contentDocument!;
        const styles = Array.from(document.querySelectorAll('link[rel="stylesheet"], style')).map(n =>
          n instanceof HTMLLinkElement ? `<link rel="stylesheet" href="${n.href}">` : `<style>${n.textContent}</style>`).join('');
        const loaded = new Promise(r => frame.addEventListener('load', r, { once: true }));
        doc.open();
        doc.write(`<!doctype html><html><head>${styles}</head><body><main class="wrap">${el.outerHTML}</main></body></html>`);
        doc.close();
        await loaded;
        const nameLeft = (sel: string) => {
          const text = Array.from(doc.querySelector(sel)!.childNodes).find(n => n.nodeType === 3 && n.textContent!.trim())!;
          const r = doc.createRange();
          const at = text.textContent!.search(/\S/);
          r.setStart(text, at);
          r.setEnd(text, at + 1);
          return r.getBoundingClientRect().left;
        };
        void doc.body.offsetHeight;
        await doc.fonts.ready;
        const chips = Array.from(doc.querySelectorAll('.lu-chip')).map(c => c.getBoundingClientRect());
        const res = { tops: new Set(chips.map(c => Math.round(c.top))).size, jump: doc.querySelector('.lu-jump')!.getBoundingClientRect().height,
          over: doc.documentElement.scrollWidth - doc.documentElement.clientWidth, home: nameLeft('.lu-home'), away: nameLeft('.lu-away'), dot: getComputedStyle(doc.querySelector('.lu-away .sq')!).display,
          chip: doc.querySelector('.lu-chip')!.getBoundingClientRect().height };
        frame.remove();
        return res;
      };
      const phone = await measure(390);
      expect(Math.abs(phone.home - phone.away)).toBeLessThanOrEqual(1);
      expect(phone.chip).toBeGreaterThanOrEqual(44);
      expect(phone.tops).withContext('eine wischbare Zeile').toBe(1);
      expect(phone.jump).toBeLessThanOrEqual(56);
      expect(phone.over).toBeLessThanOrEqual(0);
      expect((await measure(1000)).dot).toBe('none');
    });
  });

  it('dreht das Brett aus Sicht des eigenen Spielers (Gast, Heim hat Weiß → wir Schwarz)', async () => {
    await render();
    const c = fixture.componentInstance;
    expect(c.ownIsBlack(DATA.matches[0], DATA.matches[0].boards[0])).toBeTrue();
    expect(c.ownIsBlack(DATA.matches[0], DATA.matches[0].boards[1])).toBeFalse();
    expect(c.ownIsBlack(DATA.matches[1], DATA.matches[1].boards[0])).toBeFalse();
  });

  it('meldet einen Ladefehler mit „Erneut versuchen"', async () => {
    api.lineups.and.rejectWith(new Error('weg'));
    const el = await render();
    expect(el.querySelector('.err')?.textContent).toContain('Aufstellungen nicht geladen');
  });

  // 0.727.2: „namen sollten klickbar sein (selbe info wie bei der prognose)"
  it('Namen mit FIDE-ID öffnen die Spielerkarte mit der Farbe an diesem Brett, ohne FIDE-ID bloßer Text', async () => {
    const el = await render();
    const card = fixture.debugElement.query(By.directive(PlayerCardComponent)).componentInstance as PlayerCardComponent;
    const open = spyOn(card, 'open').and.resolveTo();
    const boards = el.querySelectorAll('.lu-board');
    const home1 = boards[0].querySelector('.lu-home button.pl') as HTMLButtonElement;
    expect(home1.textContent?.trim()).toBe('FM Ackermann, Anna');
    expect(boards[0].querySelector('.lu-away button.pl')).toBeNull();          // Brunner ohne FIDE-ID
    expect(boards[0].querySelector('.lu-away')?.textContent).toContain('Brunner, Bert');
    expect(boards[1].querySelector('.lu-home button.pl')).toBeNull();
    home1.click();
    expect(open).toHaveBeenCalledWith('1610001', 'w', 1, null);
    (boards[1].querySelector('.lu-away button.pl') as HTMLButtonElement).click();   // Heim hat Schwarz → Gast Weiß
    expect(open).toHaveBeenCalledWith('1610002', 'w', 2, null);
    expect(el.querySelectorAll('button.pl').length).toBe(2);
  });

  it('Begegnung klappt mit dem gemeinsamen Pfeil auf: ▸ in --red', async () => {
    const el = await render();
    el.style.setProperty('--red', 'rgb(200, 16, 46)');
    const m = el.querySelector<HTMLDetailsElement>('details.lu-match')!;
    const sum = m.querySelector<HTMLElement>('.lu-sum')!;
    const arrow = () => getComputedStyle(sum, '::before');
    expect(getComputedStyle(sum).listStyleType).toBe('none');
    expect(arrow().content).toBe('"▸"');
    expect(arrow().color).toBe('rgb(200, 16, 46)');
  });

  // 0.724.0: „wenn ich die Partie hab, soll er nicht Züge eingeben lassen, sondern die Partie ausweisen"
  const PGN = '[White "Ackermann, Anna"]\n[Black "Brunner, Bert"]\n\n1. e4 c5 2. Nf3 d6 1-0';
  function withGames(): RoundLineups {
    const d: RoundLineups = JSON.parse(JSON.stringify(DATA));
    Object.assign(d.matches[0].boards[0], { canEditMoves: false, canDeleteMoves: true, game: { source: 'club', clubGameId: 168, plies: 81,
      result: '1-0', white: 'Ackermann, Anna', black: 'Brunner, Bert', firstMoves: ['e4', 'c5', 'Nf3', 'd6', 'd4', 'cxd4', 'Nxd4', 'Nf6', 'Nc3', 'a6'],
      canEdit: true } });
    Object.assign(d.matches[1].boards[0], { game: { source: 'profile', clubGameId: null, plies: 4, result: '1-0', white: 'Fink, Franz',
      black: 'Gruber, Gerd', firstMoves: ['d4', 'd5', 'c4', 'e6'], canEdit: false } });
    return d;
  }

  it('Brett mit Partie: Partie-Zeile statt „Züge eingeben", alter Handeintrag nur noch „ersetzt"', async () => {
    api.lineups.and.resolveTo(withGames());
    const el = await render();
    const boards = el.querySelectorAll('.lu-board');
    const what = boards[0].querySelector('.bg-what')?.textContent ?? '';
    expect(what).toContain('Partie vorhanden · 41\xa0Züge');
    expect(what).toContain('1.e4 c5 2.Sf3 d6 3.d4 cxd4 4.Sxd4 Sf6 5.Sc3 a6 …');
    expect(boards[0].querySelector('.bm-edit')).toBeNull();
    expect(boards[0].querySelector('.bm-replaced')?.textContent).toContain('ersetzt durch die Partie');
    expect(boards[0].querySelector('.bm-del')).not.toBeNull();
    expect(boards[0].querySelector('.bg-edit')?.getAttribute('href')).toBe('/verein?bearbeiten=168');
    expect(boards[0].querySelector('.bg-fix')?.getAttribute('href')).toBe('/verein/partie/168/korrigieren');
    expect(boards[1].querySelector('.bm-edit')?.textContent).toContain('Züge eingeben');   // Brett ohne Partie bleibt
    expect(boards[2].querySelector('.bg-what')?.textContent).toContain('Partie vorhanden · 2\xa0Züge · 1.d4 d5 2.c4 e6');
    expect(boards[2].querySelector('.bg-edit')).toBeNull();
  });

  // 0.850.0, Wunsch 2026-10-27: „die Anzeige von + und !! auch, wenn man sich eine Runde anschaut"
  it('zeigt die Abzeichen „+n"/„!!" an den Vereinspartien der Runde wie die Vereinsübersicht', async () => {
    api.lineups.and.resolveTo(withGames());
    api.clubGameMarkCounts.and.resolveTo({ '168': 2 });
    // 7.Lxh7+ opfert den Läufer, Bestzug, Zweitbester +0,50 → brillant
    api.clubGameReviews.and.resolveTo({ '168': {
      pgn: '[SetUp "1"]\n[FEN "rnbq1rk1/pppnbppp/4p3/3pP3/3P4/2NB1N2/PPP2PPP/R1BQK2R w KQ - 5 7"]\n\n7. Bxh7+ *\n',
      evals: { status: 'done', analyzed: 1, total: 1, targetDepth: 20, final: { cp: 150 },
        plies: [{ ply: 0, cp: 150, depth: 20, bestUci: 'd3h7', playedUci: 'd3h7', playedCp: 150, secondCp: 50 }] } } });
    const el = await render();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(api.clubGameMarkCounts).toHaveBeenCalledOnceWith([168]);   // nur Vereinspartien
    expect(api.clubGameReviews).toHaveBeenCalledOnceWith([168]);
    const boards = el.querySelectorAll('.lu-board');
    expect(boards[0].querySelector('.gb-mark')?.textContent?.trim()).toBe('+2');
    expect(boards[0].querySelector('.gb-brilliant')?.textContent?.trim()).toBe('!!');   // Zahl erst ab 2
    expect(boards[2].querySelector('.gb-mark')).toBeNull();
    // 0.862.0 (Wunsch 2026-10-27: „auch für die Prognose — ganz oben ein +10"): Summe der Runde ganz oben, öffnet das Fenster
    expect(el.querySelector('.lu-plus .gb-mark')?.textContent?.trim()).toBe('+2');
    (el.querySelector('.lu-plus .gb-mark') as HTMLButtonElement).click();
    expect(dialog.open.calls.mostRecent().args[1].data.games.map((g: { clubGameId: number }) => g.clubGameId)).toEqual([168]);
  });

  it('Nachspielen holt das PGN: Vereinspartie über den Club-Endpunkt, Spielerkarte über …/games?team=', async () => {
    api.lineups.and.resolveTo(withGames());
    api.clubGame.and.resolveTo({ pgn: PGN, analysis: { status: 'done' } });
    api.fixturePgn.and.resolveTo(PGN);
    const el = await render();
    const boards = el.querySelectorAll('.lu-board');
    (boards[0].querySelector('.bg-replay') as HTMLButtonElement).click();
    (boards[2].querySelector('.bg-replay') as HTMLButtonElement).click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(api.clubGame).toHaveBeenCalledWith(168);
    expect(api.fixturePgn).toHaveBeenCalledWith(4711, 2, 'Talhausen', 1);
    expect(el.querySelectorAll('lh-game-replay').length).toBe(2);
  });

  it('Löschen eines ersetzten Handeintrags', async () => {
    api.lineups.and.resolveTo(withGames());
    api.deleteMoves.and.resolveTo();
    const el = await render();
    (el.querySelector('.bm-del') as HTMLButtonElement).click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(api.deleteMoves).toHaveBeenCalledWith({ tnr: 4711, round: 2, matchNo: 1, board: 1 });
    expect(el.querySelector('.bm-replaced')).toBeNull();
  });

  // 0.838.0, Wunsch 2026-10-25: „die Aufstellung für die Runde soll auch bei den anonymen Links verfügbar sein" — über den
  // Teilen-Link lädt der Server Liga und Runde selbst, nichts ist beschreibbar, die Spielerkarte öffnet nur für die
  // Meldeliste des Links (mit Token), „Nachspielen" nur an der geteilten Begegnung.
  it('über einen Teilen-Link: lädt mit Token, nur lesen, Karte nur für die Meldeliste des Links, Nachspielen nur an der geteilten Begegnung', async () => {
    const game = { source: 'club' as const, clubGameId: 77, plies: 40, result: '1-0', white: 'Fink, Franz', black: 'Gruber, Gerd', firstMoves: ['e4'], canEdit: false };
    api.lineups.and.resolveTo({
      ...DATA, canEdit: false,
      matches: DATA.matches.map(m => ({ ...m, boards: m.boards.map(b => ({ ...b, canEditMoves: false, canDeleteMoves: false,
        game: m.matchNo === 2 || b.board === 1 ? { ...game, clubGameId: m.matchNo } : null })) })),
    });
    fixture.componentRef.setInput('shareToken', 'TOK');
    fixture.componentRef.setInput('shareTeam', 'Testdorf 1');
    fixture.componentRef.setInput('coveredFides', ['1610002']);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(api.lineups).toHaveBeenCalledWith(null, null, 'TOK');
    expect(api.clubGameMarkCounts).not.toHaveBeenCalled();   // Marker nur angemeldet
    expect(api.clubGameReviews).not.toHaveBeenCalled();
    expect(el.querySelectorAll('.lu-match').length).toBe(3);
    expect(el.querySelector('.bm-edit')).toBeNull();
    expect(el.querySelector('.bm-del')).toBeNull();
    expect(el.querySelector('.bg-analysis')).toBeNull();
    expect(el.querySelector('.bg-edit')).toBeNull();
    // nur Dorn (Meldeliste des Links) ist klickbar, Ackermann (FIDE-ID, aber nicht im Link) bloßer Text
    const names = Array.from(el.querySelectorAll('button.pl')).map(b => b.textContent?.trim());
    expect(names).toEqual(['Dorn, Dora']);
    const card = fixture.debugElement.query(By.directive(PlayerCardComponent)).componentInstance as PlayerCardComponent;
    const open = spyOn(card, 'open').and.resolveTo();
    (el.querySelector('button.pl') as HTMLButtonElement).click();
    expect(open).toHaveBeenCalledWith('1610002', 'w', 2, 'TOK');
    // Nachspielen nur an der geteilten Begegnung (Bergheim – Testdorf 1), nicht bei Talhausen – Seewinkel
    const matches = el.querySelectorAll('.lu-match');
    expect(matches[0].querySelector('.bg-replay')).not.toBeNull();
    expect(matches[1].querySelector('.bg-what')?.textContent).toContain('Partie vorhanden');
    expect(matches[1].querySelector('.bg-replay')).toBeNull();
    // das Brett der eigenen (geteilten) Mannschaft als Gast: Heim hat Weiß → wir Schwarz → Brett gedreht
    expect(fixture.componentInstance.ownIsBlack(DATA.matches[0], DATA.matches[0].boards[0])).toBeTrue();
  });
});

describe('lineups (Züge lesen/schreiben)', () => {
  it('liest Nummern, deutsche Buchstaben, Rochade mit Null und Kommentare', () => {
    expect(parseMoves('1.e4 e5 2.Sf3 Sc6 3.Lb5 a6 4.0-0 {gut} (4.La4) 1-0').sans).toEqual(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'O-O']);
    expect(parseMoves('e4 c5 Nf3').error).toBeNull();
  });

  it('nennt den ersten falschen Zug und behält die Züge davor', () => {
    const p = parseMoves('1.e4 e5 2.Ke3');
    expect(p.sans).toEqual(['e4', 'e5']);
    expect(p.error).toEqual({ kind: 'illegal', ply: 3, move: 'Ke3' });
  });

  it('höchstens 60 Halbzüge', () => {
    const sixty = Array(15).fill('Nf3 Nf6 Ng1 Ng8').join(' ');
    expect(parseMoves(sixty).error).toBeNull();
    expect(parseMoves(sixty + ' e4').error).toEqual({ kind: 'tooLong' });
  });

  it('schreibt deutsch mit Zugnummern, Punkte mit ½', () => {
    expect(formatMoves('e4 c5 Nf3 d6 Bb5+')).toBe('1.e4 c5 2.Sf3 d6 3.Lb5+');
    expect(points(2.5)).toBe('2½');
    expect(points(0.5)).toBe('½');
    expect(points(3)).toBe('3');
  });
});
