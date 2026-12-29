import { Chess } from 'chess.js';
import type { ShortcutId } from '../shortcuts/shortcuts';
import { commentKey, commentShortcuts } from './comment-keys';
import type { CommentPart } from './comment-lines';

describe('commentKey', () => {
  const line = (...sans: string[]): CommentPart[] => { const c = new Chess(); return sans.map(s => { const m = c.move(s); return { move: s, fen: c.fen(), from: m.from, to: m.to }; }); };
  const a = line('e4', 'e5'), b = line('d4', 'd5'), blocks = [[{ text: 'Oder ' }, ...a, { text: ' bzw. ' }], b];
  const go = (key: ShortcutId | null, from: CommentPart | null) => commentKey(key, blocks, from);

  it('↓/↑ gehen durch die Varianten aller Absätze und oben wieder hinaus', () => {
    expect([go('variantDown', null), go('variantDown', a[1]), go('variantUp', b[1]), go('variantUp', a[1])]).toEqual([a[0], b[0], a[0], null]);
    expect(go('variantDown', b[0])).withContext('nach der letzten bleibt man stehen').toBe(b[0]);
  });

  it('←/→/Pos1/Ende bleiben in der Variante, vor dem ersten Zug geht es hinaus; Esc zurück', () => {
    expect([go('next', a[0]), go('next', a[1]), go('last', b[0]), go('first', b[1]), go('previous', a[1]), go('previous', a[0]), go('out', a[1])])
      .toEqual([a[1], a[1], b[1], b[0], a[0], null, null]);
  });

  it('außerhalb einer Variante oder ohne eine gehören die Tasten der Seite', () => {
    expect(['previous', 'next', 'variantUp', 'out', 'first'].map(k => go(k as ShortcutId, null))).toEqual(Array(5).fill(undefined));
    expect([commentKey('variantDown', [[{ text: 'nur Text' }]], null), go('advance', a[0])]).toEqual([undefined, undefined]);
  });

  it('sagt für die Übersicht, was gerade geht', () => {
    expect(commentShortcuts(blocks, null)).toEqual(['variantDown']);
    expect(commentShortcuts(blocks, a[0])).toEqual(['previous', 'first', 'variantUp', 'out', 'next', 'last', 'variantDown']);
    expect(commentShortcuts(blocks, b[1])).toEqual(['previous', 'first', 'variantUp', 'out']);
    expect(commentShortcuts([[{ text: 'nur Text' }]], null)).toEqual([]);
  });
});
