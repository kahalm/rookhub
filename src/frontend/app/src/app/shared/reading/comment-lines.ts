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

/** Stellung, in der eine Zugfolge beginnt; `fens` = die Stellungen der Linie. */
export function startOf(line: CommentLine, fens: readonly string[]): string | null {
  for (let i = fens.length - 1; i >= 0; i--) if (sanFrom(fens[i], line[0])) return fens[i];
  return null;
}
