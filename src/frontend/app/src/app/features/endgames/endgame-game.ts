import { Chess, Move, SQUARES, Square } from 'chess.js';
import { boardDistance, chooseBotMove } from './endgame-bot';
import { EndgameStart } from './endgame-start';
import { EndgameTables } from './endgame-tables';

/** Wie eine Übung endet: Matt oder eine der Remisarten. */
export type EndgameEnd = 'mate' | 'stalemate' | 'material' | 'repetition' | 'fifty';

/** Der Zug, nach dem kein Matt mehr zu erzwingen war; `last` = es ist der letzte eigene Zug. */
export interface LostMate { no: number; san: string; last: boolean; }

/** Ein Zug des Nutzers, der Zeit kostete: mit ihm Matt in `to`, möglich war Matt in `best` (beide zählen diesen Zug mit). */
export interface LostTime { no: number; san: string; best: number; to: number; }

/** Ab so vielen verlorenen Zügen meldet die Seite, dass der König entwischt ist. */
export const ESCAPE_LOSS = 3;

/** Eine Übungspartie: Weiß (der Nutzer) gegen den blanken König. Ohne Angular, die Seite zeigt nur an. */
export class EndgameGame {
  private readonly chess: Chess;
  /** So oft hat der Nutzer in dieser Partie einen Zug zurückgenommen. */
  takebacks = 0;
  /** Je Zug des Nutzers: kürzestes Matt danach und das bestmögliche (`null` = Matt nicht mehr erzwingbar). */
  private readonly quality: { san: string; best: number | null; to: number | null }[] = [];

  constructor(readonly start: EndgameStart, private readonly tables: EndgameTables) {
    this.chess = new Chess(start.fen);
  }

  get fen(): string { return this.chess.fen(); }
  get turn(): 'w' | 'b' { return this.chess.turn(); }
  get inCheck(): boolean { return this.chess.inCheck(); }
  get moves(): Move[] { return this.chess.history({ verbose: true }); }
  /** Züge des Nutzers bis hierher (zurückgenommene zählen nicht mit, sie stehen in {@link takebacks}). */
  get userMoves(): number { return Math.ceil(this.chess.history().length / 2); }

  get end(): EndgameEnd | null {
    if (this.chess.isCheckmate()) return 'mate';
    if (this.chess.isStalemate()) return 'stalemate';
    if (this.chess.isInsufficientMaterial()) return 'material';
    if (this.chess.isThreefoldRepetition()) return 'repetition';
    if (this.chess.isDrawByFiftyMoves()) return 'fifty';
    return null;
  }

  /** So viele Züge ohne Schlagen gehen noch, bis die 50-Züge-Regel die Partie beendet. */
  get movesLeft(): number { return Math.ceil((100 - Number(this.chess.fen().split(' ')[4])) / 2); }

  /** Legale Ziele des Nutzers je Ausgangsfeld; leer, wenn er nicht am Zug oder die Partie aus ist. */
  dests(): Map<Square, Square[]> {
    const out = new Map<Square, Square[]>();
    if (this.turn !== 'w' || this.end) return out;
    for (const m of this.chess.moves({ verbose: true })) out.set(m.from, [...(out.get(m.from) ?? []), m.to]);
    return out;
  }

  /** Zug des Nutzers; `false`, wenn er nicht geht. */
  play(from: string, to: string): boolean {
    if (this.turn !== 'w' || this.end) return false;
    const before = boardDistance(this.chess, this.tables);
    let san: string;
    try { san = this.chess.move({ from, to }).san; } catch { return false; }
    this.quality.push({ san, best: before === null ? null : before - 1, to: boardDistance(this.chess, this.tables) });
    return true;
  }

  /** Antwort des Bots. */
  reply(random?: () => number): void {
    if (this.turn !== 'b' || this.end) return;
    const move = chooseBotMove(this.chess, this.tables, random);
    if (move) this.chess.move(move);
  }

  get canTakeBack(): boolean { return this.userMoves > 0 && this.end !== 'mate'; }

  /** Zurück vor den eigenen Zug `no` (Vorgabe: der letzte) samt allem danach; der Nutzer ist wieder am Zug. */
  takeBack(no = this.userMoves): void {
    if (!this.canTakeBack || no < 1) return;
    while (this.chess.history().length > (no - 1) * 2) this.chess.undo();
    this.quality.length = no - 1;
    this.takebacks++;
  }

  /** Der Zug, der das Matt vergab (Gabel, Figur fällt, Patt); der Bot gibt es nie zurück, darum gilt er bis zum Ende. */
  get lostMate(): LostMate | null {
    const i = this.quality.findIndex(q => q.best !== null && q.to === null);
    return i < 0 ? null : { no: i + 1, san: this.quality[i].san, last: i === this.quality.length - 1 };
  }

  /** Der letzte Zug des Nutzers ließ den König entwischen (mindestens {@link ESCAPE_LOSS} Züge verloren). */
  get escaped(): LostTime | null {
    const i = this.quality.length - 1;
    const lost = this.lostAt(i);
    return lost && lost.to - lost.best >= ESCAPE_LOSS ? lost : null;
  }

  /** Der erste Zug der Partie, nach dem das Matt länger dauert als nötig. */
  get firstLoss(): LostTime | null {
    for (let i = 0; i < this.quality.length; i++) { const lost = this.lostAt(i); if (lost) return lost; }
    return null;
  }

  private lostAt(i: number): LostTime | null {
    const q = this.quality[i];
    return q && q.best !== null && q.to !== null && q.to > q.best ? { no: i + 1, san: q.san, best: q.best + 1, to: q.to + 1 } : null;
  }

  /** Feldfarbe des (einzigen) weißen Läufers. */
  get bishopColor(): 'light' | 'dark' {
    const [square] = this.chess.findPiece({ type: 'b', color: 'w' });
    return (square && this.chess.squareColor(square)) ?? 'light';
  }

  /** Felder ohne weiße Figur, die Weiß dem König gerade nimmt (auch hinter ihm, darum ohne ihn gerechnet). */
  takenSquares(): Square[] {
    const c = new Chess(this.chess.fen());
    c.remove(c.findPiece({ type: 'k', color: 'b' })[0]);
    return SQUARES.filter(s => c.get(s)?.color !== 'w' && c.isAttacked(s, 'w'));
  }

  /** Patt: die Felder rund um den König, die ihm verwehrt sind — alle, denn sonst hätte er einen Zug. */
  coveredSquares(): Square[] {
    const king = this.chess.findPiece({ type: 'k', color: 'b' })[0];
    const f = king.charCodeAt(0), r = Number(king[1]);
    const out: Square[] = [];
    for (let df = -1; df <= 1; df++) for (let dr = -1; dr <= 1; dr++) {
      const file = String.fromCharCode(f + df), rank = r + dr;
      if ((df || dr) && file >= 'a' && file <= 'h' && rank >= 1 && rank <= 8) out.push(`${file}${rank}` as Square);
    }
    return out;
  }
}
