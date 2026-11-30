import { Chess } from 'chess.js';
import { EvalScore, GameEvals, formatEval } from '../game-review.util';
import { evalWhiteHeight } from '../../analysis/analysis-readout';

/** Was ein Brett der Zusammenfassung anzeigt: die Zahl (Weiß-Sicht, „+1.25“, „#3“) und die Höhe des weißen Balkenteils (0–100). */
export interface BoardEval { text: string; whiteHeight: number; }

/** Bewertungen der Partie je Stellung, Schlüssel {@link positionKey}. */
export type SummaryEvalIndex = ReadonlyMap<string, BoardEval>;

/**
 * Stellung ohne Zugzähler und ohne En-passant-Feld: Brett, Seite am Zug, Rochaderechte. Ein Diagramm im Text schreibt die FEN
 * selbst (Zähler stimmen oft nicht, das e.p.-Feld setzen Werkzeuge verschieden) — gleich ist die Stellung trotzdem.
 */
export function positionKey(fen: string): string {
  return fen.trim().split(/\s+/).slice(0, 3).join(' ');
}

/** Eine gespeicherte Bewertung (Weiß-Sicht) als Anzeige; `null` ohne Wert. Matt: Balken ganz für die mattsetzende Seite. */
export function boardEvalOf(score: EvalScore | null | undefined): BoardEval | null {
  if (!score) return null;
  if (score.mate != null) return { text: formatEval(score), whiteHeight: score.mate > 0 ? 100 : score.mate < 0 ? 0 : 50 };
  if (score.cp == null) return null;
  return { text: formatEval(score), whiteHeight: evalWhiteHeight(score.cp) };
}

/** Matt oder Patt auf dem Brett: das Ergebnis statt einer Zahl (wie die Leiste des Analysebretts ohne Linie). */
function terminalEval(fen: string): BoardEval | null {
  try {
    const c = new Chess(fen);
    if (c.isCheckmate()) return c.turn() === 'w' ? { text: '0-1', whiteHeight: 0 } : { text: '1-0', whiteHeight: 100 };
    if (c.isStalemate()) return { text: '½-½', whiteHeight: 50 };
  } catch { return null; }
  return null;
}

/**
 * Bewertungen der tiefen Analyse (`GET …/evals`) den Stellungen der Partie zuordnen (Wunsch 2026-11-30: „an jedem Brett die
 * Engine-Bewertung“). `fens[k]` = Stellung nach `k` Halbzügen (`positionsOf`); die Zeile mit `ply === k` ist genau diese
 * Stellung (die VOR dem Halbzug `k`), die Endstellung trägt `final` — oder, wenn sie Matt/Patt ist, das Ergebnis.
 *
 * Nichts wird erfunden: nicht gerechnete Stellungen fehlen in der Karte; passt die Zahl der Halbzüge der Analyse nicht zur Partie
 * (andere Fassung des PGN), bleibt die Karte leer. Kommt eine Stellung mehrfach vor (Zugwiederholung), gilt die erste.
 */
export function summaryEvalIndex(fens: readonly string[], evals: GameEvals | null | undefined): Map<string, BoardEval> {
  const index = new Map<string, BoardEval>();
  if (!evals || fens.length === 0 || (evals.total > 0 && evals.total !== fens.length - 1)) return index;
  const byPly = new Map(evals.plies.map(p => [p.ply, p]));
  fens.forEach((fen, k) => {
    const last = k === fens.length - 1;
    const view = last ? terminalEval(fen) ?? boardEvalOf(evals.final) : boardEvalOf(byPly.get(k));
    const key = positionKey(fen);
    if (view && !index.has(key)) index.set(key, view);
  });
  return index;
}

/** Bewertung der Stellung `fen`; `null`, wenn die Partie sie nicht enthält (Nebenlinie) oder sie nicht gerechnet ist. */
export function evalAt(index: SummaryEvalIndex, fen: string | null | undefined): BoardEval | null {
  return fen ? index.get(positionKey(fen)) ?? null : null;
}
