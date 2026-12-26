import { Chess, Move, Square } from 'chess.js';
import { chooseBotMove } from './endgame-bot';
import { EndgameStart } from './endgame-start';
import { EndgameTables } from './endgame-tables';

/** Wie eine Übung endet: Matt oder eine der Remisarten. */
export type EndgameEnd = 'mate' | 'stalemate' | 'material' | 'repetition' | 'fifty';

/** Eine Übungspartie: Weiß (der Nutzer) gegen den blanken König. Ohne Angular, die Seite zeigt nur an. */
export class EndgameGame {
  private readonly chess: Chess;
  /** So oft hat der Nutzer in dieser Partie einen Zug zurückgenommen. */
  takebacks = 0;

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
    try { this.chess.move({ from, to }); return true; } catch { return false; }
  }

  /** Antwort des Bots. */
  reply(random?: () => number): void {
    if (this.turn !== 'b' || this.end) return;
    const move = chooseBotMove(this.chess, this.tables, random);
    if (move) this.chess.move(move);
  }

  get canTakeBack(): boolean { return this.userMoves > 0 && this.end !== 'mate'; }

  /** Nimmt den letzten eigenen Zug samt Antwort zurück; danach ist der Nutzer wieder am Zug. */
  takeBack(): void {
    if (!this.canTakeBack) return;
    if (this.turn === 'w') this.chess.undo();
    this.chess.undo();
    this.takebacks++;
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
