import { moveTrends } from './move-trend.util';

const stats = (total: number, moves: Record<string, number>) =>
  ({ total, moves: Object.entries(moves).map(([san, games]) => ({ san, games })) }) as any;

describe('moveTrends', () => {
  it('zeigt eine Änderung ab genau drei Prozentpunkten, nach oben wie nach unten', () => {
    const t = moveTrends(stats(10_000, { e4: 1900, d4: 2200, c4: 1901, Nf3: 2199 }), stats(100, { e4: 22, d4: 19, c4: 22, Nf3: 19 }));
    expect([...t.keys()]).toEqual(['e4', 'd4']);
    expect(t.get('e4')).toEqual({ from: 19, to: 22 });
  });

  it('braucht 100 Partien der Stellung im Zeitraum', () => {
    const all = stats(1000, { e4: 100 });
    expect(moveTrends(all, stats(99, { e4: 50 })).size).toBe(0);
    expect(moveTrends(all, stats(100, { e4: 50 })).size).toBe(1);
  });

  it('ein zuletzt nicht mehr gespielter Zug fällt auf 0, ohne Zahlen gibt es keinen Trend', () => {
    expect(moveTrends(stats(1000, { e4: 100 }), stats(200, {})).get('e4')).toEqual({ from: 10, to: 0 });
    expect(moveTrends(null, stats(200, {})).size).toBe(0);
    expect(moveTrends(stats(0, { e4: 0 }), stats(200, { e4: 200 })).size).toBe(0);
    expect(moveTrends(stats(1000, { e4: 100 }), null).size).toBe(0);
  });
});
