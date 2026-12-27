import type { OpeningTree, TreeFilter } from '@lh/core/league.models';
import type { TrainColor } from '../../../shared/repertoire/repertoire-color.util';
import type { ExplorerPosition } from '../repertoire-explorer.service';

/** Als Gegner hat er die andere Farbe als ich, als Vorbild meine. */
export type PlayerRole = 'opponent' | 'model';

/** Gewählter Spieler des Gesamtbaums („Statistik von …“). */
export interface TreePlayer {
  id: number;
  name: string;
  /** Sonst nur die letzten {@link PLAYER_YEARS} Jahre. */
  allYears: boolean;
  role: PlayerRole;
}

/** So weit zurück zählen seine Partien (wie die Vorgabe der Spielerkarte). */
export const PLAYER_YEARS = 10;

/** Aus dem gespeicherten Stand; Unbrauchbares = kein Spieler, ohne Rolle (ältere Stände) = Gegner. */
export function parsePlayer(saved: unknown): TreePlayer | null {
  const p = (saved as { player?: Partial<TreePlayer> } | null | undefined)?.player;
  return p && Number.isInteger(p.id) && typeof p.name === 'string'
    ? { id: p.id!, name: p.name, allYears: p.allYears === true, role: p.role === 'model' ? 'model' : 'opponent' } : null;
}

/** Brett- und Online-Partien zusammen, online nur gesicherte Konten. */
export function playerFilter(player: TreePlayer): TreeFilter {
  return { source: 'both', speeds: [], years: player.allYears ? null : PLAYER_YEARS, withUnsure: false };
}

/** Mit welcher Farbe seine Partien zählen. */
export function playerColor(mine: TrainColor, role: PlayerRole): 'w' | 's' { return (mine === 'w') === (role === 'model') ? 'w' : 's'; }

/** Ein Spieler mit sehr vielen Partien: gezählt sind nur die jüngsten seines Bestands. */
export interface PlayerLimit { loaded: number; total: number; since: string | null; }

export function playerLimit(tree: OpeningTree): PlayerLimit | null {
  return tree.limited ? { loaded: tree.loaded ?? 0, total: tree.games ?? 0, since: tree.since ?? null } : null;
}

/** Sein Baum in der Form der Explorer-Statistik. Der Server zählt Siege aus SEINER Sicht, hier steht Weiß/Remis/Schwarz.
 *  An der Tiefengrenze kennt er noch die Zahl der Partien, aber keine Züge mehr: ohne Zahl steht dann kein Strich neben jedem Zug. */
export function playerPosition(tree: OpeningTree): ExplorerPosition {
  const white = tree.color === 'w';
  const moves = tree.moves.map(m => {
    const wins = m.w ?? 0, losses = m.l ?? 0;
    return { uci: '', san: m.san, games: m.n, white: white ? wins : losses, draws: m.d ?? 0, black: white ? losses : wins,
      averageRating: null, opening: null, eco: null, lastYear: m.last };
  });
  const sum = (of: 'white' | 'draws' | 'black') => moves.reduce((n, m) => n + m[of], 0);
  return { status: 'ok', retryAfterSeconds: null, source: 'local', database: 'masters', total: tree.tooDeep ? 0 : tree.total, playerColor: tree.color,
    white: sum('white'), draws: sum('draws'), black: sum('black'), opening: null, eco: null, moves };
}
