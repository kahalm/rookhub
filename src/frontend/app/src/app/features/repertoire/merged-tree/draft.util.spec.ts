import { draftKey, draftOf, knownLength } from './draft.util';

describe('draft.util', () => {
  it('draftOf liefert die neuen Züge am Ende und den ganzen Pfad zum Speichern', () => {
    expect(draftOf(['e4', 'e5', 'Nf3'], 1, 'w')).toEqual({ knownUntil: 1, newMoves: ['e5', 'Nf3'], replyMissing: false, moves: ['e4', 'e5', 'Nf3'] });
  });

  it('draftOf: ohne neue Züge kein Entwurf', () => {
    expect(draftOf(['e4'], 1, 'w')).toBeNull();
    expect(draftOf([], 0, 'w')).toBeNull();
    expect(draftOf(['e4'], 5, 'w')).toBeNull();
  });

  it('draftOf: endet der Pfad mit einem Gegnerzug, fehlt die eigene Antwort', () => {
    expect(draftOf(['e4', 'e5'], 0, 'w')!.replyMissing).toBeTrue();
    expect(draftOf(['e4'], 0, 'w')!.replyMissing).toBeFalse();
    expect(draftOf(['e4'], 0, 'b')!.replyMissing).toBeTrue();
    expect(draftOf(['e4', 'c5'], 0, 'b')!.replyMissing).toBeFalse();
  });

  it('knownLength: bis zum ersten als neu gemerkten Zug, je Farbe getrennt', () => {
    const unknown = new Set([draftKey('w', ['e4', 'e5'])]);
    expect(knownLength(['e4', 'e5', 'Nf3'], unknown, 'w')).toBe(1);
    expect(knownLength(['e4', 'e5', 'Nf3'], unknown, 'b')).toBe(3);
    expect(knownLength(['d4'], unknown, 'w')).toBe(1);
  });
});
