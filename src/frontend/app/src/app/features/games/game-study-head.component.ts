import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { LineStudyState } from '../analysis/line-study-session';

const ICONS: Record<LineStudyState, string> = {
  new: 'cloud_queue', loading: 'cloud_sync', saving: 'cloud_sync', saved: 'cloud_done', failed: 'cloud_off', loadFailed: 'cloud_off',
};

/**
 * Kopf der Zugliste an der eigenen Partie: „Züge · Eigene Analyse“ und ihr Speicherstand als Text. Gescheitert ist er ein Knopf zum
 * erneuten Versuch. Knöpfe des Aufrufers stehen rechts daneben.
 */
@Component({
  selector: 'app-game-study-head',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, TranslatePipe],
  template: `
    <span class="title">{{ 'games.study.tab.moves' | translate }}@if (state()) {<span class="what"> · {{ target() | translate }}</span>}</span>
    <span class="saving" role="status">
      @if (state(); as st) {
        @if (st === 'failed' || st === 'loadFailed') {
          <button type="button" class="state failed" (click)="retry.emit()">
            <mat-icon aria-hidden="true">{{ icons[st] }}</mat-icon><span>{{ 'games.study.state.' + st | translate }}</span>
          </button>
        } @else {
          <span class="state" [class]="st"><mat-icon aria-hidden="true">{{ icons[st] }}</mat-icon><span>{{ 'games.study.state.' + st | translate }}</span></span>
        }
      }
    </span>
    <ng-content />
  `,
  styles: [`
    :host { display: flex; align-items: center; gap: 4px 8px; min-height: 44px; padding: 2px 4px 2px 12px; box-sizing: border-box; font-size: 0.875rem; border-bottom: 1px solid color-mix(in srgb, currentColor 12%, transparent); }
    .title { flex: 1 1 auto; min-width: 0; font-weight: 600; }
    .what { font-weight: 400; color: var(--mat-sys-on-surface-variant); }
    .saving { min-width: 0; font-size: 0.8125rem; }
    .state { display: inline-flex; align-items: center; gap: 4px; text-align: left; line-height: 1.2; color: var(--mat-sys-on-surface-variant); }
    .state.saved { color: var(--rh-success); }
    .state mat-icon { flex: none; font-size: 18px; width: 18px; height: 18px; }
    button.state { min-height: 36px; padding: 0 4px; border: 0; background: none; font: inherit; cursor: pointer; text-decoration: underline; color: var(--rh-error); }
    @media (pointer: coarse) { button.state { min-height: 44px; } }
  `],
})
export class GameStudyHeadComponent {
  /** `null` = diese Partie hat keine eigene Analyse. */
  readonly state = input.required<LineStudyState | null>();
  /** Wohin gespeichert wird. */
  readonly target = input('games.ownAnalysis');
  readonly retry = output<void>();
  readonly icons = ICONS;
}
