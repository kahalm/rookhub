import type { ParsedGame } from '../../shared/pgn-viewer/pgn-parser';
import { ReadingCursor } from '../../shared/reading/reading-cursor';
import { CommentPart, ReadingLine, readingOf } from '../../shared/reading/reading.util';

/** Die Linien als Lesetext; jede wird nur einmal zerlegt. */
export class LineReadings {
  private cache = new WeakMap<ParsedGame, readonly ReadingLine[]>();
  /** `annotate` = eigene Notizen dazu. */
  constructor(private readonly rawOf: (line: ParsedGame) => string | undefined,
              private readonly annotate: (reading: readonly ReadingLine[], line: ParsedGame) => readonly ReadingLine[] = r => r) {}

  /** Die Notizen haben sich geändert. */
  clear(): void { this.cache = new WeakMap(); }

  of(line: ParsedGame): readonly ReadingLine[] {
    let lines = this.cache.get(line);
    if (!lines) this.cache.set(line, lines = this.annotate(readingOf(line, this.rawOf(line)), line));
    return lines;
  }
}

/** Nur die ersten `end` Züge der Hauptlinie; ohne `variations` auch ohne Varianten. */
export function upTo(lines: readonly ReadingLine[], end: number, variations = true): readonly ReadingLine[] {
  const [main, ...others] = lines;
  const moves = main.moves.slice(0, end);
  return variations ? [{ ...main, moves }, ...others] : [{ ...main, loose: [], moves: moves.map(m => ({ ...m, alternatives: [] })) }];
}

/** Was der Text beim Spielen zeigt. */
export interface LearnTextState { line: ParsedGame; moves: number; index: number; part: CommentPart | null }

/**
 * Der Text neben dem Brett, solange man selbst spielt (#88): derselbe wie in der Leseansicht, aber nur so weit, wie man ist. Die
 * Stellung gehört der Sitzung, deshalb blättert ein Klick hier nicht, sondern meldet sich.
 */
export class LearnTextCursor extends ReadingCursor {
  private shown: { line: ParsedGame; moves: number } | null = null;

  constructor(private readonly readings: LineReadings, private readonly pickMove: (ply: number) => void,
              private readonly pickPart: (ply: number, parts: readonly CommentPart[], part: CommentPart) => void) { super(); }

  /** Beim nächsten {@link sync} neu aufbauen. */
  reset(): void { this.shown = null; }

  sync(s: LearnTextState): void {
    if (this.shown?.line !== s.line || this.shown.moves !== s.moves) {
      this.shown = { line: s.line, moves: s.moves };
      this.lines.set(upTo(this.readings.of(s.line), s.moves, false));
    }
    this.lineId.set(0);
    this.index.set(s.index);
    this.part.set(s.part);
  }

  override goTo(_line: number, index: number): void { this.pickMove(index); }
  override show(part: CommentPart, at: { parts: readonly CommentPart[]; index: number }): void { this.pickPart(at.index, at.parts, part); }
}
