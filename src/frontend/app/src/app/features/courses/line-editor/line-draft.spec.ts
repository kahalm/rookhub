import {
  START_FEN, destsOf, emptyDraft, forSaving, isSolverMove, moveNumber, needsSolution, playAt, positionsOf, startAt, toggleAlt, toggleShape, truncate,
  uciFrom, withComment, withShapes,
} from './line-draft';

describe('line-draft (Linien-Editor)', () => {
  const line = (...moves: string[]) => ({ ...emptyDraft(), moves });

  it('rechnet Stellungen und Züge, auch auf einem Diagramm ohne Könige', () => {
    expect(positionsOf(line('e2e4', 'e7e5', 'g1f3')).map(p => p.san)).toEqual(['', 'e4', 'e5', 'Nf3']);
    const part = positionsOf({ fen: '8/8/8/3N4/8/8/8/8 w - - 0 1', moves: ['d5f6'] });
    expect(part.length).toBe(2);
    expect(destsOf('8/8/8/3N4/8/8/8/8 w - - 0 1').size).toBe(0);   // dort nichts Neues ziehen
    expect(destsOf(START_FEN).get('g1')?.sort()).toEqual(['f3', 'h3']);
    expect(uciFrom('8/P7/8/8/8/8/8/k1K5 w - - 0 1', 'a7', 'a8', 'n')).toBe('a7a8n');
    expect(uciFrom(START_FEN, 'e2', 'e5')).toBeNull();
  });

  it('Löserzüge: nach dem Start jeder zweite', () => {
    const d = { ...line('e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1c4'), startPly: 1 };
    expect([0, 1, 2, 3, 4, 5].map(i => isSolverMove(d, i))).toEqual([false, false, true, false, true, false]);
    expect(isSolverMove({ ...d, startPly: -1 }, 0)).toBeTrue();
    expect(isSolverMove({ ...d, isInfoOnly: true }, 2)).toBeFalse();
  });

  it('erst den Start setzen, dann die Lösung spielen: der Start bleibt stehen, bis dahin fehlt ein Zug', () => {
    let d = startAt(line('e2e4', 'e7e5'), 2);
    expect(d.startPly).toBe(1);
    expect(needsSolution(d)).toBeTrue();
    d = playAt(d, 2, 'g1f3');
    expect(d.startPly).toBe(1);
    expect(needsSolution(d)).toBeFalse();
    expect(needsSolution(line())).toBeFalse();   // ohne Züge ist es eine Erklärlinie
  });

  it('Kürzen nimmt Kommentare, Pfeile und Alternativen der gestrichenen Züge mit, die davor bleiben', () => {
    let d = line('e2e4', 'e7e5', 'g1f3', 'b8c6');
    d = withComment(withComment(withComment(d, -1, 'Anfang'), 1, 'bleibt'), 2, 'weg');
    d = toggleAlt(withShapes(d, 3, [{ o: 'e4', b: 'red' }]), 2, 'f1c4');
    const cut = truncate({ ...d, startPly: 1 }, 2);
    expect(cut.moves).toEqual(['e2e4', 'e7e5']);
    expect(cut.comments).toEqual({ [-1]: 'Anfang', 1: 'bleibt' });
    expect(cut.shapes).toEqual({});
    expect(cut.altMoves).toEqual({});
    expect(withComment(cut, 1, '  ').comments).toEqual({ [-1]: 'Anfang' });
  });

  it('Pfeile: dasselbe zweimal nimmt weg, andere Farbe färbt um', () => {
    const red = { o: 'e2', d: 'e4', b: 'red' };
    const one = toggleShape([], red);
    expect(toggleShape(one, { ...red, b: 'blue' })).toEqual([{ ...red, b: 'blue' }]);
    expect(toggleShape(one, red)).toEqual([]);
    expect(toggleShape(one, { o: 'e2', d: null, b: 'red' }).length).toBe(2);   // Feld ist kein Pfeil
  });

  it('speichert Alternativen nur an Zügen, die der Löser macht', () => {
    const d = { ...line('e2e4', 'e7e5', 'g1f3', 'b8c6'), startPly: 1, altMoves: { 1: ['c7c5'], 2: ['f1c4'] } };
    expect(forSaving(d).altMoves).toEqual({ 2: ['f1c4'] });
    expect(forSaving({ ...d, isInfoOnly: true })).toEqual(jasmine.objectContaining({ altMoves: {}, startPly: -1 }));
  });

  it('Zugnummern, auch mit Schwarz am Anfang', () => {
    expect([0, 1, 2].map(i => moveNumber(START_FEN, i))).toEqual(['1.', '', '2.']);
    const black = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 7';
    expect([0, 1, 2].map(i => moveNumber(black, i))).toEqual(['7…', '8.', '']);
    expect(moveNumber(START_FEN, 1, true)).toBe('1…');
  });
});
