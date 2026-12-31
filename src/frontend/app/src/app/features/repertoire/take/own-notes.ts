import type { MoveNote, OwnLineNoteAt } from '../../../core/repertoire.service';
import { isWrittenLine } from '../../../shared/own-line-tag';
import { ParsedGame, START_FEN, type ParsedGameWithSource } from '../../../shared/pgn-viewer/pgn-parser';
import { ReadingLine, withOwnComment } from '../../../shared/reading/reading.util';
import { TrainColor, parseChessableColor } from '../../../shared/repertoire/repertoire-color.util';

/** Eigene Zeichen und Kommentare an Zügen, je Zugfolge ab der Grundstellung ({@link notePath}). */
export type OwnNotes = ReadonlyMap<string, MoveNote>;
/** Notiz an einem Zug des Kurses, für die Liste der Ergänzungen. */
export interface CourseNote { moves: readonly string[]; color: TrainColor; note: MoveNote }

/** NAG → Zeichen, wie `MoveSignNags` am Server. */
export const NOTE_SIGNS: Readonly<Record<number, string>> = { 1: '!', 2: '?', 3: '!!', 4: '??', 5: '!?', 6: '?!' };
export const NOTE_EVALUATIONS: Readonly<Record<number, string>> = { 10: '=', 13: '∞', 14: '⩲', 15: '⩱', 16: '±', 17: '∓', 18: '+−', 19: '−+' };

/** Partie, die nur Notizen an Kurszügen trägt (`OwnLineNotes.NoteTag` am Server); keine Linie. */
export const isNoteLine = (game: ParsedGame): boolean => 'RookHubNote' in game.headers;

export const notePath = (moves: readonly string[]): string => moves.join(' ');
export const isEmptyNote = (n: MoveNote): boolean => !n.sign && !n.evaluation && !n.comment;
export const noteText = (n: MoveNote): string => [n.sign, n.evaluation, n.comment].filter(Boolean).join(' ');

/** Zeichen und Kommentare im Zugtext, so wie der Server sie schreibt; Schlüssel = Halbzug ab 0. */
export function readNotes(raw: string): Map<number, MoveNote> {
  const out = new Map<number, MoveNote>(), text = raw.replace(/^[ \t]*\[[^\n]*\][ \t]*$/gm, '');
  let ply = -1;
  const add = (n: MoveNote) => { if (ply >= 0) out.set(ply, { ...n, ...out.get(ply) }); };
  for (const [token] of text.matchAll(/\{[^}]*\}|[^\s{}]+/g)) {
    if (token[0] === '{') { const comment = token.slice(1, -1).trim(); if (comment) add({ comment }); }
    else if (token[0] === '$') {
      const nag = +token.slice(1);
      if (NOTE_SIGNS[nag]) add({ sign: NOTE_SIGNS[nag] }); else if (NOTE_EVALUATIONS[nag]) add({ evaluation: NOTE_EVALUATIONS[nag] });
    } else if (!/^(\d+\.+|\*|1-0|0-1|1\/2-1\/2)$/.test(token)) ply++;
  }
  return out;
}

/** Trennt ab, was keine Linie ist, und sammelt die eigenen Notizen. Die Notiz-Partien stehen zuletzt: die Nummern der Linien bleiben. */
export function splitNotes(parsed: readonly ParsedGameWithSource[]): { lines: ParsedGameWithSource[]; notes: Map<string, MoveNote>; course: CourseNote[] } {
  const notes = new Map<string, MoveNote>(), course: CourseNote[] = [];
  for (const { game, raw } of parsed) {
    if (!isWrittenLine(game) && !isNoteLine(game) || !/[{$]/.test(raw)) continue;
    const sans = game.moves.map(m => m.san);
    for (const [ply, note] of readNotes(raw)) {
      const moves = sans.slice(0, ply + 1);
      notes.set(notePath(moves), note);
      if (isNoteLine(game)) course.push({ moves, color: parseChessableColor(game.headers['ChessableColor']) ?? 'w', note });
    }
  }
  return { lines: parsed.filter(p => !isNoteLine(p.game)), notes, course };
}

/** `change` eingetragen; eine leere Notiz fällt weg. */
export function withNotes(notes: OwnNotes, moves: readonly string[], change: readonly OwnLineNoteAt[]): OwnNotes {
  const next = new Map(notes);
  for (const { ply, ...note } of change) { const at = notePath(moves.slice(0, ply)); if (isEmptyNote(note)) next.delete(at); else next.set(at, note); }
  return next;
}

/** Je Halbzug der Linie die eigene Notiz als Text. */
export function notesAlong(line: ParsedGame, notes: OwnNotes): ReadonlyMap<number, string> {
  const out = new Map<number, string>();
  if (!notes.size || line.fens[0] !== START_FEN) return out;
  let path = '';
  line.moves.forEach((m, ply) => {
    path = path ? `${path} ${m.san}` : m.san;
    const note = notes.get(path);
    if (note) out.set(ply, noteText(note));
  });
  return out;
}

/** Der Lesetext einer Linie samt eigenen Notizen; in einer eigenen Linie steht der Kommentar schon da und wird durch die Notiz ersetzt. */
export function annotate(reading: readonly ReadingLine[], line: ParsedGame, notes: OwnNotes): readonly ReadingLine[] {
  const along = notesAlong(line, notes), own = isWrittenLine(line);
  if (!along.size) return reading;
  const [main, ...rest] = reading;
  return [{ ...main, moves: main.moves.map((m, i) => along.has(i) ? { ...m, comment: withOwnComment(own ? '' : m.comment, along.get(i)!) } : m) }, ...rest];
}
