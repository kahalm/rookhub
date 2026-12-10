import { AnalysisSettings, ANALYSIS_ENGINE_ON_KEY, ANALYSIS_LINES_KEY, ANALYSIS_DEPTH_KEY, ANALYSIS_NODES_KEY, ANALYSIS_PROVIDER_KEY, DEFAULT_NODES, NODE_OPTIONS } from './analysis-settings';

describe('AnalysisSettings', () => {
  const KEYS = [ANALYSIS_LINES_KEY, ANALYSIS_ENGINE_ON_KEY, ANALYSIS_DEPTH_KEY, ANALYSIS_PROVIDER_KEY, ANALYSIS_NODES_KEY];
  beforeEach(() => KEYS.forEach(k => localStorage.removeItem(k)));
  afterEach(() => KEYS.forEach(k => localStorage.removeItem(k)));
  const DEF = { linesCount: 3, engineOn: true, depthSetting: 22 };

  it('liest gültige Werte, behält sonst die Vorgabe', () => {
    const s = new AnalysisSettings();
    expect(s.load(DEF)).toEqual(DEF);
    s.saveLines(5); s.saveEngineOn(false); s.saveDepth(40); s.saveProvider('eei_a');
    expect(s.load(DEF)).toEqual({ linesCount: 5, engineOn: false, depthSetting: 40 });
    expect(s.loadProvider()).toBe('eei_a');
    localStorage.setItem(ANALYSIS_DEPTH_KEY, '41');
    localStorage.setItem(ANALYSIS_LINES_KEY, 'x');
    expect(s.load(DEF)).toEqual({ linesCount: 3, engineOn: false, depthSetting: 22 });
  });

  it('Knotenziel je Engine (Lc0, 1.134.0): gemerkt je Kennung, ungültig → Vorgabe 500.000', () => {
    const s = new AnalysisSettings();
    expect(s.loadNodes('rhe_lc0')).toBe(DEFAULT_NODES);
    s.saveNodes('rhe_lc0', 2_000_000);
    s.saveNodes('rhe_other', 100_000);
    expect(s.loadNodes('rhe_lc0')).toBe(2_000_000);
    expect(s.loadNodes('rhe_other')).toBe(100_000);
    s.saveNodes('rhe_lc0', 123);                                   // keine Stufe → nicht gespeichert
    expect(s.loadNodes('rhe_lc0')).toBe(2_000_000);
    localStorage.setItem(ANALYSIS_NODES_KEY, '{"rhe_lc0": 777}');
    expect(s.loadNodes('rhe_lc0')).toBe(DEFAULT_NODES);
    localStorage.setItem(ANALYSIS_NODES_KEY, 'kaputt');
    expect(s.loadNodes('rhe_lc0')).toBe(DEFAULT_NODES);
  });

  it('Knotenstufen: literal, höchste = Server-Deckel EngineStreamProxy.MaxLiveNodes', () => {
    expect(NODE_OPTIONS).toEqual([50_000, 100_000, 250_000, 500_000, 1_000_000, 2_000_000, 5_000_000, 10_000_000]);
    expect(DEFAULT_NODES).toBe(500_000);
  });
});
