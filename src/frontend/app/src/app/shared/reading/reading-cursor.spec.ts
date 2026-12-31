import { ReadingCursor } from './reading-cursor';
import { CommentPart, ReadingLine, buildReading } from './reading.util';
import { parsePgnText } from '../pgn-viewer/pgn-parser';

describe('ReadingCursor, eigene Züge', () => {
  let cursor: ReadingCursor;
  const lines = (): ReadingLine[] => buildReading(parsePgnText('1. e4 e5 2. Nf3 Nc6 *')[0], {});
  const own = () => cursor.own()?.map(m => m.move) ?? null;

  beforeEach(() => { cursor = new ReadingCursor(); cursor.load(lines(), 1); });

  it('merkt sich die Züge und hängt weitere an', () => {
    cursor.explore(['Nc3']);
    cursor.explore(['Nf6', 'f4']);
    expect(own()).toEqual(['2.Nc3', 'Nf6', '3.f4']);
    expect(cursor.part()?.move).toBe('3.f4');
    expect(cursor.position().fen).toContain('4PP2/2N5');
  });

  it('zurück geht Zug für Zug und erst vor dem ersten in die Linie', () => {
    cursor.explore(['Nc3', 'Nf6']);
    cursor.previous();
    expect(cursor.part()?.move).toBe('2.Nc3');
    expect(own()).toEqual(['2.Nc3', 'Nf6']);
    cursor.previous();
    expect(own()).toBeNull();
    expect(cursor.index()).toBe(1);
    expect(cursor.preview()).toBeNull();
  });

  it('derselbe Zug noch einmal behält den Rest, ein anderer ersetzt ihn', () => {
    cursor.explore(['Nc3', 'Nf6', 'f4']);
    cursor.first();
    cursor.explore(['Nf6']);
    expect(own()).toEqual(['2.Nc3', 'Nf6', '3.f4']);
    cursor.previous();
    cursor.explore(['Nc6']);
    expect(own()).toEqual(['2.Nc3', 'Nc6']);
  });

  it('selbst gezogen wird ab der Stellung auf dem zweiten Brett; ohne Variante ist das die der Linie', () => {
    const split = (text: string) => [{ text }], idle = cursor.variation(split).idle!;
    expect(idle).toBe(cursor.position().fen);
    cursor.explore(['c5'], cursor.lines()[0].moves[0].fen);
    expect(own()).toEqual(['1…c5']);
    expect(cursor.index()).withContext('die Linie bleibt stehen').toBe(1);
  });

  it('beginnt mit der Zugnummer, wenn Schwarz zieht', () => {
    cursor.goTo(0, 0);
    cursor.explore(['c5', 'Nf3']);
    expect(own()).toEqual(['1…c5', '2.Nf3']);
  });

  it('setzt eine Variante aus dem Kommentar fort', () => {
    const at = cursor.lines()[0].moves[1];
    cursor.explore(['Nc3']);
    const parts: CommentPart[] = [{ text: 'Auch ' }, { ...cursor.part()!, move: '2.Nc3' }, { text: ' geht.' }];
    cursor.goTo(0, 1);
    cursor.show(parts[1], { parts, index: 1 });
    expect(own()).toBeNull();
    cursor.explore(['Nf6']);
    expect(own()).toEqual(['2.Nc3', 'Nf6']);
    expect(cursor.mainPosition().fen).toBe(at.fen);
  });

  it('ein unmöglicher Zug ändert nichts', () => {
    cursor.explore(['Qh8']);
    expect(own()).toBeNull();
    expect(cursor.preview()).toBeNull();
  });

  it('das zweite Brett zeigt sie, aber zählt sie nicht als Variante des Kommentars', () => {
    cursor.explore(['Nc3', 'Nf6']);
    const view = cursor.variation(text => [{ text }]);
    expect(view.own?.length).toBe(2);
    expect(view.n).toBe(0);
    expect(view.move).toBe('Nf6');
    expect(view.atEnd).toBeTrue();
  });
});
