import { CalcTree, deserializeTree } from '../courses/calc/calc-tree.util';

/**
 * Kalkulationen und ihre Ausgangsstellung: wird ein Diagramm berichtigt, passt ein vorhandener Baum nicht mehr aufs Brett. Verglichen
 * werden Figuren, Zugrecht, Rochade und en passant (wie der Server, `EbookCalcTreeMerge`), nicht die Zugzähler.
 */

/** Ausgangsstellung eines gespeicherten Baums (steht im JSON vor den Knoten). */
export function startFenOf(json: string | null | undefined): string | null {
  return /"startFen":"([^"\\]*)"/.exec(json ?? '')?.[1] ?? null;
}

export function samePosition(a: string, b: string): boolean {
  const key = (fen: string) => fen.trim().split(/\s+/).slice(0, 4).join(' ');
  return key(a) === key(b);
}

/** Gehören beide Bäume zu verschiedenen Stellungen? Unlesbares gilt als „nicht bekannt“, also nein. */
export function differentPosition(a: string | null | undefined, b: string | null | undefined): boolean {
  const [x, y] = [startFenOf(a), startFenOf(b)];
  return x !== null && y !== null && !samePosition(x, y);
}

/** Der Baum, wenn er zur Stellung passt; andere Zugzähler stören nicht. */
export function readCalcTree(json: string | null | undefined, fen: string): CalcTree | null {
  const start = startFenOf(json);
  if (!json || start === null || !samePosition(start, fen)) return null;
  const tree = deserializeTree(json, start);
  return tree && { ...tree, startFen: fen };
}

/** Die Bäume mit Zügen, die zu einer anderen Stellung gehören, jeder einmal. */
export function earlierTrees(stored: readonly (string | null)[], fen: string): CalcTree[] {
  return [...new Set(stored)].flatMap(json => {
    const start = startFenOf(json);
    const tree = start !== null && !samePosition(start, fen) ? deserializeTree(json, start) : null;
    return tree && tree.nodes.length > 1 ? [tree] : [];
  });
}
