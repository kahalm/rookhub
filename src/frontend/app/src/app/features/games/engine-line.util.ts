import { readSequence } from './explanation-lines';
import { LiveMove } from './live-engine-session';

/**
 * Klickbare Engine-Linien (1.107.0, Wunsch 2026-12-05: „die Linien unter der Auswertung anklicken und durchklicken"):
 * eine Linie als SAN-Text mit Zugnummern („7... Qc7 8. h3 Bxe2") zerlegt in Text und Züge. Benutzt denselben Leser wie die
 * klickbaren Züge der Fehler-Erklärung (`readSequence`, 0.915.0) — eine Linie ist dort nur der einfachste Fall: sie beginnt
 * an ihrer Zugnummer in der Stellung, für die sie gerechnet wurde. Rein und ohne Angular.
 */
export interface EngineLinePart {
  /** Anzuzeigender Text (englische SAN — die Anzeige läuft durch die `SanPipe`). */
  text: string;
  /** Nur bei Zügen: wie viele Züge der Linie bis einschließlich diesem (1 = erster Zug). */
  at?: number;
}

export interface ClickableLine {
  /** Die Züge der Linie ab ihrer Stellung, so weit sie legal sind. */
  moves: LiveMove[];
  /** Text und Züge in Lesereihenfolge; was nicht als Zug lesbar ist, bleibt Text. */
  parts: EngineLinePart[];
  /** Kennung der Zugfolge (UCI mit Leerzeichen) — vergleicht eine Linie mit der Variante auf dem Brett. */
  key: string;
}

/** Linie `san` (Zugnummern wie `uciLineToSan`) ab der Stellung `fen` zerlegen. Ohne lesbaren Zug: ein reines Textstück. */
export function clickableLine(fen: string, san: string): ClickableLine {
  if (!fen || !san) return { moves: [], parts: san ? [{ text: san }] : [], key: '' };
  const seq = readSequence(san, 0, fen);
  if (!seq.moves.length) return { moves: [], parts: [{ text: san }], key: '' };
  const parts: EngineLinePart[] = [];
  seq.moves.forEach((m, i) => {
    if (m.gap) parts.push({ text: m.gap });
    parts.push({ text: m.text, at: i + 1 });
  });
  if (seq.end < san.length) parts.push({ text: san.slice(seq.end) });
  const moves = seq.moves.map(m => m.move);
  return { moves, parts, key: lineKey(moves) };
}

/** Kennung einer Zugfolge: ihre UCI-Züge, mit Leerzeichen verbunden. */
export function lineKey(moves: readonly { uci: string }[]): string {
  return moves.map(m => m.uci).join(' ');
}

/** Welche Variante gerade auf dem Brett steht: Kennung ihrer Zugfolge und wie viele Züge davon (wie `at`). */
export interface ActiveLine { key: string; at: number; }

/** Halbzug, an dem eine Linie gerade steht — `null`, wenn sie nicht die Variante auf dem Brett ist. */
export function activeAt(line: ClickableLine, active: ActiveLine | null | undefined): number | null {
  if (!active || !line.key) return null;
  if (active.key === line.key) return active.at;
  // Die Variante auf dem Brett kann über die Linie hinausgehen (weitergezogen bzw. aus der Live-Leiste verlängert) —
  // solange sie mit ihr beginnt und der Zeiger in ihr steht, gehört die Markierung hierher.
  return active.key.startsWith(line.key + ' ') && active.at <= line.moves.length ? active.at : null;
}

/** Züge einer Variante mit Zugnummer für eine Zugzeile: Weiß immer („8."), Schwarz nur am Anfang („7…"). */
export function numberedMoves(baseFen: string, moves: readonly LiveMove[]): { number: string; san: string }[] {
  return moves.map((m, i) => {
    const [, turn, , , , full] = (i ? moves[i - 1].fen : baseFen).split(' ');
    return { san: m.san, number: turn === 'w' ? `${full}.` : i === 0 ? `${full}…` : '' };
  });
}
