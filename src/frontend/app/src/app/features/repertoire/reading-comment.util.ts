import type { ParsedGame } from '../../shared/pgn-viewer/pgn-parser';
import { CommentPart, CommentSplitter, splitOwnComment, withOwnComment } from '../../shared/reading/reading.util';
import { isWrittenLine } from '../../shared/own-line-tag';
import { plyComment } from './repertoire-trainer-line-view.util';
import { buildCommentSegments } from '../puzzles/comment-variation.util';

const MOVE = '(?:\\d+\\s?\\.(?:\\s?\\.\\.)?\\s?|\\d+\\s?…\\s?)?(?:O-O(?:-O)?|[KQRBN]?[a-h]?[1-8]?x?[a-h][1-8](?:=[QRBN])?)[+#]?[!?]{0,2}';
/** So geht ein Satz weiter: Kleinbuchstabe, aber kein Bauernzug („e5“, „exd5“) und kein Aufzählungspunkt „a)“. */
const GOES_ON = '(?=\\p{Ll}(?![1-8)]|x[a-h][1-8]))';
const MOVE_ALONE = new RegExp(`(?<=[^\\s.!?:;])[ \\t]*\\n[ \\t]*(${MOVE})[ \\t]*\\n[ \\t]*${GOES_ON}`, 'gu');
const MOVE_AT_END = new RegExp(`(?<=[^\\s.!?:;][ \\t]+)(${MOVE})[ \\t]*\\n[ \\t]*${GOES_ON}`, 'gu');

/** Einzelne Umbrüche der Quelle um einen Zug mitten im Satz („dass er⏎2.d4⏎spielen kann“) sind keine Absätze. */
function joinMoves(text: string): string { return text.replace(MOVE_ALONE, ' $1 ').replace(MOVE_AT_END, '$1 '); }

/** Züge im Kommentar antippbar machen; ohne Zugnummer nur, wenn sie an seiner Stelle gehen („der e5 deckt“ ist kein Zug). */
export const splitLineComment: CommentSplitter = (text, startFen, ucis, after) => buildCommentSegments(joinMoves(text), startFen, ucis, { anchor: after });

/** Zerlegte Kommentare der Linien; dieselbe Stelle liefert dieselben Stücke, damit der angetippte Zug wiederzuerkennen ist. */
export class LineComments {
  private readonly cache = new WeakMap<ParsedGame, Map<number, CommentPart[]>>();

  /** `own` = eigener Kommentar zu einem Halbzug. */
  constructor(private readonly own: (line: ParsedGame, ply: number) => string | undefined = () => undefined) {}

  /** Kommentar zum Halbzug `ply`; leer, wenn es keinen gibt. */
  parts(line: ParsedGame | undefined, ply: number): readonly CommentPart[] {
    if (!line || ply < 0) return [];
    let byPly = this.cache.get(line);
    if (!byPly) this.cache.set(line, byPly = new Map());
    let parts = byPly.get(ply);
    if (!parts) {
      const text = plyComment(line, ply).replace(/\[%[^\]]*\]/g, '').trim();
      const own = this.own(line, ply);
      parts = splitOwnComment(own ? withOwnComment(isWrittenLine(line) ? '' : text, own) : text, t => splitLineComment(t, line.fens[0], line.moves.map(m => m.from + m.to + (m.promotion ?? '')), ply + 1));
      byPly.set(ply, parts);
    }
    return parts;
  }
}
