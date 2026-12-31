import { parsePgnTextWithSource } from '../pgn-viewer/pgn-parser';
import { addOwnPath, pathAt, placeOf, removeOwnPath, withOwnMoves } from './own-moves';
import { readingOf } from './reading.util';

const [parsed] = parsePgnTextWithSource('1. e4 e5 2. Nf3 {Springer.} (2. Bc4 Nf6) 2... Nc6 *');
const base = () => readingOf(parsed.game, parsed.raw);
const none = new Map();

describe('own-moves', () => {
  it('fügt eigene Züge als Variante ein, verschachtelt und ohne die Vorlage zu ändern', () => {
    const before = base(), lines = withOwnMoves(before, { paths: [['e4', 'c5', 'Nf3'], ['e4', 'c5', 'Nc3']], notes: none });
    const id = lines[0].moves[1].alternatives[0];
    expect(lines[id].moves.map(m => m.san)).toEqual(['c5', 'Nf3']);
    expect(lines[id].moves.every(m => m.own)).toBeTrue();
    expect(lines[lines[id].moves[1].alternatives[0]].moves.map(m => m.san)).toEqual(['Nc3']);
    expect(before[0].moves[1].alternatives).toEqual([]);
  });

  it('setzt eine vorhandene Variante und die Linie selbst fort', () => {
    const lines = withOwnMoves(base(), { paths: [['e4', 'e5', 'Bc4', 'Nf6', 'd3'], ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5+']], notes: none });
    expect(lines[1].moves.map(m => [m.san, !!m.own])).toEqual([['Bc4', false], ['Nf6', false], ['d3', true]]);
    expect(lines[0].moves.at(-1)!.san).toBe('Bb5');
    expect(lines.length).toBe(2);
  });

  it('findet jede Stelle wieder', () => {
    const lines = withOwnMoves(base(), { paths: [['e4', 'c5', 'Nf3']], notes: none });
    for (const path of [['e4'], ['e4', 'e5', 'Bc4', 'Nf6'], ['e4', 'c5', 'Nf3']]) expect(pathAt(lines, placeOf(lines, path)!)).toEqual(path);
    expect(placeOf(lines, ['d4'])).toBeNull();
    expect(placeOf(lines, [])).toEqual({ line: 0, index: -1 });
  });

  it('hängt eigene Notizen hinter den Kommentar des Zugs; Unspielbares bleibt weg', () => {
    const lines = withOwnMoves(base(), { paths: [['e4', 'Ke7', 'd4']], notes: new Map([['e4 e5 Nf3', { sign: '!', comment: 'Merken' }]]) });
    expect(lines[0].moves[2].comment).toContain('Springer.');
    expect(lines[0].moves[2].comment).toContain('! Merken');
    expect(lines.length).toBe(2);
  });

  it('merkt sich nur die längste Zugfolge und kürzt beim Entfernen', () => {
    const paths = addOwnPath(addOwnPath([['e4', 'c5']], ['e4', 'c5', 'Nf3']), ['e4']);
    expect(paths).toEqual([['e4', 'c5', 'Nf3']]);
    expect(removeOwnPath(paths, ['e4', 'c5', 'Nf3'], () => true)).toEqual([['e4', 'c5']]);
    expect(removeOwnPath(paths, ['e4', 'c5'], () => false)).toEqual([]);
    expect(removeOwnPath(paths, ['d4'], () => true)).toEqual(paths);
  });
});
