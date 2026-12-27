import { Chess, Move, Square } from 'chess.js';
import { chooseDuelMove, drawsAtOnce } from './endgame-duel-bot';
import { EndgameOracle, JudgedMove, Outcome, Verdict } from './endgame-oracle';

/** `goal` nur, wenn das Ziel nicht aus der Stellung folgt („trotzdem gewinnen“ in einer Remisstellung). */
export interface DuelStart { fen: string; user: 'w' | 'b'; goal?: DuelGoal; }

/**
 * Was die Stellung verlangt: gewinnen, das Remis halten oder in verlorener Stellung möglichst lange durchhalten; `try` = in
 * einer Remisstellung gegen einen fehlbaren Gegner auf Gewinn spielen.
 */
export type DuelGoal = 'win' | 'hold' | 'resist' | 'try';

/** Der Bot hat in einer Remisstellung danebengegriffen: ab hier war gewonnen. */
export interface DuelChance { ply: number; no: number; san: string; }

/** Wählt den Zug des Bots; austauschbar für fehlbare Gegner. `chess` ist eine eigene Kopie samt Zugfolge, er darf darauf ziehen. */
export type DuelBot = (chess: Chess, verdict: Verdict, random?: () => number) => JudgedMove | null | Promise<JudgedMove | null>;

/** Ende der Übung aus Sicht des Nutzers. `capture` = eine Figur fiel, der Rest ist entschieden oder klar remis. */
export interface DuelEnd { result: 'won' | 'drawn' | 'lost'; reason: 'mate' | 'capture' | 'stalemate' | 'material' | 'repetition' | 'fifty'; }

/** Ein eigener Zug: Ausgang davor und danach und die Züge, die ihn gehalten hätten. */
export interface DuelMove {
  ply: number; no: number; san: string; before: Outcome; after: Outcome; right: string[]; legal: number;
  /** Der Gewinn davor bzw. der des Gegners danach dauert länger, als die 50-Züge-Regel zulässt ({@link tooLong}). */
  beforeLate: boolean; afterLate: boolean;
}

const moveNumber = (fen: string) => Number(fen.split(' ')[5]);

/**
 * Reicht die 50-Züge-Regel nicht bis zum Matt? Das Urteil kennt ihren Zähler nicht. Nur eine Näherung: Fällt vorher eine Figur,
 * beginnt er neu. Ein Matt im letzten erlaubten Zug zählt noch.
 */
function tooLong(fen: string, v: { outcome: Outcome; mate: number | null }): boolean {
  return v.outcome !== 0 && v.mate !== null && v.mate * 2 - (v.outcome > 0 ? 1 : 0) > 100 - Number(fen.split(' ')[4]);
}

const DECIDES = /[x#]/;
/** Halbzüge, die nach diesem Zug bis zum Schlagen oder Matt fehlen; ohne `dtz` höchstens die bis zum Matt. */
const plies = (m: JudgedMove): number => m.dtz != null ? Math.abs(m.dtz) : m.mate !== null ? m.mate * 2 : Infinity;
/**
 * Schafft der Gegner nach diesem Zug den Gewinn vor der 50-Züge-Regel? `clock` = Zähler nach dem Zug. `dtz` kann um einen Halbzug
 * zu klein sein, darum gilt erst eine Summe unter 100 als sicher; was sofort fällt, fällt immer.
 */
const inTime = (m: JudgedMove, clock: number): boolean => plies(m) <= 1 || plies(m) + clock < 100;

/**
 * Dasselbe Urteil mit dem Ausgang `expected`. Gefragt wird ohne den Zähler der 50-Züge-Regel, darum kann ein Gewinn, der eben noch
 * zu lang war („cursed“, gilt als remis), einen Zug später als Gewinn erscheinen, ohne dass jemand einen Fehler machte. Echte Fehler
 * bleiben welche: Schlagen und Matt werden nie umgewertet, und ein Zug, nach dem der Gegner es doch rechtzeitig schafft, verliert.
 */
function pin(v: Verdict, expected: Outcome, clock: number): Verdict {
  const worse = v.outcome < expected;
  const real = (m: JudgedMove) => expected === 0 && (DECIDES.test(m.san) || (m.outcome < 0 && inTime(m, clock + 1)));
  // Ein Zug muss das Ergebnis halten, sonst wäre jeder ein Fehler: notfalls der, der am längsten hält, möglichst ohne Schlagen.
  const quiet = v.moves.filter(m => !DECIDES.test(m.san)), pool = quiet.length ? quiet : v.moves;
  const longest = worse && v.moves.every(real) ? Math.max(...pool.map(plies)) : null;
  const moves = v.moves.map(m => {
    if (real(m) && !(pool.includes(m) && plies(m) === longest)) return m;
    const outcome = worse ? (m.outcome === v.outcome ? expected : m.outcome) : Math.min(m.outcome, expected) as Outcome;
    return outcome === m.outcome ? m : { ...m, outcome, mate: null };
  });
  return { outcome: expected, mate: null, moves };
}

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
  /** Fehler des Bots in dieser Partie. */
  readonly chances: DuelChance[] = [];
  /** Stellungen, deren Urteil {@link pin} festhielt: gilt auch nach dem Zurücknehmen. */
  private readonly pinned = new Map<string, Verdict>();
  /** Halbzüge, an denen der Bot einen trickreichen Zug wählte. */
  private readonly tricks: number[] = [];
  /** Der letzte eigene Zug hat das Ergebnis verschlechtert; der Bot wartet auf „weiter“ oder „noch einmal“. */
  mistake: DuelMove | null = null;
  goal: DuelGoal | null = null;
  /** Züge der Gewinnerseite bis zum Matt bei bestem Spiel ab der Startstellung. */
  par: number | null = null;

  constructor(readonly start: DuelStart, private readonly oracle: EndgameOracle, private readonly bot: DuelBot = chooseDuelMove) { this.chess = new Chess(start.fen); }

  get fen(): string { return this.chess.fen(); }
  get turn(): 'w' | 'b' { return this.chess.turn(); }
  get inCheck(): boolean { return this.chess.inCheck(); }
  get moves(): Move[] { return this.chess.history({ verbose: true }); }
  get movesLeft(): number { return Math.ceil((100 - Number(this.chess.fen().split(' ')[4])) / 2); }
  get userToMove(): boolean { return this.turn === this.start.user; }
  /** In dieser Partie fiel ein trickreicher Zug: Der Vergleich mit dem besten Spiel gilt dann nicht. */
  get tricked(): boolean { return this.tricks.length > 0; }

  /**
   * Was die Stellung auf dem Brett jetzt verlangt; nach einem Fehler anders als {@link goal}, das für die Wertung bleibt. Eine
   * Chance bei „trotzdem gewinnen“ verrät es nicht.
   */
  get task(): DuelGoal | null {
    return this.ready ? this.taskAt(this.verdict!.outcome) : null;
  }

  /** {@link task} schon, während der Bot zieht: was der letzte eigene Zug übrig ließ. Greift der Bot daneben, kommt es anders. */
  get nextTask(): DuelGoal | null {
    const last = this.played.at(-1);
    return this.task ?? (last ? this.taskAt(last.after) : this.goal ?? this.start.goal ?? null);
  }

  private taskAt(outcome: Outcome): DuelGoal {
    if (outcome < 0) return 'resist';
    if (this.goal === 'try') return 'try';
    return outcome > 0 ? 'win' : 'hold';
  }

  /** Das Matt dauert länger, als die 50-Züge-Regel zulässt. Bei „trotzdem gewinnen“ still, sonst verriete es die Chance. */
  get late(): boolean { return this.ready && this.task !== 'try' && tooLong(this.fen, this.verdict!); }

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
    return r === 'won' || (r === 'drawn' && this.goal !== 'win' && this.goal !== 'try');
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

  /** Stellungen, in denen genau ein Zug das Ergebnis hielt: gefunden von allen. */
  get onlyMoves(): { found: number; all: number } {
    const only = this.played.filter(m => m.right.length === 1 && m.legal > 1 && m.before > -1);
    return { found: only.filter(m => m.after === m.before).length, all: only.length };
  }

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
    // Was ein Zug wirklich ergibt: Beendet er die Partie sofort remis, zählt das und nicht das Urteil der Quelle.
    const result = new Map(v.moves.map(m => [m, drawsAtOnce(this.chess, m) ? 0 : m.outcome] as const));
    // Hält kein Zug den Gewinn mehr (der 100. Halbzug ohne Matt), hat ihn auch dieser nicht vergeben.
    const before = Math.min(v.outcome, Math.max(...result.values())) as Outcome;
    const record: DuelMove = {
      ply: this.chess.history().length, no: moveNumber(this.chess.fen()), san: move.san, before, after: result.get(move)!,
      right: v.moves.filter(m => result.get(m) === before).map(m => m.san), legal: v.moves.length,
      beforeLate: tooLong(this.fen, v), afterLate: false,
    };
    this.apply(move);
    record.afterLate = tooLong(this.fen, { outcome: -move.outcome as Outcome, mate: move.mate });
    this.played.push(record);
    this.mistake = record.after < record.before ? record : null;
    return true;
  }

  /** Trotz des Fehlers weiterspielen. */
  goOn(): void { this.mistake = null; }

  /**
   * Bot ziehen lassen, falls er dran ist, und das Urteil für den Nutzer holen. Wirft {@link OracleUnavailable}, wenn die Quelle
   * nicht antwortet; ein zweiter Aufruf setzt fort. `false` = inzwischen wurde zurückgenommen, auch ein Fehler zählt dann nicht mehr.
   */
  async advance(random?: () => number): Promise<boolean> {
    const generation = this.generation;
    try { return await this.proceed(generation, random); }
    catch (e) {
      if (generation !== this.generation) return false;
      throw e;
    }
  }

  private async proceed(generation: number, random?: () => number): Promise<boolean> {
    if (this.end) return true;
    this.verdict ??= await this.ask(generation);
    if (generation !== this.generation) return false;
    if (!this.goal) {
      const outcome = this.userToMove ? this.verdict!.outcome : -this.verdict!.outcome;
      this.goal = this.start.goal ?? (outcome > 0 ? 'win' : outcome < 0 ? 'resist' : 'hold');
      this.par = this.verdict!.mate;
    }
    if (this.userToMove) return true;
    const before = this.verdict!.outcome;
    const reply = await this.bot(this.copy(), this.verdict!, random);
    if (generation !== this.generation) return false;
    if (reply) {
      if (before === 0 && reply.outcome < 0 && !drawsAtOnce(this.chess, reply)) this.chances.push({ ply: this.chess.history().length, no: moveNumber(this.chess.fen()), san: reply.san });
      if (reply.tricky) this.tricks.push(this.chess.history().length);
      this.apply(reply);
    }
    if (this.end) return true;
    this.verdict = await this.ask(generation);
    return generation === this.generation;
  }

  /** Brett samt Zugfolge (Wiederholungen) für den Bot: Er rechnet asynchron, währenddessen kann der Nutzer zurücknehmen. */
  private copy(): Chess {
    const board = new Chess(this.start.fen);
    for (const san of this.chess.history()) board.move(san);
    return board;
  }

  private async ask(generation: number): Promise<Verdict | null> {
    const fen = this.fen, expected = this.last && 0 - this.last.outcome as Outcome, known = this.pinned.get(fen);
    // Auf einem anderen Weg hierher kann ein anderes Ergebnis gelten.
    if (known && (expected === null || known.outcome === expected)) return known;
    const verdict = await this.oracle.judge(fen);
    if (generation !== this.generation) return this.verdict;
    if (expected === null || verdict.outcome === expected) {
      this.pinned.delete(fen);
      return verdict;
    }
    const pinned = pin(verdict, expected, Number(fen.split(' ')[4]));
    this.pinned.set(fen, pinned);
    return pinned;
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
    while ((this.chances.at(-1)?.ply ?? -1) > to.ply) this.chances.pop();
    while ((this.tricks.at(-1) ?? -1) > to.ply) this.tricks.pop();
    this.verdict = null;
    this.last = null;
    this.mistake = null;
    this.takebacks++;
  }
}
