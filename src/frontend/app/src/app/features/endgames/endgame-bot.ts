import { Chess, Move } from 'chess.js';
import { EndgameTables, Material, distanceToMate } from './endgame-tables';

/** Züge bis Matt in der Stellung auf dem Brett; `null` = kein Matt mehr erzwingbar bzw. keine Tabelle dafür. */
export function boardDistance(chess: Chess, tables: EndgameTables): number | null {
  let wk = -1, bk = -1;
  const men: { type: string; sq: number }[] = [];
  chess.board().forEach((row, r) => row.forEach((p, f) => {
    if (!p) return;
    const sq = (7 - r) * 8 + f;
    if (p.type === 'k') { if (p.color === 'w') wk = sq; else bk = sq; }
    else men.push({ type: p.type, sq });
  }));
  men.sort((a, b) => a.type.localeCompare(b.type));   // Reihenfolge der Tabellennamen: „bn“, nie „nb“
  const table = tables[men.map(m => m.type).join('') as Material];
  return table ? distanceToMate(table, { wk, bk, pieces: men.map(m => m.sq) }, chess.turn()) : null;
}

/**
 * Zug des blanken Königs: ein sofortiges Remis (Figur schlagen, dreifache Wiederholung …) vor allem anderen, sonst das
 * längste Matt laut Tabelle. Unter gleich guten Zügen entscheidet der Zufall.
 */
export function chooseBotMove(chess: Chess, tables: EndgameTables, random: () => number = Math.random): Move | null {
  let best = -1;
  let picks: Move[] = [];
  for (const move of chess.moves({ verbose: true })) {
    chess.move(move);
    const value = chess.isDraw() ? Infinity : boardDistance(chess, tables) ?? Infinity;
    chess.undo();
    if (value > best) { best = value; picks = [move]; } else if (value === best) picks.push(move);
  }
  return picks.length ? picks[Math.floor(random() * picks.length)] : null;
}
