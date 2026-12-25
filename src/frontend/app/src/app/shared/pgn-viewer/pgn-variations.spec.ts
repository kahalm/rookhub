import { parseGameVariations, parsePgnTextWithSource } from './pgn-parser';
import { countVariationMoves, extractVariations, PgnVariationItem, PgnVariationMove } from './pgn-variations';

/**
 * Varianten als Baum (1.051.1) — Auszüge aus zwei Repertoire-PGNs einer Fehlermeldung (29.11.): die Linienansicht
 * klopfte alle Varianten unter einem Zug zu EINER Zeile zusammen, tiefe Untervarianten waren Klartext ohne Klick.
 */

// Auszug „Modern 4… c5“ (ChessBase-Export, CRLF, ohne Text, Schachtelung bis Ebene 6, `{[%cal …]}`).
const MODERN = [
  '[Event "?"]', '[White "1. d4"]', '[Black "Modern Defence 4... c5"]', '[Result "*"]', '',
  '1.d4 g6 2.c4 Bg7 3.Nf3 d6 4.Nc3 c5 5.d5 Bxc3+ 6.bxc3 f5 ( 6...Qa5 7.e4 Nf6 ( ',
  '7...Qxc3+ 8.Bd2 Qg7 9.Bd3 f6 ( 9...Nd7 10.Rb1 Nh6 ( 10...e5 11.dxe6 fxe6 12.Bc2 ',
  'Ngf6 13.Bg5 Qe7 ( 13...O-O 14.Qxd6 ) 14.O-O e5 15.Qd2 Kd8 ( 15...O-O 16.Rfd1 ) ',
  '16.Nh4 $1 Kc7 ) 11.Ng5 Nb6 ) 10.Qc1 g5 11.h4 g4 12.Ng5 Na6 13.Qb2 Nc7 14.f4 gxf3 15.gxf3 h6 16.Nh3 Qg3+ ',
  '17.Nf2 Qxf3 18.Rg1 Qh5 19.Be2 Qf7 20.Nd3 {[%cal Gd3f4] } ) 8.Qc2 Nxe4 ) 7.g3 Qa5 ( 7...Nf6 8.Bg2 ) *',
].join('\r\n');

// Auszug „c4 Sf3“ (UTF-8, Textkommentare, ein nacktes CR mitten im Kommentar, Kommentar zwischen Varianten).
const C4 = '[Event "?"]\n[White "1. c4 Sf6 2. Sc3 e6 3. e4"]\n[Black "4. e5"]\n[Result "*"]\n\n'
  + '1.c4 Nf6 2.Nc3 e6 3.e4 d5 4.e5 d4 5.exf6 ( 5.Nb5 Nfd7 $11 ) 5...dxc3 6.bxc3 ( \n'
  + '6.fxg7 cxd2+ 7.Bxd2 Bxg7 $11 ) 6...Qxf6 7.Nf3 ( 7.d4 b6 8.h4 ( 8.Be2 Bb7 9.Bf3 \n'
  + 'Bxf3 10.Nxf3 Bd6 11.Qa4+ ( 11.O-O O-O $11 ) 11...c6 12.O-O O-O 13.Rb1 ( 13.Bg5 \n'
  + 'Qf5 ) 13...Qf5 14.Rxb6 axb6 15.Qxa8 Qd3 {Beispielvariante:} 16.Ba3 Nd7 17.Qxc6 Bxa3 18.Qxd7 \n'
  + 'Qxc4 $11 ) {Tarrasch mit einem Tempo mehr ist\rinteressant für Weiß} ( 8.Nf3 {siehe 7. Sf3 b6 8. d4} ) 8...Bb7 ) 7...b6 *\n';

function labels(line: PgnVariationItem[]): string[] {
  return line.map(i => i.kind === 'move' ? i.label : i.kind === 'comment' ? `{${i.text}}` : `(${i.lines.length})`);
}
function block(line: PgnVariationItem[], at: number): PgnVariationItem[][] {
  const b = line[at];
  if (b.kind !== 'variations') throw new Error(`kein Block an ${at}: ${b.kind}`);
  return b.lines;
}

describe('pgn-variations: Varianten als Baum', () => {
  it('Modern: drei und mehr Ebenen verschachtelt, jeder Zug mit eigener Stellung, nichts verloren', () => {
    const [p] = parsePgnTextWithSource(MODERN);
    expect(p.game.moves.length).toBe(14);
    const v = parseGameVariations(p.raw, p.game);
    expect(Object.keys(v).map(Number).sort((a, b) => a - b)).toEqual([11, 13]);   // nach 6…f5 und 7…Qa5
    const top = v[11][0];
    expect(labels(top).slice(0, 4)).toEqual(['6...Qa5', '7.e4', 'Nf6', '(1)']);
    const lvl2 = block(top, 3)[0];                     // 7…Qxc3+
    expect(labels(lvl2).slice(0, 7)).toEqual(['7...Qxc3+', '8.Bd2', 'Qg7', '9.Bd3', 'f6', '(1)', '10.Qc1']);
    const lvl3 = block(lvl2, 5)[0];                    // 9…Nd7
    expect(labels(lvl3)).toEqual(['9...Nd7', '10.Rb1', 'Nh6', '(1)', '11.Ng5', 'Nb6']);
    const lvl4 = block(lvl3, 3)[0];                    // 10…e5
    expect(labels(lvl4).slice(0, 7)).toEqual(['10...e5', '11.dxe6', 'fxe6', '12.Bc2', 'Ngf6', '13.Bg5', 'Qe7']);
    expect(labels(block(lvl4, 7)[0])).toEqual(['13...O-O', '14.Qxd6']);   // Ebene 5
    // Nach dem Untervarianten-Block geht es mit Nummer weiter; die Hauptvariante endet mit 8.Qc2 Nxe4.
    expect(labels(top).slice(4)).toEqual(['8.Qc2', 'Nxe4']);
    // Jeder Zug ist spielbar (Stellung + Felder) — die Linienansicht springt damit aufs Brett.
    const m = lvl4[0] as PgnVariationMove;
    expect(m.from).toBe('e7');
    expect(m.to).toBe('e5');
    expect(m.fen.split(' ')[1]).toBe('w');
    // Alle Züge der Varianten sind da (von Hand gezählt: 5 + 26 + 5 + 13 + 2 + 2 unter 6…f5, 2 unter 7…Qa5).
    expect(countVariationMoves(v[11])).toBe(53);
    expect(countVariationMoves(v[13])).toBe(2);
  });

  it('Modern: [%cal] wird nicht Text, sondern Pfeil am Zug davor', () => {
    const [p] = parsePgnTextWithSource(MODERN);
    const v = parseGameVariations(p.raw, p.game);
    const all = JSON.stringify(v);
    expect(all).not.toContain('%cal');
    const lvl2 = block(v[11][0], 3)[0];
    const nd3 = lvl2[lvl2.length - 1] as PgnVariationMove;
    expect(nd3.label).toBe('20.Nd3');
    expect(nd3.shapes).toEqual([{ orig: 'd3', dest: 'f4', brush: 'green' } as never]);
  });

  it('c4 Sf3: Kommentar mitten in der Variante und zwischen zwei Varianten bleibt an seiner Stelle', () => {
    const [p] = parsePgnTextWithSource(C4);
    expect(p.game.moves.map(m => m.san).slice(-3)).toEqual(['Qxf6', 'Nf3', 'b6']);
    const v = parseGameVariations(p.raw, p.game);
    expect(labels(v[8][0])).toEqual(['5.Nb5', 'Nfd7']);                     // unter 5.exf6
    expect(labels(v[10][0])).toEqual(['6.fxg7', 'cxd2+', '7.Bxd2', 'Bxg7']); // unter 6.bxc3
    const d4 = v[12][0];                                                    // 7.d4 statt 7.Nf3
    expect(labels(d4)).toEqual(['7.d4', 'b6', '8.h4', '(1)', '{Tarrasch mit einem Tempo mehr ist interessant für Weiß}',
      '(1)', '8...Bb7']);
    const [be2] = block(d4, 3);
    expect(labels(be2)).toContain('{Beispielvariante:}');
    expect(labels(be2).slice(labels(be2).indexOf('{Beispielvariante:}'))).toEqual(
      ['{Beispielvariante:}', '16.Ba3', 'Nd7', '17.Qxc6', 'Bxa3', '18.Qxd7', 'Qxc4']);
    expect(labels(block(d4, 5)[0])).toEqual(['8.Nf3', '{siehe 7. Sf3 b6 8. d4}']);   // „siehe“ ist Kommentar, kein Zug
  });

  it('nacktes CR (alte Mac-Zeilenenden) trennt Wörter wie ein Zeilenumbruch', () => {
    const pgn = '[Event "x"]\r[Result "*"]\r\r1.e4 e5\r2.Nf3 ( 2.f4 {Königs-\rgambit}\r2...exf4 ) 2...Nc6 *';
    const [p] = parsePgnTextWithSource(pgn);
    expect(p.game.moves.map(m => m.san)).toEqual(['e4', 'e5', 'Nf3', 'Nc6']);
    const v = parseGameVariations(p.raw, p.game);
    expect(labels(v[2][0])).toEqual(['2.f4', '{Königs- gambit}', '2...exf4']);
  });

  it('ein Zug, der nicht geht, beendet die Variante — der Rest bleibt als Text stehen', () => {
    const v = extractVariations('1.e4 ( 1.d4 Nf6 2.Qxh7 Nc6 3.c4 ) e5 *', [
      'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
      'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1',
      'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2',
    ]);
    expect(labels(v[0][0])).toEqual(['1.d4', 'Nf6', '{2.Qxh7 Nc6 3.c4}']);
  });

  it('übertiefe Klammern sprengen nichts', () => {
    const fens = ['rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
      'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1'];
    const deep = '1.e4 ' + '( 1.d4 '.repeat(5000) + ')'.repeat(5000);
    expect(() => extractVariations(deep, fens)).not.toThrow();
  });

  // Dieselben Zeilen prüft der Server-Leser in PgnMoveTreeTests (CommentOnlyVariation_…).
  describe('Variante, die nur aus einem Kommentar besteht', () => {
    const game = (moves: string) => parsePgnTextWithSource(`[Event "?"]\n[Result "*"]\n\n${moves}\n`)[0];
    const sans = (moves: string) => game(moves)?.game.moves.map(m => m.san).join(' ');

    it('alles danach bleibt in der Hauptlinie, der Kommentar steht als Variante da', () => {
      const p = game('1. e4 e5 ({Auch gut ist c5.}) 2. Nf3 Nc6 3. Bb5 a6 *');
      expect(p.game.moves.map(m => m.san)).toEqual(['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6']);
      expect(labels(parseGameVariations(p.raw, p.game)[1][0])).toEqual(['{Auch gut ist c5.}']);
    });

    it('auch mehrere, mit Leerraum, verschachtelt und neben echten Varianten', () => {
      expect(sans('1. e4 ( {A} ) e5 ({B}) 2. Nf3 (2. Bc4 ({C}) Nf6) Nc6 *')).toBe('e4 e5 Nf3 Nc6');
      expect(sans('1. e4 ({A} {B}) e5 *')).toBe('e4 e5');
    });

    it('Klammern in Kommentaren zählen nicht', () => {
      expect(sans('1. e4 {siehe ({A}) e5 {ok)} 2. Nf3 *')).toBe('e4 e5 Nf3');
    });

    it('ChessBase-Beschriftung, deren Klammer zu früh zugeht: die Züge danach gehören zur Variante', () => {
      const p = game('1. d4 Nf6 2. c4 e6 3. Nc3 Bb4 4. Qc2 O-O 5. e4 ({A}) 5. a3 Bxc3+ 6. Qxc3) ({B}) 5. Nf3) c5 6. e5 *');
      expect(p.game.moves.map(m => m.san).slice(8)).toEqual(['e4', 'c5', 'e5']);
      const v = parseGameVariations(p.raw, p.game)[8];
      expect(v.map(labels)).toEqual([['{A}', '5.a3', 'Bxc3+', '6.Qxc3'], ['{B}', '5.Nf3']]);
    });
  });
});
