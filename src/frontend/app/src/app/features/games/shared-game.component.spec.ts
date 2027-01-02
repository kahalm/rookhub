import { ConfirmService } from '../../shared/confirm-dialog/confirm-dialog.component';
import { signal } from '@angular/core';
import { BehaviorSubject, of } from 'rxjs';
import { ChessBoardComponent } from '../../shared/pgn-viewer/chess-board.component';
import { AnalysisEngineService, AnalysisState } from '../analysis/analysis-engine.service';
import { LiveEngineSession } from './live-engine-session';
import { GAMES_LIST_VIEW_KEY, rememberGamesListView } from './games-list-view';
import { ANALYSIS_PROVIDER_KEY } from '../analysis/analysis-settings';
import { TestBed } from '@angular/core/testing';
import { OverlayContainer } from '@angular/cdk/overlay';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { provideTranslateService } from '@ngx-translate/core';
import { HttpTestingController } from '@angular/common/http/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { AuthService } from '../../core/auth.service';
import { HandoffService } from '../../core/handoff.service';
import { By } from '@angular/platform-browser';
import { GameReviewComponent } from './game-review.component';
import { SecondBoardComponent } from '../../shared/board-view/second-board.component';
import { SharedGameComponent } from './shared-game.component';
import { SnackbarService } from '../../core/snackbar.service';
import { parsePgnTree, toDto } from '../analysis/analysis-tree';

/** Die Auswertung fragt zweimal: schnell ohne Buchzüge (`?book=0`), danach einmal voll (0.664.0) — beide bekommen dieselbe Antwort. */
function flushEvals(http: HttpTestingController, url: string, body: object): void {
  http.expectOne(`${url}?book=0`).flush(body);
  http.match(url).forEach(r => r.flush(body));
}

describe('SharedGameComponent', () => {
  async function setup(loggedIn = false, own = false, extra: unknown[] = [], perms: string[] = []) {
    const snapshot = own
      ? { paramMap: convertToParamMap({ id: '4' }), data: { mode: 'own' } }
      : { paramMap: convertToParamMap({ token: 'tok' }), data: {} };
    await TestBed.configureTestingModule({
      imports: [SharedGameComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: AuthService, useValue: { isLoggedIn: loggedIn, has: (p: string) => perms.includes(p) } },
        { provide: ActivatedRoute, useValue: { snapshot } },
        ...extra as never[],
      ],
    }).compileComponents();
    return { fixture: TestBed.createComponent(SharedGameComponent), http: TestBed.inject(HttpTestingController) };
  }

  const sharedGame = (ownerSide: 'white' | 'black' | null) => ({
    source: 'lichess', white: 'a', black: 'b', result: '0-1',
    pgn: '[White "a"]\n[Black "b"]\n\n1. e4 c5 0-1', createdAt: '2026-07-16T00:00:00Z', ownerSide,
  });

  // Wunsch 2026-09-28: ⋮ → „In die Vereins-Datenbank" springt nach LeagueHub, die Partie läuft dort durch die Übersicht.
  it('offers the club database only with league.contribute and an LeagueHub, and jumps there with the game', async () => {
    const handoff = { leagueHubUrl: 'https://leaguehub.oberschmid.homes', jumpToLeagueHub: jasmine.createSpy('jump').and.resolveTo() };
    const { fixture } = await setup(true, true, [{ provide: HandoffService, useValue: handoff }], ['league.contribute']);
    expect(fixture.componentInstance.clubImport).toBeTrue();
    fixture.componentInstance.gameId = 4;
    fixture.componentInstance.toClub();
    expect(handoff.jumpToLeagueHub).toHaveBeenCalledWith('verein/neu?partie=4');
    TestBed.resetTestingModule();
    const again = await setup(true, true, [{ provide: HandoffService, useValue: handoff }], []);
    expect(again.fixture.componentInstance.clubImport).toBeFalse();
  });

  // 0.692.0: ⋮ → „Mit Lc0 analysieren" — nur Vereinsmitglieder, schickt das PGN und lässt den Rückblick neu suchen.
  it('offers Lc0 analysis to club members only and posts the game', async () => {
    const { fixture, http } = await setup(true, true, [], ['league.view']);
    const cmp = fixture.componentInstance;
    cmp.game = sharedGame('white') as never;
    expect(cmp.canLc0()).toBeTrue();
    cmp.analyzeLc0();
    const req = http.expectOne('/api/deep-analysis/game');
    expect(req.request.body).toEqual({ pgn: sharedGame('white').pgn });
    req.flush({ id: 9 });
    TestBed.resetTestingModule();
    const other = await setup(true, true, [], []);
    other.fixture.componentInstance.game = sharedGame('white') as never;
    expect(other.fixture.componentInstance.canLc0()).toBeFalse();
  });

  // 0.833.0 (Wunsch 2026-10-25: „mir fehlt der Menüeintrag"): wartet die Lc0-Analyse, zeigt das ⋮ ihren Stand statt nichts —
  // und ob die Engine abfragt; abbrechen löscht sie, danach sucht der Rückblick neu.
  it('shows a waiting Lc0 analysis with offline engine and lets the owner cancel it', async () => {
    const { fixture, http } = await setup(true, true, [], ['league.view']);
    const cmp = fixture.componentInstance;
    cmp.game = sharedGame('white') as never;
    const alt = { id: 15306, engineName: 'RookHub Spark Lc0', engineId: 'rhe_x', status: 'pending', analyzedPlies: 0, plyCount: 80,
      mine: true, engineOnline: false, engineLastSeenAt: '2026-10-24T14:54:22Z' };
    const refresh = jasmine.createSpy('refresh');
    const status = signal<string>('pending');
    (cmp as unknown as { review: () => unknown }).review = () => ({
      alternative: () => alt, hasLc0: () => true, refreshAlternatives: refresh,
      altEvals: () => ({ status: status(), analyzed: 3, total: 80 }),
    });
    expect(cmp.canLc0()).toBeFalse();
    expect(cmp.lc0Waiting()).toBe(alt as never);
    expect(cmp.lc0Progress(alt as never)).toEqual({ done: 3, total: 80 });
    cmp.cancelLc0(alt as never);
    http.expectOne(r => r.method === 'DELETE' && r.url.endsWith('/15306')).flush(null);
    expect(refresh).toHaveBeenCalled();
    status.set('done');
    expect(cmp.lc0Waiting()).toBeNull();                 // fertig = Umschalter, kein Wartehinweis
  });

  // 0.838.3, Wunsch 2026-10-25: „Analyse" auch über den LeagueHub-Teilen-Link, ohne Anmeldung — Partie und Bewertungen
  // über den Link (s/:token/club-games/:id), kein Bearbeiten/Korrigieren (der Server gibt canDelete nie her).
  it('shows a club game via a LeagueHub share link without login, loading game and evals through the link', async () => {
    await TestBed.configureTestingModule({
      imports: [SharedGameComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: AuthService, useValue: { isLoggedIn: false, has: () => false } },
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ token: 'TOK', id: '12' }), data: { mode: 'club-share' } } } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(SharedGameComponent);
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    http.expectOne('/api/league/s/TOK/club/games/12').flush({
      id: 12, year: 2026, white: 'Schwaz', black: 'Hengl, Philip', whiteElo: null, blackElo: 1850, result: '1-0',
      event: 'Landesliga', pgn: '[White "Schwaz"]\n[Black "Hengl, Philip"]\n\n1. e4 c5 1-0', canDelete: false, ownSide: 'black',
    });
    fixture.detectChanges();
    const c = fixture.componentInstance;
    expect(c.club).toBeTrue();
    // 0.907.0, Wunsch 2026-11-08: aus der Sicht des eigenen Vereins — Brett gedreht, Fehler dieser Seite
    expect(c.flipped).toBeTrue();
    expect(c.mistakeSide()).toBe('black');
    expect(c.evalsUrl).toBe('/api/league/s/TOK/club/games/12/evals');
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.players')!.textContent).toContain('Hengl, Philip');
    expect(el.querySelector('button.analyze')).toBeNull();
    expect(el.querySelector('a[href*="korrigieren"]')).toBeNull();
    // die Kurve holt die Bewertungen von selbst — ebenfalls über den Link
    expect(http.match(r => r.url.startsWith('/api/league/s/TOK/club/games/12/evals')).length).toBe(1);
  });

  // Wunsch 2026-10-04: „Analyse" in LeagueHub öffnet die Vereinspartie wie eine aus „Meine Partien" — mit den
  // vorberechneten Bewertungen, ohne „Partie analysieren" (der Hintergrund rechnet sie von selbst).
  it('shows a club game from LeagueHub with the club analysis and without the analyze button', async () => {
    await TestBed.configureTestingModule({
      imports: [SharedGameComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: AuthService, useValue: { isLoggedIn: true, has: () => false } },
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ id: '12' }), data: { mode: 'club' } } } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(SharedGameComponent);
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    http.expectOne('/api/league/club/games/12').flush({
      id: 12, year: 2025, white: 'Schwaz', black: 'Hengl, Philip', whiteElo: null, blackElo: 1850, result: '1-0',
      event: 'Landesliga', pgn: '[White "Schwaz"]\n[Black "Hengl, Philip"]\n\n1. e4 c5 1-0',
    });
    fixture.detectChanges();
    const c = fixture.componentInstance;
    expect(c.club).toBeTrue();
    expect(c.evalsUrl).toBe('/api/league/club/games/12/evals');
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('.players')!.textContent).toContain('Hengl, Philip');
    expect(el.querySelector('.players')!.textContent).toContain('Hengl, Philip (Elo 1850)');   // 0.737.0: „Name (Elo n)", mit Leerzeichen
    expect(el.querySelector('.meta')!.textContent).toContain('2025');
    expect(el.querySelector('.meta')!.textContent).toContain('Landesliga');
    expect(el.querySelector('button.analyze')).toBeNull();
    expect(fixture.debugElement.query(By.directive(GameReviewComponent)).componentInstance.withExplanations()).toBeFalse();

    // 0.848.0: „+" in der Partie → Halbzug; in einer eigenen Nebenvariante → Abzweig + Variantenzüge (LeagueHub-Sprungmarke)
    expect(c.markOrigin()).toEqual(jasmine.objectContaining({ clubGameId: 12, ply: 0 }));
    (c as unknown as { live: () => unknown }).live = () => ({ variation: () => [{ uci: 'g1f3' }, { uci: 'b8c6' }], branchBack: () => 0 });
    expect(c.markOrigin()).toEqual(jasmine.objectContaining({ clubGameId: 12, ply: null, variationFromPly: 0, variationUci: 'g1f3 b8c6' }));
  });

  it('creates (template AOT-compiles + DI resolves)', async () => {
    const { fixture } = await setup();
    expect(fixture.componentInstance).toBeTruthy();
  });

  // Wunsch 2026-11-09: am Teilen-Link der fertige Text, nur lesend — auch für angemeldete Nicht-Besitzer.
  it('offers the finished summary on /g/:token, without a request button', async () => {
    const { fixture, http } = await setup(true);
    fixture.detectChanges();
    http.expectOne('/api/games/shared/tok').flush(sharedGame('white'));
    fixture.detectChanges();
    // 1.150.0: die Sprache der Zusammenfassung kommt aus dem Profil (angemeldet) — erst danach fragt der Link nach dem Text.
    http.match('/api/profile').forEach(r => r.flush({ summaryLanguage: 'de' }));
    http.expectOne(r => r.url === '/api/games/shared/tok/summary' && r.params.get('lang') === 'de').flush({ status: 'done', markdown: '# x', doneAt: null, stale: false, model: null });
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('a.summary-link')?.getAttribute('href')).toBe('/g/tok/summary');
    expect(el.querySelector('.summary-request')).toBeNull();
  });

  // Teilender spielte Schwarz → Brett startet aus seiner Sicht gedreht (Flip-Knopf bleibt nutzbar).
  it('starts flipped when the sharer played black (ownerSide=black)', async () => {
    const { fixture, http } = await setup();
    fixture.detectChanges(); // ngOnInit → GET /api/games/shared/…
    http.expectOne(req => req.url.startsWith('/api/games/shared/')).flush(sharedGame('black'));
    expect(fixture.componentInstance.flipped).toBeTrue();
  });

  // Gewünscht 2026-09-27: ⋮ „PGN kopieren / herunterladen" — auch für Betrachter eines Teilen-Links.
  it('copies the PGN to the clipboard and offers it as a file, also on a shared link', async () => {
    const { fixture, http } = await setup();
    fixture.detectChanges();
    http.expectOne(req => req.url.startsWith('/api/games/shared/')).flush(sharedGame(null));
    fixture.detectChanges();
    expect((fixture.nativeElement as HTMLElement).querySelector('.game-menu')).not.toBeNull();

    const written: string[] = [];
    spyOn(navigator.clipboard, 'writeText').and.callFake((t: string) => { written.push(t); return Promise.resolve(); });
    fixture.componentInstance.copyPgn();
    expect(written).toEqual(['[White "a"]\n[Black "b"]\n\n1. e4 c5 0-1']);
    await new Promise(r => setTimeout(r));   // Bestätigung erst nach dem Schreiben, noch im Test

    const clicked: string[] = [];
    spyOn(HTMLAnchorElement.prototype, 'click').and.callFake(function (this: HTMLAnchorElement) { clicked.push(this.download); });
    fixture.componentInstance.downloadPgn();
    expect(clicked).toEqual(['a_b_2026_07_16.pgn']);
  });

  // Gemeldet 2026-09-24: „Eigene Fehler nachspielen (1)", der Dialog fand nichts — der Knopf zählte beide Seiten,
  // der Trainer öffnete auf der des Besitzers, und der einzige Fehler (Analyse lief noch) war der des Gegners.
  it('the mistakes button counts only the side the trainer opens on', async () => {
    const { fixture, http } = await setup();
    fixture.detectChanges();
    http.expectOne(req => req.url.startsWith('/api/games/shared/')).flush(sharedGame('white'));
    const game = fixture.componentInstance;
    const m = { ply: 1 } as never;
    const button = () => (fixture.nativeElement as HTMLElement).querySelector('button.mistakes');

    game.mistakes.set({ white: [], black: [m] });
    fixture.detectChanges();
    expect(game.mistakeTotal()).toBe(0);
    expect(button()).toBeNull();

    game.mistakes.set({ white: [m, m], black: [m] });
    fixture.detectChanges();
    expect(game.mistakeSide()).toBe('white');
    expect(game.mistakeTotal()).toBe(2);
    expect(button()).not.toBeNull();
  });

  it('without an owner the button and the trainer take the side with more mistakes', async () => {
    const { fixture, http } = await setup();
    fixture.detectChanges();
    http.expectOne(req => req.url.startsWith('/api/games/shared/')).flush(sharedGame(null));
    const game = fixture.componentInstance;
    const m = { ply: 1 } as never;

    game.mistakes.set({ white: [], black: [m] });
    expect(game.mistakeSide()).toBe('black');
    expect(game.mistakeTotal()).toBe(1);
  });

  // Live-Engine (0.525.0): die eigene Variante, die Leiste zeigt die Linien. Seit 0.654.0 ist das Partie-Brett immer
  // spielbar (Tipp = blättern, Ziehen = Variante), die Tippzonen über dem Brett gibt es nicht mehr.
  it('live engine: the board stays playable, the tap navigation moves to the live board — and back again', async () => {
    const { fixture, http } = await setup();
    fixture.detectChanges();
    http.expectOne(req => req.url.startsWith('/api/games/shared/')).flush(sharedGame('white'));
    fixture.detectChanges();
    const analyzed: string[] = [];
    const engine = {
      analysis$: new BehaviorSubject<AnalysisState>({ fen: '', depth: 0, lines: [], running: false, nodes: 0, nps: 0 }),
      analyze: (fen: string) => { analyzed.push(fen); return Promise.resolve(); },
      setMultiPv: () => {}, setDepth: () => {}, stop: () => {}, destroy: jasmine.createSpy('destroy'),
    };
    const page = fixture.componentInstance;
    spyOn(page as never, 'createLiveSession' as never).and.returnValue(
      new LiveEngineSession(() => engine as unknown as AnalysisEngineService) as never);
    const el = fixture.nativeElement as HTMLElement;
    const board = () => fixture.debugElement.query(By.directive(ChessBoardComponent)).componentInstance as ChessBoardComponent;

    expect(board().playable).toBeTrue();
    expect(el.querySelector('.board-tap')).toBeNull();
    expect(el.querySelector('app-chess-board.board-tapnav')).not.toBeNull();

    (el.querySelector('button.live-toggle') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(board().playable).toBeTrue();
    expect(el.querySelectorAll('app-chess-board.board-tapnav').length).toBe(1);   // auch das Live-Brett blättert per Tipp (0.667.0)
    expect(el.querySelector('app-live-engine-panel')).not.toBeNull();
    // 1.077.0 (Wunsch 2026-12-01): die Leiste steht oben in der Seitenspalte (am PC rechts neben dem Brett), nicht darunter.
    expect(el.querySelector('.board-section app-live-engine-panel')).toBeNull();
    expect(el.querySelector('.side-section > app-live-engine-panel:first-child')).not.toBeNull();
    expect(analyzed.length).toBeGreaterThan(0);

    (el.querySelector('button.live-toggle') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(engine.destroy).toHaveBeenCalled();
    expect(el.querySelector('app-chess-board.board-tapnav')).not.toBeNull();
    expect(el.querySelector('app-live-engine-panel')).toBeNull();
  });

  // ----- Pfeiltasten + Leertaste + Analyse im Training (0.526.2) -----
  const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const AFTER_E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
  const AFTER_E4_E5 = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';
  function fakeLive() {
    const engine = {
      analysis$: new BehaviorSubject<AnalysisState>({ fen: '', depth: 0, lines: [], running: false, nodes: 0, nps: 0 }),
      analyze: () => Promise.resolve(), setMultiPv: () => {}, setDepth: () => {}, stop: () => {}, destroy: () => {},
      setRemoteEngine: () => {},   // Engine-Wahl im ⋮ (0.681.0) wechselt zwischen externer Engine und Browser
    };
    return new LiveEngineSession(() => engine as unknown as AnalysisEngineService);
  }
  const key = (k: string) => window.dispatchEvent(new KeyboardEvent('keydown', { key: k, cancelable: true }));

  it('live side line: ← and → walk through it; at its start ← goes back in the game again', async () => {
    const { fixture, http } = await setup();
    fixture.detectChanges();
    http.expectOne(req => req.url.startsWith('/api/games/shared/')).flush(sharedGame('white'));
    fixture.detectChanges();
    const page = fixture.componentInstance;
    spyOn(page as never, 'createLiveSession' as never).and.callFake(fakeLive as never);
    page.service.goToStart();
    page.toggleLive();
    fixture.detectChanges();
    const l = page.live()!;
    l.play({ from: 'e2', to: 'e4', san: 'e4', fen: AFTER_E4 }, START);
    l.play({ from: 'e7', to: 'e5', san: 'e5', fen: AFTER_E4_E5 }, START);

    key('ArrowLeft');
    expect(l.fen(START)).toBe(AFTER_E4);
    key('ArrowRight');
    expect(l.fen(START)).toBe(AFTER_E4_E5);
    key('ArrowRight');                               // Ende der eigenen Variante: nichts
    expect(l.fen(START)).toBe(AFTER_E4_E5);
    expect(page.service.currentMoveIndex).toBe(-1);  // die Partie blieb, wo sie war

    key('ArrowLeft'); key('ArrowLeft');
    expect(l.variation().length).toBe(0);
    key('ArrowRight');                               // → holt die Variante wieder
    expect(l.variation().length).toBe(1);
    page.stopLive();
    key('ArrowRight');                               // ohne Live-Engine: wieder die Partie
    expect(page.service.currentMoveIndex).toBe(0);
  });

  // Wunsch 2026-10-05: in der eigenen Variante navigieren die Knöpfe unter dem Brett durch SIE; „Zurück zur Partie" bleibt,
  // „Zug zurück/vor" in der Leiste entfällt.
  it('live side line: the buttons below the board walk through it, the panel keeps only “back to the game”', async () => {
    const { fixture, http } = await setup();
    fixture.detectChanges();
    http.expectOne(req => req.url.startsWith('/api/games/shared/')).flush(sharedGame('white'));
    fixture.detectChanges();
    const page = fixture.componentInstance;
    spyOn(page as never, 'createLiveSession' as never).and.callFake(fakeLive as never);
    page.service.goToStart();
    page.toggleLive();
    const l = page.live()!;
    l.play({ from: 'e2', to: 'e4', san: 'e4', fen: AFTER_E4 }, START);
    l.play({ from: 'e7', to: 'e5', san: 'e5', fen: AFTER_E4_E5 }, START);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const btn = (c: string) => el.querySelector(`.nav .${c}`) as HTMLButtonElement;
    expect(el.querySelector('app-live-engine-panel .undo')).toBeNull();
    expect(el.querySelector('app-live-engine-panel .redo')).toBeNull();
    expect(el.querySelector('app-live-engine-panel .back')).not.toBeNull();

    expect(btn('nav-next').disabled).toBeTrue();     // Variantenende: nicht in die Partie weiter
    btn('nav-prev').click(); fixture.detectChanges();
    expect(l.fen(START)).toBe(AFTER_E4);
    expect(btn('nav-next').disabled).toBeFalse();
    spyOn(TestBed.inject(ConfirmService), 'ask').and.returnValue(of(true));   // Rückfrage vor Anfang/Ende (1.243.4)
    btn('nav-start').click(); fixture.detectChanges();
    expect(l.variation().length).toBe(0);
    expect(l.canRedo()).toBeTrue();                  // die Züge bleiben gemerkt
    // Drehen wie überall in der Brettzeile; mit und ohne Live-Engine dieselbe Ausrichtung.
    expect(btn('nav-flip')).toBeNull();
    el.querySelector<HTMLButtonElement>('.board-wrap [data-testid="board-flip"]')!.click(); fixture.detectChanges();
    expect(page.turned).toBeTrue();
    btn('nav-end').click(); fixture.detectChanges();
    expect(l.fen(START)).toBe(AFTER_E4_E5);
    expect(page.service.currentMoveIndex).toBe(-1);  // die Partie blieb, wo sie war
    page.stopLive();
  });

  // 1.107.0 (Wunsch 2026-12-05): Engine-Linien anklicken und durchklicken
  it('engine line click: board shows it without starting the engine, bar under the board, ← → walk, Esc back to the game', async () => {
    const { fixture, http } = await setup();
    fixture.detectChanges();
    http.expectOne(req => req.url.startsWith('/api/games/shared/')).flush(sharedGame('white'));
    fixture.detectChanges();
    const page = fixture.componentInstance;
    spyOn(page as never, 'createLiveSession' as never).and.callFake(fakeLive as never);
    page.service.goToStart();
    const e4 = { san: 'e4', uci: 'e2e4', fen: AFTER_E4, from: 'e2', to: 'e4' };
    const e5 = { san: 'e5', uci: 'e7e5', fen: AFTER_E4_E5, from: 'e7', to: 'e5' };
    page.showEngineLine({ fen: START, line: [e4, e5], at: 1 });
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const l = page.live()!;
    expect(l.paused()).toBeTrue();                                    // nichts rechnet
    expect(page.liveOn()).toBeFalse();
    expect(el.querySelector('app-live-engine-panel')).toBeNull();
    expect(el.querySelector('.live-toggle')!.getAttribute('aria-pressed')).toBe('false');
    const bar = el.querySelector('.engine-line-bar')!;
    expect(bar.textContent).toContain('games.engineLine.label');
    const moves = Array.from(bar.querySelectorAll('.el-move'));
    expect(moves.map(m => m.textContent!.trim())).toEqual(['1.e4', 'e5']);
    expect(moves[0].classList).toContain('on');

    key('ArrowRight'); fixture.detectChanges();
    expect(page.positionFen()).toBe(AFTER_E4_E5);
    expect(bar.querySelector('.el-move.on')!.textContent!.trim()).toBe('e5');
    (moves[0] as HTMLButtonElement).click(); fixture.detectChanges();
    expect(page.positionFen()).toBe(AFTER_E4);

    key('Escape'); fixture.detectChanges();
    expect(page.live()).toBeNull();
    expect(el.querySelector('.engine-line-bar')).toBeNull();
    expect(page.positionFen()).toBe(START);
    expect(page.service.currentMoveIndex).toBe(-1);
  });

  it('training: “Analyse” after a wrong try starts AFTER the tried move (no way back to the task = no spoiler); after the solution ← walks back; Space goes on', async () => {
    const { fixture, http } = await setup();
    fixture.detectChanges();
    http.expectOne(req => req.url.startsWith('/api/games/shared/')).flush(sharedGame('white'));
    fixture.detectChanges();
    const page = fixture.componentInstance;
    spyOn(page as never, 'createLiveSession' as never).and.callFake(fakeLive as never);
    const task = (ply: number) => ({
      ply, white: true, cls: 'mistake' as const, fenBefore: START, playedSan: 'a3', playedUci: 'a2a3',
      bestUci: 'e2e4', bestSan: 'e4', acceptUci: ['e2e4'], acceptSan: ['e4'], checkUnlisted: false,
      evalBefore: { cp: 30 }, evalAfter: { cp: -60 }, lostPercent: 9,
      candidates: [{ uci: 'e2e4', score: { cp: 30 } }, { uci: 'd2d4', score: { cp: 10 } }],
    });
    page.mistakes.set({ white: [task(0), task(2)], black: [] });
    page.trainMistakes();
    fixture.detectChanges();
    const t = page.training()!;

    page.onTrainingMove({ from: 'd2', to: 'd4', san: 'd4', fen: 'rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq - 0 1' });
    fixture.detectChanges();
    expect(t.phase()).toBe('wrong');
    expect(t.triedRating()).toEqual({ kind: 'listed', tried: { cp: 10 }, best: { cp: 30 } });

    const AFTER_D4 = 'rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq - 0 1';
    page.toggleTrainingAnalysis();
    fixture.detectChanges();
    const wrong = page.trainingAnalysis()!;
    expect(fixture.nativeElement.querySelector('app-live-engine-panel')).not.toBeNull();
    // Die Lösung ist noch offen: die Analyse beginnt NACH dem eigenen Zug, und dahinter geht es nicht zurück —
    // in der Aufgabenstellung zeigte die Engine sonst den gesuchten Zug.
    expect(wrong.base).toBe(AFTER_D4);
    expect(wrong.session.fen(wrong.base)).toBe(AFTER_D4);
    expect(wrong.lastMove).toEqual(['d2', 'd4']);
    key('ArrowLeft');
    expect(wrong.session.fen(wrong.base)).toBe(AFTER_D4);
    wrong.session.reset(wrong.base);                 // „Zurück zur Partie“ führt ebenfalls nur bis hierher
    expect(wrong.session.fen(wrong.base)).toBe(AFTER_D4);
    page.stopTrainingAnalysis();

    // Nach der Lösung darf man zurück vor den Fehler: der gezeigte Zug steht drauf, ← nimmt ihn zurück.
    t.showSolution();
    fixture.detectChanges();
    page.toggleTrainingAnalysis();
    const shown = page.trainingAnalysis()!;
    expect(shown.base).toBe(START);
    expect(shown.session.variation().map(m => m.san)).toEqual(['e4']);
    key('ArrowLeft');
    expect(shown.session.variation().length).toBe(0);

    key(' ');
    fixture.detectChanges();
    expect(t.index()).toBe(1);                       // nächste Aufgabe …
    expect(page.trainingAnalysis()).toBeNull();      // … und die Analyse der alten ist vorbei
  });

  // F4-008: die am Analysebrett gewählte externe Engine rechnet auch in der „Analysieren"-Leiste des Fehler-Trainings —
  // dort ist live() immer null, der Wächter prüfte bis dahin nur die Live-Engine.
  it('training: “Analyse” uses the external engine chosen on the analysis board', async () => {
    let stored: string | null = null;
    try { stored = localStorage.getItem(ANALYSIS_PROVIDER_KEY); localStorage.setItem(ANALYSIS_PROVIDER_KEY, 'cloud-1'); } catch { /* */ }
    try {
      const { fixture, http } = await setup(true);
      fixture.detectChanges();
      http.expectOne(req => req.url.startsWith('/api/games/shared/')).flush(sharedGame('white'));
      fixture.detectChanges();
      const page = fixture.componentInstance;
      spyOn(page as never, 'createLiveSession' as never).and.callFake(fakeLive as never);
      page.mistakes.set({ white: [{
        ply: 0, white: true, cls: 'mistake' as const, fenBefore: START, playedSan: 'a3', playedUci: 'a2a3',
        bestUci: 'e2e4', bestSan: 'e4', acceptUci: ['e2e4'], acceptSan: ['e4'], checkUnlisted: false,
        evalBefore: { cp: 30 }, evalAfter: { cp: -60 }, lostPercent: 9,
        candidates: [{ uci: 'e2e4', score: { cp: 30 } }, { uci: 'd2d4', score: { cp: 10 } }],
      }], black: [] });
      page.trainMistakes();
      fixture.detectChanges();
      page.training()!.showSolution();
      fixture.detectChanges();

      page.toggleTrainingAnalysis();
      const session = page.trainingAnalysis()!.session;
      const useRemote = spyOn(session, 'useRemote');
      http.expectOne('/api/engine/external').flush({
        hasCredentials: true, tokenInvalid: false, backgroundEngineIds: [],
        engines: [{ id: 'cloud-1', name: 'Cloud', maxThreads: 8, maxHash: 1024 }],
      });
      expect(page.live()).toBeNull();
      expect(useRemote).toHaveBeenCalledTimes(1);
      expect(useRemote.calls.mostRecent().args[0].id).toBe('cloud-1');
    } finally {
      try { if (stored === null) localStorage.removeItem(ANALYSIS_PROVIDER_KEY); else localStorage.setItem(ANALYSIS_PROVIDER_KEY, stored); } catch { /* */ }
    }
  });

  // 0.681.0: Live-Engine im ⋮ wählen — gewünscht 2026-10-06, „die möglichkeit die engine zu wählen auch in dem modus".
  it('⋮ live engine: lists the engines without background ones, switches a running session and remembers the choice', async () => {
    let stored: string | null = null;
    try { stored = localStorage.getItem(ANALYSIS_PROVIDER_KEY); localStorage.removeItem(ANALYSIS_PROVIDER_KEY); } catch { /* */ }
    try {
      const { fixture, http } = await setup(true);
      fixture.detectChanges();
      http.expectOne(req => req.url.startsWith('/api/games/shared/')).flush(sharedGame('white'));
      fixture.detectChanges();
      const page = fixture.componentInstance;
      spyOn(page as never, 'createLiveSession' as never).and.callFake(fakeLive as never);

      page.loadLiveEngines();
      http.expectOne('/api/engine/external').flush({
        hasCredentials: true, tokenInvalid: false, backgroundEngineIds: ['rhe_bg'],
        engines: [
          { id: 'rhe_lc0', name: 'RookHub Spark Lc0', maxThreads: 2, maxHash: 1, source: 'rookhub', online: true },
          { id: 'rhe_bg', name: 'PC Hintergrund', maxThreads: 4, maxHash: 1, source: 'rookhub', online: true },
          { id: 'rhe_off', name: 'Server', maxThreads: 8, maxHash: 1, source: 'rookhub', online: false },
        ],
      });
      expect(page.liveEngines().map(e => e.id)).toEqual(['rhe_lc0', 'rhe_off']);   // Hintergrund-Engine fehlt
      expect(page.engineOffline(page.liveEngines()[1])).toBeTrue();
      expect(page.currentEngineId()).toBeNull();                                     // nichts gemerkt = Browser

      // Ohne laufende Live-Engine: die Wahl startet sie.
      page.chooseLiveEngine(page.liveEngines()[0]);
      expect(localStorage.getItem(ANALYSIS_PROVIDER_KEY)).toBe('rhe_lc0');
      expect(page.live()).not.toBeNull();
      http.expectOne('/api/engine/external').flush({        // die neue Sitzung übernimmt die gemerkte Wahl
        hasCredentials: true, tokenInvalid: false, backgroundEngineIds: ['rhe_bg'],
        engines: [{ id: 'rhe_lc0', name: 'RookHub Spark Lc0', maxThreads: 2, maxHash: 1 }],
      });
      expect(page.currentEngineId()).toBe('rhe_lc0');

      // Läuft sie schon: zurück zum Browser wechselt sofort, ohne Neustart der Seite.
      const session = page.live()!;
      const useBrowser = spyOn(session, 'useBrowser').and.callThrough();
      page.chooseLiveEngine(null);
      expect(useBrowser).toHaveBeenCalled();
      expect(page.live()).toBe(session);
      expect(localStorage.getItem(ANALYSIS_PROVIDER_KEY)).toBe('wasm');
      expect(page.currentEngineId()).toBeNull();
    } finally {
      try { if (stored === null) localStorage.removeItem(ANALYSIS_PROVIDER_KEY); else localStorage.setItem(ANALYSIS_PROVIDER_KEY, stored); } catch { /* */ }
    }
  });

  // 0.526.3: der eigene Teilen-Link führt auf die eigene Ansicht — dieselbe wie über die Partienliste.
  it('the owner opening his own share link lands on /games/{id}; a guest stays', async () => {
    const { fixture, http } = await setup(true);
    const router = TestBed.inject(Router);
    const nav = spyOn(router, 'navigate').and.resolveTo(true);
    fixture.detectChanges();
    http.expectOne(req => req.url.startsWith('/api/games/shared/')).flush({ ...sharedGame('white'), ownGameId: 21 });
    expect(nav).toHaveBeenCalledWith(['/games', 21], { replaceUrl: true });
    expect(fixture.componentInstance.game).toBeNull();
  });

  it('⋮ „Im Analysebrett öffnen" gibt das ganze PGN mit und merkt die Herkunft (0.592.0)', async () => {
    const { fixture, http } = await setup();
    fixture.detectChanges();
    http.expectOne(req => req.url.startsWith('/api/games/shared/')).flush(sharedGame(null));
    const router = TestBed.inject(Router);
    const nav = spyOn(router, 'navigate').and.resolveTo(true);
    fixture.componentInstance.openInAnalysis();
    const pgn = fixture.componentInstance.game!.pgn;
    expect(nav).toHaveBeenCalledWith(['/analysis'], { state: { pgn }, queryParams: { from: router.url } });
  });

  it('starts unflipped for ownerSide=white or unknown', async () => {
    const { fixture, http } = await setup();
    fixture.detectChanges();
    http.expectOne(req => req.url.startsWith('/api/games/shared/')).flush(sharedGame(null));
    expect(fixture.componentInstance.flipped).toBeFalse();
  });

  // Gemeldet 2026-09-23: am PC stand ein 400-px-Brett auf einer 900-px-Karte, die Zugliste füllte den Rest mit
  // einer Handbreit Luft zwischen den Spalten, „Partie im Original öffnen" lag als kartenbreite Zeile darunter.
  // Jetzt wächst das Brett mit dem Fenster, die Zugliste hat eine feste Breite neben ihm, und der Knopf steht
  // in der Kopfzeile. Welche Regeln gelten, entscheidet der VIEWPORT des Karma-Browsers (Media-Query bei
  // 768 px): der Launcher stellt 1400 × 900 ein (karma.conf.js); ohne die Angabe war der CI-Browser schmaler
  // und dieser Spec dort rot — deshalb prüft er in beiden Fällen das jeweils richtige Layout, statt eines
  // davon vorauszusetzen.
  it('uses the desktop space: board grows past 400px, move list keeps a fixed width beside it, link sits in the header', async () => {
    const { fixture, http } = await setup();
    fixture.detectChanges();
    http.expectOne(req => req.url.startsWith('/api/games/shared/'))
      .flush({ ...sharedGame('white'), sourceUrl: 'https://lichess.org/abc' });
    fixture.detectChanges();

    const el: HTMLElement = fixture.nativeElement;
    const board = el.querySelector('.board-wrap') as HTMLElement;
    const moves = el.querySelector('.moves-section') as HTMLElement;
    // UI-Sweep 2026-11-10 (d10-rk-partiekopf-fuenf-sekundaerknoepfe): „Originalpartie öffnen“ steht im ⋮, nicht im Kopf.
    expect(el.querySelector('.header .original')).toBeNull();

    if (window.innerWidth > 768) {
      // Brett hängt am Fenster: schmal clamp(360, min(100vh − 260, 100vw − 440), 760); ab 1280 px ein festes Raster
      // Brett | Zugliste (280) | Auswertung (clamp(420, 30vw, 520)), Brett = min(100vh − 250, 96vw − 280 − Auswertung − 88)
      // (0.735.0). „Kurz erzählt" über dem Brett zieht 80 px Höhe ab.
      const wide = window.innerWidth >= 1280;
      // 100vw gemessen statt `innerWidth`: mit fest freigehaltener Rollleiste (styles.scss) zählt Chrome sie nicht mit.
      const ruler = document.body.appendChild(document.createElement('div'));
      ruler.style.width = '100vw';
      const vw = ruler.getBoundingClientRect().width;
      ruler.remove();
      const recap = el.querySelector('.recap') ? 80 : 0;
      // d15: von 1280 bis unter 1440 px stehen die Kopf-Knöpfe in einer eigenen Zeile, das Brett gibt dafür 48 px Höhe ab
      // (298 statt 250). Sichtbar wird das nur, wenn die Höhe das Brett begrenzt: im Chrome der CI ist das Fenster
      // innen niedriger als in der lokalen Headless-Shell, dort war dieser Spec deshalb rot (1.243.0).
      const ownRow = wide && window.innerWidth < 1440 && !!el.querySelector('.header-actions > :not(.game-menu, mat-menu)');
      const headRoom = ownRow ? 298 : 250;
      const sideWidth = Math.min(520, Math.max(420, vw * 0.3));
      const expected = Math.min(760, Math.max(360, wide
        ? Math.min(window.innerHeight - headRoom - recap, vw * 0.96 - 280 - sideWidth - 88)
        : Math.min(window.innerHeight - 260 - recap, vw - 440)));
      expect(Math.abs(board.getBoundingClientRect().width - expected)).toBeLessThan(2);
      expect(Math.round(moves.getBoundingClientRect().width)).toBe(280);
      // Zugliste NEBEN dem Brett (gleiche Oberkante), nicht darunter.
      expect(Math.abs(moves.getBoundingClientRect().top - board.getBoundingClientRect().top)).toBeLessThan(2);
      // Auswertung: ab 1280 px eine dritte Spalte rechts der Zugliste, schmaler darunter.
      const side = (el.querySelector('.side-section') as HTMLElement).getBoundingClientRect();
      if (wide) {
        expect(side.left).toBeGreaterThanOrEqual(moves.getBoundingClientRect().right);
        // d15-rk-partieseite-seitenspalte-versetzt: die leere Zeitkurve hinterlässt keinen Abstand über der ersten Karte.
        const first = Array.from(el.querySelectorAll('.side-section > *')).map(e => e.getBoundingClientRect()).find(r => r.height > 0)!;
        expect(Math.abs(first.top - moves.getBoundingClientRect().top)).toBeLessThanOrEqual(1);
        expect(el.querySelector('.side-section')!.classList).toContain('rh-scroll-hint-y');
      }
      else expect(side.top).toBeGreaterThanOrEqual(board.getBoundingClientRect().bottom);
    } else {
      // Handy-Regeln: Brett volle Breite, Zugliste darunter.
      const section = el.querySelector('.board-section') as HTMLElement;
      expect(Math.round(board.getBoundingClientRect().width)).toBe(Math.round(section.getBoundingClientRect().width));
      expect(moves.getBoundingClientRect().top).toBeGreaterThanOrEqual(board.getBoundingClientRect().bottom);
    }
  });

  // ----- „Partie analysieren" = derselbe Einwurf wie auf der Punktepartie-Seite -----

  // Gemeldet 2026-09-23: schnelles Doppeltippen auf den Brettrand markierte Text (und Safari zoomte). Die
  // Tippzonen sind nackte divs; die Regel dafür steht EINMAL in styles.scss (vier Komponenten teilen sie) —
  // Karma lädt das globale Stylesheet, also ist sie hier am gerenderten Element prüfbar.
  // Wunsch 2026-10-04: „erkennst du den Unterschied zwischen Tippen und Ziehen? Wenn jemand eine Figur zieht, nicht als
  // Tipp für vor/zurück nehmen, sondern die Figur fahren."
  it('a short touch on the left/right of the board pages back/forward; a moving touch does not', async () => {
    const { fixture, http } = await setup();
    fixture.detectChanges();
    http.expectOne(req => req.url.startsWith('/api/games/shared/')).flush(sharedGame('white'));
    fixture.detectChanges();
    const page = fixture.componentInstance;
    const host = (fixture.nativeElement as HTMLElement).querySelector('app-chess-board.board-tapnav') as HTMLElement;
    const r = host.getBoundingClientRect();
    const back = spyOn(page.service, 'goBack');
    const forward = spyOn(page.service, 'goForward');
    const touch = (type: string, x: number, y = r.top + 10) =>
      host.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y }));

    touch('pointerdown', r.left + r.width * 0.1); touch('pointerup', r.left + r.width * 0.1);
    expect(back).toHaveBeenCalledTimes(1);
    touch('pointerdown', r.left + r.width * 0.9); touch('pointerup', r.left + r.width * 0.9 + 3);
    expect(forward).toHaveBeenCalledTimes(1);
    // Ziehen: der Finger wandert ein Feld weiter — das gehört dem Brett
    touch('pointerdown', r.left + r.width * 0.1); touch('pointerup', r.left + r.width * 0.1, r.top + 10 + r.height / 8);
    // Mitte: weder vor noch zurück
    touch('pointerdown', r.left + r.width * 0.5); touch('pointerup', r.left + r.width * 0.5);
    expect(back).toHaveBeenCalledTimes(1);
    expect(forward).toHaveBeenCalledTimes(1);
    expect(getComputedStyle(host).userSelect).toBe('none');
  });

  it('a piece moved on a shared board shows the own variation without starting the engine', async () => {
    const { fixture, http } = await setup();
    fixture.detectChanges();
    http.expectOne(req => req.url.startsWith('/api/games/shared/')).flush(sharedGame('white'));
    fixture.detectChanges();
    const page = fixture.componentInstance;
    spyOn(page as never, 'createLiveSession' as never).and.callFake(fakeLive as never);
    page.service.goToStart();
    page.onBoardMove({ from: 'd2', to: 'd4', san: 'd4', fen: 'rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq - 0 1' });
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(page.liveOn()).toBeFalse();
    expect(el.querySelector('app-live-engine-panel')).toBeNull();
    expect(el.querySelector('.board-section .engine-line-bar')!.textContent).toContain('games.engineLine.own');
    http.expectNone(r => r.url.startsWith('/api/line-studies'));
    (el.querySelector('.el-back') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(page.live()).toBeNull();
    expect(el.querySelector('.engine-line-bar')).toBeNull();
  });

  it('analyze without login: no request, goes to the login page and comes back here afterwards', async () => {
    const { fixture, http } = await setup(false);
    const router = TestBed.inject(Router);
    const navigate = spyOn(router, 'navigate').and.resolveTo(true);
    fixture.detectChanges();
    http.expectOne(req => req.url.startsWith('/api/games/shared/')).flush(sharedGame('white'));
    fixture.detectChanges();

    (fixture.nativeElement.querySelector('button.analyze') as HTMLButtonElement).click();

    // (die Lc0-Analyse des Besitzers zu LESEN ist erlaubt — 0.819.0; gestartet wird nichts)
    http.expectNone(req => (req.url.startsWith('/api/game-analyses') && !req.url.includes('/shared/')) || req.url.endsWith('/analyze'));
    expect(navigate).toHaveBeenCalledWith(['/login'], { queryParams: { returnUrl: router.url } });
  });

  const noEvals = { status: 'none', analyzed: 0, total: 0, targetDepth: 0, plies: [], final: null };
  const runningEvals = {
    status: 'running', analyzed: 1, total: 2, targetDepth: 20,
    plies: [{ ply: 0, cp: 30, depth: 20, bestUci: 'e2e4', playedUci: 'e2e4', playedCp: 30 }], final: null,
  };

  // Seit 0.512.0: der Server kennt das PGN selbst (Token), und man BLEIBT auf der Seite — die Kurve
  // erscheint hier. Vorher ging das PGN an den Punktepartie-Einwurf und der Nutzer auf /guess, wo eine
  // solche Analyse gar nicht mehr steht.
  it('analyze when logged in: posts to the shared analyze endpoint, stays on the page and reloads the graph', async () => {
    const { fixture, http } = await setup(true);
    const router = TestBed.inject(Router);
    const navigate = spyOn(router, 'navigate').and.resolveTo(true);
    fixture.detectChanges();
    http.expectOne('/api/games/shared/tok').flush(sharedGame('white'));
    // Angemeldet fragt die Seite vorab, ob eine Engine da ist (wie die Punktepartie-Seite).
    http.expectOne('/api/game-analyses/guess/status').flush({ engineAvailable: true, ownEngine: false, openGames: 0, maxGames: 5 });
    fixture.detectChanges();
    flushEvals(http, '/api/games/shared/tok/evals', noEvals);
    fixture.detectChanges();

    (fixture.nativeElement.querySelector('button.analyze') as HTMLButtonElement).click();

    http.expectOne('/api/view-state/analyze.choice').flush({ mode: 'engine' });   // Vorgabe „mit Engine“ (0.855.0)
    const post = http.expectOne({ method: 'POST', url: '/api/games/shared/tok/analyze' });
    // Kein PGN (der Server hat es) — nur die Sprache der Seite für die Texte danach (0.540.0).
    expect(post.request.body).toEqual({ lang: 'en' });
    post.flush({ analysis: { id: 7 }, reused: false });
    expect(navigate).not.toHaveBeenCalled();
    flushEvals(http, '/api/games/shared/tok/evals', runningEvals);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('app-game-review .review')).not.toBeNull();
  });

  it('a second click while the first call runs sends nothing', async () => {
    const { fixture, http } = await setup(true);
    fixture.detectChanges();
    http.expectOne('/api/games/shared/tok').flush(sharedGame('white'));
    http.expectOne('/api/game-analyses/guess/status').flush({ engineAvailable: true, ownEngine: false, openGames: 0, maxGames: 5 });
    fixture.detectChanges();
    flushEvals(http, '/api/games/shared/tok/evals', noEvals);
    fixture.detectChanges();

    fixture.componentInstance.analyze();
    fixture.componentInstance.analyze();

    http.expectOne('/api/view-state/analyze.choice').flush({ mode: 'engine' });   // Vorgabe „mit Engine“ (0.855.0)
    expect(http.match({ method: 'POST', url: '/api/games/shared/tok/analyze' }).length).toBe(1);
  });

  it('shows the graph without login when the sharer analysed the game — and hides the button once it is done', async () => {
    const { fixture, http } = await setup(false);
    fixture.detectChanges();
    http.expectOne('/api/games/shared/tok').flush(sharedGame('white'));
    fixture.detectChanges();
    flushEvals(http, '/api/games/shared/tok/evals', { ...runningEvals, status: 'done' });
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('app-game-review .review')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('button.analyze')).toBeNull();
  });

  it('hands the moves to the review as UCI — the basis for Brilliant, Great and Miss', async () => {
    const { fixture, http } = await setup(false);
    fixture.detectChanges();
    http.expectOne('/api/games/shared/tok').flush(sharedGame('white'));
    fixture.detectChanges();
    flushEvals(http, '/api/games/shared/tok/evals', { ...runningEvals, status: 'done' });
    fixture.detectChanges();
    const review = fixture.debugElement.query(By.directive(GameReviewComponent)).componentInstance as GameReviewComponent;
    expect(review.ucis()).toEqual(['e2e4', 'c7c5']);
  });

  it('while the analysis runs, the button is disabled instead of queueing a second one', async () => {
    const { fixture, http } = await setup(true);
    fixture.detectChanges();
    http.expectOne('/api/games/shared/tok').flush(sharedGame('white'));
    http.expectOne('/api/game-analyses/guess/status').flush({ engineAvailable: true, ownEngine: false, openGames: 0, maxGames: 5 });
    fixture.detectChanges();
    flushEvals(http, '/api/games/shared/tok/evals', runningEvals);
    fixture.detectChanges();

    expect((fixture.nativeElement.querySelector('button.analyze') as HTMLButtonElement).disabled).toBeTrue();
  });

  it('analyze without an engine: the button is disabled instead of failing on click', async () => {
    const { fixture, http } = await setup(true);
    fixture.detectChanges();
    http.expectOne(req => req.url.startsWith('/api/games/shared/')).flush(sharedGame('white'));
    http.expectOne('/api/game-analyses/guess/status').flush({ engineAvailable: false, ownEngine: false, openGames: 0, maxGames: 5 });
    fixture.detectChanges();

    expect((fixture.nativeElement.querySelector('button.analyze') as HTMLButtonElement).disabled).toBeTrue();
    // UI-Sweep 2026-10-11 (r2-rg-analyze-disabled): der Grund steht sichtbar darunter, nicht nur im Tooltip.
    expect(fixture.nativeElement.querySelector('.analyze-no-engine')?.textContent).toContain('games.analyzeNoEngine');
    // a1-rk-shared-kopf-grund: Knopf und Grund in einer Hülle — das ⋮ bleibt Geschwister in der Knopfzeile.
    const wrap = fixture.nativeElement.querySelector('.header-actions > .analyze-wrap') as HTMLElement;
    expect(wrap.querySelector('button.analyze')).not.toBeNull();
    expect(wrap.querySelector('.analyze-no-engine')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('.header-actions > .analyze-no-engine')).toBeNull();
    expect(fixture.nativeElement.querySelector('.header-actions > .game-menu')).not.toBeNull();
    // Am PC (Karma 1 400 px) steht das ⋮ in derselben Zeile wie der Knopf, nicht darunter.
    const btn = (wrap.querySelector('button.analyze') as HTMLElement).getBoundingClientRect();
    const menu = (fixture.nativeElement.querySelector('.game-menu') as HTMLElement).getBoundingClientRect();
    expect(menu.top).toBeLessThan(btn.bottom);
  });

  // a1-rk-elo-verwaist: Name und Elo je Spieler als Einheit — „(Elo 1689)" bricht nicht allein in die nächste Zeile.
  it('wraps name and Elo of each player in one unit', async () => {
    const { fixture, http } = await setup();
    fixture.detectChanges();
    http.expectOne('/api/games/shared/tok').flush({ ...sharedGame('white'), white: 'kahalm', whiteElo: 1706, black: 'ukker1992', blackElo: 1689 });
    fixture.detectChanges();
    const pls = Array.from(fixture.nativeElement.querySelectorAll('.players > .pl')) as HTMLElement[];
    expect(pls.map(p => p.textContent!.trim())).toEqual(['kahalm (Elo 1706)', 'ukker1992 (Elo 1689)']);
    expect(getComputedStyle(pls[1]).display).toBe('inline-block');
    expect(getComputedStyle(pls[1].querySelector('.elo')!).whiteSpace).toBe('nowrap');
  });

  // 1.009.0: FIDE-Titel vom Server vor dem Namen, abgesetzt, mit geschütztem Leerzeichen gebunden; ohne Titel kein Abzeichen.
  it('shows the FIDE title before the name', async () => {
    const { fixture, http } = await setup();
    fixture.detectChanges();
    http.expectOne('/api/games/shared/tok').flush({ ...sharedGame('white'), white: 'Oberschmid, Patrik', whiteElo: 1867,
      black: 'Grötz, Harald', blackElo: 2249, whiteTitle: null, blackTitle: 'IM' });
    fixture.detectChanges();
    const pls = Array.from(fixture.nativeElement.querySelectorAll('.players > .pl')) as HTMLElement[];
    expect(pls.map(p => p.textContent!.trim())).toEqual(['Oberschmid, Patrik (Elo 1867)', 'IM\u00a0Grötz, Harald (Elo 2249)']);
    expect(pls[0].querySelector('.ptitle')).toBeNull();
    expect(pls[1].querySelector('.ptitle')!.textContent).toBe('IM');
  });

  // a1-rk-brettleiste-plus: die Leiste unter dem Brett ragt nicht über das Brett hinaus (angemeldet, mit „+") — geprüft
  // am kleinsten Brett (360 px, die Untergrenze des clamp), wo es am engsten wird.
  it('keeps the button bar below the board within the board width', async () => {
    const { fixture, http } = await setup(true);
    document.body.appendChild(fixture.nativeElement);
    fixture.detectChanges();
    http.expectOne('/api/games/shared/tok').flush(sharedGame('white'));
    fixture.detectChanges();
    (fixture.nativeElement.querySelector('.viewer') as HTMLElement).style.setProperty('--board-size', '360px');
    const wrap = (fixture.nativeElement.querySelector('.board-wrap') as HTMLElement).getBoundingClientRect();
    const nav = fixture.nativeElement.querySelector('.nav') as HTMLElement;
    expect(nav.querySelector('.nav-mark button')).withContext('„+" fehlt').not.toBeNull();
    const kids = Array.from(nav.children).map(c => c.getBoundingClientRect()).filter(r => r.width > 0);
    expect(Math.min(...kids.map(r => r.left))).toBeGreaterThanOrEqual(wrap.left - 0.5);
    expect(Math.max(...kids.map(r => r.right))).toBeLessThanOrEqual(wrap.right + 0.5);
    expect(Math.max(...kids.map(r => r.top))).toBeLessThan(Math.min(...kids.map(r => r.bottom)));   // eine Zeile
    const prev = (nav.querySelector('.nav-prev') as HTMLElement).getBoundingClientRect();
    expect(prev.width).toBeGreaterThanOrEqual(44);
    fixture.nativeElement.remove();
  });
  // ----- Eigene Partie als Seite (/games/:id, seit 0.513.0 — vorher ein Dialog) -----

  it('own mode: loads the game by id, uses the own analyze/evals urls, offers back and share', async () => {
    rememberGamesListView('online', false);
    const { fixture, http } = await setup(true, true);
    fixture.detectChanges();
    http.expectOne('/api/games/4').flush({
      id: 4, source: 'lichess', white: 'a', black: 'b', result: '0-1', shareToken: 'tok4', moveCount: 2,
      pgn: '[White "a"]\n[Black "b"]\n\n1. e4 c5 0-1', createdAt: '2026-07-16T00:00:00Z', ownerSide: 'black',
    });
    http.expectOne('/api/game-analyses/guess/status').flush({ engineAvailable: true, ownEngine: false, openGames: 0, maxGames: 5 });
    fixture.detectChanges();   // erst jetzt entsteht die Kurven-Komponente und fragt die Bewertungen ab
    flushEvals(http, '/api/games/4/evals', { status: 'none', analyzed: 0, total: 0, targetDepth: 0, plies: [], final: null });
    fixture.detectChanges();

    const el: HTMLElement = fixture.nativeElement;
    expect(fixture.componentInstance.flipped).toBeTrue();
    expect(el.querySelector('a.back')?.getAttribute('href')).toBe('/games?kind=online');   // Lasche, aus der man kam
    sessionStorage.removeItem(GAMES_LIST_VIEW_KEY);
    expect(el.querySelector('.header .analyze')).not.toBeNull();

    (el.querySelector('button.analyze') as HTMLButtonElement).click();   // ohne Rückfrage
    http.expectOne({ method: 'POST', url: '/api/games/4/analyze' }).flush({ analysis: { id: 9 }, reused: false });
    flushEvals(http, '/api/games/4/evals', { status: 'pending', analyzed: 0, total: 2, targetDepth: 20, plies: [], final: null });
    // „Teilen-Link kopieren“ steht seit UI-Sweep 2026-11-10 (d10-rk-partiekopf-fuenf-sekundaerknoepfe) im ⋮.
    (el.querySelector('.game-menu') as HTMLButtonElement).click();
    fixture.detectChanges();
    http.match('/api/engine/external').forEach(r => r.flush({ engines: [] }));
    expect(TestBed.inject(OverlayContainer).getContainerElement().querySelector('button.share-item')).not.toBeNull();
  });

  const OWN_PGN = '1. e4 {Gut.} e5 2. Nf3 Nc6 *';
  /** Eigene Partie öffnen; `mode` = Vorgabe im Profil. */
  async function openOwn(mode: string | null, query: Record<string, string> = {}, game: object = {}, evals: object = noEvals, view: object | null = null) {
    localStorage.removeItem('rookhub_game_tab');
    localStorage.removeItem('rookhub_board_view');
    const route = { snapshot: { paramMap: convertToParamMap({ id: '4' }), queryParamMap: convertToParamMap(query), data: { mode: 'own' } } };
    const { fixture, http } = await setup(true, true, [{ provide: ActivatedRoute, useValue: route }]);
    const page = fixture.componentInstance;
    spyOn(page as never, 'createLiveSession' as never).and.callFake(fakeLive as never);
    const nav = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    fixture.detectChanges();
    http.expectOne('/api/games/4').flush({ id: 4, source: 'pgn', white: 'a', black: 'b', result: '*', moveCount: 4, pgn: OWN_PGN,
      createdAt: '2026-07-16T00:00:00Z', ownerSide: 'white', ...game });
    fixture.detectChanges();
    flushEvals(http, '/api/games/4/evals', evals);
    http.match('/api/view-state/analyze.choice').forEach(r => r.flush({ mode }));
    http.match('/api/view-state/board.view').forEach(r => r.flush(view));
    fixture.detectChanges();
    return { fixture, http, page, nav, el: fixture.nativeElement as HTMLElement };
  }
  const doneEvals = { ...runningEvals, status: 'done' };

  it('own game: opens with evaluations only when the profile says “with engine”; the switch stays on the page', async () => {
    const { fixture, page, el, nav } = await openOwn('ask', {}, {}, doneEvals);
    const toggle = () => el.querySelector('button.evals-toggle') as HTMLButtonElement;
    expect(page.evalsShown()).toBeFalse();
    expect(page.bestArrows().length + Object.keys(page.moveMarks()).length).toBe(0);
    expect(page.moveBadge()).toBeNull();
    expect(el.querySelector('app-game-recap')).toBeNull();
    toggle().click();
    fixture.detectChanges();
    expect(toggle().getAttribute('aria-pressed')).toBe('true');
    expect(el.querySelector('app-game-recap')).not.toBeNull();
    expect(nav).not.toHaveBeenCalled();
    TestBed.resetTestingModule();
    expect((await openOwn('engine', {}, {}, doneEvals)).page.evalsShown()).toBeTrue();
    TestBed.resetTestingModule();
    expect((await openOwn('blind', {}, {}, doneEvals)).page.evalsShown()).toBeFalse();
  });

  it('own game: arrows in a comment show on the board and for the audience, only at their move', async () => {
    const { page } = await openOwn(null, {}, { pgn: '1. e4 {Gut. [%cal Gd2d4] [%csl Re4]} e5 2. Nf3 Nc6 *' });
    page.goToMove(0);
    const engine: never[] = [];
    expect(page.boardArrows(engine)).toEqual([{ from: 'd2', to: 'd4', brush: 'green' }, { from: 'e4', to: 'e4', brush: 'red' }]);
    expect(page.boardArrows(engine)).withContext('dieselbe Liste').toBe(page.boardArrows(engine));
    expect(page.presentView()?.arrows).toEqual([{ from: 'd2', to: 'd4', color: 'green' }, { from: 'e4', to: 'e4', color: 'red' }]);
    page.goToMove(1);
    expect(page.boardArrows(engine)).toBe(engine);
  });

  it('own game: evaluations stay off until the profile setting has arrived', async () => {
    const { fixture, http } = await setup(true, true);
    const page = fixture.componentInstance;
    fixture.detectChanges();
    http.expectOne('/api/games/4').flush({ id: 4, source: 'pgn', white: 'a', black: 'b', result: '*', moveCount: 4, pgn: OWN_PGN, createdAt: '2026-07-16T00:00:00Z' });
    fixture.detectChanges();
    flushEvals(http, '/api/games/4/evals', doneEvals);
    fixture.detectChanges();
    expect(page.evalsShown()).toBeFalse();
    expect(page.bestArrows()).toEqual([]);
    http.expectOne('/api/view-state/analyze.choice').flush({ mode: 'engine' });
    expect(page.evalsShown()).withContext('eigene Einstellung steht noch aus').toBeFalse();
    http.expectOne('/api/view-state/board.view').flush(null);
    expect(page.evalsShown()).toBeTrue();
  });

  it('own game: the old addresses ?blind=1 and ?ask=1 stay here, without asking and without analysing', async () => {
    for (const [query, mode, shown] of [[{ blind: '1' }, 'engine', false], [{ ask: '1' }, 'engine', true]] as const) {
      const { http, page, nav } = await openOwn(mode, query);
      expect(nav).toHaveBeenCalledOnceWith([], jasmine.objectContaining({ queryParams: { blind: null, ask: null }, replaceUrl: true }));
      expect(page.evalsShown()).toBe(shown);
      http.expectNone(r => r.method === 'POST' && r.url.endsWith('/analyze'));
      expect(document.querySelector('app-analyze-choice-dialog')).toBeNull();
      TestBed.resetTestingModule();
    }
  });

  it('own game: icons with a name instead of text, only “analyze” keeps its text', async () => {
    const { fixture, page, el } = await openOwn('ask');
    page.onBoardMove({ from: 'd2', to: 'd4', san: 'd4', fen: 'rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq - 0 1' });
    fixture.detectChanges();
    for (const c of ['live-toggle', 'evals-toggle', 'split-toggle', 'nav-game', 'room-btn', 'view-btn', 'to-analysis-btn', 'promote', 'remove']) {
      const b = el.querySelector('button.' + c)!;
      expect(b.querySelector('mat-icon')!.textContent!.trim()).withContext(c).toBe(b.textContent!.trim());
      expect(b.getAttribute('aria-label')).withContext(c).toBeTruthy();
    }
    expect(el.querySelector('button.analyze')!.textContent).toContain('games.analyze');
  });

  it('own game: keys for engine, evaluations, lines, notes and deleting; none of them in a text field', async () => {
    const { fixture, page, el } = await openOwn('ask', {}, {}, doneEvals);
    const press = (key: string, target: EventTarget = document.body, more: KeyboardEventInit = {}) => {
      const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...more });
      target.dispatchEvent(e);
      fixture.detectChanges();
      return e.defaultPrevented;
    };
    document.body.appendChild(fixture.nativeElement);
    press('w');
    expect(page.evalsShown()).toBeTrue();
    press('End');
    expect(page.service.currentMoveIndex).toBeGreaterThan(0);
    press('ArrowLeft', document.body, { shiftKey: true });
    expect(page.service.currentMoveIndex).toBe(-1);
    expect(press('Delete')).withContext('Partiezüge sind nicht löschbar').toBeFalse();
    expect(page.shortcuts()).not.toContain('removeLine');

    page.onBoardMove({ from: 'd2', to: 'd4', san: 'd4', fen: 'rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq - 0 1' });
    fixture.detectChanges();
    expect(page.shortcuts()).toEqual(jasmine.arrayContaining(['out', 'variantUp', 'removeLine', 'note', 'engine', 'evals', 'analysis']));
    press('ArrowUp');
    expect([page.study.shown(), page.service.currentMoveIndex]).toEqual([null, 0]);
    press('ArrowDown');
    expect(page.study.shown()?.san).toBe('d4');
    press('n');
    const field = el.querySelector('app-calc-annotate-card textarea')!;
    expect(document.activeElement).withContext('n geht ins Kommentarfeld').toBe(field);
    expect([press('w', field), press('Delete', field), page.evalsShown(), page.study.shown()?.san]).toEqual([false, false, true, 'd4']);
    press('Delete', document.body, { repeat: true });
    expect(page.study.shown()?.san).withContext('gehaltene Taste löscht nicht weiter').toBe('d4');
    press('Delete');
    expect(page.study.view()).toBeNull();
    press('e');
    expect(page.liveOn()).toBeTrue();
    fixture.nativeElement.remove();
  });

  it('own game: a move is saved as a variation without the engine; looking around saves nothing', async () => {
    const { fixture, http, page, el } = await openOwn('ask');
    http.expectNone(r => r.url.startsWith('/api/line-studies'));
    expect(el.querySelector('app-game-study-head')!.textContent).toContain('games.study.state.new');
    const back = () => el.querySelector('button.nav-game') as HTMLButtonElement;
    expect(back().disabled).toBeTrue();
    page.service.goToStart();
    fixture.detectChanges();
    page.onBoardMove({ from: 'd2', to: 'd4', san: 'd4', fen: 'rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq - 0 1' });
    fixture.detectChanges();
    expect(el.querySelector('app-game-study-head')!.textContent).toContain('games.study.state.saving');
    expect(page.liveOn()).toBeFalse();
    expect(back().disabled).toBeFalse();
    page.flushStudy();
    const put = http.expectOne({ method: 'PUT', url: '/api/line-studies' });
    expect(put.request.body.createOnly).toBeTrue();
    put.flush('x', { status: 500, statusText: 'x' });
    fixture.detectChanges();
    const retry = el.querySelector('app-game-study-head button.failed') as HTMLButtonElement;
    expect(retry.textContent).toContain('games.study.state.failed');
    retry.click();
    http.expectOne({ method: 'PUT', url: '/api/line-studies' }).flush({ id: 1, revealed: false, analyzed: 0, total: 0 });
    fixture.detectChanges();
    expect(el.querySelector('app-game-study-head')!.textContent).toContain('games.study.state.saved');
    expect(el.querySelector('.var-move.active')!.textContent!.trim()).toBe('1.d4');
  });

  it('own game: notes and deleting from the move list, with undo; game moves cannot be deleted', async () => {
    const { fixture, page, el } = await openOwn('ask');
    const btn = (c: string) => el.querySelector(`app-game-study-tools button.${c}`) as HTMLButtonElement;
    page.service.goToStart();
    fixture.detectChanges();
    expect(btn('remove')).withContext('Partiezug').toBeNull();
    page.onBoardMove({ from: 'd2', to: 'd4', san: 'd4', fen: 'rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq - 0 1' });
    fixture.detectChanges();
    (el.querySelector('app-calc-annotate-card .calc-sym') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el.querySelector('.var-move')!.textContent!.trim()).toMatch(/^1\.d4[!?]+$/);
    expect(el.querySelector('app-calc-annotate-card .calc-sym--on')).not.toBeNull();
    const text = el.querySelector('app-calc-annotate-card textarea') as HTMLTextAreaElement;
    text.value = 'Mein Plan'; text.dispatchEvent(new Event('input'));
    page.backToGame();                       // Entwurf gehört dem Variantenzug, nicht dem Zug danach
    fixture.detectChanges();
    text.dispatchEvent(new Event('blur'));
    fixture.detectChanges();
    expect(el.querySelector('.var-cmt')!.textContent).toBe('Mein Plan');
    (el.querySelector('.var-move') as HTMLButtonElement).click();
    fixture.detectChanges();
    const snack = spyOn(TestBed.inject(SnackbarService), 'show').and.returnValue({ onAction: () => new BehaviorSubject(undefined), dismiss: () => undefined } as never);
    btn('remove').click();
    fixture.detectChanges();
    expect(snack).toHaveBeenCalledWith('games.study.removed', jasmine.objectContaining({ action: 'common.undo' }));
    expect(el.querySelector('.var-move')).withContext('gleich zurückgenommen').not.toBeNull();
  });

  it('own game: a comment draft survives a move on the board and leaving; the board stays the same element', async () => {
    const { fixture, http, page, el } = await openOwn('ask');
    page.service.goToStart();
    fixture.detectChanges();
    const board = el.querySelector('.board-wrap app-chess-board');
    const move = (from: string, to: string, san: string, fen: string) => { page.onBoardMove({ from, to, san, fen }); fixture.detectChanges(); };
    const type = (t: string) => {
      const f = el.querySelector('app-calc-annotate-card textarea') as HTMLTextAreaElement;
      f.value = t; f.dispatchEvent(new Event('input')); fixture.detectChanges();
    };
    move('d2', 'd4', 'd4', 'rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq - 0 1');
    expect(el.querySelector('.board-wrap app-chess-board')).toBe(board);
    type('erster');
    move('d7', 'd5', 'd5', 'rnbqkbnr/ppp1pppp/8/3p4/3P4/8/PPP1PPPP/RNBQKBNR w KQkq - 0 2');   // ohne blur
    type('zweiter');
    page.flushStudy();
    const tree = JSON.stringify(http.expectOne({ method: 'PUT', url: '/api/line-studies' }).request.body.tree);
    expect(tree).toContain('erster');
    expect(tree).toContain('zweiter');
  });

  it('own game: moves, review and lookup as tabs on the right; the comment line is no tab, the last tab is remembered', async () => {
    const { fixture, page, el } = await openOwn('ask', {}, {}, doneEvals);
    const tab = (id: string) => el.querySelector(`[role=tab][data-tab=${id}]`) as HTMLButtonElement;
    const panel = (id: string) => el.querySelector('#game-panel-' + id) as HTMLElement;
    const visible = (e: HTMLElement) => getComputedStyle(e).display !== 'none';
    const chosen = () => ['moves', 'review', 'lookup'].filter(id => tab(id).getAttribute('aria-selected') === 'true' && visible(panel(id)));
    expect(chosen()).toEqual(['moves']);
    expect(el.querySelector('app-game-study-tabs app-calc-annotate-card')).toBeNull();
    expect(panel('lookup').querySelector('app-similar-games')).not.toBeNull();
    expect(el.querySelector('app-game-review .review')).withContext('bleibt im DOM').not.toBeNull();
    page.mistakes.set({ white: [{ ply: 1 } as never], black: [] });
    tab('review').click();
    fixture.detectChanges();
    expect(chosen()).toEqual(['review']);
    expect(visible(panel('moves'))).toBeFalse();
    expect((el.querySelector('app-calc-annotate-card textarea') as HTMLElement).offsetParent).withContext('am PC immer da').not.toBeNull();
    expect(localStorage.getItem('rookhub_game_tab')).toBe('review');
    expect(getComputedStyle(el.querySelector('app-game-review')!).display).withContext('Bewertungen aus').toBe('none');
    expect(panel('review').querySelector('button.mistakes')).not.toBeNull();
    (el.querySelector('.evals-show') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(getComputedStyle(el.querySelector('app-game-review')!).display).not.toBe('none');
    expect(el.querySelector('app-game-review app-eval-graph')).not.toBeNull();
    expect(el.querySelector('app-game-review button.title')).toBeNull();

    // → wechselt den Reiter und blättert nicht zusätzlich in der Partie.
    const at = page.service.currentMoveIndex;
    tab('review').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
    fixture.detectChanges();
    expect([chosen(), page.service.currentMoveIndex]).toEqual([['lookup'], at]);
    localStorage.removeItem('rookhub_game_tab');
  });

  it('own game: in a narrow column the tab names stand below their icon instead of breaking inside a word', async () => {
    const { el } = await openOwn('ask');
    const tabs = el.querySelector('app-game-study-tabs') as HTMLElement, button = el.querySelector('[data-tab=lookup]') as HTMLElement;
    tabs.style.width = '280px';
    expect(getComputedStyle(button).flexDirection).toBe('column');
    tabs.style.width = '410px';
    expect(getComputedStyle(button).flexDirection).toBe('row');
  });

  it('own game: the comment field takes several lines (Enter is a new line)', async () => {
    const { el } = await openOwn('ask');
    const field = el.querySelector('.notes-section app-calc-annotate-card textarea') as HTMLTextAreaElement;
    const enter = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true, bubbles: true });
    field.dispatchEvent(enter);
    expect(enter.defaultPrevented).toBeFalse();
  });

  it('own game: switches sit below the board, the live engine above the tabs; the head says what is saved', async () => {
    const { fixture, el } = await openOwn('ask');
    expect(el.querySelector('.moves-top')).toBeNull();
    (el.querySelector('.nav button.live-toggle') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(Array.from(el.querySelector('.moves-top')!.children).map(x => x.tagName.toLowerCase())).toEqual(['app-live-engine-panel']);
    expect(el.querySelector('.side-section > app-live-engine-panel')).toBeNull();
    expect(el.querySelector('.moves-section > app-game-study-head')!.textContent).toContain('games.study.state.new');
  });

  const D4 = { from: 'd2', to: 'd4', san: 'd4', fen: 'rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq - 0 1' };
  const D5 = { from: 'd7', to: 'd5', san: 'd5', fen: 'rnbqkbnr/ppp1pppp/8/3p4/3P4/8/PPP1PPPP/RNBQKBNR w KQkq - 0 2' };
  const C4 = { from: 'c2', to: 'c4', san: 'c4', fen: 'rnbqkbnr/pppppppp/8/8/2P5/8/PP1PPPPP/RNBQKBNR b KQkq - 0 1' };

  it('own game: the comment field names the move, also above the board', async () => {
    const { fixture, page, el } = await openOwn('ask');
    page.service.goToStart();
    fixture.detectChanges();
    const field = () => el.querySelector('app-calc-annotate-card textarea') as HTMLTextAreaElement;
    expect([field().placeholder, el.querySelector('.board-name')!.textContent]).toEqual(['games.study.commentStart', 'gameAnalysis.startPosition']);
    page.onBoardMove(D4);
    fixture.detectChanges();
    expect(el.querySelector('.board-name')!.textContent).toBe('1.d4');
    expect(field().placeholder).toBe('games.study.commentTo');
    expect(el.querySelector('.move.active')).toBeNull();   // Ausgangsstellung: kein Partiezug
    page.backToGame(); page.goToMove(0); page.onBoardMove({ ...D5, fen: 'rnbqkbnr/ppp1pppp/8/3p4/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2' });
    fixture.detectChanges();
    expect(el.querySelector('.board-name')!.textContent).toBe('1…d5');
    expect(el.querySelector('.move.active')!.classList).withContext('Partiezug nur blass').toContain('fork');
  });

  it('own game: second board shows the variation next to the game; a move on the first board starts a new one', async () => {
    const { fixture, page, el } = await openOwn('ask');
    page.service.goToStart();
    page.onBoardMove(D4);
    fixture.detectChanges();
    const first = el.querySelector('.board-wrap app-chess-board');
    (el.querySelector('button.split-toggle') as HTMLButtonElement).click();
    fixture.detectChanges();
    const fens = () => fixture.debugElement.queryAll(By.directive(ChessBoardComponent)).map(d => (d.componentInstance as ChessBoardComponent).fen.split(' ')[0]);
    const start = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR';
    expect(fens()).toEqual([start, D4.fen.split(' ')[0]]);
    expect(el.querySelector('.board-wrap app-chess-board')).withContext('bleibt dasselbe Element').toBe(first);
    page.onBoardMove(D5);
    fixture.detectChanges();
    expect(fens()[1]).toBe(D5.fen.split(' ')[0]);
    page.onFirstBoardMove(C4);
    fixture.detectChanges();
    expect(fens()).toEqual([start, C4.fen.split(' ')[0]]);
    expect(page.study.view()!.variations[0].length).withContext('zweite Variante, die erste bleibt').toBe(2);
    expect(page.liveOn()).toBeFalse();
  });

  it('own game: a pinned position stays on the second board while the first one moves on', async () => {
    const { fixture, page, el } = await openOwn('ask');
    page.service.goToStart();
    page.onBoardMove(D4);
    key('x'); fixture.detectChanges();
    const second = () => fixture.debugElement.query(By.directive(SecondBoardComponent)).componentInstance as SecondBoardComponent;
    expect([page.view.split(), second().mode(), second().fen()]).toEqual([true, 'pin', D4.fen]);
    page.backToGame(); page.service.goToEnd(); fixture.detectChanges();
    expect(second().fen()).toBe(D4.fen);
    expect(el.querySelector('app-second-board .name')!.textContent).toBe('1.d4');
    expect(el.querySelector('.board-name')!.textContent).toBe('2…Nc6');
    key('z'); fixture.detectChanges();
    expect(el.querySelector('app-second-board')).toBeNull();
    key('2'); expect(page.tabs.active()).toBe('review');
    key('1'); expect(page.tabs.active()).toBe('moves');
  });

  it('own game: opens the way it was adjusted for this device; that beats the profile setting', async () => {
    const { page, el } = await openOwn('blind', {}, {}, noEvals, { ownGames: { pc: { evals: true, split: true, tab: 'lookup', splitSize: 300 }, phone: { evals: false } } });
    expect([page.evalsShown(), page.view.split(), page.tabs.active()]).toEqual([true, true, 'lookup']);
    expect(localStorage.getItem('rookhub_game_tab')).withContext('keine eigene Wahl').toBeNull();
    expect((el.querySelector('.viewer') as HTMLElement).style.getPropertyValue('--hand')).toBe('300px');
  });

  // Partie mit Varianten hochgeladen: die Zugliste zeigte nur die gespielten Züge und einen Weg in die Analyse gab es nur im ⋮
  it('own analysis: variations in the move list, a click shows them on the board, button opens the analysis at this move', async () => {
    const { fixture, http } = await setup(true, true);
    const page = fixture.componentInstance;
    spyOn(page as never, 'createLiveSession' as never).and.callFake(fakeLive as never);
    const nav = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    fixture.detectChanges();
    const pgn = '1. e4 {Gut. 1. d4 d5} e5 2. Nf3 Nc6 *';
    http.expectOne('/api/games/4').flush({ id: 4, source: 'pgn', white: 'a', black: 'b', result: '*', moveCount: 4, pgn,
      createdAt: '2026-07-16T00:00:00Z', hasAnalysisTree: true });
    const tree = parsePgnTree('1. e4 $1 {Gut.} (1. d4 d5 2. c4) 1... e5 2. Nf3 (2. f4 $5 exf4) 2... Nc6 *')!;
    const req = http.expectOne(r => r.url.startsWith('/api/line-studies'));
    expect(req.request.method).toBe('GET');
    expect(req.request.params.get('analyze')).withContext('nur lesen').toBe('false');
    req.flush({ id: 1, gameKey: 'k', startFen: tree.root.fen, title: null, tree: toDto(tree.root).tree, current: -1, revealed: false, analyzed: 0, total: 0 });
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    const vars = () => Array.from(el.querySelectorAll<HTMLButtonElement>('.moves-section .var-move'));
    expect(vars().map(v => v.textContent!.trim())).toEqual(['1.d4', 'd5', '2.c4', '2.f4!?', 'exf4']);
    expect(el.querySelector('.moves-section .comment-row')!.textContent!.trim()).withContext('ohne eingefaltete Variante').toBe('Gut.');
    expect(el.querySelector('.moves-section .move .note')!.textContent).toBe('!');

    page.service.goToEnd();
    fixture.detectChanges();
    vars()[3].click(); fixture.detectChanges(); fixture.detectChanges();
    expect(page.positionFen()).toContain('PPPP2PP');           // f2-f4 steht auf dem Brett
    expect(page.service.currentMoveIndex).toBe(1);              // die Partie steht am Abzweig
    expect(el.querySelector('.engine-line-bar')).withContext('steht in der Zugliste').toBeNull();
    expect(vars()[3].classList).toContain('active');
    key('ArrowRight'); fixture.detectChanges();
    expect(vars().filter(v => v.classList.contains('active')).map(v => v.textContent!.trim())).toEqual(['exf4']);
    key('Escape'); fixture.detectChanges();
    expect(vars().some(v => v.classList.contains('active'))).toBeFalse();

    // Der Zug, an dem die Variante abzweigt: die Partie steht schon dort, der Klick muss trotzdem zu ihm führen.
    vars()[4].click(); fixture.detectChanges(); fixture.detectChanges();
    expect(page.positionFen()).toContain('4Pp2');
    el.querySelectorAll<HTMLButtonElement>('.moves-section .move')[page.service.currentMoveIndex].click();
    fixture.detectChanges(); fixture.detectChanges();
    expect(vars().some(v => v.classList.contains('active'))).toBeFalse();
    expect([page.positionFen(), page.service.currentMoveIndex]).toEqual([page.service.currentFen, 1]);

    el.querySelector<HTMLButtonElement>('.to-analysis-btn')!.click();
    expect(nav).toHaveBeenCalledWith(['/analysis'], jasmine.objectContaining({ state: { pgn, ply: 2 } }));
  });

  it('own analysis: a loading error keeps the plain game', async () => {
    const { fixture, http } = await setup(true, true);
    fixture.detectChanges();
    http.expectOne('/api/games/4').flush({ id: 4, source: 'pgn', white: 'a', black: 'b', result: '*', moveCount: 2, pgn: '1. e4 e5 *',
      createdAt: '2026-07-16T00:00:00Z', hasAnalysisTree: true });
    http.expectOne(r => r.url.startsWith('/api/line-studies')).flush('x', { status: 500, statusText: 'x' });
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelectorAll('.moves-section .move').length).toBe(2);
    expect(el.querySelector('.var-move')).toBeNull();
  });

  it('own mode: a missing game says so (not the „shared link" text) and leads back to my games', async () => {
    const { fixture, http } = await setup(true, true);
    fixture.detectChanges();
    http.expectOne('/api/games/4').flush('nope', { status: 404, statusText: 'Not Found' });
    fixture.detectChanges();
    expect(fixture.componentInstance.notFound).toBeTrue();
    expect(fixture.componentInstance.shortcuts()).withContext('ohne Partie keine Tastenkürzel (d16)').toEqual([]);
    const key = new KeyboardEvent('keydown', { key: 'ArrowRight', cancelable: true });
    fixture.componentInstance.onKeyDown(key);
    expect(key.defaultPrevented).toBeFalse();
    expect(fixture.componentInstance.errorKind).toBe('missing');
    expect(fixture.componentInstance.notFoundKey).toBe('games.notFound');
    expect(fixture.nativeElement.querySelector('app-share-unavailable .gate-actions a.to-games')?.getAttribute('href')).toBe('/games');
    expect(fixture.nativeElement.querySelector('a.to-home')).toBeNull();
  });

  // a1-rk-vereinspartie-fehler-sackgasse: ohne Vereinszugang (403) eine Sperrkarte mit Klartext und Weg zurück.
  it('club game without access: lock card with plain text and a way home', async () => {
    await TestBed.configureTestingModule({
      imports: [SharedGameComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: AuthService, useValue: { isLoggedIn: true, has: () => false } },
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap({ id: '12' }), data: { mode: 'club' } } } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(SharedGameComponent);
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    http.expectOne('/api/league/club/games/12').flush('no', { status: 403, statusText: 'Forbidden' });
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(fixture.componentInstance.errorKind).toBe('locked');
    expect(el.querySelector('app-share-unavailable mat-icon')?.textContent).toBe('lock');
    expect(el.querySelector('app-share-unavailable p')?.textContent).toContain('games.clubNoAccess');
    expect(el.querySelector('.gate-actions a.to-home')?.getAttribute('href')).toBe('/');
    expect(el.querySelector('app-load-error')).toBeNull();
  });

  // a1-rk-vereinspartie-fehler-sackgasse: Netz/Server-Fehler → „Erneut versuchen" statt einer stummen Karte.
  it('server error: shows the load error with retry, and retry loads the game', async () => {
    const { fixture, http } = await setup();
    fixture.detectChanges();
    http.expectOne('/api/games/shared/tok').flush('boom', { status: 503, statusText: 'Unavailable' });
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(fixture.componentInstance.errorKind).toBe('failed');
    expect(el.querySelector('app-load-error')?.textContent).toContain('games.loadError');
    expect(el.querySelector('.empty-state')).toBeNull();
    (el.querySelector('app-load-error button.retry') as HTMLButtonElement).click();
    http.expectOne('/api/games/shared/tok').flush(sharedGame('white'));
    fixture.detectChanges();
    expect(fixture.componentInstance.notFound).toBeFalse();
    expect(el.querySelector('.viewer')).not.toBeNull();
  });
  // ----- „Kurz erzählt" (0.541.0) -----

  it('shows the recap the share link brings along — and does not ask for it again', async () => {
    const { fixture, http } = await setup();
    fixture.detectChanges();
    http.expectOne(req => req.url.startsWith('/api/games/shared/')).flush({ ...sharedGame('white'), recap: 'b gewinnt nach 1...c5.' });
    fixture.detectChanges();

    const recap = fixture.nativeElement.querySelector('p.recap') as HTMLElement;
    expect(recap.textContent).toContain('b gewinnt nach 1...c5.');
    fixture.componentInstance.reviewStatus.set('done');
    fixture.detectChanges();
    http.expectNone(req => req.url.endsWith('/recap'));
  });

  // Auf-/Zuklappen samt sichtbarem „Mehr": game-recap.component.spec.ts.

  // UI-Sweep v1 (v1-rk-first-view-lead-long-mobile): „Originalpartie öffnen" und „Teilen-Link kopieren" stehen am Handy
  // im ⋮ statt als eigene Knöpfe; seit UI-Sweep 2026-11-10 (d10-rk-partiekopf-fuenf-sekundaerknoepfe) auf allen Breiten.
  it('offers the original and the share link only in the ⋮ menu, on every width', async () => {
    const handoff = { leagueHubUrl: 'https://leaguehub.example' };
    const { fixture, http } = await setup(true, true, [{ provide: HandoffService, useValue: handoff }], ['league.contribute']);
    fixture.detectChanges();
    http.expectOne('/api/games/4').flush({
      id: 4, source: 'lichess', white: 'a', black: 'b', result: '0-1', shareToken: 'tok4', moveCount: 2,
      sourceUrl: 'https://lichess.org/abc',
      pgn: '[White "a"]\n[Black "b"]\n\n1. e4 c5 0-1', createdAt: '2026-07-16T00:00:00Z', ownerSide: 'black',
    });
    http.expectOne('/api/game-analyses/guess/status').flush({ engineAvailable: true, ownEngine: false, openGames: 0, maxGames: 5 });
    fixture.detectChanges();
    flushEvals(http, '/api/games/4/evals', { status: 'none', analyzed: 0, total: 0, targetDepth: 0, plies: [], final: null });
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector('.header-actions > a.original')).toBeNull();
    expect(el.querySelector('.header-actions > button.share')).toBeNull();
    (el.querySelector('.game-menu') as HTMLButtonElement).click();
    fixture.detectChanges();
    http.match('/api/engine/external').forEach(r => r.flush({ engines: [] }));
    // Eigener Container dieses Tests — ein liegengebliebener aus einem früheren Test ließ den Test kippen.
    const overlay = TestBed.inject(OverlayContainer).getContainerElement();
    const original = overlay.querySelector('a.original-item') as HTMLAnchorElement;
    // d16: zwei Einträge trugen dasselbe Gruppensymbol — es steht nur noch am gemeinsamen Analysieren.
    const icons = Array.from(overlay.querySelectorAll('[mat-menu-item]'), i => ({ icon: i.querySelector('mat-icon')?.textContent, text: i.textContent }));
    expect(icons.filter(i => i.icon === 'groups').length).toBe(1);
    expect(icons.find(i => i.text!.includes('games.clubImport'))!.icon).toBe('storage');
    expect(fixture.componentInstance.shortcuts()).toContain('next');
    expect(original.classList).not.toContain('narrow-only');
    expect(original.getAttribute('href')).toBe('https://lichess.org/abc');
    const share = spyOn(fixture.componentInstance, 'share');
    (overlay.querySelector('button.share-item') as HTMLButtonElement).click();
    expect(share).toHaveBeenCalled();
  });

  it('own mode: fetches the recap once the analysis is done and asks again while it is being written', async () => {
    const { fixture, http } = await setup(true, true);
    fixture.detectChanges();
    http.expectOne('/api/games/4').flush({
      id: 4, source: 'lichess', white: 'a', black: 'b', result: '0-1', shareToken: 'tok4', moveCount: 2,
      pgn: '[White "a"]\n[Black "b"]\n\n1. e4 c5 0-1', createdAt: '2026-07-16T00:00:00Z', ownerSide: 'black',
    });
    http.expectOne('/api/view-state/analyze.choice').flush({ mode: 'engine' });   // nur mit sichtbaren Bewertungen
    http.expectOne('/api/view-state/board.view').flush(null);
    fixture.detectChanges();
    const page = fixture.componentInstance;
    http.expectNone('/api/games/4/recap');   // vor der fertigen Analyse gibt es nichts zu erzählen

    jasmine.clock().install();
    try {
      page.reviewStatus.set('done');
      fixture.detectChanges();
      http.expectOne('/api/games/4/recap').flush({ available: true, hasAnalysis: true, text: null, pending: true });
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('p.recap')).toBeNull();

      jasmine.clock().tick(15_000);
      http.expectOne('/api/games/4/recap').flush({ available: true, hasAnalysis: true, text: 'b gewinnt nach 1...c5.', pending: false });
      fixture.detectChanges();
      expect((fixture.nativeElement.querySelector('p.recap') as HTMLElement).textContent).toContain('b gewinnt nach 1...c5.');
    } finally {
      jasmine.clock().uninstall();
    }
  });

  it('own mode: no model on our own hardware — asks once, then leaves it', async () => {
    const { fixture, http } = await setup(true, true);
    fixture.detectChanges();
    http.expectOne('/api/games/4').flush({
      id: 4, source: 'lichess', white: 'a', black: 'b', result: '0-1', shareToken: 'tok4', moveCount: 2,
      pgn: '[White "a"]\n[Black "b"]\n\n1. e4 c5 0-1', createdAt: '2026-07-16T00:00:00Z',
    });
    http.expectOne('/api/view-state/analyze.choice').flush({ mode: 'engine' });
    http.expectOne('/api/view-state/board.view').flush(null);
    jasmine.clock().install();
    try {
      fixture.componentInstance.reviewStatus.set('done');
      fixture.detectChanges();
      http.expectOne('/api/games/4/recap').flush({ available: false, hasAnalysis: true, text: null, pending: false });
      jasmine.clock().tick(60_000);
      fixture.componentInstance.reviewStatus.set('running');
      fixture.detectChanges();
      fixture.componentInstance.reviewStatus.set('done');
      fixture.detectChanges();
      http.expectNone('/api/games/4/recap');
    } finally {
      jasmine.clock().uninstall();
    }
  });

  // Wunsch 2026-10-10: ein teilbarer Link, der für die gewählte Farbe direkt das Fehler-Nachspielen öffnet (an-/abgemeldet).
  it('?train=black opens the mistakes training for Black by itself, once the analysis has tasks for that side', async () => {
    await TestBed.configureTestingModule({
      imports: [SharedGameComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: AuthService, useValue: { isLoggedIn: false, has: () => false } },
        { provide: ActivatedRoute, useValue: { snapshot: {
          paramMap: convertToParamMap({ token: 'tok' }), queryParamMap: convertToParamMap({ train: 'black' }), data: {} } } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(SharedGameComponent);
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    http.expectOne(req => req.url.startsWith('/api/games/shared/')).flush({
      ...sharedGame('white'), pgn: '[White "a"]\n[Black "b"]\n\n1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 1-0',
    });
    fixture.detectChanges();
    const game = fixture.componentInstance;
    expect(game.mistakeSide()).toBe('black');                 // schlägt die Seite des Besitzers (Weiß)
    expect(game.training()).toBeNull();                        // noch keine Aufgaben → noch kein Training

    const fenBefore = game.service.currentGame!.fens[5];
    const mistake = {
      ply: 5, white: false, cls: 'blunder', fenBefore, playedSan: 'Nf6', playedUci: 'g8f6',
      bestUci: 'g7g6', bestSan: 'g6', acceptUci: ['g7g6'], acceptSan: ['g6'],
      evalBefore: { cp: 30 }, evalAfter: { cp: 900 }, lostPercent: 40,
    } as never;
    game.mistakes.set({ white: [], black: [mistake] });
    fixture.detectChanges();
    expect(game.training()).not.toBeNull();
    expect(game.training()!.side()).toBe('black');
    game.endTraining();
    game.mistakes.set({ white: [], black: [mistake] });
    fixture.detectChanges();
    expect(game.training()).toBeNull();                        // nur einmal von selbst
  });

  // Wunsch 2026-10-10: die Partie öffentlich teilen, aber mit dem Text aus einem Roast (0.742.0).
  it('?roast=42 shows the released roast above the game instead of the recap', async () => {
    await TestBed.configureTestingModule({
      imports: [SharedGameComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: AuthService, useValue: { isLoggedIn: false, has: () => false } },
        { provide: ActivatedRoute, useValue: { snapshot: {
          paramMap: convertToParamMap({ token: 'tok' }), queryParamMap: convertToParamMap({ roast: '42' }), data: {} } } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(SharedGameComponent);
    const http = TestBed.inject(HttpTestingController);
    const el = fixture.nativeElement as HTMLElement;
    fixture.detectChanges();
    http.expectOne(req => req.url === '/api/games/shared/tok').flush({ ...sharedGame('white'), recap: 'Kurz erzählt.' });
    http.expectOne('/api/games/shared/tok/roasts/42')
      .flush({ id: 42, shared: true, style: 'cheeky', language: 'en', text: 'Qh5 again? Bold.', createdAt: '' });
    fixture.detectChanges();
    expect(el.querySelector('.recap.roast')!.textContent).toContain('Qh5 again? Bold.');
    expect(el.textContent).not.toContain('Kurz erzählt.');
  });

  it('the owner copies a training link per side; his own shared link keeps ?train= when it redirects', async () => {
    const { fixture } = await setup(true, true);
    const page = fixture.componentInstance;
    page.shareToken = 'abc';
    expect(page.trainingShareUrl('white')).toMatch(/\/g\/abc\?train=white$/);
    const written: string[] = [];
    spyOnProperty(navigator, 'clipboard', 'get').and.returnValue({ writeText: (t: string) => { written.push(t); return Promise.resolve(); } } as never);
    page.shareTraining('black');
    expect(written[0]).toMatch(/\/g\/abc\?train=black$/);
    await new Promise(r => setTimeout(r));   // Bestätigung erst nach dem Schreiben, noch im Test
  });

  // Gewuenscht 2026-09-24: „Eigene Fehler nachspielen" auf dem Brett der Seite statt in einem Dialog mit eigenem Brett.
  it('replays the mistakes on the page board — no dialog, tap zones gone, the move list follows the task', async () => {
    const { fixture, http } = await setup();
    fixture.detectChanges();
    http.expectOne(req => req.url.startsWith('/api/games/shared/')).flush({
      ...sharedGame('white'), pgn: '[White "a"]\n[Black "b"]\n\n1. e4 e5 2. Qh5 Nc6 0-1',
    });
    fixture.detectChanges();
    const game = fixture.componentInstance;
    const el = fixture.nativeElement as HTMLElement;
    const fenBefore = game.service.currentGame!.fens[2];
    const mistake = {
      ply: 2, white: true, cls: 'blunder', fenBefore, playedSan: 'Qh5', playedUci: 'd1h5',
      bestUci: 'g1f3', bestSan: 'Nf3', acceptUci: ['g1f3', 'b1c3'], acceptSan: ['Nf3', 'Nc3'],
      evalBefore: { cp: 30 }, evalAfter: { cp: -250 }, lostPercent: 24,
    } as never;
    game.mistakes.set({ white: [mistake], black: [] });
    fixture.detectChanges();
    expect(el.querySelectorAll('.board-tapnav').length).toBe(1);

    game.trainMistakes();
    fixture.detectChanges();

    expect(document.querySelector('mat-dialog-container')).toBeNull();
    expect(el.querySelector('app-mistakes-trainer')).not.toBeNull();
    expect(el.querySelectorAll('app-chess-board').length).toBe(1);
    // 0.969.0: im Training nur Brett + Trainer. Der Trainer steht in einer eigenen Spalte NEBEN der Brettspalte; Zugliste,
    // Repertoires und Meisterpartien sind aus dem DOM, der Rückblick bleibt (liefert die Aufgaben) und ist per CSS versteckt.
    expect(el.querySelector('.body')!.classList).toContain('training');
    expect(el.querySelector('.board-section app-mistakes-trainer')).toBeNull();
    expect(el.querySelector('.body > .train-section > app-mistakes-trainer')).not.toBeNull();
    expect(el.querySelector('.moves-section')).toBeNull();
    expect(el.querySelector('app-move-list')).toBeNull();
    expect(el.querySelector('app-position-repertoires')).toBeNull();
    expect(el.querySelector('app-similar-games')).toBeNull();
    expect(el.querySelector('.side-section app-game-review')).not.toBeNull();
    expect(getComputedStyle(el.querySelector('.side-section') as HTMLElement).display).toBe('none');
    // Karma läuft 1 400 px breit: der Trainer steht rechts vom Brett, auf dessen Höhe.
    const boardBox = (el.querySelector('.board-wrap') as HTMLElement).getBoundingClientRect();
    const trainBox = (el.querySelector('.train-section') as HTMLElement).getBoundingClientRect();
    if (window.innerWidth >= 1280) {
      expect(trainBox.left).toBeGreaterThanOrEqual(boardBox.right);
      expect(Math.abs(trainBox.top - boardBox.top)).toBeLessThan(4);
    }
    expect(el.querySelectorAll('.board-tapnav').length).toBe(0);   // im Training gehört jeder Tipp dem Trainer-Brett
    expect(el.querySelector('button.mistakes')).toBeNull();
    expect(game.training()!.boardFen()).toBe(fenBefore);
    expect(game.training()!.playable()).toBeTrue();
    expect(game.service.currentMoveIndex).toBe(1);              // Zugliste steht auf der Stellung VOR dem Fehler

    game.onTrainingMove({ from: 'b1', to: 'c3', san: 'Nc3', fen: 'danach' });
    expect(game.training()!.phase()).toBe('right');              // gleichwertiger Zug zaehlt

    game.endTraining();
    fixture.detectChanges();
    expect(el.querySelector('app-mistakes-trainer')).toBeNull();
    expect(el.querySelectorAll('.board-tapnav').length).toBe(1);
    // … und nach dem Beenden steht alles wieder da.
    expect(el.querySelector('.body')!.classList).not.toContain('training');
    expect(el.querySelector('.train-section')).toBeNull();
    expect(el.querySelector('.moves-section app-move-list')).not.toBeNull();
    expect(el.querySelector('app-position-repertoires')).not.toBeNull();
    expect(el.querySelector('app-similar-games')).not.toBeNull();
    expect(getComputedStyle(el.querySelector('.side-section') as HTMLElement).display).not.toBe('none');
  });

  it('arrow keys do not page through the game while training', async () => {
    const { fixture, http } = await setup();
    fixture.detectChanges();
    http.expectOne(req => req.url.startsWith('/api/games/shared/')).flush(sharedGame('white'));
    const game = fixture.componentInstance;
    game.mistakes.set({ white: [{ ply: 1, fenBefore: game.service.currentGame!.fens[1], acceptUci: [], acceptSan: [] } as never], black: [] });
    game.trainMistakes();
    const before = game.service.currentMoveIndex;

    game.onKeyDown(new KeyboardEvent('keydown', { key: 'ArrowRight' }));

    expect(game.service.currentMoveIndex).toBe(before);
  });

  // Gemeldet im Codereview 2026-09-29 (F4-006): ⋮ → „Im Hintergrund analysieren" öffnet einen Dialog mit Titelfeld.
  // Pfeil links im Feld rief preventDefault + goBack: der Cursor stand still, die Partie dahinter blätterte.
  it('arrow keys typed into a dialog input move the cursor, not the game behind the dialog', async () => {
    const { fixture, http } = await setup();
    fixture.detectChanges();
    http.expectOne(req => req.url.startsWith('/api/games/shared/')).flush(sharedGame('white'));
    fixture.detectChanges();
    const page = fixture.componentInstance;
    page.service.goToEnd();
    const end = page.service.currentMoveIndex;

    const overlay = document.createElement('div');
    overlay.className = 'cdk-overlay-container';
    const pane = document.createElement('div');
    pane.className = 'cdk-overlay-pane';
    const title = document.createElement('input');
    pane.appendChild(title);
    overlay.appendChild(pane);
    document.body.appendChild(overlay);
    try {
      const typed = new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true });
      title.dispatchEvent(typed);                     // läuft bis zum window-Listener der Seite hoch
      expect(typed.defaultPrevented).withContext('der Cursor im Feld darf wandern').toBeFalse();
      expect(page.service.currentMoveIndex).withContext('die Partie bleibt stehen').toBe(end);

      const menuItem = document.createElement('button');
      pane.appendChild(menuItem);
      menuItem.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }));
      expect(page.service.currentMoveIndex).withContext('auch nicht aus einem Menü').toBe(end);
    } finally {
      overlay.remove();
    }

    key('ArrowLeft');                                 // auf der Seite blättert ← wie gewohnt
    expect(page.service.currentMoveIndex).toBe(end - 1);
  });
});

/** UI-Sweep v1: Handy-Regeln der Partieseite (die Media-Queries greifen erst unter 768 px, Karma läuft mit 1400 px). */
describe('SharedGameComponent Layout', () => {
  const css = ((SharedGameComponent as any).ɵcmp.styles as string[]).join('\n').replace(/\s+/g, ' ')
    .replace(/\[_ngcontent-%COMP%\]/g, '');
  const mobile = css.slice(css.indexOf('@media (max-width: 768px)'));
  const desk = css.slice(0, css.indexOf('@media (max-width: 768px)'));

  // v1-rk-analysis-card-overflow-mobile: ein mehrzeiliger Spalten-Flex wurde so breit wie die Genauigkeitstabelle.
  it('keeps the phone column single-line so the review card cannot widen the page', () => {
    expect(mobile).toMatch(/\.body \{ ?flex-direction: column; flex-wrap: nowrap;/);
  });

  // v1-rk-first-view-lead-long-mobile: Kopfknöpfe in einer Zeile, Seltenes im ⋮, „Kurz erzählt" höchstens drei Zeilen.
  it('puts the header actions in one row on phones and moves rare ones to the ⋮', () => {
    expect(mobile).toMatch(/\.header-actions \{ ?grid-column: 1 \/ -1; flex-direction: row;/);
    expect(mobile).toMatch(/\.wide-only \{ ?display: none/);
    // UI-Sweep 2026-11-10 (d10-rk-partiekopf-fuenf-sekundaerknoepfe): Original/Teilen stehen überall im ⋮. .narrow-only gibt es nur an der
    // eigenen Partie („Partie analysieren“ im Reiter Auswertung).
    expect(css.replaceAll('.own .narrow-only', '')).not.toContain('.narrow-only');
    expect(desk).not.toMatch(/\.wide-only \{ ?display: none/);
    // „Kurz erzählt" kürzt seit der Nachrunde gemessen auf drei Zeilen (game-recap.component.spec.ts).
  });
});

describe('SharedGameComponent — Teilen-Link der Vereinspartie (2026-11-09)', () => {
  async function setup(mode: 'club' | 'club-link', loggedIn: boolean, perms: string[] = [], query: Record<string, string> = {}) {
    const params = mode === 'club' ? { id: '241' } : { token: 'tok' };
    await TestBed.configureTestingModule({
      imports: [SharedGameComponent],
      providers: [
        provideHttpClient(), provideHttpClientTesting(), provideRouter([]), provideNoopAnimations(), provideTranslateService({ fallbackLang: 'en' }),
        { provide: AuthService, useValue: { isLoggedIn: loggedIn, has: (p: string) => perms.includes(p) } },
        { provide: ActivatedRoute, useValue: { snapshot: { paramMap: convertToParamMap(params), data: { mode }, queryParamMap: convertToParamMap(query) } } },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(SharedGameComponent);
    return { fixture, c: fixture.componentInstance, http: TestBed.inject(HttpTestingController) };
  }
  const dto = { white: 'Testdorf', black: 'b', result: '1-0', pgn: '1. e4 e5 1-0', whiteElo: null, blackElo: null, year: 2026, event: null };
  const longPgn = '[White "a"]\n[Black "b"]\n\n1. e4 e5 2. Qh5 Nc6 3. Bc4 Nf6 1-0';
  const blackMistake = (fenBefore: string) => ({
    ply: 5, white: false, cls: 'blunder', fenBefore, playedSan: 'Nf6', playedUci: 'g8f6',
    bestUci: 'g7g6', bestSan: 'g6', acceptUci: ['g7g6'], acceptSan: ['g6'],
    evalBefore: { cp: 30 }, evalAfter: { cp: 900 }, lostPercent: 40,
  }) as never;
  const clipboard = () => {
    const written: string[] = [];
    spyOnProperty(navigator, 'clipboard', 'get').and.returnValue({ writeText: (t: string) => { written.push(t); return Promise.resolve(); } } as never);
    return written;
  };

  // Wunsch 2026-11-14: „Fehler-Training teilen — Weiß/Schwarz“ fehlte auf /club-games/:id.
  it('offers “share mistakes training” per side with mistakes on the club page and copies the club link with ?train=', async () => {
    const { fixture, c, http } = await setup('club', true, ['league.view']);
    fixture.detectChanges();
    http.expectOne('/api/league/club/games/241/share').flush({ token: 'cgtok' });
    http.expectOne('/api/league/club/games/241').flush({ ...dto, id: 241, pgn: longPgn });
    fixture.detectChanges();
    c.mistakes.set({ white: [], black: [blackMistake(c.service.currentGame!.fens[5])] });
    fixture.detectChanges();
    (fixture.nativeElement.querySelector('.game-menu') as HTMLButtonElement).click();
    fixture.detectChanges();
    http.match('/api/engine/external').forEach(r => r.flush({ engines: [] }));
    const menu = TestBed.inject(OverlayContainer).getContainerElement();
    expect(menu.querySelector('button.club-share-training.white')).toBeNull();          // Weiß hat keine Fehler
    const item = menu.querySelector('button.club-share-training.black') as HTMLButtonElement;
    expect(item).toBeTruthy();
    const written = clipboard();
    item.click();
    http.expectNone(r => r.method === 'POST' && r.url === '/api/league/club/games/241/share');   // Link gibt es schon
    expect(written[0]).toMatch(/\/cg\/cgtok\?train=black$/);
    fixture.destroy();
  });

  it('creates the club link first when there is none yet, then copies the training link (revoke appears)', async () => {
    const { fixture, c, http } = await setup('club', true, ['league.view']);
    fixture.detectChanges();
    http.expectOne('/api/league/club/games/241/share').flush({ token: null });
    http.expectOne('/api/league/club/games/241').flush({ ...dto, id: 241 });
    const written = clipboard();
    const offer = spyOn(TestBed.inject(SnackbarService), 'offerCopy');
    c.shareClubTraining('white');
    expect(written.length).toBe(0);
    http.expectOne(r => r.method === 'POST' && r.url === '/api/league/club/games/241/share').flush({ token: 'neu' });
    // Frisch angelegt: angeboten, nicht ungefragt geschrieben (clipboard.util).
    expect(written.length).toBe(0);
    expect(offer.calls.mostRecent().args[0]).toMatch(/\/cg\/neu\?train=white$/);
    expect(c.clubGameLink()).toBe('neu');
    fixture.destroy();
  });

  it('offers no training entry without the right to share the club game', async () => {
    const { fixture, c, http } = await setup('club', true, []);
    fixture.detectChanges();
    http.expectOne('/api/league/club/games/241').flush({ ...dto, id: 241, pgn: longPgn });
    fixture.detectChanges();
    c.mistakes.set({ white: [], black: [blackMistake(c.service.currentGame!.fens[5])] });
    fixture.detectChanges();
    (fixture.nativeElement.querySelector('.game-menu') as HTMLButtonElement).click();
    fixture.detectChanges();
    http.match('/api/engine/external').forEach(r => r.flush({ engines: [] }));
    expect(TestBed.inject(OverlayContainer).getContainerElement().querySelector('button.share-training')).toBeNull();
    fixture.destroy();
  });

  it('/cg/:token?train=black starts the mistakes training for Black without sign-in', async () => {
    const { fixture, c, http } = await setup('club-link', false, [], { train: 'black' });
    fixture.detectChanges();
    http.expectOne('/api/league/s-club-game/tok/comparisons').flush([]);
    http.expectOne('/api/league/s-club-game/tok').flush({ ...dto, pgn: longPgn });
    fixture.detectChanges();
    expect(c.mistakeSide()).toBe('black');
    expect(c.training()).toBeNull();
    c.mistakes.set({ white: [], black: [blackMistake(c.service.currentGame!.fens[5])] });
    fixture.detectChanges();
    expect(c.training()).not.toBeNull();
    expect(c.training()!.side()).toBe('black');
    c.endTraining();
    fixture.destroy();
  });

  it('shows the share button only with league.view on the signed-in club page', async () => {
    const { fixture, c, http } = await setup('club', true, ['league.view']);
    fixture.detectChanges();
    expect(c.canShareClub).toBeTrue();
    http.expectOne('/api/league/club/games/241/share').flush({ token: null });
    http.expectOne('/api/league/club/games/241').flush({ ...dto, id: 241 });
    fixture.detectChanges();
    // Seit UI-Sweep 2026-11-10 (d10-rk-partiekopf-fuenf-sekundaerknoepfe) im ⋮ statt als Kopfknopf.
    (fixture.nativeElement.querySelector('.game-menu') as HTMLButtonElement).click();
    fixture.detectChanges();
    http.match('/api/engine/external').forEach(r => r.flush({ engines: [] }));
    expect(TestBed.inject(OverlayContainer).getContainerElement().querySelector('button.club-share-item')).toBeTruthy();
    fixture.destroy();
  });

  it('offers no share button without the permission', async () => {
    const { fixture, c, http } = await setup('club', true, []);
    fixture.detectChanges();
    expect(c.canShareClub).toBeFalse();
    http.expectNone('/api/league/club/games/241/share');
    http.expectOne('/api/league/club/games/241').flush({ ...dto, id: 241 });
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('button.club-share')).toBeNull();
    fixture.destroy();
  });

  it('on the link itself: reads only the link endpoints, no share button, no club id as mark origin', async () => {
    const { fixture, c, http } = await setup('club-link', false);
    fixture.detectChanges();
    expect(c.canShareClub).toBeFalse();
    expect(c.clubLinkToken).toBe('tok');
    expect(c.markSource).toEqual({});
    http.expectOne('/api/league/s-club-game/tok/comparisons').flush([]);
    http.expectOne('/api/league/s-club-game/tok').flush(dto);
    expect(c.game?.white).toBe('Testdorf');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('button.club-share')).toBeNull();
    fixture.destroy();
  });
});
