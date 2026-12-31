import { ChangeDetectionStrategy, Component, inject, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslatePipe } from '@ngx-translate/core';
import { IconLabelDirective } from '../../../shared/icon-label/icon-label.directive';
import { compactCount, popularityDatabaseKey, popularitySourceKey } from '../popularity-source.util';
import type { ExplorerPosition } from '../repertoire-explorer.service';
import { TreeDisplayService } from './tree-display.service';

/** Leiste über der Zugliste (breit): alles, was die Liste zeigt. ⚙ nennt die Quelle der Zahlen und führt zu ihrer Einstellung. */
@Component({
  selector: 'app-tree-list-bar',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatButtonToggleModule, MatIconModule, MatMenuModule, MatTooltipModule, TranslatePipe, IconLabelDirective],
  template: `
    <mat-button-toggle-group class="sort" [value]="display.sort()" (change)="display.setSort($event.value)" hideSingleSelectionIndicator="true"
                             [matTooltip]="'repertoire.mergedTree.sortBy' | translate" [attr.aria-label]="'repertoire.mergedTree.sortBy' | translate">
      <mat-button-toggle value="lines">{{ 'repertoire.mergedTree.sortLines' | translate }}</mat-button-toggle>
      <mat-button-toggle value="popularity">{{ 'repertoire.mergedTree.sortPopularity' | translate }}</mat-button-toggle>
      <mat-button-toggle value="evaluation">{{ 'repertoire.mergedTree.evaluation' | translate }}</mat-button-toggle>
    </mat-button-toggle-group>
    <span class="view-toggles">
      <button mat-icon-button type="button" class="database-toggle" [attr.aria-pressed]="display.databaseMovesOn()" [appIconLabel]="'repertoire.mergedTree.databaseMoves' | translate" (click)="display.toggleDatabaseMoves()">
        <mat-icon>storage</mat-icon>
      </button>
      <button mat-icon-button type="button" class="results-toggle" [attr.aria-pressed]="display.resultsOn()" [appIconLabel]="'repertoire.mergedTree.results' | translate" (click)="display.toggleResults()">
        <mat-icon>stacked_bar_chart</mat-icon>
      </button>
      <button mat-icon-button type="button" class="trend-toggle" [attr.aria-pressed]="display.trendOn()" [appIconLabel]="'repertoire.mergedTree.trend' | translate" (click)="display.toggleTrend()">
        <mat-icon>trending_up</mat-icon>
      </button>
      <button mat-icon-button type="button" class="evaluation-toggle" [attr.aria-pressed]="display.evaluationOn()" [appIconLabel]="'repertoire.mergedTree.evaluation' | translate" (click)="display.toggleEvaluation()">
        <mat-icon>exposure</mat-icon>
      </button>
      @if (settings()) {
        <button mat-icon-button type="button" class="pop-settings" [matMenuTriggerFor]="stats" [appIconLabel]="'repertoire.holes.settings.title' | translate">
          <mat-icon>settings</mat-icon>
        </button>
      }
    </span>
    <mat-menu #stats="matMenu">
      <button mat-menu-item type="button" class="stats-open" (click)="statistics.emit()">
        <mat-icon>tune</mat-icon>
        <span>{{ 'repertoire.holes.settings.title' | translate }}</span>
        @if (popularity(); as p) {
          <small class="source">
            @if (p.total > 0) {
              {{ 'repertoire.tree.popFrom' | translate: { source: sourceKey(p) | translate, db: databaseKey(p) | translate, count: compact(p.total) } }}
            } @else {
              {{ 'repertoire.tree.popNone' | translate }}
            }
          </small>
        }
        @if (filter(); as f) { <small class="source pop-filter">{{ f }}</small> }
      </button>
    </mat-menu>
  `,
  styles: [`
    :host { flex: none; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 4px 8px; padding: 4px 4px 4px 8px;
      border-bottom: 1px solid color-mix(in srgb, currentColor 12%, transparent); }
    .sort { --mat-button-toggle-height: 36px; }
    .view-toggles { display: flex; gap: 4px; }
    .view-toggles [aria-pressed='true'] { background: var(--mat-sys-secondary-container); color: var(--mat-sys-on-secondary-container); }
    .source { display: block; font-size: 0.8rem; line-height: 1.4; color: color-mix(in srgb, var(--rh-ink) 65%, transparent); white-space: normal; }
  `],
})
export class TreeListBarComponent {
  readonly display = inject(TreeDisplayService);
  readonly sourceKey = popularitySourceKey;
  readonly databaseKey = popularityDatabaseKey;
  readonly compact = compactCount;

  /** Statistik der gezeigten Stellung, für die Quellenangabe. */
  readonly popularity = input<ExplorerPosition | null>(null);
  /** Geltende Elo-/Tempo-Auswahl als Text. */
  readonly filter = input<string | null>(null);
  /** ⚙ zeigen; aus bei der Statistik eines Spielers. */
  readonly settings = input(true);
  readonly statistics = output<void>();
}
