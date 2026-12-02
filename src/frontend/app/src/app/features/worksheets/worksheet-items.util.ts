import { BookPuzzleDto } from '../puzzles/puzzle.service';
import { applyUci, tryLoadFen } from '../../shared/chess/puzzle-move.util';
import { buildFlashcard } from '../courses/flashcards/flashcard.util';
import { NewWorksheetItem } from './worksheet.service';
import { buildCommentLines, MoveComments } from '../puzzles/book-comment.util';

/**
 * Nur ABGEFRAGTE Linien gehören auf ein Aufgabenblatt: Info-/Erklärseiten (Kurseinleitung,
 * Muster-Diagramme) haben keine Lösung, und eine Linie ohne Züge stellt keine Frage.
 */
export function isQuizLine(p: BookPuzzleDto): boolean {
  return !p.isInfoOnly && (p.moves ?? '').trim().length > 0;
}

/**
 * Kurs-Linien → Aufgaben, in Kursreihenfolge. INFO-Linien (Erklärdiagramme) wandern mit, gekennzeichnet
 * als `isInfoLine` und ohne Lösung — das Backend legt sie ausgeschaltet an (nicht im Druck, nicht auf
 * der geteilten Seite), in der Bearbeitung lassen sie sich einschalten (Wunsch 02.12.2026; vorher
 * fehlten sie ganz: Kapitel mit 26 Linien → 24 Aufgaben). Zuglose Nicht-Info-Linien bleiben draußen.
 *
 * <p>Die Stellung ist die, in der die Linie GEFRAGT wird (Vorspielzüge
 * eingespielt) — dieselbe Rechnung wie bei den Karteikarten, damit Blatt und Karte nie
 * auseinanderlaufen. Die Überschrift bleibt leer: der Linientitel („Matt in 3") verriete die
 * Aufgabe. Der Begleittext ist der Kommentar, den der Löser VOR dem ersten eigenen Zug zeigt
 * ({@link preMoveComment}, Wunsch 02.12.2026) — in der Bearbeitung anpass- und löschbar.</p>
 *
 * <p>Die LÖSUNG (die Züge ab der Aufgabenstellung) wandert mit — nicht fürs Papier, sondern für
 * den geteilten Link: dort wird das Blatt durchgespielt, und ohne Lösung bliebe es ein Bilderbogen.
 * Auf dem Ausdruck steht sie nie.</p>
 */
export function itemsFromLines(bookId: number, puzzles: BookPuzzleDto[]): NewWorksheetItem[] {
  const items: NewWorksheetItem[] = [];
  for (const p of puzzles) {
    const info = !!p.isInfoOnly;
    if (!info && !isQuizLine(p)) continue;
    const card = buildFlashcard(p);
    if (!card?.frontFen) continue;   // nicht aufbaubar (kaputte Zugliste) → überspringen
    const text = preMoveComment(p);
    items.push({
      fen: card.frontFen,
      orientation: card.orientation,
      ...(text ? { text } : {}),
      solutionMoves: info ? '' : solutionFrom(p.moves, typeof p.startPly === 'number' ? p.startPly : 0),
      sourceThemes: p.tags ?? '',
      source: 'Book',
      sourceId: p.id,
      bookId,
      ...(info ? { isInfoLine: true } : {}),
    });
  }
  return items;
}

/**
 * Ein gelöstes Puzzle → Aufgabe. `startPly` folgt dem Solver: −1 = die FEN IST schon die Aufgabe,
 * sonst sind die Züge bis einschließlich `startPly` Vorspiel (Standard/Endlos: der eine
 * Gegnerzug `moves[0]`). Gibt `null` zurück, wenn sich die Stellung nicht aufbauen lässt.
 */
export function taskItemFromPuzzle(
  info: { fen: string; moves: string; orientation: 'white' | 'black'; startPly?: number; themes?: string; text?: string },
  source: 'Standard' | 'Book',
  ids: { sourceId?: number | null; bookId?: number | null } = {},
): NewWorksheetItem | null {
  const chess = tryLoadFen(info.fen);
  if (!chess) return null;

  const moves = (info.moves || '').split(' ').filter(m => m.length >= 4);
  const startPly = typeof info.startPly === 'number' ? info.startPly : 0;
  try {
    for (let i = 0; i <= Math.min(startPly, moves.length - 1); i++) applyUci(chess, moves[i]);
  } catch {
    return null;
  }

  return {
    fen: chess.fen(),
    orientation: info.orientation,
    ...(info.text ? { text: info.text } : {}),
    solutionMoves: solutionFrom(info.moves, startPly),
    sourceThemes: info.themes ?? '',
    source,
    sourceId: ids.sourceId ?? null,
    bookId: ids.bookId ?? null,
  };
}

/**
 * Die Züge NACH dem Vorspiel — also die Lösung ab der Aufgabenstellung, Gegnerantworten
 * eingeschlossen (der Solver hinter dem geteilten Link spielt sie selbst). `startPly` folgt dem
 * Solver: −1 = kein Vorspiel, 0 = `moves[0]` ist Vorspiel.
 */
export function solutionFrom(moves: string | null | undefined, startPly: number): string {
  const list = (moves || '').split(' ').filter(m => m.length >= 4);
  return list.slice(Math.max(startPly + 1, 0)).join(' ');
}

/** Längster Begleittext, den das Backend annimmt (`WorksheetService.AddItemsAsync`). */
const MAX_ITEM_TEXT = 2000;

/**
 * Ab hier steht in Buch-Kommentaren die LÖSUNG: Kurs 452 (Prod) bringt Aufgabe und Auflösung in EINEM
 * Kommentar („White to move If only the king were... Solution 251 1.Rxe5 …“). Aufs Blatt kommt nur
 * der Teil davor — die Lösung gehört nie aufs Papier.
 */
const SOLUTION_MARK = /(^|\s)(Solution|Lösung|Solución|Solução|Soluzione)\s+\d+\b/i;

/** Schneidet eine angehängte Lösung („… Solution 251 …“) ab; der Rest bleibt unverändert. */
export function stripSolution(text: string): string {
  const m = SOLUTION_MARK.exec(text);
  return (m ? text.slice(0, m.index) : text).trim();
}

/**
 * Der Kommentar, den der Buch-/Kurs-Löser zeigt, BEVOR man den ersten eigenen Zug macht — dieselbe
 * Rechnung wie `buildCommentLines` im Löser (Einleitung, bei Linien mit Vorspiel zusätzlich der
 * Kommentar des letzten Vorspielzugs, gleiche Nachbarn einmal), ohne angehängte Lösung, auf die
 * Länge gekürzt, die das Blatt speichert. '' = nichts zu zeigen.
 */
export function preMoveComment(p: { comment?: string | null; moveComments?: MoveComments; startPly?: number | null }): string {
  const startPly = typeof p.startPly === 'number' ? p.startPly : 0;
  const lines = buildCommentLines({
    reviewMode: false, reviewIndex: 0, moveComment: null,
    puzzleComment: p.comment ?? null, moveComments: p.moveComments,
    onSolutionPath: true, solving: true, startPly,
    // Stand des Lösers direkt vor dem ersten eigenen Zug.
    moveIndex: startPly < 0 ? 0 : startPly + 1,
  });
  const text = lines.map(stripSolution).filter(l => l).join('\n\n').trim();
  return text.length > MAX_ITEM_TEXT ? text.slice(0, MAX_ITEM_TEXT - 1).trimEnd() + '…' : text;
}
