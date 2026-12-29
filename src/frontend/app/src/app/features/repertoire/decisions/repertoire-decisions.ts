import { Chess } from 'chess.js';
import type { ParsedGame } from '../../../shared/pgn-viewer/pgn-parser';
import type { TrainColor } from '../../../shared/repertoire/repertoire-color.util';
import { moveKey, ownPlies } from '../repertoire-learned-moves';
import { lineKeyOf } from '../repertoire-trainer-queue.util';
import { lineChapter } from '../repertoire-trainer.util';
import { quickstarterChapters } from '../learn-chapters';

/** Was der Nutzer spielt, wo das Repertoire mehrere eigene Züge hat; gespeichert je Nutzer und Repertoire. */
export interface RepertoireDecisions {
  /** Stellung ({@link forkKey}) → gewählter Zug ({@link moveKey}), mehrere mit Leerzeichen getrennt; leer = ausdrücklich alle lernen. */
  choices: Record<string, string>;
  /** Linien (Schlüssel wie beim Lernstand) abweichend davon: `true` = trotzdem lernen, `false` = ruht. */
  lines: Record<string, boolean>;
}
export const NO_DECISIONS: RepertoireDecisions = { choices: {}, lines: {} };

/** Mehr Züge nebeneinander nimmt der Server nicht an. */
export const MAX_CHOSEN = 8;
/** Die gewählten Züge einer Stellung; leer = keine Wahl, alle werden gelernt. */
export const chosenMoves = (choice: string | undefined): readonly string[] => choice ? choice.split(' ') : [];

/** Stellung ohne En-passant-Feld: chess.js schreibt es auch, wo niemand schlagen kann, und Zugumstellungen fielen auseinander. */
const position = (fen: string) => fen.split(' ', 3).join(' ');
export const positionKey = (fen: string, color: TrainColor) => `${color}|${position(fen)}`;
export const forkKey = (line: ParsedGame, ply: number, color: TrainColor) => positionKey(line.fens[ply], color);

export interface LineAt { line: ParsedGame; ply: number }
export interface ForkOption {
  move: string;
  san: string;
  /** Linien mit diesem Zug, in der Reihenfolge des Repertoires. */
  lines: LineAt[];
}
/** Eine Stellung, in der das Repertoire mehrere eigene Züge hat. */
export interface Fork {
  key: string;
  color: TrainColor;
  options: ForkOption[];
  recommended: { move: string; why: 'title' | 'quick' } | null;
}

/** Alle Stellungen mit mehreren eigenen Zügen, die mit den meisten Linien zuerst. */
export function repertoireForks(lines: readonly ParsedGame[], colorOf: (line: ParsedGame) => TrainColor): Fork[] {
  const at = new Map<string, { color: TrainColor; moves: Map<string, ForkOption> }>();
  for (const line of lines) {
    const color = colorOf(line);
    for (const ply of ownPlies(line, color)) {
      const key = forkKey(line, ply, color), move = moveKey(line, ply);
      const pos = at.get(key) ?? { color, moves: new Map<string, ForkOption>() };
      at.set(key, pos);
      const option = pos.moves.get(move) ?? { move, san: line.moves[ply].san, lines: [] };
      pos.moves.set(move, option);
      if (option.lines.at(-1)?.line !== line) option.lines.push({ line, ply });
    }
  }
  const quick = new Set(quickstarterChapters([...new Set(lines.map(lineChapter))].map(key => ({ key }))));
  const size = (f: Fork) => f.options.reduce((n, o) => n + o.lines.length, 0);
  return [...at].filter(([, p]) => p.moves.size > 1)
    .map(([key, p]): Fork => ({ key, color: p.color, options: [...p.moves.values()], recommended: recommended([...p.moves.values()], quick) }))
    .sort((a, b) => size(b) - size(a));
}

const bare = (san: string) => san.replace(/[+#!?]/g, '');
const NAMED = /alternativen?\s*:?\s*(\d+)\.(?:\.\.)?\s*([\w=-]+)|(\d+)\.(?:\.\.)?\s*([\w=+#-]+)\s+alternative/gi;

/** Nennt der Titel der Linie genau diesen Zug eine Alternative („[Alternative 9.Be2 #1]“, „4.b3 Alternative“)? */
export function namedAlternative({ line, ply }: LineAt): boolean {
  const number = line.fens[ply].split(' ')[5], san = bare(line.moves[ply].san);
  return [...(line.headers['White'] ?? '').matchAll(NAMED)].some(m => (m[1] ?? m[3]) === number && bare(m[2] ?? m[4]) === san);
}

/** Der Zug, den der Kurs hauptsächlich empfiehlt: die anderen heißen im Titel „Alternative“, sonst steht nur er im Quickstarter. */
function recommended(options: readonly ForkOption[], quick: ReadonlySet<string>): Fork['recommended'] {
  const main = options.filter(o => !o.lines.some(namedAlternative));
  if (main.length === 1) return { move: main[0].move, why: 'title' };
  const inQuick = main.filter(o => o.lines.some(l => quick.has(lineChapter(l.line))));
  return inQuick.length === 1 ? { move: inQuick[0].move, why: 'quick' } : null;
}

/** Weiter als zwei Züge später getauscht ist es Zufall, dass dieselbe Stellung entsteht. */
const NEAR_PLIES = 5;

/**
 * Was die Entscheidungen für die Linien heißen. Eine Linie mit einem abgewählten Zug bleibt, wenn ihre Stellung bald auch nach dem gewählten
 * entsteht (der Kurs zeigt es, oder die beiden Züge lassen sich tauschen) — dann beginnt sie dort. Sonst ruht sie.
 */
export class DecisionScope {
  private readonly forks: Map<string, Fork>;
  private readonly after = new Map<string, Set<string>>();
  private readonly starts = new Map<ParsedGame, number | null>();

  constructor(forks: readonly Fork[], private readonly colorOf: (line: ParsedGame) => TrainColor, private readonly decisions: RepertoireDecisions) {
    this.forks = new Map(forks.map(f => [f.key, f]));
  }

  rests(line: ParsedGame): boolean { return this.startOf(line) === null; }

  /** Halbzug, bei dem die Linie beginnt (0 = von vorn); `null` = sie ruht. */
  startOf(line: ParsedGame): number | null {
    let start = this.starts.get(line);
    if (start === undefined) this.starts.set(line, start = this.find(line));
    return start;
  }

  private find(line: ParsedGame): number | null {
    const own = this.decisions.lines[lineKeyOf(line)];
    if (own !== undefined) return own ? 0 : null;
    const color = this.colorOf(line);
    let start = 0;
    for (const ply of ownPlies(line, color)) {
      if (ply < start) continue;
      const fork = this.forks.get(forkKey(line, ply, color));
      const chosen = chosenMoves(fork && this.decisions.choices[fork.key]);
      const options = chosen.includes(moveKey(line, ply)) ? [] : fork?.options.filter(o => chosen.includes(o.move)) ?? [];
      if (!options.length) continue;
      const joins = options.map(o => this.joins(line, ply, fork!.key, o)).filter(j => j !== null);
      const joined = joins.length ? Math.min(...joins) : null;
      if (joined === null || !ownPlies(line, color).some(p => p >= joined)) return null;
      start = joined;
    }
    return start;
  }

  /** Halbzug, vor dem die Linie wieder in einer Stellung steht, die auch nach `option` entsteht. */
  private joins(line: ParsedGame, ply: number, key: string, option: ForkOption): number | null {
    let seen = this.after.get(key + option.move);
    if (!seen) {
      seen = new Set(option.lines.flatMap(l => l.line.fens.slice(l.ply + 1).map(position)));
      this.after.set(key + option.move, seen);
    }
    for (let p = ply + 1; p < line.fens.length; p++) if (seen.has(position(line.fens[p]))) return p;
    return swapped(line, ply, option.lines[0]);
  }
}

/** Kommt der gewählte Zug in der Linie bald danach: führt er, zuerst gespielt, zur selben Stellung? */
function swapped(line: ParsedGame, ply: number, chosen: LineAt): number | null {
  const x = chosen.line.moves[chosen.ply], m = line.moves;
  for (let j = ply + 2; j < m.length && j - ply < NEAR_PLIES; j += 2) {
    if (m[j].from !== x.from || m[j].to !== x.to) continue;
    const own: ParsedGame['moves'] = [], replies: ParsedGame['moves'] = [];
    for (let i = ply; i <= j; i += 2) own.push(m[i]);
    for (let i = ply + 1; i <= j + 1 && i < m.length; i += 2) replies.push(m[i]);
    const last = own.length - 1, reached = (moves: ParsedGame['moves'], answers: ParsedGame['moves'], count: number, at: number): boolean => {
      try {
        const c = new Chess(line.fens[ply]);
        moves.forEach((w, i) => { c.move(w); if (i < count) c.move(answers[i]); });
        return position(c.fen()) === position(line.fens[at]);
      } catch { return false; }
    };
    const exchange = [own[last], ...own.slice(1, last), own[0]], ahead = [own[last], ...own.slice(0, last)];
    // Gleiche Antworten; oder der Gegner schlägt bzw. zieht auf den vorgezogenen Zug sofort seine Antwort darauf.
    if (reached(exchange, replies, last, j + 1) || reached(ahead, replies, last, j + 1)) return j + 1;
    if (replies.length > last && (reached(exchange, [replies[last], ...replies.slice(1, last), replies[0]], last + 1, j + 2)
      || reached(ahead, [replies[last], ...replies.slice(0, last)], last + 1, j + 2))) return j + 2;
  }
  return null;
}

/** Hat die Stellung keine Wahl mehr, weil andere Entscheidungen alle Linien bis auf einen Zug ruhen lassen? */
export function forkSuperseded(fork: Fork, without: DecisionScope): boolean {
  return fork.options.filter(o => o.lines.some(({ line, ply }) => { const s = without.startOf(line); return s !== null && s <= ply; })).length < 2;
}
