import type { DrawShape } from 'chessground/draw';
import { formatSanList } from '../chess/puzzle-move.util';

/** Eine Engine-Linie: Bewertung und Zugfolge. */
export interface PresentLine { eval: string; san: string }

export interface PresentArrow { from: string; to: string; color?: string }

/** Eine Aufgabe, deren Lösung das Publikum erst nach „Auflösen“ sieht. */
export interface PresentTask {
  key: string;
  /** Stellung, in der gelöst wird; `null` = sie steht noch nicht (Vorspiel des Gegners). */
  fen: string | null;
  lastMove?: readonly string[];
  /** Zählt auch während der Präsentation (Woodpecker: der Server gäbe sonst immer dieselbe Aufgabe). */
  counted?: boolean;
}

/** Was eine Seite gerade zeigt. Wovon das Publikum etwas sieht, entscheidet {@link buildFrame}. */
export interface PresentView {
  fen: string;
  flipped?: boolean;
  title?: string | null;
  /** Name des letzten Zugs („3...Nf6“). */
  move?: string | null;
  lastMove?: readonly string[];
  /** Gezeichnete und zum Zug gespeicherte Pfeile; `from` = `to` ist ein Kreis. */
  arrows?: readonly PresentArrow[];
  engineArrows?: readonly PresentArrow[];
  /** Züge bis zur gezeigten Stellung, nie weiter: das Publikum soll nicht sehen, was noch kommt. */
  moves?: string;
  comment?: string | null;
  evaluation?: string | null;
  /** Linien der Engine zur gezeigten Stellung, die beste zuerst. */
  lines?: readonly { evalText: string; san: string }[];
  depth?: number;
  task?: PresentTask | null;
}

/** Eine Seite mit Brett, die sich präsentieren lässt; `null` = gerade nichts zu zeigen, das Publikum behält das letzte Bild. */
export interface HasPresentation { presentView(): PresentView | null }

/** Schalter „Publikum sieht“. */
export interface PresentShow { title: boolean; arrows: boolean; moves: boolean; comment: boolean; engine: boolean; lines: boolean }
export const PRESENT_SHOW_DEFAULT: PresentShow = { title: true, arrows: true, moves: false, comment: false, engine: false, lines: false };

/** Das Bild fürs Publikum, Feld für Feld wie `PresentationFrame` der API. */
export interface PresentFrame {
  fen: string;
  flipped: boolean;
  title?: string;
  caption?: string;
  lastMove?: string;
  arrows?: PresentArrow[];
  notation?: string;
  comment?: string;
  eval?: string;
  lines?: PresentLine[];
  depth?: number;
}

const cut = (text: string | null | undefined, max: number) => text?.trim().slice(0, max).trim() || undefined;
const square = (s: string) => /^[a-h][1-8]$/.test(s);

/** `released` = Aufgabe, die aufgelöst ist; `toMove` = Text „Weiß/Schwarz am Zug“ für eine verdeckte Aufgabe. */
export function buildFrame(view: PresentView, show: PresentShow, released: string | null, toMove: (white: boolean) => string): PresentFrame | null {
  const flipped = !!view.flipped, task = view.task;
  if (task && task.key !== released) {
    if (!task.fen) return null;
    return prune({ fen: task.fen, flipped, lastMove: uci(task.lastMove), caption: show.title ? toMove(task.fen.split(' ')[1] !== 'b') : undefined });
  }
  const arrows = [...show.arrows ? view.arrows ?? [] : [], ...show.engine ? view.engineArrows ?? [] : []].filter(a => square(a.from) && square(a.to));
  const lines = show.lines ? (view.lines ?? []).slice(0, 5).map(l => ({ eval: l.evalText.slice(0, 20), san: l.san.slice(0, 300) })) : [];
  return prune({
    fen: view.fen, flipped, lastMove: uci(view.lastMove),
    title: show.title ? cut(view.title, 200) : undefined,
    caption: show.title ? cut(view.move, 80) : undefined,
    arrows: arrows.length ? arrows.slice(0, 40).map(a => ({ from: a.from, to: a.to, color: a.color?.slice(0, 16) })) : undefined,
    notation: show.moves ? cut(view.moves, 8000) : undefined,
    // Marker wie [%cal …] und [%clk …] sind für Programme, nicht fürs Publikum.
    comment: show.comment ? cut(view.comment?.replace(/\[%[^\]]*\]/g, ''), 4000) : undefined,
    eval: show.engine ? cut(view.evaluation, 20) : undefined,
    lines: lines.length ? lines : undefined,
    depth: lines.length && view.depth ? view.depth : undefined,
  });
}

function uci(move: readonly string[] | undefined): string | undefined {
  return move?.length === 2 && move.every(square) ? move.join('') : undefined;
}

function prune(frame: PresentFrame): PresentFrame {
  return Object.fromEntries(Object.entries(frame).filter(([, v]) => v !== undefined)) as unknown as PresentFrame;
}

export function shapeArrows(shapes: readonly DrawShape[]): PresentArrow[] {
  return shapes.map(s => ({ from: s.orig, to: s.dest ?? s.orig, color: s.brush }));
}

/** „1. e4 e5 2. Nf3“ ab der Ausgangsstellung `fen`. */
export function movesText(fen: string, sans: readonly string[]): string {
  const [, turn, , , , number] = fen.split(' ');
  return formatSanList([...sans], turn !== 'b', Number(number) || 1);
}
