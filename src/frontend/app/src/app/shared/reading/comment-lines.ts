import { Chess } from 'chess.js';
import type { CommentPart } from './reading.util';

/** Eine Zugfolge aus einem Kommentar. */
export type CommentLine = readonly CommentPart[];

const position = (fen: string) => fen.split(' ', 3).join(' ');
const turn = (fen: string) => fen.split(' ', 2)[1];
const cache = new WeakMap<readonly CommentPart[], readonly CommentLine[]>();

/** Der Zug `part` aus der Stellung `fen`; `null`, wenn er dort nicht zu seiner Stellung führt. */
export function sanFrom(fen: string, { from, to, fen: after }: CommentPart): string | null {
  if (!from || !to || !after || turn(fen) === turn(after)) return null;
  for (const promotion of ['q', 'n', 'r', 'b']) {
    try {
      const chess = new Chess(fen), move = chess.move({ from, to, promotion });
      if (position(chess.fen()) === position(after)) return move.san;
      if (!move.promotion) return null;
    } catch { return null; }
  }
  return null;
}

/** Die Varianten eines Kommentars: Züge, die aufeinander folgen, gehören zusammen. */
export function commentLines(parts: readonly CommentPart[]): readonly CommentLine[] {
  let lines = cache.get(parts);
  if (!lines) {
    const out: CommentPart[][] = [];
    for (const p of parts) {
      if (!p.move || !p.fen) continue;
      const last = out.at(-1)?.at(-1);
      if (last && sanFrom(last.fen!, p)) out.at(-1)!.push(p); else out.push([p]);
    }
    cache.set(parts, lines = out);
  }
  return lines;
}

/** Züge ab `fen` als Fortsetzung von `before`; `null` = sie gehören nicht zu dieser Stellung. */
export function continued(before: CommentLine, fen: string, sans: readonly string[]): CommentLine | null {
  const added: CommentPart[] = [];
  try {
    const chess = new Chess(fen);
    for (const san of sans) {
      const number = chess.moveNumber(), white = chess.turn() === 'w', m = chess.move(san), first = !before.length && !added.length;
      added.push({ move: white ? `${number}.${m.san}` : first ? `${number}…${m.san}` : m.san, fen: chess.fen(), from: m.from, to: m.to });
    }
  } catch { return null; }
  return added.length ? [...before, ...added] : null;
}
/** Stehen dieselben Züge schon in `line`? Dann der letzte davon. */
export function already(line: CommentLine, moves: CommentLine): CommentPart | null {
  return moves.length <= line.length && moves.every((p, i) => p.fen === line[i].fen) ? line[moves.length - 1] : null;
}

/** Stellung, in der eine Zugfolge beginnt; `fens` = die Stellungen der Linie. */
export function startOf(line: CommentLine, fens: readonly string[]): string | null {
  for (let i = fens.length - 1; i >= 0; i--) if (sanFrom(fens[i], line[0])) return fens[i];
  return null;
}
