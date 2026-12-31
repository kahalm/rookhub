import { AnalysisNode, moveNumberOf, numberedSan } from '../analysis/analysis-tree';
import { PgnVariationItem, PgnVariationMap, PgnVariationMove } from '../../shared/pgn-viewer/pgn-variations';
import { LiveMove } from './live-engine-session';

/** Eine Variante zum Zeigen auf dem Brett: Partiezug, an dem sie abzweigt (-1 = Ausgangsstellung), die Züge und wie viele stehen. */
export interface OwnAnalysisLine { index: number; fen: string; moves: LiveMove[]; at: number; }

/** Die gespeicherte eigene Analyse einer Partie, wie die Zugliste der Partieseite sie zeigt (Schlüssel = Zugindex). */
export interface OwnAnalysisView {
  variations: PgnVariationMap;
  /** Kommentare der Partie; wo die Analyse einen eigenen hat, gilt der. */
  comments: Record<number, string>;
  /** Eigenes Zug-Symbol und Stellungsbewertung an den Partiezügen („!", „?! ±"). */
  notes: Record<number, string>;
  lineOf(move: PgnVariationMove): OwnAnalysisLine | null;
  /** Dasselbe zu einem Knoten des Baums; `null` für Partiezüge. */
  lineTo(node: AnalysisNode): OwnAnalysisLine | null;
  /** Der Zug der Zugliste zu einem Zug auf dem Brett. */
  itemOf(move: LiveMove | undefined): PgnVariationMove | null;
}

export interface OwnAnalysisOptions {
  /** Bewertungen und Urteile der Engine an den eigenen Zügen zeigen. */
  evals?: boolean;
  /** Züge fürs Brett je Knoten. Über mehrere Aufrufe weitergereicht, passt ein Zug auf dem Brett auch nach einem Neuaufbau zur Liste. */
  live?: WeakMap<AnalysisNode, LiveMove>;
}

const text = (comment: string | undefined) => (comment ?? '').replace(/\[%[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim();
const note = (n: AnalysisNode) => [n.glyph, n.evaluation].filter(Boolean).join(' ');

/**
 * Baum der Analyse gegen die gespielten Züge halten: was nicht gespielt wurde, ist eine Variante zum Partiezug — auch wenn sie in
 * der Analyse zur Hauptvariante gemacht wurde. Über das Partieende hinaus angehängte Züge stehen unter dem letzten Zug.
 */
export function ownAnalysisView(root: AnalysisNode, gameUcis: readonly string[], gameComments: Readonly<Record<number, string>>,
  { evals = false, live = new WeakMap() }: OwnAnalysisOptions = {}): OwnAnalysisView {
  const variations: PgnVariationMap = {}, comments: Record<number, string> = { ...gameComments }, notes: Record<number, string> = {};
  const lines = new Map<PgnVariationMove, { index: number; top: AnalysisNode; node: AnalysisNode }>();
  const items = new Map<LiveMove, PgnVariationMove>(), byNode = new Map<AnalysisNode, PgnVariationMove>();

  const liveOf = (n: AnalysisNode): LiveMove => {
    let m = live.get(n);
    if (!m) live.set(n, m = { san: n.san, uci: n.uci, fen: n.fen, from: n.uci.slice(0, 2), to: n.uci.slice(2, 4) });
    return m;
  };
  const itemsFrom = (start: AnalysisNode, top: AnalysisNode, index: number): PgnVariationItem[] => {
    const out: PgnVariationItem[] = [];
    let needNumber = true;
    for (let n: AnalysisNode | undefined = start; n; n = n.children[0]) {
      const m = liveOf(n), label = needNumber || moveNumberOf(n.parent!.fen).white ? numberedSan(n) : n.san;
      const item: PgnVariationMove = { kind: 'move', san: n.san, label: label + (n.glyph ?? '') + (n.evaluation ? ` ${n.evaluation}` : ''), fen: n.fen, from: m.from, to: m.to };
      lines.set(item, { index, top, node: n });
      items.set(m, item);
      byNode.set(n, item);
      if (evals && n.evalText) item.evalText = n.evalText;
      if (evals && n.verdict) item.mark = { symbol: n.verdict.symbol, color: n.verdict.color };
      out.push(item);
      needNumber = false;
      const comment = text(n.comment);
      if (comment) { out.push({ kind: 'comment', text: comment }); needNumber = true; }
      const alternatives = n === start ? [] : n.parent!.children.slice(1);
      if (alternatives.length) { out.push({ kind: 'variations', lines: alternatives.map(a => itemsFrom(a, top, index)) }); needNumber = true; }
    }
    return out;
  };
  const add = (key: number, index: number, tops: AnalysisNode[]) => {
    if (tops.length) variations[key] = [...(variations[key] ?? []), ...tops.map(t => itemsFrom(t, t, index))];
  };

  const intro = text(root.comment);
  if (intro) comments[-1] = intro;
  let node: AnalysisNode | undefined = root;
  for (let i = 0; node; i++) {
    const played: AnalysisNode | undefined = i < gameUcis.length ? node.children.find(c => c.uci === gameUcis[i]) : undefined;
    // Ohne den Partiezug (Partieende oder in der Analyse gelöscht) hängt der Rest am letzten bekannten Zug.
    add(played ? i : i - 1, i - 1, node.children.filter(c => c !== played));
    if (played) {
      const comment = text(played.comment);
      if (comment) comments[i] = comment;
      if (note(played)) notes[i] = note(played);
    }
    node = played;
  }

  const lineOf = (item: PgnVariationMove | undefined): OwnAnalysisLine | null => {
    const l = item && lines.get(item);
    if (!l) return null;
    const path: AnalysisNode[] = [];
    for (let n = l.node; ; n = n.parent!) { path.unshift(n); if (n === l.top) break; }
    const at = path.length;
    for (let n = l.node.children[0]; n; n = n.children[0]) path.push(n);
    return { index: l.index, fen: l.top.parent!.fen, moves: path.map(liveOf), at };
  };

  return {
    variations, comments, notes, lineOf,
    lineTo: node => lineOf(byNode.get(node)),
    itemOf: move => (move && items.get(move)) ?? null,
  };
}
