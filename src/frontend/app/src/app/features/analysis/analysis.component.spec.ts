import { ElementRef, EnvironmentInjector, NO_ERRORS_SCHEMA, createEnvironmentInjector, runInInjectionContext } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { ActivatedRoute, Router } from '@angular/router';
import { MatDialog } from '@angular/material/dialog';
import { MatTooltip } from '@angular/material/tooltip';
import { MatSlideToggle } from '@angular/material/slide-toggle';
import { provideTranslateService, TranslateService } from '@ngx-translate/core';
import { BehaviorSubject, Subject, of, throwError } from 'rxjs';
import { AnalysisComponent } from './analysis.component';
import { DEPTH_OPTIONS } from './analysis-settings';
import { toDto } from './analysis-tree';
import { AnalysisEngineService } from './analysis-engine.service';
import { AnalysisBoardComponent } from './analysis-board.component';
import { PositionSetupComponent } from './position-setup.component';
import { PositionLookupTabsComponent } from './position-lookup/position-lookup-tabs.component';
import { HelpHintComponent } from '../../shared/help-hint/help-hint.component';
import { OpeningExplorerComponent } from './opening-explorer.component';
import { PositionMenuComponent } from './position-menu.component';
import { AnalysisMoveTreeComponent } from './analysis-move-tree.component';
import { ExternalEngineService } from './external-engine.service';
import { AnalysisHistoryService } from './analysis-history.service';
import { SnackbarService } from '../../core/snackbar.service';
import { AuthService } from '../../core/auth.service';
import { PresentService } from '../../shared/present/present.service';
import { BoardViewService } from '../../shared/board-view/board-view.service';
import { MaiaEngineService } from './maia/maia-engine.service';
import { MaiaSparringCardComponent } from './maia/maia-sparring-card.component';
import { defaults as chessgroundDefaults } from 'chessground/state';
import { GamesService } from '../games/games.service';
import { AnalyzeGameService } from '../games/analyze-game.service';
import { inFrame } from '../../testing/phone-frame';
import { setEinkActive } from '../../core/eink';

/** Präsentieren hat eigene Tests; hier steht nur der Knopf. */
const PRESENT = { provide: PresentService, useValue: { link: () => null, open: () => {}, stop: () => {} } };

/**
 * Fokussierter Test des Vorladens aus Query-Params (genutzt vom „Analysieren"-Button
 * der Puzzles): ?fen=…&moves=…&orientation=… → Linie ab fen aufbauen, ans Ende springen.
 */
function makeComponent(params: Record<string, string | null>, opts: {
  loggedIn?: boolean;
  engines?: { id: string; name: string; maxThreads: number; maxHash: number }[];
  locale?: string;
} = {}): any {
  const engine: any = {
    analysis$: new Subject(),
    engineFatalError$: new Subject(),   // Crash-Detection-Stream (seit 0.97.10), in ngOnInit subscribed
    remoteFallback$: new Subject(),     // External-Engine-Rückfall (seit 0.372.0)
    remoteInterrupted$: new Subject(),  // Abriss-Hinweis der Remote-Suche (seit 0.377.0)
    setMultiPv: jasmine.createSpy('setMultiPv'),
    setDepth: jasmine.createSpy('setDepth'),
    setNodeGoal: jasmine.createSpy('setNodeGoal'), nodeGoal: 500_000,
    setRemoteEngine: jasmine.createSpy('setRemoteEngine'),
    analyze: jasmine.createSpy('analyze').and.returnValue(Promise.resolve()),
    stop: () => {},
    destroy: () => {},                  // in ngOnDestroy aufgerufen
  };
  const paramMap = (ps: Record<string, string | null>) => ({ get: (k: string) => ps[k] ?? null });
  // queryParamMap als Strom (1.035.3): neue Query bei offener Seite lädt neu — Specs schieben sie über c.__query.next
  const query = new BehaviorSubject<any>(paramMap(params));
  const route: any = { snapshot: { queryParamMap: paramMap(params) }, queryParamMap: query };
  const snackBar: any = { open: () => {}, show: jasmine.createSpy('show'), warn: jasmine.createSpy('warn') };
  const router: any = {
    navigateByUrl: jasmine.createSpy('navigateByUrl'),
    navigate: jasmine.createSpy('navigate').and.returnValue(Promise.resolve(true)),
  };
  // auth: die „Stellung in meinen Repertoires"-Karte wird nur eingeloggt gerendert.
  const auth: any = { isLoggedIn: opts.loggedIn ?? false, currentUser: opts.loggedIn ? { username: 'anna' } : null };
  const externalEngines: any = {
    listEngines: () => new Subject(),   // Default: Liste kommt nie → bleibt bei WASM
    analyse: jasmine.createSpy('analyse'),
  };
  if (opts.engines) {
    const s = new Subject<any>();
    externalEngines.listEngines = () => { setTimeout(() => { s.next({ hasCredentials: true, tokenInvalid: false, engines: opts.engines }); s.complete(); }); return s.asObservable(); };
  }
  const cdr: any = { markForCheck: jasmine.createSpy('markForCheck'), detectChanges: () => {} };
  const translate: any = {
    instant: (k: string, p?: any) => p ? `${k}:${JSON.stringify(p)}` : k,
    get: (k: string) => of(k),
    currentLang: () => 'de',   // ngx-translate 18: Signal — engineChoices memoisiert darauf
  };
  // Analyse-Verlauf (0.603.0): save antwortet mit einer Kennung, die Specs zählen die Aufrufe.
  let nextId = 40;
  const history: any = {
    save: jasmine.createSpy('save').and.callFake((req: any) => of({ ...req, id: req.id ?? ++nextId, preview: '', moveCount: 0 })),
    get: jasmine.createSpy('get'),
    list: jasmine.createSpy('list').and.returnValue(of([])),
  };
  const dialog: any = { open: jasmine.createSpy('open') };
  // Maia-Sparring: chooseMove liefert ein Promise, das der Test über __maia.calls selbst auflöst/ablehnt.
  const maia: any = {
    calls: [] as { fen: string; elo: number; resolve: (uci: string | null) => void; reject: (e: unknown) => void }[],
    release: jasmine.createSpy('release'),
    statusValue: 'ready',
    prepare: jasmine.createSpy('prepare').and.returnValue(Promise.resolve(true)),
  };
  maia.status = () => maia.statusValue;
  maia.chooseMove = jasmine.createSpy('chooseMove').and.callFake((fen: string, elo: number) =>
    new Promise((resolve, reject) => maia.calls.push({ fen, elo, resolve, reject })));
  // „Partie analysieren" nach dem Sparring: der ECHTE GamesService über ein gefälschtes HttpClient — so prüfen die Specs
  // den Rumpf von POST /api/games/import und die Adresse für submit, nicht eine Attrappe davon.
  const http: any = { reply: () => of({ imported: 1, duplicates: 0, truncated: false, ids: [7], failed: [] }) };
  http.post = jasmine.createSpy('post').and.callFake((url: string, body: unknown) => http.reply(url, body));
  const games = new GamesService(http);
  const analyzeGame: any = {
    status: jasmine.createSpy('status').and.returnValue(of({ engineAvailable: true, ownEngine: false, openGames: 0, maxGames: 5 })),
    submit: jasmine.createSpy('submit').and.returnValue(of(true)),
  };
  const injector = createEnvironmentInjector([
    { provide: AuthService, useValue: auth }, { provide: MatDialog, useValue: dialog }, PRESENT, { provide: ElementRef, useValue: new ElementRef(document.createElement('div')) },
    { provide: BoardViewService, useValue: { settings: () => ({}), load: () => of(undefined), set: () => {} } },
  ], TestBed.inject(EnvironmentInjector));
  const c: any = runInInjectionContext(injector, () => new AnalysisComponent(engine, route, snackBar, router, auth, externalEngines, cdr, translate,
    opts.locale ?? 'de', history, dialog, maia, games, analyzeGame));
  c.spar.maiaDelayMs = 0;
  c.__http = http;
  c.__query = { next: (ps: Record<string, string | null>) => { route.snapshot.queryParamMap = paramMap(ps); query.next(paramMap(ps)); } };
  c.__analyzeGame = analyzeGame;
  c.__router = router;
  c.__maia = maia;
  c.__snackbar = snackBar;
  c.__history = history;
  c.__dialog = dialog;
  // Vergleichs-Engine ueber den Seam: sonst baut compare.start() den echten Service und
  // damit im Karma-Browser einen echten WASM-Worker bzw. laeuft in einen TypeError.
  c.__compareEngines = [] as any[];
  c.compare.createEngine = () => {
    // Spiegelt die oeffentliche Flaeche des Service so weit, wie die Specs sie brauchen:
    // fatalError$ und engineFatalError$ sind DASSELBE Subject (im echten Service ist das eine
    // die private Quelle des anderen), depthLimit/linesRequested werden aus den Settern
    // nachgefuehrt, und destroy() bleibt eine schlichte Funktion — die Specs legen selbst
    // einen spyOn darauf, und auf einen bestehenden Spy geht das nicht.
    const fatal = new Subject<string | null>();
    const ce: any = {
      analysis$: new Subject(),
      fatalError$: fatal,
      engineFatalError$: fatal,
      remoteFallback$: new Subject(),
      remoteInterrupted$: new Subject(),
      depthLimit: 0,
      linesRequested: 0,
      setMultiPv: jasmine.createSpy('setMultiPv').and.callFake((n: number) => { ce.linesRequested = n; }),
      setDepth: jasmine.createSpy('setDepth').and.callFake((d: number) => { ce.depthLimit = d; }),
      setNodeGoal: () => {}, nodeGoal: 500_000,
      setRemoteEngine: jasmine.createSpy('setRemoteEngine'),
      analyze: jasmine.createSpy('analyze').and.returnValue(Promise.resolve()),
      stop: () => {},
      destroy: () => {},
    };
    c.__compareEngines.push(ce);
    return ce;
  };
  c.__cdr = cdr;
  c.__engine = engine;
  c.__externalEngines = externalEngines;
  return c;
}

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

describe('AnalysisComponent query-param preload', () => {
  it('builds the line from fen + UCI moves and lands at the last ply', () => {
    const c = makeComponent({ fen: START, moves: 'e2e4,e7e5,g1f3', orientation: 'black' });
    c.ngOnInit();

    expect(c.startFen).toBe(START);
    expect(c.orientation).toBe('black');
    expect(c.line.length).toBe(3);
    expect(c.line.map((n: any) => n.san)).toEqual(['e4', 'e5', 'Nf3']);
    expect(c.ply).toBe(3);                      // aktuelle (= letzte) Stellung
    expect(c.currentFen).toBe(c.line[2].fen);
    c.ngOnDestroy();
  });

  it('[%cal]/[%csl] (1.085.0): Pfeile und Kreise aus Kommentaren (PGN, gespeicherter Raum) stehen auf dem Brett, unter den Engine-Pfeilen', () => {
    const c = makeComponent({ pgn: '{[%csl Gd4]} 1. e4 {[%cal Ge7e5,Rd7d5]} e5 *' });
    c.ngOnInit();
    c.goTo(1);
    expect(c.shapes).toEqual([
      { orig: 'e7', dest: 'e5', brush: 'green' }, { orig: 'd7', dest: 'd5', brush: 'red' },
    ]);
    c.goTo(0);
    expect(c.shapes).toEqual([{ orig: 'd4', brush: 'green' }]);     // Ausgangsstellung
    c.goTo(2);
    expect(c.shapes).toEqual([]);
    c.ngOnDestroy();
  });

  it('?pgn= (Sprung aus LeagueHub, 0.592.0): lädt die Partie und lässt das PGN im Feld stehen', () => {
    const pgn = '[White "Schwaz"]\n[Black "Hengl, Philip"]\n[Result "1-0"]\n\n1. e4 e5 2. Nf3 Nc6 1-0\n';
    const c = makeComponent({ pgn });
    c.ngOnInit();
    expect(c.line.map((n: any) => n.san)).toEqual(['e4', 'e5', 'Nf3', 'Nc6']);
    expect(c.pgnInput).toBe(pgn);                // zum Kopieren/Weiterbearbeiten
    c.ngOnDestroy();
  });

  // 1.026.0: „Analysieren“ an einem Live-Brett der Turnierseite öffnet /analysis?live=roundId.gameId — auch für Gäste.
  it('?live=roundId.gameId: holt das PGN der Live-Partie und spielt alle Züge nach', () => {
    const c = makeComponent({ live: 'fnmEB1kH.RD8sbYw1' });
    const pgn = '[White "Gukesh D"]\n[Black "Carlsen, Magnus"]\n\n1. e4 { [%clk 1:59:00] } 1... e5 { [%clk 1:58:30] } 2. Nf3 *\n';
    c.__http.get = jasmine.createSpy('get').and.returnValue(of(pgn));
    c.ngOnInit();
    expect(c.__http.get).toHaveBeenCalledWith('/api/live-boards/pgn/fnmEB1kH/RD8sbYw1', { responseType: 'text' });
    expect(c.line.map((n: any) => n.san)).toEqual(['e4', 'e5', 'Nf3']);
    expect(c.pgnInput).toBe(pgn);
    c.ngOnDestroy();
  });

  it('?live= nicht ladbar: Hinweis, leeres Brett', () => {
    const c = makeComponent({ live: 'fnmEB1kH.RD8sbYw1' });
    c.__http.get = jasmine.createSpy('get').and.returnValue(throwError(() => new Error('404')));
    c.ngOnInit();
    expect(c.__snackbar.warn).toHaveBeenCalled();
    expect(c.line.length).toBe(0);
    c.ngOnDestroy();
  });

  // Bug 2026-11-27 („am Handy immer Anfangsstellung“): schon offenes /analysis, neue Adresse nur mit anderer Query —
  // Angular verwendet die Komponente weiter, ngOnInit läuft nicht erneut. Vorher blieb die Grundstellung stehen.
  it('neue ?live= bei schon offener Analyse (gleiche Route): lädt die Live-Partie nach', () => {
    const c = makeComponent({});
    const pgn = '[White "Gukesh D"]\n[Black "Carlsen, Magnus"]\n\n1. e4 { [%clk 1:59:00] } 1... e5 { [%clk 1:58:30] } 2. Nf3 *\n';
    c.__http.get = jasmine.createSpy('get').and.returnValue(of(pgn));
    c.ngOnInit();
    expect(c.line.length).toBe(0);
    expect(c.__http.get).not.toHaveBeenCalled();
    c.__query.next({ live: 'fnmEB1kH.RD8sbYw1' });
    expect(c.__http.get).toHaveBeenCalledWith('/api/live-boards/pgn/fnmEB1kH/RD8sbYw1', { responseType: 'text' });
    expect(c.line.map((n: any) => n.san)).toEqual(['e4', 'e5', 'Nf3']);
    expect(c.ply).toBe(3);                       // am Partieende, nicht in der Grundstellung
    c.ngOnDestroy();
  });

  it('neue ?live= angemeldet bei offener Analyse: eigener Linien-Baum der Live-Partie, alte Sitzung geschlossen', () => {
    const c = makeComponent({ fen: START, moves: 'd2d4' }, { loggedIn: true });
    const pgn = '[White "A"]\n[Black "B"]\n[Result "1/2-1/2"]\n\n1. e4 { [%eval 0.3] [%clk 1:59:00] } 1... e5 2. Nf3 1/2-1/2\n';
    c.__http.get = jasmine.createSpy('get').and.returnValue(of(pgn));
    c.ngOnInit();
    expect(c.line.map((n: any) => n.san)).toEqual(['d4']);
    c.__query.next({ live: 'fnmEB1kH.RD8sbYw1' });
    expect(c.line.map((n: any) => n.san)).toEqual(['e4', 'e5', 'Nf3']);
    expect(c.startFen).toBe(START);
    c.ngOnDestroy();
  });

  it('nur ?blind= wechselt (Knopf „Ohne Engine“): kein Neuladen', () => {
    const c = makeComponent({ fen: START, moves: 'e2e4,e7e5' });
    c.ngOnInit();
    c.goTo(1);
    c.__query.next({ fen: START, moves: 'e2e4,e7e5', blind: '1' });
    expect(c.ply).toBe(1);                       // Stellung bleibt, wo sie war
    c.ngOnDestroy();
  });

  it('späte Antwort einer überholten ?live= verfällt', () => {
    const c = makeComponent({ live: 'fnmEB1kH.RD8sbYw1' });
    const late = new Subject<string>();
    c.__http.get = jasmine.createSpy('get').and.returnValues(late.asObservable(), of('1. d4 d5 *'));
    c.ngOnInit();
    c.__query.next({ live: 'AAAAAAAA.BBBBBBBB' });
    late.next('1. e4 e5 2. Nf3 *');
    expect(c.line.map((n: any) => n.san)).toEqual(['d4', 'd5']);
    c.ngOnDestroy();
  });

  it('?live= mit leerer Antwort: Hinweis statt stiller Grundstellung', () => {
    const c = makeComponent({ live: 'fnmEB1kH.RD8sbYw1' });
    c.__http.get = jasmine.createSpy('get').and.returnValue(of('  '));
    c.ngOnInit();
    expect(c.__snackbar.warn).toHaveBeenCalledWith('analysis.liveLoadFailed');
    c.ngOnDestroy();
  });

  // W3 F4-002: eine Stellungspartie (FEN-Kopf) aus „Partien" — früher wurde ab der Grundstellung nachgespielt, das warf
  // mitten in ngOnInit, und das Brett blieb ohne legale Züge. Seit dem Zugbaum (0.604.0) liest parsePgnTree den Kopf.
  it('?pgn= mit FEN-Kopf: die Züge laufen ab der FEN, das Brett ist spielbar', () => {
    const fen = '4k3/8/8/8/8/8/4P3/4K3 w - - 0 1';
    const c = makeComponent({ pgn: `[SetUp "1"]\n[FEN "${fen}"]\n\n1. Kd2 Kd7 2. e4 *` });
    c.ngOnInit();
    expect(c.startFen).toBe(fen);
    expect(c.line.map((n: any) => n.san)).toEqual(['Kd2', 'Kd7', 'e4']);
    expect(c.dests.size).toBeGreaterThan(0);
    c.ngOnDestroy();
  });

  it('„Stellung aufbauen“ holt den Editor ins Bild, wenn man unten bei FEN und PGN steht', () => {
    jasmine.clock().install();
    const editor = document.body.appendChild(document.createElement('app-position-setup'));
    const scroll = spyOn(editor, 'scrollIntoView');
    const top = spyOn(editor, 'getBoundingClientRect').and.returnValue({ top: -600 } as DOMRect);
    try {
      const c = makeComponent({});
      c.ngOnInit();
      c.startEditing();
      jasmine.clock().tick(1);
      expect(c.editing).toBeTrue();
      expect(scroll).toHaveBeenCalledTimes(1);
      top.and.returnValue({ top: 150 } as DOMRect);   // schon sichtbar: nichts bewegen
      c.startEditing();
      jasmine.clock().tick(1);
      expect(scroll).toHaveBeenCalledTimes(1);
      c.ngOnDestroy();
    } finally { editor.remove(); jasmine.clock().uninstall(); }
  });

  it('von Hand geladen leert sich das PGN-Feld wie bisher', () => {
    const c = makeComponent({});
    c.ngOnInit();
    c.pgnInput = '1. d4 d5 *';
    c.loadPgn();
    expect(c.line.length).toBe(2);
    expect(c.pgnInput).toBe('');
    c.ngOnDestroy();
  });

  it('accepts space-separated moves too', () => {
    const c = makeComponent({ fen: START, moves: 'e2e4 e7e5' });
    c.ngOnInit();
    expect(c.line.length).toBe(2);
    expect(c.ply).toBe(2);
    c.ngOnDestroy();
  });

  it('stops at the first illegal move (robust gegen kaputte Param)', () => {
    const c = makeComponent({ fen: START, moves: 'e2e4,e2e4' });   // 2. Zug illegal
    c.ngOnInit();
    expect(c.line.length).toBe(1);
    c.ngOnDestroy();
  });

  it('?maia=<Elo> (Abweichungs-Trainer, 0.892.0): Maia-Karte offen, nächste Stufe, nicht gespeichert', () => {
    localStorage.removeItem('rookhub_analysis_maia_elo');
    const fen = '4k3/8/8/8/8/8/4P3/4K3 w - - 0 1';
    const c = makeComponent({ fen, orientation: 'black', maia: '2143' });
    c.ngOnInit();
    expect(c.maiaCardVisible).toBeTrue();
    expect(c.spar.maiaElo).toBe(2200);
    expect(c.startFen).toBe(fen);
    expect(c.orientation).toBe('black');
    expect(localStorage.getItem('rookhub_analysis_maia_elo')).toBeNull();
    c.ngOnDestroy();
    const plain = makeComponent({ fen });
    plain.ngOnInit();
    expect(plain.maiaCardVisible).toBeFalse();
    plain.ngOnDestroy();
  });

  it('without moves it just starts at the given fen (ply 0)', () => {
    const c = makeComponent({ fen: START });
    c.ngOnInit();
    expect(c.line.length).toBe(0);
    expect(c.ply).toBe(0);
    c.ngOnDestroy();
  });
});

// Verhalten hinter den mobilen Tap-Zonen (links = prev, rechts = next): goTo clampt
// an beiden Grenzen, daher ist Tippen am Anfang/Ende ein No-op statt eines Fehlers.
describe('AnalysisComponent prev/next navigation (Tap-Zonen)', () => {
  it('prev/next bewegen sich durch die Linie und clampen an den Grenzen', () => {
    const c = makeComponent({ fen: START, moves: 'e2e4,e7e5,g1f3' });
    c.ngOnInit();
    expect(c.ply).toBe(3);

    c.next();                 // bereits am Ende → bleibt
    expect(c.ply).toBe(3);

    c.prev();
    expect(c.ply).toBe(2);
    c.goTo(0);                // an den Anfang
    expect(c.ply).toBe(0);

    c.prev();                 // am Anfang → bleibt
    expect(c.ply).toBe(0);
    c.next();
    expect(c.ply).toBe(1);
    c.ngOnDestroy();
  });
});

// 0.857.0, Wunsch 2026-10-27: an einer Stelle mit eigener Linie fragt → nach dem nächsten Zug
describe('AnalysisComponent Zugwahl beim Blättern', () => {
  const key = (k: string) => new KeyboardEvent('keydown', { key: k, cancelable: true });

  it('→ an einer Verzweigung öffnet die Wahl (Partiezug vorausgewählt), ↓ + Enter nimmt die Variante', () => {
    const c = makeComponent({ fen: START, moves: 'e2e4,e7e5,g1f3' });
    c.ngOnInit();
    c.goTo(1);
    c.onMove({ orig: 'c7', dest: 'c5' });             // eigene Linie 1...c5 neben 1...e5
    c.goTo(1);
    expect(c.currentNode.san).toBe('e4');
    c.onKey(key('ArrowRight'));
    expect(c.ply).toBe(1);                              // noch nicht weiter
    expect(c.nextChoice.options.map((n: any) => n.san)).toEqual(['e5', 'c5']);
    expect(c.nextChoice.index).toBe(0);
    c.onKey(key('ArrowDown'));
    c.onKey(key('Enter'));
    expect(c.nextChoice).toBeNull();
    expect(c.currentNode.san).toBe('c5');
    c.ngOnDestroy();
  });

  it('→ bestätigt den vorausgewählten Partiezug, ← schließt ohne Bewegung, ohne Verzweigung geht → direkt weiter', () => {
    const c = makeComponent({ fen: START, moves: 'e2e4,e7e5,g1f3' });
    c.ngOnInit();
    c.goTo(1);
    c.onMove({ orig: 'c7', dest: 'c5' });
    c.goTo(1);
    c.onKey(key('ArrowRight'));
    c.onKey(key('ArrowLeft'));
    expect(c.nextChoice).toBeNull();
    expect(c.ply).toBe(1);
    c.onKey(key('ArrowRight'));
    c.onKey(key('ArrowRight'));
    expect(c.currentNode.san).toBe('e5');
    c.onKey(key('ArrowRight'));                         // e5 hat nur Nf3
    expect(c.nextChoice).toBeNull();
    expect(c.currentNode.san).toBe('Nf3');
    c.ngOnDestroy();
  });
});

describe('AnalysisComponent Nachbarlinie mit ↑/↓', () => {
  it('↓ springt in die eigene Linie, ↑ zurück zur Partie; ohne Verzweigung bleibt die Taste frei', () => {
    const c = makeComponent({ fen: START, moves: 'e2e4,e7e5,g1f3' });
    c.ngOnInit();
    c.goTo(1);
    c.onMove({ orig: 'c7', dest: 'c5' });
    c.goTo(1);
    c.onKey(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    c.onKey(new KeyboardEvent('keydown', { key: 'Enter' }));          // Zugwahl: Partiezug e5
    expect(c.currentNode.san).toBe('e5');
    c.onKey(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    expect(c.currentNode.san).toBe('c5');
    c.onKey(new KeyboardEvent('keydown', { key: 'ArrowUp' }));
    expect(c.currentNode.san).toBe('e5');
    c.goTo(0);
    const free = new KeyboardEvent('keydown', { key: 'ArrowDown', cancelable: true });
    c.onKey(free);
    expect(free.defaultPrevented).toBeFalse();
    expect(c.ply).toBe(0);
    c.ngOnDestroy();
  });
});

// 0.859.0, Wunsch 2026-10-27: „es soll einen Knopf geben, wo ich die Engine wieder wegschalte"
describe('AnalysisComponent ohne Engine: wieder wegschalten', () => {
  it('nach dem Aufdecken schaltet „Ohne Engine" zurück in den Blindmodus, „einschalten" ohne neue Anfrage zurück', () => {
    const c = makeComponent({ fen: START, moves: 'e2e4' });
    c.ngOnInit();
    const reveal = jasmine.createSpy('reveal');
    c.study = { revealed: true, reveal, revealWhenReady: () => {}, schedule: () => {} } as any;
    expect(c.blind).toBeFalse();
    c.engineOn = true;
    c.hideStudyEngine();
    expect(c.blind).toBeTrue();
    expect(c.engineOn).toBeFalse();
    c.revealStudy();
    expect(reveal).not.toHaveBeenCalled();
    expect(c.blind).toBeFalse();
    expect(c.engineOn).toBeTrue();
    // 0.859.0, Wunsch 2026-10-27: „star position braucht man in dem Modus nicht, gibt ja das +"
    c.onKey(new KeyboardEvent('keydown', { key: '*' }));
    expect(c.currentNode.starred).toBeFalsy();
    c.study = null;
    c.onKey(new KeyboardEvent('keydown', { key: '*' }));
    expect(c.currentNode.starred).toBeTrue();
    c.ngOnDestroy();
  });
});

// K28: „Kommentar der Ausgangsstellung bearbeiten“ — vorher gab es an der Wurzel kein Feld.
describe('AnalysisComponent ohne Engine: Kommentar der Ausgangsstellung (K28)', () => {
  it('speichert ihn am Baum, setzt dort aber kein Symbol; unverändert wird nichts gespeichert', () => {
    const c = makeComponent({ fen: START, moves: 'e2e4' });
    c.ngOnInit();
    const schedule = jasmine.createSpy('schedule');
    c.study = { revealed: false, reveal: () => {}, revealWhenReady: () => {}, schedule, destroy: () => {} } as any;
    c.goTo(0);
    expect(c.currentNode).toBe(c.root);
    schedule.calls.reset();   // auch der Sprung merkt sich die Stelle
    c.saveComment();
    expect(schedule).withContext('nur verlassen, nichts geschrieben').not.toHaveBeenCalled();
    c.commentText = '  Isolani-Struktur ';
    c.saveComment();
    expect(c.root.comment).toBe('Isolani-Struktur');
    expect(schedule).toHaveBeenCalledTimes(1);
    expect(toDto(c.root, c.root).tree.c).toBe('Isolani-Struktur');
    c.setGlyph('!');
    c.setEvaluation('=');
    expect(c.root.glyph).toBeUndefined();
    expect(c.root.evaluation).toBeUndefined();
    c.commentText = '';
    c.saveComment();
    expect(c.root.comment).toBeUndefined();
    c.ngOnDestroy();
  });
});

describe('AnalysisComponent freies Brett ohne Engine (0.895.0)', () => {
  it('?blind=1 ohne Partie blendet aus und schaltet die Engine ab; oben umschalten führt die Adresse mit', () => {
    const c = makeComponent({ blind: '1' });
    c.engineOn = true;
    c.ngOnInit();
    expect(c.study).toBeNull();
    expect(c.blind).toBeTrue();
    expect(c.engineOn).toBeFalse();
    c.toggleNoEngine();
    expect(c.blind).toBeFalse();
    expect(c.engineOn).toBeTrue();
    expect(c.__router.navigate).toHaveBeenCalledWith([], jasmine.objectContaining({ queryParams: { blind: null }, replaceUrl: true }));
    c.toggleNoEngine();
    expect(c.blind).toBeTrue();
    expect(c.__router.navigate).toHaveBeenCalledWith([], jasmine.objectContaining({ queryParams: { blind: 1 }, queryParamsHandling: 'merge' }));
    c.ngOnDestroy();
  });

  it('ohne ?blind läuft alles wie bisher; mit Linien-Baum schaltet der Kopf-Knopf den Modus (0.898.0)', () => {
    const c = makeComponent({});
    c.ngOnInit();
    expect(c.blind).toBeFalse();
    const revealWhenReady = jasmine.createSpy('revealWhenReady');
    c.study = { revealed: false, revealWhenReady, schedule: () => {} } as any;
    c.engineOn = true;
    c.toggleNoEngine();
    expect(c.blind).toBeTrue();
    expect(c.engineOn).toBeFalse();
    expect(c.__router.navigate).toHaveBeenCalledWith([], jasmine.objectContaining({ queryParams: { blind: 1 } }));
    c.toggleNoEngine();
    expect(c.blind).toBeFalse();
    expect(c.engineOn).toBeTrue();
    expect(revealWhenReady).toHaveBeenCalled();
    expect(c.__router.navigate).toHaveBeenCalledWith([], jasmine.objectContaining({ queryParams: { blind: null } }));
    c.study = null;
    c.ngOnDestroy();
  });
});

// Wunsch 2026-12-04: Buchleser im Modus „Baum“ → „Analysieren“ schickt das PGN mit und landet auf der gewählten Stellung
describe('AnalysisComponent Router-State ply (Baum des Buchlesers)', () => {
  const pgn = '[Event "Danish Dynamite"]\n[Result "*"]\n\n1. e4 e5 2. d4 (2. Nf3 Nc6) 2... exd4 *\n';
  afterEach(() => window.history.replaceState(null, ''));

  it('ohne Konto: ganzer Baum samt Variante, Brett steht auf dem gewählten Halbzug statt am Linienende', () => {
    window.history.replaceState({ pgn, ply: 2 }, '');
    const c = makeComponent({ fen: START, title: 'Danish Dynamite' });
    c.ngOnInit();
    expect(c.ply).toBe(2);
    expect(c.currentNode.san).toBe('e5');
    expect(c.root.children[0].children[0].children.map((n: any) => n.san)).toEqual(['d4', 'Nf3']);
    expect(c.headingText).toBe('Danish Dynamite');
    c.ngOnDestroy();
  });

  it('ohne ply bleibt es beim Linienende; ply hinter dem Ende → letzter Zug', () => {
    window.history.replaceState({ pgn }, '');
    let c = makeComponent({});
    c.ngOnInit();
    expect(c.currentNode.san).toBe('exd4');
    c.ngOnDestroy();
    window.history.replaceState({ pgn, ply: 40 }, '');
    c = makeComponent({});
    c.ngOnInit();
    expect(c.currentNode.san).toBe('exd4');
    c.ngOnDestroy();
  });

  it('angemeldet: auch der gespeicherte Linien-Baum öffnet auf dem gewählten Halbzug, danach gilt wieder dessen Stand', () => {
    window.history.replaceState({ pgn, ply: 1 }, '');
    const c = makeComponent({}, { loggedIn: true });
    const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    const n = [{ p: -1, u: 'e2e4' }, { p: 0, u: 'e7e5' }, { p: 1, u: 'd2d4' }, { p: 2, u: 'e5d4' }];
    const api = {
      get: jasmine.createSpy('get').and.returnValue(of({ id: 7, revealed: false, analyzed: 0, total: 5, startFen: START_FEN, tree: { n }, current: 3 })),
      save: jasmine.createSpy('save').and.returnValue(of({ id: 7, revealed: false, analyzed: 0, total: 5 })),
      reveal: jasmine.createSpy('reveal').and.returnValue(of({ id: 7, revealed: true, analyzed: 0, total: 5 })),
      evals: jasmine.createSpy('evals').and.returnValue(of({ revealed: true, analyzed: 0, total: 5, nodes: [] })),
    };
    (c as any).lineStudies = api;
    c.ngOnInit();
    expect(c.study).not.toBeNull();
    expect(c.ply).toBe(1);
    expect(c.currentNode.san).toBe('e4');
    expect((c as any).startPly).toBeNull();
    c.ngOnDestroy();
  });
});

describe('AnalysisComponent Partie immer im Linien-Baum (0.898.0)', () => {
  const pgn = '[White "A"]\n[Black "B"]\n\n1. e4 e5 2. Nf3 1-0\n';
  function fakeStudies() {
    const study = { id: 7, revealed: false, analyzed: 0, total: 3 };
    return {
      get: jasmine.createSpy('get').and.returnValue(throwError(() => ({ status: 404 }))),
      save: jasmine.createSpy('save').and.returnValue(of(study)),
      reveal: jasmine.createSpy('reveal').and.returnValue(of({ ...study, revealed: true })),
      evals: jasmine.createSpy('evals').and.returnValue(of({ revealed: true, analyzed: 3, total: 3, nodes: [] })),
    };
  }

  it('„Mit Engine“: Baum angelegt und gleich aufgedeckt, Engine sichtbar', () => {
    const c = makeComponent({ pgn }, { loggedIn: true });
    const api = fakeStudies();
    (c as any).lineStudies = api;
    c.ngOnInit();
    expect(c.study).not.toBeNull();
    expect(c.blind).toBeFalse();
    expect(api.save).toHaveBeenCalled();
    expect(api.reveal).toHaveBeenCalledWith(7);
    c.ngOnDestroy();
  });

  it('„Ohne Engine“ (?blind=1): derselbe Baum, verdeckt, nichts aufgedeckt — umschaltbar', () => {
    const c = makeComponent({ pgn, blind: '1' }, { loggedIn: true });
    const api = fakeStudies();
    (c as any).lineStudies = api;
    c.ngOnInit();
    expect(c.study).not.toBeNull();
    expect(c.blind).toBeTrue();
    expect(api.reveal).not.toHaveBeenCalled();
    c.toggleNoEngine();
    expect(c.blind).toBeFalse();
    expect(api.reveal).toHaveBeenCalledWith(7);
    c.ngOnDestroy();
  });

  // Wunsch 2026-11-18: „wenn ich eine Vereinspartie analysieren will und sag ohne Engine, lande ich am Ende der Partie"
  describe('wo das Brett beim Öffnen steht', () => {
    const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    /** Die Partie als gespeicherter Baum (1.e4 e5 2.Nf3), optional mit der eigenen Variante 2.Nc3. */
    function saved(current: number, ownLine = false) {
      const n = [{ p: -1, u: 'e2e4' }, { p: 0, u: 'e7e5' }, { p: 1, u: 'g1f3' }];
      if (ownLine) n.push({ p: 1, u: 'b1c3' });
      return of({ id: 7, revealed: false, analyzed: 0, total: n.length + 1, startFen: START_FEN, tree: { n }, current });
    }

    it('ohne Engine, neuer Baum: Ausgangsstellung, und so wird er auch angelegt (current −1)', () => {
      const c = makeComponent({ pgn, blind: '1' }, { loggedIn: true });
      const api = fakeStudies();
      (c as any).lineStudies = api;
      c.ngOnInit();
      expect(c.blind).toBeTrue();
      expect(c.currentNode).toBe(c.root);
      expect(c.ply).toBe(0);
      expect(c.root.children[0].children[0].children[0].uci).toBe('g1f3');   // die Partie liegt ganz auf dem Brett
      expect(api.save).toHaveBeenCalledWith(jasmine.objectContaining({ createOnly: true, current: -1 }));
      c.ngOnDestroy();
    });

    it('ohne Engine, gespeicherter Baum mit eigener Linie: an der gemerkten Stellung', () => {
      const c = makeComponent({ pgn, blind: '1' }, { loggedIn: true });
      const api = fakeStudies();
      api.get.and.returnValue(saved(3, true));
      (c as any).lineStudies = api;
      c.ngOnInit();
      expect(c.currentNode.uci).toBe('b1c3');
      c.ngOnDestroy();
    });

    it('ohne Engine, eigene Linie im Baum und am Partieende gemerkt: bleibt am Partieende', () => {
      const c = makeComponent({ pgn, blind: '1' }, { loggedIn: true });
      const api = fakeStudies();
      api.get.and.returnValue(saved(2, true));
      (c as any).lineStudies = api;
      c.ngOnInit();
      expect(c.currentNode.uci).toBe('g1f3');
      c.ngOnDestroy();
    });

    it('ohne Engine, unberührte Partie mittendrin gemerkt: dort weiter', () => {
      const c = makeComponent({ pgn, blind: '1' }, { loggedIn: true });
      const api = fakeStudies();
      api.get.and.returnValue(saved(1));
      (c as any).lineStudies = api;
      c.ngOnInit();
      expect(c.currentNode.uci).toBe('e7e5');
      c.ngOnDestroy();
    });

    it('ohne Engine, Altbestand (unberührte Partie, am letzten Zug angelegt): Ausgangsstellung, beim Verlassen so gespeichert', () => {
      const c = makeComponent({ pgn, blind: '1' }, { loggedIn: true });
      const api = fakeStudies();
      api.get.and.returnValue(saved(2));
      (c as any).lineStudies = api;
      c.ngOnInit();
      expect(c.currentNode).toBe(c.root);
      expect(c.ply).toBe(0);
      expect(c.root.children[0].children[0].children[0].uci).toBe('g1f3');
      c.ngOnDestroy();   // flush: die neue Stellung geht mit
      expect(api.save).toHaveBeenCalledWith(jasmine.objectContaining({ current: -1 }));
      expect(api.save.calls.mostRecent().args[0].createOnly).toBeUndefined();
    });

    it('mit Engine bleibt alles wie bisher: gespeicherte Stellung (auch das Partieende) bzw. neu am Partieende', () => {
      const reopened = makeComponent({ pgn }, { loggedIn: true });
      const api = fakeStudies();
      api.get.and.returnValue(saved(2));
      (reopened as any).lineStudies = api;
      reopened.ngOnInit();
      expect(reopened.blind).toBeFalse();
      expect(reopened.currentNode.uci).toBe('g1f3');
      reopened.ngOnDestroy();

      const fresh = makeComponent({ pgn }, { loggedIn: true });
      const freshApi = fakeStudies();
      (fresh as any).lineStudies = freshApi;
      fresh.ngOnInit();
      expect(fresh.ply).toBe(3);
      expect(freshApi.save).toHaveBeenCalledWith(jasmine.objectContaining({ createOnly: true, current: 2 }));
      fresh.ngOnDestroy();
    });

    it('ohne Anmeldung: ?blind=1 mit Partie beginnt in der Ausgangsstellung, ohne blind am Partieende', () => {
      const blind = makeComponent({ pgn, blind: '1' });
      blind.ngOnInit();
      expect(blind.study).toBeNull();
      expect(blind.blind).toBeTrue();
      expect(blind.ply).toBe(0);
      expect(blind.root.children[0].children[0].children[0].uci).toBe('g1f3');
      expect(blind.pgnInput).toBe(pgn);
      blind.ngOnDestroy();

      const open = makeComponent({ pgn });
      open.ngOnInit();
      expect(open.blind).toBeFalse();
      expect(open.ply).toBe(3);
      open.ngOnDestroy();
    });

    it('PGN von Hand laden springt weiter ans Ende', () => {
      const c = makeComponent({});
      c.ngOnInit();
      c.pgnInput = pgn;
      c.loadPgn();
      expect(c.ply).toBe(3);
      c.ngOnDestroy();
    });
  });
});

describe('AnalysisComponent: ein anderer Baum beendet die Linien-Sitzung', () => {
  const pgn = '[White "A"]\n[Black "B"]\n\n1. e4 e5 2. Nf3 1-0\n';
  const FEN = '4k3/8/8/8/8/8/4P3/4K3 w - - 0 1';
  const entry = { id: 9, startFen: START, moves: ['d2d4'], ply: 1, title: 'X – Y', preview: '', moveCount: 1, nodeCount: 1,
    starCount: 0, current: 0, createdAt: '', updatedAt: '', tree: { n: [{ p: -1, u: 'd2d4' }] } };
  beforeEach(() => jasmine.clock().install());
  afterEach(() => jasmine.clock().uninstall());

  function open(blind: boolean) {
    const c = makeComponent(blind ? { pgn, blind: '1' } : { pgn }, { loggedIn: true });
    const study = { id: 7, revealed: false, analyzed: 0, total: 3 };
    const api = {
      get: jasmine.createSpy('get').and.returnValue(throwError(() => ({ status: 404 }))),
      save: jasmine.createSpy('save').and.returnValue(of(study)),
      reveal: jasmine.createSpy('reveal').and.returnValue(of({ ...study, revealed: true })),
      evals: jasmine.createSpy('evals').and.returnValue(of({ revealed: true, analyzed: 3, total: 3, nodes: [] })),
    };
    (c as any).lineStudies = api;
    c.ngOnInit();
    c.goTo(0);
    c.onMove({ orig: 'c2', dest: 'c4' });   // eigene Variante, noch nicht gespeichert
    return { c, api };
  }

  const ways: [string, (c: any) => void, string[]][] = [
    ['Verlauf-Eintrag', c => c.openHistoryEntry(entry), ['d2d4']],
    ['PGN', c => { c.pgnInput = '1. d4 *'; c.loadPgn(); }, ['d2d4']],
    ['FEN', c => { c.fenInput = FEN; c.loadFen(); }, []],
    ['aufgebaute Stellung oder Bild', c => c.onSetupApply(FEN), []],
    ['Zurücksetzen', c => c.reset(), []],
  ];
  for (const [name, go, line] of ways) {
    it(`${name}: der letzte eigene Stand wird gesichert, der neue Baum nie unter der alten Partie`, () => {
      const { c, api } = open(true);
      const engineWasOn = c.engineOnBeforeBlind;
      go(c);
      expect(c.study).toBeNull();
      expect(c.blind).toBeFalse();
      expect(c.engineOn).toBe(engineWasOn);
      expect(c.root.children.map((n: any) => n.uci)).toEqual(line);
      expect(api.save.calls.mostRecent().args[0].tree.n.map((n: any) => n.u)).toEqual(['e2e4', 'e7e5', 'g1f3', 'c2c4']);
      const saves = api.save.calls.count();
      c.onMove(name === 'Verlauf-Eintrag' ? { orig: 'd7', dest: 'd5' } : { orig: 'e2', dest: 'e4' });
      jasmine.clock().tick(5000);
      c.ngOnDestroy();
      expect(api.save.calls.count()).toBe(saves);
      expect(c.__history.save).toHaveBeenCalled();   // weiter geht es im Analyse-Verlauf
    });
  }

  it('Verlauf-Eintrag: danach wird unter SEINER Kennung weitergeführt', () => {
    const { c } = open(false);
    c.openHistoryEntry(entry);
    c.onMove({ orig: 'd7', dest: 'd5' });
    jasmine.clock().tick(2000);
    expect(c.__history.save.calls.mostRecent().args[0]).toEqual(jasmine.objectContaining({ id: 9, title: 'X – Y',
      tree: { n: [{ p: -1, u: 'd2d4' }, { p: 0, u: 'd7d5' }] } }));
    c.ngOnDestroy();
  });
});

describe('AnalysisComponent back-to-puzzle + depth', () => {
  it('reads the from param and navigates back to it', () => {
    const c = makeComponent({ fen: START, from: '/puzzles/123' });
    c.ngOnInit();
    expect(c.returnTo).toBe('/puzzles/123');
    c.backToPuzzle();
    expect((c as any).router.navigateByUrl).toHaveBeenCalledWith('/puzzles/123');
    c.ngOnDestroy();
  });

  it('ignores an unsafe from param (no back button)', () => {
    const c = makeComponent({ fen: START, from: 'https://evil.example/x' });
    c.ngOnInit();
    expect(c.returnTo).toBeNull();
    c.backToPuzzle();
    expect((c as any).router.navigateByUrl).not.toHaveBeenCalled();
    c.ngOnDestroy();
  });

  it('applies the configured max depth to the engine on init', () => {
    const c = makeComponent({ fen: START });
    c.ngOnInit();
    expect((c as any).engine.setDepth).toHaveBeenCalledWith(c.depthSetting);
    c.ngOnDestroy();
  });

  it('onDepthChange re-applies depth to the engine', () => {
    const c = makeComponent({ fen: START });
    c.ngOnInit();
    c.engineOn = true;
    c.depthSetting = 30;
    c.onDepthChange();
    expect((c as any).engine.setDepth).toHaveBeenCalledWith(30);
    c.ngOnDestroy();
  });
});

describe('AnalysisComponent external engine picker', () => {
  const ENGINES = [{ id: 'eei_a', name: 'SF Heim-PC', maxThreads: 8, maxHash: 512 }];
  const PROVIDER_KEY = 'rookhub_analysis_engine_provider';

  afterEach(() => { try { localStorage.removeItem(PROVIDER_KEY); } catch {} });

  it('does not query engines when logged out', () => {
    const c = makeComponent({ fen: START }, { loggedIn: false });
    spyOn(c.__externalEngines, 'listEngines').and.callThrough();
    c.ngOnInit();
    expect(c.__externalEngines.listEngines).not.toHaveBeenCalled();
    expect(c.externalEnginesList.length).toBe(0);
    c.ngOnDestroy();
  });

  it('fills the picker from the engine list when logged in', async () => {
    const c = makeComponent({ fen: START }, { loggedIn: true, engines: ENGINES });
    c.ngOnInit();
    await new Promise(r => setTimeout(r));
    expect(c.externalEnginesList.length).toBe(1);
    expect(c.selectedEngineId).toBe('wasm');          // ohne gespeicherte Wahl bleibt es lokal
    c.ngOnDestroy();
  });

  it('restores the stored engine choice and wires it into the service', async () => {
    localStorage.setItem(PROVIDER_KEY, 'eei_a');
    const c = makeComponent({ fen: START }, { loggedIn: true, engines: ENGINES });
    c.ngOnInit();
    await new Promise(r => setTimeout(r));
    expect(c.selectedEngineId).toBe('eei_a');
    expect(c.__engine.setRemoteEngine).toHaveBeenCalledWith(ENGINES[0], jasmine.any(Function));
    c.ngOnDestroy();
  });

  it('ignores a stored engine that no longer exists', async () => {
    localStorage.setItem(PROVIDER_KEY, 'eei_gone');
    const c = makeComponent({ fen: START }, { loggedIn: true, engines: ENGINES });
    c.ngOnInit();
    await new Promise(r => setTimeout(r));
    expect(c.selectedEngineId).toBe('wasm');
    expect(c.__engine.setRemoteEngine).not.toHaveBeenCalled();
    c.ngOnDestroy();
  });

  it('onEngineSelect persists the choice and switches the service back to WASM', async () => {
    const c = makeComponent({ fen: START }, { loggedIn: true, engines: ENGINES });
    c.ngOnInit();
    await new Promise(r => setTimeout(r));

    c.selectedEngineId = 'eei_a';
    c.onEngineSelect();
    expect(localStorage.getItem(PROVIDER_KEY)).toBe('eei_a');
    expect(c.__engine.setRemoteEngine).toHaveBeenCalledWith(ENGINES[0], jasmine.any(Function));

    c.selectedEngineId = 'wasm';
    c.onEngineSelect();
    expect(localStorage.getItem(PROVIDER_KEY)).toBe('wasm');
    expect(c.__engine.setRemoteEngine).toHaveBeenCalledWith(null, jasmine.any(Function));
    c.ngOnDestroy();
  });
});

// Angular-22-Falle: eine unmarkierte View rendert nach async/HTTP nicht neu. Die Engine-Zeilen
// kommen bei der externen Engine AUSSCHLIESSLICH aus einem HTTP-Stream — ohne markForCheck bliebe
// die Anzeige stehen, obwohl der Zustand stimmt. Dieser Test hält die Marke fest.
describe('AnalysisComponent change-detection marks', () => {
  it('marks the view when engine lines arrive', () => {
    const c = makeComponent({ fen: START });
    c.ngOnInit();
    c.engineOn = true;
    c.__cdr.markForCheck.calls.reset();

    (c as any).onEngineUpdate(c.currentFen, 12, [
      { multipv: 1, depth: 12, scoreType: 'cp', score: 30, evalText: '+0.30', pvUci: ['e2e4'] },
    ]);

    expect(c.__cdr.markForCheck).toHaveBeenCalled();
    expect(c.displayLines.length).toBe(1);
    expect(c.presentView()).withContext('Präsentation').toEqual(jasmine.objectContaining({ lines: c.displayLines, depth: 12, evaluation: '+0.30' }));
    c.noEngine = true;
    expect(c.presentView()!.lines).withContext('Bewertungen ausgeblendet').toEqual([]);
    c.ngOnDestroy();
  });

  it('marks the view when the remote engine falls back to WASM', () => {
    const c = makeComponent({ fen: START });
    c.ngOnInit();
    c.__cdr.markForCheck.calls.reset();

    c.__engine.remoteFallback$.next(true);

    expect(c.remoteFallback).toBeTrue();
    expect(c.__cdr.markForCheck).toHaveBeenCalled();
    c.ngOnDestroy();
  });
});

// Das (i) neben der Engine-Auswahl: nennt die Rechengeschwindigkeit der laufenden Analyse.
describe('AnalysisComponent speed hint', () => {
  it('says „measuring" until the engine reported a speed', () => {
    const c = makeComponent({ fen: START });
    c.ngOnInit();
    expect(c.speedHint).toBe('analysis.speedWaiting');
    c.ngOnDestroy();
  });

  // d8-rk-engine-tooltip-kn-jargon: volle Zahlen mit Tausenderpunkt statt „kN/s“ (die Einheit nennt der Text in Worten).
  it('full numbers with thousands separators and no decimals — no kN/MN jargon', () => {
    const c = makeComponent({ fen: START });
    c.ngOnInit();
    c.engineOn = true;

    (c as any).onEngineUpdate(c.currentFen, 20, [], 8234567, 3450000);
    expect(c.speedHint).toContain('3.450.000');
    expect(c.speedHint).toContain('8.234.567');
    expect(c.speedHint).not.toContain('kN');
    expect(c.speedHint).not.toContain('MN');

    (c as any).onEngineUpdate(c.currentFen, 20, [], 90000, 45000);
    expect(c.speedHint).toContain('45.000');
    c.ngOnDestroy();
  });

  it('never throws, even with an unusable locale (getter runs during change detection)', () => {
    const c = makeComponent({ fen: START }, { locale: 'nicht-echt' });
    c.ngOnInit();
    c.engineOn = true;
    (c as any).onEngineUpdate(c.currentFen, 20, [], 1000, 2000);
    expect(() => c.speedHint).not.toThrow();
    c.ngOnDestroy();
  });

  it('reverts to „measuring" after switching position (no stale speed)', () => {
    const c = makeComponent({ fen: START });
    c.ngOnInit();
    c.engineOn = true;
    (c as any).onEngineUpdate(c.currentFen, 20, [], 5000, 12345);
    expect(c.speedHint).not.toBe('analysis.speedWaiting');

    (c as any).onEngineUpdate(c.currentFen, 0, [], 0, 0);
    expect(c.speedHint).toBe('analysis.speedWaiting');
    c.ngOnDestroy();
  });
});

// Gemeldet aus Prod: die Analyse einer Mattstellung zeigte dauerhaft „Berechne…", obwohl bei
// Matt nichts zu rechnen ist (der Engine wird bewusst kein `go` geschickt). Statt zu schweigen
// muss die Karte das ERGEBNIS benennen. Stellung + Züge stammen aus der Meldung.
describe('AnalysisComponent terminal positions', () => {
  const MATE_FEN = '8/5Qpk/3Bp3/4P2p/8/7P/5PP1/r2r1nK1 b - - 0 1';
  const MATE_MOVES = 'f1g3,g1h2,h5h4,f2g3,d1h1';   // ...Rh1# → Weiß ist matt

  it('names the result instead of pretending to calculate (mate at the end of the line)', () => {
    const c = makeComponent({ fen: MATE_FEN, moves: MATE_MOVES });
    c.ngOnInit();

    expect(c.line.map((n: any) => n.san).join(' ')).toBe('Ng3+ Kh2 h4 fxg3 Rh1#');
    expect(c.terminal).toBe('mate-black-wins');
    expect(c.terminalText).toBe('analysis.mateBlackWins');
    expect(c.evalText).toBe('0-1');
    expect(c.whiteHeight).toBe(0);
    // Kein `go` an die Engine — es gibt keinen legalen Zug.
    expect((c as any).engine.analyze).not.toHaveBeenCalled();
    c.ngOnDestroy();
  });

  it('clears the terminal state when stepping back into a playable position', () => {
    const c = makeComponent({ fen: MATE_FEN, moves: MATE_MOVES });
    c.ngOnInit();
    expect(c.terminal).toBe('mate-black-wins');

    c.prev();                       // einen Halbzug zurück → wieder spielbar
    expect(c.terminal).toBeNull();
    expect(c.terminalText).toBe('');
    expect((c as any).engine.analyze).toHaveBeenCalled();
    c.ngOnDestroy();
  });

  it('recognises stalemate as a draw', () => {
    const c = makeComponent({ fen: '7k/5Q2/6K1/8/8/8/8/8 b - - 0 1' });   // Schwarz patt
    c.ngOnInit();
    expect(c.terminal).toBe('stalemate');
    expect(c.evalText).toBe('½-½');
    expect(c.whiteHeight).toBe(50);
    c.ngOnDestroy();
  });

  it('says nothing about a position that is merely check (engine keeps running)', () => {
    const c = makeComponent({ fen: MATE_FEN, moves: 'f1g3' });   // Ng3+ ist Schach, kein Matt
    c.ngOnInit();
    expect(c.terminal).toBeNull();
    expect((c as any).engine.analyze).toHaveBeenCalled();
    c.ngOnDestroy();
  });
});

// Zwei Grenzen, eine Kette: das Auswahlfeld bietet Tiefen an, der Service klemmt sie. Weichen
// sie auseinander, wählt man 50 und bekommt stillschweigend 40 — genau so war es vor 0.374.0.
describe('AnalysisComponent depth options', () => {
  it('offers every depth up to 50', () => {
    expect(Math.max(...DEPTH_OPTIONS)).toBe(50);
  });

  it('every offered depth survives the engine clamp unchanged', () => {
    const engine = new AnalysisEngineService();     // echter Service, kein Worker nötig
    for (const d of DEPTH_OPTIONS) {
      engine.setDepth(d);
      expect(engine.depthLimit).withContext(`Tiefe ${d} wurde gekappt`).toBe(d);
    }
  });
});

// Vergleichsmodus: eine ZWEITE Engine-Instanz rechnet dieselbe Stellung. Der heikle Teil ist
// nicht die Anzeige, sondern das Aufräumen — eine vergessene Instanz behielte ihren WASM-Worker
// und ihren laufenden Analyse-Strom, unsichtbar und dauerhaft.
describe('AnalysisComponent compare mode', () => {
  const ENGINES = [
    { id: 'eei_a', name: 'RookHub Server', maxThreads: 8, maxHash: 512 },
    { id: 'eei_b', name: 'RookHub PC', maxThreads: 30, maxHash: 4096 },
  ];
  const KEYS = ['rookhub_analysis_compare', 'rookhub_analysis_compare_engine', 'rookhub_analysis_engine_provider'];

  afterEach(() => { for (const k of KEYS) { try { localStorage.removeItem(k); } catch {} } });

  it('is off by default and creates no second engine', () => {
    const c = makeComponent({ fen: START }, { loggedIn: true, engines: ENGINES });
    c.ngOnInit();
    expect(c.compare.on).toBeFalse();
    expect(c.compare.engine).toBeUndefined();
    c.ngOnDestroy();
  });

  it('creates a second engine when switched on and tears it down when switched off', async () => {
    const c = makeComponent({ fen: START }, { loggedIn: true, engines: ENGINES });
    c.ngOnInit();
    await new Promise(r => setTimeout(r));

    c.compare.on = true;
    c.compare.onToggle();
    const second = c.compare.engine;
    expect(second).toBeDefined();
    expect(second).not.toBe((c as any).engine);      // eigene Instanz, nicht der Singleton
    spyOn(second, 'destroy').and.callThrough();

    c.compare.on = false;
    c.compare.onToggle();
    expect(second.destroy).toHaveBeenCalled();
    expect(c.compare.engine).toBeUndefined();
    expect(c.compare.lines.length).toBe(0);
    c.ngOnDestroy();
  });

  it('destroys the second engine on ngOnDestroy (no orphaned worker)', async () => {
    const c = makeComponent({ fen: START }, { loggedIn: true, engines: ENGINES });
    c.ngOnInit();
    await new Promise(r => setTimeout(r));
    c.compare.on = true;
    c.compare.onToggle();
    const second = c.compare.engine;
    spyOn(second, 'destroy').and.callThrough();

    c.ngOnDestroy();
    expect(second.destroy).toHaveBeenCalled();
  });

  it('never compares an engine with itself', async () => {
    const c = makeComponent({ fen: START }, { loggedIn: true, engines: ENGINES });
    c.ngOnInit();
    await new Promise(r => setTimeout(r));

    c.selectedEngineId = 'eei_a';
    c.compare.engineId = 'eei_a';                     // dieselbe wie die Haupt-Engine
    c.compare.on = true;
    c.compare.onToggle();

    expect(c.compare.engineId).not.toBe('eei_a');     // wurde auf eine andere umgestellt
    c.ngOnDestroy();
  });

  it('labels both sides so it is clear which lines belong to which engine', async () => {
    const c = makeComponent({ fen: START }, { loggedIn: true, engines: ENGINES });
    c.ngOnInit();
    await new Promise(r => setTimeout(r));
    c.selectedEngineId = 'eei_a';
    c.compare.engineId = 'eei_b';

    expect(c.mainEngineName).toBe('RookHub Server');
    expect(c.compareEngineName).toBe('RookHub PC');
    c.ngOnDestroy();
  });

  it('drops compare results that belong to a position already left', async () => {
    const c = makeComponent({ fen: START }, { loggedIn: true, engines: ENGINES });
    c.ngOnInit();
    await new Promise(r => setTimeout(r));
    c.compare.on = true;
    c.compare.onToggle();

    (c as any).compare.onUpdate('8/8/8/8/8/8/8/K6k w - - 0 1', 20, [
      { multipv: 1, depth: 20, scoreType: 'cp', score: 50, evalText: '+0.50', pvUci: ['a1b1'] },
    ], 1000);

    expect(c.compare.lines.length).toBe(0);           // fremde Stellung → verworfen
    c.ngOnDestroy();
  });

  it('passes depth and line count on to the second engine', async () => {
    const c = makeComponent({ fen: START }, { loggedIn: true, engines: ENGINES });
    c.ngOnInit();
    await new Promise(r => setTimeout(r));
    c.compare.on = true;
    c.compare.onToggle();
    const second = c.compare.engine;

    c.depthSetting = 35;
    c.onDepthChange();
    expect(second.depthLimit).toBe(35);

    c.linesCount = 4;
    c.onLinesChange();
    expect(second.linesRequested).toBe(4);
    c.ngOnDestroy();
  });
});

// Ein Vergleich mit falschem Etikett ist schlimmer als gar keiner: Fällt eine Seite auf die
// Browser-Engine zurück, MUSS die Beschriftung das sagen — sonst steht „RookHub PC" über
// Zahlen, die der Browser gerechnet hat.
describe('AnalysisComponent compare mode labelling on fallback', () => {
  // MUSS sein: onCompareToggle() schreibt rookhub_analysis_compare='1' nach localStorage.
  // Jasmine mischt die Spec-Reihenfolge per Default — ohne Aufraeumung sieht ein spaeter
  // laufendes „is off by default" den Rest und wird je nach Seed rot.
  const KEYS = ['rookhub_analysis_compare', 'rookhub_analysis_compare_engine',
                'rookhub_analysis_engine_provider'];
  afterEach(() => { for (const k of KEYS) { try { localStorage.removeItem(k); } catch {} } });

  const ENGINES = [
    { id: 'eei_a', name: 'RookHub Server', maxThreads: 8, maxHash: 512 },
    { id: 'eei_b', name: 'RookHub PC', maxThreads: 30, maxHash: 4096 },
  ];

  it('names the browser engine once the compare engine has fallen back', async () => {
    const c = makeComponent({ fen: START }, { loggedIn: true, engines: ENGINES });
    c.ngOnInit();
    await new Promise(r => setTimeout(r));
    c.selectedEngineId = 'eei_a';
    c.compare.engineId = 'eei_b';
    c.compare.on = true;
    c.compare.onToggle();

    expect(c.compareEngineName).toBe('RookHub PC');
    c.compare.fallback = true;
    expect(c.compareEngineName).toBe('analysis.engineBrowser');
    c.ngOnDestroy();
  });

  it('does the same for the main engine', () => {
    const c = makeComponent({ fen: START }, { loggedIn: true, engines: ENGINES });
    c.ngOnInit();
    c.externalEnginesList = ENGINES;
    c.selectedEngineId = 'eei_a';
    expect(c.mainEngineName).toBe('RookHub Server');

    c.remoteFallback = true;
    expect(c.mainEngineName).toBe('analysis.engineBrowser');
    c.ngOnDestroy();
  });

  it('resets the fallback flag when the comparison is switched off', async () => {
    const c = makeComponent({ fen: START }, { loggedIn: true, engines: ENGINES });
    c.ngOnInit();
    await new Promise(r => setTimeout(r));
    c.compare.on = true;
    c.compare.onToggle();
    c.compare.fallback = true;

    c.compare.on = false;
    c.compare.onToggle();
    expect(c.compare.fallback).toBeFalse();
    c.ngOnDestroy();
  });
});

// Befunde aus dem adversarialen Review des Vergleichsmodus — jeder Test hält eine der
// bestätigten Lücken fest.
describe('AnalysisComponent compare mode hardening', () => {
  const ENGINES = [
    { id: 'eei_a', name: 'RookHub Server', maxThreads: 8, maxHash: 512 },
    { id: 'eei_b', name: 'RookHub PC', maxThreads: 30, maxHash: 4096 },
  ];
  const KEYS = ['rookhub_analysis_compare', 'rookhub_analysis_compare_engine', 'rookhub_analysis_engine_provider'];
  afterEach(() => { for (const k of KEYS) { try { localStorage.removeItem(k); } catch {} } });

  const MATE_FEN = '8/5Qpk/3Bp3/4P2p/8/7P/5PP1/r2r1nK1 b - - 0 1';
  const MATE_MOVES = 'f1g3,g1h2,h5h4,f2g3,d1h1';

  it('does not start a search in a terminal position when depth or line count changes', () => {
    const c = makeComponent({ fen: MATE_FEN, moves: MATE_MOVES });
    c.ngOnInit();
    expect(c.terminal).toBe('mate-black-wins');
    (c as any).engine.analyze.calls.reset();

    c.engineOn = true;
    c.depthSetting = 35;
    c.onDepthChange();
    c.linesCount = 4;
    c.onLinesChange();

    expect((c as any).engine.analyze).not.toHaveBeenCalled();
    c.ngOnDestroy();
  });

  it('keeps both engines apart when the MAIN engine is switched onto the compare engine', async () => {
    const c = makeComponent({ fen: START }, { loggedIn: true, engines: ENGINES });
    c.ngOnInit();
    await new Promise(r => setTimeout(r));
    c.selectedEngineId = 'eei_a';
    c.compare.engineId = 'eei_b';
    c.compare.on = true;
    c.compare.onToggle();

    c.selectedEngineId = 'eei_b';        // Haupt-Engine wandert auf die Vergleichs-Engine
    c.onEngineSelect();

    expect(c.compare.engineId).not.toBe('eei_b');
    c.ngOnDestroy();
  });

  it('separates the two sides after a reload that stored the same engine twice', async () => {
    localStorage.setItem('rookhub_analysis_engine_provider', 'eei_a');
    localStorage.setItem('rookhub_analysis_compare', '1');
    localStorage.setItem('rookhub_analysis_compare_engine', 'eei_a');   // dieselbe wie Haupt

    const c = makeComponent({ fen: START }, { loggedIn: true, engines: ENGINES });
    c.ngOnInit();
    await new Promise(r => setTimeout(r));

    expect(c.selectedEngineId).toBe('eei_a');
    expect(c.compare.engineId).not.toBe('eei_a');
    c.ngOnDestroy();
  });

  it('falls back to the browser engine when the stored compare engine no longer exists', async () => {
    localStorage.setItem('rookhub_analysis_engine_provider', 'eei_a');   // Haupt = externe Engine
    localStorage.setItem('rookhub_analysis_compare', '1');
    localStorage.setItem('rookhub_analysis_compare_engine', 'eei_weg');  // abgemeldet

    const c = makeComponent({ fen: START }, { loggedIn: true, engines: ENGINES });
    c.ngOnInit();
    await new Promise(r => setTimeout(r));

    expect(c.compare.engineId).toBe('wasm');
    expect(c.compareEngineName).toBe('analysis.engineBrowser');   // nie ein leeres Etikett
    c.ngOnDestroy();
  });

  it('picks a valid engine when the stored one is gone AND the browser slot is taken', async () => {
    // Haupt-Engine ist der Browser, die gespeicherte Vergleichs-Engine existiert nicht mehr:
    // „Browser" wäre dann ein Selbstvergleich, es muss also eine echte Engine gewählt werden.
    localStorage.setItem('rookhub_analysis_compare', '1');
    localStorage.setItem('rookhub_analysis_compare_engine', 'eei_weg');

    const c = makeComponent({ fen: START }, { loggedIn: true, engines: ENGINES });
    c.ngOnInit();
    await new Promise(r => setTimeout(r));

    expect(c.selectedEngineId).toBe('wasm');
    expect(['eei_a', 'eei_b']).toContain(c.compare.engineId);
    expect(c.compareEngineName).not.toBe('');
    c.ngOnDestroy();
  });

  it('shows no comparison block when the switch is on but no second engine exists', () => {
    localStorage.setItem('rookhub_analysis_compare', '1');
    const c = makeComponent({ fen: START }, { loggedIn: false });   // keine Engine-Liste
    c.ngOnInit();

    expect(c.compare.on).toBeTrue();
    expect(c.compare.running).toBeFalse();     // Template zeigt daran nichts an
    c.ngOnDestroy();
  });

  it('reports a crash of the compare engine instead of showing „calculating" forever', async () => {
    const c = makeComponent({ fen: START }, { loggedIn: true, engines: ENGINES });
    c.ngOnInit();
    await new Promise(r => setTimeout(r));
    c.compare.on = true;
    c.compare.onToggle();
    expect(c.compare.crashed).toBeFalse();

    c.compare.engine['fatalError$'].next('crash');
    expect(c.compare.crashed).toBeTrue();

    c.compare.on = false;
    c.compare.onToggle();
    expect(c.compare.crashed).toBeFalse();     // beim Abschalten zurückgesetzt
    c.ngOnDestroy();
  });
});

// Regressionsnetz fuer die Invarianten, die die Codereview als „von nichts erzwungen"
// beanstandet hat. Jede dieser Specs faellt ohne den zugehoerigen Fix um.
describe('AnalysisComponent compare mode invariants', () => {
  const KEYS = ['rookhub_analysis_compare', 'rookhub_analysis_compare_engine',
                'rookhub_analysis_engine_provider'];
  afterEach(() => { for (const k of KEYS) { try { localStorage.removeItem(k); } catch {} } });

  const ENGINES = [
    { id: 'eei_a', name: 'RookHub Server', maxThreads: 8, maxHash: 512 },
    { id: 'eei_b', name: 'RookHub PC', maxThreads: 30, maxHash: 4096 },
  ];

  it('refuses to compare the browser engine with itself when no second engine exists', async () => {
    const c = makeComponent({ fen: START }, { loggedIn: true, engines: [] });
    c.ngOnInit();
    await new Promise(r => setTimeout(r));

    c.compare.on = true;
    c.compare.onToggle();

    // Ohne den Fix baute startCompare() hier eine zweite WASM-Instanz: zwei 7-MB-Kerne auf
    // demselben Prozessorkern, fuer zwei garantiert identische Linienlisten.
    expect(c.compare.engine).toBeUndefined();
    expect((c as any).__compareEngines.length).toBe(0);
    expect(c.compare.on).toBeFalse();                       // ehrlich abgeschaltet
    expect(localStorage.getItem('rookhub_analysis_compare')).toBe('0');
    c.ngOnDestroy();
  });

  it('builds the compare engine only once when restoring a colliding selection', async () => {
    localStorage.setItem('rookhub_analysis_engine_provider', 'eei_a');
    localStorage.setItem('rookhub_analysis_compare', '1');
    localStorage.setItem('rookhub_analysis_compare_engine', 'eei_a');   // dieselbe wie Haupt
    const c = makeComponent({ fen: START }, { loggedIn: true, engines: ENGINES });
    c.ngOnInit();
    await new Promise(r => setTimeout(r));

    // Vorher lief startCompare() zweimal: applyEngineSelection() baute eine Instanz, die
    // naechste Zeile in ngOnInit zerstoerte sie sofort wieder und baute eine zweite.
    expect((c as any).__compareEngines.length).toBe(1);
    expect(c.compare.engine).toBeDefined();
    c.ngOnDestroy();
  });

  it('clears the crash flag when the position changes', async () => {
    const c = makeComponent({ fen: START }, { loggedIn: true, engines: ENGINES });
    c.ngOnInit();
    await new Promise(r => setTimeout(r));
    c.compare.on = true;
    c.compare.onToggle();

    c.compare.engine['fatalError$'].next('crash');
    expect(c.compare.crashed).toBeTrue();

    (c as any).refresh();
    // Der Service setzt bei neuer FEN sein Crash-Budget selbst zurueck - die Karte darf dann
    // nicht weiter behaupten, die Engine sei abgestuerzt.
    expect(c.compare.crashed).toBeFalse();
    c.ngOnDestroy();
  });

  it('routes compare-engine telemetry into the same sink as the main engine', async () => {
    const c = makeComponent({ fen: START }, { loggedIn: true, engines: ENGINES });
    c.ngOnInit();
    await new Promise(r => setTimeout(r));
    const sink = jasmine.createSpy('reportEngineEvent');
    (c as any).engine.reportEngineEvent = sink;

    c.compare.on = true;
    c.compare.onToggle();
    c.compare.engine.reportEngineEvent('crash', 'boom');

    // Von Hand gebaute Instanz: ohne Verdrahtung waeren ihre Abstuerze die einzigen,
    // die nirgends im Log auftauchen - ausgerechnet die mit dem hoechsten Speicherdruck.
    expect(sink).toHaveBeenCalledWith('compare_crash', 'boom');
    c.ngOnDestroy();
  });
});

// Suchtimer neben „Tiefe x/y": läuft ab Suchstart einer Stellung, über eine Fortsetzung nach
// Abriss hinweg (dieselbe Stellung, weiter „läuft"), und friert beim Ende der Suche ein.
describe('AnalysisComponent Suchtimer', () => {
  it('formatElapsed rendert m:ss', () => {
    expect(AnalysisComponent.formatElapsed(5)).toBe('0:05');
    expect(AnalysisComponent.formatElapsed(65)).toBe('1:05');
    expect(AnalysisComponent.formatElapsed(720)).toBe('12:00');
  });

  it('läuft ab Suchstart, über weitere Zeilen hinweg, und friert beim Ende ein', () => {
    const c = makeComponent({ fen: START });
    let now = 100_000;
    c.nowFn = () => now;
    c.ngOnInit();
    const st = (running: boolean, depth = 0) =>
      c.__engine.analysis$.next({ fen: c.currentFen, depth, lines: [], running, nodes: 0, nps: 0 });

    st(true);
    now += 30_000; c.updateClocks();
    expect(c.searchTime).toBe('0:30');

    st(true, 27);                       // neue Zeile derselben Suche (auch nach Fortsetzung) → läuft weiter
    now += 45_000; c.updateClocks();
    expect(c.searchTime).toBe('1:15');

    st(false, 27);                      // Suche beendet → eingefroren
    now += 60_000; c.updateClocks();
    expect(c.searchTime).toBe('1:15');

    st(true, 0);                        // neue Suche (z. B. nach Zug) → Timer beginnt von vorn
    now += 3_000; c.updateClocks();
    expect(c.searchTime).toBe('0:03');
    c.ngOnDestroy();
  });
});

// Bewertungsleiste: Jede neue Suche beginnt mit einem Zwischenstand OHNE Linien. Früher sprang die
// Leiste darauf bei jedem Zug auf 0.00 und erst mit der ersten Zeile (externe Engine: Sekunden
// später) wieder zurück — sichtbar unruhig. Sie hält jetzt den letzten Wert, bis die neue Suche
// etwas Belastbares liefert.
describe('AnalysisComponent eval bar holds its value between searches', () => {
  const line = (depth: number, score: number, scoreType: 'cp' | 'mate' = 'cp') =>
    ({ multipv: 1, depth, scoreType, score, evalText: `ev${score}@${depth}`, pvUci: ['e2e4'] });

  it('keeps the previous eval while the next position has no engine line yet', () => {
    const c = makeComponent({ fen: START, moves: 'e2e4,e7e5' });
    c.ngOnInit();
    c.prev();
    (c as any).onEngineUpdate(c.currentFen, 20, [line(20, 80)]);
    const held = c.whiteHeight;
    expect(held).toBeGreaterThan(50);

    c.next();                                            // Zug → neue Suche
    c.running = true;
    (c as any).onEngineUpdate(c.currentFen, 0, []);      // gestartet, noch keine Zeile
    expect(c.whiteHeight).toBe(held);
    expect(c.evalText).toBe('ev80@20');
    c.ngOnDestroy();
  });

  it('ignores shallow evals of a running search and takes over once it is deep enough', () => {
    const c = makeComponent({ fen: START });
    c.ngOnInit();
    (c as any).onEngineUpdate(c.currentFen, 20, [line(20, 30)]);
    c.running = true;

    (c as any).onEngineUpdate(c.currentFen, 3, [line(3, -250)]);   // Tiefe 3: Ausreißer
    expect(c.evalText).toBe('ev30@20');

    (c as any).onEngineUpdate(c.currentFen, 10, [line(10, 45)]);   // Schwelle erreicht
    expect(c.evalText).toBe('ev45@10');
    c.ngOnDestroy();
  });

  it('shows a mate immediately, even at low depth', () => {
    const c = makeComponent({ fen: START });
    c.ngOnInit();
    c.running = true;
    (c as any).onEngineUpdate(c.currentFen, 4, [line(4, 2, 'mate')]);
    expect(c.whiteHeight).toBe(100);
    c.ngOnDestroy();
  });

  it('takes a shallow result once the search has ended', () => {
    const c = makeComponent({ fen: START });
    c.ngOnInit();
    c.running = false;                                   // Suche beendet/gestoppt
    (c as any).onEngineUpdate(c.currentFen, 6, [line(6, -60)]);
    expect(c.evalText).toBe('ev-60@6');
    c.ngOnDestroy();
  });

  it('the settle depth stays below every selectable depth (a full search always reaches it)', () => {
    // Liegt die Schwelle über dem kleinsten Tiefenwert, übernähme die Leiste bei laufender Suche
    // nie etwas — sie erführe den Wert erst, wenn die Suche endet.
    const c = makeComponent({ fen: START });
    c.ngOnInit();
    c.running = true;
    const minDepth = Math.min(...DEPTH_OPTIONS);
    (c as any).onEngineUpdate(c.currentFen, minDepth, [line(minDepth, 120)]);
    expect(c.evalText).toBe(`ev120@${minDepth}`);
    c.ngOnDestroy();
  });
});

describe('AnalysisComponent Verlauf + Sterne (0.603.0)', () => {
  beforeEach(() => jasmine.clock().install());
  afterEach(() => jasmine.clock().uninstall());

  const labels = (c: any) => c.starredList.map((n: any) => c.starLabel(n));

  it('speichert gedrosselt unter EINER Kennung — nur angemeldet, nicht die leere Grundstellung', () => {
    const c = makeComponent({}, { loggedIn: true });
    c.ngOnInit();
    jasmine.clock().tick(2000);
    expect(c.__history.save).not.toHaveBeenCalled();          // Grundstellung ohne Züge ist keine Analyse

    c.onMove({ orig: 'e2', dest: 'e4' });
    c.onMove({ orig: 'e7', dest: 'e5' });
    jasmine.clock().tick(1499);
    expect(c.__history.save).not.toHaveBeenCalled();
    jasmine.clock().tick(1);
    expect(c.__history.save).toHaveBeenCalledOnceWith({
      id: null, startFen: START, title: null, tree: { n: [{ p: -1, u: 'e2e4' }, { p: 0, u: 'e7e5' }] }, current: 1,
    });
    expect(c.historyId).toBe(41);

    c.onMove({ orig: 'g1', dest: 'f3' });
    jasmine.clock().tick(1500);
    expect(c.__history.save.calls.mostRecent().args[0]).toEqual(jasmine.objectContaining({
      id: 41, current: 2, tree: { n: [{ p: -1, u: 'e2e4' }, { p: 0, u: 'e7e5' }, { p: 1, u: 'g1f3' }] },
    }));
    c.ngOnDestroy();
  });

  it('abgemeldet wird nichts gespeichert, Sterne gehen trotzdem', () => {
    const c = makeComponent({ fen: START, moves: 'e2e4' });
    c.ngOnInit();
    c.toggleStar();
    jasmine.clock().tick(5000);
    expect(c.__history.save).not.toHaveBeenCalled();
    expect(labels(c)).toEqual(['1.e4']);
    c.ngOnDestroy();
  });

  it('Sterne: umschalten, beschriften, springen — und ein anderer Zug wird eine Variante, die Sterne bleiben', () => {
    const c = makeComponent({ fen: START, moves: 'e2e4,e7e5,g1f3' }, { loggedIn: true });
    c.ngOnInit();
    c.goTo(1); c.toggleStar();
    c.goTo(2); c.toggleStar();
    c.goTo(3); c.toggleStar(); c.toggleStar();                 // zweimal = wieder weg
    expect(labels(c)).toEqual(['1.e4', '1…e5']);
    expect(c.starLabel(c.root)).toBe('analysis.star.start');

    c.goTo(1);
    c.onMove({ orig: 'c7', dest: 'c5' });                      // ab 1.e4 ein anderer Zug → Variante, die Hauptlinie bleibt
    expect(c.line.map((n: any) => n.san)).toEqual(['e4', 'c5']);
    expect(c.root.children[0].children.map((n: any) => n.san)).toEqual(['e5', 'c5']);
    expect(labels(c)).toEqual(['1.e4', '1…e5']);
    c.goToNode(c.starredList[1]);                              // Sprung zurück in die Hauptlinie
    expect(c.line.map((n: any) => n.san)).toEqual(['e4', 'e5', 'Nf3']);
    expect(c.ply).toBe(2);
    jasmine.clock().tick(1500);
    expect(c.__history.save.calls.mostRecent().args[0].tree).toEqual({ n: [
      { p: -1, u: 'e2e4', s: true }, { p: 0, u: 'e7e5', s: true }, { p: 1, u: 'g1f3' }, { p: 0, u: 'c7c5' },
    ] });
    c.ngOnDestroy();
  });

  it('ein Eintrag aus dem Verlauf kommt mit Baum, Stand und Sternen aufs Brett und wird unter seiner Kennung weitergeführt', () => {
    const c = makeComponent({}, { loggedIn: true });
    c.ngOnInit();
    // 1.d4 d5 2.c4 (1...Nf6) — gestanden bei 1...Nf6, Sterne auf der Ausgangsstellung und 2.c4
    c.openHistoryEntry({ id: 7, startFen: START, moves: ['d2d4', 'd7d5', 'c2c4'], ply: 2, title: 'Carlsen – Nakamura',
      preview: '', moveCount: 3, nodeCount: 4, starCount: 2, current: 3, createdAt: '', updatedAt: '',
      tree: { s: true, n: [{ p: -1, u: 'd2d4' }, { p: 0, u: 'd7d5' }, { p: 1, u: 'c2c4', s: true }, { p: 0, u: 'g8f6', e: '+0.20' }] } });
    expect(c.line.map((n: any) => n.san)).toEqual(['d4', 'Nf6']);
    expect(c.ply).toBe(2);
    expect(c.currentNode.evalText).toBe('+0.20');
    expect(labels(c)).toEqual(['analysis.star.start', '2.c4']);
    jasmine.clock().tick(1500);
    expect(c.__history.save).not.toHaveBeenCalled();            // eben geladen = nichts Neues
    c.prev();
    jasmine.clock().tick(1500);
    expect(c.__history.save.calls.mostRecent().args[0]).toEqual(jasmine.objectContaining({ id: 7, current: 0, title: 'Carlsen – Nakamura' }));

    // Zurücksetzen = neue Analyse: ohne Kennung, ohne Sterne
    c.reset();
    expect(c.historyId).toBeNull();
    expect(c.starredList).toEqual([]);
    c.ngOnDestroy();
  });

  it('?history=<id> scheitert: Hinweis wie beim Öffnen aus der Liste statt stiller Grundstellung (F2-009)', () => {
    const c = makeComponent({ history: '9' }, { loggedIn: true });
    c.__history.get.and.returnValue(throwError(() => ({ status: 404 })));
    c.ngOnInit();
    expect(c.__history.get).toHaveBeenCalledWith(9);
    expect(c.__snackbar.warn).toHaveBeenCalledWith('analysis.history.loadFailed');
    c.ngOnDestroy();
  });

  it('ein Eintrag aus der Liste (ohne Baum) wird erst geholt', () => {
    const c = makeComponent({}, { loggedIn: true });
    c.ngOnInit();
    const full = { id: 9, startFen: START, moves: ['e2e4'], ply: 1, title: null, preview: '', moveCount: 1, nodeCount: 1,
      starCount: 0, current: 0, createdAt: '', updatedAt: '', tree: { n: [{ p: -1, u: 'e2e4' }] } };
    c.__history.get.and.returnValue(of(full));
    c.openHistoryEntry({ ...full, tree: null });
    expect(c.__history.get).toHaveBeenCalledWith(9);
    expect(c.line.map((n: any) => n.san)).toEqual(['e4']);
    expect(c.historyId).toBe(9);
    c.ngOnDestroy();
  });

  it('ein geladenes PGN nimmt die Namen als Titel und die Varianten mit', () => {
    const c = makeComponent({}, { loggedIn: true });
    c.ngOnInit();
    c.pgnInput = '[White "Carlsen"]\n[Black "Nakamura"]\n\n1. e4 e5 (1... c5 2. Nf3) 2. Nf3 *';
    c.loadPgn();
    expect(c.line.map((n: any) => n.san)).toEqual(['e4', 'e5', 'Nf3']);
    expect(c.ply).toBe(3);
    jasmine.clock().tick(1500);
    expect(c.__history.save.calls.mostRecent().args[0]).toEqual(jasmine.objectContaining({
      title: 'Carlsen – Nakamura', current: 2,
      tree: { n: [{ p: -1, u: 'e2e4' }, { p: 0, u: 'e7e5' }, { p: 1, u: 'g1f3' }, { p: 0, u: 'c7c5' }, { p: 3, u: 'g1f3' }] },
    }));
    c.ngOnDestroy();
  });

  it('Verlassen der Seite schickt den letzten Stand sofort', () => {
    const c = makeComponent({}, { loggedIn: true });
    c.ngOnInit();
    c.onMove({ orig: 'e2', dest: 'e4' });
    c.ngOnDestroy();
    expect(c.__history.save).toHaveBeenCalledTimes(1);
  });
});

describe('AnalysisComponent Zugbaum (0.604.0)', () => {
  const sans = (nodes: any[]) => nodes.map((n: any) => n.san);

  function withVariation() {
    // 1.e4 e5 2.Nf3, dazu die Variante 1...c5 2.Nf3 — man steht am Ende der Variante
    const c = makeComponent({ fen: START, moves: 'e2e4,e7e5,g1f3' });
    c.ngOnInit();
    c.goTo(1);
    c.onMove({ orig: 'c7', dest: 'c5' });
    c.onMove({ orig: 'g1', dest: 'f3' });
    return c;
  }

  it('derselbe Zug geht in die vorhandene Fortsetzung, statt eine zweite anzulegen', () => {
    const c = makeComponent({ fen: START, moves: 'e2e4,e7e5,g1f3' });
    c.ngOnInit();
    c.goTo(1);
    c.onMove({ orig: 'e7', dest: 'e5' });
    expect(c.root.children[0].children.length).toBe(1);
    expect(sans(c.line)).toEqual(['e4', 'e5', 'Nf3']);   // die Fortsetzung bleibt erreichbar
    expect(c.ply).toBe(2);
    c.ngOnDestroy();
  });

  it('Variante hochstufen und zur Hauptvariante machen lassen Brett und Stand stehen', () => {
    const c = withVariation();
    const here = c.currentNode;
    const v0 = c.treeVersion;
    c.onTreeAction({ kind: 'promote', node: here });
    expect(sans(c.root.children[0].children)).toEqual(['c5', 'e5']);
    expect(c.currentNode).toBe(here);
    expect(c.treeVersion).toBeGreaterThan(v0);
    c.onTreeAction({ kind: 'mainline', node: c.root.children[0].children[1] });   // 1...e5 wieder nach vorn
    expect(sans(c.root.children[0].children)).toEqual(['e5', 'c5']);
    expect(sans(c.line)).toEqual(['e4', 'c5', 'Nf3']);
    c.ngOnDestroy();
  });

  it('ab hier löschen: steht man darin, geht es beim Zug davor weiter', () => {
    const c = withVariation();
    const c5 = c.root.children[0].children[1];
    c.onTreeAction({ kind: 'delete', node: c5 });
    expect(sans(c.root.children[0].children)).toEqual(['e5']);
    expect(sans(c.line)).toEqual(['e4', 'e5', 'Nf3']);
    expect(c.ply).toBe(1);
    expect(c.currentFen).toBe(c.root.children[0].fen);

    // Steht man woanders, bleibt man dort
    c.goTo(3);
    c.onTreeAction({ kind: 'delete', node: c.root.children[0].children[0].children[0] });   // 2.Nf3 der Hauptlinie
    expect(sans(c.line)).toEqual(['e4', 'e5']);
    expect(c.ply).toBe(2);
    c.ngOnDestroy();
  });

  it('Stern über das Menü', () => {
    const c = withVariation();
    c.onTreeAction({ kind: 'star', node: c.root.children[0] });
    expect(c.starredList.map((n: any) => c.starLabel(n))).toEqual(['1.e4']);
    c.ngOnDestroy();
  });

  it('die Bewertung kommt an den Zug, sobald sie belastbar ist', () => {
    const c = makeComponent({ fen: START, moves: 'e2e4' });
    c.ngOnInit();
    c.running = true;
    const line = (depth: number, score: number) => ({ multipv: 1, depth, scoreType: 'cp', score, evalText: (score > 0 ? '+' : '') + (score / 100).toFixed(2), pvUci: ['e7e5'] });
    (c as any).onEngineUpdate(c.currentFen, 4, [line(4, 90)]);
    expect(c.currentNode.evalText).toBeUndefined();          // flach: noch nicht
    const v0 = c.treeVersion;
    (c as any).onEngineUpdate(c.currentFen, 18, [line(18, 30)]);
    expect(c.currentNode.evalText).toBe('+0.30');
    expect(c.treeVersion).toBeGreaterThan(v0);
    c.ngOnDestroy();
  });

  it('Explorer/Repertoire-Züge aus der Mitte heraus werden eine Variante', () => {
    const c = makeComponent({ fen: START, moves: 'e2e4,e7e5' });
    c.ngOnInit();
    c.goTo(1);
    c.playRepertoireMoves(['c5', 'Nf3', 'Zz9']);
    expect(sans(c.line)).toEqual(['e4', 'c5', 'Nf3']);
    expect(sans(c.root.children[0].children)).toEqual(['e5', 'c5']);
    c.ngOnDestroy();
  });
});

// Codereview UX-014: die Brett-Steuerknöpfe trugen nur matTooltip — der Text landet dort als aria-describedby, die
// Knöpfe hießen für Screenreader bloß „Schaltfläche" (axe button-name, critical, 6 Knoten). Gerendert wird die echte
// Vorlage; nur die schweren Kind-Komponenten (Brett, Explorer, Menü …) fallen weg, die Knopfreihe bleibt unverändert.
describe('AnalysisComponent Brett-Steuerknöpfe (zugänglicher Name)', () => {
  let fixture: ComponentFixture<AnalysisComponent>;

  beforeEach(async () => {
    const engine: any = {
      analysis$: new Subject(), engineFatalError$: new Subject(), remoteFallback$: new Subject(), remoteInterrupted$: new Subject(),
      setMultiPv: () => {}, setDepth: () => {}, setNodeGoal: () => {}, nodeGoal: 500_000, setRemoteEngine: () => {},
      analyze: () => Promise.resolve(), stop: () => {}, destroy: () => {},
    };
    TestBed.overrideComponent(AnalysisComponent, {
      remove: { imports: [AnalysisBoardComponent, PositionSetupComponent, PositionLookupTabsComponent, HelpHintComponent,
        OpeningExplorerComponent, PositionMenuComponent, AnalysisMoveTreeComponent, MaiaSparringCardComponent] },
      add: { schemas: [NO_ERRORS_SCHEMA] },
    });
    await TestBed.configureTestingModule({
      imports: [AnalysisComponent],
      providers: [
        provideNoopAnimations(),
        provideTranslateService({ fallbackLang: 'en' }),
        { provide: AnalysisEngineService, useValue: engine },
        { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: { get: () => null } }, queryParamMap: of({ get: () => null }) } },
        { provide: Router, useValue: { navigateByUrl: () => {} } },
        { provide: SnackbarService, useValue: { show: () => {}, warn: () => {} } },
        { provide: AuthService, useValue: { isLoggedIn: false, has: () => false } },
        { provide: ExternalEngineService, useValue: { listEngines: () => new Subject(), analyse: () => {} } },
        { provide: AnalysisHistoryService, useValue: { save: () => of({}), get: () => of({}), list: () => of([]) } },
        { provide: MatDialog, useValue: { open: () => {} } },
        // Kein echter Maia-Dienst: der baute beim ersten Start einen Worker samt 45-MB-Modell.
        { provide: MaiaEngineService, useValue: { chooseMove: () => Promise.resolve(null), release: () => {}, status: () => 'idle', prepare: () => Promise.resolve(false) } },
        { provide: GamesService, useValue: { importPgn: () => of({ ids: [] }), analyzeUrl: (id: number) => `/api/games/${id}/analyze` } },
        { provide: AnalyzeGameService, useValue: { status: () => of(null), submit: () => of(false) } },
        PRESENT,
      ],
    }).compileComponents();
    fixture = TestBed.createComponent(AnalysisComponent);
    fixture.detectChanges();   // kein whenStable: die Seite hält eigene Zeitgeber offen
  });

  afterEach(() => fixture.destroy());

  it('jeder Symbolknopf der Zugreihe hat ein aria-label mit dem Text seines Tooltips', () => {
    const buttons: HTMLButtonElement[] = Array.from(fixture.nativeElement.querySelectorAll('.nav > button, .nav > app-move-nav button'));
    // Das „+“ und das ⋮ der Stellung sind eigene Komponenten.
    expect(buttons.map(b => b.getAttribute('aria-label'))).toEqual([
      'pgnViewer.nav.first (shortcuts.key.Shift+←)', 'pgnViewer.nav.previous (←)', 'pgnViewer.nav.next (→)', 'pgnViewer.nav.last (shortcuts.key.Shift+→)',
      'boardView.backToMain', 'analysis.engine', 'games.study.evals', 'boardView.split', 'analysis.flip',
    ]);
    const debugButtons = fixture.debugElement.queryAll(By.css('.nav > button, .nav > app-move-nav button'));
    expect(debugButtons.map(d => d.injector.get(MatTooltip).message)).toEqual(buttons.map(b => b.getAttribute('aria-label')!));
  });

  it('Brett drehen: Knopf in der Zeile über dem Brett, der in der Zugreihe nur im App-Vollbild', () => {
    const el = fixture.nativeElement as HTMLElement;
    const inRow = el.querySelector('.nav .flip-fs') as HTMLElement;
    expect(getComputedStyle(inRow).display).toBe('none');
    el.classList.add('app-fullscreen');
    expect(getComputedStyle(inRow).display).not.toBe('none');
    el.classList.remove('app-fullscreen');

    // Das Brett ist hier eine Attrappe; seinen Knopf prüft board-tools.spec.ts.
    const board = el.querySelector('app-analysis-board') as HTMLElement & { flippable?: boolean };
    expect(board.flippable).toBeTrue();
    board.dispatchEvent(new Event('flip'));
    expect(fixture.componentInstance.orientation).toBe('black');
  });

  // UI-Sweep 2026-11-10 (d10-rk-zugbaum-hinweis-lang-tastatur): der Bedienhinweis zum Zugbaum steht hinter dem ? der
  // Zugreihe, nicht mehr als dauerhafter Absatz unter der Zugliste.
  it('Zugbaum-Hinweis: ? im Kopf der Zugliste, kein Hinweistext unter dem Baum', () => {
    const c: any = fixture.componentInstance;
    c.onMove({ orig: 'e2', dest: 'e4' });
    expect(c.root.children.length).toBe(1);
    fixture.detectChanges();
    const hint = fixture.nativeElement.querySelector('app-help-hint.tree-help') as HTMLElement & { text?: string };
    expect(hint).not.toBeNull();
    expect(hint.text).toBe('analysis.tree.hint');
    expect(fixture.nativeElement.querySelector('.tree-hint')).toBeNull();
  });

  it('während des Sparrings: Engine-Schalter gesperrt, „Engine pausiert" statt „Engine aus"', async () => {
    const c: any = fixture.componentInstance;
    c.spar.sparring = { start: c.root, tip: c.root, userColor: 'white', engineWasOn: true };
    c.engineOn = false;
    fixture.detectChanges();
    await new Promise(r => setTimeout(r));   // ngModel reicht disabled asynchron an den Schalter
    fixture.detectChanges();
    const card: HTMLElement = fixture.nativeElement.querySelector('.engine-card');
    expect(card.textContent).toContain('analysis.maia.enginePaused');
    expect(card.textContent).not.toContain('analysis.engineOff');
    expect(fixture.debugElement.query(By.directive(MatSlideToggle)).componentInstance.disabled).toBeTrue();
  });
});

describe('AnalysisComponent Sparring gegen Maia', () => {
  const flush = () => new Promise<void>(r => setTimeout(r));
  const AFTER_E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';

  /** Komponente an der Grundstellung, Engine an, Sparring gestartet (der Nutzer spielt Weiß). */
  function sparringAtStart(params: Record<string, string | null> = { fen: START }) {
    const c = makeComponent(params);
    c.ngOnInit();
    c.engineOn = true;
    c.spar.startSparring();
    return c;
  }

  it('Start schaltet die Engine aus, merkt den Zustand und schreibt NICHT in localStorage', () => {
    const c = makeComponent({ fen: START });
    c.ngOnInit();
    c.engineOn = true;
    const stop = spyOn(c.__engine, 'stop').and.callThrough();
    const setItem = spyOn(Storage.prototype, 'setItem').and.callThrough();
    c.spar.startSparring();
    expect(c.spar.sparring).toEqual({ start: c.root, tip: c.root, userColor: 'white', engineWasOn: true });
    expect(c.engineOn).toBeFalse();
    expect(c.orientation).toBe('white');
    expect(stop).toHaveBeenCalled();
    expect(c.shapes).toEqual([]);
    expect(setItem.calls.allArgs().filter(a => a[0] === 'rookhub_analysis_engine')).toEqual([]);
    c.ngOnDestroy();
  });

  it('startet nicht in einer Stellung, die zu Ende ist (Matt)', () => {
    const c = makeComponent({ fen: START, moves: 'f2f3,e7e5,g2g4,d8h4' });
    c.ngOnInit();
    c.spar.startSparring();
    expect(c.spar.sparring).toBeNull();
    c.ngOnDestroy();
  });

  it('eigener Zug → Maia antwortet: ihr Zug steht als Kind im Baum und auf dem Brett', async () => {
    const c = sparringAtStart();
    c.spar.maiaElo = 1400;
    c.onMove({ orig: 'e2', dest: 'e4' });
    expect(c.spar.maiaThinking).toBeTrue();
    expect(c.__maia.chooseMove).toHaveBeenCalledOnceWith(AFTER_E4, 1400);
    c.__maia.calls[0].resolve('e7e5');
    await flush();
    const e4 = c.root.children[0];
    expect(e4.children.map((n: any) => n.san)).toEqual(['e5']);
    expect(c.currentNode).toBe(e4.children[0]);
    expect(c.boardFen).toBe(e4.children[0].fen);
    expect(c.spar.maiaThinking).toBeFalse();
    expect(c.spar.maiaToMove).toBeFalse();   // jetzt ist der Nutzer wieder dran
    c.ngOnDestroy();
  });

  it('eine Antwort nach einer Navigation verfällt — Maia zieht danach nicht von selbst', async () => {
    const c = sparringAtStart();
    c.onMove({ orig: 'e2', dest: 'e4' });
    c.goTo(0);
    expect(c.spar.maiaThinking).toBeFalse();
    c.__maia.calls[0].resolve('e7e5');
    await flush();
    expect(c.root.children[0].children).toEqual([]);
    expect(c.currentNode).toBe(c.root);
    expect(c.spar.sparring).not.toBeNull();           // das Sparring bleibt aktiv
    expect(c.__maia.chooseMove).toHaveBeenCalledTimes(1);
    c.ngOnDestroy();
  });

  it('ein Zug für Maias Seite löst nichts aus', () => {
    // Nach 1.e4 steht Schwarz am Zug: der Nutzer spielt Schwarz, Weiß ist Maia.
    const c = makeComponent({ fen: START, moves: 'e2e4' });
    c.ngOnInit();
    c.spar.startSparring();
    expect(c.spar.sparring.userColor).toBe('black');
    c.goTo(0);                                    // zurück: Weiß (= Maia) am Zug, aber kein automatischer Zug
    expect(c.__maia.chooseMove).not.toHaveBeenCalled();
    c.onMove({ orig: 'd2', dest: 'd4' });         // der Nutzer zieht für Maia
    expect(c.__maia.chooseMove).not.toHaveBeenCalled();
    expect(c.spar.maiaThinking).toBeFalse();
    c.ngOnDestroy();
  });

  it('„Maia zieht" fordert in Maias Zugrecht einen Zug an, sonst nicht', async () => {
    const c = makeComponent({ fen: START, moves: 'e2e4' });
    c.ngOnInit();
    c.spar.startSparring();                            // Nutzer = Schwarz
    c.spar.requestMaiaMove();                          // Schwarz am Zug → nichts
    expect(c.__maia.chooseMove).not.toHaveBeenCalled();
    c.goTo(0);
    expect(c.spar.maiaToMove).toBeTrue();
    c.spar.requestMaiaMove();
    expect(c.__maia.chooseMove).toHaveBeenCalledOnceWith(START, c.spar.maiaElo);
    c.__maia.calls[0].resolve('d2d4');
    await flush();
    expect(c.root.children.map((n: any) => n.san)).toEqual(['e4', 'd4']);   // als Variante
    expect(c.currentNode.san).toBe('d4');
    c.ngOnDestroy();
  });

  it('Seite wechseln in Maias Zugrecht fordert sofort einen Zug', async () => {
    const c = sparringAtStart();
    c.spar.switchSparringSides();
    expect(c.spar.sparring.userColor).toBe('black');
    expect(c.orientation).toBe('black');
    expect(c.__maia.chooseMove).toHaveBeenCalledOnceWith(START, c.spar.maiaElo);
    c.__maia.calls[0].resolve('e2e4');
    await flush();
    expect(c.currentNode.san).toBe('e4');
    c.ngOnDestroy();
  });

  it('„Nochmal" springt zur Ausgangsstellung — und ist dort Maia am Zug, zieht sie', async () => {
    const c = sparringAtStart();
    c.onMove({ orig: 'e2', dest: 'e4' });
    c.__maia.calls[0].resolve('e7e5');
    await flush();
    c.spar.restartSparring();
    expect(c.currentNode).toBe(c.root);
    expect(c.__maia.chooseMove).toHaveBeenCalledTimes(1);   // Weiß = Nutzer am Zug

    c.spar.switchSparringSides();                                 // jetzt Maia = Weiß → sofort ein Zug
    c.__maia.calls[1].resolve('d2d4');
    await flush();
    expect(c.currentNode.san).toBe('d4');
    c.spar.restartSparring();
    expect(c.currentNode).toBe(c.root);
    expect(c.__maia.chooseMove).toHaveBeenCalledTimes(3);
    c.ngOnDestroy();
  });

  it('Beenden stellt engineOn wieder her (an bleibt an, aus bleibt aus)', () => {
    const c = sparringAtStart();
    c.spar.stopSparring();
    expect(c.spar.sparring).toBeNull();
    expect(c.engineOn).toBeTrue();
    expect(c.__engine.analyze).toHaveBeenCalledWith(c.currentFen);

    c.engineOn = false;
    c.spar.startSparring();
    c.spar.stopSparring();
    expect(c.engineOn).toBeFalse();
    c.ngOnDestroy();
  });

  it('Beenden lässt eine laufende Antwort verfallen', async () => {
    const c = sparringAtStart();
    c.onMove({ orig: 'e2', dest: 'e4' });
    c.spar.stopSparring();
    c.__maia.calls[0].resolve('e7e5');
    await flush();
    expect(c.root.children[0].children).toEqual([]);
    expect(c.spar.maiaThinking).toBeFalse();
    c.ngOnDestroy();
  });

  it('reset() und FEN laden beenden das Sparring', () => {
    const c = sparringAtStart();
    c.reset();
    expect(c.spar.sparring).toBeNull();
    expect(c.engineOn).toBeTrue();

    c.spar.startSparring();
    c.fenInput = '4k3/8/8/8/8/8/4P3/4K3 w - - 0 1';
    c.loadFen();
    expect(c.spar.sparring).toBeNull();
    expect(c.engineOn).toBeTrue();
    c.ngOnDestroy();
  });

  it('Löschen der Ausgangsstellung beendet es, Löschen woanders nicht', () => {
    const c = makeComponent({ fen: START, moves: 'e2e4,e7e5' });
    c.ngOnInit();
    c.engineOn = true;
    c.goTo(1);
    c.spar.startSparring();                            // ab 1.e4, Nutzer = Schwarz
    const e4 = c.root.children[0];
    c.goTo(0);
    c.onMove({ orig: 'd2', dest: 'd4' });         // Variante 1.d4 — Zug für Maias Seite, keine Antwort
    c.onTreeAction({ kind: 'delete', node: c.root.children[1] });
    expect(c.spar.sparring).not.toBeNull();

    c.goTo(2);
    c.onTreeAction({ kind: 'delete', node: e4 });
    expect(c.spar.sparring).toBeNull();
    expect(c.engineOn).toBeTrue();
    c.ngOnDestroy();
  });

  it('Maia wandelt um: a7a8q wird richtig gespielt', async () => {
    const c = makeComponent({ fen: '8/P5k1/8/8/8/8/6K1/8 w - - 0 1' });
    c.ngOnInit();
    c.spar.startSparring();
    c.spar.switchSparringSides();                      // Maia = Weiß
    c.__maia.calls[0].resolve('a7a8q');
    await flush();
    expect(c.currentNode.san).toBe('a8=Q');
    expect(c.currentNode.uci).toBe('a7a8q');
    expect(c.currentFen.startsWith('Q7/6k1/')).toBeTrue();
    c.ngOnDestroy();
  });

  it('nach Matt/Patt keine Anfrage', () => {
    const c = makeComponent({ fen: START, moves: 'f2f3,e7e5,g2g4' });
    c.ngOnInit();
    c.spar.startSparring();                            // Nutzer = Schwarz
    c.onMove({ orig: 'd8', dest: 'h4' });         // Qh4#
    expect(c.terminal).toBe('mate-black-wins');
    expect(c.__maia.chooseMove).not.toHaveBeenCalled();
    c.ngOnDestroy();
  });

  it('kein Zug (null) beendet nur das Überlegen', async () => {
    const c = sparringAtStart();
    c.onMove({ orig: 'e2', dest: 'e4' });
    c.__maia.calls[0].resolve(null);
    await flush();
    expect(c.spar.maiaThinking).toBeFalse();
    expect(c.currentNode.san).toBe('e4');
    expect(c.__snackbar.warn).not.toHaveBeenCalled();
    c.ngOnDestroy();
  });

  it('chooseMove wirft → Snackbar, das Sparring bleibt', async () => {
    const c = sparringAtStart();
    c.onMove({ orig: 'e2', dest: 'e4' });
    c.__maia.calls[0].reject(new Error('worker gone'));
    await flush();
    expect(c.__snackbar.warn).toHaveBeenCalledWith('analysis.maia.moveFailed');
    expect(c.spar.maiaThinking).toBeFalse();
    expect(c.spar.sparring).not.toBeNull();
    c.ngOnDestroy();
  });

  it('Sitzung weg (Status error) → nach dem Fehlschlag im Hintergrund neu aufbauen', async () => {
    const c = sparringAtStart();
    c.onMove({ orig: 'e2', dest: 'e4' });
    c.__maia.statusValue = 'error';             // der Worker ist gestorben
    c.__maia.calls[0].reject(new Error('Maia failed'));
    await flush();
    expect(c.__snackbar.warn).toHaveBeenCalledWith('analysis.maia.moveFailed');
    expect(c.__maia.prepare).toHaveBeenCalledTimes(1);
    expect(c.spar.sparring).not.toBeNull();
    c.ngOnDestroy();
  });

  it('nur diese eine Anfrage scheiterte (Status ready) → kein Neuaufbau', async () => {
    const c = sparringAtStart();
    c.onMove({ orig: 'e2', dest: 'e4' });
    c.__maia.calls[0].reject(new Error('boom'));
    await flush();
    expect(c.__snackbar.warn).toHaveBeenCalled();
    expect(c.__maia.prepare).not.toHaveBeenCalled();
    c.ngOnDestroy();
  });

  it('ein Zug aus Explorer/Repertoire zählt wie ein eigener: Maia antwortet', async () => {
    const c = sparringAtStart();
    c.playRepertoireMoves(['e4']);
    expect(c.__maia.chooseMove).toHaveBeenCalledOnceWith(AFTER_E4, c.spar.maiaElo);
    c.__maia.calls[0].resolve('c7c5');
    await flush();
    expect(c.root.children[0].children.map((n: any) => n.san)).toEqual(['c5']);
    expect(c.currentNode.san).toBe('c5');
    c.ngOnDestroy();
  });

  it('Explorer/Repertoire-Zug für Maias Seite löst nichts aus', () => {
    const c = makeComponent({ fen: START, moves: 'e2e4' });
    c.ngOnInit();
    c.spar.startSparring();                            // Nutzer = Schwarz
    c.goTo(0);                                    // Weiß (= Maia) am Zug
    c.playRepertoireMoves(['d4']);                // der Nutzer zieht für Maia → danach ist er selbst dran
    expect(c.currentNode.san).toBe('d4');
    expect(c.__maia.chooseMove).not.toHaveBeenCalled();
    c.ngOnDestroy();
  });

  it('die Stärke: nur Werte der Auswahl, je Gerät gemerkt', () => {
    try { localStorage.setItem('rookhub_analysis_maia_elo', '2000'); } catch {}
    const c = makeComponent({ fen: START });
    expect(c.spar.maiaElo).toBe(2000);
    c.spar.onMaiaEloChange(1234);
    expect(c.spar.maiaElo).toBe(2000);
    c.spar.onMaiaEloChange(1200);
    expect(c.spar.maiaElo).toBe(1200);
    expect(localStorage.getItem('rookhub_analysis_maia_elo')).toBe('1200');
    try { localStorage.removeItem('rookhub_analysis_maia_elo'); } catch {}
    c.ngOnInit();
    c.ngOnDestroy();
  });

  it('ngOnDestroy gibt Maia frei', () => {
    const c = sparringAtStart();
    c.ngOnDestroy();
    expect(c.__maia.release).toHaveBeenCalled();
  });
});

describe('AnalysisComponent Maia: schlechte Züge melden + Bewertungsleiste anlassen (0.645.0)', () => {
  const WARN_KEY = 'rookhub_analysis_maia_warn';
  const BAR_KEY = 'rookhub_analysis_maia_evalbar';
  const AFTER_E4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
  const flush = () => new Promise<void>(r => setTimeout(r));
  const wait = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
  const clearKeys = () => { try { localStorage.removeItem(WARN_KEY); localStorage.removeItem(BAR_KEY); } catch {} };
  beforeEach(clearKeys);
  afterEach(clearKeys);

  /** Eine Engine-Zeile (Weiß-Sicht) — evalText wie der Dienst ihn schreibt. */
  const line = (depth: number, score: number, scoreType: 'cp' | 'mate' = 'cp') => ({
    multipv: 1, depth, scoreType, score,
    evalText: scoreType === 'mate' ? `#${score}` : `${score >= 0 ? '+' : ''}${(score / 100).toFixed(2)}`,
    pvUci: ['e7e5', 'g1f3'],
  });
  /** Ein Stand der Fake-Engine für `fen` (Vorgabe: die Stellung auf dem Brett). */
  const emit = (c: any, depth: number, score: number, opts: { fen?: string; type?: 'cp' | 'mate'; running?: boolean } = {}) =>
    c.__engine.analysis$.next({
      fen: opts.fen ?? c.currentFen, depth, lines: [line(depth, score, opts.type ?? 'cp')], nodes: 5000, nps: 1000,
      running: opts.running ?? true,
    });

  /** Schalter vor dem Bau setzen (der Konstruktor liest sie), Engine an, Sparring ab der Grundstellung (Nutzer = Weiß). */
  function sparring(o: { warn?: boolean; bar?: boolean; engineOn?: boolean; params?: Record<string, string | null> } = {}) {
    try {
      if (o.warn) localStorage.setItem(WARN_KEY, '1');
      if (o.bar) localStorage.setItem(BAR_KEY, '1');
    } catch {}
    const c = makeComponent(o.params ?? { fen: START });
    c.ngOnInit();
    c.engineOn = o.engineOn ?? true;
    c.spar.startSparring();
    return c;
  }
  const quietOutput = (c: any) => ({ lines: c.displayLines, shapes: c.shapes, candidates: c.engineCandidates });
  const NOTHING = { lines: [], shapes: [], candidates: [] };

  it('beide Schalter aus: die Engine wird im Sparring gestoppt wie bisher', () => {
    const c = makeComponent({ fen: START });
    c.ngOnInit();
    c.engineOn = true;
    const stop = spyOn(c.__engine, 'stop').and.callThrough();
    c.__engine.analyze.calls.reset();
    c.spar.startSparring();
    expect(c.spar.warnBadMoves).toBeFalse();
    expect(c.spar.keepEvalBar).toBeFalse();
    expect(c.spar.sparringEngineQuiet).toBeFalse();
    expect(stop).toHaveBeenCalled();
    expect(c.__engine.analyze).not.toHaveBeenCalled();
    emit(c, 14, 80);                              // ein Nachzügler der alten Suche ändert nichts
    expect(quietOutput(c)).toEqual(NOTHING);
    expect(c.evalText).toBe('0.00');
    c.ngOnDestroy();
  });

  it('„Bewertungsleiste anlassen": die Engine rechnet still, die Leiste folgt ab der Settle-Tiefe, der Zug bekommt seine Bewertung', async () => {
    const c = sparring({ bar: true });
    expect(c.spar.sparringEngineQuiet).toBeTrue();
    expect(c.__engine.analyze).toHaveBeenCalledWith(START);
    emit(c, 5, 35);                               // zu flach für die Leiste
    expect(c.evalText).toBe('0.00');
    expect(quietOutput(c)).toEqual(NOTHING);
    emit(c, 12, 35);
    expect(c.evalText).toBe('+0.35');
    expect(c.whiteHeight).toBeGreaterThan(50);
    expect(quietOutput(c)).toEqual(NOTHING);      // keine Linien, Pfeile, Kandidaten

    c.onMove({ orig: 'e2', dest: 'e4' });
    const e4 = c.currentNode;
    expect(c.__engine.analyze).toHaveBeenCalledWith(AFTER_E4);
    expect(c.evalText).toBe('+0.35');             // die Leiste hält ihren Wert bis zur nächsten belastbaren Tiefe
    // Maia hat ihren Zug schneller als die Engine ihre Tiefe — sie wartet auf die Bewertung des eigenen Zugs.
    c.spar.maiaCheckTimeoutMs = 60_000;
    c.__maia.calls[0].resolve('e7e5');
    await flush();
    expect(c.currentNode).toBe(e4);
    emit(c, 6, 30);                               // noch zu flach
    await flush();
    expect(c.currentNode).toBe(e4);
    emit(c, 12, 30);
    expect(c.evalText).toBe('+0.30');
    expect(e4.evalText).toBe('+0.30');            // der eigene Zug trägt seine Bewertung in der Zugliste
    expect(quietOutput(c)).toEqual(NOTHING);
    await flush();
    expect(c.currentNode.san).toBe('e5');
    expect(c.spar.sparringWarning).toBeNull();
    // Maias Zug bekommt seine Bewertung, während der Nutzer überlegt.
    emit(c, 12, 25);
    expect(c.currentNode.evalText).toBe('+0.25');
    c.ngOnDestroy();
  });

  it('„Bewertungsleiste anlassen": Maia wartet höchstens maiaCheckTimeoutMs; endet die Suche flach, zieht sie sofort', async () => {
    const c = sparring({ bar: true });
    c.spar.maiaCheckTimeoutMs = 20;
    c.onMove({ orig: 'e2', dest: 'e4' });
    c.__maia.calls[0].resolve('e7e5');
    await flush();
    expect(c.currentNode.san).toBe('e4');
    await wait(40);                               // keine Engine-Zeile: nach dem Deckel zieht sie trotzdem
    expect(c.currentNode.san).toBe('e5');

    c.spar.maiaCheckTimeoutMs = 60_000;
    c.onMove({ orig: 'g1', dest: 'f3' });
    const nf3 = c.currentNode;
    c.__maia.calls[1].resolve('b8c6');
    emit(c, 8, 20, { running: false });           // Suche zu Ende (z. B. Tiefe 8 eingestellt)
    await flush();
    expect(nf3.evalText).toBe('+0.20');
    expect(c.currentNode.san).toBe('Nc6');
    c.ngOnDestroy();
  });

  it('nur „Schlechte Züge melden": die Engine läuft, die Leiste bleibt neutral, kein node.evalText', async () => {
    const c = sparring({ warn: true });
    expect(c.__engine.analyze).toHaveBeenCalledWith(START);
    emit(c, 14, 40);
    expect(c.evalText).toBe('0.00');
    expect(c.whiteHeight).toBe(50);
    expect(quietOutput(c)).toEqual(NOTHING);
    c.onMove({ orig: 'e2', dest: 'e4' });
    emit(c, 14, 30);                              // −0,10: keine Warnung
    expect(c.currentNode.evalText).toBeUndefined();
    expect(c.evalText).toBe('0.00');
    expect(quietOutput(c)).toEqual(NOTHING);
    c.__maia.calls[0].resolve('e7e5');
    await flush();
    expect(c.currentNode.san).toBe('e5');
    expect(c.spar.sparringWarning).toBeNull();
    c.ngOnDestroy();
  });

  it('Warnung: Vorher +0.40 (Tiefe 14), eigener Zug, Nachher −0.30 bei Tiefe 14 → Warnung, Maias Zug erst danach', async () => {
    const c = sparring({ warn: true });
    emit(c, 10, 20);
    emit(c, 14, 40);
    c.onMove({ orig: 'g2', dest: 'g4' });
    const g4 = c.currentNode;
    expect(c.spar.maiaThinking).toBeTrue();
    c.__maia.calls[0].resolve('e7e5');            // Maia hat ihren Zug — er wartet auf das Urteil
    await flush();
    expect(c.currentNode).toBe(g4);
    expect(c.spar.maiaThinking).toBeTrue();
    emit(c, 10, -10);                             // noch nicht tief genug
    await flush();
    expect(c.currentNode).toBe(g4);

    const goToNode = c.goToNode.bind(c);
    let warningWhenMaiaMoved: any = 'nicht gezogen';
    spyOn(c, 'goToNode').and.callFake((n: any) => { warningWhenMaiaMoved = c.spar.sparringWarning; goToNode(n); });
    emit(c, 14, -30);
    await flush();
    expect(c.spar.sparringWarning).toEqual({ san: '1.g4', before: c.root, beforeText: '+0.40', afterText: '-0.30', drop: 0.7 });
    expect(warningWhenMaiaMoved).toBe(c.spar.sparringWarning);   // die Warnung stand schon, als Maias Zug kam
    expect(c.currentNode.san).toBe('e5');
    expect(c.currentNode.parent).toBe(g4);
    expect(c.spar.maiaThinking).toBeFalse();

    c.goTo(0);                                    // Navigation lässt die Warnung stehen
    expect(c.spar.sparringWarning).not.toBeNull();
    c.ngOnDestroy();
  });

  it('die nächste Prüfung ersetzt die Warnung — 0,10 Verlust löscht sie', async () => {
    const c = sparring({ warn: true });
    emit(c, 14, 40);
    c.onMove({ orig: 'g2', dest: 'g4' });
    emit(c, 14, -30);
    c.__maia.calls[0].resolve('e7e5');
    await flush();
    expect(c.spar.sparringWarning?.san).toBe('1.g4');

    emit(c, 14, -20);                             // Stellung nach 1...e5 (Nutzer überlegt)
    c.onMove({ orig: 'g1', dest: 'f3' });
    c.__maia.calls[1].resolve('b8c6');
    emit(c, 16, -30);                             // −0,10 bei Tiefe 16 (Vorher-Wert: Tiefe 14)
    await flush();
    expect(c.spar.sparringWarning).toBeNull();
    expect(c.currentNode.san).toBe('Nc6');
    c.ngOnDestroy();
  });

  it('Schwarz: ein Anstieg aus Weiß-Sicht ist sein Verlust; ein gefundenes Matt beendet die Prüfung vor Tiefe 14', async () => {
    try { localStorage.setItem(WARN_KEY, '1'); } catch {}
    const d = makeComponent({ fen: START, moves: 'e2e4' });
    d.ngOnInit();
    d.spar.startSparring();                            // Nutzer = Schwarz
    expect(d.spar.sparring.userColor).toBe('black');
    emit(d, 10, 30);
    emit(d, 14, 30);
    d.onMove({ orig: 'f7', dest: 'f6' });
    d.__maia.calls[0].resolve('d2d4');
    emit(d, 6, 3, { type: 'mate', running: false });   // Weiß setzt in 3 matt — die Suche endet flach
    await flush();
    expect(d.spar.sparringWarning).toEqual(jasmine.objectContaining({ san: '1…f6', beforeText: '+0.30', afterText: '#3' }));
    expect(d.spar.sparringWarning.drop).toBeGreaterThan(900);
    expect(d.currentNode.san).toBe('d4');
    d.ngOnDestroy();
  });

  it('Maias eigener Zug wird nie geprüft — sie zieht sofort, ohne auf die Engine zu warten', async () => {
    const c = sparring({ warn: true });
    c.spar.maiaCheckTimeoutMs = 60_000;                // würde geprüft, hinge der Test hier
    c.spar.switchSparringSides();                      // Maia = Weiß, am Zug
    expect(c.__maia.chooseMove).toHaveBeenCalledTimes(1);
    c.__maia.calls[0].resolve('g2g4');
    await flush();
    expect(c.currentNode.san).toBe('g4');
    expect(c.spar.sparringWarning).toBeNull();
    expect(c.spar.pendingCheck).toBeNull();
    c.ngOnDestroy();
  });

  it('ein Zug für Maias Seite wird nie geprüft', () => {
    try { localStorage.setItem(WARN_KEY, '1'); } catch {}
    const c = makeComponent({ fen: START, moves: 'e2e4' });
    c.ngOnInit();
    c.spar.startSparring();                            // Nutzer = Schwarz
    c.goTo(0);                                    // Weiß (= Maia) am Zug
    emit(c, 14, 40);
    c.onMove({ orig: 'd2', dest: 'd4' });         // der Nutzer zieht für Maia
    expect(c.spar.pendingBefore).toBeNull();
    expect(c.spar.pendingCheck).toBeNull();
    expect(c.__maia.chooseMove).not.toHaveBeenCalled();
    c.ngOnDestroy();
  });

  it('Zeitüberschreitung ohne belastbaren Nachher-Wert: keine Warnung, Maia zieht trotzdem', async () => {
    const c = sparring({ warn: true });
    c.spar.maiaCheckTimeoutMs = 20;
    emit(c, 14, 40);
    c.onMove({ orig: 'g2', dest: 'g4' });
    c.__maia.calls[0].resolve('e7e5');
    emit(c, 6, -300);                             // nur flach — zählt nicht
    await flush();
    expect(c.currentNode.san).toBe('g4');
    await wait(60);
    expect(c.currentNode.san).toBe('e5');
    expect(c.spar.sparringWarning).toBeNull();
    expect(c.spar.maiaThinking).toBeFalse();
    c.ngOnDestroy();
  });

  it('Zeitüberschreitung mit einem Wert ab der Settle-Tiefe: geurteilt wird mit ihm', async () => {
    const c = sparring({ warn: true });
    c.spar.maiaCheckTimeoutMs = 20;
    emit(c, 10, 40);
    emit(c, 12, 40);
    c.onMove({ orig: 'g2', dest: 'g4' });
    c.__maia.calls[0].resolve('e7e5');
    emit(c, 11, -50);                             // Tiefe 11 < 14, die Suche läuft noch
    await wait(60);
    expect(c.spar.sparringWarning).toEqual(jasmine.objectContaining({ san: '1.g4', beforeText: '+0.40', afterText: '-0.50' }));
    expect(c.currentNode.san).toBe('e5');
    c.ngOnDestroy();
  });

  it('„Analysieren": Sparring beendet, Engine an (nicht gemerkt), Brett auf der Stellung davor, Warnung weg, Partie bleibt', async () => {
    const c = sparring({ warn: true, engineOn: false });
    emit(c, 14, 40);
    c.onMove({ orig: 'g2', dest: 'g4' });
    emit(c, 14, -30);
    c.__maia.calls[0].resolve('e7e5');
    await flush();
    expect(c.spar.sparringWarning).not.toBeNull();
    const setItem = spyOn(Storage.prototype, 'setItem').and.callThrough();
    c.__engine.analyze.calls.reset();
    c.spar.analyzeWarning();
    expect(c.spar.sparring).toBeNull();
    expect(c.engineOn).toBeTrue();
    expect(setItem.calls.allArgs().filter(a => a[0] === 'rookhub_analysis_engine')).toEqual([]);
    expect(c.currentNode).toBe(c.root);
    expect(c.root.children[0].san).toBe('g4');    // der schlechte Zug steht als Fortsetzung da
    expect(c.line.map((n: any) => n.san)).toEqual(['g4', 'e5']);
    expect(c.spar.sparringWarning).toBeNull();
    expect(c.spar.lastSparring).not.toBeNull();
    expect(c.__engine.analyze).toHaveBeenCalledWith(START);
    emit(c, 14, 40);                              // jetzt wieder mit Linien
    expect(c.displayLines.length).toBe(1);
    c.ngOnDestroy();
  });

  it('Seite wechseln, Nochmal und Beenden löschen die Warnung', async () => {
    const warned = async () => {
      const c = sparring({ warn: true });
      emit(c, 14, 40);
      c.onMove({ orig: 'g2', dest: 'g4' });
      emit(c, 14, -30);
      c.__maia.calls[0].resolve('e7e5');
      await flush();
      expect(c.spar.sparringWarning).not.toBeNull();
      return c;
    };
    let c = await warned();
    c.spar.switchSparringSides();
    expect(c.spar.sparringWarning).toBeNull();
    c.ngOnDestroy();
    c = await warned();
    c.spar.restartSparring();
    expect(c.spar.sparringWarning).toBeNull();
    c.ngOnDestroy();
    c = await warned();
    c.spar.stopSparring();
    expect(c.spar.sparringWarning).toBeNull();
    c.ngOnDestroy();
  });

  it('die Schalter werden je Gerät gemerkt und beim Bau gelesen', () => {
    const c = makeComponent({ fen: START });
    expect(c.spar.warnBadMoves).toBeFalse();
    expect(c.spar.keepEvalBar).toBeFalse();
    c.spar.onWarnBadMovesChange(true);
    c.spar.onKeepEvalBarChange(true);
    expect(localStorage.getItem(WARN_KEY)).toBe('1');
    expect(localStorage.getItem(BAR_KEY)).toBe('1');
    const d = makeComponent({ fen: START });
    expect(d.spar.warnBadMoves).toBeTrue();
    expect(d.spar.keepEvalBar).toBeTrue();
    d.spar.onWarnBadMovesChange(false);
    expect(localStorage.getItem(WARN_KEY)).toBe('0');
    expect(makeComponent({ fen: START }).spar.warnBadMoves).toBeFalse();
  });

  it('Umschalten während des Sparrings startet bzw. stoppt die stille Engine sofort', () => {
    const c = sparring();
    const stop = spyOn(c.__engine, 'stop').and.callThrough();
    c.__engine.analyze.calls.reset();
    c.spar.onKeepEvalBarChange(true);
    expect(c.__engine.analyze).toHaveBeenCalledWith(START);
    emit(c, 12, 35);
    expect(c.evalText).toBe('+0.35');
    c.spar.onKeepEvalBarChange(false);                 // Leiste aus → neutral, Engine aus
    expect(c.evalText).toBe('0.00');
    expect(stop).toHaveBeenCalled();
    c.__engine.analyze.calls.reset();
    c.spar.onWarnBadMovesChange(true);                 // nur prüfen: Engine wieder an, Leiste bleibt neutral
    expect(c.__engine.analyze).toHaveBeenCalledWith(START);
    emit(c, 12, 35);
    expect(c.evalText).toBe('0.00');
    c.ngOnDestroy();
  });

  it('Tiefe/Linien ändern im Sparring: die stille Engine rechnet neu, die Vergleichs-Engine bleibt aus', () => {
    const c = sparring({ bar: true });
    c.__engine.analyze.calls.reset();
    c.depthSetting = 16;
    c.onDepthChange();
    expect(c.__engine.analyze).toHaveBeenCalledOnceWith(START);
    c.__engine.analyze.calls.reset();
    c.linesCount = 2;
    c.onLinesChange();
    expect(c.__engine.analyze).toHaveBeenCalledOnceWith(START);
    expect(c.__compareEngines.length).toBe(0);
    try { localStorage.removeItem('rookhub_analysis_depth'); localStorage.removeItem('rookhub_analysis_lines'); } catch {}
    c.ngOnDestroy();
  });

  it('„Schlechte Züge melden" aus während der Prüfung: Maia zieht sofort, keine Warnung', async () => {
    const c = sparring({ warn: true });
    c.spar.maiaCheckTimeoutMs = 60_000;
    emit(c, 14, 40);
    c.onMove({ orig: 'g2', dest: 'g4' });
    c.__maia.calls[0].resolve('e7e5');
    await flush();
    expect(c.currentNode.san).toBe('g4');
    c.spar.onWarnBadMovesChange(false);
    await flush();
    expect(c.currentNode.san).toBe('e5');
    expect(c.spar.sparringWarning).toBeNull();
    c.ngOnDestroy();
  });

  it('Beenden während der Prüfung: die offene Prüfung wird aufgelöst, Maias Zug verfällt', async () => {
    const c = sparring({ warn: true });
    c.spar.maiaCheckTimeoutMs = 60_000;
    emit(c, 14, 40);
    c.onMove({ orig: 'g2', dest: 'g4' });
    c.__maia.calls[0].resolve('e7e5');
    c.spar.stopSparring();
    expect(c.spar.pendingCheck).toBeNull();
    await flush();
    expect(c.currentNode.san).toBe('g4');
    expect(c.root.children[0].children).toEqual([]);
    expect(c.spar.sparringWarning).toBeNull();
    c.ngOnDestroy();
  });
});

/** Die echte Vorlage mit Query-Parametern; die schweren Kind-Komponenten fallen weg (wie oben). Mit `lang` gelten die
 *  echten Texte aus `public/i18n` (Karma serviert sie), sonst stehen die Schlüssel da. */
async function renderAnalysis(params: Record<string, string> = {}, lang?: string, keepBoard = false): Promise<ComponentFixture<AnalysisComponent>> {
  const engine: any = {
    analysis$: new Subject(), engineFatalError$: new Subject(), remoteFallback$: new Subject(), remoteInterrupted$: new Subject(),
    setMultiPv: () => {}, setDepth: () => {}, setNodeGoal: () => {}, nodeGoal: 500_000, setRemoteEngine: () => {},
    analyze: () => Promise.resolve(), stop: () => {}, destroy: () => {},
  };
  TestBed.overrideComponent(AnalysisComponent, {
    remove: { imports: [...(keepBoard ? [] : [AnalysisBoardComponent]), PositionSetupComponent, PositionLookupTabsComponent,
      HelpHintComponent, OpeningExplorerComponent, PositionMenuComponent, AnalysisMoveTreeComponent] },
    add: { schemas: [NO_ERRORS_SCHEMA] },
  });
  await TestBed.configureTestingModule({
    imports: [AnalysisComponent],
    providers: [
      provideNoopAnimations(),
      provideTranslateService({ fallbackLang: 'en' }),
      { provide: AnalysisEngineService, useValue: engine },
      { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: { get: (k: string) => params[k] ?? null } },
        queryParamMap: of({ get: (k: string) => params[k] ?? null }) } },
      { provide: Router, useValue: { navigateByUrl: () => {} } },
      { provide: SnackbarService, useValue: { show: () => {}, warn: () => {} } },
      { provide: AuthService, useValue: { isLoggedIn: false, has: () => false } },
      { provide: ExternalEngineService, useValue: { listEngines: () => new Subject(), analyse: () => {} } },
      { provide: AnalysisHistoryService, useValue: { save: () => of({}), get: () => of({}), list: () => of([]) } },
      { provide: MatDialog, useValue: { open: () => {} } },
      // Sparring gegen Maia + „Partie analysieren": ohne diese Fakes zöge der echte GamesService ein HttpClient, das es hier nicht gibt.
      { provide: MaiaEngineService, useValue: { chooseMove: () => Promise.resolve(null), release: () => {}, status: () => 'idle', prepare: () => Promise.resolve(false) } },
      { provide: GamesService, useValue: { importPgn: () => of({ ids: [] }), analyzeUrl: (id: number) => `/api/games/${id}/analyze` } },
      { provide: AnalyzeGameService, useValue: { status: () => of(null), submit: () => of(false) } },
      PRESENT,
    ],
  }).compileComponents();
  if (lang) {
    const translate = TestBed.inject(TranslateService);
    translate.setTranslation(lang, await (await fetch(`/i18n/${lang}.json`)).json());
    translate.use(lang);
  }
  const fixture = TestBed.createComponent(AnalysisComponent);
  fixture.detectChanges();   // kein whenStable: die Seite hält eigene Zeitgeber offen
  return fixture;
}

// DESIGN 5.14: Zugwahl und Sprungknöpfe der Sterne in den Figurenbuchstaben der Oberflächensprache.
describe('AnalysisComponent Figurenbuchstaben', () => {
  it('Zugwahl beim Blättern und Sterne zeigen Sf3/Lc4, die Beschriftung im Code bleibt englisch', async () => {
    const fixture = await renderAnalysis({ pgn: '1. e4 e5 2. Nf3 (2. Bc4) *' }, 'de');
    const c: any = fixture.componentInstance;
    const el = fixture.nativeElement as HTMLElement;
    const e5 = c.root.children[0].children[0];
    c.goToNode(e5.children[0]);
    c.toggleStar();
    c.goToNode(e5);
    c.nextChoice = { options: e5.children, index: 0 };
    fixture.changeDetectorRef.markForCheck();
    fixture.detectChanges();
    const texts = (sel: string) => [...el.querySelectorAll(sel)].map(b => b.textContent!.trim());
    expect(texts('.star-jumps .jump')).toEqual([jasmine.stringMatching(/Sf3$/)] as never);
    const options = texts('.next-choice-opt');
    expect(options.length).toBe(2);
    expect(options[0]).toContain('Sf3');
    expect(options[1]).toContain('Lc4');
    expect(c.starLabel(e5.children[0])).toContain('Nf3');
    fixture.destroy();
  });
});

describe('AnalysisComponent Texte im Kopf und in der Zugwahl', () => {
  // d16-rk-mit-engine-wirkt-gedrueckt: der Text nennt schon die Handlung; „gedrückt“ dazu las sich als „Engine ist an“.
  it('?blind=1: der Kopf-Knopf heißt „Mit Engine“ und meldet keinen Druckzustand', async () => {
    const fixture = await renderAnalysis({ blind: '1' }, 'de');
    const btn = (fixture.nativeElement as HTMLElement).querySelector('.blind-btn')!;
    expect(btn.textContent).toContain('Mit Engine');
    expect(btn.hasAttribute('aria-pressed')).toBeFalse();
    fixture.destroy();
  });

  it('„FEN kopieren“ steht ohne Engine in der Brettzeile, sonst nur im ⋮ der Stellung', async () => {
    for (const params of [{ blind: '1' }, {}] as Record<string, string>[]) {
      const fixture = await renderAnalysis(params, undefined, true);
      const copy = (fixture.nativeElement as HTMLElement).querySelector('app-analysis-board [data-testid="board-copy-fen"]');
      expect(!!copy).withContext(JSON.stringify(params)).toBe(!!params['blind']);
      fixture.destroy();
      TestBed.resetTestingModule();
    }
  });

  // d16-rk-zugwahl-partie-ohne-partie: auch ohne geladene Partie stand „Partie“ am ersten Eintrag.
  it('Zugwahl: nur der erste Eintrag trägt „Hauptlinie“', async () => {
    const fixture = await renderAnalysis({ pgn: '1. e4 e5 (1... c5) *' }, 'de');
    const c: any = fixture.componentInstance;
    const e4 = c.root.children[0];
    c.goToNode(e4);
    c.nextChoice = { options: e4.children, index: 0 };
    fixture.changeDetectorRef.markForCheck();
    fixture.detectChanges();
    const marks = [...(fixture.nativeElement as HTMLElement).querySelectorAll('.next-choice-opt')].map(o => o.querySelector('.next-choice-main')?.textContent ?? null);
    expect(marks).toEqual(['Hauptlinie', null]);
    fixture.destroy();
  });
});

// Wunsch 2026-11-28: „wenn der Titel der Partie bekannt ist, oben statt nur ‚Analyse'".
describe('AnalysisComponent Partie-Titel im Kopf', () => {
  const PGN = '[Event "Tata Steel"]\n[Round "3"]\n[Date "2024.01.20"]\n[White "Gukesh D"]\n[Black "Carlsen, Magnus"]\n'
    + '[Result "1-0"]\n\n1. e4 e5 2. Nf3 1-0\n';

  it('?pgn= bzw. Router-State: Titel „Weiß – Schwarz" mit Ergebnis · Turnier, Runde · Jahr', () => {
    const c = makeComponent({ pgn: PGN });
    c.ngOnInit();
    expect(c.headingText).toBe('Gukesh D – Carlsen, Magnus');
    expect(c.headingMeta).toBe('1–0 · Tata Steel, tournaments.pairings.roundLabel:{"round":"3"} · 2024');
    c.ngOnDestroy();
  });

  it('?live=: der Titel kommt aus dem nachgeladenen PGN', () => {
    const c = makeComponent({ live: 'cc~abc-12~xyz.g1' });
    c.__http.get = jasmine.createSpy('get').and.returnValue(of('[White "Firouzja"]\n[Black "Caruana"]\n\n1. d4 *\n'));
    c.ngOnInit();
    expect(c.headingText).toBe('Firouzja – Caruana');
    c.ngOnDestroy();
  });

  it('ohne Partie, mit „?"-Namen und nach „Neue Analyse" bzw. FEN: „Analyse"; ein eingefügtes PGN ersetzt den Titel', () => {
    const c = makeComponent({ fen: START, moves: 'e2e4' });
    c.ngOnInit();
    expect(c.headingText).toBeNull();
    c.pgnInput = '[White "?"]\n[Black "?"]\n\n1. e4 *';
    c.loadPgn();
    expect(c.headingText).toBeNull();
    c.pgnInput = PGN;
    c.loadPgn();
    expect(c.headingText).toBe('Gukesh D – Carlsen, Magnus');
    c.pgnInput = '[White "Anderssen"]\n[Black "Kieseritzky"]\n\n1. e4 e5 *';
    c.loadPgn();
    expect(c.headingText).toBe('Anderssen – Kieseritzky');
    expect(c.headingMeta).toBe('');
    c.reset();
    expect(c.headingText).toBeNull();
    c.pgnInput = PGN; c.loadPgn();
    c.fenInput = START; c.loadFen();
    expect(c.headingText).toBeNull();
    c.ngOnDestroy();
  });

  it('Verlauf-Eintrag: sein Titel steht oben', () => {
    const c = makeComponent({}, { loggedIn: true });
    c.ngOnInit();
    c.openHistoryEntry({ id: 7, startFen: START, moves: ['d2d4'], ply: 1, title: 'Carlsen – Nakamura', preview: '', moveCount: 1,
      nodeCount: 1, starCount: 0, current: 0, createdAt: '', updatedAt: '', tree: { n: [{ p: -1, u: 'd2d4' }] } });
    expect(c.headingText).toBe('Carlsen – Nakamura');
    c.ngOnDestroy();
  });

  it('Vorlage: h1 zeigt den Partie-Titel (mit Tooltip) samt Zeile darunter, sonst „Analyse"', async () => {
    const fixture = await renderAnalysis({ pgn: PGN });
    const h1 = fixture.nativeElement.querySelector('.header h1') as HTMLElement;
    expect(h1.textContent!.trim()).toBe('Gukesh D – Carlsen, Magnus');
    expect(h1.getAttribute('title')).toBe('Gukesh D – Carlsen, Magnus');
    expect(h1.classList).toContain('game-title');
    expect((fixture.nativeElement.querySelector('.game-meta') as HTMLElement).textContent).toContain('Tata Steel');
    // d13-rk-analyse-partietitel-gekappt: Umbruch auf zwei Zeilen statt „…“ in einer (am Touch fehlt der Tooltip)
    for (const sel of ['.game-title', '.game-meta']) {
      const style = getComputedStyle(fixture.nativeElement.querySelector(sel) as HTMLElement);
      expect(style.whiteSpace).withContext(sel).toBe('normal');
      expect(style.getPropertyValue('-webkit-line-clamp')).withContext(sel).toBe('2');
    }
    fixture.destroy();
  });

  // d13-rk-analyse-pgn-knoepfe-ohne-abstand, d16-rk-analyse-pgn-laden-allein: „PGN laden“ steht in derselben Umbruchzeile.
  it('Vorlage: „PGN laden“ ist der erste der Partie-Aktionen, mit 8 px Abstand', async () => {
    const fixture = await renderAnalysis({});
    fixture.componentInstance.tabs.select('setup');
    fixture.detectChanges();
    const row = fixture.nativeElement.querySelector('.pgn-actions') as HTMLElement;
    const load = row.querySelector(':scope > button')!.getBoundingClientRect();
    const next = row.querySelector(':scope > app-analysis-game-actions button')!.getBoundingClientRect();
    expect(Math.max(next.left - load.right, next.top - load.bottom)).toBeGreaterThanOrEqual(7.5);
    fixture.destroy();
  });

  it('Vorlage ohne Partie: „analysis.title", keine Zeile darunter', async () => {
    const fixture = await renderAnalysis({});
    expect((fixture.nativeElement.querySelector('.header h1') as HTMLElement).textContent!.trim()).toBe('analysis.title');
    expect(fixture.nativeElement.querySelector('.game-meta')).toBeNull();
    fixture.destroy();
  });
});

// Wunsch 2026-11-29: „aus den anderen Bereichen … das Buch/Kapitel und so mitgeben" — Einstiege mit nur Stellung/Zugfolge.
describe('AnalysisComponent mitgegebener Titel', () => {
  const PGN = '[Event "Tata Steel"]\n[White "Gukesh D"]\n[Black "Carlsen, Magnus"]\n[Result "1-0"]\n\n1. e4 e5 1-0\n';
  afterEach(() => window.history.replaceState(null, ''));

  it('?title=&sub= mit Stellung: oben der Titel, darunter die Unterzeile; der Teilen-Link nimmt beides mit', () => {
    const c = makeComponent({ fen: START, moves: 'e2e4', title: 'Mein Buch', sub: 'Seite 12 · Diagramm 3' });
    c.ngOnInit();
    expect(c.headingText).toBe('Mein Buch');
    expect(c.headingMeta).toBe('Seite 12 · Diagramm 3');
    expect(c.shareTitle).toEqual({ title: 'Mein Buch', subtitle: 'Seite 12 · Diagramm 3' });
    expect(c.shareTitle).toBe(c.shareTitle);   // gleiches Objekt, solange sich nichts ändert
    c.ngOnDestroy();
  });

  it('Router-State analysisTitle geht vor der Adresse', () => {
    window.history.replaceState({ analysisTitle: { title: 'Puzzle #5', subtitle: 'Wertung 1800' } }, '');
    const c = makeComponent({ fen: START, title: 'aus der Adresse' });
    c.ngOnInit();
    expect(c.headingText).toBe('Puzzle #5');
    expect(c.headingMeta).toBe('Wertung 1800');
    c.ngOnDestroy();
  });

  it('Partie mit Namen geht vor — Buch/Kapitel hängt an der Zeile darunter', () => {
    const c = makeComponent({ pgn: PGN, title: 'Mein Buch', sub: 'Kapitel 3' });
    c.ngOnInit();
    expect(c.headingText).toBe('Gukesh D – Carlsen, Magnus');
    expect(c.headingMeta).toBe('1–0 · Tata Steel · Mein Buch · Kapitel 3');
    c.ngOnDestroy();
  });

  it('zurückgesetzt bei Zurücksetzen, FEN laden, Brett-Editor, eingefügtem PGN und neuer Adresse', () => {
    const fresh = () => { const c = makeComponent({ fen: START, moves: 'e2e4', title: 'Mein Buch' }); c.ngOnInit(); expect(c.headingText).toBe('Mein Buch'); return c; };
    let c = fresh();
    c.reset();
    expect(c.headingText).toBeNull();
    c.ngOnDestroy();

    c = fresh();
    c.fenInput = START; c.loadFen();
    expect(c.headingText).toBeNull();
    c.ngOnDestroy();

    c = fresh();
    c.onSetupApply(START);
    expect(c.headingText).toBeNull();
    c.ngOnDestroy();

    c = fresh();
    c.pgnInput = '1. d4 d5 *'; c.loadPgn();
    expect(c.headingText).toBeNull();
    c.ngOnDestroy();

    c = fresh();
    c.__query.next({ fen: START, moves: 'd2d4' });
    expect(c.headingText).toBeNull();
    c.__query.next({ fen: START, moves: 'c2c4', title: 'Puzzle #9' });
    expect(c.headingText).toBe('Puzzle #9');
    c.ngOnDestroy();
  });

  it('Vorlage: h1 zeigt den mitgegebenen Titel als Text (kein HTML) samt Zeile darunter', async () => {
    const fixture = await renderAnalysis({ fen: START, title: '<b>Mein Buch</b>', sub: 'Seite 12' });
    const h1 = fixture.nativeElement.querySelector('.header h1') as HTMLElement;
    expect(h1.textContent!.trim()).toBe('<b>Mein Buch</b>');
    expect(h1.querySelector('b')).toBeNull();
    expect((fixture.nativeElement.querySelector('.game-meta') as HTMLElement).textContent!.trim()).toBe('Seite 12');
    fixture.destroy();
  });
});

describe('AnalysisComponent mitgegebener Titel im Verlauf', () => {
  beforeEach(() => jasmine.clock().install());
  afterEach(() => jasmine.clock().uninstall());

  it('wird Titel des Verlauf-Eintrags, solange die Analyse keinen eigenen hat', () => {
    const c = makeComponent({ fen: START, title: 'Puzzle #5', sub: 'Wertung 1800' }, { loggedIn: true });
    c.ngOnInit();
    c.onMove({ orig: 'e2', dest: 'e4' });
    jasmine.clock().tick(1500);
    expect(c.__history.save.calls.mostRecent().args[0]).toEqual(jasmine.objectContaining({ title: 'Puzzle #5' }));
    c.ngOnDestroy();
  });
});

// Codereview F4-012: ?from= setzen auch Partienliste, Partie, Favoriten und Kalkulation — der Knopf hieß trotzdem immer
// „Zurück zum Puzzle"; falsche FEN/PGN meldeten sich fest auf Englisch („Invalid FEN" + „OK").
describe('AnalysisComponent Zurück-Knopf + Meldungen (übersetzt)', () => {
  it('der Zurück-Knopf heißt neutral „Zurück", auch aus der Partienliste', async () => {
    const fixture = await renderAnalysis({ from: '/games' });
    const back = fixture.nativeElement.querySelector('.back') as HTMLButtonElement;
    expect(back).not.toBeNull();
    expect(back.getAttribute('aria-label')).toBe('common.back');
    fixture.destroy();
  });

  it('eine unlesbare Stellung im Link wird gemeldet statt wortlos durch die Grundstellung ersetzt (Durchklicken 31.12.2026)', () => {
    const c = makeComponent({ fen: '8/8/8/8/8/8/8/8 w - - 0 1' });
    c.ngOnInit();
    expect(c.snackbar.show).toHaveBeenCalledOnceWith('analysis.invalidFen', { action: 'common.ok', duration: 5000 });
    expect(c.currentFen).toBe(START);
    c.ngOnDestroy();
    const ok = makeComponent({ fen: START });
    ok.ngOnInit();
    expect(ok.snackbar.show).not.toHaveBeenCalled();
    ok.ngOnDestroy();
  });

  it('falsche FEN und falsches PGN melden sich über i18n-Keys, die Aktion ist „common.ok"', () => {
    const c = makeComponent({ fen: START });
    c.ngOnInit();
    const show = jasmine.createSpy('show');
    c.snackbar = { show };
    c.fenInput = 'kein fen';
    c.loadFen();
    expect(show).toHaveBeenCalledWith('analysis.invalidFen', { action: 'common.ok', duration: 5000 });
    c.fenInput = '4k3/8/8/8/8/8/8/K3R3 w - - 0 1';   // Schwarz steht im Schach, Weiß am Zug: die Engine hinge ewig
    c.loadFen();
    expect(show).toHaveBeenCalledWith('analysis.setup.wrongSideInCheck', { action: 'common.ok', duration: 5000 });
    expect(c.fenInput).not.toBe('');
    c.pgnInput = 'kein PGN';
    c.loadPgn();
    expect(show).toHaveBeenCalledWith('analysis.invalidPgn', { action: 'common.ok', duration: 2500 });
    c.ngOnDestroy();
  });
});

// Codereview UX-048: das 104-px-Auswahlfeld kürzte „Max. Tiefe" zu „Max. T", die FEN-Karte trug drei zweizeilige Knöpfe,
// und „FEN kopieren" stand dazu noch im ⋮-Menü derselben Seite. Gemessen wird mit der echten Schrift (Roboto, selbst
// ausgeliefert unter /fonts) — ohne sie misst der Browser mit einer Ersatzschrift.
describe('AnalysisComponent Seitenleiste: Beschriftungen passen (UX-048)', () => {
  let fonts: HTMLLinkElement;
  beforeAll(async () => {
    fonts = document.createElement('link');
    fonts.rel = 'stylesheet';
    fonts.href = '/fonts/fonts.css';
    const loaded = new Promise(r => { fonts.onload = r; fonts.onerror = r; });
    document.head.appendChild(fonts);
    await loaded;
    await Promise.all([document.fonts.load('16px Roboto'), document.fonts.load('500 14px Roboto')]);
  });
  afterAll(() => fonts.remove());

  it('die FEN-Karte zeigt nur „FEN laden" und „Stellung aufbauen" — Kopieren bleibt im ⋮-Menü', async () => {
    const fixture = await renderAnalysis();
    const buttons = Array.from(fixture.nativeElement.querySelectorAll('.io-actions:not(.pgn-actions) button')) as HTMLElement[];
    expect(buttons.map(b => b.querySelector('.mdc-button__label')!.textContent!.trim()))
      .toEqual(['analysis.loadFen', 'analysis.setup.button']);
    fixture.destroy();
  });

  for (const lang of ['en', 'de', 'hr', 'hu']) {
    it(`${lang}: Tiefe- und Linien-Feld zeigen ihre Beschriftung ungekürzt, die FEN-Knöpfe bleiben am Handy einzeilig`, async () => {
      const fixture = await renderAnalysis({}, lang);
      const el = fixture.nativeElement as HTMLElement;
      const side = el.querySelector('.body') as HTMLElement;
      fixture.componentInstance.tabs.select('setup');
      side.style.flex = '0 0 366px';   // 390 px Handy minus Seitenrand
      side.style.width = '366px';
      fixture.detectChanges();
      await new Promise(r => setTimeout(r, 30));

      const labels = Array.from(el.querySelectorAll('.num-field .mdc-floating-label')) as HTMLElement[];
      expect(labels.length).toBe(2);
      for (const l of labels) {
        expect(l.scrollWidth).withContext(`„${l.textContent!.trim()}" gekürzt`).toBeLessThanOrEqual(l.clientWidth);
      }
      for (const b of Array.from(el.querySelectorAll('.io-actions button')) as HTMLElement[]) {
        const label = b.querySelector('.mdc-button__label') as HTMLElement;
        const cs = getComputedStyle(label);
        const line = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.25;
        expect(label.getBoundingClientRect().height).withContext(`„${label.textContent!.trim()}" zweizeilig`).toBeLessThan(line * 1.5);
      }
      fixture.destroy();
    });
  }

  // Nacharbeit: am Desktop (Seite 1100 px, Brett 560 px) ist die Seitenleiste 520 px breit. Mit 120 px breiten Feldern
  // rutschte „Lines" allein in Zeile 2 an den linken Rand, „Depth" blieb oben rechts — das Paar gehört zusammen, und in
  // en/de/hr neben Schalter und Zähler (wie vor UX-048). Der 366-px-Spec oben sieht das nicht: dort brechen beide gemeinsam um.
  for (const lang of ['en', 'de', 'hr', 'hu']) {
    const besideToggle = lang !== 'hu';   // „Mélység"/„Vonalak" sind zu lang für Zeile 1 — dann rückt das Paar gemeinsam
    it(`${lang}: am Desktop (Seitenleiste 520 px) bleiben Tiefe- und Linien-Feld auf einer Höhe${besideToggle ? ' neben dem Schalter' : ''}`, async () => {
      const fixture = await renderAnalysis({}, lang);
      const el = fixture.nativeElement as HTMLElement;
      const side = el.querySelector('.body') as HTMLElement;
      side.style.flex = '0 0 520px';
      side.style.width = '520px';
      const c = fixture.componentInstance as any;
      c.engineOn = true; c.depth = 18; c.depthSetting = 22; c.searchElapsedSec = 12;   // Zähler wie im Betrieb: „Depth 18/22 · 0:12"
      fixture.detectChanges();
      await new Promise(r => setTimeout(r, 30));

      expect(el.querySelector('.engine-head .depth')!.textContent).toContain('18/22');
      const [depthField, linesField] = (Array.from(el.querySelectorAll('.num-field')) as HTMLElement[]).map(f => f.getBoundingClientRect());
      expect(Math.abs(linesField.top - depthField.top)).withContext('Linien-Feld in eine eigene Zeile gerutscht').toBeLessThanOrEqual(1);
      if (besideToggle) {
        const toggle = el.querySelector('.engine-head mat-slide-toggle')!.getBoundingClientRect();
        const mid = (r: DOMRect) => r.top + r.height / 2;
        expect(Math.abs(mid(depthField) - mid(toggle))).withContext('Felder nicht mehr neben dem Schalter').toBeLessThanOrEqual(1);
      }
      fixture.destroy();
    });
  }
});

// Codereview UX-049: die Pfeile hatten Farben, die Linienliste nicht — welcher Pfeil zu welcher Linie gehört, musste man
// über Feld und SAN selbst zuordnen; ab fünf Linien gab es zweimal Blau.
describe('AnalysisComponent Linienliste trägt die Pfeilfarbe (UX-049)', () => {
  it('jede Linie hat einen Punkt in der Farbe ihres Pfeils, fünf Linien = fünf verschiedene Farben', async () => {
    const fixture = await renderAnalysis();
    const c = fixture.componentInstance as any;
    c.engineOn = true;
    const firsts = ['e2e4', 'd2d4', 'g1f3', 'c2c4', 'b1c3'];
    c.onEngineUpdate(c.currentFen, 20, firsts.map((u, i) => ({
      multipv: i + 1, depth: 20, scoreType: 'cp', score: 30, evalText: '+0.30', pvUci: [u],
    })));
    fixture.detectChanges();

    const brushes: string[] = c.shapes.map((s: { brush: string }) => s.brush);
    expect(brushes.length).toBe(5);
    expect(new Set(brushes).size).withContext(brushes.join(',')).toBe(5);
    // d5-rk-analyse-pfeile-nur-farbe: jeder Pfeil trägt die Nummer seiner Linie, gleich der Marke in der Liste.
    expect(c.shapes.map((s: { label?: { text: string } }) => s.label?.text)).toEqual(['1', '2', '3', '4', '5']);

    const marks = Array.from(fixture.nativeElement.querySelectorAll('.lines .line-row .line-mark')) as HTMLElement[];
    expect(marks.length).toBe(5);
    const board = chessgroundDefaults().drawable.brushes;
    const probe = document.createElement('span');
    document.body.appendChild(probe);
    // Berechnete Farbe als [r, g, b, a] — 'rgb(…)' hat kein Alpha, also 1.
    const channels = (css: string) => {
      const n = (css.match(/[\d.]+/g) ?? []).map(Number);
      return { rgb: n.slice(0, 3).join(','), a: n.length > 3 ? n[3] : 1 };
    };
    const computed = (color: string) => { probe.style.background = color; return channels(getComputedStyle(probe).backgroundColor); };
    marks.forEach((m, i) => {
      const brush = board[brushes[i]];
      const got = channels(getComputedStyle(m).backgroundColor);
      expect(got.rgb).withContext(`Linie ${i + 1} (${brushes[i]}) Farbe`).toBe(computed(brush.color).rgb);
      // Deckkraft wie der Pfeil auf dem Brett (chessground: 'purple' 0.65, die anderen 1).
      expect(got.a).withContext(`Linie ${i + 1} (${brushes[i]}) Deckkraft`).toBeCloseTo(brush.opacity || 1, 2);
    });
    expect(board['purple'].opacity).withContext('fünfter Pinsel deckt in chessground nicht voll').toBeLessThan(1);
    probe.remove();
    fixture.destroy();
  });
});

describe('AnalysisComponent „Partie analysieren" nach dem Sparring', () => {
  /** Stellung nach 1.f3 — Schwarz am Zug. */
  const AFTER_F3 = 'rnbqkbnr/pppppppp/8/8/8/5P2/PPPPP1PP/RNBQKBNR b KQkq - 0 1';

  beforeEach(() => { jasmine.clock().install(); jasmine.clock().mockDate(new Date(2026, 9, 2, 12, 0)); });
  afterEach(() => jasmine.clock().uninstall());

  /** Angemeldet, Engine an, Sparring ab der aktuellen Stellung. */
  function sparring(params: Record<string, string | null> = { fen: START }, loggedIn = true) {
    const c = makeComponent(params, { loggedIn });
    c.ngOnInit();
    c.engineOn = true;
    c.spar.startSparring();
    return c;
  }
  /** Maias offene Anfrage auflösen (setTimeout(0) läuft mit installierter Uhr erst nach tick). */
  async function maiaPlays(c: any, uci: string) {
    c.__maia.calls[c.__maia.calls.length - 1].resolve(uci);
    await Promise.resolve();
    await Promise.resolve();
  }
  const sansOf = (c: any) => c.spar.lastSparring
    ? (() => { const out: string[] = []; for (let n = c.spar.lastSparring.tip; n !== c.spar.lastSparring.start; n = n.parent) out.unshift(n.san); return out; })()
    : null;
  const importBody = (c: any) => c.__http.post.calls.mostRecent().args[1];

  it('tip folgt eigenen Zügen und Maias Zügen', async () => {
    const c = sparring();
    c.onMove({ orig: 'e2', dest: 'e4' });
    expect(c.spar.sparring.tip.san).toBe('e4');
    await maiaPlays(c, 'e7e5');
    expect(c.spar.sparring.tip.san).toBe('e5');
    c.onMove({ orig: 'g1', dest: 'f3' });
    expect(c.spar.sparring.tip.san).toBe('Nf3');
    c.spar.stopSparring();
    expect(sansOf(c)).toEqual(['e4', 'e5', 'Nf3']);
    expect(c.spar.lastSparring.userColor).toBe('white');
    c.ngOnDestroy();
  });

  it('nach Zurückgehen und anders Weiterspielen ist die NEUE Linie die Partie (auch über Explorer/Repertoire)', async () => {
    const c = sparring();
    c.onMove({ orig: 'e2', dest: 'e4' });
    await maiaPlays(c, 'e7e5');
    c.onMove({ orig: 'g1', dest: 'f3' });
    await maiaPlays(c, 'b8c6');
    c.goTo(2);                                    // zurück nach 1...e5
    expect(c.spar.sparring.tip.san).toBe('Nc6');       // Navigieren allein ändert nichts
    c.playRepertoireMoves(['Bc4']);               // anders weiter — als Variante
    expect(c.spar.sparring.tip.san).toBe('Bc4');
    c.spar.stopSparring();
    expect(sansOf(c)).toEqual(['e4', 'e5', 'Bc4']);
    c.ngOnDestroy();
  });

  it('ein Start mitten in einer geladenen Partie nimmt NICHT deren Fortsetzung', async () => {
    const c = makeComponent({ fen: START, moves: 'e2e4,e7e5,g1f3,b8c6,f1b5' }, { loggedIn: true });
    c.ngOnInit();
    c.goTo(2);                                    // nach 1.e4 e5, Weiß am Zug
    c.spar.startSparring();
    expect(c.spar.sparringAnalyzeVisible).toBeFalse();
    c.onMove({ orig: 'd2', dest: 'd4' });
    await maiaPlays(c, 'e5d4');
    c.spar.stopSparring();
    expect(sansOf(c)).toEqual(['d4', 'exd4']);
    c.spar.analyzeSparring();
    expect(importBody(c)).toEqual({
      pgn: '[Event "Sparring vs Maia"]\n[Site "RookHub"]\n[Date "2026.10.02"]\n[Round "-"]\n'
        + '[White "anna"]\n[Black "Maia 1600"]\n[Result "*"]\n[SetUp "1"]\n'
        + `[FEN "${c.spar.lastSparring.start.fen}"]\n\n2. d4 exd4 *`,
      ownerSide: 'white',
    });
    c.ngOnDestroy();
  });

  it('unter zwei Halbzügen gibt es keinen Knopf', () => {
    const c = sparring();
    c.onMove({ orig: 'e2', dest: 'e4' });         // Maias Antwort bleibt aus
    c.spar.stopSparring();
    expect(c.spar.lastSparring).toBeNull();
    expect(c.spar.sparringAnalyzeVisible).toBeFalse();
    expect(c.__analyzeGame.status).not.toHaveBeenCalled();
    c.ngOnDestroy();
  });

  it('abgemeldet: kein Knopf, keine Auskunft, kein Import', async () => {
    const c = sparring({ fen: START }, false);
    c.onMove({ orig: 'e2', dest: 'e4' });
    await maiaPlays(c, 'e7e5');
    c.spar.stopSparring();
    expect(c.spar.lastSparring).not.toBeNull();
    expect(c.spar.sparringAnalyzeVisible).toBeFalse();
    c.spar.analyzeSparring();
    expect(c.__http.post).not.toHaveBeenCalled();
    expect(c.__analyzeGame.status).not.toHaveBeenCalled();
    c.ngOnDestroy();
  });

  it('während des Sparrings nur am Partie-Ende — dann: beenden, speichern mit der eigenen Seite, einreihen, zur Partie', async () => {
    const c = sparring({ fen: START, moves: 'f2f3' });   // Nutzer = Schwarz
    expect(c.spar.sparring.userColor).toBe('black');
    c.onMove({ orig: 'e7', dest: 'e5' });
    expect(c.spar.sparringAnalyzeVisible).toBeFalse();
    await maiaPlays(c, 'g2g4');
    expect(c.spar.sparringAnalyzeVisible).toBeFalse();        // zwei Halbzüge, aber mitten in der Partie
    expect(c.__analyzeGame.status).not.toHaveBeenCalled();
    c.onMove({ orig: 'd8', dest: 'h4' });                 // Qh4#
    expect(c.spar.sparringAnalyzeVisible).toBeTrue();
    expect(c.__analyzeGame.status).toHaveBeenCalledTimes(1);
    expect(c.spar.analyzeStatus).toEqual({ engineAvailable: true, ownEngine: false, openGames: 0, maxGames: 5 });

    c.spar.analyzeSparring();
    expect(c.spar.sparring).toBeNull();                       // beendet wie mit „Beenden"
    expect(c.engineOn).toBeTrue();                       // Engine-Zustand von vorher
    expect(c.__http.post).toHaveBeenCalledOnceWith('/api/games/import', {
      pgn: '[Event "Sparring vs Maia"]\n[Site "RookHub"]\n[Date "2026.10.02"]\n[Round "-"]\n'
        + '[White "Maia 1600"]\n[Black "anna"]\n[Result "0-1"]\n[SetUp "1"]\n'
        + `[FEN "${AFTER_F3}"]\n\n1... e5 2. g4 Qh4# 0-1`,
      ownerSide: 'black',
    });
    expect(c.__analyzeGame.submit).toHaveBeenCalledOnceWith('/api/games/7/analyze', c.spar.analyzeStatus);
    expect(c.__router.navigate).toHaveBeenCalledOnceWith(['/games', 7]);
    expect(c.spar.analyzingSparring).toBeFalse();
    c.ngOnDestroy();
  });

  /** Fertig gespielt (e4 e5) und beendet — der Knopf ist da. */
  async function finished() {
    const c = sparring();
    c.onMove({ orig: 'e2', dest: 'e4' });
    await maiaPlays(c, 'e7e5');
    c.spar.stopSparring();
    expect(c.spar.sparringAnalyzeVisible).toBeTrue();
    return c;
  }

  it('Absage der Analyse: keine Navigation (die Partie liegt trotzdem in „Meine Partien")', async () => {
    const c = await finished();
    c.__analyzeGame.submit.and.returnValue(of(false));
    c.spar.analyzeSparring();
    expect(c.__http.post).toHaveBeenCalledTimes(1);
    expect(c.__analyzeGame.submit).toHaveBeenCalledTimes(1);
    expect(c.__router.navigate).not.toHaveBeenCalled();
    expect(c.__snackbar.warn).not.toHaveBeenCalled();     // den Grund nennt submit selbst
    expect(c.spar.analyzingSparring).toBeFalse();
    c.ngOnDestroy();
  });

  it('keine Id aus dem Import (Deckel) oder ein Fehler: Snackbar, kein Einreihen, hierbleiben', async () => {
    const c = await finished();
    c.__http.reply = () => of({ imported: 0, duplicates: 0, truncated: false, ids: [], failed: [{ index: 1, reason: 'quota' }] });
    c.spar.analyzeSparring();
    expect(c.__snackbar.warn).toHaveBeenCalledOnceWith('analysis.maia.saveFailed');
    expect(c.spar.analyzingSparring).toBeFalse();

    c.__http.reply = () => throwError(() => new Error('offline'));
    c.spar.analyzeSparring();
    expect(c.__snackbar.warn).toHaveBeenCalledTimes(2);
    expect(c.__analyzeGame.submit).not.toHaveBeenCalled();
    expect(c.__router.navigate).not.toHaveBeenCalled();
    expect(c.spar.analyzingSparring).toBeFalse();
    c.ngOnDestroy();
  });

  it('Doppelklick legt nichts doppelt an', async () => {
    const c = await finished();
    const pending = new Subject<any>();
    c.__http.reply = () => pending;
    c.spar.analyzeSparring();
    expect(c.spar.analyzingSparring).toBeTrue();
    c.spar.analyzeSparring();
    expect(c.__http.post).toHaveBeenCalledTimes(1);
    pending.next({ imported: 1, duplicates: 0, truncated: false, ids: [9], failed: [] });
    pending.complete();
    expect(c.__router.navigate).toHaveBeenCalledOnceWith(['/games', 9]);
    expect(c.spar.analyzingSparring).toBeFalse();
    c.ngOnDestroy();
  });

  it('ein neuer Baum räumt die Partie weg', async () => {
    const c = await finished();
    c.reset();
    expect(c.spar.lastSparring).toBeNull();
    expect(c.spar.sparringAnalyzeVisible).toBeFalse();
    c.ngOnDestroy();
  });

  it('Löschen eines ihrer Züge räumt die Partie weg, Löschen woanders nicht', async () => {
    const c = await finished();
    c.goTo(0);
    c.onMove({ orig: 'd2', dest: 'd4' });          // Variante neben der Partie
    c.onTreeAction({ kind: 'delete', node: c.root.children[1] });
    expect(c.spar.lastSparring).not.toBeNull();
    c.onTreeAction({ kind: 'delete', node: c.root.children[0].children[0] });   // 1...e5
    expect(c.spar.lastSparring).toBeNull();
    expect(c.spar.sparringAnalyzeVisible).toBeFalse();
    c.ngOnDestroy();
  });

  it('löscht man mitten im Sparring dessen letzte Züge, ist der Zug davor der neue letzte', async () => {
    const c = sparring();
    c.onMove({ orig: 'e2', dest: 'e4' });
    await maiaPlays(c, 'e7e5');
    c.onMove({ orig: 'g1', dest: 'f3' });
    await maiaPlays(c, 'b8c6');
    const nf3 = c.spar.sparring.tip.parent;
    c.onTreeAction({ kind: 'delete', node: c.spar.sparring.tip });
    expect(c.spar.sparring.tip).toBe(nf3);
    c.spar.stopSparring();
    expect(sansOf(c)).toEqual(['e4', 'e5', 'Nf3']);
    c.ngOnDestroy();
  });

  it('ein neues Sparring lässt die alte Partie stehen, bis es selbst endet', async () => {
    const c = await finished();
    const first = c.spar.lastSparring;
    c.spar.startSparring();
    expect(c.spar.lastSparring).toBe(first);
    expect(c.spar.sparringAnalyzeVisible).toBeFalse();   // während es läuft (mitten in der Partie) kein Knopf
    c.spar.stopSparring();                               // ohne Zug beendet → nichts mehr zu analysieren
    expect(c.spar.lastSparring).toBeNull();
    c.ngOnDestroy();
  });

  it('die Engine-Auskunft wird höchstens einmal geholt; ohne Engine bleibt sie stehen', async () => {
    const c = sparring();
    c.__analyzeGame.status.and.returnValue(of({ engineAvailable: false, ownEngine: false, openGames: 0, maxGames: 5 }));
    c.onMove({ orig: 'e2', dest: 'e4' });
    await maiaPlays(c, 'e7e5');
    c.spar.stopSparring();
    expect(c.spar.analyzeStatus.engineAvailable).toBeFalse();
    c.spar.startSparring();
    c.onMove({ orig: 'g1', dest: 'f3' });
    await maiaPlays(c, 'b8c6');
    c.spar.stopSparring();
    expect(c.spar.sparringAnalyzeVisible).toBeTrue();
    expect(c.__analyzeGame.status).toHaveBeenCalledTimes(1);
    c.ngOnDestroy();
  });
});

// Charakterisierung (Zerlegung Z22) vor dem Herausziehen der Einstellungen und der Adress-Parameter:
// gemerkte Werte, ihre Grenzen und der Vorrang der Adresse vor dem Gemerkten.
describe('AnalysisComponent gemerkte Einstellungen + Adresse (Charakterisierung Z22)', () => {
  const KEYS = ['rookhub_analysis_lines', 'rookhub_analysis_engine', 'rookhub_analysis_depth'];
  const clear = () => { for (const k of KEYS) { try { localStorage.removeItem(k); } catch {} } };
  beforeEach(clear);   // andere Specs lassen Werte liegen (Zufallsreihenfolge)
  afterEach(clear);

  it('liest Linien, Engine an/aus und Tiefe; ungültige Werte bleiben bei der Vorgabe', () => {
    localStorage.setItem('rookhub_analysis_lines', '5');
    localStorage.setItem('rookhub_analysis_engine', '0');
    localStorage.setItem('rookhub_analysis_depth', '30');
    let c = makeComponent({});
    expect([c.linesCount, c.engineOn, c.depthSetting]).toEqual([5, false, 30]);
    localStorage.setItem('rookhub_analysis_lines', '9');
    localStorage.setItem('rookhub_analysis_engine', '1');
    localStorage.setItem('rookhub_analysis_depth', '23');
    c = makeComponent({});
    expect([c.linesCount, c.engineOn, c.depthSetting]).toEqual([3, true, 22]);
  });

  it('die Adresse (depth/lines) schlägt das Gemerkte, ohne es zu überschreiben', () => {
    localStorage.setItem('rookhub_analysis_depth', '30');
    const c = makeComponent({ depth: '40', lines: '2' });
    c.ngOnInit();
    expect([c.depthSetting, c.linesCount]).toEqual([40, 2]);
    expect(localStorage.getItem('rookhub_analysis_depth')).toBe('30');
    expect((c as any).engine.setMultiPv).toHaveBeenCalledWith(2);
    c.ngOnDestroy();
  });

  it('ungültige Adress-Werte und fremde Rücksprünge werden ignoriert', () => {
    const c = makeComponent({ depth: '41', lines: '0', from: '//evil.example', orientation: 'purple', fen: 'kaputt' });
    c.ngOnInit();
    expect([c.depthSetting, c.linesCount, c.returnTo, c.orientation]).toEqual([22, 3, null, 'white']);
    expect(c.startFen).toBe('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1');
    c.ngOnDestroy();
  });

  it('Speichern beim Umschalten schreibt die Schlüssel', () => {
    const c = makeComponent({});
    c.ngOnInit();
    c.linesCount = 4; c.onLinesChange();
    c.depthSetting = 26; c.onDepthChange();
    c.engineOn = false; c.onEngineToggle();
    expect(KEYS.map(k => localStorage.getItem(k))).toEqual(['4', '0', '26']);
    c.ngOnDestroy();
  });
});

// d9-rk-analyse-bewertungsleiste-ueberstand: die Leiste lief neben der Vollbild-Knopfzeile über dem Brett 25 px höher als
// das Brett und endete unten darunter. Gemessen am echten Brett: Leiste und Brett fluchten oben und unten.
describe('AnalysisComponent Bewertungsleiste fluchtet mit dem Brett (d9-rk-analyse-bewertungsleiste-ueberstand)', () => {
  it('Oberkante und Unterkante von .eval-bar und gezeichnetem Brett liegen gleich (±1 px)', async () => {
    const fixture = await renderAnalysis({}, undefined, true);
    const el: HTMLElement = fixture.nativeElement;
    document.body.appendChild(el);
    fixture.detectChanges();
    await new Promise(r => setTimeout(r, 50));
    const bar = el.querySelector('.eval-bar')!.getBoundingClientRect();
    const board = el.querySelector('.ab-board cg-board')!.getBoundingClientRect();
    expect(board.height).toBeGreaterThan(200);
    expect(Math.abs(bar.top - board.top)).toBeLessThanOrEqual(1);
    expect(Math.abs(bar.bottom - board.bottom)).toBeLessThanOrEqual(1);
    fixture.destroy();
    el.remove();
  });
});

// d15-rk-bewertungsleiste-engine-aus: ohne Bewertung stand die Leiste halb voll mit „0.00“, als wäre die Stellung ausgeglichen.
describe('AnalysisComponent Bewertungsleiste ohne Bewertung (d15-rk-bewertungsleiste-engine-aus)', () => {
  const KEY = 'rookhub_analysis_engine';
  let before: string | null;
  let fixture: ComponentFixture<AnalysisComponent>;
  beforeEach(() => { before = localStorage.getItem(KEY); localStorage.setItem(KEY, '0'); });
  afterEach(() => {
    if (before === null) localStorage.removeItem(KEY); else localStorage.setItem(KEY, before);
    setEinkActive(false);
    fixture.nativeElement.remove();
    fixture.destroy();
  });

  async function render(params: Record<string, string> = {}): Promise<any> {
    fixture = await renderAnalysis(params, 'de');
    document.body.appendChild(fixture.nativeElement);
    return fixture.componentInstance;
  }
  function bar() {
    fixture.changeDetectorRef.markForCheck();
    fixture.detectChanges();
    const de = fixture.debugElement.query(By.css('.eval-bar'));
    const el = de.nativeElement as HTMLElement;
    return { el, empty: el.classList.contains('empty'), white: el.querySelector<HTMLElement>('.eval-white')?.style.height ?? null,
      tip: de.injector.get(MatTooltip).message, label: el.getAttribute('aria-label'), css: getComputedStyle(el) };
  }

  it('Engine aus: leerer, gestrichelter Rahmen in gleicher Breite, „Keine Bewertung“ statt „0.00“', async () => {
    const c = await render();
    const off = bar();
    expect([off.empty, off.white, off.tip, off.label]).toEqual([true, null, 'Keine Bewertung', 'Keine Bewertung']);
    expect([off.css.borderTopStyle, off.css.backgroundColor, off.css.width]).toEqual(['dashed', 'rgba(0, 0, 0, 0)', '14px']);

    // Mit Wert — auch einem echten 0.00 — wie bisher gefüllt; nach dem Ausschalten wieder leer.
    c.engineOn = true;
    c.onEngineToggle();
    expect(bar().empty).withContext('noch keine Zeile').toBeTrue();
    c.onEngineUpdate(c.currentFen, 20, [{ multipv: 1, depth: 20, scoreType: 'cp', score: 0, evalText: '0.00', pvUci: ['e2e4'] }]);
    const on = bar();
    expect([on.empty, on.white, on.tip, on.label]).toEqual([false, '50%', '0.00', 'Bewertung 0.00']);
    expect([on.css.borderTopStyle, on.css.width]).toEqual(['solid', '14px']);
    c.engineOn = false;
    c.onEngineToggle();
    expect(bar().empty).toBeTrue();
  });

  it('„Bewertung zeigen“ steht nur, wo keine Engine die Bewertung zeigt (d15-rk-bewertung-zeigen-neben-engine)', async () => {
    const c = await render();
    const peek = () => { bar(); return fixture.nativeElement.querySelector('app-eval-peek') !== null; };
    expect(peek()).withContext('Engine aus').toBeTrue();
    c.engineOn = true;
    c.onEngineToggle();
    expect(peek()).withContext('Engine an').toBeFalse();
    c.setNoEngine(true);
    fixture.changeDetectorRef.markForCheck();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('app-eval-peek')).withContext('„Ohne Engine“').not.toBeNull();
  });

  it('Engine aus, aber Matt auf dem Brett: das Ergebnis füllt die Leiste', async () => {
    await render({ fen: 'rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3' });
    const b = bar();
    expect([b.empty, b.white, b.tip]).toEqual([false, '0%', '0-1']);
  });

  it('Engine aus, aber Tablebase-Ergebnis: nur für dessen Stellung gefüllt', async () => {
    const c = await render();
    c.tbVerdict = { fen: c.currentFen, whiteHeight: 100, text: '1-0 (TB)' };
    const b = bar();
    expect([b.empty, b.white, b.tip]).toEqual([false, '100%', '1-0 (TB)']);
    c.tbVerdict = { fen: 'andere Stellung', whiteHeight: 100, text: '1-0 (TB)' };
    expect(bar().empty).toBeTrue();
  });

  it('E-Ink: der gestrichelte Rahmen ist schwarz', async () => {
    await render();
    setEinkActive(true);
    const { css } = bar();
    expect([css.borderTopStyle, css.borderTopWidth, css.borderTopColor]).toEqual(['dashed', '1px', 'rgb(0, 0, 0)']);
  });
});

// d14-rk-ohne-engine-tippzone-auf-brett: ohne Bewertungsleiste lag „Zug zurück“ auf der a-Linie.
describe('AnalysisComponent Tippzonen am Handy (d14-rk-ohne-engine-tippzone-auf-brett)', () => {
  /** Seite in 390 px Breite; die Handy-Regeln (≤ 768 px) gelten dafür im breiten Testfenster. */
  async function measure(params: Record<string, string>) {
    const fixture = await renderAnalysis(params, undefined, true);
    const el: HTMLElement = fixture.nativeElement;
    el.style.width = '390px';
    document.body.appendChild(el);
    // Rahmen und Analysebrett haben je ein eigenes Stylesheet.
    const styles = Array.from(document.head.querySelectorAll('style')).filter(s => /\.board-tap-prev|\.board-section/.test(s.textContent!));
    const before = styles.map(s => s.textContent!);
    for (const s of styles) s.textContent = s.textContent!.replace(/min-width: ?\d+px\)/g, 'min-width: 99999px)').replace(/max-width: ?768px/g, 'max-width: 99999px');
    try {
      fixture.detectChanges();
      await new Promise(r => setTimeout(r, 50));
      const rect = (sel: string) => el.querySelector(sel)!.getBoundingClientRect();
      return { bar: el.querySelector('.eval-bar')?.getBoundingClientRect(), prev: rect('.board-tap-prev'), next: rect('.board-tap-next'),
        board: rect('app-analysis-board'), wrap: rect('.board-wrap') };
    } finally { styles.forEach((s, i) => s.textContent = before[i]); fixture.destroy(); el.remove(); }
  }

  it('ohne Engine: „Zug zurück“ steht neben dem Brett, die Ränder sind gleich', async () => {
    const m = await measure({ blind: '1' });
    expect(m.bar).toBeUndefined();
    expect(m.prev.width).toBeCloseTo(15, 0);
    expect(m.prev.right).toBeLessThanOrEqual(m.board.left);
    expect(m.next.left).toBeGreaterThanOrEqual(m.board.right);
    expect(Math.abs((m.board.left - m.wrap.left) - (m.wrap.right - m.board.right))).toBeLessThanOrEqual(1);
  });

  it('mit Engine: die Zone bleibt über der Bewertungsleiste', async () => {
    const m = await measure({});
    expect(Math.abs(m.prev.left - m.bar!.left)).toBeLessThanOrEqual(1);
    expect(m.prev.right).toBeLessThanOrEqual(m.board.left);
  });
});

// Bei 900–1099 px ist die Seitenspalte schmaler als die Leiste: das ⋮ ragte mit Fingerbedienung bis 110 px aus dem Fenster.
// Das ⋮ ist hier eine Attrappe in seiner gemessenen Größe, alles andere sind die echten Knöpfe und Stile (iframe).
describe('AnalysisComponent Zugleiste im Fenster', () => {
  let el: HTMLElement;
  let fixture: ComponentFixture<AnalysisComponent>;
  beforeEach(async () => {
    fixture = await renderAnalysis();
    el = fixture.nativeElement as HTMLElement;
      });
  afterEach(() => fixture.destroy());

  function bar(root: HTMLElement) {
    const items = [...root.querySelectorAll<HTMLElement>('.nav button, .nav app-position-menu')]
      .map(b => b.getBoundingClientRect()).filter(r => r.width > 0);
    return {
      count: items.length, left: Math.min(...items.map(r => r.left)), right: Math.max(...items.map(r => r.right)),
      rows: new Set(items.map(r => Math.round(r.top + r.height / 2))).size, card: root.querySelector('.board-section')!.getBoundingClientRect(),
    };
  }

  for (const finger of [true, false]) {
    for (const full of [false, true]) {
      for (const width of [320, 340, 360, 412, 900, 960, 1024, 1099, 1100, 1280]) {
        it(`${width} px, ${finger ? 'Finger' : 'Maus'}${full ? ', App-Vollbild' : ''}: alles in der Karte und im Fenster`, () => {
          el.classList.toggle('app-fullscreen', full);
          const size = width <= 480 ? 36 : 40;
          (el.querySelector('.nav app-position-menu') as HTMLElement).style.cssText = `flex: none; width: ${size}px; height: ${size}px`;
          const m = inFrame(el, width, bar, width < 900 ? 844 : 960, finger);
          expect(m.count).toBe(full ? 11 : 10);
          expect(m.left).toBeGreaterThanOrEqual(m.card.left);
          expect(m.right).toBeLessThanOrEqual(m.card.right);
          expect(m.card.right).toBeLessThanOrEqual(width);
          expect(m.rows).withContext('Zeilen').toBeLessThanOrEqual(2);
        });
      }
    }
  }
});

describe('AnalysisComponent im gemeinsamen Rahmen', () => {
  const PGN = '1. e4 e5 2. Nf3 (2. Bc4 Nf6) 2... Nc6 *';
  let c: any;
  const press = (key: string) => c.onKey(new KeyboardEvent('keydown', { key }));
  beforeEach(() => {
    c = makeComponent({ pgn: PGN });
    c.ngOnInit();
    c.goToNode(c.root.children[0].children[0].children[1].children[0]);   // 2.Bc4 Nf6
  });
  afterEach(() => c.ngOnDestroy());

  it('zweites Brett: links der Abzweig, rechts die Variante; ein Zug links beginnt dort eine neue', () => {
    expect(c.firstBoard().fen).toBe(c.currentFen);
    c.view.toggleSplit();
    const e5 = c.root.children[0].children[0];
    expect(c.firstBoard().node).toBe(e5);
    expect(c.firstBoard()).toBe(c.firstBoard());   // dasselbe Objekt, solange die Stellung bleibt
    expect(c.firstBoard().lastMove).toEqual(['e7', 'e5']);
    expect(c.secondPosition().fen).toBe(c.currentFen);

    c.onFirstBoardMove({ orig: 'd2', dest: 'd4' });
    expect(c.currentNode.parent).toBe(e5);
    expect(c.currentNode.san).toBe('d4');
  });

  it('Festgehalten: rechts bleibt die Stellung, links geht es weiter', () => {
    const pinned = c.currentFen;
    c.view.pin();
    c.goTo(1);
    expect(c.secondPosition().fen).toBe(pinned);
    expect(c.firstBoard().node).toBe(c.currentNode);
  });

  it('Tasten wie an der Partie: zweites Brett, Reiter, Bewertungen, zurück zur Hauptvariante', () => {
    press('z');
    expect(c.view.split()).toBeTrue();
    press('2');
    expect(c.tabs.active()).toBe('setup');
    press('w');
    expect(c.blind).toBeTrue();
    press('Escape');
    expect(c.inVariation).toBeFalse();
    expect(c.currentNode.san).toBe('e5');
  });

  it('im Stellungs-Editor gilt keine Taste der Ansicht', () => {
    c.editing = true;
    expect(c.shortcuts()).toEqual([]);
    press('z');
    expect(c.view.split()).toBeFalse();
  });

  it('Engine-Knopf bei ausgeblendeten Bewertungen: beides kommt zurück', () => {
    c.engineOn = false;
    c.toggleNoEngine();
    c.toggleEngine();
    expect([c.blind, c.engineOn]).toEqual([false, true]);
  });
});
