import { Chess } from 'chess.js';
import { PlanChapter, PlanEvent, PlanLine, PlanRule } from './plans.models';
import {
  blackPly, boardFen, featureText, fenAt, lastMoveAt, ownOrigins, pieceAtStart, pieceOverview, ruleGroups, sequence, spotOf,
  targetNote, withReasons,
} from './plans.util';

/** Eine erfundene Linie aus SAN-Zügen, mit Feldern und Stellung je Halbzug wie vom Server. */
export function testLine(gameIndex: number, name: string, sans: string): PlanLine {
  const chess = new Chess();
  const moves = sans.split(' ').map(san => {
    const m = chess.move(san);
    return { san: m.san, from: m.from, to: m.to, fen: chess.fen().split(' ')[0] };
  });
  return { gameIndex, number: gameIndex + 1, name, moves };
}

export function testRule(part: Partial<PlanRule>): PlanRule {
  return {
    key: 'k', group: 'g', kind: 'where', san: 'Be7', negated: false, hits: 2, total: 2, missed: 0, base: 0, level: 0,
    weak: false, evidence: [], exceptions: [], counter: [], otherwise: [], ...part,
  };
}

/**
 * Erfundenes Kapitel für Schwarz, drei Linien, gemeinsamer Anfang 1.d4 d5 2.c4 e6. Der Läufer f8 geht nach e7, wenn der
 * weiße Springer auf c3 steht (Linien 0 und 2), sonst mit Schach nach b4 (Linie 1).
 */
export function testChapter(): PlanChapter {
  const ev = (origin: string, piece: string, san: string, ply: number, lines: number[]): PlanEvent =>
    ({ origin, piece, san, ply, first: true, lines });
  return {
    chapter: 'Erfundenes Kapitel', color: 'b', commonPlies: 4, skippedLines: 0, truncated: false,
    lines: [
      testLine(0, 'Linie A', 'd4 d5 c4 e6 Nc3 Nf6 Bg5 Be7'),
      testLine(1, 'Linie B', 'd4 d5 c4 e6 Nf3 Nf6 g3 Bb4+'),
      testLine(2, '?', 'd4 d5 c4 e6 Nc3 Nf6 Nf3 Be7'),
    ],
    events: [
      ev('d7', 'P', 'd5', 1, [0, 1, 2]), ev('e7', 'P', 'e6', 3, [0, 1, 2]),
      ev('g8', 'N', 'Nf6', 5, [0, 2]), ev('g8', 'N', 'Nf6', 5, [1]),
      ev('f8', 'B', 'Be7', 7, [0]), ev('f8', 'B', 'Be7', 7, [2]), ev('f8', 'B', 'Bb4+', 7, [1]),
    ],
    rules: [
      testRule({ key: 'w|f8|Be7|o:Nc3|+', group: 'w|f8|Be7', origin: 'f8', piece: 'B', feature: 'o:Nc3',
        evidence: [{ line: 0, ply: 7, lines: 1 }, { line: 2, ply: 7, lines: 1 }], counter: [{ line: 1, ply: 7, lines: 1 }], otherwise: ['Bb4+'] }),
      testRule({ key: 'w|f8|Bb4+|o:Nc3|-', group: 'w|f8|Bb4+', origin: 'f8', piece: 'B', san: 'Bb4+', feature: 'o:Nc3', negated: true,
        hits: 1, total: 1, level: 2, weak: true }),
      testRule({ key: 'r|Nc3|Nf6', group: 'r|Nc3', kind: 'reply', san: 'Nf6', other: 'Nc3', hits: 2, total: 2, level: 1 }),
    ],
  };
}

describe('Pläne: Hilfsfunktionen', () => {
  it('Stellung und letzter Zug einer Stelle, Grundstellung vor dem ersten Zug', () => {
    const c = testChapter();
    expect(fenAt(c, 0, 1)).toBe('rnbqkbnr/ppp1pppp/8/3p4/3P4/8/PPP1PPPP/RNBQKBNR w - - 0 1');
    expect(fenAt(c, 0, -1)).toBe(boardFen('rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR'));
    expect(lastMoveAt(c, 1, 7)).toEqual(['f8', 'b4']);
    expect(lastMoveAt(c, 1, -1)).toBeUndefined();
    expect(blackPly(0)).toBeFalse();
    expect(blackPly(7)).toBeTrue();
  });

  it('Zugfolge trägt Zugnummern: „3.“ vor Weiß, „3…“ nur vor einem schwarzen Zug am Anfang', () => {
    const c = testChapter();
    expect(sequence(c, 0, 4, 7).map(p => p.text + p.san)).toEqual(['3.Nc3', 'Nf6', '4.Bg5', 'Be7']);
    expect(sequence(c, 0, 5, 6).map(p => p.text + p.san)).toEqual(['3…Nf6', '4.Bg5']);
    expect(sequence(c, 0, 6, 99).length).toBe(2);
  });

  it('Merkmale: eigene, gegnerische, verneinte und der letzte Zug', () => {
    expect(featureText('o:O-O', false, 'b')).toEqual({ key: 'plans.feature.white.short', params: {} });
    expect(featureText('o:O-O-O', true, 'w')).toEqual({ key: 'plans.feature.black.longNot', params: {} });
    expect(featureText('o:K', false, 'b')).toEqual({ key: 'plans.feature.white.kingHome', params: { square: 'e1' } });
    expect(featureText('m:K', true, 'b')).toEqual({ key: 'plans.feature.me.kingHomeNot', params: { square: 'e8' } });
    expect(featureText('o:Bf4', false, 'b')).toEqual({ key: 'plans.feature.white.B', params: { square: 'f4' } });
    expect(featureText('m:Nd7', true, 'b')).toEqual({ key: 'plans.feature.me.NNot', params: { square: 'd7' } });
    expect(featureText('z:Nf3', false, 'b')).toEqual({ key: 'plans.feature.justPlayed', params: {}, move: 'Nf3' });
  });

  it('Regeln je Entscheidung, nur bis zur Reglerstellung', () => {
    const rules = testChapter().rules;
    expect(ruleGroups(rules, 0).map(g => g.group)).toEqual(['w|f8|Be7']);
    expect(ruleGroups(rules, 2).map(g => g.group)).toEqual(['w|f8|Be7', 'w|f8|Bb4+', 'r|Nc3']);
    const both = [...rules, testRule({ key: 'x', group: 'w|f8|Be7', level: 1 })];
    expect(ruleGroups(both, 1).find(g => g.group === 'w|f8|Be7')!.rules.length).toBe(2);
  });

  it('Übersicht einer Figur: Zielfelder nach Häufigkeit, Linien, Zugnummern', () => {
    const c = testChapter();
    const bishop = pieceOverview(c, 'f8');
    expect(bishop.piece).toBe('B');
    expect(bishop.firstCount).toBe(3);
    expect(bishop.neverLines).toBe(0);
    expect(bishop.first.map(t => [t.san, t.to, t.events.length, t.lines, t.minMove, t.maxMove]))
      .toEqual([['Be7', 'e7', 2, 2, 4, 4], ['Bb4+', 'b4', 1, 1, 4, 4]]);
    expect(spotOf(bishop.first[0].events[0])).toEqual({ line: 0, ply: 7, lines: 1 });

    const rook = pieceOverview(c, 'a8');
    expect([rook.piece, rook.firstCount, rook.neverLines]).toEqual(['R', 0, 3]);
  });

  it('spätere Züge derselben Figur stehen getrennt von den ersten', () => {
    const c = testChapter();
    c.lines[0] = testLine(0, 'Linie A', 'd4 d5 c4 e6 Nc3 Nf6 Bg5 Be7 e3 Bb4');
    c.events.push({ origin: 'f8', piece: 'B', san: 'Bb4', ply: 9, first: false, lines: [0] });
    const bishop = pieceOverview(c, 'f8');
    expect(bishop.first.length).toBe(2);
    expect(bishop.later.map(t => [t.from, t.to, t.san])).toEqual([['e7', 'b4', 'Bb4']]);
  });

  it('warum ein Zielfeld keine Regel hat', () => {
    const c = testChapter();
    const bishop = pieceOverview(c, 'f8');
    expect(targetNote(bishop, bishop.first[0])).toBe('none');
    expect(targetNote(bishop, bishop.first[1])).toBe('single');
    const pawn = pieceOverview(c, 'd7');
    expect(targetNote(pawn, pawn.first[0])).toBe('only');
    const many = { ...bishop, firstCount: 5, first: [{ ...bishop.first[0], events: Array(4).fill(bishop.first[0].events[0]) }, bishop.first[1]] };
    expect(targetNote(many, many.first[0])).toBe('usual');
    expect(targetNote(many, { ...many.first[1], san: 'Bxb4', events: many.first[0].events.slice(0, 2) })).toBe('capture');
  });

  it('Ausgangsfelder der trainierten Seite', () => {
    expect(ownOrigins('b').slice(0, 3)).toEqual(['a8', 'b8', 'c8']);
    expect(ownOrigins('w')[15]).toBe('h2');
    expect(['e1', 'd8', 'a1', 'c8', 'g1', 'b7'].map(pieceAtStart)).toEqual(['K', 'Q', 'R', 'B', 'N', 'P']);
  });
});

/** Der Turm von h1 geht einmal aus der Rochade (f1) und einmal von h1 nach e1. */
describe('erster Zug des Turms vor und nach der Rochade', () => {
  it('ist ein Zielfeld', () => {
    const chapter: PlanChapter = {
      ...testChapter(), color: 'w', commonPlies: 0,
      lines: [
        testLine(0, 'mit Rochade', 'e4 e5 Nf3 Nc6 Bc4 Bc5 O-O Nf6 Re1 d6'),
        testLine(1, 'ohne', 'd4 d5 Nf3 Nf6 g3 g6 Bg2 Bg7 Kf1 O-O Kg1 a6 h4 a5 Kh2 h6 Re1 b6'),
      ],
      events: [[8, 0], [16, 1]].map(([ply, line]) => ({ origin: 'h1', piece: 'R', san: 'Re1', ply, first: true, lines: [line] })),
    };
    const o = pieceOverview(chapter, 'h1');
    expect(o.first.map(t => [t.san, t.events.length, t.lines])).toEqual([['Re1', 2, 2]]);
    expect(targetNote(o, o.first[0])).toBe('only');
  });
});

describe('withReasons', () => {
  it('macht aus jeder anderen Begründung eine Regel mit eigener Kennung und denselben Belegen', () => {
    const rule = testRule({ key: 'a', feature: 'm:Pd4', negated: true, hits: 3, evidence: [{ line: 0, ply: 4, lines: 1 }],
      same: [{ key: 'b', feature: 'o:Pg6', negated: true }] });
    const rules = withReasons({ ...testChapter(), rules: [rule, testRule({ key: 'c' })] }).rules;
    expect(rules.map(r => r.key)).toEqual(['a', 'b', 'c']);
    expect(rules[1]).toEqual({ ...rules[0], key: 'b', feature: 'o:Pg6' });
  });
});
