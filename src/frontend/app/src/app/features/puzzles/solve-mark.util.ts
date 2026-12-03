import { MoveComments } from './book-comment.util';

/**
 * „✔“-Lösungsende (Woodpecker-Meldung 2026-12-03, Aufgabe 289): Die Woodpecker-Bücher markieren in der Hauptlinie
 * mit „✔“ den Zug, ab dem die Aufgabe gelöst ist; was danach in der Linie steht, ist die Partiefortsetzung
 * („There are many ways to win, among them the moves in the game:“, „The final moves were:“). Die Linie aus dem
 * Import enthält diese Züge trotzdem — ohne die Marke verlangte der Löser auch sie Zug für Zug und wertete eine
 * andere Gewinnfortsetzung als Fehlversuch.
 *
 * Als Marke zählt ein Kommentar zu einem EIGENEN Zug des Lösers, in dem vor dem ersten „✔“ höchstens Bewertungs-
 * zeichen stehen („✔“, „✔ Black cannot …“, „+- ✔ …“, „–+ ✔“). Steht davor Text oder Zugnotation („Or 21.Qxd3 Qe1+ ✔“,
 * „And 3 Rh8 mate ✔“), beschreibt der Kommentar eine Nebenvariante — keine Marke.
 *
 * Liefert die Anzahl der Halbzüge (ab Zeilenbeginn), nach denen die Aufgabe gelöst ist, oder null, wenn keine Marke
 * VOR dem letzten Zug steht (dann gilt wie bisher die ganze Linie).
 */
export function solveMarkEnd(moves: string | null | undefined, moveComments: MoveComments,
                             startPly: number): number | null {
  if (!moveComments) return null;
  const count = (moves ?? '').split(' ').filter(m => m).length;
  // Erster eigener Zug: startPly < 0 → moves[0]; sonst ist moves[startPly] der Setup-Zug des Gegners.
  const firstUser = startPly < 0 ? 0 : startPly + 1;
  for (let ply = firstUser; ply < count - 1; ply += 2) {
    if (isSolveMark(moveComments[String(ply)])) return ply + 1;
  }
  return null;
}

/** Vor dem ersten „✔“ nur Bewertungs-/Satzzeichen (keine Buchstaben, keine Ziffern)? */
export function isSolveMark(comment: string | null | undefined): boolean {
  if (!comment) return false;
  const i = comment.indexOf('✔');
  if (i < 0) return false;
  return !/[\p{L}\p{N}]/u.test(comment.slice(0, i));
}
