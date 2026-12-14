import { GrayImage, choose, findBoard, findBoards } from './board-finder';
import { BoardHomography, Corners, Pt } from './board-homography';

/** Schräg gesehenes Brett, gerechnet statt fotografiert: Tisch, Rahmen, 64 Felder, Figuren als Flecken auf den Feldern. */
interface Scene { corners: Corners; width?: number; height?: number; frame?: number; light?: number; dark?: number; pieces?: string[]; cover?: (x: number, y: number) => boolean; }
const START = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].flatMap(f => ['1', '2', '7', '8'].map(r => f + r));
const TILTED: Corners = [{ x: 150, y: 520 }, { x: 330, y: 160 }, { x: 790, y: 190 }, { x: 860, y: 600 }];

function scene({ corners, width = 1000, height = 750, frame = 60, light = 200, dark = 90, pieces = START, cover }: Scene): GrayImage {
  const h = BoardHomography.from(corners)!, data = new Uint8Array(width * height);
  const value = (x: number, y: number) => {
    if (cover?.(x, y)) return 45;
    const { u, v } = h.toBoard({ x, y });
    if (!(u > -0.8 && u < 8.8 && v > -0.8 && v < 8.8)) return 150;
    if (u < 0 || v < 0 || u >= 8 || v >= 8) return frame;
    const f = Math.floor(u), r = Math.floor(v);
    if (pieces.includes('abcdefgh'[f] + (r + 1)) && Math.hypot(u - f - 0.5, v - r - 0.5) < 0.33) return r < 4 ? 225 : 35;
    return (f + r) % 2 ? light : dark;
  };
  let seed = 7;
  const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 8;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    let s = 0;
    for (const d of [0.25, 0.75]) for (const e of [0.25, 0.75]) s += value(x - 0.5 + d, y - 0.5 + e) / 4;
    data[y * width + x] = Math.max(0, Math.min(255, s + noise()));
  }
  return { data, width, height };
}

/** Größter Abstand einer Ecke vom nächsten gefundenen Punkt (px). */
const off = (found: Corners, want: readonly Pt[]) => Math.max(...want.map(w => Math.min(...found.map(p => Math.hypot(p.x - w.x, p.y - w.y)))));

describe('Brettsuche (board-finder)', () => {
  it('findet die Ecken der 64 Felder, nicht die des Rahmens — auch mit Figuren darauf', () => {
    for (const frame of [60, 150, 215]) {
      const found = findBoard(scene({ corners: TILTED, frame }));
      expect(found).withContext(`Rahmen ${frame}`).not.toBeNull();
      expect(off(found!, TILTED)).withContext(`Rahmen ${frame}`).toBeLessThan(4);   // Felder sind rund 60 px breit
    }
  });

  it('eine Ecke darf verdeckt sein oder außerhalb des Bilds liegen', () => {
    const covered = findBoard(scene({ corners: TILTED, cover: (x, y) => Math.hypot(x - 860, y - 600) < 130 }));
    expect(covered && off(covered, TILTED)).toBeLessThan(6);
    const cut: Corners = [{ x: -35, y: 560 }, { x: 250, y: 160 }, { x: 790, y: 190 }, { x: 860, y: 660 }];
    const found = findBoard(scene({ corners: cut }));
    expect(found && off(found, cut)).toBeLessThan(8);
  });

  it('kein Brett, kein Vorschlag: einfarbig, Streifen, Rauschen, Karomuster ohne Brettgrenze', () => {
    const image = (f: (x: number, y: number) => number): GrayImage =>
      ({ width: 800, height: 600, data: Uint8Array.from({ length: 480_000 }, (_, i) => f(i % 800, Math.floor(i / 800))) });
    let seed = 3;
    expect(findBoard(image(() => 128))).toBeNull();
    expect(findBoard(image(x => (x / 40 & 1 ? 200 : 60)))).toBeNull();
    expect(findBoard(image(() => (seed = (seed * 16807) % 2147483647) % 256))).toBeNull();
    expect(findBoard(image((x, y) => ((x / 40 ^ y / 40) & 1 ? 200 : 60)))).withContext('Tischdecke').toBeNull();
  });

  it('ein Brett, von dem die Hälfte fehlt, wird nicht geraten', () => {
    const half: Corners = [{ x: -420, y: 600 }, { x: -300, y: 120 }, { x: 480, y: 120 }, { x: 560, y: 600 }];
    expect(findBoard(scene({ corners: half }))).toBeNull();
  });

  it('ist das größte Brett unsicher, wird nicht das kleine dahinter vorgeschlagen', () => {
    const [big] = findBoards(scene({ corners: TILTED }));
    const small = { ...big, corners: big.corners.map(p => ({ x: p.x / 3, y: p.y / 3 })) as unknown as Corners };
    expect(choose([small, big])).toBe(big);
    expect(choose([small])).toBe(small);
    expect(choose([small, { ...big, stats: { ...big.stats, margin: 1 } }])).toBeNull();
  });
});
