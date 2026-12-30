import { Chess } from 'chess.js';
import { boardDistance } from './endgame-bot';
import { EndgameTables, distanceToMate, isLoose, maxima, tablesFor } from './endgame-tables';
import { EndgameTablesService } from './endgame-tables.service';
import { randomStart } from './endgame-start';
import { seeded } from '../../testing/seeded-random';

describe('Endspieltabellen', () => {
  const q = tablesFor('q'), rr = tablesFor('rr');
  const all: EndgameTables = { ...q, ...rr, ...tablesFor('bb'), ...tablesFor('bn') };

  it('Höchstwerte mit Weiß am Zug: Dame 10, Turm 16, zwei Türme 7, Läuferpaar 19, Läufer und Springer 33', () => {
    expect(maxima(all.q!)[0]).toBe(10);
    expect(maxima(all.r!)[0]).toBe(16);
    expect(maxima(all.rr!)[0]).toBe(7);
    expect(maxima(all.bb!)[0]).toBe(19);
    expect(maxima(all.bn!)[0]).toBe(33);
  });

  it('zwei Türme: die längsten Stellungen stimmen mit der Lichess-Endspieldatenbank überein (dtm 13 Halbzüge = Matt in 7)', () => {
    for (const fen of ['8/5R2/8/4k3/8/8/8/5R1K w - - 0 1', '8/8/8/3k4/4R2K/8/7R/8 w - - 0 1', '8/8/8/3k4/8/2R5/R7/K7 w - - 0 1'])
      expect(boardDistance(new Chess(fen), all)).withContext(fen).toBe(7);
  });

  it('jeder Wert folgt aus den Werten nach den Zügen, die chess.js erzeugt', () => {
    const random = seeded(7);
    for (const m of ['q', 'r', 'rr', 'bb', 'bn'] as const) for (let i = 0; i < 60; i++) {
      const chess = new Chess(randomStart(all[m]!, i % 2 === 0, random).fen);
      const white = boardDistance(chess, all)!;
      const after = (c: Chess) => c.moves().map(mv => { c.move(mv); const d = c.isCheckmate() ? 0 : c.isDraw() ? null : boardDistance(c, all); c.undo(); return d; });
      const replies = after(chess).filter(d => d !== null) as number[];
      expect(Math.min(...replies) + 1).withContext(chess.fen()).toBe(white);
      for (const mv of chess.moves().slice(0, 4)) {
        chess.move(mv);
        if (!chess.isGameOver()) {
          const d = after(chess);
          expect(boardDistance(chess, all)).withContext(chess.fen()).toBe(d.includes(null) ? null : Math.max(...d as number[]));
        }
        chess.undo();
      }
    }
  });

  it('kennt Matt, Patt und die hängende Figur; Könige nebeneinander gibt es nicht', () => {
    const at = (fen: string) => boardDistance(new Chess(fen), all);
    expect(at('k7/1Q6/2K5/8/8/8/8/8 b - - 0 1')).toBe(0);      // matt
    expect(at('k7/2Q5/2K5/8/8/8/8/8 b - - 0 1')).toBeNull();   // patt
    expect(at('8/8/8/3kQ3/8/8/8/K7 b - - 0 1')).toBeNull();    // Dame hängt
    expect(distanceToMate(all.q!, { wk: 0, bk: 1, pieces: [40] }, 'w')).toBeNull();
  });

  it('erkennt ungedeckte Figuren neben dem König', () => {
    expect(isLoose('r', { wk: 0, bk: 36, pieces: [35] })).toBeTrue();
    expect(isLoose('r', { wk: 27, bk: 36, pieces: [35] })).toBeFalse();
    expect(isLoose('rr', { wk: 0, bk: 36, pieces: [35, 32] })).toBeFalse();   // Turm a5 deckt Turm d5
    expect(isLoose('r', { wk: 0, bk: 36, pieces: [56] })).toBeFalse();
    expect(isLoose('bn', { wk: 0, bk: 36, pieces: [35, 18] })).toBeFalse();   // Springer c3 deckt Läufer d5
    expect(isLoose('bn', { wk: 0, bk: 36, pieces: [35, 19] })).toBeTrue();
  });
});

describe('EndgameTablesService', () => {
  class NoWorker extends EndgameTablesService { calls = 0; protected override createWorker(): Worker | null { this.calls++; return null; } }
  class BrokenWorker extends EndgameTablesService {
    protected override createWorker(): Worker | null {
      const w = { onerror: null as ((e: ErrorEvent) => void) | null, postMessage: () => setTimeout(() => w.onerror?.(new ErrorEvent('error'))), terminate: () => undefined };
      return w as unknown as Worker;
    }
  }

  it('rechnet im Worker und liefert dieselbe Tabelle wie im Hauptthread', async () => {
    const t = await new EndgameTablesService().load('rr');
    const main = tablesFor('rr');
    expect(Object.keys(t).sort()).toEqual(['r', 'rr']);
    expect(maxima(t.rr!)).toEqual(maxima(main.rr!));
    expect(t.r!.white).toEqual(main.r!.white);
  }, 60_000); // zwei volle Tabellen, unter Last weit über den üblichen 5 s
  it('rechnet je Thema nur einmal', async () => {
    const s = new NoWorker();
    expect(await s.load('q')).toBe(await s.load('q'));
    expect(s.calls).toBe(1);
  });
  it('lädt der Worker nicht, rechnet der Hauptthread', async () => {
    expect(maxima((await new BrokenWorker().load('q')).q!)[0]).toBe(10);
  });
});
