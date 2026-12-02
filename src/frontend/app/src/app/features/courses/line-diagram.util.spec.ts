import { flatBoardTheme, lineLink, lineOrientation, lineSideKey } from './line-diagram.util';
import { CourseLine } from './course.types';

describe('line-diagram.util', () => {
  it('Ausrichtung = Seite am Zug aus der FEN', () => {
    expect(lineOrientation('8/8/8/8/8/8/8/K6k w - - 0 1')).toBe('white');
    expect(lineOrientation('8/8/8/8/8/8/8/K6k b - - 0 1')).toBe('black');
    expect(lineOrientation('8/8/8/8/8/8/8/K6k')).toBe('white');
    expect(lineOrientation('')).toBe('white');
    expect(lineSideKey('k7/8/8/8/8/8/8/7K b - - 0 1')).toBe('common.blackToMove');
  });

  it('Brett-Design → flaches Thema fürs SVG-Diagramm; Bild-Designs nächstliegend, Unbekanntes braun', () => {
    expect(flatBoardTheme('blue')).toBe('blue');
    expect(flatBoardTheme('realwood')).toBe('wood');
    expect(flatBoardTheme('water')).toBe('blue');
    expect(flatBoardTheme('marble')).toBe('gray');
    expect(flatBoardTheme('random')).toBe('brown');
    expect(flatBoardTheme(undefined)).toBe('brown');
  });

  it('Ziel: Buch-Löser je Linie, im Kalkulationsbuch die Stellung im Kalkulations-Modus', () => {
    const l = { id: 7 } as CourseLine;
    expect(lineLink(452, l, false)).toEqual({ link: ['/puzzles/book', 7], params: null });
    expect(lineLink(452, l, true)).toEqual({ link: ['/courses', 452, 'calc'], params: { pos: 7 } });
  });
});
