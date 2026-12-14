/**
 * Das Schachbrett auf einem Foto finden („Stellung aus Bild“) — reine Rechnung auf einem Graubild, ohne DOM, läuft im Worker
 * (`board-finder.worker.ts`). Gesucht sind die Ecken der 64 Felder, nicht die des Rahmens.
 *
 * 1. Kreuzungspunkte: wo vier Felder zusammenstoßen, ist das Bild ein Sattel (hell/dunkel/hell/dunkel im Kreis).
 * 2. Gitter: von vier zusammenpassenden Kreuzungen aus wächst ein Netz; die Homographie sagt voraus, wo die nächste liegt.
 * 3. Lage: welche 8 × 8 Felder des Netzes das Brett sind, sagt der Farbwechsel an den Feldgrenzen.
 * 4. Sicherheit: wie viele Grenzen den Wechsel zeigen und wie klar die zweitbeste Lage verliert.
 */
import type { Corners, Pt } from './board-homography';

export interface GrayImage { data: Uint8Array | Uint8ClampedArray | Float32Array; width: number; height: number; }
export interface BoardFind {
  /** Vier Ecken im Uhrzeigersinn (Namen noch offen), Pixel des übergebenen Bilds. */
  corners: Corners;
  confidence: number;
  stats: FindStats;
}
/** `good`: Anteil der Feldgrenzen mit Farbwechsel · `margin`: Vorsprung vor der um ein Feld verschobenen Lage · `error`: Restfehler
 *  der Kreuzungen (Felder) · `inside`: Anteil des Bretts im Bild · `skew`: 0 = so kann eine Kamera ein Quadrat sehen · `minSide`: px. */
export interface FindStats { points: number; good: number; margin: number; error: number; inside: number; skew: number; minSide: number; }

/** Längste Seite des Graubilds, auf dem gesucht wird. */
export const FIND_EDGE = 1600;

interface Saddle { x: number; y: number; score: number; rays: { a: number; s: number }[]; }
interface Lattice { pts: Map<number, Saddle>; h: number[]; img: Img; scale: number; }
type Img = { data: Float32Array; width: number; height: number };

const RING = 32;
const COS = Array.from({ length: RING }, (_, i) => Math.cos(i / RING * 2 * Math.PI));
const SIN = Array.from({ length: RING }, (_, i) => Math.sin(i / RING * 2 * Math.PI));
const key = (i: number, j: number) => (i + 64) * 128 + j + 64;
const unkey = (k: number): [number, number] => [Math.floor(k / 128) - 64, k % 128 - 64];

/**
 * Kann eine Kamera ein quadratisches Brett so sehen? Für die beste Brennweite (Bildmitte = Hauptpunkt) die Abweichung der
 * beiden Brettrichtungen von „gleich lang und rechtwinklig“; 0 = passt genau.
 */
function skew(h: number[], width: number, height: number): number {
  const cx = width / 2, cy = height / 2, edge = Math.max(width, height);
  const a = [h[0] - cx * h[6], h[3] - cy * h[6], h[6]], b = [h[1] - cx * h[7], h[4] - cy * h[7], h[7]];
  let best = Infinity;
  for (let f = 0.5; f < 6; f *= 1.15) {
    const z = f * edge;
    const aa = a[0] * a[0] + a[1] * a[1] + a[2] * a[2] * z * z, bb = b[0] * b[0] + b[1] * b[1] + b[2] * b[2] * z * z;
    const ab = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] * z * z;
    best = Math.min(best, Math.hypot(Math.log(aa / bb) / 2, ab / Math.sqrt(aa * bb)));
  }
  return best;
}

/** Schwellen aus der Messung (docs/api/stellung-aus-bild.md): lieber kein Vorschlag als ein falscher. */
function isSure({ good, margin, inside, skew, error, minSide }: FindStats): boolean {
  return good >= 0.7 && inside >= 0.7 && margin >= 6 + 15 * (1 - inside) && skew <= 0.15 && error <= 0.05 && minSide >= 8;
}

/**
 * Das Brett im Foto, `null`, wenn die Suche nicht sicher ist. Bei mehreren Brettern gilt das größte — und ist gerade das
 * größte unsicher, gibt es keinen Vorschlag statt des Bretts dahinter.
 */
export function findBoard(gray: GrayImage): Corners | null { return choose(findBoards(gray))?.corners ?? null; }

export function choose(found: readonly BoardFind[]): BoardFind | null {
  const plausible = found.filter(b => isSure(b.stats) || (b.stats.good >= 0.6 && b.stats.skew <= 0.15));
  const largest = plausible.reduce((m, b) => Math.max(m, area(b.corners)), 0);
  return found.find(b => isSure(b.stats) && area(b.corners) >= largest * 0.6) ?? null;
}

function area(c: Corners): number { return Math.abs(c.reduce((s, p, i) => { const q = c[(i + 1) % 4]; return s + p.x * q.y - q.x * p.y; }, 0)) / 2; }

export function findBoards(gray: GrayImage): BoardFind[] {
  const found: BoardFind[] = [];
  let img = blur(gray), scale = 1;
  for (let level = 0; level < 3 && Math.max(img.width, img.height) >= 300; level++) {
    const saddles = findSaddles(img, 5), grid = new Buckets(saddles, 24);
    for (const l of growAll(saddles, grid, img, scale)) {
      const b = place(l, grid);
      if (b) found.push(b);
    }
    img = blur(halve(img)); scale *= 2;
  }
  return found.sort((a, b) => b.confidence - a.confidence);
}

// ---------- Bild ----------

function blur(src: GrayImage): Img {
  const { width: w, height: h, data } = src;
  const tmp = new Float32Array(w * h), out = new Float32Array(w * h);
  // [1 4 6 4 1] / 16, waagrecht und senkrecht
  for (let y = 0; y < h; y++) {
    const o = y * w;
    for (let x = 0; x < w; x++) {
      const a = data[o + (x > 1 ? x - 2 : 0)], b = data[o + (x > 0 ? x - 1 : 0)], c = data[o + x];
      const d = data[o + (x < w - 1 ? x + 1 : w - 1)], e = data[o + (x < w - 2 ? x + 2 : w - 1)];
      tmp[o + x] = (a + e + 4 * (b + d) + 6 * c) / 16;
    }
  }
  for (let y = 0; y < h; y++) {
    const a = Math.max(0, y - 2) * w, b = Math.max(0, y - 1) * w, c = y * w, d = Math.min(h - 1, y + 1) * w, e = Math.min(h - 1, y + 2) * w;
    for (let x = 0; x < w; x++) out[c + x] = (tmp[a + x] + tmp[e + x] + 4 * (tmp[b + x] + tmp[d + x]) + 6 * tmp[c + x]) / 16;
  }
  return { data: out, width: w, height: h };
}

function halve(src: Img): Img {
  const w = src.width >> 1, h = src.height >> 1, out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = 2 * y * src.width + 2 * x;
    out[y * w + x] = (src.data[o] + src.data[o + 1] + src.data[o + src.width] + src.data[o + src.width + 1]) / 4;
  }
  return { data: out, width: w, height: h };
}

function at(img: Img, x: number, y: number): number {
  const w = img.width;
  if (!(x >= 0 && y >= 0 && x < w - 1 && y < img.height - 1)) return NaN;
  const ix = x | 0, iy = y | 0, fx = x - ix, fy = y - iy, o = iy * w + ix, d = img.data;
  return (d[o] * (1 - fx) + d[o + 1] * fx) * (1 - fy) + (d[o + w] * (1 - fx) + d[o + w + 1] * fx) * fy;
}

// ---------- 1. Kreuzungspunkte ----------

function findSaddles(img: Img, radius: number): Saddle[] {
  const { data: d, width: w, height: h } = img;
  const resp = new Float32Array(w * h);
  const m = radius + 2;
  for (let y = m; y < h - m; y++) for (let x = m; x < w - m; x++) {
    const o = y * w + x;
    const xx = d[o - 2] + d[o + 2] - 2 * d[o], yy = d[o - 2 * w] + d[o + 2 * w] - 2 * d[o];
    const xy = (d[o + 2 * w + 2] + d[o - 2 * w - 2] - d[o + 2 * w - 2] - d[o - 2 * w + 2]) / 4;
    const s = xy * xy - xx * yy / 4;
    if (s > 16) resp[o] = s;
  }
  const out: Saddle[] = [];
  for (let y = m; y < h - m; y++) for (let x = m; x < w - m; x++) {
    const o = y * w + x, r = resp[o];
    if (r === 0) continue;
    let top = true;
    for (let dy = -3; dy <= 3 && top; dy++) for (let dx = -3; dx <= 3; dx++) {
      const q = resp[o + dy * w + dx];
      if (q > r || (q === r && (dy < 0 || (dy === 0 && dx < 0)))) { top = false; break; }
    }
    if (!top) continue;
    const s = ring(img, x, y, radius);
    if (s) out.push(s);
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 2500);
}

/** Rundherum genau vier Wechsel, gegenüber jeweils gleich hell: das ist eine Feldkreuzung, keine Figur und keine Kante. */
function ring(img: Img, x0: number, y0: number, radius: number): Saddle | null {
  const { x, y } = subpixel(img, x0, y0);
  const v = new Array<number>(RING);
  let mean = 0;
  for (let i = 0; i < RING; i++) {
    v[i] = at(img, x + radius * COS[i], y + radius * SIN[i]);
    if (Number.isNaN(v[i])) return null;
    mean += v[i] / RING;
  }
  let lo = 0, hi = 0, nl = 0, nh = 0;
  for (const q of v) if (q > mean) { hi += q; nh++; } else { lo += q; nl++; }
  if (!nl || !nh) return null;
  const mid = (hi / nh + lo / nl) / 2, amp = (hi / nh - lo / nl) / 2;
  if (amp < 4) return null;
  let sym = 0, anti = 0;
  for (let i = 0; i < RING / 2; i++) { const a = v[i] - mid, b = v[i + RING / 2] - mid; sym += Math.abs(a + b); anti += Math.abs(a - b); }
  if (anti > sym * 0.6) return null;
  const rays: { a: number; s: number }[] = [];
  for (let i = 0; i < RING; i++) {
    const a = v[i] - mid, b = v[(i + 1) % RING] - mid;
    if ((a > 0) === (b > 0)) continue;
    rays.push({ a: (i + a / (a - b)) / RING * 2 * Math.PI, s: b > 0 ? 1 : -1 });
  }
  if (rays.length !== 4) return null;
  // gegenüberliegende Strahlen liegen auf einer Geraden
  for (let i = 0; i < 2; i++) if (Math.abs(rays[i + 2].a - rays[i].a - Math.PI) > 0.5) return null;
  return { x, y, score: sym - anti, rays };
}

/** Sattelpunkt der quadratischen Näherung. */
function subpixel(img: Img, x: number, y: number): Pt {
  const { data: d, width: w } = img, o = y * w + x;
  const gx = (d[o + 2] - d[o - 2]) / 4, gy = (d[o + 2 * w] - d[o - 2 * w]) / 4;
  const xx = (d[o + 2] + d[o - 2] - 2 * d[o]) / 4, yy = (d[o + 2 * w] + d[o - 2 * w] - 2 * d[o]) / 4;
  const xy = (d[o + 2 * w + 2] + d[o - 2 * w - 2] - d[o + 2 * w - 2] - d[o - 2 * w + 2]) / 16;
  const det = xx * yy - xy * xy;
  if (Math.abs(det) < 1e-6) return { x, y };
  const dx = -(yy * gx - xy * gy) / det, dy = -(xx * gy - xy * gx) / det;
  return Math.hypot(dx, dy) > 2 ? { x, y } : { x: x + dx, y: y + dy };
}

// ---------- 2. Gitter ----------

class Buckets {
  private readonly cells = new Map<number, Saddle[]>();
  private readonly size: number;
  constructor(list: readonly Saddle[], size: number) {
    this.size = size;
    for (const s of list) {
      const k = this.k(s.x / size | 0, s.y / size | 0);
      const c = this.cells.get(k);
      if (c) c.push(s); else this.cells.set(k, [s]);
    }
  }
  private k(x: number, y: number): number { return y * 4096 + x; }
  near(x: number, y: number, r: number): Saddle[] {
    const out: Saddle[] = [], z = this.size;
    for (let cy = Math.max(0, (y - r) / z | 0); cy <= (y + r) / z; cy++) for (let cx = Math.max(0, (x - r) / z | 0); cx <= (x + r) / z; cx++) {
      for (const s of this.cells.get(this.k(cx, cy)) ?? []) if (Math.hypot(s.x - x, s.y - y) <= r) out.push(s);
    }
    return out;
  }
}

const angDiff = (a: number, b: number) => { const d = Math.abs(a - b) % (2 * Math.PI); return d > Math.PI ? 2 * Math.PI - d : d; };

/** Nächste Kreuzung entlang eines Strahls, an der die Feldgrenze mit derselben hellen Seite ankommt. */
function neighbour(s: Saddle, ray: { a: number; s: number }, grid: Buckets, maxR: number): Saddle | null {
  for (let r = maxR / 8; r <= maxR; r *= 2) {
    let best: Saddle | null = null, bestD = Infinity;
    for (const q of grid.near(s.x, s.y, r)) {
      if (q === s) continue;
      const d = Math.hypot(q.x - s.x, q.y - s.y);
      if (d < 7 || d >= bestD) continue;
      const a = Math.atan2(q.y - s.y, q.x - s.x);
      if (angDiff(a, ray.a) > 0.22) continue;
      if (!q.rays.some(t => t.s === -ray.s && angDiff(t.a, a + Math.PI) < 0.3)) continue;
      best = q; bestD = d;
    }
    if (best) return best;
  }
  return null;
}

function growAll(saddles: Saddle[], grid: Buckets, img: Img, scale: number): Lattice[] {
  const maxR = Math.max(img.width, img.height) / 6;
  const used = new Map<Saddle, number>(), out: Lattice[] = [];
  const links = new Map<Saddle, (Saddle | null)[]>();
  const link = (s: Saddle) => {
    let l = links.get(s);
    if (!l) links.set(s, l = s.rays.map(r => neighbour(s, r, grid, maxR)));
    return l;
  };
  for (const s of saddles) {
    if ((used.get(s) ?? 0) >= 12) continue;
    const l = link(s);
    let best: Lattice | null = null;
    for (let i = 0; i < 4; i++) {
      const a = l[i], b = l[(i + 1) % 4];
      if (!a || !b) continue;
      const c = link(a).find(q => q && q !== s && link(b).includes(q));
      if (!c) continue;
      const g = grow([[0, 0, s], [1, 0, a], [0, 1, b], [1, 1, c]], grid, img, scale);
      if (g && (!best || g.pts.size > best.pts.size)) best = g;
      if (best && best.pts.size >= 25) break;
    }
    if (!best) { used.set(s, 99); continue; }
    for (const p of best.pts.values()) used.set(p, Math.max(used.get(p) ?? 0, best.pts.size));
    if (best.pts.size >= 9) out.push(best);
  }
  return out.sort((a, b) => b.pts.size - a.pts.size).slice(0, 6);
}

/** Nachbarn, die vom Netz aus versucht werden — auch über eine verdeckte Kreuzung hinweg. */
const STEPS = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1], [2, 0], [-2, 0], [0, 2], [0, -2], [2, 1], [1, 2], [-2, 1], [-1, 2], [2, -1], [1, -2], [-2, -1], [-1, -2]];

function grow(start: [number, number, Saddle][], grid: Buckets, img: Img, scale: number): Lattice | null {
  const pts = new Map<number, Saddle>(start.map(([i, j, s]) => [key(i, j), s]));
  let h = fit(pts);
  if (!h) return null;
  const sign = checker(img, h, 0, 0);
  if (!sign) return null;
  for (let round = 0; round < 24; round++) {
    let added = 0;
    const taken = new Set(pts.values());
    for (const k of [...pts.keys()]) {
      const [i, j] = unkey(k);
      for (const [di, dj] of pts.size < 7 ? STEPS.slice(0, 4) : STEPS) {
        const ni = i + di, nj = j + dj;
        if (Math.abs(ni) > 9 || Math.abs(nj) > 9 || pts.has(key(ni, nj))) continue;
        const s = nearest(h, ni, nj, grid, pts.size < 7 ? 0.28 : 0.15);
        if (!s || taken.has(s)) continue;
        if (Math.sign(checker(img, h, ni, nj)) !== Math.sign(sign) * ((ni + nj) & 1 ? -1 : 1)) continue;
        pts.set(key(ni, nj), s); taken.add(s); added++;
      }
    }
    if (!added && round > 0) break;
    const next = robust(pts, h);
    if (!next) return null;
    h = next;
    // Ausreißer wieder hinaus
    for (const [k, s] of pts) if (pts.size > 6 && offset(h, k, s) > 0.12) pts.delete(k);
    if (pts.size < 4) return null;
  }
  return { pts, h, img, scale };
}

/** Abstand einer Kreuzung von ihrer Vorhersage in Feldkanten (ein Pixel Messfehler ist frei). */
function offset(h: number[], k: number, s: Saddle): number {
  const [i, j] = unkey(k), p = project(h, i, j);
  return Math.max(0, Math.hypot(p.x - s.x, p.y - s.y) - 0.5) / cell(h, i, j);
}

/** Ausgleich, bei dem einzelne falsche Punkte (Figurenfüße) kaum zählen. */
function robust(pts: Map<number, Saddle>, start: number[]): number[] | null {
  let h: number[] | null = pts.size < 7 ? fit(pts) : start;
  for (let i = 0; i < 4 && h && pts.size >= 7; i++) { const g: number[] = h; h = fit(pts, k => 1 / (1 + (offset(g, k, pts.get(k)!) / 0.04) ** 2)); }
  return h;
}

function nearest(h: number[], i: number, j: number, grid: Buckets, tol: number): Saddle | null {
  const p = project(h, i, j), size = cell(h, i, j);
  if (!(size > 5) || !Number.isFinite(p.x + p.y)) return null;
  let best: Saddle | null = null, d = Infinity;
  for (const s of grid.near(p.x, p.y, tol * size + 1)) { const e = Math.hypot(s.x - p.x, s.y - p.y); if (e < d) { d = e; best = s; } }
  return best;
}

/** Wie stark wechselt die Farbe um die Kreuzung (i, j)? Vorzeichen = welche Diagonale hell ist. */
function checker(img: Img, h: number[], i: number, j: number): number {
  let v = 0;
  for (const [a, b] of [[1, 1], [-1, -1], [1, -1], [-1, 1]]) {
    const p = project(h, i + a * 0.25, j + b * 0.25), q = at(img, p.x, p.y);
    if (Number.isNaN(q)) return 0;
    v += a * b * q;
  }
  return v / 4;
}

function project(h: number[], u: number, v: number): Pt {
  const w = h[6] * u + h[7] * v + h[8];
  return w > 0 ? { x: (h[0] * u + h[1] * v + h[2]) / w, y: (h[3] * u + h[4] * v + h[5]) / w } : { x: NaN, y: NaN };
}

/** Kürzere der beiden Feldkanten an (i, j). */
function cell(h: number[], i: number, j: number): number {
  const a = project(h, i - 0.5, j), b = project(h, i + 0.5, j), c = project(h, i, j - 0.5), d = project(h, i, j + 0.5);
  return Math.min(Math.hypot(a.x - b.x, a.y - b.y), Math.hypot(c.x - d.x, c.y - d.y));
}

/** Homographie Gitter → Bild, kleinste Quadrate (normiert, h33 = 1 in normierten Werten). */
function fit(pts: Map<number, Saddle>, weight?: (k: number) => number): number[] | null {
  const n = pts.size;
  let mu = 0, mv = 0, mx = 0, my = 0;
  for (const [k, s] of pts) { const [i, j] = unkey(k); mu += i / n; mv += j / n; mx += s.x / n; my += s.y / n; }
  let sx = 0, su = 0;
  for (const [k, s] of pts) { const [i, j] = unkey(k); su += Math.hypot(i - mu, j - mv) / n; sx += Math.hypot(s.x - mx, s.y - my) / n; }
  if (su < 1e-6 || sx < 1e-6) return null;
  const a = Array.from({ length: 8 }, () => new Array<number>(9).fill(0));
  const add = (r: number[], w: number) => { for (let p = 0; p < 8; p++) for (let q = 0; q < 9; q++) a[p][q] += w * r[p] * r[q]; };
  for (const [k, s] of pts) {
    const [i, j] = unkey(k), u = (i - mu) / su, v = (j - mv) / su, x = (s.x - mx) / sx, y = (s.y - my) / sx, w = weight?.(k) ?? 1;
    add([u, v, 1, 0, 0, 0, -u * x, -v * x, x], w);
    add([0, 0, 0, u, v, 1, -u * y, -v * y, y], w);
  }
  for (let i = 0; i < 8; i++) {
    let p = i;
    for (let r = i + 1; r < 8; r++) if (Math.abs(a[r][i]) > Math.abs(a[p][i])) p = r;
    if (Math.abs(a[p][i]) < 1e-9) return null;
    [a[i], a[p]] = [a[p], a[i]];
    for (let r = 0; r < 8; r++) {
      if (r === i) continue;
      const f = a[r][i] / a[i][i];
      for (let c = i; c < 9; c++) a[r][c] -= f * a[i][c];
    }
  }
  const g = [...a.map((r, i) => r[8] / r[i]), 1];
  // zurück in Pixel: T⁻¹ · g · S
  const t = [0, 1, 2].map(c => [g[c] * sx + mx * g[6 + c], g[3 + c] * sx + my * g[6 + c], g[6 + c]]);
  const out: number[] = [];
  for (let r = 0; r < 3; r++) out.push(t[0][r] / su, t[1][r] / su, t[2][r] - (t[0][r] * mu + t[1][r] * mv) / su);
  return out;
}

// ---------- 3. Lage des Bretts im Gitter ----------

/** Ab hier zählt ein Farbwechsel als gesehen (1 = so stark wie an den gefundenen Kreuzungen). */
const TAU = 0.35;

/**
 * Spricht der Wechsel c für eine Brettreihe (> 0) oder für den Rahmen (< 0)? Logarithmus des Verhältnisses zweier einfacher
 * Modelle: Brett = voller Wechsel oder von einer Figur verdeckt (beliebig), Rahmen = kein Wechsel oder verdeckt. Deshalb zählt
 * ein GLATTER Übergang stark dagegen, ein verkehrter kaum.
 */
function evidence(c: number): number {
  const board = 0.65 * Math.exp(-(((1 - c) / 0.35) ** 2) / 2) / 0.35 * 0.4 + 0.35 * 0.5;
  const frame = 0.75 * Math.exp(-((c / 0.14) ** 2) / 2) / 0.14 * 0.4 + 0.25 * 0.5;
  return Math.log(board / frame);
}

function place(l: Lattice, grid: Buckets): BoardFind | null {
  const { h, pts, img } = l;
  let i0 = 99, i1 = -99, j0 = 99, j1 = -99;
  for (const k of pts.keys()) { const [i, j] = unkey(k); i0 = Math.min(i0, i); i1 = Math.max(i1, i); j0 = Math.min(j0, j); j1 = Math.max(j1, j); }
  const sign = [...pts.keys()].reduce((s, k) => { const [i, j] = unkey(k); return s + checker(img, h, i, j) * ((i + j) & 1 ? -1 : 1); }, 0) / pts.size;
  const ref = Math.abs(sign);
  if (ref < 2) return null;
  // Farbwechsel an jeder Feldgrenze; u-Grenze (i, j) trennt die Felder (i−1, j) und (i, j), v-Grenze entsprechend
  const memo = new Map<string, number>();
  const border = (i: number, j: number, along: 0 | 1): number => {
    const id = `${i},${j},${along}`;
    let c = memo.get(id);
    if (c !== undefined) return c;
    const vals: number[] = [];
    for (const t of [0.12, 0.31, 0.5, 0.69, 0.88]) {
      const a = along ? project(h, i + t, j - 0.16) : project(h, i - 0.16, j + t);
      const b = along ? project(h, i + t, j + 0.16) : project(h, i + 0.16, j + t);
      vals.push((at(img, b.x, b.y) - at(img, a.x, a.y)));
    }
    const ok = vals.filter(v => !Number.isNaN(v)).sort((x, y) => x - y);
    // Feld (i, j) ist hell, wenn (i + j) gerade und sign > 0
    c = ok.length < 3 ? NaN : Math.max(-1, Math.min(1, ok[ok.length >> 1] / (2 * ref) * Math.sign(sign) * ((i + j) & 1 ? -1 : 1)));
    memo.set(id, c);
    return c;
  };
  // Eine Reihe ist nur dann eine Brettreihe, wenn sie IN sich wechselt (der Rahmen tut das nicht) …
  const across = (k: number, from: number, along: 0 | 1) => {
    let sum = 0, good = 0, seen = 0;
    for (let b = 1; b < 8; b++) {
      const c = along ? border(k, from + b, 1) : border(from + b, k, 0);
      if (Number.isNaN(c)) continue;
      seen++; sum += evidence(c); if (c > TAU) good++;
    }
    return { sum: Math.max(-6, Math.min(9, sum)), good, seen };
  };
  // … und zur Nachbarreihe hin wechseln helle UND dunkle Felder (gegen einen hellen Rahmen nur die dunklen).
  const between = (k: number, from: number, along: 0 | 1) => {
    const sum = [0, 0], n = [0, 0];
    for (let b = 0; b < 8; b++) {
      const c = along ? border(from + b, k, 1) : border(k, from + b, 0);
      if (!Number.isNaN(c)) { sum[b & 1] += c; n[b & 1]++; }
    }
    return n[0] && n[1] ? (n[0] + n[1]) * (Math.min(sum[0] / n[0], sum[1] / n[1]) - TAU) : 0;
  };
  const score = (u: number, v: number) => {
    let s = 0, good = 0, seen = 0;
    for (let a = 0; a < 8; a++) for (const c of [across(v + a, u, 0), across(u + a, v, 1)]) {
      s += c.sum; good += c.good; seen += c.seen;
    }
    for (let a = 1; a < 8; a++) s += between(u + a, v, 0) + between(v + a, u, 1);
    for (const k of pts.keys()) { const [i, j] = unkey(k); s += i <= u || i >= u + 8 || j <= v || j >= v + 8 ? -1 : 1; }
    return { s, good: seen ? good / seen : 0, seen, u, v };
  };
  const all = [];
  for (let u = Math.min(i0 - 1, i1 - 8); u <= Math.max(i0, i1 - 7); u++) for (let v = Math.min(j0 - 1, j1 - 8); v <= Math.max(j0, j1 - 7); v++) all.push(score(u, v));
  all.sort((a, b) => b.s - a.s);
  let best = all[0];
  for (let moved = true; moved;) {
    moved = false;
    for (const [a, b] of STEPS.slice(0, 4)) { const n = score(best.u + a, best.v + b); if (n.s > best.s) { best = n; moved = true; } }
  }
  const second = Math.max(...[[1, 0], [-1, 0], [0, 1], [0, -1]].map(([a, b]) => score(best.u + a, best.v + b).s));
  // ---------- Nachziehen: nur Kreuzungen im Brett ----------
  const inner = new Map<number, Saddle>();
  for (const [k, s] of pts) { const [i, j] = unkey(k); if (i > best.u && i < best.u + 8 && j > best.v && j < best.v + 8) inner.set(k, s); }
  if (inner.size < 8) return null;
  let hh = robust(inner, h) ?? h;
  for (let round = 0; round < 2; round++) {
    const taken = new Set(inner.values());
    for (let i = best.u + 1; i < best.u + 8; i++) for (let j = best.v + 1; j < best.v + 8; j++) {
      const k = key(i, j);
      if (inner.has(k)) continue;
      const q = nearest(hh, i, j, grid, 0.12);
      if (q && !taken.has(q) && Math.sign(checker(img, hh, i, j)) === Math.sign(sign) * ((i + j) & 1 ? -1 : 1)) { inner.set(k, q); taken.add(q); }
    }
    for (const [k, q] of inner) if (offset(hh, k, q) > 0.12) inner.delete(k);
    if (inner.size < 8) return null;
    hh = robust(inner, hh) ?? hh;
  }
  let err = 0;
  for (const [k, s] of inner) { const [i, j] = unkey(k), p = project(hh, i, j); err += Math.hypot(p.x - s.x, p.y - s.y) / cell(hh, i, j) / inner.size; }
  const raw = [[0, 0], [0, 8], [8, 8], [8, 0]].map(([a, b]) => project(hh, best.u + a, best.v + b));
  if (raw.some(p => !Number.isFinite(p.x + p.y))) return null;
  // Pixelmitten: ein halbiertes Bild ist um ein halbes Pixel versetzt
  let c = raw.map(p => ({ x: (p.x + 0.5) * l.scale - 0.5, y: (p.y + 0.5) * l.scale - 0.5 }));
  if (c.reduce((s, p, i) => { const q = c[(i + 1) % 4]; return s + p.x * q.y - q.x * p.y; }, 0) < 0) c = [c[0], c[3], c[2], c[1]];
  const stats: FindStats = {
    points: inner.size, good: best.good, margin: best.s - second, error: err,
    inside: best.seen / 112, skew: skew(hh, img.width, img.height), minSide: Math.min(...c.map((p, i) => Math.hypot(p.x - c[(i + 1) % 4].x, p.y - c[(i + 1) % 4].y))) / 8,
  };
  return { corners: c as unknown as Corners, confidence: best.s, stats };
}
