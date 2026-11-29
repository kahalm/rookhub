import { DEFAULT_TREE_FILTER, DEFAULT_TREE_YEARS, TREE_SPEEDS, effectiveTreeFilter, normalizeTreeFilter, openingTreeFilter, toggleSpeed } from './tree-filter';
import { withinPeriod } from './player-card.component';

describe('tree-filter', () => {
  it('Tempo-Kürzel wie am Server (LeagueOnlineSync.Speeds)', () => {
    expect(TREE_SPEEDS.map(s => s.key)).toEqual(['bullet', 'blitz', 'rapid', 'classical', 'correspondence']);
  });

  it('normalisiert Gespeichertes und Unsinn', () => {
    expect(normalizeTreeFilter(null)).toEqual(DEFAULT_TREE_FILTER);
    expect(normalizeTreeFilter('x')).toEqual(DEFAULT_TREE_FILTER);
    expect(normalizeTreeFilter({ source: 'both', speeds: ['rapid', 'blitz', 'hyper'], years: 5, withUnsure: true }))
      .toEqual({ source: 'both', speeds: ['blitz', 'rapid'], years: 5, withUnsure: true });
    expect(normalizeTreeFilter({ source: 'alles', speeds: 'blitz', years: 4, withUnsure: 'ja' }))
      .toEqual({ source: 'board', speeds: [], years: DEFAULT_TREE_YEARS, withUnsure: false });   // unbekannter Zeitraum → Vorgabe
    expect(normalizeTreeFilter({ source: 'board', years: null }).years).toBeNull();                 // „alle Jahre" bleibt
    // Gespeichert vor 0.612.0 (onlySure): unsichere bleiben draussen, die neue Vorgabe.
    expect(normalizeTreeFilter({ source: 'both', onlySure: false }).withUnsure).toBeFalse();
  });

  it('Zeitraum (1.051.0): Vorgabe 10 Jahre, jedes Öffnen beginnt dort; Spanne im Zeitraum = gespeicherte Karte genügt', () => {
    expect(DEFAULT_TREE_FILTER.years).toBe(10);
    expect(openingTreeFilter({ source: 'both', speeds: ['blitz'], years: null, withUnsure: true }))
      .toEqual({ source: 'both', speeds: ['blitz'], years: 10, withUnsure: true });
    const now = new Date(2026, 10, 29);
    expect(withinPeriod(['2016', '2026'], 10, now)).toBeTrue();
    expect(withinPeriod(['2015', '2026'], 10, now)).toBeFalse();
    expect(withinPeriod(null, 10, now)).toBeFalse();
  });

  it('wirksame Quelle hängt an den Partienzahlen', () => {
    const both = { ...DEFAULT_TREE_FILTER, source: 'both' as const };
    expect(effectiveTreeFilter(both, 10, 0).source).toBe('board');           // keine Online-Partien
    expect(effectiveTreeFilter(DEFAULT_TREE_FILTER, 0, 5).source).toBe('online');   // keine Brettpartien
    expect(effectiveTreeFilter(both, 0, 5).source).toBe('both');
    expect(effectiveTreeFilter(DEFAULT_TREE_FILTER, 10, 5).source).toBe('board');
  });

  it('Tempo an/ab; alle einzeln = alle', () => {
    expect(toggleSpeed([], 'rapid')).toEqual(['rapid']);
    expect(toggleSpeed(['rapid'], 'blitz')).toEqual(['blitz', 'rapid']);
    expect(toggleSpeed(['blitz', 'rapid'], 'blitz')).toEqual(['rapid']);
    expect(toggleSpeed(['bullet', 'blitz', 'rapid', 'classical'], 'correspondence')).toEqual([]);
  });
});
