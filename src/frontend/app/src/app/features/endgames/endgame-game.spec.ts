import { Chess } from 'chess.js';
import { boardDistance, chooseBotMove, tipMove } from './endgame-bot';
import { EndgameGame } from './endgame-game';
import { CENTRE, MIN_SHORTEST, randomStart } from './endgame-start';
import { EndgameTables, isLoose, tablesFor } from './endgame-tables';
import { seeded } from '../../testing/seeded-random';

const tables: EndgameTables = { ...tablesFor('q'), ...tablesFor('rr'), ...tablesFor('bb'), ...tablesFor('bn') };
const W = ' w - - 0 1';
const game = (board: string) => new EndgameGame({ fen: board + W, shortest: 3 }, tables);
/** Bester Zug des Nutzers laut Tabelle. */
function bestWhite(fen: string): { from: string; to: string } {
  const c = new Chess(fen);
  let best = Infinity, pick = c.moves({ verbose: true })[0];
  for (const m of c.moves({ verbose: true })) {
    c.move(m);
    const d = c.isDraw() ? Infinity : boardDistance(c, tables) ?? Infinity;
    c.undo();
    if (d < best) { best = d; pick = m; }
  }
  return pick;
}

describe('Endspiel: Startstellungen', () => {
  it('legal, Weiß am Zug, nichts hängt, nicht schon fast matt', () => {
    const random = seeded(1);
    for (const m of ['q', 'r', 'rr', 'bb'] as const) for (let i = 0; i < 200; i++) {
      const s = randomStart(tables[m]!, false, random);
      const c = new Chess(s.fen);
      expect(c.turn()).toBe('w');
      expect(c.isGameOver()).toBeFalse();
      expect(boardDistance(c, tables)).toBe(s.shortest);
      expect(s.shortest).toBeGreaterThanOrEqual(MIN_SHORTEST);
      // Zug weiterreichen: Schwarz steht nicht im Schach und kann nichts ersatzlos schlagen.
      const black = new Chess(s.fen.replace(' w ', ' b '));
      expect(black.inCheck()).withContext(s.fen).toBeFalse();
      expect(black.moves().some(x => x.includes('x'))).withContext(s.fen).toBeFalse();
    }
  });

  it('„schwer“: der schwarze König steht im Zentrum', () => {
    const random = seeded(2);
    const centre = CENTRE.map(s => 'abcdefgh'[s % 8] + (Math.floor(s / 8) + 1));
    expect(centre).toEqual(['d4', 'e4', 'd5', 'e5']);
    const seen = new Set<string>();
    for (let i = 0; i < 100; i++) seen.add(new Chess(randomStart(tables.r!, true, random).fen).findPiece({ type: 'k', color: 'b' })[0]);
    expect([...seen].sort()).toEqual([...centre].sort());
  });

  it('Läuferpaar: immer verschiedene Feldfarben; „schwer“ stellt die eigenen Figuren weit weg', () => {
    const random = seeded(5);
    for (let i = 0; i < 100; i++) {
      const c = new Chess(randomStart(tables.bb!, i % 2 === 1, random).fen);
      const [a, b] = c.findPiece({ type: 'b', color: 'w' });
      expect(c.squareColor(a)).not.toBe(c.squareColor(b));
      if (i % 2 === 0) continue;
      const steps = (x: string, y: string) => Math.max(Math.abs(x.charCodeAt(0) - y.charCodeAt(0)), Math.abs(+x[1] - +y[1]));
      expect(steps(a, b)).toBeGreaterThanOrEqual(4);
      expect(steps(c.findPiece({ type: 'k', color: 'w' })[0], c.findPiece({ type: 'k', color: 'b' })[0])).toBeGreaterThanOrEqual(3);
    }
  });

  it('Läufer + Springer: Etappe „Ecke“ in der Farbe des Läufers kurz vor dem Matt, „W“ in der falschen Ecke', () => {
    const random = seeded(8);
    const corner = (s: string) => (s[0] <= 'd' ? 'a' : 'h') + (+s[1] <= 4 ? '1' : '8');
    for (let i = 0; i < 60; i++) for (const stage of ['corner', 'w'] as const) {
      const s = randomStart(tables.bn!, false, random, stage);
      const c = new Chess(s.fen);
      const same = c.squareColor(corner(c.findPiece({ type: 'k', color: 'b' })[0]) as never) === c.squareColor(c.findPiece({ type: 'b', color: 'w' })[0]);
      expect(same).withContext(s.fen).toBe(stage === 'corner');
      if (stage === 'corner') expect(s.shortest).toBeLessThanOrEqual(10); else expect(s.shortest).toBeGreaterThanOrEqual(17);
    }
  });

  it('hängende Figuren fallen auf (Gegenprobe)', () => expect(isLoose('q', { wk: 0, bk: 36, pieces: [35] })).toBeTrue());
});

describe('Endspiel: Bot', () => {
  it('schlägt die hängende Figur', () => {
    expect(chooseBotMove(new Chess('8/8/8/3kQ3/8/8/8/K7 b - - 0 1'), tables)?.san).toBe('Kxe5');
  });

  it('schlägt einen von zwei Türmen nur, wenn es das Matt hinauszögert; danach gilt die Turmtabelle', () => {
    const c = new Chess('8/8/8/3kR3/8/8/8/K6R b - - 0 1');
    expect(chooseBotMove(c, tables)?.san).toBe('Kxe5');
    c.move('Kxe5');
    expect(boardDistance(c, tables)).toBeGreaterThan(7);
  });

  it('wählt immer einen Zug mit dem längsten Matt und unter gleich guten zufällig', () => {
    const c = new Chess('8/8/8/3k4/8/8/7R/K7 b - - 0 1');
    const value = (san: string) => { c.move(san); const d = boardDistance(c, tables)!; c.undo(); return d; };
    const best = Math.max(...c.moves().map(value));
    const picks = new Set<string>();
    const random = seeded(3);
    for (let i = 0; i < 60; i++) picks.add(chooseBotMove(c, tables, random)!.san);
    expect([...picks].sort()).toEqual(c.moves().filter(m => value(m) === best).sort());
  });

  it('Tipp: wer ihm folgt, setzt in jeder Etappe im kürzesten Matt matt', () => {
    const random = seeded(11);
    for (const stage of ['corner', 'w', 'free'] as const) for (let n = 0; n < 5; n++) {
      const start = randomStart(tables.bn!, false, random, stage);
      const g = new EndgameGame(start, tables);
      while (!g.end) { const t = tipMove(g.fen, tables)!; g.play(t.from, t.to); g.reply(random); }
      expect([g.end, g.userMoves]).withContext(start.fen).toEqual(['mate', start.shortest]);
    }
  });

  it('Tipp: zeigt den Zug für jetzt, nicht einen Springerzug, der erst später dran ist', () => {
    // Früher zeigte der Pfeil hier Sb4 bzw. S6d7: ein Remis, obwohl das Matt schon feststand.
    for (const fen of ['8/7k/5K1B/8/8/8/2N5/8 w - - 0 1', '3k4/8/1N3K2/3B4/8/8/8/8 w - - 0 1']) {
      const c = new Chess(fen), before = boardDistance(c, tables)!;
      c.move(tipMove(fen, tables)!);
      expect(boardDistance(c, tables)).withContext(fen).toBe(before - 1);
    }
  });

  it('nimmt ein Remis durch dreifache Wiederholung mit', () => {
    const g = game('8/8/8/3k4/8/8/7R/K7');
    // Der Nutzer pendelt mit dem König; der Bot findet die Wiederholung spätestens nach einigen Zügen selbst.
    for (let i = 0; i < 40 && !g.end; i++) { if (!g.play(i % 2 ? 'b1' : 'a1', i % 2 ? 'a1' : 'b1')) break; g.reply(() => 0); }
    expect(g.end).toBe('repetition');
  });
});

describe('Endspiel: Partie', () => {
  it('bestes Spiel beider Seiten braucht genau die kürzeste Zahl von Zügen', () => {
    const random = seeded(4);
    for (const m of ['q', 'r', 'rr', 'bb'] as const) {
      const start = randomStart(tables[m]!, true, random);
      const g = new EndgameGame(start, tables);
      while (!g.end) { const mv = bestWhite(g.fen); g.play(mv.from, mv.to); g.reply(random); }
      expect(g.end).toBe('mate');
      expect(g.userMoves).withContext(start.fen).toBe(start.shortest);
      expect(g.canTakeBack).toBeFalse();
    }
  });

  it('Patt: alle Felder um den König sind verwehrt; der Zug lässt sich zurücknehmen', () => {
    const g = game('k7/8/2K5/2Q5/8/8/8/8');
    expect(g.play('c5', 'b6')).toBeTrue();
    expect(g.end).toBe('stalemate');
    expect(g.coveredSquares().sort()).toEqual(['a7', 'b7', 'b8']);
    expect(g.dests().size).toBe(0);
    g.takeBack();
    expect(g.end).toBeNull();
    expect(g.turn).toBe('w');
    expect(g.takebacks).toBe(1);
    expect(g.play('c5', 'f8')).toBeTrue();
    expect(g.inCheck).toBeTrue();
  });

  it('Figur verloren: ungenügendes Material, zurück geht es zwei Halbzüge', () => {
    const g = game('8/8/8/3k4/8/8/4Q3/K7');
    g.play('e2', 'e5'); g.reply();
    expect(g.end).toBe('material');
    g.takeBack();
    expect(g.fen).toBe('8/8/8/3k4/8/8/4Q3/K7' + W);
    expect(g.moves.length).toBe(0);
  });

  it('meldet einen Zug, der den König entwischen lässt, und den ersten Zeitverlust; Zurücknehmen löscht beides', () => {
    const start = { fen: '8/8/8/8/2k5/8/2B1K3/2B5' + W, shortest: 0 };
    start.shortest = boardDistance(new Chess(start.fen), tables)!;
    const g = new EndgameGame(start, tables);
    // Der schlechteste Zug, der das Matt noch nicht vergibt.
    const c = new Chess(start.fen);
    const worst = c.moves({ verbose: true }).map(m => { c.move(m); const d = c.isDraw() ? null : boardDistance(c, tables); c.undo(); return { m, d }; })
      .filter(x => x.d !== null).sort((a, b) => b.d! - a.d!)[0];
    expect(worst.d! - (start.shortest - 1)).toBeGreaterThanOrEqual(3);
    g.play(worst.m.from, worst.m.to);
    const lost = { no: 1, san: worst.m.san, best: start.shortest, to: worst.d! + 1 };
    expect(g.escaped).toEqual(lost);
    g.reply(seeded(1));
    const mv = bestWhite(g.fen);
    g.play(mv.from, mv.to);
    expect(g.escaped).toBeNull();
    expect(g.firstLoss).toEqual(lost);
    g.reply(seeded(1)); g.takeBack(); g.takeBack();
    expect(g.firstLoss).toBeNull();
  });

  for (const [fen, from, to] of [
    ['8/3N4/8/k7/8/1B6/6K1/8', 'd7', 'c5'], ['8/5B2/8/8/1N6/8/3k4/6K1', 'f7', 'c4'],   // Läufer + Springer
  ] as const) it(`vergebenes Matt (Gabel) wird sofort gemeldet; zurück geht es bis vor diesen Zug (${fen})`, () => {
    const g = game(fen);
    expect(g.play(from, to)).toBeTrue();
    const san = g.moves[0].san;
    expect(g.lostMate).toEqual({ no: 1, san, last: true });
    g.reply(() => 0);
    if (!g.end) {
      // Der Nutzer zieht weiter, der Bot holt sich eine Figur.
      while (!g.end) { const [from, to] = [...g.dests()].map(([f, t]) => [f, t[0]] as const)[0]; g.play(from, to); g.reply(() => 0); }
      expect(g.end).toBe('material');
      expect(g.lostMate).toEqual({ no: 1, san, last: false });
    }
    g.takeBack(g.lostMate!.no);
    expect(g.fen).toBe(fen + W);
    expect([g.lostMate, g.takebacks, g.userMoves]).toEqual([null, 1, 0]);
  });

  it('gesperrte Felder: auch hinter dem König auf der Linie, ohne die eigenen Figuren', () => {
    const g = game('8/8/8/3k3R/8/8/8/K7');
    const taken = g.takenSquares();
    for (const s of ['a5', 'c5', 'd5', 'g5', 'a2', 'b1', 'b2', 'h1', 'h8']) expect(taken).withContext(s).toContain(s as never);
    expect(taken).not.toContain('h5' as never);
    expect(taken).not.toContain('c4' as never);
  });

  it('dreimal dieselbe Stellung', () => {
    const c = game('8/8/8/3k4/8/8/7R/K7');
    const chess = (c as unknown as { chess: Chess }).chess;
    for (const m of ['Kb1', 'Ke5', 'Ka1', 'Kd5', 'Kb1', 'Ke5', 'Ka1', 'Kd5']) chess.move(m);
    expect(c.end).toBe('repetition');
  });

  it('50 Züge ohne Schlagen; ein Matt im 50. Zug zählt trotzdem', () => {
    const g = new EndgameGame({ fen: '8/8/8/3k4/8/8/7R/K7 w - - 99 60', shortest: 3 }, tables);
    g.play('a1', 'b1');
    expect(g.end).toBe('fifty');
    const m = new EndgameGame({ fen: 'k7/8/1K6/8/8/8/8/7R w - - 99 60', shortest: 1 }, tables);
    m.play('h1', 'h8');
    expect(m.end).toBe('mate');
  });

  it('weist Züge ab, wenn der Bot am Zug ist oder der Zug nicht geht', () => {
    const g = game('8/8/8/3k4/8/8/7R/K7');
    expect(g.play('h2', 'g3')).toBeFalse();
    expect(g.play('h2', 'h3')).toBeTrue();
    expect(g.play('h3', 'h4')).toBeFalse();
    g.takeBack();   // vor der Antwort: nur der eigene Zug
    expect(g.moves.length).toBe(0);
    expect(g.userMoves).toBe(0);
  });
});
