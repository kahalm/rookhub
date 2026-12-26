import { EndgamePosition, EndgameTable, distanceToMate, isLoose } from './endgame-tables';

/** Kürzer soll eine Übung nicht sein: ein Matt in 1 oder 2 übt das Treiben an den Rand nicht. */
export const MIN_SHORTEST = 3;
/** „Schwer“: der verteidigende König steht auf d4, e4, d5 oder e5. */
export const CENTRE = [27, 28, 35, 36];

const steps = (a: number, b: number) => Math.max(Math.abs((a & 7) - (b & 7)), Math.abs((a >> 3) - (b >> 3)));
const dark = (s: number) => ((s & 7) + (s >> 3)) % 2 === 0;
/** Zwei Läufer nur auf verschiedenen Feldfarben (gleichfarbige können nicht mattsetzen). */
const playable = (material: string, p: EndgamePosition) => material !== 'bb' || dark(p.pieces[0]) !== dark(p.pieces[1]);
/** „Schwer“ beim Läuferpaar: eigener König weit weg, Läufer weit auseinander. */
const far = (p: EndgamePosition) => steps(p.wk, p.bk) >= 3 && steps(p.pieces[0], p.pieces[1]) >= 4;

export interface EndgameStart { fen: string; shortest: number; }

/** Stellung als FEN, Weiß am Zug. */
export function positionFen(p: EndgamePosition, material: string): string {
  const squares: string[] = Array.from({ length: 64 }, () => '');
  squares[p.wk] = 'K';
  squares[p.bk] = 'k';
  p.pieces.forEach((s, i) => squares[s] = material[i].toUpperCase());
  const ranks: string[] = [];
  for (let r = 7; r >= 0; r--) ranks.push(squares.slice(r * 8, r * 8 + 8).map(c => c || '1').join('').replace(/1+/g, m => `${m.length}`));
  return `${ranks.join('/')} w - - 0 1`;
}

/**
 * Zufällige legale Stellung mit Weiß am Zug: keine Figur hängt, das kürzeste Matt dauert mindestens {@link MIN_SHORTEST}
 * Züge. Zufällige Felder decken alle Spiegelbilder von selbst ab.
 */
export function randomStart(table: EndgameTable, hard: boolean, random: () => number = Math.random): EndgameStart {
  const any = () => Math.floor(random() * 64);
  for (;;) {
    const bk = hard ? CENTRE[Math.floor(random() * CENTRE.length)] : any();
    const p: EndgamePosition = { wk: any(), bk, pieces: [...table.material].map(any) };
    if (new Set([p.wk, p.bk, ...p.pieces]).size !== p.pieces.length + 2) continue;
    if (!playable(table.material, p) || (hard && table.material === 'bb' && !far(p))) continue;
    const shortest = distanceToMate(table, p, 'w');
    if (shortest === null || shortest < MIN_SHORTEST || isLoose(table.material, p)) continue;
    return { fen: positionFen(p, table.material), shortest };
  }
}
