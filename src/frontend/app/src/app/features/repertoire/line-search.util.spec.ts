import { LineSearch, searchForm } from './line-search.util';
import { RepertoireLine } from './repertoire-viewer.service';

describe('LineSearch', () => {
  const line = (gameIndex: number, chapter: string, white: string, opening = ''): RepertoireLine => ({
    gameIndex, summary: '', opening, white, black: chapter, result: '*', moveCount: 0, chapter, lineKey: 'k' + gameIndex, startFen: '', lastMoveSide: null });
  const lines = [line(0, 'Giuoco Pianissimo', 'Hauptvariante', 'Italian Game'), line(1, 'Zweispringerspiel', '1A | 2.Nf3')];
  const moves = [['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Bc5'], ['e4', 'e5', 'Nf3', 'Nc6', 'Bc4', 'Nf6']];
  const make = () => new LineSearch(l => moves[l.gameIndex]);
  const found = (query: string, lang = 'de') => make().apply(lines, query, lang).map(l => l.gameIndex);

  it('sucht in Kapitel, Name und Eröffnung, ohne Groß und Klein', () => {
    expect([found('giuoco'), found('HAUPT'), found('italian'), found('gibt es nicht')]).toEqual([[0], [0], [0], []]);
  });

  it('sucht in den Zügen der ganzen Linie, mit und ohne Zugnummern, englisch und in der Schreibweise der Oberfläche', () => {
    expect([found('3. Bc4 Bc5'), found('Lc4 Lc5'), found('2.Sf3 Sc6 3.Lc4 Sf6'), found('e4 e5')]).toEqual([[0], [0], [1], [0, 1]]);
    expect(found('Lc4', 'en')).toEqual([]);
  });

  it('leere Suche gibt dieselbe Liste zurück, gleiche Suche dasselbe Ergebnis', () => {
    const s = make();
    expect(s.apply(lines, '  ', 'de')).toBe(lines);
    expect(s.apply(lines, 'e4', 'de')).toBe(s.apply(lines, 'E4 ', 'de'));
  });

  it('Zugnummern fallen weg, andere Zahlen bleiben', () => {
    expect([searchForm('4... Nf6 5.c3'), searchForm('Kapitel 12'), searchForm('1… e5')]).toEqual(['nf6 c3', 'kapitel 12', 'e5']);
  });
});
