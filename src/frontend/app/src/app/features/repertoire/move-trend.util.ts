import type { ExplorerPosition } from './repertoire-explorer.service';
import { canonSan } from './repertoire-tree-arrows.util';

/** Startwerte: ab so vielen Partien der Stellung im Zeitraum und so vielen Prozentpunkten Änderung zeigt ein Zug seinen Trend. */
export const TREND_MIN_GAMES = 100;
export const TREND_MIN_POINTS = 3;
/** So lange muss eine Stellung stehen, bevor der Trend gefragt wird: Lichess bremst bei vielen Anfragen. */
export const TREND_DELAY_MS = 600;

/** Anteil des Zugs in Prozent über alle Jahre und im letzten Zeitraum. */
export interface MoveTrend { from: number; to: number; }

/** Züge, die zuletzt deutlich häufiger oder seltener gespielt werden, je `canonSan`. */
export function moveTrends(all: ExplorerPosition | null, recent: ExplorerPosition | null): ReadonlyMap<string, MoveTrend> {
  const trends = new Map<string, MoveTrend>();
  if (!all || !recent || all.total <= 0 || recent.total < TREND_MIN_GAMES) return trends;
  const now = new Map(recent.moves.map(m => [canonSan(m.san), m.games]));
  for (const m of all.moves) {
    const san = canonSan(m.san);
    const from = 100 * m.games / all.total, to = 100 * (now.get(san) ?? 0) / recent.total;
    if (Math.abs(to - from) >= TREND_MIN_POINTS - 1e-9) trends.set(san, { from, to });   // 22 % − 19 % ist gerechnet knapp unter 3
  }
  return trends;
}
