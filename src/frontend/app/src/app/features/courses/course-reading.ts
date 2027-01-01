import type { DrawShape } from 'chessground/draw';
import { tryLoadFen, applyUci } from '../../shared/chess/puzzle-move.util';
import { CommentPart, CommentSplitter, DraftMove, ReadingArrow, ReadingLine, readingMove } from '../../shared/reading/reading.util';
import { buildCommentSegments } from '../puzzles/comment-variation.util';
import { lineStepAt, splitGluedHeadings } from '../puzzles/line-step.util';
import { parseMoveShapes } from '../puzzles/move-shapes.util';
import type { BookPuzzleDto } from '../puzzles/puzzle.service';

/** Ein Kreis ist ein Pfeil auf sein eigenes Feld. */
const arrowsOf = (shapes: readonly DrawShape[] | undefined): ReadingArrow[] => (shapes ?? []).map(s => ({ from: s.orig, to: s.dest ?? s.orig, brush: s.brush }));

/**
 * Eine Kurslinie als Lesetext: Züge, Kommentare und Zeichnungen je Halbzug. Diagramme, die chess.js ablehnt (Chessable-Muster ohne
 * König), werden nach Koordinaten nachgespielt. Ab einem unspielbaren Zug endet die Linie.
 */
export function courseReading(line: BookPuzzleDto): ReadingLine[] {
  const ucis = (line.moves || '').split(' ').filter(Boolean), chess = tryLoadFen(line.fen), shapes = parseMoveShapes(line.moveShapes);
  // Von Hand eingefügte Stellungen tragen nur den Kommentar der Linie.
  const comment = (ply: number) => line.moveComments?.[ply] ?? '';
  const startFen = chess ? chess.fen() : line.fen, moves: DraftMove[] = [];
  let before = startFen;
  for (const [i, uci] of ucis.entries()) {
    let san = uci, fen: string;
    try {
      if (chess) { san = applyUci(chess, uci).san; fen = chess.fen(); } else fen = lineStepAt(line.fen, ucis, i + 1).fen;
    } catch { break; }
    moves.push({ ...readingMove(san, before, fen, uci.slice(0, 2), uci.slice(2, 4), arrowsOf(shapes[i])), uci, comment: comment(i) });
    before = fen;
  }
  return [{ parent: null, at: 0, startFen, intro: comment(-1) || line.comment || '', introArrows: arrowsOf(shapes[-1]), moves, loose: [] }];
}

/** Kurskommentare: je Absatz antippbare Züge, angeklebte Zwischenüberschriften fett. Vor dem ersten Zug zählt die andere Seite als Drohung. */
export const splitCourseComment: CommentSplitter = (text, startFen, ucis, after) => {
  const out: CommentPart[] = [];
  for (const row of text.split(/\n+/).map(s => s.trim()).filter(Boolean)) {
    for (const piece of splitGluedHeadings(row)) {
      // Eine Überschrift steht schon für sich.
      if (out.length && !out.at(-1)!.heading) out.push({ text: '\n' });
      if (piece.heading) out.push({ text: piece.text, heading: true });
      else out.push(...buildCommentSegments(piece.text, startFen, ucis, { anchor: after, atStart: after === 0 }));
    }
  }
  return out;
};
