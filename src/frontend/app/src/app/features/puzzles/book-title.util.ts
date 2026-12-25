import { joinTitleParts, titleHintQuery } from '../analysis/analysis-title.util';
import { BookPuzzleDto } from './puzzle.service';

/** Anzeigename des Buchs: Titel, sonst der aufbereitete Dateiname. */
export function bookDisplayName(puzzle: Pick<BookPuzzleDto, 'bookTitle' | 'bookFileName'> | null): string {
  if (!puzzle) return '';
  if (puzzle.bookTitle) return puzzle.bookTitle;
  return (puzzle.bookFileName ?? '')
    .replace(/_firstkey\.pgn$/i, '')
    .replace(/\.pgn$/i, '')
    .replace(/[_-]+/g, ' ')
    .trim();
}

/** Kopf des Analysebretts (2026-11-29): oben Buch/Kurs, Wochenpost bzw. „Tagespuzzle <Datum>", darunter Kapitel · Titel
 *  des Puzzles. `puzzle` = das gerade gezeigte; null (zuletzt gelöstes) = nur, woher es kommt — das Kapitel wäre geraten. */
export function bookAnalysisTitle(puzzle: Pick<BookPuzzleDto, 'chapter' | 'title'> | null,
  from: { weekly: string | null; daily: string | null; book: string; chapter: string | null }): Record<string, string> {
  const top = from.weekly ?? from.daily ?? from.book;
  if (!puzzle) return titleHintQuery(top);
  return titleHintQuery(top, joinTitleParts(from.daily ? from.book : null, puzzle.chapter || from.chapter, puzzle.title));
}
