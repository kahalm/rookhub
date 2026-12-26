import { CommentSplitter } from '../../shared/reading/reading.util';
import { buildCommentSegments } from '../puzzles/comment-variation.util';

/** Züge im Kommentar antippbar machen; ohne Zugnummer nur, wenn sie an seiner Stelle gehen („der e5 deckt“ ist kein Zug). */
export const splitLineComment: CommentSplitter = (text, startFen, ucis, after) => buildCommentSegments(text, startFen, ucis, { anchor: after });
