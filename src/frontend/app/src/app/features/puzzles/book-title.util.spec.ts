import { bookAnalysisTitle, bookDisplayName } from './book-title.util';

describe('book-title.util', () => {
  it('Buchname: Titel vor Dateiname, Dateiname aufbereitet', () => {
    expect(bookDisplayName(null)).toBe('');
    expect(bookDisplayName({ bookTitle: 'Titel', bookFileName: 'x.pgn' } as any)).toBe('Titel');
    expect(bookDisplayName({ bookFileName: 'My_great-book_firstkey.pgn' } as any)).toBe('My great book');
  });

  it('Analysekopf: Buch oben; Tagespuzzle nennt das Buch darunter; ohne Puzzle nur die Herkunft', () => {
    const from = { weekly: null, daily: null, book: 'Buch', chapter: 'K2' };
    expect(bookAnalysisTitle({ title: 'Nr. 1' } as any, from)).toEqual({ title: 'Buch', sub: 'K2 · Nr. 1' });
    expect(bookAnalysisTitle({ chapter: 'K1', title: 'Nr. 1' } as any, { ...from, daily: 'Tagespuzzle 2026-12-08' }))
      .toEqual({ title: 'Tagespuzzle 2026-12-08', sub: 'Buch · K1 · Nr. 1' });
    expect(bookAnalysisTitle(null, { ...from, weekly: 'Wochenpost' })).toEqual({ title: 'Wochenpost' });
  });
});
