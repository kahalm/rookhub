import { Chess } from 'chess.js';
import { ParsedGame, START_FEN, parsePgnTextWithSource } from '../../../shared/pgn-viewer/pgn-parser';

/** Die Linien samt der eben übernommenen; sie gehört wie am Server in die Farbe und hier ins Kapitel der gelesenen. */
export function withTaken(lines: readonly ParsedGame[], from: ParsedGame, moves: readonly string[]): ParsedGame[] {
  const chess = new Chess(START_FEN);
  for (const san of moves) chess.move(san);
  for (const [key, value] of [['Black', from.headers['Black']], ['ChessableColor', from.headers['ChessableColor']]]) if (value) chess.setHeader(key, value);
  chess.setHeader('RookHubOwn', '1');
  return [...lines, ...parsePgnTextWithSource(chess.pgn()).map(p => p.game)];
}
