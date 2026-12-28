import type { ParsedGame } from '../../shared/pgn-viewer/pgn-parser';
import { ReadingCursor } from '../../shared/reading/reading-cursor';
import { readingOf } from '../../shared/reading/reading.util';
import type { TrainerSession } from './repertoire-trainer-session';

/**
 * Leseansicht im Trainer (#88): die laufende Linie mit allen Kommentaren und Varianten lesen. Beim Lernen jederzeit, solange ruht das
 * Lernen; nach einer gelernten Linie geht sie von selbst auf. Beim Abfragen erst bei fertiger Linie, sonst stünde die Lösung da.
 */
export class TrainerReading {
  readonly cursor = new ReadingCursor();
  private line: ParsedGame | null = null;
  private learnedBefore = false;

  constructor(private readonly session: () => TrainerSession, private readonly rawOf: (line: ParsedGame) => string | undefined) {}

  private get s(): TrainerSession { return this.session(); }

  get isOpen(): boolean { return !!this.line && this.line === this.s.currentLine; }
  get available(): boolean { return this.s.mode === 'learn' ? this.s.canSkip : this.s.canReview; }
  /** Die Linie ist fertig gelernt (keine Wiederholung mehr offen). */
  get learned(): boolean { return this.s.mode === 'learn' && this.s.phase === 'LINE_DONE' && !this.s.pendingRepeat; }
  /** Stellung auf dem Brett als Halbzug-Zahl der Linie; in einer Variante der Zug, bei dem sie abzweigt. */
  get ply(): number { return this.cursor.mainIndex() + 1; }

  /** Nach jeder Änderung der Sitzung. */
  sessionChanged(): void {
    const learned = this.learned;
    if (learned && !this.learnedBefore) this.open();
    else if (!learned && this.learnedBefore || !this.isOpen) this.line = null;
    this.learnedBefore = learned;
  }

  open(): void {
    const line = this.s.currentLine;
    if (!line || !this.available) return;
    const ply = this.s.phase === 'LINE_DONE' ? this.s.reviewPly : (this.s.shownPly ?? this.s.currentPly - 1) + 1;
    if (this.s.phase !== 'LINE_DONE') this.s.clearTimers();
    this.cursor.load(readingOf(line, this.rawOf(line)), ply - 1);
    this.line = line;
  }

  /** Zurück zum Lernen, genau dort, wo man war; bei fertiger Linie zur Stellung, die man gerade liest. */
  close(): void {
    if (!this.isOpen) return;
    this.line = null;
    if (this.s.phase === 'LINE_DONE') this.s.reviewTo(this.ply);
    else this.s.resume();
  }

  toggle(): void { if (this.isOpen) this.close(); else this.open(); }

  reset(): void { this.line = null; this.learnedBefore = false; }
}
