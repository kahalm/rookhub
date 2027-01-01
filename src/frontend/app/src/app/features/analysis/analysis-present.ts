import type { DrawShape } from 'chessground/draw';
import { PresentView, movesText, shapeArrows } from '../../shared/present/present-frame';
import { AnalysisNode, pathTo } from './analysis-tree';

type Board = Pick<PresentView, 'fen' | 'flipped' | 'title' | 'move' | 'lastMove' | 'comment' | 'evaluation' | 'lines' | 'depth'>;

/** Was ein Brett mit Analysebaum dem Publikum zeigt: Analysebrett und Analyseraum. */
export function treePresentView(root: AnalysisNode, current: AnalysisNode, board: Board, drawn: readonly DrawShape[], engine: readonly DrawShape[]): PresentView {
  return { ...board, arrows: shapeArrows(drawn), engineArrows: shapeArrows(engine), moves: movesText(root.fen, pathTo(current).map(n => n.san)) };
}
