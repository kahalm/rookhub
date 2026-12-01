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
  /** Restzeit nach dem Halbzug in Sekunden, wie im PGN notiert (`null` = keine Uhr) — für den PGN-Export (1.080.0). */
  clocks: (number | null)[];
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
  const clocks = Array.from({ length: n }, (_, i) => Number.isFinite(game.clocks![i]) ? game.clocks![i] : null);
  return times.some(t => t) || clocks.some(c => c != null)
    ? { fen: root.fen, ucis: mainline.slice(0, n).map(x => x.uci), times, clocks } : null;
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

/**
 * Notierte Uhren für den PGN-Export (1.080.0): nur entlang der HAUPTLINIE des Baums und nur, solange sie der Partie folgt —
 * Varianten und eigene Züge bekommen keine Uhr, ab der ersten Abweichung endet die Folge.
 */
export function mainlineClocks(root: AnalysisNode | null | undefined, ct: GameClockTimes | null | undefined): Map<AnalysisNode, number> {
  const out = new Map<AnalysisNode, number>();
  if (!root || !ct || root.fen !== ct.fen) return out;
  let node = root.children[0];
  for (let i = 0; i < ct.ucis.length && node?.uci === ct.ucis[i]; i++, node = node.children[0]) {
    const c = ct.clocks[i];
    if (c != null) out.set(node, c);
  }
  return out;
}

/**
 * Zeit je Zug für den PGN-Export (`[%emt]`, 1.082.0): Index = Halbzug der HAUPTLINIE des Baums, Werte der geladenen
 * Partie ({@link GameClockTimes.times}, dieselben wie im Zugbaum) — nur solange die Hauptlinie der Partie folgt, danach
 * `null`. `null` statt Liste, wenn es keine gibt.
 */
export function mainlineMoveTimes(root: AnalysisNode | null | undefined, ct: GameClockTimes | null | undefined): (MoveTime | null)[] | null {
  if (!root || !ct || root.fen !== ct.fen) return null;
  const out: (MoveTime | null)[] = [];
  let node = root.children[0];
  for (let i = 0; i < ct.ucis.length && node?.uci === ct.ucis[i]; i++, node = node.children[0]) out.push(ct.times[i] ?? null);
  return out.some(t => t) ? out : null;
}
