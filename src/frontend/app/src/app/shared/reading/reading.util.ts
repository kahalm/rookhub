import { type ParsedGame, parseGameVariations } from '../pgn-viewer/pgn-parser';
import type { PgnVariationItem, PgnVariationMap } from '../pgn-viewer/pgn-variations';

export interface ReadingArrow { from: string; to: string; brush?: string }

export interface ReadingMove {
  san: string;
  /** Zugnummer und Seite aus der Stellung davor. */
  number: number;
  white: boolean;
  /** Stellung NACH dem Zug. */
  fen: string;
  from: string;
  to: string;
  /** „e7e8q“, leer bei einem Nullzug. */
  uci: string;
  comment: string;
  arrows: readonly ReadingArrow[];
  /** Varianten, die statt dieses Zugs möglich sind: Stellen in `Reading.lines`. */
  alternatives: readonly number[];
  /** Selbst gespielt und zur Linie dazugelegt (`own-moves.ts`). */
  own?: boolean;
}

/** Eine Linie: Stelle 0 ist die Partie bzw. Hauptlinie, jede weitere eine Variante. */
export interface ReadingLine {
  /** Linie, aus der diese abzweigt; null = Hauptlinie. */
  parent: number | null;
  /** Zug der `parent`-Linie, den sie ersetzt. */
  at: number;
  startFen: string;
  /** Kommentar vor dem ersten Zug. */
  intro: string;
  introArrows: readonly ReadingArrow[];
  moves: readonly ReadingMove[];
  /** Varianten ohne Zug, den sie ersetzen (Hauptlinie ohne Züge). */
  loose: readonly number[];
}

export type DraftMove = Omit<ReadingMove, 'alternatives' | 'comment'> & { alternatives: number[]; comment: string };
export type DraftLine = Omit<ReadingLine, 'moves' | 'loose'> & { moves: DraftMove[]; loose: number[] };

const joined = (a: string, b: string) => (a && b ? a + ' ' + b : a || b);

export function readingMove(san: string, before: string, fen: string, from: string, to: string, arrows: readonly ReadingArrow[]): DraftMove {
  const parts = before.split(' ');
  const uci = from + to + (/=([QRBN])/.exec(san)?.[1].toLowerCase() ?? '');
  return { san, number: parseInt(parts[5], 10) || 1, white: parts[1] !== 'b', fen, from, to, uci, arrows, comment: '', alternatives: [] };
}

const arrowsOf = (shapes: readonly { orig: string; dest?: string; brush?: string }[] | undefined): ReadingArrow[] =>
  (shapes ?? []).filter(s => s.dest).map(s => ({ from: s.orig, to: s.dest!, brush: s.brush }));

/**
 * Partie und Variantenbaum als flache Liste von Linien, jede für sich wie eine kleine Partie. So zeigt die Leseansicht immer nur eine
 * Linie, egal wie tief sie verschachtelt ist. Kein Kommentar geht verloren: eine Klammer nur mit Text gehört zum Zug davor.
 */
export function buildReading(game: Pick<ParsedGame, 'moves' | 'fens' | 'comments' | 'shapes'>, variations: PgnVariationMap): ReadingLine[] {
  const main: DraftLine = { parent: null, at: 0, startFen: game.fens[0], intro: game.comments[-1] ?? '', introArrows: arrowsOf(game.shapes?.[-1]), moves: [], loose: [] };
  const lines: DraftLine[] = [main];
  game.moves.forEach((m, i) => {
    main.moves.push({ ...readingMove(m.san, game.fens[i], game.fens[i + 1], m.from, m.to, arrowsOf(game.shapes?.[i])), comment: game.comments[i] ?? '' });
  });
  for (const key of Object.keys(variations).map(Number).sort((a, b) => a - b)) {
    for (const items of variations[key]) add(items, 0, Math.max(key, 0), game.fens[Math.max(key, 0)]);
  }
  return lines;

  function add(items: readonly PgnVariationItem[], parent: number, at: number, startFen: string): void {
    const target = lines[parent].moves[at];
    if (!items.some(i => i.kind === 'move')) {
      const text = items.map(i => (i.kind === 'comment' ? i.text : '')).filter(Boolean).join(' ');
      if (target) target.comment = joined(target.comment, text); else lines[parent].intro = joined(lines[parent].intro, text);
      return;
    }
    const line: DraftLine = { parent, at, startFen, intro: '', introArrows: [], moves: [], loose: [] };
    const id = lines.push(line) - 1;
    (target ? target.alternatives : lines[parent].loose).push(id);
    let fen = startFen;
    for (const item of items) {
      const last = line.moves[line.moves.length - 1];
      if (item.kind === 'move') {
        line.moves.push(readingMove(item.san, fen, item.fen, item.from, item.to, arrowsOf(item.shapes)));
        fen = item.fen;
      } else if (item.kind === 'comment') {
        if (last) last.comment = joined(last.comment, item.text); else line.intro = joined(line.intro, item.text);
      } else if (last) {
        const before = line.moves[line.moves.length - 2]?.fen ?? startFen;
        for (const sub of item.lines) add(sub, id, line.moves.length - 1, before);
      }
    }
  }
}

/** Eine Partie mit ihrem Originaltext; sind die Varianten unlesbar, bleibt die Hauptlinie. */
export function readingOf(game: ParsedGame, raw: string | undefined): ReadingLine[] {
  let variations: PgnVariationMap = {};
  try { variations = parseGameVariations(raw ?? '', game); } catch { /* Hauptlinie bleibt */ }
  return buildReading(game, variations);
}

/** „3.Bc4“ bzw. „3…Bc5“; ohne `number` steht bei Schwarz nur der Zug. Anzeige über `SanPipe` im Modus `text`. */
export function moveLabel(m: ReadingMove, number = true): string {
  return m.white ? `${m.number}.${m.san}` : number ? `${m.number}…${m.san}` : m.san;
}

/** Die ersten Züge einer Linie, mit „…“, wenn sie weitergeht. */
export function lineStart(line: ReadingLine, count = 4): string {
  return line.moves.slice(0, count).map((m, i) => moveLabel(m, i === 0)).join(' ') + (line.moves.length > count ? ' …' : '');
}

/** Erster Kommentar einer Linie, für die Vorschau. */
export function firstComment(line: ReadingLine): string {
  return line.intro || line.moves[0]?.comment || '';
}

/** Ein Stück Kommentar: Text oder ein Zug, dessen Stellung man sich ansehen kann. */
export interface CommentPart {
  /** Ab hier spricht der Nutzer selbst. */
  own?: boolean;
  text?: string; move?: string; fen?: string; from?: string; to?: string; arrows?: ReadingArrow[]; heading?: boolean;
}
/** Zerlegt einen Kommentar; `ucis` sind die Züge von `startFen` bis ans Ende der Linie, er steht hinter den ersten `after`. */
export type CommentSplitter = (text: string, startFen: string, ucis: string[], after: number) => CommentPart[];

/** Trennt im Text eines Zugs den Kommentar des Kurses vom eigenen. */
const OWN = '\uE000';
export const withOwnComment = (course: string, own: string): string => course + OWN + own;
/** Zerlegt beide für sich; vor dem eigenen steht ein Stück mit `own`. */
export function splitOwnComment(text: string, split: (text: string) => CommentPart[]): CommentPart[] {
  const [course, own] = text.split(OWN);
  return own ? [...(course ? split(course) : []), { own: true, text: course ? '\n' : '' }, ...split(own)] : course ? split(course) : [];
}

/** Alle Züge von der Ausgangsstellung bis ans Ende einer Linie. */
export function ucisTo(lines: readonly ReadingLine[], id: number): string[] {
  const line = lines[id];
  if (!line) return [];
  const before = line.parent === null ? [] : ucisTo(lines, line.parent).slice(0, -(lines[line.parent].moves.length - line.at) || undefined);
  return [...before, ...line.moves.map(m => m.uci)];
}
