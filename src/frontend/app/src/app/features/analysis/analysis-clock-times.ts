import { parsePgnText } from '../../shared/pgn-viewer/pgn-parser';
import { MoveTime, moveTimes, pliesFrom } from '../../shared/pgn-viewer/move-time.util';
import { AnalysisNode } from './analysis-tree';

/**
 * Zeit je Zug der geladenen Partie im Analysebrett (1.078.0): dieselbe Rechnung wie in der Zugliste der Partieseite
 * ({@link moveTimes}), gebunden an die UCI-Folge der Hauptlinie — der Baum wird nach dem Laden ersetzt (eigener
 * Linien-Baum vom Server, Verlauf), die Zeiten gehören deshalb zur ZUGFOLGE ab der Ausgangsstellung, nicht zu Knoten.
 */
export interface GameClockTimes {
  /** Ausgangsstellung der Partie. */
  fen: string;
  /** Hauptlinie als UCI, Index wie {@link times}. */
  ucis: string[];
  times: (MoveTime | null)[];
}

/** Aus dem PGN (Uhren `[%clk]`, Kopf `TimeControl`) und der gelesenen Hauptlinie; `null` ohne Uhren. */
export function gameClockTimes(pgn: string, root: AnalysisNode, mainline: AnalysisNode[]): GameClockTimes | null {
  const game = parsePgnText(pgn)[0];
  if (!game?.clocks || !Object.keys(game.clocks).length) return null;
  // nur soweit beide Leser dieselben Züge sehen
  let n = 0;
  while (n < mainline.length && n < game.moves.length && game.moves[n].san === mainline[n].san) n++;
  if (!n) return null;
  const times = moveTimes(pliesFrom(root.fen, n), game.clocks, game.headers['TimeControl']);
  return times.some(t => t) ? { fen: root.fen, ucis: mainline.slice(0, n).map(x => x.uci), times } : null;
}

/** Die Zeiten an die Knoten eines (auch neu aufgebauten) Baums hängen: Zug für Zug entlang der Partie-Folge. */
export function clockTimesByNode(root: AnalysisNode | null | undefined, ct: GameClockTimes | null | undefined): Map<AnalysisNode, MoveTime> {
  const out = new Map<AnalysisNode, MoveTime>();
  if (!root || !ct || root.fen !== ct.fen) return out;
  let node: AnalysisNode | undefined = root;
  for (let i = 0; i < ct.ucis.length && node; i++) {
    node = node.children.find(c => c.uci === ct.ucis[i]);
    const t = ct.times[i];
    if (node && t) out.set(node, t);
  }
  return out;
}
