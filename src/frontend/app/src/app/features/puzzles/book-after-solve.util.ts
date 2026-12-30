/** Stand nach dem Lösen, der über das Auto-Weiter entscheidet. */
export interface AfterSolve {
  /** NUR das Brett-Vollbild: im App-Vollbild (`<html>`) sind Abschlusstext und „Weiter" sichtbar. */
  boardFullscreen: boolean;
  /** Mit einer eigenen (alternativen) Lösung gelöst. */
  alternative: boolean;
  /** Direkt geteiltes Einzel-Puzzle. */
  single: boolean;
  daily: boolean;
  /** Nach dem letzten Lösungszug steht noch ein Kommentar (bei vertauschten Farben: an irgendeinem Lösungszug). */
  trailingComment: boolean;
  /** Rest nach dem „✔“ nicht gespielt, oder er bestand nur aus einem Gegnerzug. */
  restOpen: boolean;
}

/** Bleibt der Buch-Löser nach dem Lösen stehen, statt automatisch weiterzuspringen? */
export function staysAfterSolve(s: AfterSolve): boolean {
  // Einzel-Puzzle: es gibt kein „nächstes". Tagespuzzle: die Lösung bleibt stehen; „Nächstes Puzzle“ führt auf Klick zu
  // den Zufallspuzzles (/puzzles, wie „Puzzles lösen“ auf der Startseite), Wunsch 25.11.2026. Beides auch im Vollbild.
  if (s.single || s.daily) return true;
  // Im BRETT-Vollbild gibt es die „Weiter"-Knöpfe (im Panel unter dem Brett) nicht — der Spieler hinge fest.
  if (s.boardFullscreen) return false;
  // Alternative Lösung: der Spieler entscheidet selbst (Weiter / Originallösung zeigen), wie im Endless-Modus.
  // Abschlusstext: lesen und selbst „Weiter" klicken. Rest nach dem „✔“ offen: Folgezüge per ▶/Pfeiltasten durchsehen
  // (Wunsch 04.12.2026) bzw. den ✔-Kommentar lesen.
  return s.alternative || s.trailingComment || s.restOpen;
}
