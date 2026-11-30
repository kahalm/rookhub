import { Chess } from 'chess.js';
import { Key } from 'chessground/types';
import { replayIllegalFen } from './illegal-board.util';
import { applyUci, tryLoadFen } from './puzzle-move.util';
import { buildCommentSegments, CommentSegment } from './comment-variation.util';
import { splitCourseText } from '../../shared/course-text';
import type { MoveComments } from './book-comment.util';

/**
 * Durchklick-Regeln einer Linie (Brett nach `index` Halbzügen, Kommentar-Segmente), geteilt von den
 * Solvern (`BasePuzzleSolver.reviewGoToCore`, `BookPuzzleComponent.reviewGoTo`) und der Kurs-Durchsicht
 * (`CourseBrowseComponent.goTo`) — vorher dort jeweils ausgeschrieben (Codereview F3-014): eine
 * Regel-Änderung am Solver erreichte die Durchsicht nicht.
 */

/** Brett-Stand nach `index` gespielten Halbzügen einer Linie ab ihrer FEN. */
export interface LineStep {
  /** Auf [0, ucis.length] geklemmter Index. */
  index: number;
  /** Anzeige-FEN (bei illegaler Diagramm-FEN die per Koordinaten nachgespielte). */
  fen: string;
  /** Zuletzt gespielter Zug fürs Highlight; undefined bei Index 0. */
  lastMove?: [Key, Key];
  turnColor: 'white' | 'black';
  isCheck: boolean;
  /** chess.js-Stellung nach den Zügen; `null`, wenn chess.js die FEN verwirft (Chessable-Muster-/Info-
   *  Diagramm ohne König o. Ä.) — dann ist die Stellung rein per Koordinaten nachgespielt, ohne Schach. */
  chess: Chess | null;
}

/**
 * Stellung nach den ersten `index` UCI-Zügen ab `fen`. Legale FEN: über chess.js (ein unspielbarer Zug
 * wirft wie bisher). Von chess.js abgelehnte FEN: {@link replayIllegalFen} (wie im Buch-Solver,
 * `renderStaticInfo`).
 */
export function lineStepAt(fen: string, ucis: readonly string[], index: number): LineStep {
  index = Math.max(0, Math.min(index, ucis.length));
  const chess = tryLoadFen(fen);
  if (!chess) {
    const replay = replayIllegalFen(fen, [...ucis], index);
    return {
      index,
      fen: replay.fen,
      lastMove: replay.lastMove as [Key, Key] | undefined,
      turnColor: replay.whiteToMove ? 'white' : 'black',
      isCheck: false,
      chess: null,
    };
  }
  let last: [Key, Key] | undefined;
  for (let i = 0; i < index; i++) {
    applyUci(chess, ucis[i]);
    last = [ucis[i].substring(0, 2) as Key, ucis[i].substring(2, 4) as Key];
  }
  return {
    index,
    fen: chess.fen(),
    lastMove: last,
    turnColor: chess.turn() === 'w' ? 'white' : 'black',
    isCheck: chess.isCheck(),
    chess,
  };
}

/** Wie {@link CommentBlockCache.get} die Kommentare auflöst. */
export interface CommentBlockOptions {
  /** Spoilerschutz beim Lösen: nur so viele Halbzüge der Linie (die bisher gespielten) dienen als Anker — ein
   *  Kommentar-Zug, der sich nur hinter einem noch nicht gespielten Lösungszug verankern ließe, bleibt Text.
   *  `undefined` = ganze Linie (Durchsicht, Kurs-Durchsicht, nach dem Lösen). */
  played?: number;
  /** Absatz, der an der Start-FEN steht (Einleitung vor dem ersten Lösungszug): seine Züge der nicht ziehenden Seite
   *  gelten zuerst als Drohung (`buildCommentSegments`, `atStart`). */
  startComment?: string | null;
  /** Kommentare der Linie je Halbzug (-1 = Einleitung): daraus der ORT jedes Absatzes ({@link commentAnchor}) — Züge
   *  ohne Zugnummer gelten dann nur an dieser Stellung (`buildCommentSegments`, `anchor`). */
  moveComments?: MoveComments;
}

/**
 * Ort eines angezeigten Kommentar-Absatzes in der Linie: Anzahl Halbzüge, nach denen er steht (Kommentar zum Halbzug
 * k → k + 1, Einleitung „-1“ → 0). Gesucht über den Text, weil die Anzeige ihn auch für spätere Züge stehen lässt
 * (`latestCommentUpTo`) und die Kurs-Durchsicht ihn in Zeilen zerlegt. Nur eindeutig: steht derselbe Text an
 * mehreren Stellen (oder nirgends), `undefined` — dann sucht der Parser wie bisher.
 */
export function commentAnchor(moveComments: MoveComments, line: string): number | undefined {
  const t = line.trim();
  if (!moveComments || !t) return undefined;
  let found: number | undefined;
  for (const [key, value] of Object.entries(moveComments)) {
    if (!value || !value.includes(t)) continue;
    const ply = parseInt(key, 10);
    if (Number.isNaN(ply)) continue;
    if (found !== undefined && found !== ply + 1) return undefined;
    found = ply + 1;
  }
  return found;
}

/**
 * Kommentar-Absätze in klickbare Segmente zerlegt (Text + spielbare Zug-Chips), gecacht je Linie +
 * Kommentar-Inhalt + Optionen — die Auflösung hängt nur von Linien-FEN/-Zügen (bzw. deren gespielter Länge) ab,
 * nicht vom Ply. Ohne FEN bleibt jeder Absatz reiner Text.
 */
export class CommentBlockCache {
  private key = '';
  private blocks: CommentSegment[][] = [];

  /** `ucis` wird nur gelesen, wenn neu aufgelöst werden muss. */
  get(lineId: number, lines: string[], fen: string, ucis: () => string[], opts: CommentBlockOptions = {}): CommentSegment[][] {
    // Trenner, der in keinem Kommentar vorkommt — sonst ergäben ["ab", "c"] und ["a", "bc"] denselben Schlüssel.
    const start = opts.startComment?.trim() || null;
    // Die Einleitung ohne Eintrag in `moveComments` steht trotzdem an der Start-FEN.
    const anchors = lines.map(line => commentAnchor(opts.moveComments, line) ?? (start !== null && line.trim() === start ? 0 : undefined));
    const key = lineId + '|' + (opts.played ?? '*') + '|' + (start ?? '') + '|' + anchors.join(',') + '\u0002' + lines.join('\u0001');
    if (key !== this.key) {
      let moves: string[] | null = null;
      this.blocks = [];
      lines.forEach((line, i) => {
        const atStart = start !== null && line.trim() === start;
        const anchor = anchors[i];
        for (const piece of splitGluedHeadings(line)) {
          if (piece.heading) this.blocks.push([{ text: piece.text, heading: true }]);
          else this.blocks.push(fen ? buildCommentSegments(piece.text, fen, moves ??= ucis(), { atStart, played: opts.played, anchor }) : [{ text: piece.text }]);
        }
      });
      this.key = key;
    }
    return this.blocks;
  }
}

/**
 * UI-Sweep v1 (v1-rk-course-comment-ueberschrift-angeklebt): Chessable-Zwischenüberschriften kamen beim Import ohne
 * Trenner an den Satz danach („…ein bestimmtes Feld lockenDen gegnerischen König …"). Dieselbe Erkennung wie in KidHub
 * (`shared/course-text`). Nur Kommentare OHNE eigene Umbrüche werden zerlegt — so wird eine Überschrift nur dort
 * erkannt, wo ein Umbruch eingefügt wurde, nie eine vorhandene kurze Zeile (etwa eine Zugfolge) fett gesetzt.
 */
export function splitGluedHeadings(comment: string): { text: string; heading: boolean }[] {
  if (comment.includes('\n')) return [{ text: comment, heading: false }];
  const blocks = splitCourseText(comment);
  if (blocks.length === 0) return [{ text: comment, heading: false }];
  return blocks.map(b => ({ text: b.text, heading: b.kind === 'h' }));
}
