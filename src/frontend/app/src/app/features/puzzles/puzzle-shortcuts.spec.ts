import { BookPuzzleComponent } from './book-puzzle.component';
import { EndlessPuzzleComponent } from './endless-puzzle.component';
import { PuzzleComponent } from './puzzle.component';

/** Die Meldung an die Übersicht der Tasten (#89) hängt nur am Zustand: ohne Aufbau der ganzen Seite. */
describe('Tasten der Puzzle-Seiten', () => {
  const page = <T extends object>(type: { prototype: T }, fields: object): T =>
    Object.defineProperties(Object.create(type.prototype) as T, Object.fromEntries(Object.entries({
      reviewShortcuts: () => ['previous'], comments: { shortcuts: () => [] }, quizCtl: { answered: false }, reviewMode: false,
      restPhase: false, restScored: false, standalone: false, browseInBook: false, ...fields,
    }).map(([k, value]) => [k, { value }])));

  for (const type of [PuzzleComponent, EndlessPuzzleComponent]) {
    it(`${type.name}: erst nach dem Lösen, vorher angekündigt`, () => {
      const solving = page<PuzzleComponent | EndlessPuzzleComponent>(type, { state: 'YOUR_TURN' });
      expect(solving.shortcuts()).toEqual([]);
      expect(solving.laterShortcuts()).toEqual({ when: 'solved', keys: ['previous', 'next'] });
      expect(page<PuzzleComponent | EndlessPuzzleComponent>(type, { state: 'SOLVED' }).shortcuts()).toEqual(['previous']);
    });
  }

  it('Buch-Puzzle: die Leertaste steht auch nach der Quizantwort und im gewerteten Rest dabei', () => {
    const keys = (fields: object) => page(BookPuzzleComponent, fields).shortcuts();
    expect(keys({ state: 'QUIZ' })).toEqual([]);
    expect(keys({ state: 'QUIZ', quizCtl: { answered: true } })).toEqual(['advance']);
    expect(keys({ state: 'YOUR_TURN' })).toEqual([]);
    expect(keys({ state: 'YOUR_TURN', restPhase: true })).toEqual([]);
    expect(keys({ state: 'YOUR_TURN', restPhase: true, restScored: true })).toEqual(['advance']);
    expect(keys({ state: 'SOLVED' })).toEqual(['previous', 'advance']);
    expect(keys({ state: 'SOLVED', standalone: true })).withContext('Tagespuzzle: kein nächstes').toEqual(['previous']);
  });

  it('Buch-Puzzle: Ankündigung ohne Leertaste, wo es kein nächstes gibt', () => {
    const later = (fields: object) => page(BookPuzzleComponent, fields).laterShortcuts();
    expect(later({ state: 'YOUR_TURN' })).toEqual({ when: 'solved', keys: ['previous', 'next', 'advance'] });
    expect(later({ state: 'YOUR_TURN', standalone: true })).toEqual({ when: 'solved', keys: ['previous', 'next'] });
    expect(later({ state: 'QUIZ', standalone: true })).toBeNull();
  });
});
