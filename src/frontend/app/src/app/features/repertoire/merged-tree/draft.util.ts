import type { TrainColor } from '../../../shared/repertoire/repertoire-color.util';
import { movesParam } from './merged-tree.util';

/** Der Entwurf: Züge am Ende des Zugpfads, die noch in keinem gewählten Repertoire stehen. */
export interface Draft {
  /** So viele Halbzüge des Pfads sind bekannt. */
  knownUntil: number;
  newMoves: readonly string[];
  /** Der Pfad endet mit einem Gegnerzug: die eigene Antwort fehlt noch. */
  replyMissing: boolean;
  /** Ganzer Zugpfad ab der Grundstellung, so wie ihn `POST …/own-lines` erwartet. */
  moves: readonly string[];
}

export function draftOf(path: readonly string[], knownUntil: number, color: TrainColor): Draft | null {
  if (knownUntil >= path.length) return null;
  const lastIsWhite = (path.length - 1) % 2 === 0;
  return { knownUntil, newMoves: path.slice(knownUntil), replyMissing: lastIsWhite !== (color === 'w'), moves: path };
}

/** Merker „dieser letzte Zug war neu“. Je Farbe: was für Weiß fehlt, kann für Schwarz bekannt sein. */
export function draftKey(color: TrainColor, path: readonly string[]): string { return `${color}|${movesParam(path)}`; }

/** Halbzüge des Pfads vor dem ersten neuen Zug. */
export function knownLength(path: readonly string[], unknown: ReadonlySet<string>, color: TrainColor): number {
  const first = path.findIndex((_, i) => unknown.has(draftKey(color, path.slice(0, i + 1))));
  return first < 0 ? path.length : first;
}
