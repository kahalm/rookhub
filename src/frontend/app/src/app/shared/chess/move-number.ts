import { whiteToMove } from './fen-side';

/**
 * Zugnummern für die ANZEIGE, in allen fünf Oberflächen gleich (DESIGN 5.14): ohne Leerzeichen — „1.e4 e5 2.Nf3“, ein
 * schwarzer Zug ohne seinen weißen davor „1…e5“ (ein Zeichen, U+2026). Die SAN bleibt englisch, die Figurenbuchstaben setzt
 * die `SanPipe` bzw. `localizeSan`.
 *
 * NICHT für PGN (Export, Kopieren, Speicherung, Text an API oder Engine): dort gilt der Standard „1. e4“ / „1... e5“.
 * Die Wache `move-number-display.spec.ts` meldet neue Stellen, die „1. e4“ von Hand bauen.
 */
export function moveNumber(no: number | string, white: boolean): string {
  return `${no}${white ? '.' : '…'}`;
}

/** Ein Zug mit Nummer: „12.Nf3“ bzw. „12…Nf6“. */
export function numberedMove(no: number | string, white: boolean, san: string): string {
  return moveNumber(no, white) + san;
}

/** Zugfolge ab Zug `no`: Nummer vor jedem weißen Zug, vor einem schwarzen nur am Anfang. */
export function numberedFrom(no: number, white: boolean, sans: readonly string[]): string {
  const offset = white ? 0 : 1;
  return sans.map((san, i) => {
    const ply = i + offset, whiteMove = ply % 2 === 0;
    return whiteMove || i === 0 ? numberedMove(no + Math.floor(ply / 2), whiteMove, san) : san;
  }).join(' ');
}

/** Zugfolge ab einer Stellung (ohne `fen`: Grundstellung), höchstens `maxPlies` Halbzüge: „14.Nf3 Qb6 15.Qc2“, „14…Qb6 15.Qc2“. */
export function numberedLine(fen: string | null | undefined, sans: readonly string[], maxPlies = sans.length): string {
  const no = Math.max(1, parseInt(fen?.split(/\s+/)[5] ?? '', 10) || 1);
  return numberedFrom(no, whiteToMove(fen), sans.slice(0, maxPlies));
}
