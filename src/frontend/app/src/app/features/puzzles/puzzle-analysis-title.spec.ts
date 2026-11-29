import { puzzleAnalysisTitle, puzzleThemeNames } from './puzzle-analysis-title';

// 2026-11-29: Titel fürs Analysebrett aus einem Puzzle.
describe('puzzleAnalysisTitle', () => {
  const t = (k: string, p?: object) => (p ? `${k}:${JSON.stringify(p)}` : k === 'puzzleThemes.pin' ? 'Fesselung' : k);

  it('„Puzzle #id", darunter Modus · Wertung · Themen — nur, was da ist', () => {
    expect(puzzleAnalysisTitle(t, { id: 9, rating: 1800, themes: 'pin brandNewTheme', mode: 'Favoriten' })).toEqual({
      title: 'analysis.from.puzzle:{"id":9}', sub: 'Favoriten · analysis.from.rating:{"rating":1800} · Fesselung · Brand new theme',
    });
    expect(puzzleAnalysisTitle(t, { id: 9 })).toEqual({ title: 'analysis.from.puzzle:{"id":9}' });
    expect(puzzleAnalysisTitle(t, { id: null, themes: 'pin' })).toEqual({ title: 'Fesselung' });
    expect(puzzleAnalysisTitle(t, {})).toEqual({});
  });

  it('ein eigener Titel (Favorit, Buchpuzzle) geht vor „Puzzle #id"', () => {
    expect(puzzleAnalysisTitle(t, { id: 9, title: 'Aufgabe 12' })).toEqual({ title: 'Aufgabe 12' });
  });

  it('puzzleThemeNames: höchstens drei, übersetzt oder lesbar gemacht', () => {
    expect(puzzleThemeNames('pin a b c', t)).toEqual(['Fesselung', 'A', 'B']);
    expect(puzzleThemeNames(null, t)).toEqual([]);
  });
});
