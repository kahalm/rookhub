import { bookPuzzleUrl, bookShareToken, bookShareUrl, forgetBookShareTokens, openBookRef } from './book-share-ref';

describe('book-share-ref', () => {
  afterEach(() => forgetBookShareTokens());

  it('liest Id und Token aus der Adresse und schickt den Token bei Aufrufen zu dieser Aufgabe mit', () => {
    expect(openBookRef('42')).toBe(42);
    expect(bookPuzzleUrl(42, '/attempt')).toBe('/api/book-puzzles/42/attempt');
    expect(openBookRef('42-a_b-c')).toBe(42);
    expect(bookShareToken(42)).toBe('a_b-c');
    expect(bookPuzzleUrl(42)).toBe('/api/book-puzzles/42?share=a_b-c');
    expect(bookPuzzleUrl(42, '/track')).toBe('/api/book-puzzles/42/track?share=a_b-c');
    expect(bookPuzzleUrl(43)).toBe('/api/book-puzzles/43');
    expect(bookShareUrl('https://o', 42)).toBe('https://o/puzzles/book/42-a_b-c?single=1');
    expect(bookShareUrl('https://o', 43)).toBe('https://o/puzzles/book/43?single=1');
  });

  it('Unlesbares ergibt keine Id', () => {
    for (const bad of ['', 'x', '4x', '-1', '4-', '4-a/b']) expect(openBookRef(bad)).toBeNaN();
  });
});
