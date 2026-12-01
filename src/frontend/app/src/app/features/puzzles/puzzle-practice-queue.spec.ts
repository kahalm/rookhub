import { PracticeQueue, parsePracticeQueue, stashPracticePuzzles, stashedPracticePuzzle } from './puzzle-practice-queue';

describe('PracticeQueue („Fehler nachspielen“)', () => {
  it('geht die Ids in Reihenfolge durch und zählt den ersten Ausgang', () => {
    const q = new PracticeQueue([5, 6, 7]);
    expect(q.currentId).toBe(5);
    expect(q.position).toBe(1);
    q.record(5, true);
    q.record(5, false);            // zweiter Ausgang zählt nicht
    expect(q.advance()).toBe(6);
    q.record(6, false);
    q.record(6, true);             // erst Fehlzug, dann gelöst → bleibt ein Fehler
    expect(q.advance()).toBe(7);
    expect(q.position).toBe(3);
    q.record(7, true);
    expect(q.advance()).toBeNull();
    expect(q.done).toBeTrue();
    expect(q.solvedCount).toBe(2);
    expect(q.failedIds).toEqual([6]);
  });

  it('nicht bearbeitete Puzzles und fremde Ids: nicht gelöst bzw. ignoriert', () => {
    const q = new PracticeQueue([1, 2]);
    q.record(99, true);
    expect(q.failedIds).toEqual([1, 2]);
    expect(q.solvedCount).toBe(0);
  });

  it('parsePracticeQueue: nur positive ganze Zahlen, ohne Doppelte', () => {
    expect(parsePracticeQueue('3, 1,x,-2,3,0,1.5,8')).toEqual([3, 1, 8]);
    expect(parsePracticeQueue(null)).toEqual([]);
  });

  it('abgelegte Puzzles werden je Id wiedergefunden', () => {
    stashPracticePuzzles([{ id: 4, fen: 'f', moves: 'e2e4', rating: 1000 } as any]);
    expect(stashedPracticePuzzle(4)!.moves).toBe('e2e4');
    expect(stashedPracticePuzzle(5)).toBeNull();
    sessionStorage.removeItem('rookhub_practice_puzzles');
    expect(stashedPracticePuzzle(4)).toBeNull();
  });
});
