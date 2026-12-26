/**
 * Distanz bis Matt für „König + Figur(en) gegen blanken König“ (Endspieltrainer Stufe 1, Issue #30), im Browser per
 * Rückwärtsanalyse berechnet. Weiß hat immer die Figuren. Aufbau, Messwerte und Entscheidung gegen eine mitgelieferte
 * Tabelle: docs/frontend/endspieltrainer.md.
 *
 * Felder: 0 = a1 … 63 = h8. Der weiße König steht nach Drehen/Spiegeln immer im Dreieck a1–d1–d4 (10 Felder), bei zwei
 * Türmen steht das kleinere Turmfeld vorn. Steht der König auf der Diagonale, hat eine Stellung zwei Schreibweisen;
 * beide tragen denselben Wert ({@link mark}).
 */

export type EndgamePiece = 'q' | 'r';
/** Figuren der Angreiferseite, schwächere Tabellen ergeben sich durch Weglassen. */
export type Material = 'q' | 'r' | 'rr';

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
const SYM: Uint8Array[] = Array.from({ length: 8 }, (_, t) => Uint8Array.from({ length: 64 }, (_x, s) => {
  let f = file(s), r = rank(s);
  if (t & 1) f = 7 - f;
  if (t & 2) r = 7 - r;
  if (t & 4) [f, r] = [r, f];
  return r * 8 + f;
}));

/** Dreieck a1–d1–d4: Feld → 0…9, sonst 255. */
const TRIANGLE: number[] = [];
const TRI_INDEX = new Uint8Array(64).fill(255);
for (let r = 0; r < 4; r++) for (let f = r; f < 4; f++) { TRI_INDEX[r * 8 + f] = TRIANGLE.length; TRIANGLE.push(r * 8 + f); }
/** Je Königsfeld die Abbildung, die es ins Dreieck bringt. */
const TO_TRI = Uint8Array.from({ length: 64 }, (_, s) => SYM.findIndex(m => TRI_INDEX[m[s]] !== 255));
const ON_DIAGONAL = (s: number) => file(s) === rank(s);
/** Spiegelung an der Diagonale a1–h8. */
const FLIP = SYM[4];

const KING: number[][] = Array.from({ length: 64 }, (_, s) => {
  const out: number[] = [];
  for (let t = 0; t < 64; t++) {
    if (t !== s && Math.abs(file(t) - file(s)) <= 1 && Math.abs(rank(t) - rank(s)) <= 1) out.push(t);
  }
  return out;
});

const ROOK_DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const QUEEN_DIRS = [...ROOK_DIRS, [1, 1], [1, -1], [-1, 1], [-1, -1]];
const raysOf = (dirs: number[][]): number[][][] => Array.from({ length: 64 }, (_, s) => dirs.map(([df, dr]) => {
  const ray: number[] = [];
  for (let f = file(s) + df, r = rank(s) + dr; f >= 0 && f < 8 && r >= 0 && r < 8; f += df, r += dr) ray.push(r * 8 + f);
  return ray;
}).filter(ray => ray.length));
const RAYS: Record<EndgamePiece, number[][][]> = { r: raysOf(ROOK_DIRS), q: raysOf(QUEEN_DIRS) };

/** Greift `piece` auf `from` das Feld `to` an? `x`, `y` sind die übrigen Steine im Weg (-1 = keiner). */
function attacks(piece: EndgamePiece, from: number, to: number, x: number, y: number): boolean {
  if (from === to) return false;
  const df = file(to) - file(from), dr = rank(to) - rank(from);
  if (df !== 0 && dr !== 0 && (piece === 'r' || Math.abs(df) !== Math.abs(dr))) return false;
  const step = Math.sign(dr) * 8 + Math.sign(df);
  for (let s = from + step; s !== to; s += step) if (s === x || s === y) return false;
  return true;
}

/** Liegen zwei Felder nebeneinander (oder aufeinander)? */
const NEAR = Uint8Array.from({ length: 64 * 64 }, (_, i) => {
  const a = i >> 6, b = i & 63;
  return Math.abs(file(a) - file(b)) <= 1 && Math.abs(rank(a) - rank(b)) <= 1 ? 1 : 0;
});

/** Index bei weißem König im Dreieck (`k` = 0…9); `p2` = -1 bei einer Figur. */
function slot(k: number, bk: number, p1: number, p2: number): number {
  const base = (k * 64 + bk) * 64;
  if (p2 < 0) return base + p1;
  return p1 < p2 ? (base + p1) * 64 + p2 : (base + p2) * 64 + p1;
}

/** Index einer Stellung mit beliebiger Königslage. */
function indexOf(wk: number, bk: number, p1: number, p2: number): number {
  const sym = SYM[TO_TRI[wk]];
  return slot(TRI_INDEX[sym[wk]], sym[bk], sym[p1], p2 < 0 ? -1 : sym[p2]);
}

/**
 * Berechnet die Tabelle. `rr` braucht die fertige Turm-Tabelle: schlägt der König einen Turm, geht es mit einem weiter.
 *
 * Verfahren: Stufe n sucht unter den offenen Stellungen mit Schwarz am Zug die, in denen jeder Königszug spätestens in n
 * verliert, und markiert dann durch Rücknahme weißer Züge alle Stellungen mit Weiß am Zug, die dorthin führen, mit n + 1.
 */
export function computeTable(m: Material, rook?: EndgameTable): EndgameTable {
  const two = m.length === 2;
  if (two && !rook) throw new Error('Zwei Türme brauchen die Turm-Tabelle');
  const piece = m[0] as EndgamePiece;
  const rays = RAYS[piece];
  const cells = 10 * 64 * 64 * (two ? 64 : 1);
  const white = new Uint8Array(cells).fill(ILLEGAL);
  const black = new Uint8Array(cells).fill(ILLEGAL);
  /** Stellungen mit Schwarz am Zug, die noch keinen Wert haben (die ersten `openCount` Einträge). */
  const open = new Int32Array(two ? 10 * 64 * 2016 : cells);
  let openCount = 0;

  for (let k = 0; k < 10; k++) for (let bk = 0; bk < 64; bk++) {
    const wk = TRIANGLE[k];
    if (NEAR[wk * 64 + bk]) continue;
    for (let p1 = 0; p1 < 64; p1++) {
      if (p1 === wk || p1 === bk) continue;
      for (let p2 = two ? p1 + 1 : -1; p2 < (two ? 64 : 0); p2++) {
        if (p2 === wk || p2 === bk) continue;
        const i = slot(k, bk, p1, p2);
        black[i] = DRAW;
        open[openCount++] = i;
        // Weiß am Zug: der schwarze König darf nicht angegriffen sein. 0 = legal, Wert noch offen.
        if (!attacks(piece, p1, bk, wk, p2) && !(two && attacks(piece, p2, bk, wk, p1))) white[i] = 0;
      }
    }
  }

  /** Bester Wert für Schwarz: 0 = matt, n = jeder Zug verliert, spätestens in n; DRAW = Patt, Remis oder noch offen. */
  const settle = (i: number, k: number, bk: number, p1: number, p2: number): number => {
    const wk = TRIANGLE[k], squares = KING[bk];
    let worst = -1;
    for (let j = 0; j < squares.length; j++) {
      const to = squares[j];
      if (NEAR[wk * 64 + to]) continue;
      let v: number;
      if (to === p1 || to === p2) {
        const other = to === p1 ? p2 : p1;
        if (other < 0) return DRAW;
        if (attacks(piece, other, to, wk, -1)) continue;   // gedeckt
        v = rook!.white[slot(k, to, other, -1)];
      } else v = white[slot(k, to, p1, p2)];
      if (v === ILLEGAL) continue;
      if (v === 0) return DRAW;
      if (v > worst) worst = v;
    }
    if (worst >= 0) return worst;
    return white[i] === ILLEGAL ? 0 : DRAW;   // ohne Zug: im Schach (für Weiß am Zug illegal) = matt, sonst Patt
  };

  const mark = (n: number, k: number, bk: number, p1: number, p2: number) => {
    const i = slot(k, bk, p1, p2);
    if (white[i] !== 0) return;
    white[i] = n;
    if (ON_DIAGONAL(TRIANGLE[k])) white[slot(k, FLIP[bk], FLIP[p1], p2 < 0 ? -1 : FLIP[p2])] = n;
  };

  const unslide = (n: number, k: number, bk: number, from: number, other: number) => {
    const wk = TRIANGLE[k];
    for (const ray of rays[from]) for (let j = 0; j < ray.length; j++) {
      const s = ray[j];
      if (s === wk || s === bk || s === other) break;
      mark(n, k, bk, s, other);
    }
  };

  // Ein Turmfang führt mit bis zu 16 Zügen in die Turm-Tabelle, dazwischen können Stufen leer sein.
  const lastCapture = two ? Math.max(...maxima(rook!)) : 0;
  const found = new Int32Array(openCount);
  for (let n = 0, count = 1; count > 0 || n <= lastCapture; n++) {
    count = 0;
    let left = 0;
    for (let j = 0; j < openCount; j++) {
      const i = open[j];
      const p2 = two ? i & 63 : -1, rest = two ? i >> 6 : i;
      if (settle(i, rest >> 12, (rest >> 6) & 63, rest & 63, p2) === n) found[count++] = i; else open[left++] = i;
    }
    openCount = left;
    for (let j = 0; j < count; j++) black[found[j]] = n;
    for (let j = 0; j < count; j++) {
      const i = found[j];
      const p2 = two ? i & 63 : -1, rest = two ? i >> 6 : i;
      const k = rest >> 12, bk = (rest >> 6) & 63, p1 = rest & 63, wk = TRIANGLE[k];
      for (const s of KING[wk]) {
        if (s === p1 || s === p2 || NEAR[s * 64 + bk]) continue;
        const sym = SYM[TO_TRI[s]];
        mark(n + 1, TRI_INDEX[sym[s]], sym[bk], sym[p1], p2 < 0 ? -1 : sym[p2]);
      }
      unslide(n + 1, k, bk, p1, p2);
      if (two) unslide(n + 1, k, bk, p2, p1);
    }
  }
  return { material: m, white, black };
}

/** Höchste Werte der Tabelle: [Weiß am Zug, Schwarz am Zug]. */
export function maxima(t: EndgameTable): [number, number] {
  const top = (a: Uint8Array) => a.reduce((x, v) => v < DRAW && v > x ? v : x, 0);
  return [top(t.white), top(t.black)];
}

/** Wert einer Stellung: Züge bis Matt, `null` = kein Matt mehr (Patt, Figur fällt) oder keine legale Stellung. */
export function distanceToMate(t: EndgameTable, p: EndgamePosition, side: 'w' | 'b'): number | null {
  if (NEAR[p.wk * 64 + p.bk]) return null;
  const v = (side === 'w' ? t.white : t.black)[indexOf(p.wk, p.bk, p.pieces[0], p.pieces[1] ?? -1)];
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
