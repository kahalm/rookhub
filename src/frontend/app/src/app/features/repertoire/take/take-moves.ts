import { Chess } from 'chess.js';
import type { ParsedGame } from '../../../shared/pgn-viewer/pgn-parser';
import type { TrainColor } from '../../../shared/repertoire/repertoire-color.util';
import { MAX_CHOSEN, RepertoireDecisions, chosenMoves, positionKey } from '../decisions/repertoire-decisions';
import { moveKey } from '../repertoire-learned-moves';

/** Ein Repertoire, wie es zum Übernehmen gebraucht wird. */
export interface TakeContent {
  lines: readonly ParsedGame[];
  colorOf: (line: ParsedGame) => TrainColor;
  decisions: RepertoireDecisions;
}

/** Der neue eigene Zug steht neben anderen eigenen. */
export interface TakeFork {
  key: string;
  move: string;
  /** Halbzug des neuen Zugs. */
  ply: number;
  others: readonly { move: string; san: string }[];
  /** Bisherige Entscheidung an der Stellung. */
  choice: string | undefined;
}
export interface Departure {
  /** Erster Halbzug, den das Repertoire nicht kennt; gleich der Länge = alles steht schon da. */
  ply: number;
  fork: TakeFork | null;
}

/** Wo verlassen die Züge das Repertoire? Gefragt wird nur, wenn dort man selbst am Zug ist und es schon einen eigenen Zug gibt. */
export function departure(moves: readonly string[], color: TrainColor, { lines, colorOf, decisions }: TakeContent): Departure {
  const known = new Map<string, Map<string, string>>();
  for (const line of lines) {
    if (colorOf(line) !== color) continue;
    line.moves.forEach((m, ply) => {
      const key = positionKey(line.fens[ply], color), at = known.get(key) ?? new Map<string, string>();
      known.set(key, at);
      if (!at.has(moveKey(line, ply))) at.set(moveKey(line, ply), m.san);
    });
  }
  const chess = new Chess();
  for (let ply = 0; ply < moves.length; ply++) {
    const key = positionKey(chess.fen(), color), at = known.get(key), mine = chess.turn() === color, m = chess.move(moves[ply]);
    const move = m.from + m.to + (m.promotion ?? '');
    if (at?.has(move)) continue;
    const fork = mine && at ? { key, move, ply, others: [...at].map(([other, san]) => ({ move: other, san })), choice: decisions.choices[key] } : null;
    return { ply, fork };
  }
  return { ply: moves.length, fork: null };
}

/** Alternative = nur merken; beide lernen; künftig diesen spielen. */
export type TakeAs = 'alternative' | 'both' | 'play';

/** Was dafür an der Stellung als Entscheidung gilt. Nichts wird gelöscht: nicht gewählte Züge ruhen nur. */
export function choiceFor(as: TakeAs, { move, others, choice }: TakeFork): string {
  if (as === 'play') return move;
  const before = chosenMoves(choice).filter(m => m !== move);
  if (as === 'both') return before.length ? [...before, move].slice(-MAX_CHOSEN).join(' ') : '';
  return (before.length ? before : others.map(o => o.move)).slice(0, MAX_CHOSEN).join(' ');
}
