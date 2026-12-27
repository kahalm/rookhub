import { Chess } from 'chess.js';
import { of } from 'rxjs';
import { TablebaseResult } from '../analysis/tablebase.service';
import { seeded } from '../../testing/seeded-random';
import { chooseDuelMove, chooseHumanMove, chooseTrickyMove } from './endgame-duel-bot';
import { DuelGame } from './endgame-duel';
import { DUEL_POSITIONS, ENDGAME_DUELS, duelById, duelStart, transformed } from './endgame-duels';
import { EndgameOracle, TRICK_CANDIDATES, JudgedMove, Outcome, OracleUnavailable, TableOracle, TablebaseOracle, Verdict } from './endgame-oracle';
import { QR_DRAW, queenRookTables } from './endgame-queen-rook';

describe('Endspiele mit Figuren auf beiden Seiten', () => {
  const tables = queenRookTables();
  const oracle = new TableOracle(tables);
  const PHILIDOR = '1k6/1r6/2K5/Q7/8/8/8/8';

  it('Dame gegen Turm: Höchstwert 35 mit Weiß am Zug, Philidor Matt in 10 (dtm 19) und im Zugzwang Matt in 7 (dtm 14)', async () => {
    expect(tables.qr.white.reduce((x, v) => v < 100 && v > x ? v : x, 0)).toBe(35);
    expect(tables.qr.white).toContain(QR_DRAW);
    const w = await oracle.judge(`${PHILIDOR} w - - 0 1`), b = await oracle.judge(`${PHILIDOR} b - - 0 1`);
    expect([w.outcome, w.mate]).toEqual([1, 10]);
    expect([b.outcome, b.mate]).toEqual([-1, 7]);
  });

  it('jeder Wert folgt aus den Werten nach den Zügen, die chess.js erzeugt', async () => {
    const random = seeded(5);
    let checked = 0;
    while (checked < 300) {
      const [K, k, q, r] = Array.from({ length: 4 }, () => Math.floor(random() * 64));
      if (new Set([K, k, q, r]).size < 4) continue;
      const cells = Array(64).fill('1'); cells[K] = 'K'; cells[k] = 'k'; cells[q] = 'Q'; cells[r] = 'r';
      const side = random() < 0.5 ? 'w' : 'b';
      const board = [7, 6, 5, 4, 3, 2, 1, 0].map(y => cells.slice(y * 8, y * 8 + 8).join('').replace(/1+/g, m => `${m.length}`)).join('/');
      let chess: Chess;
      try { chess = new Chess(`${board} ${side} - - 0 1`); } catch { continue; }
      if (chess.isAttacked(chess.findPiece({ type: 'k', color: side === 'w' ? 'b' : 'w' })[0], side) || !chess.moves().length) continue;
      const v = await oracle.judge(chess.fen());
      const top = Math.max(...v.moves.map(m => m.outcome));
      const mates = v.moves.filter(m => m.outcome === top).map(m => m.mate!);
      expect(v.outcome).withContext(chess.fen()).toBe(top as Outcome);
      expect(v.mate).withContext(chess.fen()).toBe(top === 0 ? null : top > 0 ? Math.min(...mates) + 1 : Math.max(...mates));
      checked++;
    }
  });

  it('bestes Spiel gewinnt genau in der kürzesten Zeit, und das Schlagen des Turms beendet die Übung', async () => {
    const g = new DuelGame({ fen: `${PHILIDOR} w - - 0 1`, user: 'w' }, oracle);
    await g.advance();
    expect(g.goal).toBe('win');
    while (!g.end) {
      const v = await oracle.judge(g.fen);
      const best = v.moves.filter(m => m.outcome === 1).sort((a, b) => a.mate! - b.mate!)[0];
      expect(g.play(best.from, best.to)).toBeTrue();
      expect(g.mistake).toBeNull();
      await g.advance(() => 0);
    }
    expect(g.end.result).toBe('won');
    expect([g.total, g.par]).toEqual([10, 10]);
  });

  it('meldet den Zug, der den Gewinn verschenkt, und spielt ab dort noch einmal', async () => {
    const start = `${PHILIDOR} w - - 0 1`;
    const g = new DuelGame({ fen: start, user: 'w' }, oracle);
    await g.advance();
    const bad = (await oracle.judge(start)).moves.find(m => m.outcome < 1)!;
    g.play(bad.from, bad.to);
    expect(g.mistake?.san).toBe(bad.san);
    expect(g.mistake!.right.length).toBeGreaterThan(0);
    expect(g.mistake!.right).not.toContain(bad.san);
    g.goOn();
    await g.advance(() => 0);
    expect(g.mistakes.length).toBe(1);
    g.takeBack(g.mistakes[0]);
    await g.advance();
    expect(g.fen).toBe(start);
    expect([g.ready, g.takebacks, g.mistakes.length]).toEqual([true, 1, 0]);
  });

  it('nach „Weiterspielen“ gilt die neue Lage als Aufgabe, das Ziel der Partie bleibt', async () => {
    const start = `${PHILIDOR} w - - 0 1`;
    const g = new DuelGame({ fen: start, user: 'w' }, oracle);
    await g.advance();
    expect(g.task).toBe('win');
    for (const bad of (await oracle.judge(start)).moves.filter(m => m.outcome === 0)) {
      g.play(bad.from, bad.to);
      expect(g.task).toBeNull();
      g.goOn();
      await g.advance(() => 0);
      if (!g.end) break;
      g.takeBack(); await g.advance();
    }
    expect([g.end, g.task, g.goal]).toEqual([null, 'hold', 'win']);
  });

  it('Durchhalten: der Turm verliert, gezählt werden die Züge bis zum Matt gegen die beste Verteidigung', async () => {
    const g = new DuelGame({ fen: `${PHILIDOR} b - - 0 1`, user: 'b' }, oracle);
    await g.advance();
    expect([g.goal, g.par]).toEqual(['resist', 7]);
    const worst = (await oracle.judge(g.fen)).moves.sort((a, b) => a.mate! - b.mate!)[0];
    g.play(worst.from, worst.to);
    expect(g.mistake).toBeNull();
    while (!g.end) {
      await g.advance(() => 0);
      if (g.end) break;
      const m = (await oracle.judge(g.fen)).moves[0];
      g.play(m.from, m.to);
    }
    expect(g.end!.result).toBe('lost');
    expect(g.total!).toBeLessThanOrEqual(7);
    expect(g.passed).toBeFalse();
  });

  it('Startstellungen halten ihre Art ein: Züge bis Matt, dritte Reihe, Seite am Zug', async () => {
    const random = seeded(3), duel = duelById('queen-rook')!;
    for (const side of ['strong', 'weak'] as const) for (const kind of duel.kinds[side]) for (let i = 0; i < 8; i++) {
      const s = duelStart(duel, side, kind, oracle, random);
      const v = await oracle.judge(s.fen);
      expect(s.fen.split(' ')[1]).toBe(s.user);
      expect(v.outcome).withContext(s.fen).toBe(side === 'strong' ? 1 : kind === 'critical' ? 0 : -1);
      if (kind === 'critical') expect(v.moves.filter(m => m.outcome === v.outcome).length).withContext(s.fen).toBe(1);
      if (kind === 'hard') expect(v.mate!).toBeGreaterThanOrEqual(28);
      if (kind === 'random') expect(v.mate!).toBeGreaterThanOrEqual(12);
      if (kind === 'third') expect(new Chess(s.fen).findPiece({ type: 'r', color: 'b' })[0][1]).toBe('6');
      if (kind === 'philidor') expect(v.mate).toBe(side === 'strong' ? 10 : 7);
    }
  });

  it('jede feste Stellung ist legal, hat die richtige Seite am Zug und bleibt gespiegelt legal; jede Art hat Stellungen', () => {
    for (const [key, list] of Object.entries(DUEL_POSITIONS)) for (const fen of list) for (let n = 0; n < 8; n++) {
      const chess = new Chess(transformed(fen, n));
      expect(chess.turn()).withContext(key).toBe(key.includes('-strong-') ? 'w' : 'b');
      expect(chess.moves().length).toBeGreaterThan(0);
      expect(chess.board().flat().filter(Boolean).length).toBe(key.startsWith('queen-') ? 4 : 5);
    }
    for (const d of ENDGAME_DUELS.filter(x => !x.local)) for (const side of ['strong', 'weak'] as const) for (const kind of d.kinds[side].filter(k => k !== 'anyway'))
      expect(DUEL_POSITIONS[`${d.id}-${side}-${kind}`]?.length).withContext(kind).toBeGreaterThan(0);
  });

  it('nach „Neue Stellung“ kommt nicht dieselbe noch einmal', () => {
    const duel = duelById('rook-bishop')!, random = seeded(1);
    let fen = '';
    for (let i = 0; i < 30; i++) { const next = duelStart(duel, 'strong', 'philidor', null, random, fen).fen; expect(next).not.toBe(fen); fen = next; }
  });

  describe('Remis-Endspiele: fehlbarer Bot', () => {
    const FEN = '4k3/R7/8/3K4/3B4/8/8/3r4 b - - 0 1';
    const m = (from: string, to: string, outcome: Outcome, mate: number | null = null): JudgedMove => ({ from, to, san: `${from}${to}`, outcome, mate });
    const tight: Verdict = { outcome: 0, mate: null, moves: [m('e8', 'd8', 0), m('e8', 'f8', -1, 9), m('d1', 'd2', -1, 21), m('d1', 'd3', -1, 5)] };

    it('Verteidiger: patzt nach Stärke und Enge der Stellung, und zwar mit dem Zug, der am spätesten verliert', () => {
      const chess = new Chess(FEN);
      expect(chooseHumanMove(chess, tight, 'easy', () => 0.59)!.to).toBe('d2');    // 0,8 × 3/4
      expect(chooseHumanMove(chess, tight, 'medium', () => 0.59)!.to).toBe('d8');
      expect(chooseHumanMove(chess, tight, 'strong', () => 0.11)!.to).toBe('d2');  // 0,15 × 3/4
      expect(chooseHumanMove(chess, tight, 'strong', () => 0.12)!.to).toBe('d8');
      expect(chooseHumanMove(chess, { ...tight, moves: [tight.moves[0]] }, 'easy', () => 0)!.to).toBe('d8');
    });

    it('stellt den Turm nie einfach ein', () => {
      const v: Verdict = { outcome: 0, mate: null, moves: [m('e8', 'd8', 0), m('d1', 'd4', -1, 30), m('d1', 'c1', -1, 5)] };   // Txd4+ Kxd4
      expect(chooseHumanMove(new Chess(FEN), v, 'easy', () => 0)!.to).toBe('c1');
      expect(chooseHumanMove(new Chess(FEN), { ...v, moves: v.moves.slice(0, 2) }, 'easy', () => 0)!.to).toBe('d8');
    });

    it('mit der Mehrfigur verschenkt er nie das Remis', () => {
      const chess = new Chess(FEN.replace(' b ', ' w '));
      const v: Verdict = { outcome: 0, mate: null, moves: [m('a7', 'b7', 0), m('d5', 'd6', -1, 8), m('a7', 'c7', 0)] };
      for (let i = 0; i < 20; i++) expect(chooseHumanMove(chess, v, 'easy')!.outcome).toBe(0);
    });

    it('„Trotzdem gewinnen“: der Bot beginnt, sein Patzer wird als Chance gemerkt, und nur ein Sieg zählt als geschafft', async () => {
      const after: Verdict = { outcome: 1, mate: 21, moves: [m('a7', 'a8', 1, 20), m('a7', 'b7', 0)] };
      const slips: EndgameOracle = { judge: fen => Promise.resolve(fen.includes(' b ') ? tight : after) };
      const g = new DuelGame({ fen: FEN, user: 'w', goal: 'try' }, slips, (c, v) => chooseHumanMove(c, v, 'easy', () => 0));
      await g.advance();
      expect(g.chances.map(c => [c.no, c.san])).toEqual([[1, 'd1d2']]);
      expect([g.goal, g.ready, g.passed]).toEqual(['try', true, false]);
      expect(g.task).withContext('verrät die Chance nicht').toBe('try');
      g.play('a7', 'b7');
      expect(g.mistake?.before).toBe(1);
      expect(g.onlyMoves).toEqual({ found: 0, all: 1 });
      g.takeBack();
      expect(g.chances.length).toBe(1);
      await g.advance();
      g.play('a7', 'a8');
      expect(g.onlyMoves).toEqual({ found: 1, all: 1 });
    });

    it('Startstellungen für „Trotzdem gewinnen“ sind die Remisstellungen der Verteidigung', () => {
      for (const id of ['rook-bishop', 'rook-knight']) {
        const s = duelStart(duelById(id)!, 'strong', 'anyway', null, seeded(4));
        expect([s.user, s.goal, s.fen.split(' ')[1]]).toEqual(['w', 'try', 'b']);
      }
    });
  });

  it('50-Züge-Regel: ein Matt, das nicht mehr hineinpasst, gilt nur als theoretisch', async () => {
    const at = async (clock: number, san: string) => {
      const g = new DuelGame({ fen: `3r4/8/8/8/5KQ1/8/8/4k3 b - - ${clock} 60`, user: 'b' }, oracle);
      await g.advance();
      const m = (await oracle.judge(g.fen)).moves.find(x => x.san === san)!;
      g.play(m.from, m.to);
      return { g, m, left: 100 - Number(g.fen.split(' ')[4]) };
    };
    const tight = await at(90, 'Rd3');
    expect(tight.m.mate).toBe(22);
    expect([tight.g.mistake!.after, tight.g.mistake!.afterLate, tight.g.mistake!.beforeLate]).toEqual([-1, true, false]);
    tight.g.goOn(); await tight.g.advance(() => 0);
    expect([tight.g.task, tight.g.late]).toEqual(['resist', true]);
    // Matt in 22 des Gegners am Zug braucht 43 Halbzüge: nach dem Zug darf der Zähler auf höchstens 57 stehen.
    expect((await at(56, 'Rd3')).g.mistake!.afterLate).toBeFalse();
    expect((await at(57, 'Rd3')).g.mistake!.afterLate).toBeTrue();
  });

  it('50-Züge-Regel: Hinweis, wenn die Züge für den Gewinn nicht mehr reichen', async () => {
    const mate = (await oracle.judge(`${PHILIDOR} w - - 0 1`)).mate!;
    const late = async (clock: number) => { const g = new DuelGame({ fen: `${PHILIDOR} w - - ${clock} 60`, user: 'w' }, oracle); await g.advance(); return g; };
    expect((await late(100 - (2 * mate - 1))).late).toBeFalse();
    const g = await late(100 - (2 * mate - 1) + 1);
    expect([g.late, g.task]).toEqual([true, 'win']);
    const bad = (await oracle.judge(g.fen)).moves.find(m => m.outcome === 0 && !m.san.includes('x'))!;
    g.play(bad.from, bad.to);
    expect(g.mistake!.beforeLate).toBeTrue();
  });

  it('kippt das Urteil, ohne dass jemand falsch zog („cursed“), gilt das alte weiter', async () => {
    const START = '4k3/R7/8/3K4/3B4/8/8/3r4 b - - 0 1';
    const j = (from: string, to: string, san: string, outcome: Outcome, mate: number | null = null): JudgedMove => ({ from, to, san, outcome, mate });
    const byBoard: Record<string, Verdict> = {
      '4k3/R7/8/3K4/3B4/8/8/3r4': { outcome: 0, mate: null, moves: [j('e8', 'd8', 'Kd8', 0)] },
      '3k4/R7/8/3K4/3B4/8/8/3r4': { outcome: 1, mate: 60, moves: [j('d5', 'c6', 'Kc6', 1, 60), j('a7', 'a1', 'Ra1', 0)] },
      '3k4/R7/2K5/8/3B4/8/8/3r4': { outcome: -1, mate: 59, moves: [j('d1', 'c1', 'Rc1+', -1, 59), j('d1', 'd4', 'Rxd4', -1, 40)] },
    };
    const judge = jasmine.createSpy('judge').and.callFake((fen: string) => Promise.resolve(byBoard[fen.split(' ')[0]]));
    const g = new DuelGame({ fen: START, user: 'b' }, { judge }, (_, v) => v.moves[0]);
    await g.advance();
    g.play('e8', 'd8'); await g.advance();
    expect(g.moves.map(m => m.san)).toEqual(['Kd8', 'Kc6']);
    expect([g.task, g.chances.length]).toEqual(['hold', 0]);
    g.play('d1', 'c1');
    expect([g.mistake, g.mistakes.length]).toEqual([null, 0]);
    g.takeBack(); await g.advance();
    expect(g.task).withContext('auch nach dem Zurücknehmen').toBe('hold');
  });

  describe('Zugwahl ohne Quelle', () => {
    it('verloren: ein sofortiges Remis durch dritte Wiederholung geht vor, auch beim trickreichen Bot', async () => {
      const chess = new Chess('5Q2/7K/8/8/8/8/2k3r1/8 w - - 0 1');
      for (const san of ['Qh6', 'Rd2', 'Qf8', 'Kd3', 'Qh6', 'Rc2', 'Qf8', 'Rd2', 'Qh6', 'Rc2', 'Qf8']) chess.move(san);
      const v = oracle.now(chess.fen());
      expect(v.outcome).toBe(-1);
      for (const r of [0, 0.5, 0.99]) {
        expect(chooseDuelMove(chess, v, () => r)!.san).toBe('Rd2');
        expect((await chooseTrickyMove(chess, v, oracle, () => r))!.san).toBe('Rd2');
      }
    });

    const FEN = '4k3/R7/8/3K4/3B4/8/8/3r4';
    const m = (from: string, to: string, outcome: Outcome, mate: number | null = null): JudgedMove => ({ from, to, san: `${from}${to}`, outcome, mate });

    it('mit der Mehrfigur rückt der eigene König heran, gleich welcher Zug zuerst in der Liste steht', () => {
      const chess = new Chess(`${FEN} w - - 0 1`), away = m('d5', 'c4', 0), near = m('d5', 'd6', 0);
      for (const moves of [[away, near], [near, away]]) for (const r of [0, 0.99])
        expect(chooseDuelMove(chess, { outcome: 0, mate: null, moves }, () => r)!.to).toBe('d6');
    });

    it('verloren: bei gleich langem Widerstand bleiben König und Turm beisammen', () => {
      const chess = new Chess(`${FEN} b - - 0 1`), apart = m('d1', 'h1', -1, 12), together = m('d1', 'd4', -1, 12), short = m('e8', 'd8', -1, 11);
      for (const moves of [[apart, together, short], [short, together, apart]]) for (const r of [0, 0.99])
        expect(chooseDuelMove(chess, { outcome: -1, mate: 12, moves }, () => r)!.to).toBe('d4');
    });

    it('zieht mit der Mehrfigur je nach Stärke manchmal ziellos: leicht 60 %, mittel 25 %, stark nie', () => {
      const chess = new Chess(`${FEN} w - - 0 1`), v: Verdict = { outcome: 0, mate: null, moves: [m('d5', 'c4', 0), m('d5', 'd6', 0)] };
      // Erster Wurf: ziellos oder nicht; zweiter: welcher Zug.
      const pick = (strength: 'easy' | 'medium' | 'strong', first: number) => { const dice = [first, 0]; return chooseHumanMove(chess, v, strength, () => dice.shift() ?? 0)!.to; };
      expect([pick('easy', 0.59), pick('easy', 0.61)]).toEqual(['c4', 'd6']);
      expect([pick('medium', 0.24), pick('medium', 0.26)]).toEqual(['c4', 'd6']);
      expect(pick('strong', 0)).toBe('d6');
    });
  });

  describe('Trickreicher Bot', () => {
    /** Quelle, deren Antworten der Test einzeln freigibt. */
    function gated(): { oracle: EndgameOracle; asked: string[]; answer(v: Verdict | Error): Promise<void> } {
      const open: { yes(v: Verdict): void; no(e: Error): void }[] = [], asked: string[] = [];
      return {
        asked,
        oracle: { judge: fen => { asked.push(fen); return new Promise((yes, no) => open.push({ yes, no })); } },
        async answer(v) { const o = open.shift()!; if (v instanceof Error) o.no(v); else o.yes(v); await new Promise(r => setTimeout(r)); },
      };
    }
    const j = (from: string, to: string, san: string, outcome: Outcome = 0, mate: number | null = null): JudgedMove => ({ from, to, san, outcome, mate });
    const START = '4k3/R7/8/3K4/3B4/8/8/3r4 b - - 0 1';
    const mine: Verdict = { outcome: 0, mate: null, moves: [j('e8', 'd8', 'Kd8')] };
    const bots: Verdict = { outcome: 0, mate: null, moves: [j('d5', 'c6', 'Kc6'), j('d5', 'd6', 'Kd6')] };
    const trap: Verdict = { outcome: 0, mate: null, moves: [j('d1', 'd2', 'Rd2'), j('d1', 'd3', 'Rd3', -1, 9)] };

    async function thinking() {
      const g = gated();
      const game = new DuelGame({ fen: START, user: 'b' }, g.oracle, (c, v, r) => chooseTrickyMove(c, v, g.oracle, r));
      const first = game.advance(); await g.answer(mine); await first;
      game.play('e8', 'd8');
      const pending = game.advance(() => 0);
      await g.answer(bots);   // jetzt prüft der Bot seinen ersten Kandidaten
      return { g, game, pending };
    }

    it('Zurücknehmen, während er rechnet: die alte Antwort verfällt ohne Fehler, und die Stellung bleibt', async () => {
      const { g, game, pending } = await thinking();
      game.takeBack();
      await g.answer(trap); await g.answer(trap);
      await expectAsync(pending).toBeResolvedTo(false);
      expect(game.fen).toBe(START);
    });

    it('auch ein Ausfall, der erst nach dem Zurücknehmen kommt, zählt nicht mehr; ohne Zurücknehmen schon', async () => {
      const g = gated(), game = new DuelGame({ fen: START, user: 'b' }, g.oracle);
      const first = game.advance(); await g.answer(mine); await first;
      game.play('e8', 'd8');
      const stale = game.advance();
      game.takeBack();
      await g.answer(new OracleUnavailable(false));
      await expectAsync(stale).toBeResolvedTo(false);
      const current = game.advance();
      const failed = expectAsync(current).toBeRejectedWithError(OracleUnavailable);
      await g.answer(new OracleUnavailable(false));
      await failed;
    });

    it('der Bot bekommt eine eigene Kopie samt Zugfolge', async () => {
      const seen: { history: string[]; fen: string }[] = [];
      const answers = [mine, bots, mine];
      const game = new DuelGame({ fen: START, user: 'b' }, { judge: () => Promise.resolve(answers.shift()!) }, (c, v) => {
        seen.push({ history: c.history(), fen: c.fen() });
        c.undo();
        return v.moves[0];
      });
      await game.advance();
      game.play('e8', 'd8');
      await game.advance();
      expect(seen).toEqual([{ history: ['Kd8'], fen: '3k4/R7/8/3K4/3B4/8/8/3r4 w - - 1 2' }]);
      expect(game.moves.map(m => m.san)).toEqual(['Kd8', 'Kc6']);
    });

    it('die Partie merkt sich, ob ein trickreicher Zug fiel; Zurücknehmen löscht ihn wieder', async () => {
      const { g, game, pending } = await thinking();
      expect(game.tricked).toBeFalse();
      await g.answer(trap); await g.answer(trap); await g.answer(mine);
      await pending;
      expect(game.tricked).toBeTrue();
      game.takeBack();
      expect(game.tricked).toBeFalse();
    });

    it('findet er keine Falle, zieht er normal, und die Partie gilt nicht als trickreich', async () => {
      const { g, game, pending } = await thinking();
      const harmless: Verdict = { ...trap, moves: [trap.moves[0]] };
      await g.answer(harmless); await g.answer(harmless); await g.answer(mine);
      await pending;
      expect(game.moves.length).toBe(2);
      expect(game.tricked).toBeFalse();
    });

    it('verloren: stellt nichts ein, auch wenn danach die meisten Antworten falsch wären', async () => {
      const chess = new Chess(START), judge = jasmine.createSpy('judge').and.resolveTo(trap);
      const v: Verdict = { outcome: -1, mate: 30, moves: [j('d1', 'd4', 'Rxd4+', -1, 30), j('d1', 'd2', 'Rd2', -1, 20), j('e8', 'd8', 'Kd8', -1, 5)] };
      expect((await chooseTrickyMove(chess, v, { judge }))!.san).toBe('Rd2');
      expect(judge).toHaveBeenCalledTimes(1);   // Txd4 hängt, Kd8 hält zu kurz
    });

    it('ein Programmfehler der Quelle wird nicht als „ohne Tricks“ verschluckt', async () => {
      await expectAsync(chooseTrickyMove(new Chess(START.replace(' b ', ' w ')), bots, { judge: () => Promise.reject(new TypeError('x')) })).toBeRejectedWithError(TypeError);
    });

    const wrongShare = async (fen: string) => { const v = await oracle.judge(fen); return v.moves.filter(m => m.outcome < v.outcome).length / v.moves.length; };

    it('Turm gegen Dame: nimmt unter den ernsthaften Zügen den mit den meisten falschen Antworten und wird nicht viel kürzer', async () => {
      const random = seeded(12), duel = duelById('queen-rook')!;
      let tricky = 0, plain = 0;
      for (let i = 0; i < 12; i++) {
        const { fen } = duelStart(duel, 'weak', 'random', oracle, random);
        const v = await oracle.judge(fen), chess = new Chess(fen);
        const move = (await chooseTrickyMove(chess, v, oracle, random))!, long = chooseDuelMove(chess, v, random)!;
        expect(chess.fen()).toBe(fen);
        expect(move.mate! * 2).toBeGreaterThanOrEqual(long.mate!);
        const after = (m: JudgedMove) => { const c = new Chess(fen); c.move(m.san); return wrongShare(c.fen()); };
        tricky += await after(move); plain += await after(long);
      }
      expect(tricky).toBeGreaterThan(plain);
    });

    it('fragt höchstens zwei Stellungen voraus und zieht ohne Tricks, wenn die Quelle ausfällt', async () => {
      const chess = new Chess('4k3/R7/8/3K4/3B4/8/8/3r4 w - - 0 1');
      const v: Verdict = { outcome: 0, mate: null, moves: chess.moves({ verbose: true }).map(x => ({ from: x.from, to: x.to, san: x.san, outcome: 0, mate: null })) };
      const judge = jasmine.createSpy('judge').and.resolveTo({ outcome: 0, mate: null, moves: [] } as Verdict);
      expect(await chooseTrickyMove(chess, v, { judge })).not.toBeNull();
      expect(TRICK_CANDIDATES).toBe(2);
      expect(judge).toHaveBeenCalledTimes(2);
      judge.and.rejectWith(new OracleUnavailable(true));
      expect(await chooseTrickyMove(chess, v, { judge })).not.toBeNull();
    });
  });

  describe('Endspiel-Datenbank als Quelle', () => {
    const result = (over: Partial<TablebaseResult>): TablebaseResult => ({
      status: 'ok', category: 'win', dtz: 29, dtm: 41, checkmate: false, stalemate: false, insufficientMaterial: false,
      moves: [{ uci: 'f1f8', san: 'Rf8+', category: 'win', dtz: -28, dtm: -40, zeroing: false, checkmate: false, stalemate: false },
        { uci: 'f1f2', san: 'Rf2', category: 'cursed-win', dtz: -110, dtm: -120, zeroing: false, checkmate: false, stalemate: false }], ...over });

    it('übersetzt Halbzüge in Züge, wertet „cursed“ als remis und fragt ohne Zugzähler', async () => {
      const lookup = jasmine.createSpy('lookup').and.returnValue(of(result({})));
      const v = await new TablebaseOracle({ lookup, forget: () => undefined }).judge('3k4/4r3/3K4/3B4/8/8/8/5R2 w - - 7 12');
      expect(lookup).toHaveBeenCalledOnceWith('3k4/4r3/3K4/3B4/8/8/8/5R2 w - - 0 1');
      expect([v.outcome, v.mate]).toEqual([1, 21]);
      expect(v.moves.map(m => [m.from, m.to, m.outcome, m.mate])).toEqual([['f1', 'f8', 1, 20], ['f1', 'f2', 0, null]]);
    });

    it('Ausfall: wirft, merkt sich die Antwort nicht, und advance() macht danach weiter', async () => {
      const forget = jasmine.createSpy('forget');
      const answers = [result({ status: 'rateLimited', category: null, moves: [] }), result({})];
      const g = new DuelGame({ fen: DUEL_POSITIONS['rook-bishop-strong-philidor'][0], user: 'w' }, new TablebaseOracle({ lookup: () => of(answers.shift()!), forget }));
      await expectAsync(g.advance()).toBeRejectedWith(jasmine.objectContaining({ rateLimited: true }) as unknown as OracleUnavailable);
      expect(forget).toHaveBeenCalled();
      expect(g.ready).toBeFalse();
      await g.advance();
      expect([g.ready, g.goal, g.par]).toEqual([true, 'win', 21]);
    });

    it('eine Antwort, die nach dem Zurücknehmen kommt, zieht nicht mehr', async () => {
      const move = (from: string, to: string, san: string): JudgedMove => ({ from, to, san, outcome: 0, mate: null });
      const start = '4k3/R7/8/3K4/3B4/8/8/3r4 b - - 0 1';
      let release: ((v: Verdict) => void) | null = null;
      const slow: EndgameOracle = { judge: fen => fen === start ? Promise.resolve({ outcome: 0, mate: null, moves: [move('e8', 'd8', 'Kd8')] }) : new Promise(r => { release = r; }) };
      const g = new DuelGame({ fen: start, user: 'b' }, slow);
      await g.advance();
      g.play('e8', 'd8');
      const pending = g.advance();
      g.takeBack();
      release!({ outcome: 0, mate: null, moves: [move('a7', 'a8', 'Ra8+')] });
      expect(await pending).toBeFalse();
      expect(g.fen).toBe(start);
    });
  });
});
