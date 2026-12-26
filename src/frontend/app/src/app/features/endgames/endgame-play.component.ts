import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatIconModule } from '@angular/material/icon';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { TranslatePipe } from '@ngx-translate/core';
import { DrawShape } from 'chessground/draw';
import { Key } from 'chessground/types';
import { AuthService } from '../../core/auth.service';
import { SanPipe } from '../../shared/chess/san.pipe';
import { HelpHintComponent } from '../../shared/help-hint/help-hint.component';
import { IconLabelDirective } from '../../shared/icon-label/icon-label.directive';
import { LoadErrorComponent } from '../../shared/load-error/load-error.component';
import { LoadingSpinnerComponent } from '../../shared/loading-spinner/loading-spinner.component';
import { PuzzleBoardComponent } from '../puzzles/puzzle-board.component';
import { EndgameEnd, EndgameGame, LostTime } from './endgame-game';
import { EndgameProgress, NO_PROGRESS } from './endgame-progress';
import { EndgameProgressComponent } from './endgame-progress.component';
import { EndgameStart, randomStart } from './endgame-start';
import { EndgameTables } from './endgame-tables';
import { EndgameTablesService } from './endgame-tables.service';
import { EndgameTheme, themeById } from './endgame-themes';

/** So lange „denkt“ der Bot: der eigene Zug soll zu sehen sein, bevor die Antwort kommt. */
export const BOT_DELAY_MS = 400;

/** Kleines Kreuz auf einem gesperrten Feld: Form statt Farbe, damit es auch auf E-Ink zu lesen ist. */
const TAKEN = '<path d="M36 36 64 64M64 36 36 64" stroke="#8a1c1c" stroke-width="7" stroke-linecap="round" opacity="0.7"/>';

/** Was die Seite von der Partie zeigt; nach jeder Änderung neu gebaut. */
interface View {
  fen: string;
  userToMove: boolean;
  dests: Map<Key, Key[]>;
  lastMove?: [Key, Key];
  check: boolean;
  end: EndgameEnd | null;
  userMoves: number;
  sans: { no: number; white: string; black?: string }[];
  takebacks: number;
  canTakeBack: boolean;
  shapes: DrawShape[];
  /** Meldung zum letzten eigenen Zug, solange der Nutzer wieder am Zug ist. */
  escaped: LostTime | null;
  firstLoss: LostTime | null;
}

/** Übung eines Themas, `/endgames/:theme`: Brett, Bot, Ergebnis (docs/frontend/endspieltrainer.md). */
@Component({
  selector: 'app-endgame-play',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MatButtonModule, MatCardModule, MatIconModule, MatSlideToggleModule, TranslatePipe, SanPipe, HelpHintComponent,
    IconLabelDirective, LoadErrorComponent, LoadingSpinnerComponent, PuzzleBoardComponent, EndgameProgressComponent],
  templateUrl: './endgame-play.component.html',
  styleUrl: './endgame-play.component.scss',
})
export class EndgamePlayComponent {
  private readonly tablesService = inject(EndgameTablesService);
  private readonly router = inject(Router);
  private readonly store = new EndgameProgress(inject(AuthService).currentUser?.userId);

  readonly theme = signal<EndgameTheme | null>(null);
  readonly failed = signal(false);
  readonly view = signal<View | null>(null);
  readonly start = signal<EndgameStart | null>(null);
  readonly progress = signal(NO_PROGRESS);
  readonly hard = signal(this.store.hard);
  /** Einstellung geändert, während eine Partie läuft: sie gilt erst für die nächste Stellung. */
  readonly hardPending = computed(() => this.hard() !== this.playedHard() && !!this.view()?.userMoves && !this.view()?.end);
  readonly covered = signal(this.store.covered);
  readonly result = signal<{ saved: boolean; newBest: boolean } | null>(null);
  private readonly playedHard = signal(this.hard());

  private tables: EndgameTables | null = null;
  private game: EndgameGame | null = null;
  private botTimer?: ReturnType<typeof setTimeout>;

  constructor() {
    inject(ActivatedRoute).paramMap.pipe(takeUntilDestroyed()).subscribe(p => {
      const theme = themeById(p.get('theme'));
      if (theme) void this.open(theme); else void this.router.navigate(['/endgames'], { replaceUrl: true });
    });
    inject(DestroyRef).onDestroy(() => { clearTimeout(this.botTimer); this.theme.set(null); });
  }

  async open(theme: EndgameTheme): Promise<void> {
    clearTimeout(this.botTimer);
    this.theme.set(theme);
    this.failed.set(false);
    this.view.set(null);
    this.progress.set(this.store.of(theme.id));
    try {
      const tables = await this.tablesService.load(theme.material);
      if (this.theme() !== theme) return;   // inzwischen anderes Thema oder Seite verlassen
      this.tables = tables;
      this.newPosition();
    } catch { if (this.theme() === theme) this.failed.set(true); }
  }

  newPosition(): void {
    this.playedHard.set(this.hard());
    this.begin(randomStart(this.tables![this.theme()!.material]!, this.hard()));
  }

  samePosition(): void { this.begin({ ...this.start()! }); }

  private begin(start: EndgameStart): void {
    clearTimeout(this.botTimer);
    this.start.set(start);
    this.result.set(null);
    this.game = new EndgameGame(start, this.tables!);
    this.refresh();
  }

  setHard(hard: boolean): void {
    this.hard.set(hard);
    this.store.setHard(hard);
    if (this.view()?.userMoves === 0) this.newPosition();
  }

  setCovered(covered: boolean): void {
    this.covered.set(covered);
    this.store.setCovered(covered);
    this.refresh();
  }

  onMove(move: { orig: Key; dest: Key }): void {
    const game = this.game;
    if (!game?.play(move.orig, move.dest)) return;
    if (game.end) { this.finish(); return; }
    this.refresh();
    this.botTimer = setTimeout(() => {
      game.reply();
      if (game.end) this.finish(); else this.refresh();
    }, BOT_DELAY_MS);
  }

  takeBack(): void {
    clearTimeout(this.botTimer);
    this.game?.takeBack();
    this.refresh();
  }

  private finish(): void {
    const game = this.game!, theme = this.theme()!;
    if (game.end === 'mate') {
      this.result.set(this.store.recordMate(theme.id, game.userMoves - game.start.shortest, game.takebacks === 0));
      this.progress.set(this.store.of(theme.id));
    }
    this.refresh();
  }

  private refresh(): void {
    const g = this.game!;
    const moves = g.moves, end = g.end, last = moves.at(-1);
    const sans: View['sans'] = [];
    moves.forEach((m, i) => { if (i % 2 === 0) sans.push({ no: i / 2 + 1, white: m.san }); else sans[sans.length - 1].black = m.san; });
    this.view.set({
      fen: g.fen, end, sans,
      userToMove: g.turn === 'w',
      dests: g.dests() as Map<Key, Key[]>,
      lastMove: last && [last.from, last.to],
      check: g.inCheck,
      userMoves: g.userMoves,
      takebacks: g.takebacks,
      canTakeBack: g.canTakeBack,
      shapes: end === 'stalemate' ? g.coveredSquares().map(orig => ({ orig, brush: 'red' }))
        : this.covered() && !end ? g.takenSquares().map(orig => ({ orig, customSvg: { html: TAKEN } })) : [],
      escaped: g.turn === 'w' && !end ? g.escaped : null,
      firstLoss: g.firstLoss,
    });
  }
}
