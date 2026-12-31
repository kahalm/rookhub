import type { ParsedGame } from '../../../shared/pgn-viewer/pgn-parser';
import type { TrainColor } from '../../../shared/repertoire/repertoire-color.util';
import { moveKey, ownPlies } from '../repertoire-learned-moves';
import { prettyMoveLabel } from '../repertoire-move-format.util';
import { Fork, RepertoireDecisions, chosenMoves, forkKey } from './repertoire-decisions';

/** Hinter einem eigenen Zug im Lerntext: die anderen Züge der Stellung, mit dem Weg zum Vergleich. */
export interface ForkNote {
  key: string;
  /** „13.Qd3, 13.h3“ */
  moves: string;
  /** Diese Züge werden auch gelernt; sonst sind es Alternativen. */
  also: boolean;
}

/** Halbzug → Hinweis, für jede Stellung der Linie mit mehreren eigenen Zügen. `learning` = die Linien, um die es gerade geht. */
export function forkNotes(line: ParsedGame, color: TrainColor, forks: ReadonlyMap<string, Fork>, { choices }: RepertoireDecisions,
                          learning: ReadonlySet<ParsedGame>): ReadonlyMap<number, ForkNote> {
  const notes = new Map<number, ForkNote>();
  for (const ply of ownPlies(line, color)) {
    const key = forkKey(line, ply, color), others = forks.get(key)?.options.filter(o => o.move !== moveKey(line, ply)) ?? [];
    if (!others.length) continue;
    const chosen = chosenMoves(choices[key]);
    const also = others.filter(o => (!chosen.length || chosen.includes(moveKey(line, ply)) && chosen.includes(o.move)) && o.lines.some(l => learning.has(l.line)));
    // Ohne Wahl zählen alle; mit Wahl nur die, die man wirklich auch spielt.
    const shown = also.length && chosen.length ? also : others;
    notes.set(ply, { key, moves: shown.map(o => prettyMoveLabel(line.fens[0], o.san, ply)).join(', '), also: also.length > 0 });
  }
  return notes;
}
