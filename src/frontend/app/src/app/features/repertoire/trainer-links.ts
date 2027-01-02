import type { ParsedGame } from '../../shared/pgn-viewer/pgn-parser';
import { joinTitleParts, titleHintQuery } from '../analysis/analysis-title.util';
import { lineChapterTitle, lineLabel } from './repertoire-trainer-line-view.util';

/** Die ersten `ply` Halbzüge der Linie im Analysebrett: Ausgangsstellung + Züge als UCI, Brett aus Sicht der Trainingsfarbe. */
export function lineAnalysisLink(line: ParsedGame, ply: number, orientation: 'white' | 'black', repertoire: { id: number; name: string | null }): string {
  const moves = line.moves.slice(0, ply).map(m => m.from + m.to + (m.promotion ?? ''));
  const q = new URLSearchParams({ fen: line.fens[0], moves: moves.join(' '), orientation, rep: `${repertoire.id}` });
  // Kopf des Analysebretts (2026-11-29): oben das Repertoire, darunter Kapitel · Linie
  const chapter = lineChapterTitle(line), name = lineLabel(line);
  const title = repertoire.name?.trim() ? titleHintQuery(repertoire.name, joinTitleParts(chapter, name))
    : titleHintQuery(name || chapter, name ? chapter : null);
  for (const [k, v] of Object.entries(title)) q.set(k, v);
  return '/analysis?' + q.toString();
}
