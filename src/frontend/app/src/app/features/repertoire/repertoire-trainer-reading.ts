import type { ParsedGame } from '../../shared/pgn-viewer/pgn-parser';
import { ReadingCursor } from '../../shared/reading/reading-cursor';
import type { TrainerSession } from './repertoire-trainer-session';
import { LineReadings, upTo } from './repertoire-trainer-text';

/**
 * Leseansicht im Trainer (#88): die laufende Linie mit allen Kommentaren und Varianten lesen. Beim Lernen jederzeit, solange ruht das
 * Lernen; nach einer gelernten Linie geht sie von selbst auf, ebenso zum Lesen einer Portion (dann nur bis zu deren Ende). Beim Abfragen erst bei fertiger Linie, sonst stünde die Lösung da.
 */
export class TrainerReading {
  readonly cursor = new ReadingCursor();
  private line: ParsedGame | null = null;
  private learnedBefore = false;
  /** Halbzug, vor dem der Text endet; `null` = die ganze Linie. */
  private end: number | null = null;
  /** Beim Lesen der Portion kurz woanders ({@link suspend}): dorthin geht es zurück. */
  private away: { line: ParsedGame; index: number } | null = null;

  constructor(private readonly session: () => TrainerSession, private readonly readings: LineReadings) {}

  private get s(): TrainerSession { return this.session(); }

  get isOpen(): boolean { return !!this.line && this.line === this.s.currentLine; }
  /** Eine Portion lesen, bevor man sie spielt. */
  get portion(): boolean { return this.isOpen && this.s.phase === 'READ'; }
  get available(): boolean { return this.s.mode === 'learn' ? this.s.canSkip : this.s.canReview; }
  /** Die Linie ist fertig gelernt (keine Wiederholung mehr offen). */
  get learned(): boolean { return this.s.mode === 'learn' && this.s.phase === 'LINE_DONE' && !this.s.pendingRepeat; }
  /** Stellung auf dem Brett als Halbzug-Zahl der Linie; in einer Variante der Zug, bei dem sie abzweigt. */
  get ply(): number { return this.cursor.mainIndex() + 1; }

  /** Nach jeder Änderung der Sitzung. */
  sessionChanged(): void {
    const learned = this.learned;
    // Zuerst zu, dann auf: die nächste Linie beginnt oft gleich mit dem Lesen.
    if (!learned && this.learnedBefore || !this.isOpen) this.line = null;
    if (this.s.phase === 'READ' && this.away?.line !== this.s.currentLine && (!this.isOpen || this.end !== this.portionEnd)) { this.away = null; this.open(); }
    if (learned && !this.learnedBefore) this.open();
    this.learnedBefore = learned;
  }

  open(): void {
    const line = this.s.currentLine;
    if (!line || !this.available) return;
    const reads = this.s.phase === 'READ', from = this.s.portionStart;
    // Beginnt die Portion mit dem Gegnerzug, steht er schon auf dem Brett: ab da ist man selbst gefragt.
    const ply = reads ? (this.away ? this.away.index : line.fens[from].split(' ')[1] === this.s.color ? from - 1 : from) + 1 : this.s.phase === 'LINE_DONE' ? this.s.reviewPly : (this.s.shownPly ?? this.s.currentPly - 1) + 1;
    if (this.s.phase !== 'LINE_DONE') this.s.clearTimers();
    this.end = reads ? this.portionEnd : null;
    this.away = null;
    this.cursor.load(upTo(this.readings.of(line), this.end ?? Infinity), ply - 1);
    this.line = line;
  }

  /** Der Text hat neue Notizen, die Stellung bleibt. */
  refresh(): void { if (this.isOpen) this.cursor.lines.set(upTo(this.readings.of(this.line!), this.end ?? Infinity)); }

  private get portionEnd(): number { return this.s.portionEnds[this.s.portion]; }

  /** Kurz weg, um eine andere Linie anzusehen; {@link open} führt zurück an dieselbe Stelle. */
  suspend(): void {
    if (!this.isOpen) return;
    if (this.s.phase !== 'READ') { this.close(); return; }
    this.away = { line: this.line!, index: this.cursor.mainIndex() };
    this.line = null;
  }

  /** Zurück zum Lernen, genau dort, wo man war; bei fertiger Linie zur Stellung, die man gerade liest. */
  close(): void {
    if (!this.isOpen) return;
    this.line = null;
    if (this.s.phase === 'READ') this.s.playPortion();
    else if (this.s.phase === 'LINE_DONE') this.s.reviewTo(this.ply);
    else this.s.resume();
  }

  toggle(): void { if (this.isOpen) this.close(); else this.open(); }

  reset(): void { this.line = this.away = null; this.learnedBefore = false; }
}
