import { Chess, Square } from 'chess.js';
import { DrawShape } from 'chessground/draw';
import { Key } from 'chessground/types';

/**
 * Auswahl-/Felderfrage einer Kurs-Linie (1.176.0, `BookPuzzleDto.quiz`, Chessly SAN_/VANILLA_/SPOTTER_QUIZ über RepCheck).
 * Reine Logik: JSON lesen, Antworten mischen, Felder prüfen, Brett nach einer Zug-Antwort. Gestellt wird die Frage in der
 * Stellung nach dem Vorspiel (`startPly`), gewertet die ERSTE Antwort (wie der erste Zug einer Aufgabe, P-1).
 */
export interface QuizShape { o: string; d?: string | null; b?: string | null; }
export interface QuizOption { text: string; correct: boolean; feedback?: string | null; shapes?: QuizShape[] | null; move?: string | null; }
export interface BookQuiz {
  kind: 'choice' | 'squares';
  question: string;
  shapes?: QuizShape[] | null;
  options?: QuizOption[];
  squares?: string[];
  feedbackCorrect?: string | null;
  feedbackWrong?: string | null;
  shapesCorrect?: QuizShape[] | null;
  shapesWrong?: QuizShape[] | null;
}

const SQUARE = /^[a-h][1-8]$/;

/** JSON des Servers → Quiz; `null` bei leerem/kaputtem Wert oder unbekannter Art (die Linie bleibt dann eine Zugaufgabe). */
export function parseBookQuiz(raw: string | null | undefined): BookQuiz | null {
  if (!raw) return null;
  let q: Partial<BookQuiz>;
  try { q = JSON.parse(raw); } catch { return null; }
  if (!q || typeof q !== 'object') return null;
  if (q.kind === 'choice') {
    const options = (q.options ?? []).filter(o => o && typeof o.text === 'string' && o.text.trim());
    if (options.length < 2 || !options.some(o => o.correct)) return null;
    return { ...q, kind: 'choice', question: q.question ?? '', options } as BookQuiz;
  }
  if (q.kind === 'squares') {
    const squares = (q.squares ?? []).map(s => String(s).toLowerCase()).filter(s => SQUARE.test(s));
    if (!squares.length) return null;
    return { ...q, kind: 'squares', question: q.question ?? '', squares } as BookQuiz;
  }
  return null;
}

/** Antworten in zufälliger Reihenfolge (wie Chessly); `rand` für Tests. Liefert die Indizes der Originalliste. */
export function shuffledOrder(count: number, rand: () => number = Math.random): number[] {
  const order = Array.from({ length: count }, (_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

/** Felderfrage: richtig = genau die Lösungsfelder gewählt (Reihenfolge egal). */
export function squaresCorrect(quiz: BookQuiz, picked: readonly string[]): boolean {
  const want = new Set(quiz.squares ?? []);
  const got = new Set(picked);
  return want.size === got.size && [...want].every(s => got.has(s));
}

/** Gewähltes Feld an/aus. */
export function toggleSquare(picked: readonly string[], square: string): string[] {
  return picked.includes(square) ? picked.filter(s => s !== square) : [...picked, square];
}

/** Markierungen des Quiz in chessground-Form (gleiche Farben wie die Kurs-Pfeile). */
export function quizDrawShapes(shapes: readonly QuizShape[] | null | undefined): DrawShape[] {
  return (shapes ?? []).filter(s => s && SQUARE.test(s.o)).map(s => ({
    orig: s.o as Key,
    ...(s.d && SQUARE.test(s.d) ? { dest: s.d as Key } : {}),
    brush: s.b || 'green',
  }));
}

/** Lösungsfelder als Kreise (nach der Antwort einer Felderfrage). */
export function squareCircles(squares: readonly string[], brush: string): DrawShape[] {
  return squares.filter(s => SQUARE.test(s)).map(s => ({ orig: s as Key, brush }));
}

/** Brett nach dem Zug einer Antwort (SAN-Quiz): FEN + letzter Zug, `null` wenn der Zug hier nicht geht. */
export function afterOptionMove(fen: string, uci: string | null | undefined): { fen: string; lastMove: [Key, Key]; check: boolean } | null {
  if (!uci || !/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(uci)) return null;
  try {
    const chess = new Chess(fen);
    chess.move({ from: uci.slice(0, 2) as Square, to: uci.slice(2, 4) as Square, promotion: uci.length > 4 ? uci[4] : undefined });
    return { fen: chess.fen(), lastMove: [uci.slice(0, 2) as Key, uci.slice(2, 4) as Key], check: chess.inCheck() };
  } catch { return null; }
}

/** Brettstand, den eine Antwort zeigt. */
export interface QuizBoard { fen: string; lastMove?: [Key, Key]; check: boolean; shapes: DrawShape[]; }
/** Ergebnis einer Eingabe: `first` = erste (gewertete) Antwort, `correct` deren Wertung. */
export interface QuizAnswer { first: boolean; correct: boolean; board: QuizBoard; }

/**
 * Zustand einer gestellten Frage (ohne Angular): gemischte Reihenfolge, gewählte Antwort bzw. Felder, gewertet ja/nein.
 * Der Löser fragt nach jeder Eingabe den Brettstand ab und meldet bei `first` den Versuch.
 */
export class BookQuizController {
  quiz: BookQuiz | null = null;
  order: number[] = [];
  chosen: number | null = null;
  answered = false;
  picked: string[] = [];
  squaresOk = false;
  private base: QuizBoard | null = null;

  get active(): boolean { return this.quiz != null; }
  get pickSquares(): boolean { return this.quiz?.kind === 'squares'; }

  reset(): void {
    this.quiz = null; this.order = []; this.chosen = null; this.answered = false; this.picked = []; this.squaresOk = false; this.base = null;
  }

  /** Frage stellen in der Stellung `fen` (nach dem Vorspiel); liefert den Brettstand dazu. */
  start(quiz: BookQuiz, fen: string, lastMove: [Key, Key] | undefined, check: boolean, rand: () => number = Math.random): QuizBoard {
    this.reset();
    this.quiz = quiz;
    this.order = quiz.kind === 'choice' ? shuffledOrder(quiz.options!.length, rand) : [];
    this.base = { fen, lastMove, check, shapes: quizDrawShapes(quiz.shapes) };
    return this.base;
  }

  /** Antwort `i` (Index in `quiz.options`) gewählt. */
  choose(i: number): QuizAnswer | null {
    const o = this.quiz?.options?.[i];
    if (!o || !this.base) return null;
    const first = !this.answered;
    this.answered = true;
    this.chosen = i;
    const after = afterOptionMove(this.base.fen, o.move);
    const shapes = o.shapes?.length ? quizDrawShapes(o.shapes) : this.base.shapes;
    const board: QuizBoard = after ? { fen: after.fen, lastMove: after.lastMove, check: after.check, shapes } : { ...this.base, shapes };
    return { first, correct: o.correct, board };
  }

  /** Feld an/aus (nur vor der Wertung). */
  toggle(square: string): boolean {
    if (!this.pickSquares || this.answered) return false;
    this.picked = toggleSquare(this.picked, square);
    return true;
  }

  clear(): void { if (!this.answered) this.picked = []; }

  /** Felder prüfen: Lösung grün, falsch gewählte rot, dazu die Markierungen der Rückmeldung. */
  check(): QuizAnswer | null {
    const q = this.quiz;
    if (!q || !this.base || q.kind !== 'squares' || this.answered || !this.picked.length) return null;
    this.answered = true;
    this.squaresOk = squaresCorrect(q, this.picked);
    const wrong = this.picked.filter(s => !(q.squares ?? []).includes(s));
    const shapes = [
      ...quizDrawShapes(this.squaresOk ? q.shapesCorrect : q.shapesWrong),
      ...squareCircles(q.squares ?? [], 'green'),
      ...squareCircles(wrong, 'red'),
    ];
    return { first: true, correct: this.squaresOk, board: { ...this.base, shapes } };
  }
}
