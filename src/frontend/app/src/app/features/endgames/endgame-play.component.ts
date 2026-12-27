import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, Injector, computed, inject, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCardModule } from '@angular/material/card';
import { MatIconModule } from '@angular/material/icon';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { TranslatePipe } from '@ngx-translate/core';
import { DrawShape } from 'chessground/draw';
import { Key } from 'chessground/types';
import { SanPipe } from '../../shared/chess/san.pipe';
import { HelpHintComponent } from '../../shared/help-hint/help-hint.component';
import { IconLabelDirective } from '../../shared/icon-label/icon-label.directive';
import { LoadErrorComponent } from '../../shared/load-error/load-error.component';
import { LoadingSpinnerComponent } from '../../shared/loading-spinner/loading-spinner.component';
import { PuzzleBoardComponent } from '../puzzles/puzzle-board.component';
import { tipMove } from './endgame-bot';
import { keepFocus } from './endgame-focus';
import { themeGuide } from './endgame-guide';
import { EndgameGuideButtonComponent } from './endgame-guide-button.component';
import { EndgameGuideData } from './endgame-guide-dialog.component';
import { EndgameEnd, EndgameGame, LostMate, LostTime } from './endgame-game';
import { EndgameProgress, NO_PROGRESS } from './endgame-progress';
import { EndgameProgressComponent } from './endgame-progress.component';
import { EndgameStart, randomStart } from './endgame-start';
import { EndgameSync } from './endgame-sync.service';
import { EndgameTables } from './endgame-tables';
import { EndgameTablesService } from './endgame-tables.service';
import { EndgameStage, EndgameTheme, progressKey, themeById } from './endgame-themes';

/** So lange „denkt“ der Bot: der eigene Zug soll zu sehen sein, bevor die Antwort kommt. */
export const BOT_DELAY_MS = 400;

/** Kleines Kreuz auf einem gesperrten Feld: Form statt Farbe, damit es auch auf E-Ink zu lesen ist. */
const TAKEN = '<path d="M36 36 64 64M64 36 36 64" stroke="#8a1c1c" stroke-width="7" stroke-linecap="round" opacity="0.7"/>';

/** Ecken, in denen Läufer + Springer mattsetzen: die in der Feldfarbe des Läufers. */
const RIGHT_CORNERS: Record<'light' | 'dark', Key[]> = { light: ['a8', 'h1'], dark: ['a1', 'h8'] };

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
  /** Züge bis zum Remis durch die 50-Züge-Regel. */
  movesLeft: number;
  shapes: DrawShape[];
  /** Meldung zum letzten eigenen Zug, solange der Nutzer wieder am Zug ist. */
  escaped: LostTime | null;
  firstLoss: LostTime | null;
  /** Kein Matt mehr zu erzwingen: der Zug, der es vergab. */
  lostMate: LostMate | null;
}

/** Übung eines Themas, `/endgames/:theme`: Brett, Bot, Ergebnis (docs/frontend/endspieltrainer.md). */
@Component({
  selector: 'app-endgame-play',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MatButtonModule, MatButtonToggleModule, MatCardModule, MatIconModule, MatSlideToggleModule, TranslatePipe, SanPipe, HelpHintComponent,
    IconLabelDirective, LoadErrorComponent, LoadingSpinnerComponent, PuzzleBoardComponent, EndgameGuideButtonComponent, EndgameProgressComponent],
  templateUrl: './endgame-play.component.html',
  styleUrl: './endgame-play.component.scss',
})
export class EndgamePlayComponent {
  private readonly tablesService = inject(EndgameTablesService);
  private readonly router = inject(Router);
  private readonly sync = inject(EndgameSync);
  private readonly store = signal(this.sync.open());

  readonly theme = signal<EndgameTheme | null>(null);
  readonly failed = signal(false);
  readonly view = signal<View | null>(null);
  readonly start = signal<EndgameStart | null>(null);
  readonly hard = signal(this.store().hard);
  /** Einstellung geändert, während eine Partie läuft: sie gilt erst für die nächste Stellung. */
  readonly hardPending = computed(() => this.hard() !== this.playedHard() && !!this.view()?.userMoves && !this.view()?.end);
  readonly stage = signal<EndgameStage | null>(null);
  readonly progress = computed(() => {
    this.sync.revision();
    const theme = this.theme();
    return theme ? this.store().of(progressKey(theme, this.stage())) : NO_PROGRESS;
  });
  /** Anleitung zu dem, was gerade geübt wird. */
  protected readonly guide = computed<EndgameGuideData | null>(() => {
    const theme = this.theme(), stage = this.stage();
    return theme && {
      unit: themeGuide(theme, stage), kind: null, mirrored: !!stage,
      names: [`endgames.themes.${theme.id}.title`, ...(stage ? [`endgames.stages.${stage}.title`] : [])],
    };
  });
  readonly tip = signal(this.store().tip);
  readonly covered = signal(this.store().covered);
  readonly result = signal<{ saved: boolean; newBest: boolean } | null>(null);
  private readonly playedHard = signal(this.hard());
  private readonly injector = inject(Injector);
  private readonly status = viewChild<ElementRef<HTMLElement>>('status');

  /** Wem die laufende Übung zählt: dem Konto, das sie begonnen hat. */
  private played = this.store();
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
    this.stage.set(this.account().stage(theme));
    try {
      const tables = await this.tablesService.load(theme.material);
      if (this.theme() !== theme) return;   // inzwischen anderes Thema oder Seite verlassen
      this.tables = tables;
      this.newPosition();
    } catch { if (this.theme() === theme) this.failed.set(true); }
  }

  /** Für alles, was neu beginnt oder gespeichert wird: das jetzt angemeldete Konto. */
  private account(): EndgameProgress {
    const store = this.sync.current(this.store());
    this.store.set(store);
    return store;
  }

  /** Was inzwischen vom Konto kam, gilt ab hier und nie mitten in einer Partie. */
  newPosition(): void {
    const store = this.account(), arrived = store.takeArrived(), theme = this.theme()!;
    if (arrived('hard')) this.hard.set(store.hard);
    if (arrived('tip')) this.tip.set(store.tip);
    if (arrived('covered')) this.covered.set(store.covered);
    if (arrived(theme.id)) this.stage.set(store.stage(theme));
    this.place();
  }

  private place(): void {
    this.playedHard.set(this.hard());
    const stage = this.stage();
    this.begin(randomStart(this.tables![this.theme()!.material]!, !stage && this.hard(), Math.random, stage ?? 'free'));
  }

  samePosition(): void { this.begin({ ...this.start()! }); }

  private begin(start: EndgameStart): void {
    clearTimeout(this.botTimer);
    this.played = this.account();
    this.start.set(start);
    this.result.set(null);
    this.game = new EndgameGame(start, this.tables!);
    this.refresh();
  }

  setHard(hard: boolean): void {
    this.hard.set(hard);
    this.account().setHard(hard);
    if (this.view()?.userMoves === 0) this.place();
  }

  setStage(stage: EndgameStage): void {
    this.stage.set(stage);
    this.account().setStage(this.theme()!, stage);
    this.place();
  }

  setTip(tip: boolean): void {
    this.tip.set(tip);
    this.account().setTip(tip);
    this.refresh();
  }

  setCovered(covered: boolean): void {
    this.covered.set(covered);
    this.account().setCovered(covered);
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

  takeBack(no?: number): void {
    clearTimeout(this.botTimer);
    this.game?.takeBack(no);
    this.refresh();
  }

  /** Für Knöpfe, die mit dem Druck verschwinden können. */
  protected keepFocus(): void { keepFocus(this.injector, this.status); }

  private finish(): void {
    const game = this.game!;
    if (game.end === 'mate') {
      this.result.set(this.played.recordMate(progressKey(this.theme()!, this.stage()), game.userMoves - game.start.shortest, game.takebacks === 0));
    }
    this.refresh();
  }

  /** Markierungen der App: Patt → verwehrte Felder; sonst nach Wunsch gesperrte Felder und der Tipp. */
  private shapes(g: EndgameGame): DrawShape[] {
    if (g.end) return g.end === 'stalemate' ? g.coveredSquares().map(orig => ({ orig, brush: 'red' })) : [];
    const shapes: DrawShape[] = this.covered() ? g.takenSquares().map(orig => ({ orig, customSvg: { html: TAKEN } })) : [];
    if (this.tip() && this.stage()) {
      for (const orig of RIGHT_CORNERS[g.bishopColor]) shapes.push({ orig, brush: 'green' });
      const best = g.turn === 'w' ? tipMove(g.fen, this.tables!) : null;
      if (best) shapes.push({ orig: best.from, dest: best.to, brush: 'green' });
    }
    return shapes;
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
      movesLeft: g.movesLeft,
      shapes: this.shapes(g),
      escaped: g.turn === 'w' && !end ? g.escaped : null,
      // Am Ende erklärt der Text den letzten Zug schon selbst (Patt, Figur geschlagen).
      lostMate: g.turn === 'w' && !(end && g.lostMate?.last) ? g.lostMate : null,
      firstLoss: g.firstLoss,
    });
  }
}
