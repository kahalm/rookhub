import { BOARD_THEMES } from '../puzzles/board-theme.util';
import { CourseLine } from './course.types';

/** Seite am Zug aus der FEN (zweites Feld) — das Mini-Diagramm einer Kurslinie steht aus ihrer Sicht. */
export function lineOrientation(fen: string): 'white' | 'black' {
  return (fen || '').trim().split(/\s+/)[1] === 'b' ? 'black' : 'white';
}

/** i18n-Schlüssel „Weiß/Schwarz am Zug“ einer Linie (Bildunterschrift und Linkname des Diagramms). */
export function lineSideKey(fen: string): string {
  return lineOrientation(fen) === 'black' ? 'common.blackToMove' : 'common.whiteToMove';
}

/** Brett-Design des Nutzers (`PreferencesService.boardTheme`) als flaches Thema für das statische SVG-Diagramm
 *  (`app-flashcard-board [boardTheme]`): Bild-Designs (Holz, Marmor …) nehmen das nächstliegende flache Thema, Unbekanntes
 *  (z. B. „random“) braun. */
const IMG_TO_FLAT: Record<string, string> = {
  realwood: 'wood', maple: 'wood', leather: 'wood', water: 'blue', marble: 'gray', metal: 'gray',
};
export function flatBoardTheme(themeKey: string | null | undefined): string {
  const key = themeKey ?? '';
  const t = BOARD_THEMES.find(b => b.key === key);
  if (!t) return 'brown';
  return t.img ? (IMG_TO_FLAT[key] ?? 'brown') : key;
}

/** Ziel des Diagramms: Kalkulationsbuch → die Stellung im Kalkulations-Modus, sonst die Linie im Buch-Löser. */
export function lineLink(bookId: number, line: CourseLine, isCalculation: boolean):
    { link: unknown[]; params: Record<string, unknown> | null } {
  return isCalculation
    ? { link: ['/courses', bookId, 'calc'], params: { pos: line.id } }
    : { link: ['/puzzles/book', line.id], params: null };
}
