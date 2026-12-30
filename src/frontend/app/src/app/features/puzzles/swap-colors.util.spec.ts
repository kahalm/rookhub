import { Chess } from 'chess.js';
import { swapEvalText, swapFen, swapPuzzleColors, swapUci } from './swap-colors.util';

describe('swap-colors.util (Issue 36)', () => {
  it('spiegelt oben/unten, tauscht Figurenfarben und Seite am Zug', () => {
    expect(swapFen('6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 3 12')).toBe('r5k1/5ppp/8/8/8/8/5PPP/6K1 b - - 3 12');
    expect(swapFen('8/8/8/8/8/8/P7/8 b')).toBe('8/p7/8/8/8/8/8/8 w - -');   // ohne König, ohne Zähler
  });

  it('Rochaderechte und en passant gehen mit', () => {
    expect(swapFen('r3k2r/8/8/8/8/8/8/R3K2R w Kq - 0 1')).toBe('r3k2r/8/8/8/8/8/8/R3K2R b Qk - 0 1');
    expect(swapFen('4k3/8/8/3pP3/8/8/8/4K3 w - d6 0 2')).toBe('4k3/8/8/8/3Pp3/8/8/4K3 b - d3 0 2');
  });

  it('zweimal gespiegelt ist wieder die Vorlage', () => {
    for (const fen of ['r3k2r/pp3ppp/2n5/3pP3/8/2N5/PPP2PPP/R3K2R w KQkq d6 0 9', '8/1P6/8/8/8/8/6k1/4K3 b - - 0 1']) {
      expect(swapFen(swapFen(fen))).toBe(fen);
    }
  });

  it('Züge samt Umwandlung; Unbekanntes bleibt', () => {
    expect(swapUci('e2e4')).toBe('e7e5');
    expect(swapUci('b7a8n')).toBe('b2a1n');
    expect(swapUci('')).toBe('');
    expect(swapUci('--')).toBe('--');
  });

  it('gespiegelte Linie ist legal und endet in der gespiegelten Stellung (Rochade, en passant, Umwandlung)', () => {
    const lines: [string, string[]][] = [
      ['r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1', ['e1g1', 'e8c8']],
      ['4k3/3p4/8/4P3/8/8/8/4K3 b - - 0 1', ['d7d5', 'e5d6']],
      ['4k3/1P6/8/8/8/8/8/4K3 w - - 0 1', ['b7b8q', 'e8e7']],
    ];
    const uci = (m: string) => ({ from: m.slice(0, 2), to: m.slice(2, 4), promotion: m[4] });
    for (const [fen, moves] of lines) {
      const a = new Chess(fen), b = new Chess(swapFen(fen));
      for (const m of moves) { a.move(uci(m)); b.move(uci(swapUci(m))); }
      expect(b.board().flat().filter(Boolean).length).toBe(a.board().flat().filter(Boolean).length);
      expect(b.fen().split(' ')[0]).toBe(swapFen(a.fen()).split(' ')[0]);
    }
  });

  const P: any = { id: 5, bookFileName: 'b', title: 'Aufgabe 5', fen: '6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1', moves: 'a1a8', startPly: -1,
    altMoves: '{"0":["a1b1"]}', moveShapes: '{"0":[{"o":"a1","d":"a8","b":"green"},{"o":"g8","d":null,"b":"red"}]}',
    comment: 'Weiß zieht nach a8.', moveComments: { 0: 'Ta8#' }, hints: { 0: ['Turm'] }, why: { x: 1 } };

  it('Aufgabe: alles Zeichnerische geht mit, freier Text fehlt, die Vorlage bleibt unverändert', () => {
    const before = JSON.stringify(P);
    const s = swapPuzzleColors(P)!;
    expect(s.id).toBe(5);
    expect(s.title).toBe('Aufgabe 5');
    expect(s.moves).toBe('a8a1');
    expect(s.startPly).toBe(-1);
    expect(JSON.parse(s.altMoves!)).toEqual({ 0: ['a8b8'] });
    expect(JSON.parse(s.moveShapes!)).toEqual({ 0: [{ o: 'a8', d: 'a1', b: 'green' }, { o: 'g1', d: null, b: 'red' }] });
    expect([s.comment, s.moveComments, s.hints, s.why].every(x => x == null)).toBeTrue();
    expect(JSON.stringify(P)).toBe(before);
  });

  it('Quiz und Erklärlinien sind nicht spiegelbar; kaputtes JSON fällt weg', () => {
    expect(swapPuzzleColors({ ...P, quiz: '{"q":1}' })).toBeNull();
    expect(swapPuzzleColors({ ...P, isInfoOnly: true })).toBeNull();
    expect(swapPuzzleColors({ ...P, altMoves: '{kaputt' })!.altMoves).toBeNull();
  });

  it('Bewertung aus Sicht von Weiß dreht das Vorzeichen', () => {
    expect(['+1.3', '-0.4', '0.0', '+0.0', '2.1', '#3', '#-2', ''].map(swapEvalText)).toEqual(['-1.3', '+0.4', '0.0', '+0.0', '-2.1', '#-3', '#2', '']);
  });
});
