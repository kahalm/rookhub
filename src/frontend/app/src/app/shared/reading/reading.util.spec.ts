import { parsePgnTextWithSource } from '../pgn-viewer/pgn-parser';
import { ReadingCursor } from './reading-cursor';
import { firstComment, lineStart, moveLabel, readingOf, ucisTo } from './reading.util';

const PGN = `[Event "x"]

{Einleitung} 1. e4 e5 2. Nf3 Nc6 3. Bc4 {Der Läufer zielt auf f7.} (3. Bb5 {Spanisch.} a6 4. Ba4 (4. Bxc6 dxc6 {Doppelbauer.}) 4... Nf6)
 (3. d4 exd4) ({Nur Text.}) 3... Bc5 {[%cal Gc5f2]} *`;

const lines = (pgn = PGN) => { const [p] = parsePgnTextWithSource(pgn); return readingOf(p.game, p.raw); };

describe('Leseansicht: Linien aus PGN', () => {
  it('jede Variante ist eine eigene Linie und kennt den Zug, den sie ersetzt', () => {
    const all = lines();
    expect(all.map(l => [l.parent, l.at, l.moves.map(m => m.san).join(' ')])).toEqual([
      [null, 0, 'e4 e5 Nf3 Nc6 Bc4 Bc5'],
      [0, 4, 'Bb5 a6 Ba4 Nf6'],
      [1, 2, 'Bxc6 dxc6'],
      [0, 4, 'd4 exd4'],
    ]);
    expect(all[0].moves[4].alternatives).toEqual([1, 3]);
    expect(all[1].moves[2].alternatives).toEqual([2]);
  });

  it('kein Kommentar geht verloren, auch keine Klammer nur mit Text', () => {
    const [main, spanish, exchange] = lines();
    expect(main.intro).toBe('Einleitung');
    expect(main.moves[4].comment).toBe('Der Läufer zielt auf f7. Nur Text.');
    expect(spanish.moves[0].comment).toBe('Spanisch.');
    expect(exchange.moves[1].comment).toBe('Doppelbauer.');
    expect(main.moves[5].arrows).toEqual([jasmine.objectContaining({ from: 'c5', to: 'f2' })]);
  });

  it('beschriftet Züge mit Nummer, auch in einer Variante ab Schwarz', () => {
    const all = lines('[Event "x"]\n\n1. e4 e5 (1... c5 2. Nf3) *');
    expect(moveLabel(all[1].moves[0])).toBe('1…c5');
    expect(moveLabel(all[1].moves[0], false)).toBe('c5');
    expect(lineStart(all[1])).toBe('1…c5 2.Nf3');
    expect(lineStart(lines()[0], 2)).toBe('1.e4 e5 …');
    expect(firstComment(lines()[1])).toBe('Spanisch.');
  });

  it('der Weg bis zu einer Untervariante enthält nur die gespielten Züge', () => {
    expect(ucisTo(lines(), 2)).toEqual(['e2e4', 'e7e5', 'g1f3', 'b8c6', 'f1b5', 'a7a6', 'b5c6', 'd7c6']);
    expect(ucisTo(lines(), 0).length).toBe(6);
  });

  it('Umwandlung im Zugcode', () => {
    const all = lines('[Event "x"]\n[SetUp "1"]\n[FEN "7k/P7/8/8/8/8/8/K7 w - - 0 1"]\n\n1. a8=Q+ (1. a8=N) *');
    expect(all[0].moves[0].uci).toBe('a7a8q');
    expect(all[1].moves[0].uci).toBe('a7a8n');
  });

  it('eine unlesbare Variante lässt die Hauptlinie stehen', () => {
    const all = lines('[Event "x"]\n\n1. e4 e5 (1... Qh1 quatsch) 2. Nf3 *');
    expect(all[0].moves.map(m => m.san)).toEqual(['e4', 'e5', 'Nf3']);
  });
});

describe('ReadingCursor', () => {
  const make = () => { const c = new ReadingCursor(); c.load(lines()); return c; };

  it('blättert in der Linie und nie über den Rand', () => {
    const c = make();
    c.previous();
    expect([c.index(), c.atStart()]).toEqual([-1, true]);
    c.next();
    expect(c.move()?.san).toBe('e4');
    c.last();
    c.next();
    expect([c.index(), c.atEnd()]).toEqual([5, true]);
  });

  it('bleibt in der Variante; vom ersten Zug geht es zurück zum ersetzten Zug', () => {
    const c = make();
    c.open(1);
    expect(c.move()?.san).toBe('Bb5');
    c.last();
    c.next();
    expect([c.lineId(), c.move()?.san]).toEqual([1, 'Nf6']);
    c.first();
    expect([c.lineId(), c.index()]).toEqual([1, 0]);
    c.previous();
    expect([c.lineId(), c.move()?.san]).toEqual([0, 'Bc4']);
  });

  it('führt aus einer Untervariante eine Ebene zurück', () => {
    const c = make();
    c.open(2);
    expect(c.trail()).toEqual([1, 2]);
    c.leave();
    expect([c.lineId(), c.move()?.san]).toEqual([1, 'Ba4']);
  });

  it('„Anfang“ am Anfang einer Variante führt zum Anfang der Partie', () => {
    const c = make();
    c.open(1);
    expect(c.atStart()).toBeFalse();
    c.first();
    expect(c.atStart()).toBeTrue();
  });

  it('die Vorschau eines Kommentarzugs endet mit dem nächsten Schritt und ändert den Platz nicht', () => {
    const c = make();
    c.goTo(0, 2);
    c.show({ move: '3.d4', fen: 'VORSCHAU', from: 'd2', to: 'd4' });
    expect(c.position()).toEqual({ fen: 'VORSCHAU', lastMove: ['d2', 'd4'], arrows: [] });
    expect(c.index()).toBe(2);
    c.next();
    expect(c.position().fen).toBe(c.move()!.fen);
    c.show({ text: 'nur Text' });
    expect(c.preview()).toBeNull();
  });

  it('ohne Linien steht die Grundstellung da', () => {
    const c = new ReadingCursor();
    expect(c.position().fen).toContain('rnbqkbnr/pppppppp');
    expect([c.atStart(), c.atEnd()]).toEqual([true, true]);
  });
});
