import { BookQuizController, parseBookQuiz, shuffledOrder, squaresCorrect, afterOptionMove, quizDrawShapes } from './book-quiz';

describe('book-quiz', () => {
  it('parseBookQuiz: choice braucht zwei Antworten und eine richtige, squares gültige Felder', () => {
    expect(parseBookQuiz(null)).toBeNull();
    expect(parseBookQuiz('{x')).toBeNull();
    expect(parseBookQuiz(JSON.stringify({ kind: 'choice', options: [{ text: 'a', correct: true }] }))).toBeNull();
    expect(parseBookQuiz(JSON.stringify({ kind: 'choice', options: [{ text: 'a' }, { text: 'b' }] }))).toBeNull();
    expect(parseBookQuiz(JSON.stringify({ kind: 'choice', options: [{ text: 'a', correct: true }, { text: 'b' }] }))?.kind).toBe('choice');
    expect(parseBookQuiz(JSON.stringify({ kind: 'squares', squares: ['Z9'] }))).toBeNull();
    expect(parseBookQuiz(JSON.stringify({ kind: 'squares', squares: ['D4', 'x'] }))?.squares).toEqual(['d4']);
    expect(parseBookQuiz(JSON.stringify({ kind: 'other' }))).toBeNull();
  });

  it('shuffledOrder ist eine Permutation', () => {
    expect(shuffledOrder(4, () => 0).sort()).toEqual([0, 1, 2, 3]);
    expect(shuffledOrder(0)).toEqual([]);
  });

  it('squaresCorrect: Reihenfolge egal, genau die Lösung', () => {
    const q = parseBookQuiz(JSON.stringify({ kind: 'squares', squares: ['d4', 'd2'] }))!;
    expect(squaresCorrect(q, ['d2', 'd4'])).toBeTrue();
    expect(squaresCorrect(q, ['d2'])).toBeFalse();
    expect(squaresCorrect(q, ['d2', 'd4', 'e4'])).toBeFalse();
  });

  it('afterOptionMove: legaler Zug → neue Stellung, sonst null', () => {
    const start = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    expect(afterOptionMove(start, 'e2e4')?.lastMove).toEqual(['e2', 'e4']);
    expect(afterOptionMove(start, 'e2e5')).toBeNull();
    expect(afterOptionMove(start, null)).toBeNull();
  });

  it('quizDrawShapes: Pfeil und Feld, Standardfarbe grün', () => {
    expect(quizDrawShapes([{ o: 'a3', d: 'e7', b: 'red' }, { o: 'h2' }, { o: 'z9' }])).toEqual([
      { orig: 'a3', dest: 'e7', brush: 'red' } as any, { orig: 'h2', brush: 'green' } as any,
    ]);
  });

  it('Felderfrage im Controller: falsch gewählte rot, Lösung grün', () => {
    const ctl = new BookQuizController();
    ctl.start(parseBookQuiz(JSON.stringify({ kind: 'squares', squares: ['d4'] }))!, 'fen', undefined, false);
    ctl.toggle('e4');
    const a = ctl.check()!;
    expect(a.correct).toBeFalse();
    expect(a.board.shapes).toEqual([{ orig: 'd4', brush: 'green' } as any, { orig: 'e4', brush: 'red' } as any]);
    expect(ctl.check()).toBeNull();
  });
});
