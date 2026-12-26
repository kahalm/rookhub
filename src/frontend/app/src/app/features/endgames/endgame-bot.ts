import { Chess, Move, PieceSymbol, Square } from 'chess.js';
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

/** Schnellster Zug von Weiß laut Tabelle; unter gleich schnellen gewinnt der mit der Figur `prefer`. */
function bestAttack(chess: Chess, tables: EndgameTables, prefer: PieceSymbol): Move | null {
  let best = Infinity;
  let pick: Move | null = null;
  for (const move of chess.moves({ verbose: true })) {
    chess.move(move);
    const value = chess.isDraw() ? Infinity : boardDistance(chess, tables) ?? Infinity;
    chess.undo();
    if (value < best || (value === best && value < Infinity && move.piece === prefer && pick?.piece !== prefer)) { best = value; pick = move; }
  }
  return pick;
}

/** Wohin der Springer als Nächstes gehört: sein erster Zug im besten Spiel beider Seiten (höchstens zwölf Züge voraus). */
export function knightTarget(fen: string, tables: EndgameTables): { from: Square; to: Square } | null {
  const chess = new Chess(fen);
  for (let i = 0; i < 12; i++) {
    const move = bestAttack(chess, tables, 'n');
    if (!move) return null;
    if (move.piece === 'n') return { from: move.from, to: move.to };
    chess.move(move);
    const reply = chooseBotMove(chess, tables, () => 0);
    if (!reply) return null;
    chess.move(reply);
  }
  return null;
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
