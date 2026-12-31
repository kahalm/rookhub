import { Chess } from 'chess.js';
import type { DrawShape } from 'chessground/draw';
import type { Key } from 'chessground/types';
import { CourseLineContent, CourseLineShape } from '../course.types';

/**
 * Der Entwurf einer Kurs-Linie im Linien-Editor: reine Funktionen ohne Oberfläche. „Stelle“ (`ply`) ist überall die Zahl der
 * gespielten Halbzüge; Kommentare und Pfeile hängen am Zug davor (Schlüssel `ply - 1`, `-1` = vor dem ersten Zug), wie am Server.
 */
export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

export interface DraftPosition { fen: string; san: string; uci: string; }

export function emptyDraft(chapter: string | null = null): CourseLineContent {
  return { title: null, chapter, fen: START_FEN, moves: [], startPly: -1, isInfoOnly: false, comments: {}, shapes: {}, altMoves: {} };
}

const uciOf = (m: { from: string; to: string; promotion?: string }): string => m.from + m.to + (m.promotion ?? '');
const parts = (uci: string) => ({ from: uci.slice(0, 2), to: uci.slice(2, 4), ...(uci.length > 4 ? { promotion: uci[4] } : {}) });

/** Kursdiagramme dürfen Teilstellungen sein (ohne König) — dann ohne Prüfung lesen; `null` = gar nicht lesbar. */
function board(fen: string): Chess | null {
  try { return new Chess(fen); } catch { /* Teilstellung */ }
  try { return new Chess(fen, { skipValidation: true }); } catch { return null; }
}

/** Ist die Startstellung regelgerecht? Sonst lassen sich nur Texte und Pfeile ändern. */
export function isLegalStart(fen: string): boolean {
  try { new Chess(fen); return true; } catch { return false; }
}

/** Alle Stellungen der Linie: Index 0 = Startstellung, Index n = nach n Zügen. Bricht vor einem unlesbaren Zug ab. */
export function positionsOf(d: Pick<CourseLineContent, 'fen' | 'moves'>): DraftPosition[] {
  const out: DraftPosition[] = [{ fen: d.fen, san: '', uci: '' }];
  const chess = board(d.fen);
  if (!chess) return out;
  for (const uci of d.moves) {
    try {
      const m = chess.move(parts(uci));
      out.push({ fen: chess.fen(), san: m.san, uci });
    } catch { break; }
  }
  return out;
}

export function destsOf(fen: string): Map<Key, Key[]> {
  const map = new Map<Key, Key[]>();
  if (!isLegalStart(fen)) return map;
  for (const m of new Chess(fen).moves({ verbose: true })) {
    const list = map.get(m.from as Key) ?? [];
    if (!list.includes(m.to as Key)) list.push(m.to as Key);
    map.set(m.from as Key, list);
  }
  return map;
}

/** Brettzug als UCI; `null` = dort nicht legal. */
export function uciFrom(fen: string, orig: string, dest: string, promotion?: string): string | null {
  try { return uciOf(new Chess(fen).move({ from: orig, to: dest, promotion })); } catch { return null; }
}

export function sanOf(fen: string, uci: string): string {
  try { return new Chess(fen).move(parts(uci)).san; } catch { return uci; }
}

/** Macht der Löser den Zug mit diesem Index? Er beginnt nach dem Trainingsstart, danach ist er jeden zweiten Zug dran. */
export function isSolverMove(d: Pick<CourseLineContent, 'startPly' | 'isInfoOnly' | 'moves'>, index: number): boolean {
  return !d.isInfoOnly && index < d.moves.length && index > d.startPly && (index - d.startPly) % 2 === 1;
}

const upTo = <T>(map: Record<number, T>, end: number): Record<number, T> =>
  Object.fromEntries(Object.entries(map).filter(([k]) => Number(k) < end)) as Record<number, T>;

/** Alles ab Stelle `ply` verwerfen, samt Kommentaren, Pfeilen und Alternativen der gestrichenen Züge. */
export function truncate(d: CourseLineContent, ply: number): CourseLineContent {
  const moves = d.moves.slice(0, ply);
  return {
    ...d, moves, startPly: clampStart(d.startPly, moves.length),
    comments: upTo(d.comments, ply), shapes: upTo(d.shapes, ply), altMoves: upTo(d.altMoves, ply),
  };
}

/** Der Start darf am Ende der bisherigen Züge stehen, solange die Lösung noch fehlt (siehe {@link needsSolution}). */
function clampStart(startPly: number, moves: number): number { return Math.max(-1, Math.min(startPly, moves - 1)); }

/** Nach dem Trainingsstart steht noch kein Zug zum Lösen — so lässt sich die Linie nicht speichern. */
export function needsSolution(d: Pick<CourseLineContent, 'startPly' | 'isInfoOnly' | 'moves'>): boolean {
  return !d.isInfoOnly && d.moves.length > 0 && d.startPly > d.moves.length - 2;
}

/** Zug an Stelle `ply` spielen: der Rest der alten Linie fällt weg. */
export function playAt(d: CourseLineContent, ply: number, uci: string): CourseLineContent {
  const cut = truncate(d, ply);
  return { ...cut, moves: [...cut.moves, uci] };
}

export function toggleAlt(d: CourseLineContent, index: number, uci: string): CourseLineContent {
  const list = d.altMoves[index] ?? [];
  const next = list.includes(uci) ? list.filter(u => u !== uci) : [...list, uci];
  const altMoves = { ...d.altMoves };
  if (next.length) altMoves[index] = next; else delete altMoves[index];
  return { ...d, altMoves };
}

export function withComment(d: CourseLineContent, key: number, text: string): CourseLineContent {
  const comments = { ...d.comments };
  if (text.trim()) comments[key] = text; else delete comments[key];
  return { ...d, comments };
}

export function withShapes(d: CourseLineContent, key: number, list: CourseLineShape[]): CourseLineContent {
  const shapes = { ...d.shapes };
  if (list.length) shapes[key] = list; else delete shapes[key];
  return { ...d, shapes };
}

/** Pfeil oder Feld setzen; dasselbe noch einmal nimmt es weg, eine andere Farbe färbt um (wie chessground). */
export function toggleShape(list: CourseLineShape[], shape: CourseLineShape): CourseLineShape[] {
  const same = (s: CourseLineShape) => s.o === shape.o && (s.d ?? null) === (shape.d ?? null);
  const old = list.find(same);
  const rest = list.filter(s => !same(s));
  return old?.b === shape.b ? rest : [...rest, shape];
}

/** Von hier an lösen: der letzte vorgespielte Zug ist der vor Stelle `ply`. */
export function startAt(d: CourseLineContent, ply: number): CourseLineContent {
  return { ...d, isInfoOnly: false, startPly: clampStart(ply - 1, d.moves.length) };
}

/** Was der Server bekommt: Alternativen nur an Zügen, die der Löser macht. */
export function forSaving(d: CourseLineContent): CourseLineContent {
  const altMoves = Object.fromEntries(Object.entries(d.altMoves).filter(([i]) => isSolverMove(d, Number(i))));
  return { ...d, altMoves, startPly: d.isInfoOnly || !d.moves.length ? -1 : d.startPly };
}

export const toDrawShapes = (list: CourseLineShape[] | undefined): DrawShape[] =>
  (list ?? []).map(s => ({ orig: s.o as Key, ...(s.d ? { dest: s.d as Key } : {}), brush: s.b }));

export const fromDrawShapes = (list: DrawShape[]): CourseLineShape[] => list
  .filter(s => ['green', 'red', 'blue', 'yellow'].includes(s.brush ?? ''))
  .map(s => ({ o: s.orig, d: s.dest && s.dest !== s.orig ? s.dest : null, b: s.brush! }));

/** Zugnummer vor Zug `index`: „3.“ bei Weiß, „3…“ bei Schwarz am Zeilenanfang, sonst leer. */
export function moveNumber(fen: string, index: number, force = false): string {
  const f = fen.trim().split(/\s+/);
  const black = f[1] === 'b';
  const n = (Number(f[5]) || 1) + Math.floor((index + (black ? 1 : 0)) / 2);
  const whiteMoves = (index % 2 === 0) !== black;
  return whiteMoves ? `${n}.` : index === 0 || force ? `${n}…` : '';
}
