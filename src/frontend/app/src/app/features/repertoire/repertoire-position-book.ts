import type { ParsedGame } from '../../shared/pgn-viewer/pgn-parser';
import type { TrainColor } from '../../shared/repertoire/repertoire-color.util';
import { compactHash } from './repertoire-line-key.util';
import { moveKey, ownPlies } from './repertoire-learned-moves';
import { hoursOfLevel } from './repertoire-sr.util';
import type { LineStateDto, PositionReview, PositionStateDto, SrLevel } from './repertoire-training.service';

/** Urteil über einen abgefragten eigenen Zug. */
export type MoveAnswer = 'correct' | 'hinted' | 'wrong';

/** Stand je Stellung und Zug, gepackt für die Offline-Kopie: Schlüssel → [Stufe, fällig (ms)]. */
export type PackedPositions = Record<string, [number, number]>;

interface Entry { level: number; due: number }
interface OwnMove { ply: number; key: string }

/** Brett, Zugrecht und Rochade; das en-passant-Feld setzen Server und Browser verschieden. */
function boardKey(fen: string): string { return fen.split(' ', 3).join(' '); }

const entryKey = (fen: string, move: string) => compactHash(`${boardKey(fen)} ${move}`);

export function packPositions(states: readonly PositionStateDto[]): PackedPositions {
  return Object.fromEntries(states.map(s => [entryKey(s.fen, s.move), [s.level, new Date(s.dueAt).getTime()]]));
}

/**
 * Lernstand je Stellung und eigenem Zug (Issue #7). Aus ihm ergibt sich der Stand jeder Linie: Stufe ihrer schwächsten, Fälligkeit ihrer
 * frühesten Stellung. Kennt der Nutzer jeden eigenen Zug einer Linie, ist sie gelernt, auch wenn er sie selbst nie gespielt hat.
 *
 * <p>Eine Stellung ohne eigenen Stand hat den besten der gelernten Linien, die sie enthalten, so wie ihn der Server beim Umstieg überträgt.</p>
 */
export class PositionBook {
  private readonly stored: Map<string, Entry>;
  private lines = new Map<string, OwnMove[]>();
  private fromLines: Map<string, Entry> | null = null;

  /** @param cards Stand der Linien, wie der Server ihn führt. */
  constructor(packed: PackedPositions, private readonly cards: () => ReadonlyMap<string, LineStateDto>) {
    this.stored = new Map(Object.entries(packed).map(([key, [level, due]]) => [key, { level, due }]));
  }

  pack(): PackedPositions { return Object.fromEntries([...this.stored].map(([key, e]) => [key, [e.level, e.due]])); }

  /** @param startOf Halbzug, bei dem die Linie beginnt: was davor steht, fragt sie nie ab. */
  setLines(lines: readonly ParsedGame[], keyOf: (l: ParsedGame) => string, colorOf: (l: ParsedGame) => TrainColor, startOf: (l: ParsedGame) => number): void {
    this.lines = new Map();
    for (const line of lines) {
      const key = keyOf(line);
      if (!this.lines.has(key)) this.lines.set(key, this.ownMoves(line, colorOf(line), startOf(line)));
    }
    this.cardsChanged();
  }

  private ownMoves(line: ParsedGame, color: TrainColor, start: number): OwnMove[] {
    return ownPlies(line, color).filter(ply => ply >= start).map(ply => ({ ply, key: entryKey(line.fens[ply], moveKey(line, ply)) }));
  }

  cardsChanged(): void { this.fromLines = null; }

  clear(): void { this.stored.clear(); this.cardsChanged(); }

  private entry(key: string): Entry | undefined { return this.stored.get(key) ?? this.inherited.get(key); }

  private get inherited(): Map<string, Entry> {
    if (this.fromLines) return this.fromLines;
    const best = this.fromLines = new Map<string, Entry>();
    for (const card of this.cards().values()) {
      if (!card.inPool) continue;
      const own: Entry = { level: card.level, due: new Date(card.dueAt).getTime() };
      for (const { key } of this.lines.get(card.lineKey) ?? []) {
        const other = best.get(key);
        if (!other || own.level > other.level || own.level === other.level && own.due > other.due) best.set(key, own);
      }
    }
    return best;
  }

  /** Stand der Linie aus ihren Stellungen; fehlt einer davon jeder Stand, der Stand der Linie selbst. */
  lineState(lineKey: string): LineStateDto | undefined {
    const card = this.cards().get(lineKey), moves = this.lines.get(lineKey);
    if (!moves?.length) return card;
    let level = 9, due = Infinity;
    for (const { key } of moves) {
      const e = this.entry(key);
      if (!e) return card;
      level = Math.min(level, e.level);
      due = Math.min(due, e.due);
    }
    return {
      lineKey, level, reps: card?.reps ?? 0, lapses: card?.lapses ?? 0, dueAt: new Date(due).toISOString(),
      lastReviewedAt: card?.lastReviewedAt ?? null, inPool: true, paused: !!card?.paused,
    };
  }

  /** Linien, deren Stellungen alle einen eigenen Stand haben, der Server zählt sie aber noch nach der Linie. */
  uncounted(): string[] {
    const cards = this.cards();
    return [...this.lines].filter(([key, moves]) => moves.length && !cards.get(key)?.paused && !cards.get(key)?.positionDueAt
      && moves.every(m => this.stored.has(m.key))).map(([key]) => key);
  }

  /** Halbzüge der Linie, deren Stellung fällig ist. */
  duePlies(lineKey: string, now: number): Set<number> {
    return new Set((this.lines.get(lineKey) ?? []).filter(m => (this.entry(m.key)?.due ?? Infinity) <= now).map(m => m.ply));
  }

  /** Steht der eigene Zug dieser Stellung schon im Lernstand? */
  knows(line: ParsedGame, ply: number): boolean { return this.stored.has(entryKey(line.fens[ply], moveKey(line, ply))); }

  /**
   * Verbucht eine geübte Linie und liefert, was der Server davon wissen muss (gleiche Regel wie `RepertoirePositionTraining.ApplyAsync`): ein
   * Fehler setzt nur seine Stellung auf Stufe 1, richtig rückt eine fällige vor, alles andere bleibt. Alle eigenen Züge gehen mit, damit
   * jeder einen eigenen Stand bekommt, bevor der der Linie sich ändert.
   */
  review(lineKey: string, line: ParsedGame, answers: ReadonlyMap<number, MoveAnswer>, levels: readonly SrLevel[], now: number): PositionReview[] {
    const moves = this.lines.get(lineKey) ?? [];
    const before = new Map(moves.map(m => [m.key, this.entry(m.key)]));
    const out = moves.map(({ ply, key }): PositionReview => {
      const at = before.get(key), answer = answers.get(ply);
      const result = answer === 'wrong' || answer && (!at || at.due <= now) ? answer : 'keep';
      return { fen: boardKey(line.fens[ply]), after: boardKey(line.fens[ply + 1]), move: moveKey(line, ply), result, level: at?.level ?? 0,
        ...(at && { dueAt: new Date(at.due).toISOString() }) };
    });
    const severity = { wrong: 0, hinted: 1, correct: 2, keep: 3 };
    for (const [key, at] of before) {
      const result = out.filter((_, i) => moves[i].key === key).map(r => r.result).sort((a, b) => severity[a] - severity[b])[0];
      if (result === 'keep') { if (at?.level) this.stored.set(key, at); continue; }
      const level = result === 'wrong' ? 1 : Math.min(9, result === 'hinted' ? Math.max(at?.level ?? 0, 1) : (at?.level ?? 0) + 1);
      this.stored.set(key, { level, due: now + hoursOfLevel(levels[Math.min(level, levels.length) - 1]) * 3_600_000 });
    }
    return out;
  }
}
