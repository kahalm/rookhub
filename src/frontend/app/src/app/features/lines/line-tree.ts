import { OwnMoves, OwnNote, pathKey, placeOf } from '../../shared/reading/own-moves';
import type { ReadingLine } from '../../shared/reading/reading.util';
import { AnalysisNode, addMove, createRoot, playSan } from '../analysis/analysis-tree';

/** Der Zugbaum einer Linie samt Varianten, ohne deren Kommentare. */
export function treeOf(lines: readonly ReadingLine[]): AnalysisNode {
  const root = createRoot(lines[0].startFen), nodes = new Map<string, AnalysisNode>([['0:-1', root]]);
  const nodeAt = (line: number, index: number): AnalysisNode => {
    const l = lines[line];
    return index < 0 && l.parent !== null ? nodeAt(l.parent, l.at - 1) : nodes.get(`${line}:${index}`) ?? root;
  };
  lines.forEach((l, line) => l.moves.forEach((m, index) => {
    if (m.uci) nodes.set(`${line}:${index}`, addMove(nodeAt(line, index - 1), { san: m.san, uci: m.uci, fen: m.fen }));
  }));
  return root;
}

/** Der Knoten zu einer Zugfolge; mit `create` werden fehlende Züge gespielt. */
export function nodeOf(root: AnalysisNode, path: readonly string[], create = false): AnalysisNode | null {
  let node: AnalysisNode | null = root;
  for (const san of path) node = node && (node.children.find(c => c.san === san) ?? (create ? playSan(node, san) : null));
  return node;
}

/** Was im Baum über die Linie hinausgeht: eigene Zugfolgen und Notizen. */
export function ownOf(root: AnalysisNode, base: readonly ReadingLine[]): OwnMoves {
  const paths: string[][] = [], notes = new Map<string, OwnNote>();
  const walk = (node: AnalysisNode, path: string[]) => {
    if (node.glyph || node.evaluation || node.comment) notes.set(pathKey(path), { sign: node.glyph, evaluation: node.evaluation, comment: node.comment });
    if (!node.children.length && path.length && !placeOf(base, path)) paths.push(path);
    for (const c of node.children) walk(c, [...path, c.san]);
  };
  walk(root, []);
  return { paths, notes };
}
