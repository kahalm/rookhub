import type { LiveMove } from '../live-engine-session';
import type { InlineBoardJump } from './summary-inline-board.component';
import type { GameTextPart, GameTextSegment } from './summary-game-text.util';
import { InlinePart, SummaryBlock } from './summary-markdown.util';

/** Bretter im Text: die gezeigten Blöcke (Absätze ggf. geteilt), wo ein Brett steht und welcher Block welches Brett steuert. */
export interface InlineBoardLayout {
  blocks: SummaryBlock[];
  /** Index in `blocks` → Brett HINTER diesem Block. */
  plan: Map<number, InlineBoardJump>;
  /** Index in `blocks` → Index des Blocks, hinter dem das Brett dieses Absatzes steht (beide Hälften eines geteilten Absatzes). */
  owner: Map<number, number>;
}

/**
 * Bretter im Fließtext (Wunsch 2026-11-28, schmales Layout ohne sichtbares Seitenbrett): wo steht eins und welche Stellung
 * zeigt es? Grundsatz (Fehler 2026-12-11, Partie 3121: Brett zeigte 5.b3, der Text davor war schon bei 7…De7): das Brett
 * zeigt IMMER den letzten Partiezug, den der Text davor genannt hat — es steht dort, wo der Text über diese Stellung spricht.
 *
 * - Nur Absätze (`paragraph`) und Absätze des verschmolzenen Abschnitts „Die Partie“ (`gameText`) mit mindestens einem
 *   PARTIEzug, je Absatz höchstens ein Brett. Ein Absatz nur mit Varianten bekommt keins.
 * - Anker ist der erste Partiezug mit Zugzeichen („25…Kd7?“ — der Moment, um den es geht), sonst der letzte Partiezug.
 * - Das Brett kommt ans Ende der Besprechung des Ankers: an die letzte Satzgrenze vor dem nächsten Partiezug (auch hinter
 *   einer Klammer mit Variante); der Absatz wird dort geteilt. Gibt es dazwischen keine, an die erste Satzgrenze danach,
 *   sonst ans Absatzende. Gezeigt wird der letzte Partiezug vor dem Brett.
 * - Keins am Absatzende direkt vor einem ```diagram-Block (der zeigt die Stellung gleich selbst), keins direkt hinter einem
 *   Diagramm derselben Stellung; zwei Bretter hintereinander mit derselben Stellung entfallen ebenfalls (das zweite).
 */
export function inlineBoardLayout(blocks: readonly SummaryBlock[], game: readonly LiveMove[]): InlineBoardLayout {
  const out: SummaryBlock[] = [];
  const plan = new Map<number, InlineBoardJump>();
  const owner = new Map<number, number>();
  let lastPly = -1;
  blocks.forEach((b, i) => {
    const pieces = piecesOf(b, game);
    const cut = pieces ? boardCut(pieces) : null;
    if (!cut) { out.push(b); return; }
    const atEnd = cut.at >= pieces!.length;
    const prev = blocks[i - 1];
    const skip = (atEnd && blocks[i + 1]?.kind === 'diagram')
      || (prev?.kind === 'diagram' && prev.spec.ply === cut.ply)
      || cut.ply === lastPly;
    if (skip) { out.push(b); return; }
    lastPly = cut.ply;
    const [head, tail] = atEnd ? [b, null] : splitBlock(b, pieces![cut.at], cut.offset);
    const at = out.length;
    out.push(head);
    owner.set(at, at);
    plan.set(at, { line: game, at: cut.ply });
    if (tail) { owner.set(out.length, at); out.push(tail); }
  });
  return { blocks: out, plan, owner };
}

/** Nur die Bretter (ohne Teilung) — Index wie in {@link inlineBoardLayout}. */
export function inlineBoardPlan(blocks: readonly SummaryBlock[], game: readonly LiveMove[]): Map<number, InlineBoardJump> {
  return inlineBoardLayout(blocks, game).plan;
}

/** Ist die Folge bis einschließlich Halbzug `at` die Partie? */
export function followsGame(line: readonly LiveMove[], at: number, game: readonly LiveMove[]): boolean {
  if (at > game.length) return false;
  for (let k = 0; k < at; k++) if (line[k]?.uci !== game[k].uci) return false;
  return true;
}

/**
 * Ein Stück des Absatzes in Lesereihenfolge. `ply` = Partiezug (Stellung danach); `firstBreak`/`lastBreak` = Satzgrenzen im Text
 * außerhalb von Klammern; `endsSentence` = das Stück endet mit einem Satz oder einer Klammer (Grenze direkt dahinter).
 */
interface Piece {
  ply?: number; glyph?: boolean;
  /** Letzte Satzgrenze IM Text (Zeichenposition, an der der neue Satz beginnt); `undefined` = keine. */
  lastBreak?: number; firstBreak?: number;
  endsSentence?: boolean;
  /** Wo das Stück liegt: Absatzteil `k` bzw. Lauf `s`, Teil `k`. */
  s: number; k: number;
}

/** Satzgrenze: Satzzeichen (ggf. mit Anführung/Klammer dahinter), Leerraum, dann ein Großbuchstabe, eine Ziffer oder „(“. */
const SENTENCE = /[.!?…]["“”')]*\s+(?=[\p{Lu}\d(„"])/gu;

/**
 * Text eines Stücks ab Klammertiefe `depth`: Satzgrenzen nur dort, wo nach der Grenze keine Klammer offen ist; `endsSentence`,
 * wenn das Stück außerhalb einer Klammer mit Satzzeichen oder schließender Klammer endet. Gibt die Tiefe danach zurück.
 */
function textPiece(text: string, depth: number, s: number, k: number): { piece: Piece; depth: number } {
  const after: number[] = [];
  let d = depth;
  for (const ch of text) {
    if (ch === '(') d++;
    else if (ch === ')' && d > 0) d--;
    after.push(d);
  }
  const br: number[] = [];
  SENTENCE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = SENTENCE.exec(text))) {
    const end = m.index + m[0].length;
    if ((after[end - 1] ?? depth) === 0) br.push(end);
  }
  const endsSentence = d === 0 && /[.!?…)]["“”']*$/.test(text.trimEnd());
  return { piece: { s, k, lastBreak: br.at(-1), firstBreak: br[0], endsSentence }, depth: d };
}

/** Absatz in Stücke zerlegen; `null` für Blöcke ohne Brett. Klammern im Text zählen mit (darin keine Grenze). */
function piecesOf(b: SummaryBlock, game: readonly LiveMove[]): Piece[] | null {
  if (b.kind === 'paragraph') {
    let depth = 0;
    return b.parts.map((p, k): Piece => {
      if (p.line && p.at) return followsGame(p.line, p.at, game) ? { s: 0, k, ply: p.at, glyph: /[!?]$/.test(p.text) } : { s: 0, k };
      if (p.link || p.code) return { s: 0, k };
      const r = textPiece(p.text, depth, 0, k);
      depth = r.depth;
      return r.piece;
    });
  }
  if (b.kind === 'gameText') {
    return b.segments.flatMap((seg, s) => seg.parts.map((p, k): Piece => {
      if (p.move) return p.move.ply !== undefined && p.move.ply > 0 ? { s, k, ply: p.move.ply, glyph: !!p.glyph } : { s, k };
      // Eine Klammer mit Variante ist ein eigener Lauf: darin keine Grenze, direkt dahinter schon.
      if (seg.variation) return { s, k, endsSentence: k === seg.parts.length - 1 && /\)\s*$/.test(p.text) };
      if (p.link || p.code || p.result) return { s, k };
      return textPiece(p.text, 0, s, k).piece;
    }));
  }
  return null;
}

/** Schnitt hinter dem Anker: Stück-Index `at` (+ Zeichen `offset` darin; `at = Länge` = Absatzende) und gezeigter Halbzug. */
function boardCut(pieces: Piece[]): { at: number; offset?: number; ply: number } | null {
  const moves = pieces.map((p, i) => ({ p, i })).filter(x => x.p.ply !== undefined);
  if (!moves.length) return null;
  const anchor = (moves.find(x => x.p.glyph) ?? moves[moves.length - 1]).i;
  const next = moves.find(x => x.i > anchor)?.i ?? pieces.length;
  // Letzte Grenze im Bereich (Anker, nächster Partiezug); auch direkt vor dem nächsten Zug, wenn das Stück davor einen Satz/eine Klammer schließt.
  let cut: { at: number; offset?: number } | null = null;
  for (let i = anchor + 1; i < next; i++) {
    const p = pieces[i];
    if (p.lastBreak !== undefined) cut = { at: i, offset: p.lastBreak };
    if (p.endsSentence) cut = { at: i + 1 };
  }
  if (!cut && next < pieces.length) {
    for (let i = next; i < pieces.length && !cut; i++) {
      const p = pieces[i];
      if (p.firstBreak !== undefined) cut = { at: i, offset: p.firstBreak };
      else if (p.endsSentence && i + 1 < pieces.length) cut = { at: i + 1 };
    }
  }
  // Hinter dem Schnitt kein Partiezug mehr → das Brett gehört ans Absatzende (nichts teilen).
  if (!cut || !pieces.slice(cut.at).some(p => p.ply !== undefined)) cut = { at: pieces.length };
  let ply = -1;
  for (let i = 0; i < cut.at; i++) if (pieces[i].ply !== undefined) ply = pieces[i].ply!;
  return { ...cut, ply };
}

/** Absatz vor Stück `piece` (bzw. vor Zeichen `offset` darin) in zwei Blöcke teilen; Leerraum an der Schnittstelle fällt weg. */
function splitBlock(b: SummaryBlock, piece: Piece, offset?: number): [SummaryBlock, SummaryBlock | null] {
  const cut = { s: piece.s, k: piece.k, offset };
  if (b.kind === 'paragraph') {
    const [head, tail] = splitParts<InlinePart>(b.parts, cut.k, cut.offset);
    return tail.length ? [{ kind: 'paragraph', parts: head }, { kind: 'paragraph', parts: tail }] : [b, null];
  }
  if (b.kind === 'gameText') {
    const segs = b.segments;
    const seg = segs[cut.s];
    const [head, tail] = splitParts<GameTextPart>(seg.parts, cut.k, cut.offset);
    const headSegs: GameTextSegment[] = [...segs.slice(0, cut.s), ...(head.length ? [{ variation: seg.variation, parts: head }] : [])];
    const tailSegs: GameTextSegment[] = [...(tail.length ? [{ variation: seg.variation, parts: tail }] : []), ...segs.slice(cut.s + 1)];
    return tailSegs.length ? [{ kind: 'gameText', segments: headSegs }, { kind: 'gameText', segments: tailSegs }] : [b, null];
  }
  return [b, null];
}

/** Teile vor Teil `k` (und vor Zeichen `offset` darin) bzw. ab dort; Leerraum an den Schnittkanten entfällt. */
function splitParts<T extends { text: string }>(parts: readonly T[], k: number, offset?: number): [T[], T[]] {
  const head = parts.slice(0, k).map(p => ({ ...p }));
  const tail = parts.slice(k).map(p => ({ ...p }));
  if (offset !== undefined && tail.length) {
    const p = tail[0];
    head.push({ ...p, text: p.text.slice(0, offset) });
    tail[0] = { ...p, text: p.text.slice(offset) };
  }
  const last = head.at(-1);
  if (last && typeof last.text === 'string') last.text = last.text.trimEnd();
  if (tail[0] && typeof tail[0].text === 'string') tail[0].text = tail[0].text.trimStart();
  return [head.filter(isKept), tail.filter(isKept)];
}

function isKept(p: { text: string }): boolean {
  const q = p as { text: string; result?: boolean; move?: unknown; line?: unknown };
  return q.text !== '' || !!q.result || !!q.move || !!q.line;
}
