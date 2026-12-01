import { Color, Key } from 'chessground/types';

/**
 * Brett-Geometrie des Löser-Bretts (`PuzzleBoardComponent`): Feld unter einem Zeiger, Lage eines Feldes in Prozent
 * der Brettbreite und die Ziehschwelle des Trainingsmodus. Reine Funktionen ohne Brett-Zustand.
 */

/** Drag-Schwelle im Trainingsmodus = Anteil einer Feldbreite (an Brettgröße skaliert), mind. {@link VIZ_DRAG_MIN_PX}. */
export const VIZ_DRAG_SQUARE_FRACTION = 0.35;
export const VIZ_DRAG_MIN_PX = 6;

/**
 * Hat ein Brett dieser Größe für chessground Maße? chessground rundet den Container auf ganze 8 Gerätepixel ab
 * (render.js updateBounds); darunter ist cg-board 0 × 0 und jede Markierung landet bei `0 / 0 = NaN`.
 */
export function drawableSize(width: number, height: number): boolean {
  const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1;
  return Math.floor((width * dpr) / 8) > 0 && Math.floor((height * dpr) / 8) > 0;
}

/**
 * Brettfeld unter dem Punkt (`clientX`/`clientY`) eines Bretts mit dem Rechteck `rect`. Ohne `clampToBoard` → null
 * außerhalb des Bretts; mit `clampToBoard` → das nächstgelegene Randfeld (Drag-Release knapp daneben).
 */
export function keyAtPoint(rect: DOMRect, clientX: number, clientY: number, orientation: Color,
                           clampToBoard = false): Key | null {
  if (rect.width === 0) return null;
  let x = clientX - rect.left;
  let y = clientY - rect.top;
  if (clampToBoard) {
    x = Math.max(0, Math.min(rect.width, x));
    y = Math.max(0, Math.min(rect.height, y));
  } else if (x < 0 || y < 0 || x > rect.width || y > rect.height) {
    return null;
  }
  let col = Math.floor(x / (rect.width / 8));   // 0..7 von links
  let row = Math.floor(y / (rect.height / 8));  // 0..7 von oben
  col = Math.max(0, Math.min(7, col));
  row = Math.max(0, Math.min(7, row));
  const fileIdx = orientation === 'white' ? col : 7 - col;
  const rankIdx = orientation === 'white' ? 7 - row : row;
  return (String.fromCharCode(97 + fileIdx) + (rankIdx + 1)) as Key;
}

/** Linker Offset (in %) eines Feldes auf dem Brett. */
export function squareLeftPct(key: Key, orientation: Color): number {
  const fileIdx = key.charCodeAt(0) - 97;   // 'a' → 0 ... 'h' → 7
  return (orientation === 'white' ? fileIdx : 7 - fileIdx) * 12.5;
}

/** Oberer Offset (in %) eines Feldes auf dem Brett. */
export function squareTopPct(key: Key, orientation: Color): number {
  const rankIdx = parseInt(key[1], 10) - 1;   // '1' → 0 ... '8' → 7
  return (orientation === 'white' ? 7 - rankIdx : rankIdx) * 12.5;
}

/** Ziehschwelle in px für ein Brett der Breite `boardWidth` (mobil-tauglich, an der Feldgröße skaliert). */
export function vizDragThresholdPx(boardWidth: number): number {
  const square = boardWidth > 0 ? boardWidth / 8 : 80;
  return Math.max(VIZ_DRAG_MIN_PX, square * VIZ_DRAG_SQUARE_FRACTION);
}
