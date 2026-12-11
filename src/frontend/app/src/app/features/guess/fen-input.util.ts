import { Chess, validateFen } from 'chess.js';

/**
 * Eine eingefügte FEN in die volle Form bringen (1.136.0, FEN-Knopf im Stellungsfilter, `/guess?fen=`): Leerraum
 * zusammenziehen, fehlende Felder hinter Brett und Zugrecht mit „-“, „0“, „1“ auffüllen (viele Quellen kopieren nur
 * die ersten vier Felder). Liefert `null`, wenn chess.js die Stellung nicht annimmt (z. B. falsche Reihenzahl, kein
 * oder zwei Könige, unlesbares Zugrecht).
 */
export function completeFen(input: string | null | undefined): string | null {
  const parts = (input ?? '').trim().split(/\s+/).filter(Boolean);
  if (parts.length < 2 || parts.length > 6) return null;
  const defaults = ['', '', '-', '-', '0', '1'];
  for (let i = parts.length; i < 6; i++) parts.push(defaults[i]);
  const fen = parts.join(' ');
  if (!validateFen(fen).ok) return null;
  try {
    new Chess(fen);
    return fen;
  } catch {
    return null;
  }
}
