/**
 * Distanz bis Matt für „König + Figur(en) gegen blanken König“ (Endspieltrainer Stufe 1, Issue #30), im Browser per
 * Rückwärtsanalyse berechnet. Weiß hat immer die Figuren. Aufbau, Messwerte und Entscheidung gegen eine mitgelieferte
 * Tabelle: docs/frontend/endspieltrainer.md.
 *
 * Felder: 0 = a1 … 63 = h8. Der weiße König steht nach Drehen/Spiegeln immer im Dreieck a1–d1–d4 (10 Felder), bei zwei
 * Türmen steht das kleinere Turmfeld vorn. Steht der König auf der Diagonale, hat eine Stellung zwei Schreibweisen;
 * beide tragen denselben Wert ({@link mark}).
 */

export type EndgamePiece = 'q' | 'r' | 'b' | 'n';
/** Figuren der Angreiferseite, schwächere Tabellen ergeben sich durch Weglassen. */
export type Material = 'q' | 'r' | 'rr' | 'bb' | 'bn';

export interface EndgameTable {
  material: Material;
  /** Weiß am Zug: n = Matt in n Zügen; {@link ILLEGAL}. */
  white: Uint8Array;
  /** Schwarz am Zug: n = matt nach n weiteren weißen Zügen (0 = matt); {@link DRAW} = Patt oder Figur fällt; {@link ILLEGAL}. */
  black: Uint8Array;
}

/** Tabellen eines Themas: bei zwei Türmen auch die für einen Turm (einer kann fallen). */
export type EndgameTables = Partial<Record<Material, EndgameTable>>;

export const ILLEGAL = 255;
export const DRAW = 254;

/** Stellung mit Weiß als Angreifer; `pieces` in der Reihenfolge des Materials. */
export interface EndgamePosition { wk: number; bk: number; pieces: readonly number[]; }

const file = (s: number) => s & 7;
const rank = (s: number) => s >> 3;

/** Die acht Drehungen/Spiegelungen je Feld. */
export const SYM: Uint8Array[] = Array.from({ length: 8 }, (_, t) => Uint8Array.from({ length: 64 }, (_x, s) => {
  let f = file(s), r = rank(s);
  if (t & 1) f = 7 - f;
  if (t & 2) r = 7 - r;
  if (t & 4) [f, r] = [r, f];
  return r * 8 + f;
}));

/** Dreieck a1–d1–d4: Feld → 0…9, sonst 255. */
export const TRIANGLE: number[] = [];
export const TRI_INDEX = new Uint8Array(64).fill(255);
for (let r = 0; r < 4; r++) for (let f = r; f < 4; f++) { TRI_INDEX[r * 8 + f] = TRIANGLE.length; TRIANGLE.push(r * 8 + f); }
/** Je Königsfeld die Abbildung, die es ins Dreieck bringt. */
export const TO_TRI = Uint8Array.from({ length: 64 }, (_, s) => SYM.findIndex(m => TRI_INDEX[m[s]] !== 255));
export const ON_DIAGONAL = (s: number) => file(s) === rank(s);
/** Spiegelung an der Diagonale a1–h8. */
export const FLIP = SYM[4];

export const KING: number[][] = Array.from({ length: 64 }, (_, s) => {
  const out: number[] = [];
  for (let t = 0; t < 64; t++) {
    if (t !== s && Math.abs(file(t) - file(s)) <= 1 && Math.abs(rank(t) - rank(s)) <= 1) out.push(t);
  }
  return out;
});

const ROOK_DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const BISHOP_DIRS = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
const QUEEN_DIRS = [...ROOK_DIRS, ...BISHOP_DIRS];
const raysOf = (dirs: number[][]): number[][][] => Array.from({ length: 64 }, (_, s) => dirs.map(([df, dr]) => {
  const ray: number[] = [];
  for (let f = file(s) + df, r = rank(s) + dr; f >= 0 && f < 8 && r >= 0 && r < 8; f += df, r += dr) ray.push(r * 8 + f);
  return ray;
}).filter(ray => ray.length));
const KNIGHT = [[1, 2], [2, 1], [-1, 2], [-2, 1], [1, -2], [2, -1], [-1, -2], [-2, -1]];
/** Je Feld die Zugrichtungen einer Figur; ein Springersprung ist eine Richtung mit einem Feld. */
export const RAYS: Record<EndgamePiece, number[][][]> = {
  r: raysOf(ROOK_DIRS), q: raysOf(QUEEN_DIRS), b: raysOf(BISHOP_DIRS),
  n: raysOf(KNIGHT).map(rays => rays.map(ray => ray.slice(0, 1))),
};

/** Greift `piece` auf `from` das Feld `to` an? `x`, `y` sind die übrigen Steine im Weg (-1 = keiner). */
export function attacks(piece: EndgamePiece, from: number, to: number, x: number, y: number): boolean {
  if (from === to) return false;
  const df = file(to) - file(from), dr = rank(to) - rank(from);
  if (piece === 'n') return Math.abs(df * dr) === 2;
  if (df !== 0 && dr !== 0 ? piece === 'r' || Math.abs(df) !== Math.abs(dr) : piece === 'b') return false;
  const step = Math.sign(dr) * 8 + Math.sign(df);
  for (let s = from + step; s !== to; s += step) if (s === x || s === y) return false;
  return true;
}

/** Liegen zwei Felder nebeneinander (oder aufeinander)? */
export const NEAR = Uint8Array.from({ length: 64 * 64 }, (_, i) => {
  const a = i >> 6, b = i & 63;
  return Math.abs(file(a) - file(b)) <= 1 && Math.abs(rank(a) - rank(b)) <= 1 ? 1 : 0;
});

/** Index bei weißem König im Dreieck (`k` = 0…9); `p2` = -1 bei einer Figur. */
function slot(k: number, bk: number, p1: number, p2: number): number {
  const base = (k * 64 + bk) * 64;
  if (p2 < 0) return base + p1;
  return p1 < p2 ? (base + p1) * 64 + p2 : (base + p2) * 64 + p1;
}

/**
 * Berechnet die Tabelle. `rr` braucht die fertige Turm-Tabelle: schlägt der König einen Turm, geht es mit einem weiter; bei
 * jedem anderen Material reicht der Rest nicht zum Matt.
 *
 * Verfahren: je Stellung mit Schwarz am Zug wird gezählt, wie viele Königszüge noch nicht verlieren. Bekommt eine Stellung mit
 * Weiß am Zug ihren Wert, sinkt der Zähler aller Stellungen, aus denen der König dorthin zieht; bei 0 ist Schwarz verloren, und
 * die Rücknahme der weißen Züge liefert die nächste Stufe. So wird jede Stellung nur einmal angefasst.
 */
export function computeTable(m: Material, rook?: EndgameTable): EndgameTable {
  const two = m.length === 2, sorted = m[0] === m[1];
  if (m === 'rr' && !rook) throw new Error('Zwei Türme brauchen die Turm-Tabelle');
  const pa = m[0] as EndgamePiece, pb = (m[1] ?? m[0]) as EndgamePiece;
  const cells = 10 * 64 * 64 * (two ? 64 : 1);
  const white = new Uint8Array(cells).fill(ILLEGAL);
  const black = new Uint8Array(cells).fill(ILLEGAL);
  /** Züge von Schwarz, die noch nicht verlieren. */
  const escapes = new Uint8Array(cells);
  /** Späteste Stufe, auf die ein Turmfang die Stellung schiebt. */
  const capture = rook ? new Uint8Array(cells) : null;
  const at = (k: number, bk: number, p1: number, p2: number) =>
    two && !sorted ? (((k << 6 | bk) << 6 | p1) << 6) | p2 : slot(k, bk, p1, p2);
  const each = (f: (i: number, k: number, wk: number, bk: number, p1: number, p2: number) => void) => {
    for (let k = 0; k < 10; k++) for (let bk = 0; bk < 64; bk++) {
      const wk = TRIANGLE[k];
      if (NEAR[wk * 64 + bk]) continue;
      for (let p1 = 0; p1 < 64; p1++) {
        if (p1 === wk || p1 === bk) continue;
        for (let p2 = !two ? -1 : sorted ? p1 + 1 : 0; p2 < (two ? 64 : 0); p2++) {
          if (p2 === wk || p2 === bk || p2 === p1) continue;
          f(at(k, bk, p1, p2), k, wk, bk, p1, p2);
        }
      }
    }
  };
  // Weiß am Zug: der schwarze König darf nicht angegriffen sein. 0 = legal, Wert noch offen.
  each((i, _k, wk, bk, p1, p2) => {
    black[i] = DRAW;
    if (!attacks(pa, p1, bk, wk, p2) && !(two && attacks(pb, p2, bk, wk, p1))) white[i] = 0;
  });

  /** Stellungen mit Schwarz am Zug je Stufe. */
  const lost: number[][] = [[]];
  const lose = (i: number, n: number) => { black[i] = n; (lost[n] ??= []).push(i); };
  each((i, k, wk, bk, p1, p2) => {
    let quiet = 0, latest = -1, safe = false;
    for (const to of KING[bk]) {
      if (NEAR[wk * 64 + to]) continue;
      if (to !== p1 && to !== p2) { if (white[at(k, to, p1, p2)] === 0) quiet++; continue; }
      if (two && (to === p1 ? attacks(pb, p2, to, wk, -1) : attacks(pa, p1, to, wk, -1))) continue;   // gedeckt
      if (!rook) { safe = true; break; }
      latest = Math.max(latest, rook.white[slot(k, to, to === p1 ? p2 : p1, -1)]);
    }
    if (safe) return;
    escapes[i] = quiet;
    if (capture && latest > 0) capture[i] = latest;
    if (quiet) return;
    if (latest >= 0) lose(i, latest); else if (white[i] === ILLEGAL) lose(i, 0);   // ohne Zug: im Schach matt, sonst Patt
  });

  let level: number[] = [];
  const mark = (n: number, k: number, bk: number, p1: number, p2: number) => {
    const i = at(k, bk, p1, p2);
    if (white[i] !== 0) return;
    white[i] = n;
    level.push(i);
    if (!ON_DIAGONAL(TRIANGLE[k])) return;
    const j = at(k, FLIP[bk], FLIP[p1], p2 < 0 ? -1 : FLIP[p2]);
    if (white[j] === 0) { white[j] = n; level.push(j); }
  };
  const unmove = (n: number, piece: EndgamePiece, k: number, bk: number, from: number, other: number, first: boolean) => {
    const wk = TRIANGLE[k];
    for (const ray of RAYS[piece][from]) for (let j = 0; j < ray.length; j++) {
      const s = ray[j];
      if (s === wk || s === bk || s === other) break;
      if (first) mark(n, k, bk, s, other); else mark(n, k, bk, other, s);
    }
  };

  for (let n = 0; n < lost.length; n++) {
    const now = lost[n] ?? [];
    level = [];
    for (const i of now) {
      const p2 = two ? i & 63 : -1, rest = two ? i >> 6 : i;
      const k = rest >> 12, bk = (rest >> 6) & 63, p1 = rest & 63, wk = TRIANGLE[k];
      for (const s of KING[wk]) {
        if (s === p1 || s === p2 || NEAR[s * 64 + bk]) continue;
        const sym = SYM[TO_TRI[s]];
        mark(n + 1, TRI_INDEX[sym[s]], sym[bk], sym[p1], p2 < 0 ? -1 : sym[p2]);
      }
      unmove(n + 1, pa, k, bk, p1, p2, true);
      if (two) unmove(n + 1, pb, k, bk, p2, p1, false);
    }
    delete lost[n];
    for (const i of level) {
      const p2 = two ? i & 63 : -1, rest = two ? i >> 6 : i;
      const k = rest >> 12, bk = (rest >> 6) & 63, p1 = rest & 63;
      for (const s of KING[bk]) {
        if (s === p1 || s === p2) continue;
        const j = at(k, s, p1, p2);
        if (black[j] === DRAW && escapes[j] > 0 && --escapes[j] === 0) lose(j, capture ? Math.max(n + 1, capture[j]) : n + 1);
      }
    }
  }
  return { material: m, white, black };
}

/** Höchste Werte der Tabelle: [Weiß am Zug, Schwarz am Zug]. */
export function maxima(t: EndgameTable): [number, number] {
  const top = (a: Uint8Array) => a.reduce((x, v) => v < DRAW && v > x ? v : x, 0);
  return [top(t.white), top(t.black)];
}

function indexOf(m: Material, p: EndgamePosition): number {
  const sym = SYM[TO_TRI[p.wk]], k = TRI_INDEX[sym[p.wk]], bk = sym[p.bk], p1 = sym[p.pieces[0]];
  return m === 'bn' ? (((k << 6 | bk) << 6 | p1) << 6) | sym[p.pieces[1]] : slot(k, bk, p1, p.pieces.length < 2 ? -1 : sym[p.pieces[1]]);
}

/** Wert einer Stellung: Züge bis Matt, `null` = kein Matt mehr (Patt, Figur fällt) oder keine legale Stellung. */
export function distanceToMate(t: EndgameTable, p: EndgamePosition, side: 'w' | 'b'): number | null {
  if (NEAR[p.wk * 64 + p.bk]) return null;
  const v = (side === 'w' ? t.white : t.black)[indexOf(t.material, p)];
  return v >= DRAW || (side === 'w' && v === 0) ? null : v;
}

/** Könnte der schwarze König eine Figur ersatzlos schlagen (sie steht neben ihm und ist ungedeckt)? */
export function isLoose(m: Material, p: EndgamePosition): boolean {
  return p.pieces.some((s, i) => NEAR[p.bk * 64 + s] && !NEAR[p.wk * 64 + s]
    && !p.pieces.some((o, j) => j !== i && attacks(m[j] as EndgamePiece, o, s, p.wk, -1)));
}

/** Alle Tabellen, die ein Material braucht: bei zwei Türmen auch die für einen Turm. */
export function tablesFor(material: Material): EndgameTables {
  if (material !== 'rr') return { [material]: computeTable(material) };
  const r = computeTable('r');
  return { r, rr: computeTable('rr', r) };
}
