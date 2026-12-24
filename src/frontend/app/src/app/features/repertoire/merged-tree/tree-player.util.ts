import type { OpeningTree, TreeFilter } from '@lh/core/league.models';
import type { TrainColor } from '../../../shared/repertoire/repertoire-color.util';
import type { ExplorerPosition } from '../repertoire-explorer.service';

/** Gewählter Spieler des Gesamtbaums („Statistik von …“). */
export interface TreePlayer {
  id: number;
  name: string;
  /** Sonst nur die letzten {@link PLAYER_YEARS} Jahre. */
  allYears: boolean;
}

/** So weit zurück zählen seine Partien (wie die Vorgabe der Spielerkarte). */
export const PLAYER_YEARS = 10;

/** Aus dem gespeicherten Stand; Unbrauchbares = kein Spieler. */
export function parsePlayer(saved: unknown): TreePlayer | null {
  const p = (saved as { player?: Partial<TreePlayer> } | null | undefined)?.player;
  return p && Number.isInteger(p.id) && typeof p.name === 'string' ? { id: p.id!, name: p.name, allYears: p.allYears === true } : null;
}

/** Brett- und Online-Partien zusammen, online nur gesicherte Konten. */
export function playerFilter(player: TreePlayer): TreeFilter {
  return { source: 'both', speeds: [], years: player.allYears ? null : PLAYER_YEARS, withUnsure: false };
}

/** Der Spieler sitzt auf der anderen Seite: spiele ich Weiß, zählen seine Partien mit Schwarz. */
export function playerColor(mine: TrainColor): 'w' | 's' { return mine === 'w' ? 's' : 'w'; }

/** Sein Baum in der Form der Explorer-Statistik. Der Server zählt Siege aus SEINER Sicht, hier steht Weiß/Remis/Schwarz. */
export function playerPosition(tree: OpeningTree): ExplorerPosition {
  const white = tree.color === 'w';
  const moves = tree.moves.map(m => {
    const wins = m.w ?? 0, losses = m.l ?? 0;
    return { uci: '', san: m.san, games: m.n, white: white ? wins : losses, draws: m.d ?? 0, black: white ? losses : wins,
      averageRating: null, opening: null, eco: null, lastYear: m.last };
  });
  const sum = (of: 'white' | 'draws' | 'black') => moves.reduce((n, m) => n + m[of], 0);
  return { status: 'ok', retryAfterSeconds: null, source: 'local', database: 'masters', total: tree.total,
    white: sum('white'), draws: sum('draws'), black: sum('black'), opening: null, eco: null, moves };
}
