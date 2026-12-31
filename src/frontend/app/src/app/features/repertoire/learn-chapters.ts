import type { ParsedGame } from '../../shared/pgn-viewer/pgn-parser';
import { pgnHeaderText } from '../../shared/pgn-viewer/pgn-header.util';
import { lineChapter } from './repertoire-trainer.util';

/** Ein Kapitel in der Auswahl „Kapitel zum Lernen“. */
export interface LearnChapter {
  /** Name wie im PGN (Filterschlüssel); leer = Linien ohne Kapitel. */
  key: string;
  title: string;
  /** Übbare Linien des Kapitels, gleiche nur einmal gezählt. */
  lines: ParsedGame[];
  /** Davon noch nicht gelernt. */
  open: number;
}

/** Linien ohne Wiederholung, die erste bleibt: Zugfolge UND Farbe gleich heißt derselbe Lernstand. */
export function uniqueLines(lines: readonly ParsedGame[], colorOf: (line: ParsedGame) => string): ParsedGame[] {
  const seen = new Set<string>();
  return lines.filter(l => {
    const key = [colorOf(l), l.fens[0], ...l.moves.map(m => m.san)].join(' ');
    return !seen.has(key) && !!seen.add(key);
  });
}

/** Die Kapitel in der Reihenfolge des Repertoires; `lines` = übbare Linien. */
export function learnChapters(lines: readonly ParsedGame[], colorOf: (line: ParsedGame) => string, isOpen: (line: ParsedGame) => boolean): LearnChapter[] {
  const groups = new Map<string, ParsedGame[]>();
  for (const line of lines) {
    const key = lineChapter(line), group = groups.get(key);
    if (group) group.push(line); else groups.set(key, [line]);
  }
  return [...groups].map(([key, all]) => {
    const own = uniqueLines(all, colorOf);
    return { key, title: pgnHeaderText(key), lines: own, open: own.filter(isOpen).length };
  });
}

/** Kapitel des „Quickstarters“ (Kurzfassung vieler Kurse, deren Linien ausführlich noch einmal vorkommen); leer, wenn es keinen
 *  gibt oder das Repertoire aus nichts anderem besteht. */
export function quickstarterChapters(chapters: readonly Pick<LearnChapter, 'key'>[]): string[] {
  const keys = chapters.map(c => c.key).filter(k => /quick\s*-?\s*start/i.test(k));
  return keys.length < chapters.length ? keys : [];
}

/** Die Linien ohne die ausgelassenen Kapitel; bliebe keine übrig (Kapitel umbenannt oder gelöscht), gelten alle. */
export function withoutChapters(lines: ParsedGame[], skipped: ReadonlySet<string>): ParsedGame[] {
  if (!skipped.size) return lines;
  const rest = lines.filter(l => !skipped.has(lineChapter(l)));
  return rest.length ? rest : lines;
}
