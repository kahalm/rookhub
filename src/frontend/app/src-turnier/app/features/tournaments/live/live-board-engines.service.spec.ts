import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Router, provideRouter } from '@angular/router';
import { TestBed, discardPeriodicTasks, fakeAsync, tick } from '@angular/core/testing';
import { BehaviorSubject, Subject, of } from 'rxjs';
import { AuthService } from '@rh/core/auth.service';
import { AnalysisEngineService, AnalysisState } from '@rh/features/analysis/analysis-engine.service';
import { EngineAnalyseLine, EngineAnalyseWork, ExternalEngineInfo, ExternalEngineService } from '@rh/features/analysis/external-engine.service';
import { LiveBoardEnginesService, SHARE_RETRY_MS, PIN_BUDGET_MS, PIN_RELOAD_MS, PIN_RETRY_MS, PIN_SLICE_MS, PinnedBoard } from './live-board-engines.service';
import { BROWSER_ENGINE, LIVE_PINS_KEY, LIVE_PINS_MAX, LivePins, pinFor, readPins, withPin } from './live-pins';

const FEN1 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
const FEN2 = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';
const MATE = 'rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3';
const eng = (id: string, name = id, online = true): ExternalEngineInfo => ({ id, name, maxThreads: 4, maxHash: 256, source: 'rookhub', online });
const line = (depth: number, cp = 30, moves = ['e7e5']): EngineAnalyseLine => ({ time: 100, depth, nodes: depth * 1000, pvs: [{ depth, cp, moves }] });

interface Run { id: string; work: EngineAnalyseWork; out: Subject<EngineAnalyseLine>; }
interface SharedRun { token: string; fen: string; multiPv: number; out: Subject<EngineAnalyseLine>; }

describe('LiveBoardEnginesService (feste Engine je Brett)', () => {
  let runs: Run[];
  let list: ExternalEngineInfo[];
  let loggedIn: boolean;
  let listCalls: number;
  let hidden: boolean;
  let s: LiveBoardEnginesService;
  let shared: SharedRun[];
  let http: HttpTestingController;
  const active = () => runs.filter(r => r.out.observed);

  beforeEach(() => {
    localStorage.removeItem(LIVE_PINS_KEY);
    runs = []; shared = []; listCalls = 0; loggedIn = true; hidden = false;
    list = [eng('rhe_a', 'Server'), eng('rhe_b'), eng('rhe_c'), eng('rhe_d'), eng('rhe_bg')];
    TestBed.configureTestingModule({ providers: [
      provideHttpClient(), provideHttpClientTesting(), provideRouter([{ path: 'x', children: [] }]),
      { provide: AuthService, useValue: { get isLoggedIn() { return loggedIn; } } },
      { provide: ExternalEngineService, useValue: {
        listEngines: () => { listCalls++; return of({ hasCredentials: false, tokenInvalid: false, engines: list, backgroundEngineIds: ['rhe_bg'] }); },
        analyse: (id: string, work: EngineAnalyseWork) => { const out = new Subject<EngineAnalyseLine>(); runs.push({ id, work, out }); return out; },
        analyseShared: (token: string, fen: string, multiPv: number) => {
          const out = new Subject<EngineAnalyseLine>(); shared.push({ token, fen, multiPv, out }); return out;
        },
      } },
    ] });
    s = TestBed.inject(LiveBoardEnginesService);
    http = TestBed.inject(HttpTestingController);
    s.isHidden = () => hidden;
  });
  afterEach(() => localStorage.removeItem(LIVE_PINS_KEY));

  it('rechnet die Stellung und folgt dem nächsten Zug: alte Suche endet, Linien der alten Stellung verschwinden', fakeAsync(() => {
    const b = new PinnedBoard();
    s.update(b, { id: 'rhe_a', name: 'Server' }, FEN1);
    expect(active().length).toBe(1);
    expect(runs[0].work.initialFen).toBe(FEN1);
    runs[0].out.next(line(4, 90));
    expect(b.lines()[0].san).toBe('1... e5');
    expect(b.eval()).toBeNull();                 // zu flach für den Balken
    tick(400);
    runs[0].out.next(line(20, 35));
    tick(400);
    expect(b.eval()).toEqual({ cp: 35, mate: null });
    expect(b.best()).toBe('e7e5');
    expect(b.byNodes()).toBeFalse();                     // Stockfish: Tiefe
    s.update(b, { id: 'rhe_a', name: 'Server' }, FEN2);
    expect(runs[0].out.observed).toBeFalse();
    expect(runs[1].work.initialFen).toBe(FEN2);
    expect(b.lines()).toEqual([]);
    expect(b.eval()).toBeNull();
    s.release(b);                                // Partie zu Ende / Seite verlassen
    expect(active().length).toBe(0);
    expect(b.status()).toBe('off');
    discardPeriodicTasks();
  }));

  it('zwei Bretter, eine Engine: nie gleichzeitig, sie wechseln sich ab, und ein neuer Anlauf zeigt nichts Flacheres', fakeAsync(() => {
    const a = new PinnedBoard(), b = new PinnedBoard();
    s.update(a, { id: 'rhe_a', name: '' }, FEN1);
    s.update(b, { id: 'rhe_a', name: '' }, FEN2);
    expect(active().length).toBe(1);
    expect(b.status()).toBe('waiting');
    expect(s.usage()['rhe_a']).toBe(2);
    runs[0].out.next(line(18));
    tick(PIN_SLICE_MS);
    expect(active().map(r => r.work.initialFen)).toEqual([FEN2]);
    expect(a.depth()).toBe(18);
    tick(PIN_SLICE_MS);
    expect(active().map(r => r.work.initialFen)).toEqual([FEN1]);
    runs[2].out.next(line(5));
    tick(400);
    expect(a.depth()).toBe(18);
    tick(PIN_SLICE_MS);                          // zweiter Anteil ist doppelt so lang
    expect(active().map(r => r.work.initialFen)).toEqual([FEN1]);
    s.release(a); s.release(b);
    discardPeriodicTasks();
  }));

  it('großes Brett: neue Stellung verdrängt das kleine Brett auf derselben Engine sofort, mit eigener Linienzahl', fakeAsync(() => {
    const small = new PinnedBoard(), big = new PinnedBoard();
    s.update(small, { id: 'rhe_a', name: '' }, FEN1);
    s.update(big, { id: 'rhe_a', name: '' }, FEN2, 4, true);
    tick(1);
    expect(active().map(r => [r.work.initialFen, r.work.multiPv])).toEqual([[FEN2, 4]]);
    tick(PIN_SLICE_MS - 2000);
    expect(active().map(r => r.work.initialFen)).toEqual([FEN2]);
    s.release(small); s.release(big);
    discardPeriodicTasks();
  }));

  it('höchstens drei externe Suchen zugleich; das vierte Brett kommt nach dem Zeitanteil dran', fakeAsync(() => {
    const boards = ['rhe_a', 'rhe_b', 'rhe_c', 'rhe_d'].map(id => { const b = new PinnedBoard(); s.update(b, { id, name: '' }, FEN1); return b; });
    expect(active().length).toBe(3);
    expect(boards[3].status()).toBe('waiting');
    runs.forEach(r => r.out.next(line(12)));
    tick(PIN_SLICE_MS + 1000);
    expect(active().map(r => r.id)).toEqual(['rhe_b', 'rhe_c', 'rhe_d']);   // nur die älteste Suche macht Platz
    boards.forEach(b => s.release(b));
    discardPeriodicTasks();
  }));

  it('Engine anderswo belegt: Hinweis statt Ausfall, neuer Versuch nach Pause', fakeAsync(() => {
    const b = new PinnedBoard();
    s.update(b, { id: 'rhe_a', name: '' }, FEN1);
    runs[0].out.error(new HttpErrorResponse({ status: 502 }));
    expect(b.status()).toBe('busy');
    s.update(b, { id: 'rhe_a', name: '' }, FEN2);      // neuer Zug umgeht die Pause nicht
    expect(b.status()).toBe('busy');
    expect(runs.length).toBe(1);
    tick(PIN_RETRY_MS);
    expect(runs.length).toBe(2);
    expect(b.status()).toBe('running');
    s.release(b);
    discardPeriodicTasks();
  }));

  it('Tab verdeckt oder Vollbild offen: nichts rechnet; danach geht es weiter', fakeAsync(() => {
    const b = new PinnedBoard();
    s.update(b, { id: 'rhe_a', name: '' }, FEN1);
    hidden = true;
    document.dispatchEvent(new Event('visibilitychange'));
    expect(active().length).toBe(0);
    s.update(b, { id: 'rhe_a', name: '' }, FEN2);
    expect(active().length).toBe(0);
    hidden = false;
    document.dispatchEvent(new Event('visibilitychange'));
    expect(active().map(r => r.work.initialFen)).toEqual([FEN2]);
    const big = new PinnedBoard();
    s.update(big, { id: 'rhe_b', name: '' }, FEN1);
    const release = s.focusOn(big);
    expect(active().map(r => r.id)).toEqual(['rhe_b']);
    release(); release();
    expect(active().length).toBe(2);
    s.release(b); s.release(big);
    discardPeriodicTasks();
  }));

  it('keine Dauerlast: nach dem Zeitdeckel ruht die Engine bis zum nächsten Zug; Matt am Brett startet nichts', fakeAsync(() => {
    const b = new PinnedBoard();
    s.update(b, { id: 'rhe_a', name: '' }, FEN1);
    runs[0].out.next(line(20));
    tick(PIN_BUDGET_MS);
    expect(active().length).toBe(0);
    expect(b.status()).toBe('done');
    s.update(b, { id: 'rhe_a', name: '' }, MATE);
    expect(b.status()).toBe('done');
    expect(runs.length).toBe(1);
    s.release(b);
    discardPeriodicTasks();
  }));

  it('Gast: eigene Engine rechnet nicht, es geht keine Anfrage hinaus', fakeAsync(() => {
    loggedIn = false;
    const b = new PinnedBoard();
    s.loadEngines();
    s.update(b, { id: 'rhe_a', name: '' }, FEN1);
    expect(b.status()).toBe('login');
    expect(listCalls).toBe(0);
    expect(runs.length).toBe(0);
    s.release(b);
  }));

  it('Engine offline → Hinweis; neu angemeldet mit anderer Kennung → über den Namen weiter; Hintergrund-Engine nie', fakeAsync(() => {
    list = [eng('rhe_a', 'Server', false), eng('rhe_bg')];
    const b = new PinnedBoard(), bg = new PinnedBoard();
    s.update(b, { id: 'rhe_a', name: 'Server' }, FEN1);
    s.update(bg, { id: 'rhe_bg', name: 'rhe_bg' }, FEN1);
    expect(b.status()).toBe('offline');
    expect(bg.status()).toBe('offline');
    list = [eng('rhe_neu', 'Server'), eng('rhe_bg')];
    tick(PIN_RELOAD_MS);
    expect(active().map(r => r.id)).toEqual(['rhe_neu']);
    s.release(b); s.release(bg);
    discardPeriodicTasks();
  }));

  it('Browser-Engine: Worker wird zwischen Brettern weitergereicht und am Ende beendet', fakeAsync(() => {
    loggedIn = false;
    s.browserSlots = 1;
    const state = new BehaviorSubject<AnalysisState>({ fen: '', depth: 0, lines: [], running: false, nodes: 0, nps: 0 });
    const fake = jasmine.createSpyObj<AnalysisEngineService>('engine', ['analyze', 'stop', 'destroy', 'setMultiPv', 'setDepth'], { analysis$: state });
    fake.analyze.and.callFake(fen => { state.next({ fen, depth: 0, lines: [], running: true, nodes: 0, nps: 0 }); return Promise.resolve(); });
    let made = 0;
    s.createWorkerEngine = () => { made++; return fake; };
    const a = new PinnedBoard(), b = new PinnedBoard();
    s.update(a, { id: BROWSER_ENGINE, name: '' }, FEN1);
    s.update(b, { id: BROWSER_ENGINE, name: '' }, FEN2);
    expect(b.status()).toBe('waiting');
    tick(400);
    const l = { multipv: 1, depth: 22, scoreType: 'cp' as const, score: 12, evalText: '+0.12', pvUci: ['e7e5'] };
    state.next({ fen: FEN1, depth: 22, lines: [l], running: false, nodes: 1, nps: 1 });
    tick(400);
    expect(a.status()).toBe('done');
    expect(a.eval()).toEqual({ cp: 12, mate: null });
    expect(b.status()).toBe('running');
    expect(made).toBe(1);
    s.release(a); s.release(b);
    expect(fake.destroy).toHaveBeenCalledTimes(1);
    discardPeriodicTasks();
  }));

  // ── Engine im Link (1.133.0) ────────────────────────────────────────────────────────────────────────────────────────
  const target = { roundId: 'AbCdEfGh', gameId: 'IjKlMnOp', fide: null };

  it('Engine-Link: die Partie rechnet über den Server mit der Engine des Teilenden, ohne die Gerätevorliebe anzufassen', fakeAsync(() => {
    loggedIn = false;
    s.applyShare('TOK');
    http.expectOne('/api/live-boards/engine-shares/TOK').flush({ roundId: 'AbCdEfGh', gameId: 'IjKlMnOp', engineName: 'Lc0', mine: false, engineId: null });
    const pin = s.pinOf(target)!;
    expect(pin).toEqual({ id: 'share:TOK', name: 'Lc0' });
    expect(s.pinOf({ ...target, gameId: 'other123' })).toBeNull();
    expect(localStorage.getItem(LIVE_PINS_KEY)).toBeNull();
    const b = new PinnedBoard();
    s.update(b, pin, FEN1, 3);
    expect(shared.length).toBe(1);
    expect(shared[0]).toEqual(jasmine.objectContaining({ token: 'TOK', fen: FEN1, multiPv: 3 }));
    shared[0].out.next({ time: 1, depth: 9, nodes: 40_000, pvs: [{ cp: 25, moves: ['e7e5'] }] });
    tick(400);
    expect(b.lines()[0].san).toBe('1... e5');
    expect(b.eval()).toEqual({ cp: 25, mate: null });   // Lc0 (nach Knoten): auch flach an den Balken
    expect(b.byNodes()).toBeTrue();                      // Karte zeigt Knoten statt Tiefe (1.133.1)
    expect(b.nodes()).toBe(40_000);
    expect(runs.length).toBe(0);                         // keine eigene Engine, keine Anmeldung nötig
    s.release(b);
    discardPeriodicTasks();
  }));

  it('Engine-Link: belegt → bald wieder fragen; Variante (422) → Hinweis bis zur nächsten Stellung', fakeAsync(() => {
    const b = new PinnedBoard();
    const pin = { id: 'share:TOK', name: 'Lc0' };
    s.update(b, pin, FEN1);
    shared[0].out.error(new HttpErrorResponse({ status: 429 }));
    expect(b.status()).toBe('busy');
    tick(SHARE_RETRY_MS);
    expect(shared.length).toBe(2);
    shared[1].out.error(new HttpErrorResponse({ status: 422 }));
    expect(b.status()).toBe('position');
    tick(60_000);
    expect(shared.length).toBe(2);
    s.update(b, pin, FEN2);
    expect(shared.length).toBe(3);
    s.release(b);
    discardPeriodicTasks();
  }));

  it('Engine-Link: eigene Wahl schlägt den Link, der Link bleibt im Menü; Link-Engine wird nie gemerkt', () => {
    s.applyShare('TOK');
    http.expectOne('/api/live-boards/engine-shares/TOK').flush({ roundId: 'AbCdEfGh', gameId: 'IjKlMnOp', engineName: 'Lc0', mine: false, engineId: null });
    s.setPin(target, { id: BROWSER_ENGINE, name: '' });
    expect(s.pinOf(target)!.id).toBe(BROWSER_ENGINE);
    expect(s.linkOptions()['IjKlMnOp'].id).toBe('share:TOK');
    s.setPin(target, { id: 'share:TOK', name: 'Lc0' });
    expect(s.pinOf(target)!.id).toBe('share:TOK');
    expect(readPins()['g:AbCdEfGh.IjKlMnOp'].id).toBe(BROWSER_ENGINE);   // gemerkt bleibt die eigene
    localStorage.setItem(LIVE_PINS_KEY, JSON.stringify({ x: { id: 'share:TOK', name: 'Lc0' } }));
    expect(readPins()).toEqual({});
  });

  it('Engine-Link: der eigene Link rechnet direkt auf der eigenen Engine', () => {
    s.applyShare('MINE');
    http.expectOne('/api/live-boards/engine-shares/MINE').flush({ roundId: 'AbCdEfGh', gameId: 'IjKlMnOp', engineName: 'Lc0', mine: true, engineId: 'rhe_a' });
    expect(s.pinOf(target)).toEqual({ id: 'rhe_a', name: 'Lc0' });
    let token: string | null = 'x';
    const r = s.shareFor('AbCdEfGh', 'IjKlMnOp', { id: 'rhe_a', name: 'Lc0' });
    expect(r).not.toBe('keep');
    if (r !== 'keep') r.subscribe(t => token = t);
    expect(token).toBe('MINE');   // keine neue Marke
  });

  it('Engine-Link anlegen: eigene externe Engine → einmal anlegen; Browser → keiner; Link wird noch gelesen → Adresse bleibt', () => {
    const got: (string | null)[] = [];
    const r1 = s.shareFor('AbCdEfGh', 'IjKlMnOp', { id: 'rhe_a', name: 'Lc0' });
    if (r1 !== 'keep') r1.subscribe(t => got.push(t));
    const req = http.expectOne('/api/live-boards/engine-shares');
    expect(req.request.body).toEqual({ roundId: 'AbCdEfGh', gameId: 'IjKlMnOp', engineId: 'rhe_a' });
    req.flush({ token: 'NEW', engineName: 'Lc0' });
    const r2 = s.shareFor('AbCdEfGh', 'IjKlMnOp', { id: 'rhe_a', name: 'Lc0' });
    if (r2 !== 'keep') r2.subscribe(t => got.push(t));
    http.expectNone('/api/live-boards/engine-shares');
    const r3 = s.shareFor('AbCdEfGh', 'IjKlMnOp', { id: BROWSER_ENGINE, name: '' });
    if (r3 !== 'keep') r3.subscribe(t => got.push(t));
    expect(got).toEqual(['NEW', 'NEW', null]);
    s.applyShare('PENDING');
    expect(s.shareFor('AbCdEfGh', 'IjKlMnOp', null)).toBe('keep');
    http.expectOne('/api/live-boards/engine-shares/PENDING').flush({}, { status: 404, statusText: 'Not Found' });
    expect(s.shareFor('AbCdEfGh', 'IjKlMnOp', null)).not.toBe('keep');
  });

  it('Engine-Link in die Adresse: setzen und herausnehmen, übrige Parameter bleiben', fakeAsync(() => {
    const router = TestBed.inject(Router);
    void router.navigateByUrl('/x?main=IjKlMnOp');
    tick();
    s.publishShare('TOK');
    tick();
    expect(router.url).toBe('/x?main=IjKlMnOp&engine=TOK');
    s.publishShare(null);
    tick();
    expect(router.url).toBe('/x?main=IjKlMnOp');
  }));
});

describe('live-pins (gemerkte Zuordnung)', () => {
  const pin = { id: 'rhe_a', name: 'Server' };

  it('hängt an der Partie; mit verfolgtem Spieler auch in der nächsten Runde', () => {
    const r1 = { roundId: 'round001', gameId: 'game0001', fide: '14205483' };
    const pins = withPin({}, r1, pin);
    expect(pinFor(pins, { ...r1, fide: null })).toEqual(pin);
    expect(pinFor(pins, { roundId: 'round002', gameId: 'game0002', fide: '14205483' })).toEqual(pin);
    expect(pinFor(pins, { roundId: 'round002', gameId: 'game0002', fide: null })).toBeNull();
    expect(withPin(pins, r1, null)).toEqual({});
  });

  it('hält höchstens die neuesten Einträge und übersteht kaputten Speicher', () => {
    let pins: LivePins = {};
    for (let i = 0; i < LIVE_PINS_MAX + 5; i++) pins = withPin(pins, { roundId: 'r', gameId: 'g' + i, fide: null }, pin);
    expect(Object.keys(pins).length).toBe(LIVE_PINS_MAX);
    expect(pinFor(pins, { roundId: 'r', gameId: 'g0', fide: null })).toBeNull();
    localStorage.setItem(LIVE_PINS_KEY, '{"a":null,"b":{"id":3},"c":');
    expect(readPins()).toEqual({});
    localStorage.setItem(LIVE_PINS_KEY, '{"a":null,"b":{"id":3},"c":{"id":"wasm"}}');
    expect(readPins()).toEqual({ c: { id: 'wasm', name: '' } });
    localStorage.removeItem(LIVE_PINS_KEY);
  });
});
