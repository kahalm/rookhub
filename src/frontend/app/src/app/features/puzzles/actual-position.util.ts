import { Chess, Square } from 'chess.js';
import { premove as premoveDests } from 'chessground/premove';
import { read as readFen } from 'chessground/fen';
import { Color, Key } from 'chessground/types';

/** Fragen des Löser-Bretts an die TATSÄCHLICHE Stellung (`actualFen`) — im Trainingsmodus zeigt das Brett eine andere. */

/** Farbe der Figur auf `key`, sonst null. */
export function pieceColorAt(fen: string | undefined, key: Key): Color | null {
  if (!fen) return null;
  try {
    const piece = new Chess(fen).get(key as Square);
    return piece ? (piece.color === 'w' ? 'white' : 'black') : null;
  } catch {
    return null;
  }
}

/** Erreicht die Figur auf `orig` das Feld `dest` als Vorzug (Figuren-Geometrie)? */
export function premoveReaches(fen: string | undefined, orig: Key, dest: Key): boolean {
  if (!fen) return false;
  try {
    return premoveDests(readFen(fen.split(' ')[0]), orig, true).includes(dest);
  } catch {
    return false;
  }
}

/** Bauer auf `orig`, der mit diesem Zug umwandelt? */
export function isPromotionIn(fen: string | undefined, orig: Key, dest: Key): boolean {
  if (!fen || (dest[1] !== '1' && dest[1] !== '8')) return false;
  try {
    return new Chess(fen).get(orig as Square)?.type === 'p';
  } catch {
    return false;
  }
}

/** Ist orig→dest legal? Ohne FEN wird nicht gefiltert. */
export function isLegalIn(fen: string | undefined, orig: Key, dest: Key, promotion: boolean): boolean {
  if (!fen) return true;
  try {
    return new Chess(fen).move({ from: orig as Square, to: dest as Square, promotion: promotion ? 'q' : undefined }) !== null;
  } catch {
    return false;
  }
}
