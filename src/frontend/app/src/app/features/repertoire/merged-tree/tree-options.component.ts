import { ChangeDetectionStrategy, Component, inject, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { SnackbarService } from '../../../core/snackbar.service';
import { openBoardLookDialog } from '../../../shared/board-look/board-look-button.component';
import { copyFen } from '../../../shared/board-tools/board-tools.component';
import { fullscreenSupported } from '../../../shared/fullscreen/fullscreen.util';
import { IconLabelDirective } from '../../../shared/icon-label/icon-label.directive';
import { TreeDisplayService } from './tree-display.service';
import { BoardEngineService } from '../../games/board-engine.service';
import { TreePlayerRoleComponent } from './tree-player-row.component';
import { PLAYER_YEARS, PlayerRole, TreePlayer } from './tree-player.util';

/** Reiter „Optionen“ (Handy): Brettwerkzeuge und alles, was breit im Seitenkopf und unter dem Brett steht. */
@Component({
  selector: 'app-tree-options',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatButtonToggleModule, MatIconModule, TranslatePipe, IconLabelDirective, TreePlayerRoleComponent],
  template: `
    <div class="row">
      <span class="label">{{ 'repertoire.mergedTree.boardRow' | translate }}</span>
      <button mat-icon-button type="button" class="opt-copy" (click)="copy()" [appIconLabel]="'ebooks.reader.copyFen' | translate">
        <mat-icon>content_copy</mat-icon>
      </button>
      <button mat-icon-button type="button" class="opt-flip" (click)="flip.emit()" [appIconLabel]="'ebooks.reader.flip' | translate">
        <mat-icon>cached</mat-icon>
      </button>
      <button mat-icon-button type="button" class="opt-look" (click)="look()" [appIconLabel]="'boardLook.open' | translate">
        <mat-icon>palette</mat-icon>
      </button>
      @if (canFullscreen) {
        <button mat-icon-button type="button" class="opt-fullscreen" (click)="fullscreen.emit()" [appIconLabel]="'common.fullscreen' | translate">
          <mat-icon>open_in_full</mat-icon>
        </button>
      }
      <ng-content />
    </div>
    @if (total() > 0) {
      @let counts = { selected: selected(), total: total() };
      <div class="row">
        <span class="label">{{ 'repertoire.mergedTree.repertoiresRow' | translate }}</span>
        <button mat-stroked-button type="button" class="choose" (click)="chooseRepertoires.emit()"
                [attr.aria-label]="'repertoire.mergedTree.button' | translate: counts">
          {{ 'repertoire.mergedTree.buttonShort' | translate: counts }}
        </button>
      </div>
      <div class="row">
        <span class="label">{{ 'repertoire.mergedTree.writeRow' | translate }}</span>
        <button mat-stroked-button type="button" class="write-target" (click)="chooseTarget.emit()">
          {{ writeName() ?? ('repertoire.mergedTree.writeNothing' | translate) }}
        </button>
      </div>
    }
    <div class="row">
      <span class="label">{{ 'repertoire.mergedTree.sortBy' | translate }}</span>
      <mat-button-toggle-group class="sort" [value]="display.sort()" (change)="display.setSort($event.value)" hideSingleSelectionIndicator="true"
                               [attr.aria-label]="'repertoire.mergedTree.sortBy' | translate">
        <mat-button-toggle value="lines">{{ 'repertoire.mergedTree.sortLines' | translate }}</mat-button-toggle>
        <mat-button-toggle value="popularity">{{ 'repertoire.mergedTree.sortPopularity' | translate }}</mat-button-toggle>
        <mat-button-toggle value="evaluation">{{ 'repertoire.mergedTree.evaluation' | translate }}</mat-button-toggle>
      </mat-button-toggle-group>
    </div>
    @if (playerFilter()) {
      <div class="row">
        <span class="label">{{ 'repertoire.mergedTree.player.row' | translate }}</span>
        <button mat-stroked-button type="button" class="opt-player" (click)="choosePlayer.emit()">
          {{ player()?.name ?? ('repertoire.mergedTree.player.everyone' | translate) }}
        </button>
      </div>
      @if (player(); as p) {
        <div class="row player-role">
          <span class="label">{{ 'repertoire.mergedTree.player.roleRow' | translate }}</span>
          <app-tree-player-role [role]="p.role" (roleChange)="roleChange.emit($event)" />
        </div>
        <div class="row">
          <span class="label">{{ 'repertoire.mergedTree.player.periodRow' | translate }}</span>
          <button mat-stroked-button type="button" class="all-years" (click)="toggleYears.emit()">
            {{ (p.allYears ? 'repertoire.mergedTree.player.allYears' : 'repertoire.mergedTree.player.lastYears') | translate: { years } }}
          </button>
        </div>
      }
    }
    <!-- Elo und Bedenkzeit gelten nur für die Statistik von allen. -->
    <div class="row">
      <span class="label">{{ 'repertoire.mergedTree.statsRow' | translate }}</span>
      <button mat-stroked-button type="button" class="opt-stats" [disabled]="player() !== null" (click)="statistics.emit()">{{ statsText() }}</button>
    </div>
    <button type="button" class="row switch database-toggle" [attr.aria-pressed]="display.databaseMovesOn()" (click)="display.toggleDatabaseMoves()">
      <span class="label">{{ 'repertoire.mergedTree.databaseMoves' | translate }}</span>
      <mat-icon>{{ display.databaseMovesOn() ? 'toggle_on' : 'toggle_off' }}</mat-icon>
    </button>
    <button type="button" class="row switch results-toggle" [attr.aria-pressed]="display.resultsOn()" (click)="display.toggleResults()">
      <span class="label">{{ 'repertoire.mergedTree.results' | translate }}</span>
      <mat-icon>{{ display.resultsOn() ? 'toggle_on' : 'toggle_off' }}</mat-icon>
    </button>
    <button type="button" class="row switch trend-toggle" [attr.aria-pressed]="display.trendOn()" (click)="display.toggleTrend()">
      <span class="label">{{ 'repertoire.mergedTree.trend' | translate }}</span>
      <mat-icon>{{ display.trendOn() ? 'toggle_on' : 'toggle_off' }}</mat-icon>
    </button>
    <button type="button" class="row switch evaluation-toggle" [attr.aria-pressed]="display.evaluationOn()" (click)="display.toggleEvaluation()">
      <span class="label">{{ 'repertoire.mergedTree.evaluation' | translate }}</span>
      <mat-icon>{{ display.evaluationOn() ? 'toggle_on' : 'toggle_off' }}</mat-icon>
    </button>
    <button type="button" class="row switch engine-toggle" [attr.aria-pressed]="engine.on()" (click)="engine.toggle()">
      <span class="label">{{ 'repertoire.mergedTree.engine' | translate }}</span>
      <mat-icon>{{ engine.on() ? 'toggle_on' : 'toggle_off' }}</mat-icon>
    </button>
    <button type="button" class="row switch arrows-toggle" [attr.aria-pressed]="display.arrowsOn()" (click)="display.toggleArrows()">
      <span class="label">{{ 'repertoire.tree.arrows' | translate }}</span>
      <mat-icon>{{ display.arrowsOn() ? 'toggle_on' : 'toggle_off' }}</mat-icon>
    </button>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .row { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 8px; min-height: 56px; padding: 4px 12px; box-sizing: border-box;
      border-bottom: 1px solid color-mix(in srgb, currentColor 12%, transparent); }
    .label { flex: 1 1 auto; }
    .row [mat-icon-button] { --mat-icon-button-state-layer-size: 44px; }
    .row [mat-stroked-button] { min-height: 44px; max-width: 100%; }
    .write-target ::ng-deep .mdc-button__label, .opt-player ::ng-deep .mdc-button__label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .sort { --mat-button-toggle-height: 44px; }
    .switch { width: 100%; border-width: 0 0 1px; background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }
    .switch mat-icon { flex: none; font-size: 36px; width: 36px; height: 36px; color: var(--mat-sys-on-surface-variant); }
    .switch[aria-pressed='true'] mat-icon { color: var(--mat-sys-primary); }
    .switch:focus-visible { outline: 2px solid var(--mat-sys-primary); outline-offset: -2px; }
  `],
})
export class TreeOptionsComponent {
  /** Stellung für „FEN kopieren“. */
  readonly fen = input.required<string>();
  readonly selected = input(0);
  /** Lesbare Repertoires; 0 = noch keine bekannt, dann fehlen Auswahl und Schreibziel. */
  readonly total = input(0);
  readonly writeName = input<string | null>(null);
  /** Geltende Auswahl der Zugstatistik. */
  readonly statsText = input('');
  /** Darf die Statistik auf einen Spieler umgestellt werden? */
  readonly playerFilter = input(false);
  readonly player = input<TreePlayer | null>(null);

  readonly flip = output<void>();
  readonly fullscreen = output<void>();
  readonly chooseRepertoires = output<void>();
  readonly chooseTarget = output<void>();
  readonly statistics = output<void>();
  readonly choosePlayer = output<void>();
  readonly roleChange = output<PlayerRole>();
  readonly toggleYears = output<void>();

  readonly display = inject(TreeDisplayService);
  readonly engine = inject(BoardEngineService);
  readonly years = PLAYER_YEARS;
  readonly canFullscreen = fullscreenSupported();
  private readonly dialog = inject(MatDialog);
  private readonly snackbar = inject(SnackbarService);
  private readonly translate = inject(TranslateService);

  copy(): void { copyFen(this.fen(), this.snackbar, this.translate); }
  look(): void { openBoardLookDialog(this.dialog); }
}
