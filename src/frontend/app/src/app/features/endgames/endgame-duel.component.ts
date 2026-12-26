import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCardModule } from '@angular/material/card';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { Key } from 'chessground/types';
import { AuthService } from '../../core/auth.service';
import { SanPipe } from '../../shared/chess/san.pipe';
import { HelpHintComponent } from '../../shared/help-hint/help-hint.component';
import { IconLabelDirective } from '../../shared/icon-label/icon-label.directive';
import { LoadErrorComponent } from '../../shared/load-error/load-error.component';
import { LoadingSpinnerComponent } from '../../shared/loading-spinner/loading-spinner.component';
import { TablebaseService } from '../analysis/tablebase.service';
import { PuzzleBoardComponent } from '../puzzles/puzzle-board.component';
import { BOT_STRENGTHS, BotStrength, chooseHumanMove } from './endgame-duel-bot';
import { DuelChance, DuelEnd, DuelGame, DuelGoal, DuelMove, DuelStart } from './endgame-duel';
import { DuelKind, DuelSide, EndgameDuel, duelById, duelKey, duelStart, isDrawn } from './endgame-duels';
import { EndgameOracle, OracleUnavailable, TableOracle, TablebaseOracle } from './endgame-oracle';
import { EndgameProgress, NO_PROGRESS } from './endgame-progress';
import { EndgameProgressComponent } from './endgame-progress.component';
import { QueenRookTable } from './endgame-queen-rook';
import { EndgameTablesService } from './endgame-tables.service';

/** Der eigene Zug soll zu sehen sein, bevor der Bot antwortet. */
export const DUEL_DELAY_MS = 400;
/** So oft fragt die Seite nach einem Ausfall der Endspiel-Datenbank von selbst nach, danach nur noch auf Knopfdruck. */
const RETRIES = 5;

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
  par: number | null;
  total: number | null;
  mistake: DuelMove | null;
  mistakes: DuelMove[];
  chances: DuelChance[];
  onlyMoves: { found: number; all: number };
  userMoves: number;
  movesLeft: number;
  takebacks: number;
  sans: { no: number; white: string; black?: string }[];
}

/** Übung mit Figuren auf beiden Seiten, `/endgames/duel/:duel` (docs/frontend/endspieltrainer.md). */
@Component({
  selector: 'app-endgame-duel',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MatButtonModule, MatButtonToggleModule, MatCardModule, MatIconModule, TranslatePipe, SanPipe, HelpHintComponent,
    IconLabelDirective, LoadErrorComponent, LoadingSpinnerComponent, PuzzleBoardComponent, EndgameProgressComponent],
  templateUrl: './endgame-duel.component.html',
  styleUrl: './endgame-play.component.scss',
})
export class EndgameDuelComponent {
  private readonly tablesService = inject(EndgameTablesService);
  private readonly tablebase = inject(TablebaseService);
  private readonly router = inject(Router);
  private readonly store = new EndgameProgress(inject(AuthService).currentUser?.userId);

  readonly duel = signal<EndgameDuel | null>(null);
  readonly side = signal<DuelSide>('strong');
  readonly kind = signal<DuelKind>('random');
  readonly kinds = computed(() => this.duel()?.kinds[this.side()] ?? []);
  readonly strength = signal<BotStrength>(this.store.choice('strength', ['medium', 'easy', 'strong']));
  protected readonly strengths = BOT_STRENGTHS;
  /** Remis-Endspiel: Stärke wählbar, der Bot darf danebengreifen. */
  readonly drawn = computed(() => { const d = this.duel(); return !!d && isDrawn(d, this.side(), this.kind()); });
  readonly start = signal<DuelStart | null>(null);
  readonly view = signal<View | null>(null);
  readonly failed = signal(false);
  /** Die Endspiel-Datenbank antwortet nicht: `busy` = sie bremst uns, sonst Ausfall. */
  readonly waiting = signal<'busy' | 'down' | null>(null);
  readonly progress = signal(NO_PROGRESS);
  readonly result = signal<{ saved: boolean; newBest: boolean } | null>(null);

  private oracle: EndgameOracle | null = null;
  private table: QueenRookTable | null = null;
  private game: DuelGame | null = null;
  private timer?: ReturnType<typeof setTimeout>;
  private retries = 0;

  constructor() {
    inject(ActivatedRoute).paramMap.pipe(takeUntilDestroyed()).subscribe(p => {
      const duel = duelById(p.get('duel'));
      if (duel) void this.open(duel); else void this.router.navigate(['/endgames'], { replaceUrl: true });
    });
    inject(DestroyRef).onDestroy(() => { clearTimeout(this.timer); this.game = null; this.duel.set(null); });
  }

  async open(duel: EndgameDuel): Promise<void> {
    clearTimeout(this.timer);
    this.game = null;
    this.duel.set(duel);
    this.failed.set(false);
    this.view.set(null);
    this.side.set(this.store.choice<DuelSide>(`${duel.id}:side`, ['strong', 'weak']));
    this.kind.set(this.store.choice(`${duel.id}:${this.side()}`, duel.kinds[this.side()]));
    try {
      if (duel.local) {
        const tables = await this.tablesService.loadQueenRook();
        if (this.duel() !== duel) return;
        this.table = tables.qr;
        this.oracle = new TableOracle(tables);
      } else this.oracle = new TablebaseOracle(this.tablebase);
      this.newPosition();
    } catch { if (this.duel() === duel) this.failed.set(true); }
  }

  setSide(side: DuelSide): void {
    const duel = this.duel()!;
    this.side.set(side);
    this.store.setChoice(`${duel.id}:side`, side);
    this.kind.set(this.store.choice(`${duel.id}:${side}`, duel.kinds[side]));
    this.newPosition();
  }

  setKind(kind: DuelKind): void {
    this.kind.set(kind);
    this.store.setChoice(`${this.duel()!.id}:${this.side()}`, kind);
    this.newPosition();
  }

  /** Gilt ab dem nächsten Zug des Bots. */
  setStrength(strength: BotStrength): void {
    this.strength.set(strength);
    this.store.setChoice('strength', strength);
  }

  newPosition(): void { this.begin(duelStart(this.duel()!, this.side(), this.kind(), this.table, Math.random, this.start()?.fen)); }
  samePosition(): void { this.begin({ ...this.start()! }); }

  private begin(start: DuelStart): void {
    this.start.set(start);
    this.result.set(null);
    this.progress.set(this.store.of(this.key()));
    this.game = new DuelGame(start, this.oracle!, this.drawn() ? (c, v, r) => chooseHumanMove(c, v, this.strength(), r) : undefined);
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

  /** Bot antworten lassen und das nächste Urteil holen; bei einem Ausfall später noch einmal. */
  advance(delay = 0): void {
    clearTimeout(this.timer);
    this.waiting.set(null);
    this.refresh();
    if (this.game!.end) { this.finish(); return; }
    if (delay) this.timer = setTimeout(() => void this.step(), delay); else void this.step();
  }

  /** „Erneut versuchen“. */
  retry(): void { this.retries = 0; this.advance(); }

  private async step(): Promise<void> {
    const game = this.game!;
    try {
      const current = await game.advance();
      if (!current || this.game !== game) return;
      this.retries = 0;
      this.refresh();
      if (game.end) this.finish();
    } catch (e) {
      if (this.game !== game) return;
      this.refresh();
      const busy = e instanceof OracleUnavailable && e.rateLimited;
      this.waiting.set(busy ? 'busy' : 'down');
      clearTimeout(this.timer);
      if (this.retries++ < RETRIES) this.timer = setTimeout(() => { this.waiting.set(null); void this.step(); }, busy ? 60_000 : 15_000);
    }
  }

  private finish(): void {
    const g = this.game!, total = g.total;
    if (this.result() || (!g.passed && g.goal !== 'resist')) return;
    const over = total === null || g.par === null || (g.goal !== 'win' && g.goal !== 'resist') ? null : Math.max(0, g.goal === 'win' ? total - g.par : g.par - total);
    this.result.set(this.store.recordMate(this.key(), over, g.takebacks === 0));
    this.progress.set(this.store.of(this.key()));
  }

  private refresh(): void {
    const g = this.game!, moves = g.moves, last = moves.at(-1);
    const sans: View['sans'] = [];
    for (const m of moves) {
      if (m.color === 'w' || !sans.length) sans.push({ no: Number(m.before.split(' ')[5]), white: m.color === 'w' ? m.san : '…', black: m.color === 'b' ? m.san : undefined });
      else sans[sans.length - 1].black = m.san;
    }
    this.view.set({
      fen: g.fen, sans, ready: g.ready, userToMove: g.userToMove, end: g.end, passed: g.passed, goal: g.goal, par: g.par, total: g.total,
      dests: g.dests() as Map<Key, Key[]>,
      lastMove: last && [last.from, last.to],
      check: g.inCheck, mistake: g.mistake, mistakes: g.mistakes, chances: [...g.chances], onlyMoves: g.onlyMoves, userMoves: g.played.length, movesLeft: g.movesLeft, takebacks: g.takebacks,
    });
  }
}
