import { AnalysisNode, createRoot, parsePgnTree, playSan, mainline, toDto } from './analysis-tree';
import { CALC_EVALS, CALC_GLYPHS } from '../courses/calc/calc-tree.util';
import { clockText, detailsFromHeaders, pgnWithTree, gameFileName, GameDetails, isStandardStart, PgnShape, shapeTags, treeToPgn } from './analysis-game-pgn';
import { gameClockTimes, mainlineClocks } from './analysis-clock-times';
import { parsePgnText } from '../../shared/pgn-viewer/pgn-parser';

const START = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const D = (o: Partial<GameDetails> = {}): GameDetails => ({ white: 'Anna', black: 'Berta', result: '1-0', date: '2026-11-09', event: '', round: '', ...o });

function tree() {
  const root = createRoot(START);
  const e4 = playSan(root, 'e4')!;
  const c5 = playSan(e4, 'c5')!;
  playSan(e4, 'e5');                 // Variante zu 1...c5
  playSan(c5, 'Nf3');
  return { root, e4, c5 };
}

describe('treeToPgn', () => {
  it('schreibt Kopfdaten und Varianten, Rundreise über parsePgnTree', () => {
    const { root } = tree();
    const pgn = treeToPgn(root, D({ event: 'Liga', round: '3' }));
    expect(pgn).toContain('[White "Anna"]');
    expect(pgn).toContain('[Date "2026.11.09"]');
    expect(pgn).toContain('[Event "Liga"]');
    expect(pgn).toContain('[Round "3"]');
    expect(pgn).toContain('[Result "1-0"]');
    expect(pgn).toContain('1. e4 c5 (1... e5) 2. Nf3 1-0');
    expect(pgn).not.toContain('SetUp');
    const back = parsePgnTree(pgn)!;
    expect(mainline(back.root).map(n => n.san)).toEqual(['e4', 'c5', 'Nf3']);
    expect(back.root.children[0].children.map(n => n.san)).toEqual(['c5', 'e5']);
  });

  it('nur Hauptlinie, wenn gewünscht', () => {
    expect(treeToPgn(tree().root, D(), { mainlineOnly: true })).toContain('1. e4 c5 2. Nf3 1-0');
  });

  it('abweichende Startstellung: SetUp + FEN, Schwarz am Zug mit „…"', () => {
    const fen = '4k3/8/8/8/8/8/4P3/4K3 b - - 0 10';
    const root = createRoot(fen);
    playSan(root, 'Kd7');
    const pgn = treeToPgn(root, D({ result: '*' }));
    expect(isStandardStart(root)).toBeFalse();
    expect(pgn).toContain('[SetUp "1"]');
    expect(pgn).toContain(`[FEN "${fen}"]`);
    expect(pgn).toContain('10... Kd7 *');
    expect(parsePgnTree(pgn)!.root.fen).toBe(fen);
  });

  it('Symbole als NAG, Kommentar in Klammern, danach wieder mit Zugnummer', () => {
    const { root, e4, c5 } = tree();
    e4.glyph = '!';
    c5.evaluation = '±';
    c5.comment = 'gut {genug}';
    expect(treeToPgn(root, D())).toContain('1. e4 $1 c5 $16 {gut genug}');
  });

  it('Rundreise: Untervarianten, alle Symbole und Kommentare kommen unverändert zurück', () => {
    const root = createRoot(START);
    root.comment = 'Vorwort [%csl Gd4]';
    const add = (from: AnalysisNode, san: string, marks: Partial<AnalysisNode>) => Object.assign(playSan(from, san)!, marks);
    const e4 = add(root, 'e4', { glyph: '!', comment: 'ein recht langer Kommentar, der im PGN über mehrere Zeilen umbrochen wird [%cal Ge2e4,Rd2d4,Bg1f3,Yb1c3,Ge1g1,Rf1c4,Gd1h5,Ba2a4,Gh2h4]' });
    CALC_EVALS.forEach((evaluation, i) => add(e4, ['e5', 'c5', 'e6', 'c6', 'd5', 'd6', 'g6', 'b6', 'a6', 'Nf6', 'Nc6', 'h6', 'f5'][i], { evaluation }));
    const c5 = e4.children[1];
    CALC_GLYPHS.forEach((glyph, i) => add(c5, ['Nf3', 'c3', 'd4', 'Nc3', 'f4', 'b4'][i], { glyph, comment: `Variante ${i}` }));
    add(add(c5.children[0], 'd6', {}), 'd4', { comment: 'tief' });
    expect(e4.children.length).toBe(CALC_EVALS.length);

    const back = parsePgnTree(treeToPgn(root, D()))!;

    expect(toDto(back.root)).toEqual(toDto(root));
  });

  it('maskiert Anführungszeichen, leere Felder werden „?"', () => {
    const pgn = treeToPgn(createRoot(START), D({ white: 'a"b\\c', black: '  ', date: '' }));
    expect(pgn).toContain('[White "a\\"b\\\\c"]');
    expect(pgn).toContain('[Black "?"]');
    expect(pgn).toContain('[Date "????.??.??"]');
  });
});

/** Uhren `[%clk]` der geladenen Partie im Export (1.080.0). */
describe('treeToPgn mit Uhren', () => {
  const GAME = '[White "a"]\n[Black "b"]\n[TimeControl "5400+30"]\n\n'
    + '1. e4 {[%clk 1:31:00]} e5 {[%clk 1:24:00]} 2. Nf3 {[%clk 1:30:59]} Nc6 3. Bb5 {[%clk 1:29:00]} a6 {[%clk 1:20:00]} 1-0';

  function load() {
    const parsed = parsePgnTree(GAME)!;
    const ct = gameClockTimes(GAME, parsed.root, mainline(parsed.root))!;
    return { root: parsed.root, ct, headers: parsed.headers };
  }

  it('h:mm:ss wie der Server', () => {
    expect(clockText(5460)).toBe('1:31:00');
    expect(clockText(59)).toBe('0:00:59');
    expect(clockText(36000)).toBe('10:00:00');
  });

  it('schreibt die Uhr hinter jeden Hauptzug, Varianten ohne; Rundreise gibt dieselben Uhren', () => {
    const { root, ct, headers } = load();
    playSan(root.children[0], 'c5');                           // Variante 1... c5
    const pgn = treeToPgn(root, detailsFromHeaders(headers), { clocks: mainlineClocks(root, ct) });
    expect(pgn).toContain('[TimeControl "5400+30"]');
    expect(pgn.replace(/\s+/g, ' ')).toContain('1. e4 {[%clk 1:31:00]} e5 {[%clk 1:24:00]} (1... c5) 2. Nf3 {[%clk 1:30:59]} Nc6 3. Bb5');
    expect(pgn).not.toMatch(/c5 \{/);
    const orig = parsePgnText(GAME)[0], back = parsePgnText(pgn)[0];
    expect(back.clocks).toEqual(orig.clocks);
    expect(back.moves.map(m => m.san)).toEqual(orig.moves.map(m => m.san));
  });

  it('nur Hauptlinie (Speichern/Verein) behält die Uhren', () => {
    const { root, ct } = load();
    const pgn = treeToPgn(root, D(), { mainlineOnly: true, clocks: mainlineClocks(root, ct) });
    expect(parsePgnText(pgn)[0].clocks).toEqual(parsePgnText(GAME)[0].clocks);
  });

  it('eigene Züge abseits der Partie: Uhren nur bis zur Abweichung', () => {
    const { root, ct } = load();
    const e5 = root.children[0].children[0];
    const nc3 = playSan(e5, 'Nc3')!;                            // eigener Zug, zur Hauptlinie befördert
    e5.children.splice(e5.children.indexOf(nc3), 1);
    e5.children.unshift(nc3);
    playSan(nc3, 'Nc6');
    const pgn = treeToPgn(root, D(), { mainlineOnly: true, clocks: mainlineClocks(root, ct) });
    expect(pgn).toContain('1. e4 {[%clk 1:31:00]} e5 {[%clk 1:24:00]} 2. Nc3 Nc6 1-0');
    expect(parsePgnText(pgn)[0].clocks).toEqual({ 0: 5460, 1: 5040 });
  });

  it('ohne Uhren und ohne TimeControl unverändert', () => {
    const root = createRoot(START);
    playSan(playSan(root, 'e4')!, 'e5');
    expect(treeToPgn(root, D(), { clocks: new Map() })).toContain('1. e4 e5 1-0');
    expect(treeToPgn(root, D())).not.toContain('TimeControl');
  });
});

describe('detailsFromHeaders', () => {
  it('liest die Kopfdaten, Platzhalter bleiben leer', () => {
    expect(detailsFromHeaders({ White: 'A', Black: '?', Result: '0-1', Date: '2024.03.05', Event: '-', Round: '2' }))
      .toEqual(jasmine.objectContaining({ white: 'A', black: '', result: '0-1', date: '2024-03-05', event: '', round: '2' }));
  });

  it('ohne geladene Partie alles leer, Ergebnis offen', () => {
    expect(detailsFromHeaders(null)).toEqual(jasmine.objectContaining({ white: '', black: '', result: '*', date: '' }));
  });

  it('ein unvollständiges Datum bleibt erhalten, solange das Feld leer ist', () => {
    const d = detailsFromHeaders({ Date: '2024.??.??' });
    expect(d.date).toBe('');
    expect(treeToPgn(createRoot(START), { ...d, white: 'a', black: 'b' })).toContain('[Date "2024.??.??"]');
  });
});

describe('gameFileName', () => {
  it('nimmt Namen und Datum, ohne Namen „analyse"', () => {
    expect(gameFileName(D())).toBe('Anna_Berta_2026_11_09.pgn');
    expect(gameFileName(D({ white: '', black: '', date: '' }))).toBe('analyse.pgn');
  });
});

describe('pgnWithTree', () => {
  it('Kopfzeilen und Uhren der Partie, Züge aus dem Baum; der Server liest dieselbe Datei (SavedGameImportAnalysisTests)', () => {
    const root = parsePgnTree('{Vorwort} 1. e4 $1 {gut} (1. d4 $5 {Plan} 1... d5) 1... e5 $14 2. Nf3 *')!.root;
    expect(pgnWithTree('1. e4 e5 2. Nf3 *', root)).toBe('{Vorwort} 1. e4 $1 {gut} (1. d4 $5 {Plan} 1... d5) 1... e5 $14 2. Nf3 *\n');

    const game = '[White "Anna"]\n[WhiteFideId "1"]\n[Annotator "a \\"b\\""]\n[Result "1-0"]\n\n1. e4 {[%clk 1:30:00]} e5 {[%clk 1:29:00]} 2. Nf3 1-0\n';
    const text = pgnWithTree(game, root);
    expect(text).toContain('[White "Anna"]\n[WhiteFideId "1"]\n[Annotator "a \\"b\\""]\n[Result "1-0"]\n\n{Vorwort} 1. e4 $1');
    expect(text.replace(/\s+/g, ' ')).toContain('{[%clk 1:30:00]} {gut} (1. d4');
    expect(text).toMatch(/ 1-0\n$/);
  });
});

describe('treeToPgn — Formen und Kommentare aus dem Analyseraum (1.084.0)', () => {
  it('shapeTags: Kreise als [%csl], Pfeile als [%cal]', () => {
    expect(shapeTags([{ o: 'd5', color: 'G' }, { o: 'e7', d: 'e5', color: 'R' }, { o: 'g8', d: 'f6', color: 'B' }]))
      .toBe('[%csl Gd5][%cal Re7e5,Bg8f6]');
    expect(shapeTags([])).toBe('');
  });

  it('Formen + Kommentar + Symbol stehen hinter dem Zug, Ausgangsstellung vor dem ersten Zug; Rundreise über den PGN-Leser', () => {
    const { root, e4, c5 } = tree();
    e4.comment = 'Anna: Zentrum | Ben: ja';
    e4.glyph = '!';
    root.comment = 'Anna: Sizilianisch?';
    const shapes = new Map<typeof root, PgnShape[]>([
      [e4, [{ o: 'c7', d: 'c5', color: 'R' }]], [c5, [{ o: 'd4', color: 'G' }]], [root, [{ o: 'e2', d: 'e4', color: 'B' }]],
    ]);
    const pgn = treeToPgn(root, D(), { shapes });
    const text = pgn.replace(/\n/g, ' ');
    expect(text).toContain('{[%cal Be2e4] Anna: Sizilianisch?} 1. e4 $1 {[%cal Rc7c5] Anna: Zentrum | Ben: ja} 1... c5 {[%csl Gd4]}');
    const parsed = parsePgnText(pgn)[0];
    expect(parsed.moves.slice(0, 2).map(m => m.san)).toEqual(['e4', 'c5']);
    expect(parsed.comments[0]).toContain('Anna: Zentrum');
    expect(parsed.shapes?.[0]?.map(x => [x.orig, x.dest])).toEqual([['c7', 'c5']]);
    expect(parsed.shapes?.[-1]?.length).toBe(1);
  });
});
