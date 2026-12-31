import { Chess } from 'chess.js';
import type { Key } from 'chessground/types';
import type { MergedTreeMove, MergedTreeResult } from '../../../core/repertoire.service';
import { judgeMove, sameMove, SolverColor } from '../../../shared/chess/line-solver';
import { normalizeFen } from '../position-filter.util';
import { displacedMoves } from './merged-tree.util';
import type { TrainerClock } from '../repertoire-trainer-state';
import { ADVANCE_MS, browserClock, HINT_PLAYED_MS, OPP_MOVE_DELAY_MS } from '../repertoire-trainer-state';

export type MergedTrainPhase = 'LOADING' | 'OPP' | 'ASK' | 'GOOD' | 'WRONG' | 'HINT' | 'END' | 'DONE' | 'ERROR';

/** Deckel je Weg, gezählt ab der Startstellung. */
export const MAX_PATH_PLIES = 60;
/** So viele Halbzüge wird im Voraus geladen. */
const PREFETCH_PLIES = 2;

/** Eine Stellung, an der der Nutzer falsch lag oder die Lösung sehen wollte. */
export interface MergedTrainMistake {
  fen: string;
  lastMove?: [Key, Key];
  /** Die richtigen Züge (SAN). */
  solutions: string[];
}

interface Node { fen: string; lastMove?: [Key, Key]; }

/**
 * „Stellungen üben" (C-004): Tiefensuche durch den Gesamtbaum. Der Nutzer zieht an seinen Stellungen (richtig ist jeder Zug
 * der Auswahl außer `variationOnly` und den vom eigenen Zug verdrängten, {@link displacedMoves}), der Gegner wählt unter den noch nicht durchgespielten Folgestellungen die mit den
 * meisten Linien. Jede Stellung kommt einmal dran (`normalizeFen`); eine schon besuchte beendet den Weg, das fängt auch die
 * Zugwiederholung. Nach dem Wegende (`END`) führt {@link next} zur letzten Gegnerverzweigung zurück. Ohne Angular.
 *
 * <p>Die Antworten des Baums werden je Stellung gemerkt und zwei Halbzüge im Voraus geholt. Farbe und Auswahl stecken in
 * `load`: ändern sie sich, braucht es eine neue Sitzung.</p>
 */
export class MergedTrainSession {
  phase: MergedTrainPhase = 'LOADING';
  /** Die angezeigte Stellung — bei `WRONG`/`HINT` samt dem Zug des Nutzers bzw. der gezeigten Lösung. */
  fen = new Chess().fen();
  lastMove?: [Key, Key];
  color: SolverColor = 'w';
  /** Zählt je neuer Aufgabe hoch (Start, neuer Weg nach dem Wegende, nächste Stellung bei „Nochmal üben“), nicht je Zug:
   *  daran merkt das Brett (`[taskKey]`), dass es wieder ungedreht stehen soll. */
  task = 0;
  /** Gestellte Fragen (Stellungen). */
  questions = 0;
  /** Je falsch beantworteter Stellung ein Eintrag; die Länge ist die Fehlerzahl. */
  mistakes: MergedTrainMistake[] = [];
  /** `WRONG` nach „Lösung zeigen": alle richtigen Züge (SAN), sonst leer. */
  solutions: string[] = [];
  /** `GOOD`: der Zug ist nur über eine Zugumstellung bekannt. */
  transposition = false;
  /** `HINT`: warum der Zug nicht zählt — nur in einer Variante, oder vom eigenen Zug verdrängt. */
  hint: 'variationOnly' | 'displaced' = 'variationOnly';
  /** `HINT` bei `displaced`: die eigenen Züge (SAN). */
  ownMoves: string[] = [];

  /** Züge, die an einer eigenen Stellung nicht zählen; die Seite nimmt die Entscheidungen dazu. */
  resting: (answer: MergedTreeResult, color: SolverColor, fen: string) => readonly MergedTreeMove[] = (answer, color, fen) => displacedMoves(answer.moves, color, fen);

  private path: Node[] = [{ fen: this.fen }];
  private visited = new Set<string>();
  /** „Nochmal üben" und {@link startWith}: die abzufragenden Stellungen; sonst `null`. */
  private review: Node[] | null = null;
  private reviewIndex = 0;
  private results = new Map<string, MergedTreeResult>();
  private pending = new Map<string, Promise<MergedTreeResult>>();
  private timer: unknown = null;
  /** Generation: Antworten und Timer eines verlassenen Stands zählen nicht. */
  private epoch = 0;
  /** Der Zug des Nutzers steht noch auf dem Brett. */
  private moveShown = false;
  private mistakeNoted = false;

  constructor(private readonly load: (fen: string) => Promise<MergedTreeResult>,
              private readonly changed: () => void,
              private readonly clock: TrainerClock = browserClock) {}

  /** Das Brett nimmt Züge an. */
  get playable(): boolean { return this.phase === 'ASK' || (this.phase === 'HINT' && !this.moveShown); }
  get canPractise(): boolean { return this.phase === 'DONE' && this.mistakes.length > 0; }

  /** Schon an der Startstellung gibt es nichts zu fragen. */
  get empty(): boolean { return this.phase === 'END' && !this.review && this.questions === 0 && this.path.length === 1; }

  start(fen: string, color: SolverColor, lastMove?: [Key, Key]): void {
    this.color = color;
    this.review = null;
    this.reset();
    this.visited.clear();
    this.path = [{ fen: new Chess(fen).fen(), lastMove }];
    this.task++;
    this.enter();
  }

  /** „Nochmal üben": nur die falsch beantworteten Stellungen, ohne Gegnerzüge und Fortsetzungen. */
  practise(): void {
    if (this.canPractise) this.ask(this.mistakes);
  }

  /** Nur diese Stellungen, jede für die Seite am Zug („Partien prüfen"). Ohne richtigen Zug wird eine übersprungen. */
  startWith(fens: readonly string[]): void {
    this.ask(fens.map(fen => ({ fen })));
  }

  private ask(positions: Node[]): void {
    this.review = positions;
    this.reviewIndex = -1;
    this.reset();
    this.nextPosition();
  }

  private nextPosition(): void {
    const item = this.review![++this.reviewIndex];
    if (!item) { this.finish(); return; }
    this.color = item.fen.split(' ')[1] as SolverColor;
    this.path = [item];
    this.task++;
    this.enter();
  }

  /** Zug vom Brett. */
  onMove(orig: string, dest: string, promotion?: string): void {
    if (!this.playable) return;
    const answer = this.answer();
    if (!answer) return;
    const chess = new Chess(this.node.fen);
    const solutions = this.solutionsOf(this.node.fen, answer);
    const accepted = [...solutions, ...this.acceptedOf(this.node.fen, answer).filter(m => !solutions.includes(m))];
    const [main, ...others] = accepted.map(m => ({ uci: m.uci }));
    const verdict = judgeMove(chess, main, others, orig, dest, promotion);
    if (verdict === 'illegal' || verdict === 'not-your-turn') return;
    const uci = orig + dest + (promotion ?? '');
    this.clearTimer();

    if (verdict !== 'wrong') {
      const move = accepted.find(m => m.uci === uci) ?? accepted.find(m => sameMove(uci, m.uci))!;
      this.transposition = move.transposition;
      this.moveShown = false;
      this.path.push(this.after(this.node.fen, move.uci));
      this.show(this.node);
      this.phase = 'GOOD';
      this.later(this.transposition ? ADVANCE_MS.tolerated : ADVANCE_MS.correct, () => this.advance());
      this.changed();
      return;
    }

    const mv = chess.move({ from: orig, to: dest, promotion: promotion ?? 'q' });
    this.show({ fen: chess.fen(), lastMove: [mv.from as Key, mv.to as Key] });
    this.moveShown = true;
    const displaced = this.resting(answer, this.color, this.node.fen).some(m => sameMove(uci, m.uci));
    if (displaced || answer.moves.some(m => m.variationOnly && sameMove(uci, m.uci))) {
      this.hint = displaced ? 'displaced' : 'variationOnly';
      this.ownMoves = displaced ? solutions.map(m => m.san) : [];
      this.phase = 'HINT';
      this.later(HINT_PLAYED_MS, () => { this.takeBack(); this.changed(); });
    } else {
      this.phase = 'WRONG';
      this.noteMistake(solutions);
    }
    this.changed();
  }

  /** „Nochmal" nach einem Fehlzug; nach einem Netzfehler „Erneut versuchen" an derselben Stelle. */
  retry(): void {
    if (this.phase === 'ERROR') { this.enter(); return; }
    if (this.phase !== 'WRONG' || this.solutions.length) return;
    this.takeBack();
    this.phase = 'ASK';
    this.changed();
  }

  /** „Lösung zeigen": zählt als Fehler, zeigt den Zug mit den meisten Linien auf dem Brett und nennt alle. */
  showSolution(): void {
    if (!this.playable && this.phase !== 'WRONG') return;
    const answer = this.answer();
    if (!answer || this.solutions.length) return;
    const solutions = this.solutionsOf(this.node.fen, answer);
    this.clearTimer();
    this.noteMistake(solutions);
    this.solutions = solutions.map(m => m.san);
    this.moveShown = true;
    this.show(this.after(this.node.fen, solutions[0].uci));
    this.phase = 'WRONG';
    this.changed();
  }

  /** „Weiter": nach der gezeigten Lösung entlang ihres ersten Zugs, am Wegende zur letzten Gegnerverzweigung. */
  next(): void {
    if (this.phase === 'WRONG' && this.solutions.length) {
      const answer = this.answer()!;
      this.path.push(this.after(this.node.fen, this.solutionsOf(this.node.fen, answer)[0].uci));
      this.show(this.node);
      this.advance();
    } else if (this.phase === 'END') {
      this.backtrack();
    }
  }

  /** Tippen/Leertaste: true, wenn es in dieser Phase etwas bewirkt hat. */
  tap(): boolean {
    if (this.empty) return false;
    if (this.phase === 'GOOD') { this.clearTimer(); this.advance(); }
    else if (this.phase === 'END' || (this.phase === 'WRONG' && this.solutions.length)) this.next();
    else if (this.phase === 'WRONG') this.retry();
    else if (this.phase === 'HINT' && this.moveShown) { this.clearTimer(); this.takeBack(); this.phase = 'ASK'; this.changed(); }
    else return false;
    return true;
  }

  /** „Beenden". */
  finish(): void {
    this.dispose();
    this.phase = 'DONE';
    this.changed();
  }

  dispose(): void { this.clearTimer(); this.epoch++; }

  private get node(): Node { return this.path[this.path.length - 1]; }
  private answer(): MergedTreeResult | undefined { return this.results.get(cacheKey(this.node.fen)); }
  private userTurn(fen: string): boolean { return fen.split(' ')[1] === this.color; }

  private reset(): void {
    this.dispose();
    this.questions = 0;
    this.mistakes = [];
  }

  /** Die Stellung am Ende des Wegs betreten. */
  private enter(): void {
    this.clearTimer();
    const node = this.node;
    this.show(node);
    this.solutions = [];
    this.transposition = false;
    this.moveShown = false;
    if (!this.review && (this.path.length > MAX_PATH_PLIES || this.visited.has(normalizeFen(node.fen)))) {
      this.end();
      return;
    }
    const known = this.answer();
    if (known) { this.arrive(known); return; }
    this.phase = 'LOADING';
    this.changed();
    const epoch = this.epoch;
    this.fetch(node.fen).then(
      answer => { if (epoch === this.epoch && this.node === node) this.arrive(answer); },
      () => {
        if (epoch !== this.epoch || this.node !== node) return;
        this.phase = 'ERROR';
        this.changed();
      },
    );
  }

  private arrive(answer: MergedTreeResult): void {
    this.visited.add(normalizeFen(this.node.fen));
    if (this.userTurn(this.node.fen)) {
      if (!this.acceptedOf(this.node.fen, answer).length) {
        if (this.review) this.nextPosition(); else this.end();
        return;
      }
      this.mistakeNoted = false;
      this.questions++;
      this.phase = 'ASK';
      this.changed();
    } else {
      this.opponent(answer);
    }
    if (!this.review) this.prefetch(this.node.fen, answer, PREFETCH_PLIES);
  }

  private opponent(answer: MergedTreeResult): void {
    const move = this.opponentChoice(this.node.fen, answer);
    if (!move) { this.end(); return; }
    this.phase = 'OPP';
    this.changed();
    this.later(OPP_MOVE_DELAY_MS, () => {
      this.path.push(this.after(this.node.fen, move.uci));
      this.enter();
    });
  }

  /** Nie nur-Varianten; unter den noch nicht durchgespielten Folgestellungen die mit den meisten Linien. */
  private opponentChoice(fen: string, answer: MergedTreeResult): MergedTreeMove | undefined {
    return this.acceptedOf(fen, answer)
      .filter(m => !this.visited.has(normalizeFen(this.after(fen, m.uci).fen)))
      .reduce<MergedTreeMove | undefined>((best, m) => (best && best.lineCount >= m.lineCount ? best : m), undefined);
  }

  /** Nach dem eigenen Zug: weiter im Weg bzw. beim Nochmal-Üben zur nächsten Stellung. */
  private advance(): void {
    if (this.review) this.nextPosition(); else this.enter();
  }

  private backtrack(): void {
    for (let i = this.path.length - 2; i >= 0; i--) {
      const node = this.path[i];
      const answer = this.results.get(cacheKey(node.fen));
      // Am Deckel: der Folgeknoten würde nie betreten (also nie „durchgespielt“) und käme sonst endlos wieder.
      if (i + 2 > MAX_PATH_PLIES || this.userTurn(node.fen) || !answer || !this.opponentChoice(node.fen, answer)) continue;
      this.path.length = i + 1;
      this.task++;
      this.show(node);
      this.opponent(answer);
      this.prefetch(node.fen, answer, PREFETCH_PLIES);
      return;
    }
    this.finish();
  }

  private end(): void {
    this.phase = 'END';
    this.changed();
  }

  /** Ohne nur-Varianten und ohne verdrängte Züge. Steht der eigene Zug nur in einer Variante, ist er trotzdem richtig:
   *  verdrängen allein beendet keine eigene Stellung. */
  private acceptedOf(fen: string, answer: MergedTreeResult): MergedTreeMove[] {
    const displaced = this.resting(answer, this.color, fen);
    const kept = answer.moves.filter(m => !displaced.includes(m));
    const main = kept.filter(m => !m.variationOnly);
    return main.length || !displaced.length ? main : kept;
  }

  /** Zugumstellungen sind nur dann die Lösung, wenn es nichts anderes gibt. */
  private solutionsOf(fen: string, answer: MergedTreeResult): MergedTreeMove[] {
    const accepted = this.acceptedOf(fen, answer);
    const written = accepted.filter(m => !m.transposition);
    return written.length ? written : accepted;
  }

  private after(fen: string, uci: string): Node {
    const chess = new Chess(fen);
    const mv = chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci.slice(4) || undefined });
    return { fen: chess.fen(), lastMove: [mv.from as Key, mv.to as Key] };
  }

  private show(node: Node): void {
    this.fen = node.fen;
    this.lastMove = node.lastMove;
  }

  private takeBack(): void {
    this.moveShown = false;
    this.show(this.node);
  }

  private noteMistake(solutions: MergedTreeMove[]): void {
    if (this.mistakeNoted) return;
    this.mistakeNoted = true;
    const { fen, lastMove } = this.node;
    this.mistakes = [...this.mistakes, { fen, lastMove, solutions: solutions.map(m => m.san) }];
  }

  /** Eine Antwort je Stellung; ein Fehlschlag wird nicht gemerkt. */
  private fetch(fen: string): Promise<MergedTreeResult> {
    const key = cacheKey(fen);
    const known = this.results.get(key);
    if (known) return Promise.resolve(known);
    let request = this.pending.get(key);
    if (!request) {
      request = new Promise<MergedTreeResult>(resolve => resolve(this.load(fen))).then(
        answer => { this.pending.delete(key); this.results.set(key, answer); return answer; },
        error => { this.pending.delete(key); throw error; },
      );
      this.pending.set(key, request);
    }
    return request;
  }

  /** Was als Nächstes drankommen kann: alle richtigen eigenen Züge, beim Gegner nur seine Wahl. */
  private prefetch(fen: string, answer: MergedTreeResult, plies: number): void {
    const choice = this.userTurn(fen) ? undefined : this.opponentChoice(fen, answer);
    const likely = this.userTurn(fen) ? this.acceptedOf(fen, answer) : choice ? [choice] : [];
    const epoch = this.epoch;
    for (const move of likely) {
      const next = this.after(fen, move.uci).fen;
      this.fetch(next).then(
        result => { if (epoch === this.epoch && plies > 1) this.prefetch(next, result, plies - 1); },
        () => { /* beim Betreten der Stellung wird erneut geladen */ },
      );
    }
  }

  private later(ms: number, then: () => void): void {
    const epoch = this.epoch;
    this.timer = this.clock.setTimeout(() => {
      this.timer = null;
      if (epoch === this.epoch) then();
    }, ms);
  }

  private clearTimer(): void {
    if (this.timer !== null) { this.clock.clearTimeout(this.timer); this.timer = null; }
  }
}

/** Mit dem e.p.-Feld: daraus entstehen Züge. */
function cacheKey(fen: string): string { return fen.split(' ').slice(0, 4).join(' '); }
