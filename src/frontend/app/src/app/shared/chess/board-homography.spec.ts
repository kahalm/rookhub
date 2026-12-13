import {
  BoardHomography, Corners, Pt, cropPlan, orderCorners, rotateCorners, rotatePlacement, rotateSquare, squareSizes, toCrop,
} from './board-homography';

describe('board-homography (Stellung aus Bild)', () => {
  // Ein schräg fotografiertes Brett (Foto 2 des Testsatzes, 1200×1600)
  const corners: Corners = [{ x: 928.6, y: 1168 }, { x: 418.5, y: 933.4 }, { x: 748.9, y: 760.8 }, { x: 1198.2, y: 873.8 }];
  const h = BoardHomography.from(corners)!;

  it('bildet die Ecken ab und kehrt sich um', () => {
    expect(h.toPhoto(0, 0).x).toBeCloseTo(928.6, 6);
    expect(h.toPhoto(8, 8).y).toBeCloseTo(760.8, 6);
    const b = h.toBoard(h.toPhoto(4.3, 6.7));
    expect(b.u).toBeCloseTo(4.3, 6);
    expect(b.v).toBeCloseTo(6.7, 6);
    expect(h.squareAt(h.toPhoto(4.5, 3.5))).toBe('e4');
    expect(h.squareAt({ x: 0, y: 0 })).toBeNull();
  });

  it('lehnt entartete Ecken ab', () => {
    const p = { x: 0, y: 0 };
    expect(BoardHomography.from([p, p, p, p])).toBeNull();
    expect(BoardHomography.from([{ x: 0, y: 0 }, { x: 9, y: 9 }, { x: 0, y: 9 }, { x: 9, y: 0 }])).toBeNull();
  });

  it('ordnet beliebig angetippte Punkte: a1 unten links, dann im Uhrzeigersinn', () => {
    const [a1, a8, h8, h1]: Pt[] = [{ x: 10, y: 90 }, { x: 20, y: 10 }, { x: 80, y: 12 }, { x: 95, y: 88 }];
    for (const mixed of [[h8, a1, h1, a8], [a8, h1, a1, h8], [h1, h8, a8, a1]]) expect(orderCorners(mixed)).toEqual([a1, a8, h8, h1]);
  });

  it('dreht Ecken, Felder und Stellung gleichsinnig', () => {
    const r = BoardHomography.from(rotateCorners(corners))!;
    for (const s of ['a1', 'e4', 'h6', 'b8']) {
      const q = h.quad(s), mid = { x: (q[0].x + q[2].x) / 2, y: (q[0].y + q[2].y) / 2 };
      expect(r.squareAt(mid)).withContext(s).toBe(rotateSquare(s));
    }
    // Figur auf a1: das Feld heißt nach der Drehung anders, viermal drehen ist keine Drehung
    const to = rotateSquare('a1');
    expect(to).toBe('h1');
    expect(rotatePlacement('8/8/8/8/8/8/8/R7')).toBe('8/8/8/8/8/8/8/7R');
    const fen = 'rnbqkbnr/pp1ppppp/8/2p5/4P3/5N2/PPPP1PPP/RNBQKB1R';
    expect([1, 2, 3, 4].reduce(f => rotatePlacement(f), fen)).toBe(fen);
  });

  it('schneidet Brett, Rand und Platz für die Figurenhöhe aus, nicht mehr', () => {
    const plan = cropPlan(corners, 1200, 1600)!;
    expect(plan.y).toBeLessThan(760.8);
    expect(plan.y).toBeGreaterThan(500);               // was höher liegt (Gesichter), bleibt draußen
    expect(plan.x + plan.width).toBeLessThanOrEqual(1200);
    expect(plan.y + plan.height).toBeLessThan(1260);
    expect(Math.max(plan.width, plan.height) * plan.scale).toBeLessThanOrEqual(2200.001);
    for (const c of corners) {
      const q = toCrop(c, plan);
      expect(q.x).toBeGreaterThanOrEqual(0);
      expect(q.y).toBeGreaterThanOrEqual(0);
      expect(q.x).toBeLessThanOrEqual(plan.width * plan.scale);
      expect(q.y).toBeLessThanOrEqual(plan.height * plan.scale);
    }
    expect(cropPlan(corners.map(p => ({ x: p.x + 5000, y: p.y })) as Corners, 1200, 1600)).toBeNull();
  });

  it('misst die Feldgröße', () => {
    const s = squareSizes(BoardHomography.from([{ x: 0, y: 160 }, { x: 0, y: 0 }, { x: 160, y: 0 }, { x: 160, y: 160 }])!);
    expect(s.min).toBeCloseTo(20, 6);
    expect(s.avg).toBeCloseTo(20, 6);
    expect(squareSizes(h).min).toBeGreaterThan(30);
  });
});
