import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MatChipsModule } from '@angular/material/chips';
import { MatIconModule } from '@angular/material/icon';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { RouterLink } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { finalize } from 'rxjs';
import { SnackbarService } from '../../../core/snackbar.service';
import { ViewStateService } from '../../../core/view-state.service';
import { moveNumber, numberedLine } from '../../../shared/chess/move-number';
import { SanPipe } from '../../../shared/chess/san.pipe';
import { IsoDateFieldComponent } from '../../../shared/date-field/iso-date-field.component';
import { CountPipe } from '../../../shared/format/count';
import { formatResult } from '../../../shared/format/result';
import { HelpHintComponent } from '../../../shared/help-hint/help-hint.component';
import { IconLabelDirective } from '../../../shared/icon-label/icon-label.directive';
import { LoadErrorComponent } from '../../../shared/load-error/load-error.component';
import { LoadingSpinnerComponent } from '../../../shared/loading-spinner/loading-spinner.component';
import { BoardArrow, ChessBoardComponent } from '../../../shared/pgn-viewer/chess-board.component';
import { MergedTreePrefsService } from '../merged-tree/merged-tree-prefs.service';
import { DEFAULT_SCOPE, movesParam } from '../merged-tree/merged-tree.util';
import {
  CHECK_SPEEDS, CHECK_VIEW_KEY, CheckGame, CheckResult, CheckSettings, CheckSpot, GameCheckService, SpotKind, parseSettings, reviewFens,
} from './game-check.service';

/** So viele Stellen je Abschnitt auf einmal, jede mit Brett. */
export const SPOTS_PAGE = 10;
const KINDS: readonly SpotKind[] = ['own', 'opponent', 'end'];

/**
 * „Partien prüfen“ `/repertoires/check` (Issue #91): wo verlassen die eigenen Partien das Repertoire? Geprüft wird auf Knopfdruck
 * gegen die Auswahl des Gesamtbaums. Eigene Abweichungen, Züge des Gegners außerhalb des Repertoires und das Ende des Repertoires
 * stehen getrennt; nur die eigenen lassen sich wiederholen. Auf Wunsch kommen Partien von Lichess und chess.com dazu, ohne sie zu speichern.
 */
@Component({
  selector: 'app-game-check',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DatePipe, NgTemplateOutlet, RouterLink, MatButtonModule, MatChipsModule, MatIconModule, MatSlideToggleModule, TranslatePipe, SanPipe, CountPipe, IsoDateFieldComponent,
    HelpHintComponent, IconLabelDirective, LoadErrorComponent, LoadingSpinnerComponent, ChessBoardComponent,
  ],
  providers: [MergedTreePrefsService],
  templateUrl: './game-check.component.html',
  styleUrls: ['./game-check.component.scss'],
})
export class GameCheckComponent implements OnInit {
  private readonly api = inject(GameCheckService);
  private readonly prefs = inject(MergedTreePrefsService);
  private readonly viewState = inject(ViewStateService);
  private readonly snack = inject(SnackbarService);
  private readonly translate = inject(TranslateService);
  private readonly destroyRef = inject(DestroyRef);

  readonly speeds = CHECK_SPEEDS;
  readonly settings = signal<CheckSettings | null>(null);
  readonly result = signal<CheckResult | null>(this.api.result);
  readonly loading = signal(false);
  readonly failure = signal<unknown>(null);
  readonly showHidden = signal(false);
  /** Stelle, die gerade ausgeblendet oder wieder gezeigt wird. */
  readonly busy = signal<CheckSpot | null>(null);
  private readonly limits = signal<Record<SpotKind, number>>({ own: SPOTS_PAGE, opponent: SPOTS_PAGE, end: SPOTS_PAGE });
  /** War der gespeicherte Stand nicht lesbar, wird er nicht überschrieben. */
  private readable = false;

  readonly hiddenCount = computed(() => this.result()?.spots.filter(s => s.hidden).length ?? 0);
  /** Partien verlangt, aber für keine der beiden Plattformen steht ein Name im Profil. */
  readonly noNames = computed(() => { const o = this.result()?.online ?? []; return o.length > 0 && o.every(x => x.status === 'noName'); });
  readonly reviewCount = computed(() => reviewFens(this.result()).length);
  readonly sections = computed(() => KINDS.map(kind => {
    const all = (this.result()?.spots ?? []).filter(s => s.kind === kind && (this.showHidden() || !s.hidden));
    const spots = all.slice(0, this.limits()[kind]);
    return { kind, total: all.length, more: Math.min(SPOTS_PAGE, all.length - spots.length), spots };
  }).filter(s => s.total > 0));

  ngOnInit(): void {
    this.viewState.get<unknown>(CHECK_VIEW_KEY).pipe(takeUntilDestroyed(this.destroyRef)).subscribe(saved => {
      this.readable = saved !== undefined;
      this.settings.set(parseSettings(saved));
    });
  }

  setFrom(from: string): void { this.settings.update(s => s && { ...s, from }); }
  setSpeeds(speeds: string[]): void { this.settings.update(s => s && { ...s, speeds: CHECK_SPEEDS.filter(x => speeds.includes(x)) }); }

  setOnline(online: boolean): void { this.settings.update(s => s && { ...s, online }); }

  check(): void {
    const settings = this.settings();
    if (!settings?.from || !settings.speeds.length || this.loading()) return;
    this.loading.set(true);
    this.failure.set(null);
    if (this.readable) this.viewState.save(CHECK_VIEW_KEY, settings).subscribe();
    // Die Auswahl jedes Mal frisch: sie kann sich in einem anderen Fenster geändert haben.
    this.prefs.load().pipe(takeUntilDestroyed(this.destroyRef)).subscribe(scope => {
      const { include, exclude } = scope ?? DEFAULT_SCOPE;
      this.api.check({ ...settings, include, exclude })
        .pipe(takeUntilDestroyed(this.destroyRef), finalize(() => this.loading.set(false)))
        .subscribe({
          next: result => {
            this.limits.set({ own: SPOTS_PAGE, opponent: SPOTS_PAGE, end: SPOTS_PAGE });
            this.showHidden.set(false);
            this.result.set(result);
          },
          error: error => this.failure.set(error ?? true),
        });
    });
  }

  more(kind: SpotKind): void { this.limits.update(l => ({ ...l, [kind]: l[kind] + SPOTS_PAGE })); }

  toggleHidden(spot: CheckSpot): void {
    if (this.busy()) return;
    this.busy.set(spot);
    this.api.setHidden(spot, !spot.hidden).pipe(takeUntilDestroyed(this.destroyRef), finalize(() => this.busy.set(null))).subscribe({
      next: () => this.result.set(this.api.result),
      error: () => this.snack.info(this.translate.instant('repertoire.gameCheck.hideFailed')),
    });
  }

  /** Zugnummer vor dem gespielten Zug: „3.“ bzw. „3…“. */
  moveNumber(spot: CheckSpot): string {
    const parts = spot.fen.split(' ');
    return moveNumber(parts[5], parts[1] === 'w');
  }

  /** Der Zugweg mit Nummern, für die SAN-Pipe. */
  line(spot: CheckSpot): string { return numberedLine(null, spot.path); }

  /** Gespielter Zug rot, Züge des Repertoires grün. */
  arrows(spot: CheckSpot): BoardArrow[] {
    let list = this.arrowCache.get(spot);
    if (!list) {
      const arrow = (uci: string, brush: string) => ({ from: uci.slice(0, 2), to: uci.slice(2, 4), brush });
      list = [...spot.expected.map(e => arrow(e.uci, 'green')), arrow(spot.uci, 'red')];
      this.arrowCache.set(spot, list);
    }
    return list;
  }
  private readonly arrowCache = new WeakMap<CheckSpot, BoardArrow[]>();

  /** Mehrere Züge aus denselben Repertoires: jedes einmal genannt. */
  repertoires(spot: CheckSpot): string { return [...new Set(spot.expected.flatMap(e => e.repertoires.map(r => r.name)))].join(', '); }

  treeQuery(spot: CheckSpot): { moves: string | null; color: string } { return { moves: movesParam(spot.path) || null, color: spot.color }; }

  players(game: CheckGame): string { return `${game.white?.trim() || '?'} – ${game.black?.trim() || '?'}`; }
  gameResult(game: CheckGame): string { return formatResult(game.result); }
}
