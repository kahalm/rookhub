import { type ParsedGame, parseGameVariations } from '../../../shared/pgn-viewer/pgn-parser';
import type { PgnVariationMap } from '../../../shared/pgn-viewer/pgn-variations';
import { type CommentPart, type ReadingLine, buildReading } from '../../../shared/reading/reading.util';
import { splitLineComment } from '../reading-comment.util';
import type { ForkOption, LineAt } from './repertoire-decisions';

/** Die Linie ab dem Halbzug `from` zum Lesen, samt Kommentaren und Varianten. */
export function readingFrom(line: ParsedGame, raw: string | undefined, from: number): ReadingLine[] {
  const shift = <T>(map: { [i: number]: T } | undefined): { [i: number]: T } =>
    Object.fromEntries(Object.entries(map ?? {}).filter(([i]) => +i >= from).map(([i, v]) => [+i - from, v]));
  let variations: PgnVariationMap = {};
  try { variations = shift(parseGameVariations(raw ?? '', line)); } catch { /* Hauptlinie bleibt */ }
  return buildReading({ moves: line.moves.slice(from), fens: line.fens.slice(from), comments: shift(line.comments), shapes: shift(line.shapes) }, variations);
}

export interface ForkReply { san: string; lines: LineAt[] }
/** Die Linien eines Zugs nach der Antwort des Gegners, die häufigste zuerst; leer = die Linie endet mit dem Zug. */
export function forkReplies(option: ForkOption): ForkReply[] {
  const replies = new Map<string, LineAt[]>();
  for (const at of option.lines) {
    const san = at.line.moves[at.ply + 1]?.san ?? '';
    replies.set(san, [...(replies.get(san) ?? []), at]);
  }
  return [...replies].map(([san, lines]) => ({ san, lines })).sort((a, b) => b.lines.length - a.lines.length);
}

/** Was das Repertoire zu dem Zug sagt, je Text einmal, der längste zuerst. */
export function forkComments(option: ForkOption): (readonly CommentPart[])[] {
  const texts = new Map<string, LineAt>();
  for (const at of option.lines) {
    const text = (at.line.comments[at.ply] ?? '').replace(/\[%[^\]]*\]/g, '').trim();
    if (text && !texts.has(text)) texts.set(text, at);
  }
  return [...texts].sort((a, b) => b[0].length - a[0].length)
    .map(([text, { line, ply }]) => splitLineComment(text, line.fens[0], line.moves.map(m => m.from + m.to + (m.promotion ?? '')), ply + 1));
}

export interface ForkFacts { lines: number; learned: number; moves: number; queens: number; long: number }
/** Zahlen zum Vergleich: Umfang, Lernstand, verschiedene eigene Züge, Linien mit Damentausch und mit eigener langer Rochade. */
export function forkFacts(option: ForkOption, white: boolean, isLearned: (line: ParsedGame) => boolean): ForkFacts {
  const moves = new Set<string>();
  let learned = 0, queens = 0, long = 0;
  for (const { line, ply } of option.lines) {
    if (isLearned(line)) learned++;
    if (!/q/i.test(line.fens[line.fens.length - 1].split(' ')[0])) queens++;
    let castled = false;
    for (let i = ply; i < line.moves.length; i += 2) {
      if (i > ply) moves.add(line.fens[i].split(' ', 3).join(' ') + line.moves[i].san);
      castled ||= line.moves[i].san.startsWith('O-O-O');
    }
    if (castled) long++;
  }
  return { lines: option.lines.length, learned, moves: moves.size, queens, long };
}
