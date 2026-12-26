import { Chess, Move, Square } from 'chess.js';
import { chooseDuelMove } from './endgame-duel-bot';
import { EndgameOracle, JudgedMove, Outcome, Verdict } from './endgame-oracle';

export interface DuelStart { fen: string; user: 'w' | 'b'; }

/** Was die Stellung verlangt: gewinnen, das Remis halten oder in verlorener Stellung möglichst lange durchhalten. */
export type DuelGoal = 'win' | 'hold' | 'resist';

/** Ende der Übung aus Sicht des Nutzers. `capture` = eine Figur fiel, der Rest ist entschieden oder klar remis. */
export interface DuelEnd { result: 'won' | 'drawn' | 'lost'; reason: 'mate' | 'capture' | 'stalemate' | 'material' | 'repetition' | 'fifty'; }

/** Ein eigener Zug: Ausgang davor und danach und die Züge, die ihn gehalten hätten. */
export interface DuelMove { ply: number; no: number; san: string; before: Outcome; after: Outcome; right: string[]; legal: number; }

const moveNumber = (fen: string) => Number(fen.split(' ')[5]);

/**
 * Übungspartie mit Figuren auf beiden Seiten gegen einen Bot, der den theoretischen Wert jeder Stellung kennt. Die Quelle
 * antwortet asynchron und darf ausfallen: {@link advance} ist wiederholbar und macht dort weiter, wo es stehen blieb.
 */
export class DuelGame {
  private readonly chess: Chess;
  /** Urteil zur Stellung auf dem Brett, solange es da ist. */
  private verdict: Verdict | null = null;
  private last: JudgedMove | null = null;
  private generation = 0;
  takebacks = 0;
  readonly played: DuelMove[] = [];
  /** Der letzte eigene Zug hat das Ergebnis verschlechtert; der Bot wartet auf „weiter“ oder „noch einmal“. */
  mistake: DuelMove | null = null;
  goal: DuelGoal | null = null;
  /** Züge der Gewinnerseite bis zum Matt bei bestem Spiel ab der Startstellung. */
  par: number | null = null;

  constructor(readonly start: DuelStart, private readonly oracle: EndgameOracle) { this.chess = new Chess(start.fen); }

  get fen(): string { return this.chess.fen(); }
  get turn(): 'w' | 'b' { return this.chess.turn(); }
  get inCheck(): boolean { return this.chess.inCheck(); }
  get moves(): Move[] { return this.chess.history({ verbose: true }); }
  get movesLeft(): number { return Math.ceil((100 - Number(this.chess.fen().split(' ')[4])) / 2); }
  get userToMove(): boolean { return this.turn === this.start.user; }
  /** Der Nutzer kann ziehen. */
  get ready(): boolean { return this.userToMove && !!this.verdict && !this.end; }

  get end(): DuelEnd | null {
    const c = this.chess, user = this.start.user;
    if (c.isCheckmate()) return { result: c.turn() === user ? 'lost' : 'won', reason: 'mate' };
    if (c.isStalemate()) return { result: 'drawn', reason: 'stalemate' };
    if (c.isInsufficientMaterial()) return { result: 'drawn', reason: 'material' };
    const last = this.moves.at(-1);
    if (last?.captured && this.last) {
      const outcome = last.color === user ? this.last.outcome : -this.last.outcome;
      return { result: outcome > 0 ? 'won' : outcome < 0 ? 'lost' : 'drawn', reason: 'capture' };
    }
    if (c.isThreefoldRepetition()) return { result: 'drawn', reason: 'repetition' };
    if (c.isDrawByFiftyMoves()) return { result: 'drawn', reason: 'fifty' };
    return null;
  }

  /** Aufgabe erfüllt? Beim Durchhalten gibt es kein „geschafft“, dort zählt {@link total}. */
  get passed(): boolean {
    const r = this.end?.result;
    return r === 'won' || (r === 'drawn' && this.goal !== 'win');
  }

  /** Züge der Gewinnerseite bis zum Matt: gespielte plus die, die nach dem letzten Schlagen noch fehlen. */
  get total(): number | null {
    const end = this.end;
    if (!end || end.result === 'drawn') return null;
    const winner = end.result === 'won' ? this.start.user : this.start.user === 'w' ? 'b' : 'w';
    const rest = end.reason === 'mate' ? 0 : this.last?.mate ?? null;
    return rest === null ? null : this.moves.filter(m => m.color === winner).length + rest;
  }

  /** Alle eigenen Züge, nach denen das Ergebnis schlechter war als davor. */
  get mistakes(): DuelMove[] { return this.played.filter(m => m.after < m.before); }

  dests(): Map<Square, Square[]> {
    const out = new Map<Square, Square[]>();
    if (!this.ready) return out;
    for (const m of this.verdict!.moves) out.set(m.from as Square, [...(out.get(m.from as Square) ?? []), m.to as Square]);
    return out;
  }

  /** Zug des Nutzers; `false`, wenn er nicht geht. Danach {@link advance}, außer {@link mistake} ist gesetzt. */
  play(from: string, to: string): boolean {
    const v = this.verdict, move = v?.moves.find(m => m.from === from && m.to === to);
    if (!this.ready || !v || !move) return false;
    const record: DuelMove = {
      ply: this.chess.history().length, no: moveNumber(this.chess.fen()), san: move.san, before: v.outcome, after: move.outcome,
      right: v.moves.filter(m => m.outcome === v.outcome).map(m => m.san), legal: v.moves.length,
    };
    this.apply(move);
    this.played.push(record);
    this.mistake = record.after < record.before ? record : null;
    return true;
  }

  /** Trotz des Fehlers weiterspielen. */
  goOn(): void { this.mistake = null; }

  /**
   * Bot ziehen lassen, falls er dran ist, und das Urteil für den Nutzer holen. Wirft {@link OracleUnavailable}, wenn die Quelle
   * nicht antwortet; ein zweiter Aufruf setzt fort. `false` = inzwischen wurde zurückgenommen.
   */
  async advance(random?: () => number): Promise<boolean> {
    const generation = this.generation;
    if (this.end) return true;
    this.verdict ??= await this.ask(generation);
    if (generation !== this.generation) return false;
    if (!this.goal) {
      const outcome = this.userToMove ? this.verdict!.outcome : -this.verdict!.outcome;
      this.goal = outcome > 0 ? 'win' : outcome < 0 ? 'resist' : 'hold';
      this.par = this.verdict!.mate;
    }
    if (this.userToMove) return true;
    const reply = chooseDuelMove(this.chess, this.verdict!, random);
    if (reply) this.apply(reply);
    if (this.end) return true;
    this.verdict = await this.ask(generation);
    return generation === this.generation;
  }

  private async ask(generation: number): Promise<Verdict | null> {
    const verdict = await this.oracle.judge(this.chess.fen());
    return generation === this.generation ? verdict : this.verdict;
  }

  private apply(move: JudgedMove): void {
    this.chess.move({ from: move.from, to: move.to });
    this.last = move;
    this.verdict = null;
  }

  get canTakeBack(): boolean { return this.played.length > 0; }

  /** Zurück vor einen eigenen Zug (Vorgabe: der letzte); danach {@link advance}. */
  takeBack(to: DuelMove | undefined = this.played.at(-1)): void {
    if (!to) return;
    this.generation++;
    while (this.chess.history().length > to.ply) this.chess.undo();
    this.played.splice(this.played.findIndex(m => m.ply === to.ply));
    this.verdict = null;
    this.last = null;
    this.mistake = null;
    this.takebacks++;
  }
}
