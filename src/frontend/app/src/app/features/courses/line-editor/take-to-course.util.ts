import { parsePgnText } from '../../../shared/pgn-viewer/pgn-parser';
import { parseCalCsl } from '../../../shared/pgn-viewer/pgn-shapes';
import { AnalysisNode, lineThrough, pathTo, rootOf } from '../../analysis/analysis-tree';
import { CourseLineContent } from '../course.types';
import { emptyDraft, fromDrawShapes, withComment, withShapes } from './line-draft';

/** Mehr Halbzüge nimmt der Server je Linie nicht an (`PgnImportService.MaxMainlinePlies`). */
const MAX_PLIES = 1000;

/** Kommentar mit `[%cal]`/`[%csl]` auf Text und Pfeile verteilen, andere Marken weglassen. */
function annotate(d: CourseLineContent, key: number, comment: string | undefined): CourseLineContent {
  if (!comment) return d;
  const shapes = fromDrawShapes(parseCalCsl(comment));
  const text = comment.replace(/\[%\w+[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim();
  const out = text ? withComment(d, key, text) : d;
  return shapes.length ? withShapes(out, key, shapes) : out;
}

/** Aufgabe ab der gezeigten Stellung; steht man am Ende, ab dem ersten Zug. */
const startFrom = (ply: number, moves: number): number => (ply > 0 && ply < moves ? ply - 1 : -1);

/** Die Linie durch die gezeigte Stellung des Analysebretts (der Weg dorthin und seine Fortsetzung). */
export function draftFromNode(node: AnalysisNode): CourseLineContent | null {
  const root = rootOf(node), line = lineThrough(node).slice(0, MAX_PLIES), ply = pathTo(node).length;
  if (!line.length) return null;
  let d = { ...emptyDraft(), fen: root.fen, moves: line.map(n => n.uci), startPly: startFrom(ply, line.length) };
  d = annotate(d, -1, root.comment);
  line.forEach((n, i) => { d = annotate(d, i, n.comment); });
  return d;
}

/** Hauptlinie eines PGN; `ply` = gezeigte Stellung (Zahl der gespielten Halbzüge). */
export function draftFromPgn(pgn: string, ply = 0, title: string | null = null): CourseLineContent | null {
  const game = parsePgnText(pgn, { unbounded: true })[0];
  if (!game?.moves.length) return null;
  const moves = game.moves.slice(0, MAX_PLIES).map(m => m.from + m.to + (m.promotion ?? ''));
  let d = { ...emptyDraft(), title, fen: game.fens[0], moves, startPly: startFrom(ply, moves.length) };
  for (let i = -1; i < moves.length; i++) {
    d = annotate(d, i, game.comments[i]);
    const shapes = fromDrawShapes(game.shapes?.[i] ?? []);
    if (shapes.length) d = withShapes(d, i, shapes);
  }
  return d;
}
