import { clockTimesByNode, gameClockTimes, mainlineMoveTimes } from './analysis-clock-times';
import { createRoot, fromDto, mainline, parsePgnTree, playSan, toDto } from './analysis-tree';

/** Zeit je Zug der geladenen Partie im Analysebrett (1.078.0). */
describe('analysis-clock-times', () => {
  const PGN = '[White "a"]\n[Black "b"]\n[TimeControl "180+2"]\n\n'
    + '1. e4 {[%clk 0:03:00]} e5 {[%clk 0:03:00]} 2. Nf3 {[%clk 0:02:55]} (2. Nc3 d6) Nc6 {[%clk 0:02:57]} *';

  it('mainlineMoveTimes: Zeiten je Halbzug der Hauptlinie für [%emt], bis zur ersten Abweichung (1.082.0)', () => {
    const parsed = parsePgnTree(PGN)!;
    const main = mainline(parsed.root);
    const ct = gameClockTimes(PGN, parsed.root, main)!;
    expect(mainlineMoveTimes(parsed.root, ct)!.map(t => t?.spent)).toEqual([0, 0, 7, 5]);
    // neue Hauptlinie ab Zug 2: nur e4/e5 behalten ihre Zeit
    const other = parsePgnTree('1. e4 e5 2. Bc4 *')!;
    expect(mainlineMoveTimes(other.root, ct)!.map(t => t?.spent)).toEqual([0, 0]);
    expect(mainlineMoveTimes(other.root, null)).toBeNull();
    const fresh = createRoot(parsed.root.fen);
    playSan(fresh, 'd4');
    expect(mainlineMoveTimes(fresh, ct)).toBeNull();
  });

  it('rechnet die Zeiten der Hauptlinie und hängt sie an die Knoten', () => {
    const parsed = parsePgnTree(PGN)!;
    const main = mainline(parsed.root);
    const ct = gameClockTimes(PGN, parsed.root, main)!;
    expect(ct.ucis).toEqual(['e2e4', 'e7e5', 'g1f3', 'b8c6']);
    const byNode = clockTimesByNode(parsed.root, ct);
    expect(main.map(n => byNode.get(n)?.spent)).toEqual([0, 0, 7, 5]);
    expect(byNode.get(main[2])!.remaining).toBe(175);
    // die Variante 2. Nc3 bekommt keine Zeit
    const nc3 = main[1].children.find(c => c.san === 'Nc3')!;
    expect(byNode.has(nc3)).toBeFalse();
  });

  it('findet die Züge auch in einem neu aufgebauten Baum (Linien-Baum vom Server)', () => {
    const parsed = parsePgnTree(PGN)!;
    const ct = gameClockTimes(PGN, parsed.root, mainline(parsed.root))!;
    const { root } = fromDto(parsed.root.fen, toDto(parsed.root).tree);
    expect(mainline(root).map(n => clockTimesByNode(root, ct).get(n)?.spent)).toEqual([0, 0, 7, 5]);
  });

  it('ohne Uhren: nichts', () => {
    const pgn = '1. e4 e5 2. Nf3 *';
    const parsed = parsePgnTree(pgn)!;
    expect(gameClockTimes(pgn, parsed.root, mainline(parsed.root))).toBeNull();
    expect(clockTimesByNode(parsed.root, null).size).toBe(0);
  });
});
