import { ReadingCursor } from '../../shared/reading/reading-cursor';
import type { BookPuzzleDto } from '../puzzles/puzzle.service';
import { courseReading, splitCourseComment } from './course-reading';

describe('courseReading', () => {
  const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const line = (over: Partial<BookPuzzleDto>) => ({ id: 1, fen: START, moves: 'e2e4 e7e5', ...over }) as BookPuzzleDto;

  it('Züge, Kommentare und Zeichnungen je Halbzug; Nummern aus der Ausgangsstellung', () => {
    const [l] = courseReading(line({
      fen: 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 23', moves: 'e7e5 g1f3', moveComments: { '-1': 'Einleitung', '1': 'Greift an.' },
      moveShapes: JSON.stringify({ '-1': [{ o: 'e5', b: 'red' }], 1: [{ o: 'f3', d: 'e5', b: 'green' }] }),
    }));
    expect(l.moves.map(m => [m.number, m.white, m.san, m.comment])).toEqual([[23, false, 'e5', ''], [24, true, 'Nf3', 'Greift an.']]);
    expect([l.intro, l.introArrows, l.moves[1].arrows]).toEqual(['Einleitung', [{ from: 'e5', to: 'e5', brush: 'red' }], [{ from: 'f3', to: 'e5', brush: 'green' }]]);
  });

  it('von Hand eingefügte Stellung ohne Züge: der Kommentar der Linie steht vorn', () => {
    expect(courseReading(line({ moves: '', comment: 'Matt in 1' }))[0].intro).toBe('Matt in 1');
  });

  it('Diagramm ohne König: nach Koordinaten nachgespielt, Züge bleiben roh', () => {
    const [l] = courseReading(line({ fen: '8/5pp1/6P1/8/8/8/8/7R w - - 0 1', moves: 'h1h8 g6f7', moveComments: { '-1': 'Pattern: 1.Rh8+ wins.' } }));
    expect(l.moves.map(m => m.san)).toEqual(['h1h8', 'g6f7']);
    expect(l.moves[0].fen).toBe('7R/5pp1/6P1/8/8/8/8/8 b - - 0 1');
    const c = new ReadingCursor();
    c.load([l]);
    expect(() => c.partsAt(splitCourseComment, 0, -1)).not.toThrow();
  });

  it('ein unspielbarer Zug beendet die Linie', () => {
    expect(courseReading(line({ moves: 'e2e4 e7e4 g1f3' }))[0].moves.map(m => m.san)).toEqual(['e4']);
  });

  it('Kommentar: Absätze bleiben, Züge sind antippbar, eine angeklebte Überschrift steht für sich', () => {
    const parts = splitCourseComment('Statt 1.d4 geht auch 1.c4 e5.\n\nMerke dir das.', START, ['e2e4'], 0);
    expect(parts.filter(p => p.move).length).toBe(3);
    expect(parts.map(p => p.text ?? p.move).join('')).toContain('.\nMerke dir das.');
  });
});
