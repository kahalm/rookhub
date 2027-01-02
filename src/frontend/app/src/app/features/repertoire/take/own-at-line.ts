import { isWrittenLine } from '../../../shared/own-line-tag';
import { START_FEN, type ParsedGame } from '../../../shared/pgn-viewer/pgn-parser';
import type { OwnMoves } from '../../../shared/reading/own-moves';
import type { OwnNotes } from './own-notes';

const shared = (a: ParsedGame, b: ParsedGame): number => {
  let n = 0;
  while (n < a.moves.length && n < b.moves.length && a.moves[n].from === b.moves[n].from && a.moves[n].to === b.moves[n].to && a.fens[n + 1] === b.fens[n + 1]) n++;
  return n;
};

/**
 * Die Ergänzungen, die bei einer Linie als Varianten stehen: nur bei den Linien, von denen sie am spätesten abzweigen. Sonst stünde
 * eine Ergänzung im zwölften Zug auch bei allen Linien, die schon im dritten anders weitergehen.
 */
export function ownMovesAt(games: readonly ParsedGame[], index: number, notes: OwnNotes): OwnMoves {
  const line = games[index], paths: string[][] = [];
  if (line.fens[0] !== START_FEN) return { paths, notes: new Map() };
  games.forEach((own, i) => {
    if (i === index || !isWrittenLine(own)) return;
    const here = shared(own, line);
    if (!here || own.headers['ChessableColor'] !== line.headers['ChessableColor'] && !!own.headers['ChessableColor'] && !!line.headers['ChessableColor']) return;
    if (games.some((g, j) => j !== i && j !== index && !isWrittenLine(g) && shared(own, g) > here)) return;
    paths.push(own.moves.map(m => m.san));
  });
  return { paths, notes };
}
