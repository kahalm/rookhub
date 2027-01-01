import { Chess } from 'chess.js';
import type { DrawShape } from 'chessground/draw';
import { parseCalCsl } from './pgn-shapes';
import { numberedMove } from '../chess/move-number';

/**
 * Varianten (RAV) einer Partie als BAUM für die Zugliste (1.051.1). Vorher faltete der Parser jede Variante samt ihren
 * Untervarianten zu EINEM Kommentartext, und die Linienansicht des Repertoires riet die Züge darin über ihre Nummern
 * zurück — tiefere Untervarianten blieben Klartext, alles stand durchmischt in einer Zeile, Kommentare mittendrin
 * (Fehlermeldung 29.11. mit zwei Repertoire-PGNs). Hier wird jede Variante wirklich gespielt: jeder Zug kennt seine
 * Stellung, Untervarianten hängen verschachtelt an dem Zug, den sie ersetzen, Kommentare stehen an ihrer Stelle.
 *
 * Rein, ohne Angular. Gleiche Baumregel wie der Server (`PgnMoveTree.ParseMoveTokens`): eine Klammer ist eine
 * Alternative zum zuletzt gelesenen Zug.
 */

/** Ein Stück einer Variante: ein Zug, ein Kommentar oder ein Block mit Untervarianten zum Zug davor. */
export type PgnVariationItem = PgnVariationMove | PgnVariationComment | PgnVariationBlock;

export interface PgnVariationMove {
  kind: 'move';
  /** SAN wie chess.js ihn schreibt (Englisch — die Anzeige übersetzt über `SanPipe`). */
  san: string;
  /** Mit Zugnummer, wo sie hingehört: „7.e4“, „7...Qxc3+“, sonst nur der Zug. */
  label: string;
  /** Stellung NACH dem Zug. */
  fen: string;
  from: string;
  to: string;
  /** `[%cal]`/`[%csl]` aus dem Kommentar direkt hinter dem Zug. */
  shapes?: DrawShape[];
  /** Bewertung der Engine nach dem Zug („+0.25“) und ihr Urteil als farbiges Zeichen — nur, wenn der Aufrufer sie zeigen will. */
  evalText?: string;
  mark?: { symbol: string; color: string };
}

export interface PgnVariationComment { kind: 'comment'; text: string; }

/** Untervarianten zum Zug direkt davor — je Eintrag eine Variante. */
export interface PgnVariationBlock { kind: 'variations'; lines: PgnVariationItem[][]; }

/** Varianten je Hauptzug-Index: `map[i]` sind Alternativen zum Halbzug `i` (-1 = vor dem ersten Zug). */
export type PgnVariationMap = { [moveIndex: number]: PgnVariationItem[][] };

/** Tiefer verschachtelt liest der Parser nicht (wie `PgnMoveTree.MaxVariationDepth`) — die Klammern samt Inhalt
 *  werden übersprungen, damit eine kaputte Datei „(((((…“ den Stapel nicht sprengt. */
export const MAX_VARIATION_DEPTH = 64;

/** Was als Zug in Frage kommt: SAN (auch ohne „=“ bei der Umwandlung), Rochade mit O oder 0. */
const MOVE_RE = /^(?:[PKQRBN]?[a-h]?[1-8]?x?-?[a-h][1-8](?:=?[QRBNqrbn])?|O-O(?:-O)?|0-0(?:-0)?)[+#]?$/;
const RESULT_RE = /^(1-0|0-1|1\/2-1\/2|½-½|\*)$/;

type Token =
  | { t: 'open' } | { t: 'close' }
  | { t: 'comment'; text: string }
  /** `move` = als Zug lesbar (ohne Nummer/Zeichen), `raw` = das Wort wie im Text (für Reste nach einem kaputten Zug). */
  | { t: 'word'; raw: string; move: string | null; nullMove: boolean };

/**
 * Zugtext mit ausgeglichenen Klammern bei ChessBase-Beschriftungen — gemeinsam für den Parser und die Varianten, damit
 * beide gleich zählen. Eine Variante, die nur aus Kommentaren besteht („({Auch gut ist c5.})“), ist vollständig und
 * bleibt, wie sie ist. Nur wenn später eine „)“ übrig bleibt („({A}) 5.a3 Bxc3+ 6.Qxc3)“), war die Klammer der letzten
 * solchen Beschriftung zu früh zu: sie fällt weg, und die Züge danach gehören zu dieser Variante.
 * Klammern IN Kommentaren zählen nicht.
 */
export function fixLabelVariations(moveText: string): string {
  const open: { comment: boolean; other: boolean }[] = [];
  const labels: number[] = [];          // schließende Klammern reiner Kommentar-Varianten, die jüngste zuletzt
  const drop = new Set<number>();
  for (let i = 0; i < moveText.length; i++) {
    const ch = moveText[i];
    const top = open[open.length - 1];
    if (ch === '{') {
      const end = moveText.indexOf('}', i + 1);
      if (end < 0) break;
      if (top) top.comment = true;
      i = end;
    } else if (ch === '(') {
      if (top) top.other = true;
      open.push({ comment: false, other: false });
    } else if (ch === ')') {
      if (top) {
        open.pop();
        if (top.comment && !top.other) labels.push(i);
      } else {
        const early = labels.pop();
        if (early !== undefined) drop.add(early);
      }
    } else if (top && !/\s/.test(ch)) {
      top.other = true;
    }
  }
  if (!drop.size) return moveText;
  let out = '';
  let from = 0;
  for (const i of [...drop].sort((a, b) => a - b)) { out += moveText.slice(from, i); from = i + 1; }
  return out + moveText.slice(from);
}

function tokenize(text: string): Token[] {
  const out: Token[] = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '{') {
      const j = text.indexOf('}', i + 1);
      out.push({ t: 'comment', text: text.slice(i + 1, j < 0 ? text.length : j) });
      i = j < 0 ? text.length : j + 1;
      continue;
    }
    if (ch === '(') { out.push({ t: 'open' }); i++; continue; }
    if (ch === ')') { out.push({ t: 'close' }); i++; continue; }
    if (/\s/.test(ch)) { i++; continue; }
    let j = i;
    while (j < text.length && !/[\s(){}]/.test(text[j])) j++;
    const raw = text.slice(i, j);
    i = j;
    if (/^\$\d+$/.test(raw)) continue;                                   // NAG
    const word = raw.replace(/^\d+\s*(?:\.+|…)/, '').replace(/^\.+|^…/, '');
    if (!word) continue;                                                  // nackte Zugnummer
    if (word === '--') { out.push({ t: 'word', raw, move: null, nullMove: true }); continue; }
    const san = word.replace(/[!?]+$/, '').replace(/^0-0-0/, 'O-O-O').replace(/^0-0/, 'O-O');
    out.push({ t: 'word', raw, move: MOVE_RE.test(san) ? san : null, nullMove: false });
  }
  return out;
}

/** Kommentartext ohne `[%…]`-Marker, Leerraum (auch Zeilenenden CR/LF) zu einem Leerzeichen. */
function cleanComment(text: string): string {
  return text.replace(/\[%[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim();
}

/** Zug-Beschriftung mit Nummer aus der Stellung VOR dem Zug. */
function labelFor(fenBefore: string, san: string, needNumber: boolean): string {
  const parts = fenBefore.split(' ');
  const n = parseInt(parts[5] ?? '1', 10) || 1;
  const white = parts[1] !== 'b';
  return white || needNumber ? numberedMove(n, white, san) : san;
}

/** Stellung nach einem Null-Zug („--“): Zugrecht wechselt, kein En passant, nach Schwarz zählt die Nummer weiter. */
function afterNullMove(fen: string): string {
  const p = fen.split(' ');
  const black = p[1] === 'b';
  p[1] = black ? 'w' : 'b';
  p[3] = '-';
  if (black) p[5] = String((parseInt(p[5] ?? '1', 10) || 1) + 1);
  return p.join(' ');
}

/** Position der schließenden Klammer zur Variante, die bei `pos` (nach ihrer „(“) beginnt — ohne Rekursion. */
function skipVariation(tokens: Token[], pos: number): number {
  let open = 0;
  for (; pos < tokens.length; pos++) {
    const t = tokens[pos].t;
    if (t === 'open') open++;
    else if (t === 'close') { if (open === 0) return pos; open--; }
  }
  return pos;
}

/**
 * Eine Variante ab `pos` (Token nach ihrer „(“) aus der Stellung `startFen` lesen, bis zur passenden „)“.
 * Ein Zug, der dort nicht geht, beendet das Spielen — der Rest der Variante bleibt als Text stehen (kein Wort geht
 * verloren), Untervarianten danach werden übersprungen.
 */
function parseVariation(tokens: Token[], pos: number, startFen: string, depth: number): { items: PgnVariationItem[]; end: number } {
  const items: PgnVariationItem[] = [];
  let fen = startFen;
  let chess: Chess | null = null;
  try { chess = new Chess(startFen); } catch { chess = null; }
  let fenBeforeLast: string | null = null;   // Stellung vor dem zuletzt gespielten Zug — dort setzen Untervarianten an
  let lastMove: PgnVariationMove | null = null;
  let needNumber = true;
  let dead = chess === null;
  const rest: string[] = [];
  const flushRest = () => {
    if (rest.length) { items.push({ kind: 'comment', text: rest.join(' ') }); rest.length = 0; }
  };

  while (pos < tokens.length) {
    const tok = tokens[pos];
    if (tok.t === 'close') break;
    if (tok.t === 'open') {
      if (dead || depth + 1 > MAX_VARIATION_DEPTH) { pos = skipVariation(tokens, pos + 1) + 1; continue; }
      const sub = parseVariation(tokens, pos + 1, fenBeforeLast ?? startFen, depth + 1);
      pos = sub.end + 1;
      if (sub.items.length) {
        const prev = items[items.length - 1];
        if (prev?.kind === 'variations') prev.lines.push(sub.items);
        else items.push({ kind: 'variations', lines: [sub.items] });
        needNumber = true;
      }
      continue;
    }
    if (tok.t === 'comment') {
      const marks = parseCalCsl(tok.text);
      if (marks.length && lastMove) lastMove.shapes = [...(lastMove.shapes ?? []), ...marks];
      const text = cleanComment(tok.text);
      if (text) {
        if (dead) rest.push(text);
        else { items.push({ kind: 'comment', text }); needNumber = true; }
      }
      pos++;
      continue;
    }
    // Wort
    pos++;
    if (dead) { if (!RESULT_RE.test(tok.raw)) rest.push(tok.raw); continue; }
    if (tok.nullMove) {
      const next = afterNullMove(fen);
      try { chess = new Chess(next); } catch { dead = true; rest.push(tok.raw); continue; }
      lastMove = { kind: 'move', san: '--', label: labelFor(fen, '--', needNumber), fen: next, from: '', to: '' };
      items.push(lastMove);
      fenBeforeLast = fen;
      fen = next;
      needNumber = false;
      continue;
    }
    if (!tok.move) continue;                                  // Bewertungszeichen, „e.p.“, Ergebnis …
    let mv;
    try { mv = chess!.move(tok.move); } catch { mv = null; }
    if (!mv) { dead = true; rest.push(tok.raw); continue; }
    lastMove = { kind: 'move', san: mv.san, label: labelFor(fen, mv.san, needNumber), fen: mv.after, from: mv.from, to: mv.to };
    items.push(lastMove);
    fenBeforeLast = fen;
    fen = mv.after;
    needNumber = false;
  }
  flushRest();
  return { items, end: pos };
}

/**
 * Die Varianten der Hauptlinie: `moveText` ist der Zugtext einer Partie (ohne Kopfzeilen), `fens` die Stellungen der
 * Hauptlinie (`fens[0]` Start, `fens[i + 1]` nach Halbzug `i`). Jede Klammer auf oberster Ebene ist eine Alternative
 * zum zuletzt gelesenen Hauptzug `i` und beginnt in `fens[i]`. Kommentare der Hauptlinie bleiben außen vor (die liest
 * der Parser wie bisher).
 */
export function extractVariations(moveText: string, fens: readonly string[]): PgnVariationMap {
  const tokens = tokenize(fixLabelVariations(moveText));
  const out: PgnVariationMap = {};
  const lastIndex = fens.length - 2;   // letzter Halbzug der Hauptlinie
  let main = -1;
  for (let pos = 0; pos < tokens.length; pos++) {
    const tok = tokens[pos];
    if (tok.t === 'word') {
      if (tok.move && main < lastIndex) main++;
      continue;
    }
    if (tok.t !== 'open') continue;
    const start = fens[Math.max(main, 0)];
    if (!start) { pos = skipVariation(tokens, pos + 1); continue; }
    const v = parseVariation(tokens, pos + 1, start, 1);
    pos = v.end;
    if (v.items.length) (out[main] ??= []).push(v.items);
  }
  return out;
}

/** Zahl der Züge in Varianten (für Tests und Prüfungen „nichts verloren“). */
export function countVariationMoves(lines: readonly PgnVariationItem[][]): number {
  let n = 0;
  for (const line of lines) {
    for (const it of line) {
      if (it.kind === 'move') n++;
      else if (it.kind === 'variations') n += countVariationMoves(it.lines);
    }
  }
  return n;
}
