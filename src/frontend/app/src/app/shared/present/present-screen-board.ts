import { defaults } from 'chessground/state';
import { BoardArrow } from '../pgn-viewer/chess-board.component';
import { PresentArrow } from './present-frame';

const BRUSHES = defaults().drawable.brushes as Record<string, unknown>;

/** Pfeile eines Bildes fürs Brett. Farben, die das Brett nicht kennt (Teilnehmer eines Raums), werden grün. */
export function boardArrows(arrows: readonly PresentArrow[] | undefined): BoardArrow[] {
  return (arrows ?? []).map(a => ({ from: a.from, to: a.to, brush: a.color && Object.hasOwn(BRUSHES, a.color) ? a.color : 'green' }));
}

export function moveSquares(uci: string | undefined): [string, string] | undefined {
  return uci ? [uci.slice(0, 2), uci.slice(2, 4)] : undefined;
}
