import { Chess } from 'chess.js';
import { applyUci } from '../../shared/chess/puzzle-move.util';
import { StockfishResult, StockfishTopMove } from '../puzzles/stockfish.service';
import { EbookEngineLine, buildEngineLine } from './ebook-engine-line';
import { EngineLineEnd, isForcedOrPlainRecapture } from './ebook-engine-line-end';
import cases from './ebook-engine-line-end.cases.json';

const FORK = '8/1b6/p6k/4p1p1/4P1Pp/3P1R1P/1b4K1/8 w - - 0 1';
const FORK_LINE = 'f3f6 h6g7 f6b6 b2c1 b6b7 g7f6 b7a7'.split(' ');

/** Stockfish-Attrappe: spielt `line` ab `fen`; `second` = Bewertungen [bester, zweiter] je Löserzug. */
class LineEngine {
  readonly calls: string[] = [];
  mate?: number;
  crashOnTop = false;
  private readonly byFen = new Map<string, number>();
  constructor(fen: string, private readonly line: string[], private readonly second: Record<number, [number, number]> = {}) {
    const c = new Chess(fen);
    line.forEach((u, i) => { this.byFen.set(c.fen(), i); applyUci(c, u); });
  }
  async getBestMove(fen: string): Promise<StockfishResult> {
    const i = this.byFen.get(fen)!;
    this.calls.push(`best${i}`);
    return { move: this.line[i], eval: '', score: i === 0 && this.mate ? { mate: this.mate } : { cp: 600 } };
  }
  async getTopMoves(fen: string): Promise<StockfishTopMove[]> {
    const i = this.byFen.get(fen)!;
    this.calls.push(`top${i}`);
    if (this.crashOnTop) throw new Error('weg');
    const [a, b] = this.second[i];
    return [{ move: this.line[i], score: a }, { move: 'a1a1', score: b }];
  }
}

describe('Ende der Stockfish-Lösung', () => {
  // Dieselben Fälle rechnet EbookEngineLineEndTests.SharedCases im Server nach.
  for (const c of cases as unknown as { name: string; fen: string; line: string; top: Record<string, [string, number, number]>; keep: number; searched: number[] }[]) {
    it(`gemeinsamer Fall: ${c.name}`, () => {
      const line = c.line.split(' ');
      const end = new EngineLineEnd(c.fen);
      const searched: number[] = [];
      for (let i = 2; i < line.length; i += 2) {
        const t = c.top[i];
        if (!isForcedOrPlainRecapture(c.fen, line, i)) searched.push(i);
        if (end.judge(line, i, t ? [{ move: t[0], score: t[1] }, { move: 'a1a1', score: t[2] }] : [])) break;
      }
      expect(end.keep).toBe(c.keep);
      expect(searched).toEqual(c.searched);
    });
  }

  it('Buch 32, Problem 1: endet mit der Gabel Tb6, nach zwei mehrdeutigen Zügen wird nicht weitergerechnet', async () => {
    const e = new LineEngine(FORK, FORK_LINE, { 2: [436, 143], 4: [467, 439], 6: [525, 525] });
    expect(await buildEngineLine(e, FORK)).toEqual(['f3f6', 'h6g7', 'f6b6']);
    expect(e.calls).toEqual(['best0', 'best1', 'top2', 'best3', 'top4', 'best5', 'top6']);

    const early = new LineEngine(FORK, FORK_LINE, { 2: [436, 430], 4: [467, 439] });
    expect(await buildEngineLine(early, FORK)).toEqual(['f3f6']);
    expect(early.calls).toEqual(['best0', 'best1', 'top2', 'best3', 'top4']);
  });

  it('Matt-Linie bleibt ganz und kostet keine Eindeutigkeitsprüfung', async () => {
    const fen = '7k/8/8/8/8/8/R7/1R4K1 w - - 0 1';   // 1.Ta7 Kg8 2.Tb8#
    const e = new LineEngine(fen, ['a2a7', 'h8g8', 'b1b8']);
    e.mate = 2;
    expect(await buildEngineLine(e, fen)).toEqual(['a2a7', 'h8g8', 'b1b8']);
    expect(e.calls.some(c => c.startsWith('top'))).toBeFalse();
  });

  it('Eindeutigkeitsprüfung scheitert: die volle Linie bleibt, ohne weitere Versuche', async () => {
    const e = new LineEngine(FORK, FORK_LINE);
    e.crashOnTop = true;
    expect(await buildEngineLine(e, FORK)).toEqual(FORK_LINE);
    expect(e.calls.filter(c => c.startsWith('top'))).toEqual(['top2']);
  });

  it('reset() bricht die Suche ab, meldet keinen Fehler und lässt sofort die nächste Linie zu', async () => {
    const signals: AbortSignal[] = [];
    const failed = jasmine.createSpy('failed');
    const hang = (_f: string, _d?: number, s?: AbortSignal) => new Promise<StockfishResult>((_, reject) => {
      signals.push(s!);
      s!.addEventListener('abort', () => reject('aborted'));
    });
    const deps = { stockfish: { getBestMove: hang, getTopMoves: async () => [] as StockfishTopMove[] }, failed, changed: () => {} };
    const l = new EbookEngineLine(deps);
    const first = l.compute(FORK, []);
    expect(l.busy()).toBeTrue();
    l.reset();
    expect(signals[0].aborted).toBeTrue();
    expect(l.busy()).toBeFalse();
    deps.stockfish = new LineEngine(FORK, FORK_LINE, { 2: [436, 143], 4: [467, 439], 6: [525, 525] }) as never;
    const second = l.compute(FORK, []);
    expect(await first).toBeFalse();
    expect(l.busy()).toBeTrue();   // der abgebrochene Lauf räumt den neuen nicht ab
    expect(await second).toBeTrue();
    expect(l.line()).toEqual(['f3f6', 'h6g7', 'f6b6']);
    expect(failed).not.toHaveBeenCalled();
  });
});
