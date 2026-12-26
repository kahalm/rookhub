import {
  EndgameTable, FLIP, KING, NEAR, ON_DIAGONAL, RAYS, SYM, TO_TRI, TRIANGLE, TRI_INDEX, attacks, computeTable, distanceToMate,
} from './endgame-tables';

/**
 * Dame (Weiß) gegen Turm (Schwarz), beide Seiten am Zug, mit allen drei Ausgängen: Weiß gewinnt, remis, Schwarz gewinnt (die Dame
 * fällt). Gleiche Schreibweise wie endgame-tables.ts: weißer König im Dreieck a1–d1–d4.
 *
 * Werte je Stellung: 0…99 = Weiß setzt in n Zügen matt, 100 + n = Schwarz setzt in n Zügen matt, {@link QR_DRAW}, {@link QR_ILLEGAL}.
 * Schlägt eine Seite, geht es mit der Dame- bzw. Turm-Tabelle weiter.
 */
export interface QueenRookTable { white: Uint8Array; black: Uint8Array; }
/** Alles, was die Übung braucht: nach dem Schlagen geht es mit Dame oder Turm allein weiter. */
export interface QueenRookTables { q: EndgameTable; r: EndgameTable; qr: QueenRookTable; }
export interface QueenRookPosition { wk: number; bk: number; queen: number; rook: number; }

export const QR_DRAW = 254;
export const QR_ILLEGAL = 255;
const OPEN = 253;
const BLACK = 100;

const at = (k: number, bk: number, q: number, r: number) => (((k << 6 | bk) << 6 | q) << 6) | r;

export function computeQueenRook(queenTable: EndgameTable, rookTable: EndgameTable): QueenRookTable {
  const cells = 10 * 64 * 64 * 64;
  const white = new Uint8Array(cells).fill(QR_ILLEGAL);
  const black = new Uint8Array(cells).fill(QR_ILLEGAL);
  /** Züge von Schwarz, die noch nicht verlieren; 255 = kann schlagen und verliert deshalb nicht. */
  const escapes = new Uint8Array(cells);
  /** Stellungen je Stufe: Weiß am Zug gewinnt / Schwarz am Zug verliert / Schwarz am Zug gewinnt. */
  const whiteWins: number[][] = [], blackLost: number[][] = [], blackWins: number[][] = [];
  const add = (list: number[][], n: number, i: number) => { (list[n] ??= []).push(i); };

  const each = (f: (i: number, k: number, wk: number, bk: number, q: number, r: number) => void) => {
    for (let k = 0; k < 10; k++) for (let bk = 0; bk < 64; bk++) {
      const wk = TRIANGLE[k];
      if (NEAR[wk * 64 + bk]) continue;
      for (let q = 0; q < 64; q++) if (q !== wk && q !== bk) for (let r = 0; r < 64; r++) {
        if (r !== wk && r !== bk && r !== q) f(at(k, bk, q, r), k, wk, bk, q, r);
      }
    }
  };
  each((i, _k, wk, bk, q, r) => {
    if (!attacks('q', q, bk, wk, r)) white[i] = OPEN;
    if (!attacks('r', r, wk, bk, q)) black[i] = OPEN;
  });

  each((i, k, wk, bk, q, r) => {
    if (white[i] === OPEN) {
      // Weiß schlägt den Turm: weiter mit Dame gegen König.
      let best = Infinity;
      if (attacks('q', q, r, wk, bk)) best = distanceToMate(queenTable, { wk, bk, pieces: [r] }, 'b') ?? Infinity;
      if (NEAR[wk * 64 + r] && !NEAR[bk * 64 + r]) best = Math.min(best, distanceToMate(queenTable, { wk: r, bk, pieces: [q] }, 'b') ?? Infinity);
      if (best < Infinity) add(whiteWins, best + 1, i);
    }
    if (black[i] !== OPEN) return;
    let moves = 0, captures = false, best = Infinity;
    const take = (king: number, rook: number) => {   // Schwarz schlägt die Dame: weiter mit Turm gegen König, Seiten getauscht
      captures = true;
      best = Math.min(best, distanceToMate(rookTable, { wk: king, bk: wk, pieces: [rook] }, 'b') ?? Infinity);
    };
    for (const to of KING[bk]) {
      if (NEAR[wk * 64 + to] || to === r) continue;
      if (to === q) take(to, r); else if (white[at(k, to, q, r)] === OPEN) moves++;
    }
    for (const ray of RAYS.r[r]) for (let j = 0; j < ray.length; j++) {
      const s = ray[j];
      if (s === wk || s === bk) break;
      if (s === q) { take(bk, s); break; }
      if (white[at(k, bk, q, s)] === OPEN) moves++;
    }
    escapes[i] = captures ? 255 : moves;
    if (best < Infinity) add(blackWins, best + 1, i);
    if (!captures && !moves && white[i] === QR_ILLEGAL) add(blackLost, 0, i);   // matt; ohne Schach wäre es patt
  });

  /** Vorgänger durch einen weißen Zug (Stellungen mit Weiß am Zug). */
  const beforeWhite = (i: number, f: (k: number, bk: number, q: number, r: number) => void) => {
    const k = i >> 18, bk = (i >> 12) & 63, q = (i >> 6) & 63, r = i & 63, wk = TRIANGLE[k];
    for (const s of KING[wk]) {
      if (s === q || s === r || NEAR[s * 64 + bk]) continue;
      const sym = SYM[TO_TRI[s]];
      f(TRI_INDEX[sym[s]], sym[bk], sym[q], sym[r]);
    }
    for (const ray of RAYS.q[q]) for (let j = 0; j < ray.length; j++) {
      const s = ray[j];
      if (s === wk || s === bk || s === r) break;
      f(k, bk, s, r);
    }
  };
  /** Vorgänger durch einen schwarzen Zug. */
  const beforeBlack = (i: number, f: (j: number) => void) => {
    const k = i >> 18, bk = (i >> 12) & 63, q = (i >> 6) & 63, r = i & 63, wk = TRIANGLE[k];
    for (const s of KING[bk]) if (s !== q && s !== r && !NEAR[wk * 64 + s]) f(at(k, s, q, r));
    for (const ray of RAYS.r[r]) for (let j = 0; j < ray.length; j++) {
      const s = ray[j];
      if (s === wk || s === bk || s === q) break;
      f(at(k, bk, q, s));
    }
  };
  /** Trägt den Wert ein, auf der Diagonale in beiden Schreibweisen, und nennt die neuen Stellungen. */
  const setWhite = (v: number, k: number, bk: number, q: number, r: number, f: (i: number) => void) => {
    const i = at(k, bk, q, r);
    if (white[i] === OPEN) { white[i] = v; f(i); }
    if (!ON_DIAGONAL(TRIANGLE[k])) return;
    const j = at(k, FLIP[bk], FLIP[q], FLIP[r]);
    if (white[j] === OPEN) { white[j] = v; f(j); }
  };

  for (let n = 0; n < Math.max(whiteWins.length, blackLost.length); n++) {
    const fresh: number[] = [];
    const keep = (i: number) => fresh.push(i);
    for (const i of whiteWins[n] ?? []) if (white[i] === OPEN) { white[i] = n; fresh.push(i); }
    for (const i of blackLost[n - 1] ?? []) beforeWhite(i, (k, bk, q, r) => setWhite(n, k, bk, q, r, keep));
    for (const i of fresh) beforeBlack(i, j => {
      if (black[j] === OPEN && escapes[j] !== 255 && --escapes[j] === 0) { black[j] = n; add(blackLost, n, j); }
    });
    if (n === 0) for (const i of blackLost[0] ?? []) black[i] = 0;
    if (blackLost[n]?.length && whiteWins.length <= n + 1) whiteWins[n + 1] ??= [];
  }

  /** Verliert Weiß am Zug: jeder Zug (Schlagen gibt es dann nicht) führt zu einem Sieg von Schwarz. */
  const whiteLoses = (k: number, bk: number, q: number, r: number): boolean => {
    const wk = TRIANGLE[k];
    if (attacks('q', q, r, wk, bk) || (NEAR[wk * 64 + r] && !NEAR[bk * 64 + r])) return false;
    for (const s of KING[wk]) {
      if (s === q || s === r || NEAR[s * 64 + bk]) continue;
      const sym = SYM[TO_TRI[s]];
      const v = black[at(TRI_INDEX[sym[s]], sym[bk], sym[q], sym[r])];
      if (v !== QR_ILLEGAL && (v < BLACK || v >= OPEN)) return false;
    }
    for (const ray of RAYS.q[q]) for (let j = 0; j < ray.length; j++) {
      const s = ray[j];
      if (s === wk || s === bk || s === r) break;
      const v = black[at(k, bk, s, r)];
      if (v !== QR_ILLEGAL && (v < BLACK || v >= OPEN)) return false;
    }
    return true;
  };
  // Weiß ist matt gesetzt: im Schach des Turms und ohne Zug.
  const mated: number[] = [];
  each((i, k, _wk, bk, q, r) => { if (white[i] === OPEN && black[i] === QR_ILLEGAL && whiteLoses(k, bk, q, r)) mated.push(i); });
  for (const i of mated) white[i] = BLACK;
  for (const i of mated) beforeBlack(i, j => { if (black[j] === OPEN) add(blackWins, 1, j); });
  for (let n = 1; n < blackWins.length; n++) {
    const lost: number[] = [];
    const now = (blackWins[n] ?? []).filter(i => black[i] === OPEN && (black[i] = BLACK + n) > 0);
    for (const i of now) beforeWhite(i, (k, bk, q, r) => {
      if (white[at(k, bk, q, r)] === OPEN && whiteLoses(k, bk, q, r)) setWhite(BLACK + n, k, bk, q, r, j => lost.push(j));
    });
    for (const i of lost) beforeBlack(i, j => { if (black[j] === OPEN) add(blackWins, n + 1, j); });
  }
  for (let i = 0; i < cells; i++) { if (white[i] === OPEN) white[i] = QR_DRAW; if (black[i] === OPEN) black[i] = QR_DRAW; }
  return { white, black };
}

export function queenRookTables(): QueenRookTables {
  const q = computeTable('q'), r = computeTable('r');
  return { q, r, qr: computeQueenRook(q, r) };
}

/** Ausgang für die Seite am Zug (1 = gewinnt, 0 = remis, -1 = verliert) und Züge bis Matt; `null` = keine legale Stellung. */
export function queenRookValue(t: QueenRookTable, p: QueenRookPosition, side: 'w' | 'b'): { outcome: 1 | 0 | -1; mate: number | null } | null {
  if (NEAR[p.wk * 64 + p.bk]) return null;
  const sym = SYM[TO_TRI[p.wk]];
  const v = (side === 'w' ? t.white : t.black)[at(TRI_INDEX[sym[p.wk]], sym[p.bk], sym[p.queen], sym[p.rook])];
  if (v === QR_ILLEGAL) return null;
  if (v === QR_DRAW) return { outcome: 0, mate: null };
  const winner = v >= BLACK ? 'b' : 'w';
  return { outcome: winner === side ? 1 : -1, mate: v % BLACK };
}
