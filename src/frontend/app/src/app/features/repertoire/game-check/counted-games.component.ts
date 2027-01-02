import { moveNumber } from '../../../shared/chess/move-number';
import { DatePipe } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatChipsModule } from '@angular/material/chips';
import { MatIconModule } from '@angular/material/icon';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { RouterLink } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { finalize, forkJoin } from 'rxjs';
import { SnackbarService } from '../../../core/snackbar.service';
import { SanPipe } from '../../../shared/chess/san.pipe';
import { CountPipe } from '../../../shared/format/count';
import { formatResult } from '../../../shared/format/result';
import { HelpHintComponent } from '../../../shared/help-hint/help-hint.component';
import { IconLabelDirective } from '../../../shared/icon-label/icon-label.directive';
import { LoadErrorComponent } from '../../../shared/load-error/load-error.component';
import { LoadingSpinnerComponent } from '../../../shared/loading-spinner/loading-spinner.component';
import { CountRun, CountSettings, CountedGame, CountedGamesService, CountedMove } from './counted-games.service';
import { CHECK_SPEEDS } from './game-check.service';

/**
 * „Partien als Wiederholung“ `/repertoires/check/counted` (Issue #91): einschalten, eingrenzen und sehen, was gewertet wurde. Jede Änderung
 * gilt sofort. Eine Partie lässt sich zurücknehmen und wieder werten.
 */
@Component({
  selector: 'app-counted-games',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DatePipe, RouterLink, MatButtonModule, MatChipsModule, MatIconModule, MatSelectModule, MatSlideToggleModule, TranslatePipe, SanPipe, CountPipe,
    HelpHintComponent, IconLabelDirective, LoadErrorComponent, LoadingSpinnerComponent,
  ],
  templateUrl: './counted-games.component.html',
  styleUrls: ['./counted-games.component.scss'],
})
export class CountedGamesComponent implements OnInit {
  private readonly api = inject(CountedGamesService);
  private readonly snack = inject(SnackbarService);
  private readonly translate = inject(TranslateService);
  private readonly destroyRef = inject(DestroyRef);

  readonly speeds = CHECK_SPEEDS;
  readonly settings = signal<CountSettings | null>(null);
  readonly games = signal<CountedGame[]>([]);
  readonly total = signal(0);
  readonly failure = signal<unknown>(null);
  readonly saving = signal(false);
  readonly running = signal(false);
  readonly loadingMore = signal(false);
  /** Ohne Bedenkzeit wird nicht gespeichert. */
  readonly needSpeed = signal(false);
  readonly lastRun = signal<CountRun | null>(null);
  /** Partie, die gerade zurückgenommen oder wieder gewertet wird. */
  readonly busy = signal<number | null>(null);
  readonly chosen = computed(() => (this.settings()?.repertoires ?? []).filter(r => r.counts).map(r => r.id));
  /** Auswahl im offenen Feld; gespeichert wird beim Schließen. */
  picked: number[] | null = null;

  ngOnInit(): void { this.load(); }

  load(): void {
    this.failure.set(null);
    forkJoin([this.api.settings(), this.api.list()]).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: ([settings, list]) => { this.settings.set(settings); this.show(list); },
      error: error => this.failure.set(error ?? true),
    });
  }

  private show(list: { total: number; games: CountedGame[] }): void {
    this.games.set(list.games);
    this.total.set(list.total);
  }

  setEnabled(enabled: boolean): void { this.save({ enabled }, enabled); }
  setOnline(online: boolean): void { this.save({ online }); }

  setSpeeds(speeds: string[]): void {
    this.needSpeed.set(!speeds.length);
    if (speeds.length) this.save({ speeds: CHECK_SPEEDS.filter(s => speeds.includes(s)) });
  }

  setRepertoires(): void {
    const picked = this.picked;
    this.picked = null;
    const reps = this.settings()?.repertoires ?? [];
    if (picked && reps.some(r => r.counts !== picked.includes(r.id))) this.save({ repertoires: reps.map(r => ({ ...r, counts: picked.includes(r.id) })) });
  }

  private save(change: Partial<CountSettings>, thenRun = false): void {
    const before = this.settings();
    if (!before || this.saving()) return;
    this.saving.set(true);
    this.settings.set({ ...before, ...change });
    this.api.save({ ...before, ...change }).pipe(takeUntilDestroyed(this.destroyRef), finalize(() => this.saving.set(false))).subscribe({
      next: saved => { this.settings.set(saved); if (thenRun) this.run(); },
      error: () => { this.settings.set({ ...before }); this.snack.info(this.translate.instant('repertoire.gameCheck.hideFailed')); },
    });
  }

  run(): void {
    if (this.running()) return;
    this.running.set(true);
    this.lastRun.set(null);
    this.api.run().pipe(takeUntilDestroyed(this.destroyRef), finalize(() => this.running.set(false))).subscribe({
      next: run => {
        this.lastRun.set(run);
        if (run.games) this.api.list().pipe(takeUntilDestroyed(this.destroyRef)).subscribe(list => this.show(list));
      },
      error: () => this.snack.info(this.translate.instant('repertoire.countedGames.runFailed')),
    });
  }

  more(): void {
    this.loadingMore.set(true);
    this.api.list(this.games().length).pipe(takeUntilDestroyed(this.destroyRef), finalize(() => this.loadingMore.set(false))).subscribe({
      next: list => {
        // Kam inzwischen eine Partie dazu, verschiebt sich die Liste: keine doppelt zeigen.
        const known = new Set(this.games().map(g => g.id));
        this.games.update(games => [...games, ...list.games.filter(g => !known.has(g.id))]);
        this.total.set(list.total);
      },
      error: () => this.snack.info(this.translate.instant('repertoire.countedGames.failed')),
    });
  }

  toggle(game: CountedGame): void {
    if (this.busy() !== null) return;
    this.busy.set(game.id);
    this.api.setCounted(game.id, !game.counted).pipe(takeUntilDestroyed(this.destroyRef), finalize(() => this.busy.set(null))).subscribe({
      next: saved => {
        this.games.update(games => games.map(g => (g.id === saved.id ? saved : g)));
        if (saved.kept) this.snack.info(this.translate.instant(saved.kept === 1 ? 'repertoire.countedGames.keptOne' : 'repertoire.countedGames.kept', { count: saved.kept }));
      },
      error: () => this.snack.info(this.translate.instant('repertoire.gameCheck.hideFailed')),
    });
  }

  mistakes(game: CountedGame): CountedMove[] { return game.moves.filter(m => !m.right); }
  advanced(game: CountedGame): number { return game.moves.filter(m => m.right).length; }
  number(move: CountedMove): string { return moveNumber(Math.ceil(move.ply / 2), move.ply % 2 === 1); }
  players(game: CountedGame): string { return `${game.white?.trim() || '?'} – ${game.black?.trim() || '?'}`; }
  result(game: CountedGame): string { return formatResult(game.result); }
}
