import { HttpErrorResponse } from '@angular/common/http';
import { TestBed, discardPeriodicTasks, fakeAsync, tick } from '@angular/core/testing';
import { BehaviorSubject, Subject, of } from 'rxjs';
import { AuthService } from '@rh/core/auth.service';
import { AnalysisEngineService, AnalysisState } from '@rh/features/analysis/analysis-engine.service';
import { EngineAnalyseLine, EngineAnalyseWork, ExternalEngineInfo, ExternalEngineService } from '@rh/features/analysis/external-engine.service';
import { LiveBoardEnginesService, PIN_BUDGET_MS, PIN_RELOAD_MS, PIN_RETRY_MS, PIN_SLICE_MS, PinnedBoard } from './live-board-engines.service';
import { BROWSER_ENGINE, LIVE_PINS_KEY, LIVE_PINS_MAX, LivePins, pinFor, readPins, withPin } from './live-pins';

const FEN1 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
const FEN2 = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';
const MATE = 'rnb1kbnr/pppp1ppp/8/4p3/6Pq/5P2/PPPPP2P/RNBQKBNR w KQkq - 1 3';
const eng = (id: string, name = id, online = true): ExternalEngineInfo => ({ id, name, maxThreads: 4, maxHash: 256, source: 'rookhub', online });
const line = (depth: number, cp = 30, moves = ['e7e5']): EngineAnalyseLine => ({ time: 100, depth, nodes: depth * 1000, pvs: [{ depth, cp, moves }] });

interface Run { id: string; work: EngineAnalyseWork; out: Subject<EngineAnalyseLine>; }

describe('LiveBoardEnginesService (feste Engine je Brett)', () => {
  let runs: Run[];
  let list: ExternalEngineInfo[];
  let loggedIn: boolean;
  let listCalls: number;
  let hidden: boolean;
  let s: LiveBoardEnginesService;
  const active = () => runs.filter(r => r.out.observed);

  beforeEach(() => {
    localStorage.removeItem(LIVE_PINS_KEY);
    runs = []; listCalls = 0; loggedIn = true; hidden = false;
    list = [eng('rhe_a', 'Server'), eng('rhe_b'), eng('rhe_c'), eng('rhe_d'), eng('rhe_bg')];
    TestBed.configureTestingModule({ providers: [
      { provide: AuthService, useValue: { get isLoggedIn() { return loggedIn; } } },
      { provide: ExternalEngineService, useValue: {
        listEngines: () => { listCalls++; return of({ hasCredentials: false, tokenInvalid: false, engines: list, backgroundEngineIds: ['rhe_bg'] }); },
        analyse: (id: string, work: EngineAnalyseWork) => { const out = new Subject<EngineAnalyseLine>(); runs.push({ id, work, out }); return out; },
      } },
    ] });
    s = TestBed.inject(LiveBoardEnginesService);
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
