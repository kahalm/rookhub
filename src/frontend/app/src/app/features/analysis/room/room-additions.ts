import { AnalysisNode, addMove, createRoot, numberedSan } from '../analysis-tree';
import { flatNodes } from '../line-study.util';
import { NodeShapes, PgnShape, treeWithShapes } from '../analysis-game-pgn';
import type { AnalysisTreeDto } from '../analysis-tree';
import { AnalysisRoomState, nodeAtUciPath, uciPath } from './analysis-room-state';
import type { RoomComment } from './analysis-room.models';

/** Etwas, das im Raum entstanden ist: eine Variante (ab ihrem ersten neuen Zug) oder ein Kommentar zu einem Zug von vorher. */
export interface RoomAddition {
  id: string;
  /** Erste Züge der Variante bzw. der kommentierte Zug; leer = Ausgangsstellung. */
  label: string;
  /** Von wem; `null` = nicht mehr bekannt. */
  by: string | null;
  text: string | null;
  node: AnalysisNode;
  comment: RoomComment | null;
}

const LABEL_MOVES = 6;

/** „5.Nc3 d6 6.Bg5“ — die Variante entlang ihrer Fortsetzung. */
function branchLabel(top: AnalysisNode): string {
  const words = [numberedSan(top)];
  let node = top.children[0];
  for (; node && words.length < LABEL_MOVES; node = node.children[0]) words.push(node.fen.split(' ')[1] === 'b' ? numberedSan(node) : node.san);
  return words.join(' ') + (node ? ' …' : '');
}

/** Wohin das Beenden führt: die Partieseite (`/games/:id`, `/club-games/:id` auch über `/s/…`, `/g/…`, `/cg/…`) bekommt mit `?ply=` die Partiestellung, an der der Raum
 *  zuletzt stand — sonst begänne die Partie wieder vorn. Andere Seiten bleiben wie sie waren. */
export function roomReturnUrl(cameFrom: string, state: AnalysisRoomState): string {
  if (!/^\/((s\/[^/]+\/)?(club-)?games\/\d+|c?g\/)/.test(cameFrom)) return cameFrom;
  const path: AnalysisNode[] = [];
  for (let n: AnalysisNode | null = state.current; n?.parent; n = n.parent) path.unshift(n);
  const line = state.sourceLine;
  const off = path.findIndex((n, i) => line ? line[i] !== n.uci : !!n.addedBy || state.isLocal(n) || n.parent!.children[0] !== n);
  const ply = off < 0 ? path.length : off;
  const url = new URL(cameFrom, 'http://x');
  if (ply) url.searchParams.set('ply', String(ply)); else url.searchParams.delete('ply');
  return url.pathname + url.search + url.hash;
}

export function roomAdditions(state: AnalysisRoomState): RoomAddition[] {
  const added = (n: AnalysisNode) => !!n.addedBy && !state.isLocal(n);
  const name = (id: string | undefined) => state.participants.find(p => p.id === id)?.name || state.comments.find(c => c.by === id && c.name)?.name || null;
  const items: RoomAddition[] = [];
  for (const node of [state.root, ...flatNodes(state.root)]) {
    if (added(node)) {
      if (!node.parent!.addedBy) items.push({ id: 'm:' + uciPath(node).join(' '), label: branchLabel(node), by: name(node.addedBy), text: state.commentsAt(uciPath(node))[0]?.text ?? null, node, comment: null });
      continue;
    }
    if (node.addedBy || state.isLocal(node)) continue;
    for (const c of state.commentsAt(uciPath(node))) {
      if (!c.seed) items.push({ id: 'c:' + c.id, label: node.parent ? numberedSan(node) : '', by: c.name || null, text: c.text, node, comment: c });
    }
  }
  return items;
}

/**
 * Der Baum mit dem Ausgewählten. Mit `sourceLine` (Raum von einer Seite mit eigener Analyse) nur die Partie und die Wege zu den
 * ausgewählten Stellen: alles andere steht dort schon oder wurde inzwischen gelöscht. Sonst der ganze Baum von vorher dazu.
 * Eigene Kommentare stehen ohne Namen.
 */
export function pickedTree(state: AnalysisRoomState, picked: readonly RoomAddition[], sourceLine: readonly string[] | null, shapes: NodeShapes): AnalysisTreeDto {
  const root = createRoot(state.root.fen), keep: Map<AnalysisNode, readonly PgnShape[]> = new Map();
  const at = new Map<AnalysisNode, AnalysisNode>([[state.root, root]]);
  const place = (n: AnalysisNode): AnalysisNode => {
    let copy = at.get(n);
    if (!copy) at.set(n, copy = addMove(place(n.parent!), n));
    return copy;
  };
  const text = (comments: readonly RoomComment[]) =>
    comments.map(c => c.by === state.me || !c.name ? c.text : `${c.name}: ${c.text}`).join(' | ') || undefined;
  const withNotes = (n: AnalysisNode) => {
    const copy = place(n), drawn = shapes.get(n);
    copy.glyph = n.glyph;
    copy.comment = text(state.commentsAt(uciPath(n)));
    if (drawn) keep.set(copy, drawn);
  };

  for (let i = 1; i <= (sourceLine?.length ?? 0); i++) {
    const node = nodeAtUciPath(state.root, sourceLine!.slice(0, i));
    if (!node) break;
    place(node);
  }
  if (!sourceLine) for (const n of [state.root, ...flatNodes(state.root)]) if (!n.addedBy && !state.isLocal(n)) {
    const copy = place(n), drawn = shapes.get(n);
    copy.glyph = n.glyph;
    copy.comment = text(state.commentsAt(uciPath(n)).filter(c => c.seed));
    if (drawn) keep.set(copy, drawn);
  }
  for (const item of picked) {
    if (item.comment) continue;
    for (const n of [item.node, ...flatNodes(item.node)]) if (!state.isLocal(n)) withNotes(n);
  }
  for (const { node, comment } of picked) {
    if (comment) place(node).comment = [place(node).comment, text([comment])].filter(Boolean).join(' | ');
  }
  return treeWithShapes(root, keep);
}
