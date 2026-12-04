import { Chess } from 'chess.js';
import { countNodes, mainline, parsePgnTree } from '../analysis/analysis-tree';
import {
  EbookOpeningTree, EbookTreeBuilder, EbookTreeWire, buildOpeningTree, placementOf, rotatedPlacement, treeAnalysisPgn, treeGameRoots,
  treeToPgn, treeToPgnGames,
} from './ebook-tree.util';
import { parsePgnText } from '../../shared/pgn-viewer/pgn-parser';

/**
 * Dänisches Gambit im Kleinen: 1.e4 e5 2.d4 exd4 3.c3 (3.Nf3) dxc3 4.Bc4 (4.Nxc3) cxb2 5.Bxb2 — plus ein kaputter Zug
 * („Ke5“ nach 1.e4) samt Kind, der wegfallen muss.
 */
const WIRE: EbookTreeWire = [
  [0, 'e4'],    // 1
  [1, 'e5'],    // 2
  [2, 'd4'],    // 3
  [3, 'exd4'],  // 4
  [4, 'c3'],    // 5
  [4, 'Nf3'],   // 6
  [5, 'dxc3'],  // 7
  [7, 'Bc4'],   // 8
  [7, 'Nxc3'],  // 9
  [8, 'cxb2'],  // 10
  [10, 'Bxb2'], // 11
  [1, 'Ke5'],   // 12 illegal
  [12, 'd4'],   // 13 hängt am illegalen
];

describe('EbookOpeningTree', () => {
  const tree = new EbookOpeningTree(WIRE);

  it('baut alle Stellungen in Server-Nummern, illegale Züge fallen samt Teilbaum weg', () => {
    expect(tree.size).toBe(11);
    expect(tree.parent[12]).toBe(-1);
    expect(tree.parent[13]).toBe(-1);
    expect(tree.depth[11]).toBe(9);
    const c = new Chess();
    for (const s of ['e4', 'e5', 'd4', 'exd4', 'c3', 'dxc3', 'Bc4', 'cxb2', 'Bxb2']) c.move(s);
    expect(tree.fen[11]).toBe(c.fen());
    expect(tree.path(11)).toEqual([1, 2, 3, 4, 5, 7, 8, 10, 11]);
  });

  it('Linien = Blätter darunter; Kinder meistverzweigt zuerst', () => {
    expect(tree.lines[0]).toBe(3);   // Bxb2, Nxc3, Nf3
    expect(tree.lines[4]).toBe(3);
    expect(tree.lines[5]).toBe(2);
    expect(tree.lines[6]).toBe(1);
    expect(tree.children[4]).toEqual([5, 6]);
    expect(tree.children[7]).toEqual([8, 9]);   // Gleichstand → Buchreihenfolge
    expect(tree.move(6)).toEqual({ node: 6, san: 'Nf3', label: '3.', lines: 1 });
    expect(tree.moveNumber(4)).toBe('2…');
    expect(tree.subtreeSize(5)).toBe(5);
  });

  it('findet Diagrammstellungen nur über die Figurenstellung, auch um 180° gedreht', () => {
    const fen = tree.fen[7];
    // Diagramm-FEN mit falschem Zugrecht und eigenen Zählern passt trotzdem.
    expect(tree.find(placementOf(fen) + ' w - - 0 1')).toEqual({ node: 7, rotated: false });
    expect(tree.find(rotatedPlacement(placementOf(fen)) + ' b - - 0 1')).toEqual({ node: 7, rotated: true });
    expect(tree.find('8/8/8/8/8/8/8/K6k w - - 0 1')).toEqual({ node: null, rotated: false });
    expect(tree.find(new Chess().fen()).node).toBe(0);
  });

  it('bei Zugumstellung gewinnt die geringste Tiefe', () => {
    const t = new EbookOpeningTree([[0, 'Nf3'], [1, 'Nf6'], [2, 'Ng1'], [3, 'Ng8'], [4, 'e4'], [0, 'e4']]);
    expect(t.find(t.fen[5]).node).toBe(6);
  });

  it('Farbvorschlag: Seite, die in der Mehrheit der Linien zuletzt zieht', () => {
    expect(tree.majorityLastMover(0)).toBe('w');   // Bxb2 (w), Nxc3 (w), Nf3 (w)
    const black = new EbookOpeningTree([[0, 'e4'], [1, 'c5'], [1, 'e6']]);
    expect(black.majorityLastMover(0)).toBe('b');
    expect(new EbookOpeningTree([]).majorityLastMover(0)).toBe('w');
  });

  it('PGN mit Varianten: Hauptlinie = meiste Linien; liest sich mit dem Baumparser zurück', () => {
    const pgn = treeToPgn(tree, 0, { bookTitle: 'Danish "Dynamite"', name: 'Dänisch', color: 'w' });
    expect(pgn).toContain('[Event "Danish \\"Dynamite\\""]');
    expect(pgn).toContain('[Annotator "RookHub book tree"]');
    expect(pgn).toContain('[ChessableColor "white"]');
    expect(pgn).toContain('[Black "Dänisch"]');
    expect(pgn).toContain('1. e4 e5 2. d4 exd4 3. c3 (3. Nf3) 3... dxc3 4. Bc4 (4. Nxc3) 4... cxb2 5. Bxb2 *');
    const parsed = parsePgnTree(pgn)!;
    expect(parsed.headers['Event']).toBe('Danish "Dynamite"');
    expect(countNodes(parsed.root)).toBe(tree.size);
    expect(mainline(parsed.root).map(n => n.san).filter(Boolean)).toEqual(['e4', 'e5', 'd4', 'exd4', 'c3', 'dxc3', 'Bc4', 'cxb2', 'Bxb2']);
  });

  it('großer Baum → mehrere Partien, jede ab der Grundstellung, jede Linie genau einmal (Buch 1071, 1.102.1)', () => {
    expect(treeGameRoots(tree, 0, 100)).toEqual([0]);
    expect(treeGameRoots(tree, 0, 3)).toEqual([8, 9, 6]);
    const games = treeToPgnGames(tree, 0, { bookTitle: 'Danish', name: 'Dänisch', color: 'w', gameNodes: 3 });
    expect(games.length).toBe(3);
    expect(games[0]).toContain('[White "Danish – 1. e4 e5 2. d4 exd4 3. c3 dxc3 4. Bc4"]');
    expect(games[0]).toContain('1. e4 e5 2. d4 exd4 3. c3 dxc3 4. Bc4 cxb2 5. Bxb2 *');
    expect(games[1]).toContain('1. e4 e5 2. d4 exd4 3. c3 dxc3 4. Nxc3 *');
    expect(games[2]).toContain('1. e4 e5 2. d4 exd4 3. Nf3 *');
    for (const g of games) expect(g).toContain('[Black "Dänisch"]');
    // Der Browser-Leser liest alle Partien des zusammengesetzten PGN.
    const parsed = parsePgnText(treeToPgn(tree, 0, { bookTitle: 'Danish', name: 'Dänisch', color: 'w', gameNodes: 3 }));
    expect(parsed.length).toBe(3);
    expect(parsed.map(p => p.moves.length)).toEqual([9, 7, 5]);
    // Eine Partie, solange der Baum passt: Kopf wie bisher.
    expect(treeToPgnGames(tree, 0, { bookTitle: 'Danish', name: 'N', color: 'w' }).length).toBe(1);
  });

  it('PGN ab einer Stellung: Weg dorthin als Hauptlinie, danach nur der Teilbaum', () => {
    const pgn = treeToPgn(tree, 7, { bookTitle: 'B', name: 'N', color: 'b' });
    expect(pgn).toContain('[ChessableColor "black"]');
    expect(pgn).toContain('1. e4 e5 2. d4 exd4 3. c3 dxc3 4. Bc4 (4. Nxc3) 4... cxb2 5. Bxb2 *');
    expect(pgn).not.toContain('Nf3');
    expect(countNodes(parsePgnTree(pgn)!.root)).toBe(6 + tree.subtreeSize(7));
  });

  it('fürs Analysebrett (2026-12-04): Weg + Teilbaum ab der Stellung, ply = gewählter Halbzug, ohne Namen', () => {
    const { pgn, ply } = treeAnalysisPgn(tree, 7, 'Danish Dynamite');
    expect(ply).toBe(6);
    expect(pgn).toContain('[Event "Danish Dynamite"]');
    expect(pgn).not.toContain('[White');
    expect(pgn).toContain('1. e4 e5 2. d4 exd4 3. c3 dxc3 4. Bc4 (4. Nxc3) 4... cxb2 5. Bxb2 *');
    const parsed = parsePgnTree(pgn)!;
    expect(mainline(parsed.root)[ply - 1].san).toBe('dxc3');
    expect(treeAnalysisPgn(tree, 0, '').ply).toBe(0);
  });

  it('fürs Analysebrett: großer Teilbaum wird in ganzen Ebenen gekürzt, die direkten Fortsetzungen bleiben immer', () => {
    // ab 2...exd4: Ebene 1 = c3, Nf3 (2) · Ebene 2 = dxc3 (1) · Ebene 3 = Bc4, Nxc3 (2) · Ebene 4 = cxb2 · Ebene 5 = Bxb2
    expect(tree.depthLimit(4, 100)).toBe(Infinity);
    expect(tree.depthLimit(4, 4)).toBe(6);
    expect(tree.depthLimit(4, 1)).toBe(5);
    expect(treeAnalysisPgn(tree, 4, 'B', 4).pgn).toContain('1. e4 e5 2. d4 exd4 3. c3 (3. Nf3) 3... dxc3 *');
    expect(treeAnalysisPgn(tree, 4, 'B', 1).pgn).toContain('2. d4 exd4 3. c3 (3. Nf3) *');
  });

  it('Teilbaum ab einem Zug von Schwarz beginnt mit Zugnummer', () => {
    expect(tree.movetext(2)).toBe('1. e4 e5 2. d4 exd4 3. c3 (3. Nf3) 3... dxc3 4. Bc4 (4. Nxc3) 4... cxb2 5. Bxb2');
    const t = new EbookOpeningTree([[0, 'e4'], [1, 'e5'], [1, 'c5'], [3, 'Nf3']]);
    expect(t.movetext(1)).toBe('1. e4 e5 (1... c5 2. Nf3)');
  });
});

/** Der Aufbau bis 1.059.0 (je Knoten `Chess.move` + `fen()`), als Maßstab: der schnelle Aufbau muss dasselbe liefern. */
function oldBuild(wire: EbookTreeWire): { parent: number[]; san: string[]; fen: string[]; depth: number[] } {
  const n = wire.length + 1;
  const parent = new Array<number>(n).fill(-1);
  const depth = new Array<number>(n).fill(0);
  const san = new Array<string>(n).fill('');
  const fen = new Array<string>(n).fill('');
  const raw: number[][] = Array.from({ length: n }, () => []);
  wire.forEach(([p, s], i) => { if (Number.isInteger(p) && p >= 0 && p <= i && typeof s === 'string') raw[p].push(i + 1); });
  const chess = new Chess();
  fen[0] = chess.fen();
  const stack = [{ node: 0, next: 0 }];
  while (stack.length) {
    const top = stack[stack.length - 1];
    if (top.next >= raw[top.node].length) { stack.pop(); if (stack.length) chess.undo(); continue; }
    const child = raw[top.node][top.next++];
    try { san[child] = chess.move(wire[child - 1][1]).san; } catch { continue; }
    parent[child] = top.node;
    depth[child] = depth[top.node] + 1;
    fen[child] = chess.fen();
    stack.push({ node: child, next: 0 });
  }
  return { parent, san, fen, depth };
}

/** Kleiner Zufallsgenerator mit festem Startwert (Tests bleiben gleich). */
function rng(seed: number): () => number {
  let x = seed >>> 0;
  return () => { x = (x * 1664525 + 1013904223) >>> 0; return x / 2 ** 32; };
}

/** Zufallsbaum aus echten Partiezügen (tiefe Linien → Rochaden, Umwandlungen, Mehrdeutigkeiten, Schach/Matt), dazu
 *  Schreibweisen, die der Leser aus Büchern bekommt: 0-0, ohne „+“, mit „!?“, Umwandlung ohne „=“, Langschrift, Unsinn. */
function randomWire(seed: number, size: number): EbookTreeWire {
  const r = rng(seed);
  const wire: EbookTreeWire = [];
  const fens = [new Chess().fen()];
  const open = [0];
  while (wire.length < size && open.length) {
    const node = open[Math.floor(r() * open.length)];
    const c = new Chess(fens[node]);
    const moves = c.moves({ verbose: true });
    if (moves.length === 0) { open.splice(open.indexOf(node), 1); continue; }
    const m = moves[Math.floor(r() * moves.length)];
    let text = m.san;
    const v = r();
    if (v < 0.05) text = text.replace('O-O', '0-0');
    else if (v < 0.10) text = text.replace(/[+#]$/, '');
    else if (v < 0.13) text += '!?';
    else if (v < 0.16) text = text.replace('=', '');
    else if (v < 0.18) text = m.lan;
    else if (v < 0.20) text = 'Ke5';
    wire.push([node, text]);
    c.move(m.san);
    fens.push(c.fen());
    open.push(wire.length);
  }
  return wire;
}

describe('EbookOpeningTree — schneller Aufbau (1.059.1)', () => {
  /** Kleine Bäume: Ergebnis wie der alte Aufbau, Knoten für Knoten (beide Wege: chess.js-Innereien und nur `move`). */
  function expectSameAsOld(wire: EbookTreeWire): void {
    const old = oldBuild(wire);
    for (const internals of [true, false]) {
      const t = new EbookOpeningTree(wire, new EbookTreeBuilder(wire, internals).result());
      expect(Array.from(t.parent)).withContext(`internals=${internals}`).toEqual(old.parent);
      expect(t.san).withContext(`internals=${internals}`).toEqual(old.san);
      expect(t.fen).withContext(`internals=${internals}`).toEqual(old.fen);
      expect(Array.from(t.depth)).toEqual(old.depth);
      for (let i = 0; i < t.fen.length; i++) if (old.parent[i] >= 0 || i === 0) expect(t.find(t.fen[i]).node).not.toBeNull();
    }
  }

  it('Sonderzüge und Buchschreibweisen wie bisher', () => {
    expectSameAsOld([
      [0, 'e4'], [1, 'd5'], [2, 'e5'], [3, 'f5'], [4, 'exf6'],                    // 1–5: en passant
      [2, 'exd5'], [6, 'c6'], [7, 'dxc6'], [8, 'Nf6'], [9, 'cxb7'],               // 6–10
      [10, 'Nbd7'], [11, 'bxa8=Q'], [11, 'bxa8Q'], [11, 'bxc8=N'], [11, 'bxa8=Q!'], // 11–15: Mehrdeutigkeit, Umwandlung
      [10, 'Nfd7'], [10, 'Nd7'], [10, 'Nb8d7'],                                    // 16–18: eindeutig/mehrdeutig/lang
      [0, 'f3'], [19, 'e5'], [20, 'g4'], [21, 'Qh4'], [21, 'Qh4#!!'],              // 19–23: Matt mit/ohne Zeichen
      [0, 'Ng1f3'], [0, 'e2e4'], [0, 'nf3'], [0, '--'], [0, ''], [0, 'Zz9'],      // 24–29: lockere Schreibweisen, Unsinn
      [1, 'e5'], [30, 'Nf3'], [31, 'Nc6'], [32, 'Bc4'], [33, 'Bc5'],
      [34, 'O-O'], [34, '0-0'], [34, 'O-O-O'], [34, 'Kf1'],                        // 35–38: Rochade (lang geht nicht)
    ]);
  });

  it('Zufallsbäume aus echten Zügen: Knoten für Knoten wie bisher', () => {
    for (const seed of [1, 2, 3]) expectSameAsOld(randomWire(seed, 400));
  });

  /** ~30 000 Knoten wie „Danish Dynamite“ (28 198): alle Züge bis Tiefe 3, dann ein Teil der Tiefe 4. */
  function bigWire(limit: number): EbookTreeWire {
    const wire: EbookTreeWire = [];
    let level: { node: number; fen: string }[] = [{ node: 0, fen: new Chess().fen() }];
    for (let d = 0; d < 4 && wire.length < limit; d++) {
      const next: { node: number; fen: string }[] = [];
      for (const { node, fen } of level) {
        const c = new Chess(fen);
        for (const m of c.moves({ verbose: true })) {
          if (wire.length >= limit) break;
          wire.push([node, m.san]);
          if (d < 3) next.push({ node: wire.length, fen: m.after });
        }
      }
      level = next;
    }
    return wire;
  }

  it('großer Baum (30 000 Knoten) baut stückweise, gibt zwischendurch frei und stimmt', () => {
    const wire = bigWire(30_000);
    expect(wire.length).toBe(30_000);
    const queue: (() => void)[] = [];
    let tree: EbookOpeningTree | null = null;
    let slices = 1;
    buildOpeningTree(wire, t => { tree = t; }, { sliceMs: 5, schedule: task => queue.push(task) });
    expect(tree).toBeNull();                 // nicht am Stück
    while (queue.length) { slices++; queue.shift()!(); }
    expect(slices).toBeGreaterThan(3);
    const t = tree as unknown as EbookOpeningTree;
    expect(t.size).toBe(30_000);
    expect(t.lines[0]).toBeGreaterThan(20_000);
    // Stichproben: Stellung = Zugfolge nachgespielt.
    for (const node of [1, 20, 421, 9_000, 15_000, 29_999, 30_000]) {
      const c = new Chess();
      for (const n of t.path(node)) c.move(t.san[n]);
      expect(t.fen[node]).toBe(c.fen());
      expect(t.depth[t.find(c.fen()).node!]).toBeLessThanOrEqual(t.depth[node]);
    }
  });

  it('abgebrochener Aufbau meldet sich nie', () => {
    const queue: (() => void)[] = [];
    const done = jasmine.createSpy('done');
    const build = buildOpeningTree(bigWire(3_000), done, { sliceMs: 0, schedule: task => queue.push(task) });
    build.cancel();
    while (queue.length) queue.shift()!();
    expect(done).not.toHaveBeenCalled();
  });

  it('kleiner Baum ist nach dem ersten Stück fertig (synchron, kein „lädt“-Flackern)', () => {
    const done = jasmine.createSpy('done');
    buildOpeningTree(WIRE, done);
    expect(done).toHaveBeenCalledTimes(1);
  });
});
