import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, Injector, computed, inject, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCardModule } from '@angular/material/card';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { Chess } from 'chess.js';
import { Key } from 'chessground/types';
import { SanPipe } from '../../shared/chess/san.pipe';
import { HelpHintComponent } from '../../shared/help-hint/help-hint.component';
import { IconLabelDirective } from '../../shared/icon-label/icon-label.directive';
import { LoadErrorComponent } from '../../shared/load-error/load-error.component';
import { LoadingSpinnerComponent } from '../../shared/loading-spinner/loading-spinner.component';
import { MaiaEngineService } from '../analysis/maia/maia-engine.service';
import { TablebaseService } from '../analysis/tablebase.service';
import { PuzzleBoardComponent } from '../puzzles/puzzle-board.component';
import { BOT_STRENGTHS, BotStrength, chooseDuelMove, chooseHumanMove, chooseTrickyMove } from './endgame-duel-bot';
import { DuelChance, DuelEnd, DuelGame, DuelGoal, DuelMove, DuelStart } from './endgame-duel';
import { DuelKind, DuelSide, EndgameDuel, duelById, duelKey, duelStart, isDrawn } from './endgame-duels';
import { EndgameOracle, JudgedMove, OracleUnavailable, TableOracle, TablebaseOracle, Verdict } from './endgame-oracle';
import { keepFocus } from './endgame-focus';
import { duelGuide } from './endgame-guide';
import { EndgameGuideButtonComponent } from './endgame-guide-button.component';
import { EndgameGuideData } from './endgame-guide-dialog.component';
import { EndgameProgress, NO_PROGRESS } from './endgame-progress';
import { EndgameProgressComponent } from './endgame-progress.component';
import { EndgameSync } from './endgame-sync.service';
import { EndgameTablesService } from './endgame-tables.service';

/** Der eigene Zug soll zu sehen sein, bevor der Bot antwortet. */
export const DUEL_DELAY_MS = 400;
/** So oft fragt die Seite nach einem Ausfall der Endspiel-Datenbank von selbst nach, danach nur noch auf Knopfdruck. */
const RETRIES = 5;

const STRENGTHS: readonly BotStrength[] = ['medium', 'easy', 'strong'], SIDES: readonly DuelSide[] = ['strong', 'weak'], SWITCH = ['off', 'on'] as const;

/** Stärke des Bots → Lichess-Wertung, in der Maia zieht. */
const MAIA_ELO: Readonly<Record<BotStrength, number>> = { easy: 1000, medium: 1600, strong: 2200 };

interface View {
  fen: string;
  ready: boolean;
  userToMove: boolean;
  dests: Map<Key, Key[]>;
  lastMove?: [Key, Key];
  check: boolean;
  end: DuelEnd | null;
  passed: boolean;
  goal: DuelGoal | null;
  /** Was die Stellung jetzt verlangt; `goal` ist das Ziel der ganzen Partie. */
  task: DuelGoal | null;
  /** Dasselbe für den nächsten eigenen Zug; danach richtet sich der Platz für die Lagezeile. */
  nextTask: DuelGoal | null;
  tricked: boolean;
  /** Das Matt dauert länger, als die 50-Züge-Regel noch zulässt. */
  late: boolean;
  par: number | null;
  total: number | null;
  mistake: DuelMove | null;
  mistakes: DuelMove[];
  chances: DuelChance[];
  onlyMoves: { found: number; all: number };
  userMoves: number;
  movesLeft: number;
  takebacks: number;
  /** Ohne `white`, wenn Schwarz begann. */
  sans: { no: number; white?: string; black?: string }[];
}

/** Übung mit Figuren auf beiden Seiten, `/endgames/duel/:duel` (docs/frontend/endspieltrainer.md). */
@Component({
  selector: 'app-endgame-duel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MatButtonModule, MatButtonToggleModule, MatCardModule, MatIconModule, MatProgressBarModule, MatSlideToggleModule, TranslatePipe, SanPipe, HelpHintComponent,
    IconLabelDirective, LoadErrorComponent, LoadingSpinnerComponent, PuzzleBoardComponent, EndgameGuideButtonComponent, EndgameProgressComponent],
  templateUrl: './endgame-duel.component.html',
  styleUrl: './endgame-play.component.scss',
})
export class EndgameDuelComponent {
  private readonly tablesService = inject(EndgameTablesService);
  private readonly tablebase = inject(TablebaseService);
  private readonly router = inject(Router);
  private readonly sync = inject(EndgameSync);
  private readonly store = signal(this.sync.open());

  readonly duel = signal<EndgameDuel | null>(null);
  readonly side = signal<DuelSide>('strong');
  readonly kind = signal<DuelKind>('random');
  readonly kinds = computed(() => this.duel()?.kinds[this.side()] ?? []);
  readonly strength = signal<BotStrength>(this.store().choice('strength', STRENGTHS));
  protected readonly strengths = BOT_STRENGTHS;
  /** Remis-Endspiel: Stärke wählbar, der Bot darf danebengreifen. */
  readonly drawn = computed(() => { const d = this.duel(); return !!d && isDrawn(d, this.side(), this.kind()); });
  /** Anleitung zu dem, was gerade geübt wird. */
  protected readonly guide = computed<EndgameGuideData | null>(() => {
    const duel = this.duel(), side = this.side(), kind = this.kind();
    return duel && {
      unit: duelGuide(duel, side, kind), kind, mirrored: true,
      names: [`endgames.duels.${duel.id}.title`, `endgames.duels.${duel.id}.${side}`, `endgames.kinds.${kind}.title`],
    };
  });
  readonly start = signal<DuelStart | null>(null);
  readonly view = signal<View | null>(null);
  readonly failed = signal(false);
  /** Die Endspiel-Datenbank antwortet nicht: `busy` = sie bremst uns, `down` = Ausfall, `given-up` = es fragt nur noch der Knopf. */
  readonly waiting = signal<'busy' | 'down' | 'given-up' | null>(null);
  /** Hinter der Zugnummer: eigene Züge als Schwarz „1… Ke6“, als Weiß „1. Ke6“. */
  protected readonly dots = computed(() => this.start()?.user === 'b' ? '… ' : '. ');
  readonly progress = computed(() => {
    this.sync.revision();
    return this.duel() ? this.store().of(this.key()) : NO_PROGRESS;
  });
  readonly result = signal<{ saved: boolean; newBest: boolean } | null>(null);

  readonly tricky = signal(this.store().choice('tricky', SWITCH) === 'on');
  /** Tricks helfen nur einem Bot, der nicht ohnehin gewonnen steht. */
  readonly canTrick = computed(() => this.kind() !== 'anyway' && !this.resisting());
  /** Der trickreiche Bot kennt keine Stufen. */
  readonly noStrength = computed(() => this.tricky() && this.canTrick());
  /** Verlorene Stellung: Es zählt, wie lange der Nutzer durchhält. */
  readonly resisting = computed(() => !!this.duel()?.local && this.side() === 'weak' && this.kind() !== 'critical');
  protected readonly maia = inject(MaiaEngineService);
  readonly human = signal(this.store().choice('human', SWITCH) === 'on');
  protected readonly maiaElo = computed(() => MAIA_ELO[this.strength()]);

  /** Wem die laufende Übung zählt: dem Konto, das sie begonnen hat. */
  private played = this.store();
  private oracle: EndgameOracle | null = null;
  private game: DuelGame | null = null;
  private timer?: ReturnType<typeof setTimeout>;
  private retries = 0;
  /** Nummer der laufenden Frage an Bot und Datenbank, 0 = keine. */
  private asking = 0;
  private asked = 0;
  private readonly injector = inject(Injector);
  private readonly status = viewChild<ElementRef<HTMLElement>>('status');

  constructor() {
    inject(ActivatedRoute).paramMap.pipe(takeUntilDestroyed()).subscribe(p => {
      const duel = duelById(p.get('duel'));
      if (duel) void this.open(duel); else void this.router.navigate(['/endgames'], { replaceUrl: true });
    });
    inject(DestroyRef).onDestroy(() => { clearTimeout(this.timer); this.game = null; this.duel.set(null); this.maia.release(); });
  }

  async open(duel: EndgameDuel): Promise<void> {
    clearTimeout(this.timer);
    this.game = null;
    this.duel.set(duel);
    this.failed.set(false);
    this.view.set(null);
    const store = this.account();
    this.side.set(store.choice(`${duel.id}:side`, SIDES));
    this.kind.set(store.choice(`${duel.id}:${this.side()}`, duel.kinds[this.side()]));
    try {
      if (duel.local) {
        const tables = await this.tablesService.loadQueenRook();
        if (this.duel() !== duel) return;
        this.oracle = new TableOracle(tables);
      } else this.oracle = new TablebaseOracle(this.tablebase);
      this.prepareMaia();
      this.newPosition();
    } catch { if (this.duel() === duel) this.failed.set(true); }
  }

  setSide(side: DuelSide): void {
    const duel = this.duel()!, store = this.account();
    this.side.set(side);
    store.setChoice(`${duel.id}:side`, side);
    this.kind.set(store.choice(`${duel.id}:${side}`, duel.kinds[side]));
    this.prepareMaia();
    this.place();
  }

  setKind(kind: DuelKind): void {
    const store = this.account();
    this.kind.set(kind);
    // Die Seite mitschreiben: sonst stellte die nächste Stellung eine inzwischen vom Konto gekommene Seite ein.
    store.setChoice(`${this.duel()!.id}:side`, this.side());
    store.setChoice(`${this.duel()!.id}:${this.side()}`, kind);
    this.prepareMaia();
    this.place();
  }

  /** Gilt ab dem nächsten Zug des Bots. */
  setStrength(strength: BotStrength): void {
    this.strength.set(strength);
    this.account().setChoice('strength', strength);
  }

  setTricky(on: boolean): void {
    this.tricky.set(on);
    this.account().setChoice('tricky', on ? 'on' : 'off');
  }

  setHuman(on: boolean): void {
    this.human.set(on);
    this.account().setChoice('human', on ? 'on' : 'off');
    this.prepareMaia();
  }

  /** Liegt das Modell schon auf dem Gerät, startet es; sonst fragt die Karte vor dem Laden (46 MB). */
  private prepareMaia(): void { if (this.human() && this.kind() === 'anyway') void this.maia.prepare(); }

  private async botMove(chess: Chess, verdict: Verdict, random?: () => number): Promise<JudgedMove | null> {
    const strength = this.strength();
    if (this.kind() === 'anyway' && this.human() && this.maia.status() === 'ready' && verdict.outcome === 0) {
      const uci = await this.maia.chooseMove(chess.fen(), this.maiaElo()).catch(() => null);
      const move = verdict.moves.find(m => m.from + m.to === uci);
      if (move) return move;
    }
    if (this.tricky() && this.canTrick()) return chooseTrickyMove(chess, verdict, this.oracle!, random);
    return this.drawn() ? chooseHumanMove(chess, verdict, strength, random) : chooseDuelMove(chess, verdict, random);
  }

  /** Für alles, was neu beginnt oder gespeichert wird: das jetzt angemeldete Konto. */
  private account(): EndgameProgress {
    const store = this.sync.current(this.store());
    this.store.set(store);
    return store;
  }

  /** Was inzwischen vom Konto kam, gilt ab hier und nie mitten in einer Partie. */
  newPosition(): void {
    const store = this.account(), arrived = store.takeArrived(), duel = this.duel()!;
    if (arrived('strength')) this.strength.set(store.choice('strength', STRENGTHS));
    if (arrived('tricky')) this.tricky.set(store.choice('tricky', SWITCH) === 'on');
    if (arrived('human')) this.human.set(store.choice('human', SWITCH) === 'on');
    const side = arrived(`${duel.id}:side`);
    if (side) this.side.set(store.choice(`${duel.id}:side`, SIDES));
    if (side || arrived(`${duel.id}:${this.side()}`)) this.kind.set(store.choice(`${duel.id}:${this.side()}`, duel.kinds[this.side()]));
    this.prepareMaia();
    this.place();
  }

  private place(): void { this.begin(duelStart(this.duel()!, this.side(), this.kind(), this.oracle instanceof TableOracle ? this.oracle : null, Math.random, this.start()?.fen)); }
  samePosition(): void { this.begin({ ...this.start()! }); }

  private begin(start: DuelStart): void {
    this.played = this.account();
    this.start.set(start);
    this.result.set(null);
    this.game = new DuelGame(start, this.oracle!, (c, v, r) => this.botMove(c, v, r));
    this.advance();
  }

  private key(): string { return duelKey(this.duel()!, this.side(), this.kind()); }

  onMove(move: { orig: Key; dest: Key }): void {
    if (!this.game?.play(move.orig, move.dest)) return;
    if (this.game.mistake && !this.game.end) this.refresh(); else this.advance(DUEL_DELAY_MS);
  }

  goOn(): void { this.game!.goOn(); this.advance(); }

  takeBack(to?: DuelMove): void {
    this.game!.takeBack(to);
    this.result.set(null);
    this.advance();
  }

  /** Was der Fehler verschenkte und wie es jetzt steht; vorsichtiger, wenn die 50-Züge-Regel dem Matt zuvorkommen kann. */
  protected lostKey(m: DuelMove): string { return m.before === 1 ? (m.beforeLate ? 'endgames.lostWinLate' : 'endgames.lostWin') : m.afterLate ? 'endgames.lostDrawLate' : 'endgames.lostDraw'; }
  protected nowKey(m: DuelMove): string { return m.after === 0 ? (m.beforeLate ? 'endgames.lateWas' : 'endgames.nowDraw') : m.afterLate ? 'endgames.late' : 'endgames.nowLost'; }

  /** Für Knöpfe, die mit dem Druck verschwinden können. */
  protected keepFocus(): void { keepFocus(this.injector, this.status); }

  /** Bot antworten lassen und das nächste Urteil holen, immer auf Wunsch des Nutzers; bei einem Ausfall fragt die Seite später nach. */
  advance(delay = 0): void {
    clearTimeout(this.timer);
    this.retries = 0;
    this.waiting.set(null);
    this.refresh();
    if (this.game!.end) { this.finish(); return; }
    if (delay) this.timer = setTimeout(() => void this.step(), delay); else void this.step();
  }

  /** „Wiederholen“: Der Hinweis weicht sofort „Stellung wird geprüft“. Läuft gerade eine Nachfrage von selbst, zählt deren Antwort. */
  retry(): void {
    clearTimeout(this.timer);
    this.retries = 0;
    this.waiting.set(null);
    if (!this.asking) void this.step();
  }

  private async step(): Promise<void> {
    const game = this.game!, id = this.asking = ++this.asked;
    try {
      const current = await game.advance();
      if (!current || this.game !== game) return;
      this.retries = 0;
      this.keepFocus();
      this.waiting.set(null);
      this.refresh();
      if (game.end) this.finish();
    } catch (e) {
      if (this.game !== game) return;
      this.refresh();
      if (!(e instanceof OracleUnavailable)) throw e;   // Programmfehler, kein Ausfall
      clearTimeout(this.timer);
      if (this.retries++ >= RETRIES) { this.waiting.set('given-up'); return; }
      this.waiting.set(e.rateLimited ? 'busy' : 'down');
      // Hinweis und Knopf bleiben während der Nachfrage stehen, erst die Antwort ändert sie.
      this.timer = setTimeout(() => void this.step(), e.rateLimited ? 60_000 : 15_000);
    } finally { if (this.asking === id) this.asking = 0; }
  }

  private finish(): void {
    const g = this.game!, total = g.total;
    if (this.result() || (!g.passed && g.goal !== 'resist')) return;
    const over = g.tricked || total === null || g.par === null || (g.goal !== 'win' && g.goal !== 'resist') ? null : Math.max(0, g.goal === 'win' ? total - g.par : g.par - total);
    this.result.set(this.played.recordMate(this.key(), over, g.takebacks === 0));
  }

  private refresh(): void {
    const g = this.game!, moves = g.moves, last = moves.at(-1);
    const sans: View['sans'] = [];
    for (const m of moves) {
      if (m.color === 'w' || !sans.length) sans.push({ no: Number(m.before.split(' ')[5]), white: m.color === 'w' ? m.san : undefined, black: m.color === 'b' ? m.san : undefined });
      else sans[sans.length - 1].black = m.san;
    }
    this.view.set({
      fen: g.fen, sans, ready: g.ready, userToMove: g.userToMove, end: g.end, passed: g.passed, goal: g.goal, task: g.task, nextTask: g.nextTask, tricked: g.tricked, late: g.late, par: g.par, total: g.total,
      dests: g.dests() as Map<Key, Key[]>,
      lastMove: last && [last.from, last.to],
      check: g.inCheck, mistake: g.mistake, mistakes: g.mistakes, chances: [...g.chances], onlyMoves: g.onlyMoves, userMoves: g.played.length, movesLeft: g.movesLeft, takebacks: g.takebacks,
    });
  }
}
