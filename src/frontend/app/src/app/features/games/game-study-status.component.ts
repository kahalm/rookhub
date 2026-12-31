import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslatePipe } from '@ngx-translate/core';
import { LineStudyState } from '../analysis/line-study-session';

const ICONS: Record<LineStudyState, string> = {
  new: 'cloud_queue', loading: 'cloud_sync', saving: 'cloud_sync', saved: 'cloud_done', failed: 'cloud_off', loadFailed: 'cloud_off',
};

/** Speicherstand der eigenen Analyse über der Zugliste: immer sichtbar, solange alles gut geht als Symbol;
 * gescheitert ist er ein Knopf mit Text zum erneuten Versuch. */
@Component({
  selector: 'app-game-study-status',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatTooltipModule, TranslatePipe],
  template: `
    <span class="title">{{ 'games.ownAnalysis' | translate }}</span>
    <span class="live" role="status">
      @if (state() === 'failed' || state() === 'loadFailed') {
        <button type="button" class="state failed" (click)="retry.emit()">
          <mat-icon aria-hidden="true">{{ icons[state()] }}</mat-icon><span>{{ 'games.study.state.' + state() | translate }}</span>
        </button>
      } @else {
        <span class="state" [matTooltip]="'games.study.state.' + state() | translate"><mat-icon aria-hidden="true">{{ icons[state()] }}</mat-icon><span class="cdk-visually-hidden">{{ 'games.study.state.' + state() | translate }}</span></span>
      }
    </span>
  `,
  styles: [`
    :host { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: 36px; padding: 0 10px; font-size: 0.8rem; }
    .title { font-weight: 600; white-space: nowrap; }
    .live { min-width: 0; }
    .state { position: relative; display: inline-flex; align-items: center; gap: 4px; text-align: left; line-height: 1.2; color: var(--mat-sys-on-surface-variant); }
    .state mat-icon { flex: none; font-size: 18px; width: 18px; height: 18px; }
    button.state { min-height: 36px; padding: 0 4px; border: 0; background: none; font: inherit; cursor: pointer; text-decoration: underline; color: var(--rh-error); }
    @media (pointer: coarse) { button.state { min-height: 44px; } }
  `],
})
export class GameStudyStatusComponent {
  readonly state = input.required<LineStudyState>();
  readonly retry = output<void>();
  readonly icons = ICONS;
}
