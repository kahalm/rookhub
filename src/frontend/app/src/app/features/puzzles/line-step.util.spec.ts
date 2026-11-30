import { CommentBlockCache, commentAnchor, lineStepAt, splitGluedHeadings } from './line-step.util';

/**
 * Vektor-Spec der geteilten Durchklick-Regel (Codereview F3-014): Brett-Stand nach `index` Halbzügen
 * für legale FENs (chess.js) und illegale Chessable-Diagramm-FENs (per Koordinaten), Index-Klemmung,
 * und der Kommentar-Segment-Cache. Die Komponenten-Specs (course-browse, book-puzzle, base solver)
 * prüfen dieselben Fälle über ihre Felder.
 */
describe('lineStepAt', () => {
  const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

  it('legale FEN, Index 0: Ausgangsstellung, kein letzter Zug', () => {
    const s = lineStepAt(START, ['e2e4', 'e7e5'], 0);
    expect(s.index).toBe(0);
    expect(s.fen).toBe(START);
    expect(s.lastMove).toBeUndefined();
    expect(s.turnColor).toBe('white');
    expect(s.isCheck).toBeFalse();
    expect(s.chess).not.toBeNull();
  });

  it('legale FEN: spielt die Züge, letzter Zug + Seite am Zug + Schach', () => {
    const s = lineStepAt(START, ['e2e4', 'f7f6', 'd1h5'], 3);
    expect(s.fen).toBe('rnbqkbnr/ppppp1pp/5p2/7Q/4P3/8/PPPP1PPP/RNB1KBNR b KQkq - 1 2');
    expect(s.lastMove).toEqual(['d1', 'h5']);
    expect(s.turnColor).toBe('black');
    expect(s.isCheck).toBeTrue();
    expect(s.chess!.fen()).toBe(s.fen);
  });

  it('klemmt den Index auf [0, Zuganzahl]', () => {
    expect(lineStepAt(START, ['e2e4'], 5).index).toBe(1);
    expect(lineStepAt(START, ['e2e4'], 5).lastMove).toEqual(['e2', 'e4']);
    expect(lineStepAt(START, ['e2e4'], -3).index).toBe(0);
    expect(lineStepAt(START, [], 2).index).toBe(0);
  });

  it('illegale Diagramm-FEN (ohne Könige): per Koordinaten, ohne chess.js, nie Schach', () => {
    const bad = '8/5pp1/6P1/8/8/8/8/7R w - - 0 1';
    const s0 = lineStepAt(bad, ['h1h8', 'g6f7'], 0);
    expect(s0.chess).toBeNull();
    expect(s0.fen).toBe(bad);
    expect(s0.turnColor).toBe('white');

    const s1 = lineStepAt(bad, ['h1h8', 'g6f7'], 1);
    expect(s1.chess).toBeNull();
    expect(s1.fen).toBe('7R/5pp1/6P1/8/8/8/8/8 b - - 0 1');
    expect(s1.lastMove).toEqual(['h1', 'h8']);
    expect(s1.turnColor).toBe('black');
    expect(s1.isCheck).toBeFalse();
    expect(lineStepAt(bad, ['h1h8'], 9).index).toBe(1);
  });
});

describe('CommentBlockCache', () => {
  const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

  it('löst je Linie + Kommentar einmal auf und liefert danach dieselben Blöcke', () => {
    const cache = new CommentBlockCache();
    const ucis = jasmine.createSpy('ucis').and.returnValue(['e2e4']);
    const a = cache.get(1, ['Instead 1.d4 is also good.'], START, ucis);
    expect(a.flat().some(s => s.move?.includes('d4'))).toBeTrue();
    expect(cache.get(1, ['Instead 1.d4 is also good.'], START, ucis)).toBe(a);
    expect(ucis).toHaveBeenCalledTimes(1);

    const b = cache.get(2, ['Instead 1.d4 is also good.'], START, ucis);   // andere Linie → neu
    expect(b).not.toBe(a);
    expect(ucis).toHaveBeenCalledTimes(2);
  });

  it('ohne FEN bleibt jeder Absatz Text; Absatzgrenzen gehören zum Schlüssel', () => {
    const cache = new CommentBlockCache();
    expect(cache.get(1, ['ab', 'c'], '', () => [])).toEqual([[{ text: 'ab' }], [{ text: 'c' }]]);
    expect(cache.get(1, ['a', 'bc'], '', () => [])).toEqual([[{ text: 'a' }], [{ text: 'bc' }]]);
  });

  it('Spoilerschutz: `played` kürzt die Linie und gehört zum Schlüssel; `startComment` macht Drohungen', () => {
    const cache = new CommentBlockCache();
    const ucis = () => ['e2e4', 'e7e5'];
    const text = 'Now 2.Nf3 is natural.';
    expect(cache.get(1, [text], START, ucis, { played: 0 }).flat().some(s => s.move)).toBeFalse();
    expect(cache.get(1, [text], START, ucis, { played: 2 }).flat().some(s => s.move)).toBeTrue();
    expect(cache.get(1, [text], START, ucis).flat().some(s => s.move)).toBeTrue();
    // Einleitung an der Start-FEN: „1...e5“ ist ohne Signalwort die Drohung aus der Ausgangsstellung, sonst Hauptlinie.
    const intro = 'Black wants to play 1...d5 soon';
    const threat = cache.get(1, [intro], START, ucis, { played: 0, startComment: intro }).flat().find(s => s.move);
    expect(threat?.threat).toBeTrue();
    const other = cache.get(1, ['Here 1...d5 is fine'], START, ucis, { played: 0, startComment: intro }).flat();
    expect(other.some(s => s.move)).toBeFalse();
  });

  // UI-Sweep v1 (v1-rk-course-comment-ueberschrift-angeklebt): Wortlaut aus Prod BookPuzzles 7410 (Buch 13).
  it('setzt eine angeklebte Kapitelüberschrift als eigenen Überschrift-Block ab', () => {
    const cache = new CommentBlockCache();
    const blocks = cache.get(1, ['Den König auf ein bestimmtes Feld lockenDen gegnerischen König auf ein bestimmtes Feld zu locken, ist ein häufiges Ziel.'],
      START, () => []);
    expect(blocks).toEqual([
      [{ text: 'Den König auf ein bestimmtes Feld locken', heading: true }],
      [{ text: 'Den gegnerischen König auf ein bestimmtes Feld zu locken, ist ein häufiges Ziel.' }],
    ]);
  });

  it('zerlegt Kommentare mit eigenen Umbrüchen nicht (keine Zugfolge wird zur Überschrift)', () => {
    expect(splitGluedHeadings('1.e4 e5 2.Nf3\nWeiß entwickelt schnell.'))
      .toEqual([{ text: '1.e4 e5 2.Nf3\nWeiß entwickelt schnell.', heading: false }]);
    expect(splitGluedHeadings('Abschnitt 1: Verbundene BauernIm Unterschied zu isolierten Bauern schützen sie sich.'))
      .toEqual([
        { text: 'Abschnitt 1: Verbundene Bauern', heading: true },
        { text: 'Im Unterschied zu isolierten Bauern schützen sie sich.', heading: false },
      ]);
  });
});

describe('commentAnchor (Ort eines Kommentar-Absatzes)', () => {
  const mc = { '-1': 'Intro.', '1': 'After the second move.\nSecond line.', '3': 'Same.', '4': 'Same.' };

  it('Halbzug k → k + 1, Einleitung → 0, Zeile eines mehrzeiligen Kommentars → dessen Ort', () => {
    expect(commentAnchor(mc, 'Intro.')).toBe(0);
    expect(commentAnchor(mc, 'After the second move.\nSecond line.')).toBe(2);
    expect(commentAnchor(mc, 'Second line.')).toBe(2);
  });

  it('mehrdeutig oder unbekannt → undefined', () => {
    expect(commentAnchor(mc, 'Same.')).toBeUndefined();
    expect(commentAnchor(mc, 'Nowhere.')).toBeUndefined();
    expect(commentAnchor(null, 'Intro.')).toBeUndefined();
  });

  it('der Cache löst einen Absatz an seinem Ort auf', () => {
    const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    const text = 'Black continues with ...Nf6.';
    const ucis = () => ['e2e4', 'e7e5', 'g1f3'];
    // Ohne Ort: früheste Stellung, in der Sf6 geht (nach 1.e4).
    const free = new CommentBlockCache().get(1, [text], START, ucis).flat().find(s => s.move)!;
    expect(free.fen).toBe('rnbqkb1r/pppppppp/5n2/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 1 2');
    // Am Endkommentar (Halbzug 2 = 2.Nf3): nach 2.Sf3.
    const at = new CommentBlockCache().get(1, [text], START, ucis, { moveComments: { '2': text } }).flat().find(s => s.move)!;
    expect(at.fen).toBe('rnbqkb1r/pppp1ppp/5n2/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq - 2 3');
  });
});
