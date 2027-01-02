import { AnalysisNode, addMove, createRoot, mainline, mainlineAt, numberedSan, parsePgnTree, pathTo } from '../../analysis/analysis-tree';
import { treeToPgn } from '../../analysis/analysis-game-pgn';
import { joinTitleParts, titleHintQuery } from '../../analysis/analysis-title.util';
import { ParsedGame } from '../../../shared/pgn-viewer/pgn-parser';
import { pgnHeaderText } from '../../../shared/pgn-viewer/pgn-header.util';
import { repertoireDownloadPgn } from '../../../shared/pgn-export.util';
import { parsedGameToPgn } from '../repertoire-line-pgn.util';
import { canonSan } from '../repertoire-tree-arrows.util';

/**
 * „Teilen“ in den Repertoire-Ansichten (Wunsch 05.12.2026) — rein, ohne Angular. Jede Ansicht (Linie ansehen, Baum,
 * Trainer) beschreibt mit einem {@link RepertoireShareTarget}, was gerade zu sehen ist: den Zugbaum (Linie samt Varianten
 * und Kommentaren bzw. alle Linien durch die Stellung) und die Stelle, an der man steht. Daraus werden der Analyseraum,
 * der Link und das PGN gebaut.
 */
export interface RepertoireShareTarget {
  repertoireId: number;
  repertoireName: string | null;
  /** Name der Linie („Linienname/Eröffnung“) bzw. im Baum leer. */
  lineName: string | null;
  root: AnalysisNode;
  current: AnalysisNode;
  /** Brett aus Sicht von Schwarz (Schwarz-Kapitel). */
  flipped: boolean;
  /**
   * Darf einen öffentlichen Nur-Ansehen-Link (`/l/…`) anlegen? Nur der Besitzer (Server `SharedLineService`). `false` →
   * Analysebrett-Link; `undefined` (Trainer weiß es nicht) → versuchen, bei 404 Analysebrett-Link.
   */
  canPublish?: boolean;
  /** Mehrere Linien (Baum): als Kapitel teilen — je Linie eine Partie, mit Linienwahl im Betrachter. */
  chapterPgn?: string | null;
  /** So viele der passenden Linien stehen nicht (ganz) im Baum {@link root}: er ist auf die Größe eines Raums begrenzt. */
  missingLines?: number;
}

/** Höchstzahl Knoten für einen Raum (Server `RoomTree.MaxNodes` = 3000, etwas Luft für eigene Züge im Raum). */
export const SHARE_MAX_NODES = 2500;

/** Name einer Linie: Linienname (White-Header, Chessable), sonst Eröffnung/ECO, sonst Kapitel (Black-Header). */
export function shareLineName(headers: Record<string, string> | null | undefined): string | null {
  const h = headers ?? {};
  return pgnHeaderText(h['White']) || pgnHeaderText(h['Opening']) || pgnHeaderText(h['ECO']) || pgnHeaderText(h['Black']) || null;
}

/** Kommentartext ohne Marker (`[%cal]`, `[%alt]` …) — die Pfeile trägt der Baum schon aus dem PGN. */
function plainComment(c: string | undefined): string {
  return (c ?? '').replace(/\[%[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim();
}

function appendComment(node: AnalysisNode, text: string): void {
  if (!text) return;
  if (plainComment(node.comment).includes(text)) return;
  node.comment = node.comment ? `${node.comment} ${text}` : text;
}

/**
 * Eine Linie als Baum: Original-PGN (Varianten bleiben), Kommentare der Hauptlinie zusätzlich aus der gelesenen
 * Linie, soweit der Baum sie nicht schon hat. Ohne lesbaren Originaltext aus der gelesenen Linie selbst (nur Hauptlinie).
 */
export function lineTree(game: ParsedGame, raw: string | null | undefined): AnalysisNode | null {
  const parsed = (raw && parsePgnTree(repertoireDownloadPgn(raw))) || parsePgnTree(parsedGameToPgn(game));
  if (!parsed) return null;
  const root = parsed.root;
  const line = mainline(root);
  const comments = game.comments ?? {};
  appendComment(root, plainComment(comments[-1]));
  for (let i = 0; i < line.length && i < game.moves.length; i++) {
    if (line[i].san !== game.moves[i].san) break;   // anderer Text als die gelesene Linie: Kommentare nicht verschieben
    appendComment(line[i], plainComment(comments[i]));
  }
  return root;
}

/** Ziel „eine Linie, Stand nach `ply` Halbzügen (0 = Ausgangsstellung)“. */
export function lineShareTarget(args: {
  repertoireId: number; repertoireName: string | null; game: ParsedGame; raw?: string | null; ply: number;
  flipped: boolean; canPublish?: boolean;
}): RepertoireShareTarget | null {
  const root = lineTree(args.game, args.raw);
  if (!root) return null;
  return {
    repertoireId: args.repertoireId, repertoireName: args.repertoireName, lineName: shareLineName(args.game.headers),
    root, current: mainlineAt(root, Math.max(0, args.ply)), flipped: args.flipped, canPublish: args.canPublish,
  };
}

/** Die ersten vier FEN-Felder (Halbzug-/Zugzähler zählen nicht). */
function fenKey(fen: string): string {
  return fen.split(' ').slice(0, 4).join(' ');
}

/** `src` (samt Kommentaren) in `into` einhängen; vorhandene Züge werden geteilt. Zählt neue Knoten in `budget`.
 *  → ob alles hineinpasste. */
function mergeTree(into: AnalysisNode, src: AnalysisNode, budget: { left: number }): boolean {
  let whole = true;
  const stack: [AnalysisNode, AnalysisNode][] = [[into, src]];
  while (stack.length) {
    const [to, from] = stack.pop()!;
    if (from.comment) appendComment(to, from.comment);
    for (const child of from.children) {
      const had = to.children.some(c => c.uci === child.uci);
      if (!had && budget.left <= 0) { whole = false; continue; }
      const node = addMove(to, child);
      if (!had) budget.left--;
      stack.push([node, child]);
    }
  }
  return whole;
}

/**
 * Baum-Ansicht: alle Linien, die den Weg `sans` (SAN ab der Ausgangsstellung) gehen, zu EINEM Baum zusammengeführt —
 * mit Varianten und Kommentaren; die Stelle ist das Ende des Wegs. Höchstens {@link SHARE_MAX_NODES} Knoten (große
 * Repertoires an der Wurzel); Linien aus einer anderen Ausgangsstellung fallen weg. `gameIndices` nennt ALLE passenden
 * Linien, `missing`, wie viele davon nicht (ganz) in den Baum passten. `null` = keine passende Linie.
 */
export function positionTree(games: readonly ParsedGame[], raws: readonly (string | undefined)[], sans: readonly string[],
  maxNodes = SHARE_MAX_NODES): { root: AnalysisNode; current: AnalysisNode; gameIndices: number[]; missing: number } | null {
  let root: AnalysisNode | null = null;
  const budget = { left: maxNodes };
  const gameIndices: number[] = [];
  let missing = 0;
  for (let i = 0; i < games.length; i++) {
    const g = games[i];
    if (g.moves.length < sans.length || sans.some((s, k) => canonSan(g.moves[k].san) !== canonSan(s))) continue;
    if (root && budget.left <= 0) {   // Baum voll: den Baum der Linie nicht mehr rechnen, der Zugvergleich genügt
      if (fenKey(root.fen) !== fenKey(g.fens[0])) continue;
      gameIndices.push(i);
      missing++;
      continue;
    }
    const tree = lineTree(g, raws[i]);
    if (!tree) continue;
    if (!root) root = createRoot(tree.fen);
    else if (fenKey(root.fen) !== fenKey(tree.fen)) continue;
    if (!mergeTree(root, tree, budget)) missing++;
    gameIndices.push(i);
  }
  if (!root) return null;
  let current = root;
  for (const san of sans) {
    const next = current.children.find(c => canonSan(c.san) === canonSan(san));
    if (!next) break;
    current = next;
  }
  return { root, current, gameIndices, missing };
}

/** „12.Nf3“ der Stelle, an der man steht (Ausgangsstellung: nichts). */
export function shareMoveText(current: AnalysisNode): string | null {
  return current.parent ? numberedSan(current) : null;
}

/** Namensvorschlag „Repertoire · Linie · Zug“ (gekürzt auf 120 Zeichen wie der Raumname). */
export function shareTitle(t: Pick<RepertoireShareTarget, 'repertoireName' | 'lineName' | 'current'>): string | null {
  const title = joinTitleParts(t.repertoireName, t.lineName, shareMoveText(t.current));
  return title ? title.slice(0, 120) : null;
}

/** PGN des geteilten Baums: Event = Repertoire · Linie, Varianten und Kommentare bleiben. */
export function sharePgn(t: Pick<RepertoireShareTarget, 'repertoireName' | 'lineName' | 'root'>): string {
  return treeToPgn(t.root, {
    white: '', black: '', result: '*', date: '', round: '', site: 'RookHub',
    event: joinTitleParts(t.repertoireName, t.lineName) ?? '',
  });
}

/**
 * Analysebrett-Link (öffentlich, ohne Konto): Ausgangsstellung + Züge bis zur Stelle, Brett aus Sicht der Seite,
 * Titel wie im Trainer (Repertoire, darunter die Linie) — derselbe Aufbau wie „Im Analysebrett öffnen“.
 */
export function analysisShareUrl(origin: string, t: Pick<RepertoireShareTarget, 'repertoireName' | 'lineName' | 'root' | 'current' | 'flipped'>): string {
  const q = new URLSearchParams({ fen: t.root.fen });
  const moves = pathTo(t.current).map(n => n.uci);
  if (moves.length) q.set('moves', moves.join(' '));
  if (t.flipped) q.set('orientation', 'black');
  const title = t.repertoireName?.trim()
    ? titleHintQuery(t.repertoireName, joinTitleParts(t.lineName, shareMoveText(t.current)))
    : titleHintQuery(t.lineName, shareMoveText(t.current));
  for (const [k, v] of Object.entries(title)) q.set(k, v);
  return `${origin}/analysis?${q.toString()}`;
}

/**
 * Ziel der Baum-Ansicht: alle Linien durch die Stellung (Weg `sans`) als ein Baum; mehrere Linien zusätzlich als Kapitel
 * für den Nur-Ansehen-Link (je Linie eine Partie, Linienwahl im Betrachter). Eine einzige Linie trägt ihren Namen.
 */
export function treeShareTarget(args: {
  repertoireId: number; repertoireName: string | null; games: readonly ParsedGame[]; raws: readonly (string | undefined)[];
  sans: readonly string[]; flipped: boolean; canPublish?: boolean; maxNodes?: number;
}): RepertoireShareTarget | null {
  const res = positionTree(args.games, args.raws, args.sans, args.maxNodes);
  if (!res) return null;
  const lines = res.gameIndices.map(i => args.games[i]);
  const chapterPgn = lines.length > 1
    ? lines.map(g => parsedGameToPgn(g, { title: shareLineName(g.headers) ?? undefined }).trim()).join('\n\n') + '\n'
    : null;
  return {
    repertoireId: args.repertoireId, repertoireName: args.repertoireName,
    lineName: lines.length === 1 ? shareLineName(lines[0].headers) : null,
    root: res.root, current: res.current, flipped: args.flipped, canPublish: args.canPublish, chapterPgn,
    missingLines: res.missing,
  };
}
