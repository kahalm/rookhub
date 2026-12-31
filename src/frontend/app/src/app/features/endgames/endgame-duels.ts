import { Chess } from 'chess.js';
import { DuelStart } from './endgame-duel';
import { TableOracle } from './endgame-oracle';
import { queenRookValue } from './endgame-queen-rook';

/** Seite des Nutzers: die mit der stärkeren Figur (Weiß) oder die Verteidigung (Schwarz). */
export type DuelSide = 'strong' | 'weak';
export type DuelKind = 'philidor' | 'third' | 'cochrane' | 'second' | 'random' | 'hard' | 'anyway' | 'critical';

/**
 * Endspiele mit Figuren auf beiden Seiten (Issues #33 bis #35), `/endgames/duel/:duel`. Texte unter `endgames.duels.<id>` und
 * `endgames.kinds.<Art>`. `local` = Tabelle im Browser, sonst Endspiel-Datenbank über die API.
 */
export interface EndgameDuel {
  id: string;
  /** Beide Seiten mit denselben Umrisszeichen: gefüllte wirken im dunklen Design wie weiße Figuren. */
  glyphs: string;
  local: boolean;
  kinds: Readonly<Record<DuelSide, readonly DuelKind[]>>;
}

export const ENDGAME_DUELS: readonly EndgameDuel[] = [
  { id: 'queen-rook', glyphs: '♕ : ♖', local: true, kinds: { strong: ['philidor', 'third', 'random', 'hard', 'critical'], weak: ['philidor', 'third', 'random', 'hard', 'critical'] } },
  { id: 'rook-bishop', glyphs: '♖♗ : ♖', local: false, kinds: { strong: ['philidor', 'random', 'critical', 'anyway'], weak: ['cochrane', 'second', 'random', 'critical'] } },
  { id: 'rook-knight', glyphs: '♖♘ : ♖', local: false, kinds: { strong: ['anyway'], weak: ['random', 'critical'] } },
];

/** Hier darf der Bot danebengreifen, und seine Stärke ist wählbar: theoretisch remis, praktisch offen. */
export const isDrawn = (duel: EndgameDuel, side: DuelSide, kind: DuelKind): boolean => !duel.local && (side === 'weak' || kind === 'anyway');

export const duelById = (id: string | null | undefined): EndgameDuel | null => ENDGAME_DUELS.find(d => d.id === id) ?? null;
export const duelKey = (duel: EndgameDuel, side: DuelSide, kind: DuelKind): string => `${duel.id}-${side}-${kind}`;

/** Philidor, Dame gegen Turm: mit Weiß am Zug Matt in 10, mit Schwarz am Zug Zugzwang und Matt in 7. */
export const QUEEN_ROOK_PHILIDOR = '1k6/1r6/2K5/Q7/8/8/8/8';

/**
 * Stellungen mit fünf Steinen, jede mit der Endspiel-Datenbank geprüft (26.12.2026): „strong“ ist für Weiß gewonnen, „weak“ für
 * Schwarz remis. Gezeigt werden sie zufällig gespiegelt. Neue Stellungen nur mit derselben Prüfung aufnehmen.
 */
export const DUEL_POSITIONS: Readonly<Record<string, readonly string[]>> = {
  'rook-bishop-strong-philidor': ['3k4/4r3/3K4/3B4/8/8/8/5R2 w - - 0 1'],
  'rook-bishop-strong-random': [
    '4k3/8/4K3/4B3/8/r7/8/3R4 w - - 0 1', '4k3/5R2/5K2/5B2/8/8/r7/8 w - - 0 1', '4k3/6B1/5K2/8/R7/8/7r/8 w - - 0 1',
    '5k2/4r3/5K2/5B2/8/1R6/8/8 w - - 0 1', '5k2/8/5K2/4RB2/8/8/6r1/8 w - - 0 1', '5k2/4R3/5K2/4B3/8/r7/8/8 w - - 0 1',
    '3k4/8/2BK4/8/8/3R4/8/r7 w - - 0 1', '3k4/4R3/3K4/2B5/8/8/1r6/8 w - - 0 1', '6k1/8/1R3K2/4B3/8/8/2r5/8 w - - 0 1',
  ],
  // Cochrane: Der Turm fesselt den Läufer an den König, der eigene König weicht zur Seite aus.
  'rook-bishop-weak-cochrane': ['4k3/R7/8/3K4/3B4/8/8/3r4 b - - 0 1', '3k4/7R/8/3K4/3B4/8/8/3r4 b - - 0 1', '5k2/R7/8/4K3/4B3/8/8/4r3 b - - 0 1'],
  // Zweite Reihe: König und Turm nebeneinander auf der vorletzten Reihe.
  'rook-bishop-weak-second': ['8/r5k1/8/4K3/4B3/8/8/3R4 b - - 0 1', '8/2r3k1/8/4KB2/8/8/8/3R4 b - - 0 1', '8/1r4k1/8/5K2/3B4/8/8/R7 b - - 0 1'],
  'rook-bishop-weak-random': [
    '7R/r1k5/4B3/8/4K3/8/8/8 b - - 0 1', '5k2/1R1K4/8/5B2/8/8/7r/8 b - - 0 1', '6k1/8/2R5/3K4/2B5/8/8/7r b - - 0 1',
    '8/k7/7R/BK6/8/8/5r2/8 b - - 0 1', '4k3/8/1B6/1K6/6r1/8/R7/8 b - - 0 1', '1kB5/3K4/1r6/2R5/8/8/8/8 b - - 0 1',
    '8/r2k4/8/4K1B1/8/8/8/5R2 b - - 0 1', '8/2B2k2/7r/2R5/4K3/8/8/8 b - - 0 1',
  ],
  // Kritisch: genau ein Zug hält das Ergebnis. Bei der Dame sind das bis auf Spiegelungen ALLE (Tabelle durchgezählt, ab Matt in 8,
  // mindestens neun Züge, kein Schlagen); für die Turmseite gibt es Tausende, dort wird gewürfelt.
  'queen-rook-strong-critical': [
    '8/8/8/8/8/1k6/4r3/QK6 w - - 0 1', '8/8/8/8/8/1k6/7r/QK6 w - - 0 1', '8/8/8/8/8/1k6/3r4/QK6 w - - 0 1', '8/8/8/8/8/1k6/5r2/QK6 w - - 0 1',
  ],
  'rook-knight-weak-critical': [
    '2r4k/8/6KN/8/8/8/1R6/8 b - - 0 1', '8/1r6/7R/8/8/7N/5K2/7k b - - 0 1', '4RN1k/8/6K1/8/7r/8/8/8 b - - 0 1', '8/8/4r3/8/8/1K1N4/6R1/1k6 b - - 0 1',
  ],
  'rook-bishop-strong-critical': [
    '3k4/7r/2K5/4B3/8/8/1R6/8 w - - 0 1', '8/8/8/1r6/8/4K3/R7/2B3k1 w - - 0 1', '8/1r6/7R/6B1/8/4K3/8/5k2 w - - 0 1',
    '8/8/1BK5/7r/k7/4R3/8/8 w - - 0 1', '4k2r/8/5K2/5B2/8/8/8/6R1 w - - 0 1', '4k3/5R2/5K2/5B2/8/8/r7/8 w - - 0 1',
    '4k1r1/4B3/5K2/8/8/4R3/8/8 w - - 0 1', '4k3/6B1/5K2/8/R7/8/7r/8 w - - 0 1', '5k2/4r3/5K2/5B2/8/1R6/8/8 w - - 0 1',
    'r3k3/8/3K4/2B5/1R6/8/8/8 w - - 0 1', '3k4/3B4/4K3/8/8/2r5/1R6/8 w - - 0 1', '3k4/4R3/3K4/2B5/8/8/1r6/8 w - - 0 1',
  ],
  'rook-bishop-weak-critical': ['3k4/7R/2K5/2B5/8/8/8/2r5 b - - 0 1', '2k5/8/1BK5/8/4r3/6R1/8/8 b - - 0 1', '8/8/5r2/8/4B3/3K2R1/8/4k3 b - - 0 1'],
  'rook-knight-weak-random': [
    '1R6/5k2/3K4/7N/8/8/8/6r1 b - - 0 1', '8/1rk5/8/3RK3/8/2N5/8/8 b - - 0 1', '8/2K2k2/8/5r2/6N1/8/4R3/8 b - - 0 1',
    '3k4/5r2/6N1/3K4/8/3R4/8/8 b - - 0 1', '8/4k3/8/2K5/2N5/1R6/8/4r3 b - - 0 1', '4k1K1/8/8/8/N7/6R1/3r4/8 b - - 0 1',
    '8/1k6/1N6/2K5/8/r7/8/5R2 b - - 0 1', '3k4/8/3r4/1K2R3/5N2/8/8/8 b - - 0 1',
  ],
};

/** Brett drehen und spiegeln: ohne Bauern ändert keine der acht Lagen etwas am Wert. */
export function transformed(fen: string, n: number): string {
  const [board, ...rest] = fen.split(' ');
  let rows = board.split('/').map(r => [...r.replace(/\d/g, d => '1'.repeat(Number(d)))]);
  if (n & 1) rows = rows.map(r => [...r].reverse());
  if (n & 2) rows = [...rows].reverse();
  if (n & 4) rows = rows.map((_, i) => rows.map(r => r[i]));
  return [rows.map(r => r.join('').replace(/1+/g, m => `${m.length}`)).join('/'), ...rest].join(' ');
}

const steps = (a: number, b: number) => Math.max(Math.abs((a & 7) - (b & 7)), Math.abs((a >> 3) - (b >> 3)));

/** Genau ein Zug hält das Ergebnis, er schlägt nichts, und es gibt genug andere, die natürlich aussehen. */
const CRITICAL_MOVES = 9;
function isCritical(fen: string, oracle: TableOracle): boolean {
  const v = oracle.now(fen), right = v.moves.filter(m => m.outcome === v.outcome);
  return v.moves.length >= CRITICAL_MOVES && right.length === 1 && !right[0].san.includes('x') && !v.moves.some(m => m.san.includes('x'));
}

/** Dame gegen Turm: gewonnen für die Dame (kritisch, nur Turmseite: remis), Züge bis Matt je Art (höchstens 35 sind möglich). */
function queenRookStart(oracle: TableOracle, kind: DuelKind, side: 'w' | 'b', random: () => number): string {
  const any = () => Math.floor(random() * 64);
  for (;;) {
    const p = { wk: any(), bk: any(), queen: any(), rook: any() };
    if (new Set(Object.values(p)).size < 4) continue;
    if (kind === 'third' && !(p.rook >> 3 === 5 && p.bk >> 3 >= 6 && p.wk >> 3 <= 4 && steps(p.bk, p.rook) <= 2)) continue;
    const v = queenRookValue(oracle.tables.qr, p, side), critical = kind === 'critical';
    if (!v || v.outcome !== (critical ? 0 : side === 'w' ? 1 : -1)) continue;
    const [low, high] = kind === 'hard' ? [28, 35] : kind === 'third' ? [18, 35] : [12, 27];
    if (v.mate !== null && (v.mate < low || v.mate > high)) continue;
    const chess = new Chess('8/8/8/8/8/8/8/8 w - - 0 1', { skipValidation: true });
    const square = (s: number) => `${'abcdefgh'[s & 7]}${(s >> 3) + 1}` as 'a1';
    chess.put({ type: 'k', color: 'w' }, square(p.wk));
    chess.put({ type: 'k', color: 'b' }, square(p.bk));
    chess.put({ type: 'q', color: 'w' }, square(p.queen));
    chess.put({ type: 'r', color: 'b' }, square(p.rook));
    const fen = `${chess.fen().split(' ')[0]} ${side} - - 0 1`;
    if (critical && !isCritical(fen, oracle)) continue;
    return fen;
  }
}

/** Startstellung einer Art; `not` = nicht dieselbe wie zuletzt, wenn es mehrere gibt. */
export function duelStart(
  duel: EndgameDuel, side: DuelSide, kind: DuelKind, oracle: TableOracle | null, random: () => number = Math.random, not?: string,
): DuelStart {
  const user = side === 'strong' ? 'w' : 'b';
  if (duel.local && kind !== 'philidor' && !DUEL_POSITIONS[duelKey(duel, side, kind)]) return { fen: queenRookStart(oracle!, kind, user, random), user };
  const list = duel.local && kind === 'philidor' ? [`${QUEEN_ROOK_PHILIDOR} ${user} - - 0 1`] 
    // „Trotzdem gewinnen“ sind dieselben Remisstellungen von der anderen Seite; der Bot macht den ersten Zug. Ohne die
    // kritischen: dort gewinnt der eine richtige Zug oft sofort eine Figur.
    : kind === 'anyway' ? duel.kinds.weak.filter(k => k !== 'critical').flatMap(k => DUEL_POSITIONS[duelKey(duel, 'weak', k)]) : DUEL_POSITIONS[duelKey(duel, side, kind)];
  let fen: string;
  do fen = transformed(list[Math.floor(random() * list.length)], Math.floor(random() * 8)); while (fen === not);
  return kind === 'anyway' ? { fen, user, goal: 'try' } : { fen, user };
}
