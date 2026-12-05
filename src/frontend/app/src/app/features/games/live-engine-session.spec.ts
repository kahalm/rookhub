import { BehaviorSubject } from 'rxjs';
import { AnalysisEngineService, AnalysisState } from '../analysis/analysis-engine.service';
import { LIVE_LINES, LiveEngineSession } from './live-engine-session';

/** Eine Engine ohne Worker: merkt sich, was sie rechnen soll, und liefert Zustände auf Zuruf. */
function fakeEngine() {
  const state$ = new BehaviorSubject<AnalysisState>({ fen: '', depth: 0, lines: [], running: false, nodes: 0, nps: 0 });
  const engine = {
    analysis$: state$.asObservable(),
    analyzed: [] as string[],
    multiPv: 0, depth: 0, remote: null as unknown, stopped: 0, destroyed: 0,
    analyze(fen: string) { this.analyzed.push(fen); return Promise.resolve(); },
    setMultiPv(n: number) { this.multiPv = n; },
    setDepth(d: number) { this.depth = d; },
    setRemoteEngine(info: unknown) { this.remote = info; },
    remoteFallback$: new BehaviorSubject<boolean>(false),
    stop() { this.stopped++; },
    destroy() { this.destroyed++; },
  };
  return { engine, state$ };
}

describe('LiveEngineSession', () => {
  const start = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const afterE4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1';
  const afterE4E5 = 'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2';

  function setup() {
    const { engine, state$ } = fakeEngine();
    const session = new LiveEngineSession(() => engine as unknown as AnalysisEngineService, 24);
    return { session, engine, state$ };
  }

  it('rechnet die Stellung der Partie — mit drei Linien und der Tiefe vom Analysebrett', () => {
    const { session, engine } = setup();
    session.sync(-1, start);
    session.sync(-1, start);   // keine Änderung → kein zweiter Auftrag
    expect(engine.analyzed).toEqual([start]);
    expect(engine.multiPv).toBe(LIVE_LINES);
    expect(engine.depth).toBe(24);
  });

  it('zeigt die Linien der gerechneten Stellung in SAN und den besten Zug als blauen Pfeil', () => {
    const { session, state$ } = setup();
    session.sync(-1, start);
    state$.next({ fen: start, depth: 18, running: true, nodes: 1, nps: 1, lines: [
      { multipv: 1, depth: 18, scoreType: 'cp', score: 30, evalText: '+0.30', pvUci: ['e2e4', 'e7e5'] },
      { multipv: 2, depth: 18, scoreType: 'cp', score: -10, evalText: '-0.10', pvUci: ['a2a3'] },
    ] });
    expect(session.depth()).toBe(18);
    expect(session.lines().map(l => l.san)).toEqual(['1. e4 e5', '1. a3']);
    expect(session.lines().map(l => l.positive)).toEqual([true, false]);
    expect(session.arrows()).toEqual([{ from: 'e2', to: 'e4', brush: 'blue' }]);

    // Zeilen einer überholten Stellung zählen nicht.
    state$.next({ fen: afterE4, depth: 30, running: true, nodes: 1, nps: 1, lines: [] });
    expect(session.depth()).toBe(18);
  });

  it('eigene Züge bilden eine Nebenvariante; Zug zurück und zurück zur Partie', () => {
    const { session, engine } = setup();
    session.sync(-1, start);
    session.play({ from: 'e2', to: 'e4', san: 'e4', fen: afterE4 }, start);
    session.play({ from: 'e7', to: 'e5', san: 'e5', fen: afterE4E5 }, start);
    expect(session.fen(start)).toBe(afterE4E5);
    expect(session.variationSan()).toBe('1. e4 e5');
    expect(session.lastMove()).toEqual(['e7', 'e5']);
    expect(engine.analyzed).toEqual([start, afterE4, afterE4E5]);

    session.undo(start);
    expect(session.fen(start)).toBe(afterE4);
    session.reset(start);
    expect(session.variation()).toEqual([]);
    expect(session.fen(start)).toBe(start);
    expect(engine.analyzed[engine.analyzed.length - 1]).toBe(start);
  });

  it('wer in der Partie blättert, verlässt die Nebenvariante', () => {
    const { session, engine } = setup();
    session.sync(-1, start);
    session.play({ from: 'd2', to: 'd4', san: 'd4', fen: 'rnbqkbnr/pppppppp/8/8/3P4/8/PPP1PPPP/RNBQKBNR b KQkq - 0 1' }, start);
    session.sync(0, afterE4);   // die Partie steht jetzt nach 1.e4
    expect(session.variation()).toEqual([]);
    expect(engine.analyzed[engine.analyzed.length - 1]).toBe(afterE4);
  });

  it('externe Engine: rechnet die laufende Stellung neu und nennt ihren Namen; destroy beendet die Engine', () => {
    const { session, engine } = setup();
    session.sync(-1, start);
    session.useRemote({ id: 'eei_x', name: 'Cloud', maxThreads: 8, maxHash: 1024 }, () => { throw new Error('unbenutzt'); });
    expect(session.engineName()).toBe('Cloud');
    expect(engine.analyzed).toEqual([start, start]);
    session.destroy();
    expect(engine.destroyed).toBe(1);
  });

  it('an den Anfang der Variante und wieder ans Ende, ohne Züge zu verlieren', () => {
    const { session } = setup();
    session.sync(-1, start);
    session.play({ from: 'e2', to: 'e4', san: 'e4', fen: afterE4 }, start);
    session.play({ from: 'e7', to: 'e5', san: 'e5', fen: afterE4E5 }, start);
    session.toStart(start);
    expect(session.fen(start)).toBe(start);
    expect(session.canRedo()).toBeTrue();
    session.toEnd(start);
    expect(session.fen(start)).toBe(afterE4E5);
    expect(session.canRedo()).toBeFalse();
  });

  it('← nimmt zurück, → holt wieder vor; ein neuer Zug nach ← ersetzt, was dahinter lag', () => {
    const { session } = setup();
    session.sync(-1, start);
    session.play({ from: 'e2', to: 'e4', san: 'e4', fen: afterE4 }, start);
    session.play({ from: 'e7', to: 'e5', san: 'e5', fen: afterE4E5 }, start);
    session.undo(start);
    expect(session.fen(start)).toBe(afterE4);
    expect(session.canRedo()).toBeTrue();
    session.redo(start);
    expect(session.fen(start)).toBe(afterE4E5);
    expect(session.canRedo()).toBeFalse();

    session.undo(start);
    session.play({ from: 'c7', to: 'c5', san: 'c5', fen: 'nach c5' }, start);
    expect(session.variationSan()).toBe('1. e4 c5');
    expect(session.canRedo()).toBeFalse();
  });

  // 0.681.0: Knoten fuer Lc0, Wechsel zurueck zum Browser, und ein ehrlicher Rueckfall.
  it('Lc0: Knoten werden uebernommen und nur fuer Lc0 als solches erkannt', () => {
    const { session, state$ } = setup();
    session.sync(-1, start);
    session.useRemote({ id: 'rhe_lc0', name: 'RookHub Spark Lc0', maxThreads: 2, maxHash: 1 }, () => null as never);
    expect(session.isLc0()).toBeTrue();
    expect(session.engineId()).toBe('rhe_lc0');
    state$.next({ fen: start, depth: 12, lines: [], running: true, nodes: 48213, nps: 0 });
    expect(session.nodes()).toBe(48213);

    session.useRemote({ id: 'rhe_sf', name: 'RookHub Gross', maxThreads: 16, maxHash: 1 }, () => null as never);
    expect(session.isLc0()).toBeFalse();
  });

  it('useBrowser: externe Engine weg, Name und Kennung leer, die Stellung rechnet neu', () => {
    const { session, engine } = setup();
    session.sync(-1, start);
    session.useRemote({ id: 'rhe_lc0', name: 'RookHub Spark Lc0', maxThreads: 2, maxHash: 1 }, () => null as never);
    const before = engine.analyzed.length;
    session.useBrowser();
    expect(engine.remote).toBeNull();
    expect(session.engineName()).toBeNull();
    expect(session.engineId()).toBeNull();
    expect(engine.analyzed.length).toBe(before + 1);
  });

  it('Rueckfall: antwortet die externe Engine nicht, gilt sie nicht mehr als Lc0', () => {
    const { session, engine } = setup();
    session.useRemote({ id: 'rhe_lc0', name: 'RookHub Spark Lc0', maxThreads: 2, maxHash: 1 }, () => null as never);
    expect(session.fallback()).toBeFalse();
    (engine.remoteFallback$ as BehaviorSubject<boolean>).next(true);
    expect(session.fallback()).toBeTrue();
    expect(session.isLc0()).toBeFalse();
  });

  // Live-Bretter im Vollbild (1.036.0): Engine an/aus ohne die Nebenvariante zu verlieren, Linienzahl wählbar, Bewertung für den Balken.
  it('angehalten rechnet nichts, die Nebenvariante bleibt; Fortsetzen rechnet die Stellung auf dem Brett', () => {
    const { session, engine, state$ } = setup();
    session.setPaused(true);
    expect(engine.stopped).toBe(1);
    session.sync(-1, start);
    session.play({ from: 'e2', to: 'e4', san: 'e4', fen: afterE4 }, start);
    expect(engine.analyzed).toEqual([]);
    expect(session.variationSan()).toBe('1. e4');
    expect(session.fen(start)).toBe(afterE4);
    session.setPaused(false);
    expect(engine.analyzed).toEqual([afterE4]);
    state$.next({ fen: afterE4, depth: 12, running: true, nodes: 1, nps: 1, lines: [
      { multipv: 1, depth: 12, scoreType: 'mate', score: -3, evalText: '#-3', pvUci: ['e7e5'] }] });
    expect(session.topEval()).toEqual({ cp: null, mate: -3 });
    session.setPaused(true);
    expect(session.lines()).toEqual([]);
    expect(session.topEval()).toBeNull();
  });

  it('Linienzahl umstellen: MultiPV neu und dieselbe Stellung noch einmal, Grenzen 1–5', () => {
    const { session, engine } = setup();
    session.sync(-1, start);
    session.setLineCount(5);
    expect(engine.multiPv).toBe(5);
    expect(session.lineSlots()).toBe(5);
    expect(engine.analyzed).toEqual([start, start]);
    session.setLineCount(9);
    expect(session.lineSlots()).toBe(5);
    expect(engine.analyzed.length).toBe(2);   // keine Änderung → kein neuer Auftrag
    session.setLineCount(0);
    expect(session.lineSlots()).toBe(1);
  });

  // 1.107.0 (Wunsch 2026-12-05): angeklickte Engine-Linie
  describe('Engine-Linie', () => {
    const e4 = { san: 'e4', uci: 'e2e4', fen: afterE4, from: 'e2', to: 'e4' };
    const e5 = { san: 'e5', uci: 'e7e5', fen: afterE4E5, from: 'e7', to: 'e5' };

    it('load mit Quelle „engine": Kennung + Zeiger für die Markierung, goTo springt, reset vergisst die Quelle', () => {
      const { session, engine } = setup();
      session.sync(-1, start);
      session.load(start, [e4, e5], 1, { source: 'engine' });
      expect(session.source()).toBe('engine');
      expect(session.activeLine()).toEqual({ key: 'e2e4 e7e5', at: 1 });
      expect(session.fen(start)).toBe(afterE4);
      expect(session.allMoves().length).toBe(2);
      session.goTo(2, start);
      expect(session.fen(start)).toBe(afterE4E5);
      expect(engine.analyzed[engine.analyzed.length - 1]).toBe(afterE4E5);
      session.reset(start);
      expect(session.source()).toBe('own');
      expect(session.activeLine()).toBeNull();
    });

    it('den nächsten Zug der Linie selbst gezogen = weiter (Linie bleibt); ein anderer Zug macht sie zur eigenen Variante', () => {
      const { session } = setup();
      session.sync(-1, start);
      session.load(start, [e4, e5], 1, { source: 'engine' });
      session.play({ from: 'e7', to: 'e5', san: 'e5', fen: afterE4E5 }, start);
      expect(session.source()).toBe('engine');
      expect(session.activeLine()).toEqual({ key: 'e2e4 e7e5', at: 2 });
      session.undo(start);
      session.play({ from: 'c7', to: 'c5', san: 'c5', fen: 'nach c5' }, start);
      expect(session.source()).toBe('own');
      expect(session.variationSan()).toBe('1. e4 c5');
    });

    it('extend hängt eine Linie an die Stellung auf dem Brett; Abzweig vor dem Partiezug bleibt erhalten', () => {
      const { session } = setup();
      session.sync(-1, start);
      session.extend(start, [e4], 1);
      expect(session.variation().map(m => m.uci)).toEqual(['e2e4']);
      session.extend(start, [e5], 1);
      expect(session.activeLine()).toEqual({ key: 'e2e4 e7e5', at: 2 });

      session.load(start, [e4], 1, { source: 'engine', branchBack: 1 });
      session.extend(start, [e5], 1);
      expect(session.branchBack()).toBe(1);
      session.sync(0, afterE4);   // in der Partie geblättert
      expect(session.branchBack()).toBe(0);
      expect(session.source()).toBe('own');
    });
  });
});
