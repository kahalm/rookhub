import { activeAt, clickableLine, lineKey, numberedMoves } from './engine-line.util';

describe('engine-line.util (klickbare Engine-Linien, 1.107.0)', () => {
  const start = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  const afterE4 = 'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1';

  it('zerlegt eine Linie mit Zugnummern in Züge und Leerraum — jeder Zug kennt seinen Platz', () => {
    const l = clickableLine(start, '1. e4 e5 2. Nf3 Nc6');
    expect(l.moves.map(m => m.uci)).toEqual(['e2e4', 'e7e5', 'g1f3', 'b8c6']);
    expect(l.parts).toEqual([
      { text: '1. e4', at: 1 }, { text: ' ' }, { text: 'e5', at: 2 }, { text: ' ' }, { text: '2. Nf3', at: 3 }, { text: ' ' },
      { text: 'Nc6', at: 4 },
    ]);
    expect(l.key).toBe('e2e4 e7e5 g1f3 b8c6');
  });

  it('beginnt mit Schwarz („1... e5") und rochiert', () => {
    const l = clickableLine(afterE4, '1... e5 2. Nf3 Nc6 3. Bc4 Bc5 4. O-O');
    expect(l.moves.length).toBe(6);
    expect(l.parts[0]).toEqual({ text: '1... e5', at: 1 });
    expect(l.moves[5].uci).toBe('e1g1');
  });

  it('was nicht passt, bleibt Text — eine falsche Stellung macht nichts klickbar', () => {
    expect(clickableLine(afterE4, '1. e4 e5')).toEqual({ moves: [], parts: [{ text: '1. e4 e5' }], key: '' });
    const cut = clickableLine(start, '1. e4 Qh4');   // Qh4 ist nach 1. e4 nicht legal
    expect(cut.moves.length).toBe(1);
    expect(cut.parts.map(p => p.text).join('')).toBe('1. e4 Qh4');
    expect(clickableLine('', 'x').parts).toEqual([{ text: 'x' }]);
  });

  it('markiert die Linie, die auf dem Brett steht — auch wenn die Variante über sie hinaus verlängert wurde', () => {
    const l = clickableLine(start, '1. e4 e5');
    expect(activeAt(l, null)).toBeNull();
    expect(activeAt(l, { key: 'e2e4 e7e5', at: 2 })).toBe(2);
    expect(activeAt(l, { key: 'e2e4 e7e5 g1f3', at: 1 })).toBe(1);
    expect(activeAt(l, { key: 'e2e4 e7e5 g1f3', at: 3 })).toBeNull();
    expect(activeAt(l, { key: 'd2d4', at: 1 })).toBeNull();
    expect(lineKey(l.moves)).toBe('e2e4 e7e5');
  });

  it('nummeriert die Züge einer Variante für die Zeile unter dem Brett', () => {
    const l = clickableLine(afterE4, '1... e5 2. Nf3 Nc6');
    expect(numberedMoves(afterE4, l.moves)).toEqual([
      { number: '1…', san: 'e5' }, { number: '2.', san: 'Nf3' }, { number: '', san: 'Nc6' },
    ]);
  });
});
