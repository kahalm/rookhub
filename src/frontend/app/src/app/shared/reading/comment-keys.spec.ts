import { Chess } from 'chess.js';
import { commentKey } from './comment-keys';
import type { CommentPart } from './reading.util';

describe('commentKey', () => {
  const line = (...sans: string[]): CommentPart[] => { const c = new Chess(); return sans.map(s => { const m = c.move(s); return { move: s, fen: c.fen(), from: m.from, to: m.to }; }); };
  const a = line('e4', 'e5'), b = line('d4', 'd5'), blocks = [[{ text: 'Oder ' }, ...a, { text: ' bzw. ' }], b];
  const go = (key: string, from: CommentPart | null) => commentKey(key, blocks, from);

  it('↓/↑ gehen durch die Varianten aller Absätze und oben wieder hinaus', () => {
    expect([go('ArrowDown', null), go('ArrowDown', a[1]), go('ArrowUp', b[1]), go('ArrowUp', a[1])]).toEqual([a[0], b[0], a[0], null]);
    expect(go('ArrowDown', b[0])).withContext('nach der letzten bleibt man stehen').toBe(b[0]);
  });

  it('←/→/Pos1/Ende bleiben in der Variante, vor dem ersten Zug geht es hinaus; Esc zurück', () => {
    expect([go('ArrowRight', a[0]), go('ArrowRight', a[1]), go('End', b[0]), go('Home', b[1]), go('ArrowLeft', a[1]), go('ArrowLeft', a[0]), go('Escape', a[1])])
      .toEqual([a[1], a[1], b[1], b[0], a[0], null, null]);
  });

  it('außerhalb einer Variante oder ohne eine gehören die Tasten der Seite', () => {
    expect(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'Escape', 'Home'].map(k => go(k, null))).toEqual(Array(5).fill(undefined));
    expect([commentKey('ArrowDown', [[{ text: 'nur Text' }]], null), go(' ', a[0])]).toEqual([undefined, undefined]);
  });
});
