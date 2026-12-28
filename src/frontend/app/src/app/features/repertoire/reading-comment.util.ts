import type { ParsedGame } from '../../shared/pgn-viewer/pgn-parser';
import { CommentPart, CommentSplitter } from '../../shared/reading/reading.util';
import { plyComment } from './repertoire-trainer-line-view.util';
import { buildCommentSegments } from '../puzzles/comment-variation.util';

/** Züge im Kommentar antippbar machen; ohne Zugnummer nur, wenn sie an seiner Stelle gehen („der e5 deckt“ ist kein Zug). */
export const splitLineComment: CommentSplitter = (text, startFen, ucis, after) => buildCommentSegments(text, startFen, ucis, { anchor: after });

/** Zerlegte Kommentare der Linien; dieselbe Stelle liefert dieselben Stücke, damit der angetippte Zug wiederzuerkennen ist. */
export class LineComments {
  private readonly cache = new WeakMap<ParsedGame, Map<number, CommentPart[]>>();

  /** Kommentar zum Halbzug `ply`; leer, wenn es keinen gibt. */
  parts(line: ParsedGame | undefined, ply: number): readonly CommentPart[] {
    if (!line || ply < 0) return [];
    let byPly = this.cache.get(line);
    if (!byPly) this.cache.set(line, byPly = new Map());
    let parts = byPly.get(ply);
    if (!parts) {
      const text = plyComment(line, ply).replace(/\[%[^\]]*\]/g, '').trim();
      parts = text ? splitLineComment(text, line.fens[0], line.moves.map(m => m.from + m.to + (m.promotion ?? '')), ply + 1) : [];
      byPly.set(ply, parts);
    }
    return parts;
  }
}
