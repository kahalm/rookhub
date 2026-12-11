import { whiteToMove } from './fen-side';

/**
 * FARBSPIEGEL einer Stellung: Brett senkrecht gespiegelt (Reihe 1 ↔ 8) UND Farben getauscht. Danach zieht die andere
 * Seite, Bauern laufen weiter in die richtige Richtung, und jede Eigenschaft der Stellung (Matt, Gewinn, beste Züge)
 * bleibt erhalten — anders als ein reiner Farbtausch, bei dem die Bauern rückwärts liefen.
 *
 * Gebraucht von den Aufgabenblättern („Alle Stellungen: Weiß am Zug“, 1.143.0): Ansicht, Druck und Löseseite zeigen
 * Stellungen mit Schwarz am Zug gespiegelt; gespeichert bleibt das Original.
 *
 * Reine Zeichenketten-Arbeit ohne chess.js: Buch-/Kurs-FENs sind nicht immer legal (Muster-Diagramme ohne König),
 * gespiegelt werden sollen sie trotzdem.
 */

/** Ein Feld spiegeln: Linie bleibt, Reihe r → 9 − r (e2 → e7). Unlesbares bleibt, wie es ist. */
export function mirrorSquare(square: string): string {
  const m = /^([a-h])([1-8])$/.exec(square);
  return m ? m[1] + String(9 - Number(m[2])) : square;
}

/** Einen UCI-Zug spiegeln (e7e8q → e2e1q); die Umwandlungsfigur bleibt klein geschrieben. */
export function mirrorUci(uci: string): string {
  const m = /^([a-h][1-8])([a-h][1-8])([qrbnQRBN]?)$/.exec(uci);
  return m ? mirrorSquare(m[1]) + mirrorSquare(m[2]) + m[3].toLowerCase() : uci;
}

/** Eine Zugfolge (UCI, leerzeichengetrennt) spiegeln. */
export function mirrorUciLine(line: string | null | undefined): string {
  return (line ?? '').split(' ').filter(Boolean).map(mirrorUci).join(' ');
}

const swapCase = (c: string) => (c === c.toUpperCase() ? c.toLowerCase() : c.toUpperCase());

/**
 * FEN spiegeln: Reihen umgekehrt + Groß/klein getauscht, Zugrecht getauscht, Rochaderechte getauscht (KQ ↔ kq, in
 * der üblichen Reihenfolge KQkq), e.p.-Feld gespiegelt (e3 ↔ e6); Halbzug- und Zugzähler bleiben.
 */
export function mirrorFen(fen: string): string {
  const parts = (fen ?? '').trim().split(/\s+/);
  const rows = (parts[0] ?? '').split('/');
  if (rows.length !== 8) return fen;   // keine FEN — unverändert lassen

  const placement = rows.reverse().map(r => [...r].map(swapCase).join('')).join('/');
  const side = (parts[1] ?? 'w').toLowerCase() === 'b' ? 'w' : 'b';
  const castling = parts[2] && parts[2] !== '-'
    ? ['K', 'Q', 'k', 'q'].filter(c => [...parts[2]].map(swapCase).includes(c)).join('') || '-'
    : '-';
  const ep = parts[3] && parts[3] !== '-' ? mirrorSquare(parts[3]) : '-';
  return [placement, side, castling, ep, parts[4] ?? '0', parts[5] ?? '1'].join(' ');
}

/** Was eine Aufgabe zum Anzeigen braucht — Stellung, Sicht des Lösenden und (optional) die Lösung. */
export interface MirrorableTask {
  fen: string;
  orientation: 'white' | 'black';
  solutionMoves?: string;
}

/**
 * „Weiß am Zug“-Ansicht einer Aufgabe: ist der Schalter an und Schwarz am Zug, kommt die gespiegelte Aufgabe zurück
 * (Stellung, Sicht und Lösung gespiegelt), sonst die Aufgabe selbst. Das Original wird nie verändert.
 */
export function whiteToMoveView<T extends MirrorableTask>(task: T, on: boolean): T {
  if (!on || whiteToMove(task.fen)) return task;
  return {
    ...task,
    fen: mirrorFen(task.fen),
    orientation: task.orientation === 'white' ? 'black' : 'white',
    ...(task.solutionMoves !== undefined ? { solutionMoves: mirrorUciLine(task.solutionMoves) } : {}),
  };
}
