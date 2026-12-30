import { hasInstructiveMoveComment } from './book-comment.util';
import type { BookState } from './book-mode-host';
import type { BookPuzzleDto } from './puzzle.service';
import { swapPuzzleColors } from './swap-colors.util';

/** Was die vertauschten Farben vom Buch-Löser brauchen. */
export interface BookSwapHost {
  puzzle: BookPuzzleDto | null;
  readonly state: BookState;
}

/**
 * Aufgabe mit vertauschten Farben (Woodpecker-Zyklus, Issue 36): gelöst wird eine gespiegelte Kopie, das Original vom Server
 * bleibt daneben liegen. Kommentare nennen Felder und Farben der Vorlage; darum stehen sie nie neben dem gespiegelten Brett,
 * sondern nach dem Lösen auf Wunsch zusammen mit der Originalstellung ({@link toggle}). `h.puzzle` ist immer die Fassung,
 * die gerade auf dem Brett steht.
 */
export class BookSwapView {
  private original: BookPuzzleDto | null = null;
  private swapped: BookPuzzleDto | null = null;

  constructor(private readonly h: BookSwapHost) {}

  /** Neue Aufgabe: liefert die Fassung zum Lösen (Quiz und Erklärlinien bleiben normal). */
  begin(puzzle: BookPuzzleDto, swap: boolean): BookPuzzleDto {
    this.swapped = swap ? swapPuzzleColors(puzzle) : null;
    this.original = this.swapped ? puzzle : null;
    return this.swapped ?? puzzle;
  }

  /** Gehört die Aufgabe auf dem Brett zu einem Paar aus Original und gespiegelter Kopie? */
  private get active(): boolean {
    const p = this.h.puzzle;
    return !!p && !!this.swapped && (p === this.swapped || p === this.original);
  }
  /** Auf dem Brett steht die gespiegelte Fassung. */
  get showsSwapped(): boolean { return this.active && this.h.puzzle === this.swapped; }
  /** Auf dem Brett steht die Originalstellung (nach dem Lösen, mit Kommentar). */
  get showsOriginal(): boolean { return this.active && this.h.puzzle === this.original; }
  /** Die Aufgabe, wie der Server sie kennt — für Texte, Lösungsende („✔“), „Letztes Puzzle“. */
  get source(): BookPuzzleDto | null { return this.active ? this.original : this.h.puzzle; }

  /** Kommentar zur Originalstellung anbieten: erst wenn die Aufgabe gewertet ist, und nur, wenn es einen gibt. */
  get offersOriginal(): boolean {
    if (!this.active || (this.h.state !== 'SOLVED' && this.h.state !== 'FAILED')) return false;
    const o = this.original!;
    return !!o.comment?.trim() || Object.values(o.moveComments ?? {}).some(c => !!c?.trim());
  }

  /** Nach dem Lösen nicht von selbst weiter: ein Zug-Kommentar stand beim Lösen nicht da, erst jetzt kommt man an ihn heran. */
  get holdsForComment(): boolean { return this.active && hasInstructiveMoveComment(this.original!); }

  /** Zwischen den Fassungen wechseln; liefert die neue, `null` ohne Paar. */
  toggle(): BookPuzzleDto | null {
    if (!this.active) return null;
    return this.h.puzzle = this.showsOriginal ? this.swapped : this.original;
  }

  /** Neu aufsetzen („Nochmal“, „Zurück zum Puzzle“): gelöst wird immer die gespiegelte Fassung. */
  forSolving(puzzle: BookPuzzleDto): BookPuzzleDto {
    if (!this.swapped || puzzle !== this.original) return puzzle;
    return this.h.puzzle = this.swapped;
  }
}
