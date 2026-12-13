/**
 * Die ebene Abbildung zwischen den 64 Feldern und einem Foto, aus den vier Ecken der Spielfläche („Stellung aus Bild“).
 * Brettkoordinaten: u = 0…8 von der a- zur h-Linie, v = 0…8 von der 1. zur 8. Reihe. Gegenstück am Server:
 * `Services/BoardPhoto/BoardHomography.cs`.
 */
export interface Pt { x: number; y: number; }
/** Die Ecken in der Reihenfolge a1, a8, h8, h1. */
export type Corners = [Pt, Pt, Pt, Pt];

const BOARD: readonly [number, number][] = [[0, 0], [0, 8], [8, 8], [8, 0]];
export const CORNER_NAMES = ['a1', 'a8', 'h8', 'h1'] as const;

function solve(a: number[][]): number[] | null {
  const n = a.length;
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(a[r][i]) > Math.abs(a[p][i])) p = r;
    if (Math.abs(a[p][i]) < 1e-9) return null;
    [a[i], a[p]] = [a[p], a[i]];
    for (let r = 0; r < n; r++) {
      if (r === i) continue;
      const f = a[r][i] / a[i][i];
      for (let k = i; k <= n; k++) a[r][k] -= f * a[i][k];
    }
  }
  return a.map((row, i) => row[n] / row[i]);
}

export class BoardHomography {
  private constructor(private readonly h: number[], private readonly inv: number[]) {}

  /** `null`, wenn die Ecken kein echtes, nicht überschlagenes Viereck bilden. */
  static from(c: Corners): BoardHomography | null {
    if (!isConvex(c)) return null;
    const rows: number[][] = [];
    c.forEach(({ x, y }, i) => {
      const [u, v] = BOARD[i];
      rows.push([u, v, 1, 0, 0, 0, -u * x, -v * x, x], [0, 0, 0, u, v, 1, -u * y, -v * y, y]);
    });
    const s = solve(rows);
    if (!s) return null;
    const m = [...s, 1];
    const adj = [
      m[4] * m[8] - m[5] * m[7], m[2] * m[7] - m[1] * m[8], m[1] * m[5] - m[2] * m[4],
      m[5] * m[6] - m[3] * m[8], m[0] * m[8] - m[2] * m[6], m[2] * m[3] - m[0] * m[5],
      m[3] * m[7] - m[4] * m[6], m[1] * m[6] - m[0] * m[7], m[0] * m[4] - m[1] * m[3],
    ];
    const det = m[0] * adj[0] + m[1] * adj[3] + m[2] * adj[6];
    return Math.abs(det) < 1e-12 ? null : new BoardHomography(m, adj.map(x => x / det));
  }

  toPhoto(u: number, v: number): Pt { return apply(this.h, u, v); }
  toBoard(p: Pt): { u: number; v: number } { const q = apply(this.inv, p.x, p.y); return { u: q.x, v: q.y }; }

  /** Feldname unter einem Punkt des Fotos, `null` neben dem Brett. */
  squareAt(p: Pt): string | null {
    const { u, v } = this.toBoard(p);
    return u >= 0 && u < 8 && v >= 0 && v < 8 ? squareName(Math.floor(u), Math.floor(v)) : null;
  }

  /** Die vier Ecken eines Felds im Foto. */
  quad(square: string): Pt[] {
    const f = square.charCodeAt(0) - 97, r = +square[1] - 1;
    return [this.toPhoto(f, r), this.toPhoto(f, r + 1), this.toPhoto(f + 1, r + 1), this.toPhoto(f + 1, r)];
  }
}

function apply(m: number[], x: number, y: number): Pt {
  const w = m[6] * x + m[7] * y + m[8];
  return { x: (m[0] * x + m[1] * y + m[2]) / w, y: (m[3] * x + m[4] * y + m[5]) / w };
}

export function squareName(file: number, rank: number): string { return String.fromCharCode(97 + file) + (rank + 1); }

export function isConvex(c: readonly Pt[]): boolean {
  let sign = 0;
  for (let i = 0; i < c.length; i++) {
    const p = c[i], q = c[(i + 1) % c.length], r = c[(i + 2) % c.length];
    const cross = (q.x - p.x) * (r.y - q.y) - (q.y - p.y) * (r.x - q.x);
    if (!Number.isFinite(cross) || Math.abs(cross) < 1) return false;
    if (!sign) sign = Math.sign(cross);
    else if (Math.sign(cross) !== sign) return false;
  }
  return true;
}

/**
 * Vier in BELIEBIGER Reihenfolge angetippte Punkte → Ecken a1, a8, h8, h1: um den Schwerpunkt im Uhrzeigersinn geordnet (so
 * liegen a1, a8, h8, h1 auf jedem nicht gespiegelten Foto), a1 zunächst unten links. Ob das stimmt, zeigt das Gitter; gedreht
 * wird mit {@link rotateCorners}.
 */
export function orderCorners(p: readonly Pt[]): Corners {
  const cx = p.reduce((s, q) => s + q.x, 0) / 4, cy = p.reduce((s, q) => s + q.y, 0) / 4;
  const sorted = [...p].sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx));
  // unten links = größtes (y − x) in Bildkoordinaten
  let start = 0;
  sorted.forEach((q, i) => { if (q.y - q.x > sorted[start].y - sorted[start].x) start = i; });
  return [0, 1, 2, 3].map(i => sorted[(start + i) % 4]) as Corners;
}

/** Brett um 90° weiterdrehen: was a1 hieß, heißt danach h1 (die Punkte bleiben, die Namen wandern). */
export function rotateCorners(c: Corners): Corners { return [c[1], c[2], c[3], c[0]]; }

/** Feldname nach {@link rotateCorners}: dasselbe Feld auf dem Foto, neuer Name. */
export function rotateSquare(square: string): string {
  const f = square.charCodeAt(0) - 97, r = +square[1] - 1;
  return squareName(7 - r, f);
}

/** Figurenteil einer FEN nach {@link rotateCorners}. */
export function rotatePlacement(placement: string): string {
  const grid: string[][] = placement.split(' ')[0].split('/').map(row =>
    [...row].flatMap(ch => /[1-8]/.test(ch) ? Array<string>(+ch).fill('') : [ch]));
  const out: string[][] = Array.from({ length: 8 }, () => Array<string>(8).fill(''));
  for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) {
    const to = rotateSquare(squareName(f, r));
    out[8 - +to[1]][to.charCodeAt(0) - 97] = grid[7 - r]?.[f] ?? '';
  }
  return out.map(row => {
    let s = '', empty = 0;
    for (const p of row) { if (!p) { empty++; continue; } if (empty) { s += empty; empty = 0; } s += p; }
    return s + (empty || '');
  }).join('/');
}

/** Wie groß sind die Felder auf dem Foto? Kantenlänge eines flächengleichen Quadrats in Pixeln. */
export function squareSizes(h: BoardHomography): { min: number; avg: number } {
  let min = Infinity, sum = 0;
  for (let f = 0; f < 8; f++) for (let r = 0; r < 8; r++) {
    const q = h.quad(squareName(f, r));
    const area = Math.abs(q.reduce((s, p, i) => { const n = q[(i + 1) % 4]; return s + p.x * n.y - n.x * p.y; }, 0)) / 2;
    const side = Math.sqrt(area);
    min = Math.min(min, side); sum += side;
  }
  return { min, avg: sum / 64 };
}

/** Konvexe Hülle (Andrew). */
export function hull(points: readonly Pt[]): Pt[] {
  const p = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  const half = (list: Pt[]) => {
    const out: Pt[] = [];
    for (const q of list) {
      while (out.length > 1) {
        const a = out[out.length - 2], b = out[out.length - 1];
        if ((b.x - a.x) * (q.y - a.y) - (b.y - a.y) * (q.x - a.x) > 0) break;
        out.pop();
      }
      out.push(q);
    }
    return out.slice(0, -1);
  };
  return [...half(p), ...half([...p].reverse())];
}

/** Was vom Foto das Gerät verlässt: `box` in Fotopixeln, alles außerhalb von `outline` wird grau übermalt. */
export interface CropPlan { outline: Pt[]; x: number; y: number; width: number; height: number; scale: number; }

/** Längste Seite des Ausschnitts — Spiegel von `BoardPhotoService.FullEdge`. */
export const CROP_EDGE = 2200;
/** Kleine Bretter werden höchstens so weit vergrößert (mehr bringt dem Modell nichts). */
const MAX_UPSCALE = 2.5;
/** Rand um die Spielfläche (Feldbreiten) und Luft nach oben für die Figurenhöhe (Feldkanten). */
const BORDER = 0.55, HEADROOM = 1.9;

/**
 * Der Brettausschnitt: Spielfläche samt Rand, dazu über jeder Ecke Platz für eine stehende Figur — sonst nichts, denn auf
 * solchen Fotos sitzen Menschen am Brett. `null`, wenn nichts davon im Foto liegt.
 */
export function cropPlan(c: Corners, photoWidth: number, photoHeight: number, maxEdge = CROP_EDGE): CropPlan | null {
  const h = BoardHomography.from(c);
  if (!h) return null;
  const pts: Pt[] = [];
  for (const [u, v] of BOARD) {
    const iu = u === 0 ? 1 : -1, iv = v === 0 ? 1 : -1;
    const a = h.toPhoto(u, v), b = h.toPhoto(u + iu, v), d = h.toPhoto(u, v + iv);
    const edge = Math.max(Math.hypot(b.x - a.x, b.y - a.y), Math.hypot(d.x - a.x, d.y - a.y));
    // Rand geradlinig nach außen statt über die Homographie: nahe am Horizont liefe die sonst davon.
    pts.push({ x: a.x - (b.x - a.x) * BORDER - (d.x - a.x) * BORDER, y: a.y - (b.y - a.y) * BORDER - (d.y - a.y) * BORDER });
    pts.push({ x: a.x, y: a.y - edge * HEADROOM });
  }
  const outline = hull(pts);
  const x = Math.max(0, Math.floor(Math.min(...outline.map(p => p.x))));
  const y = Math.max(0, Math.floor(Math.min(...outline.map(p => p.y))));
  const right = Math.min(photoWidth, Math.ceil(Math.max(...outline.map(p => p.x))));
  const bottom = Math.min(photoHeight, Math.ceil(Math.max(...outline.map(p => p.y))));
  const width = right - x, height = bottom - y;
  if (width < 20 || height < 20) return null;
  return { outline, x, y, width, height, scale: Math.min(MAX_UPSCALE, maxEdge / Math.max(width, height)) };
}

/** Fotopunkt → Pixel des Ausschnitts. */
export function toCrop(p: Pt, plan: CropPlan): Pt { return { x: (p.x - plan.x) * plan.scale, y: (p.y - plan.y) * plan.scale }; }
