import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslatePipe } from '@ngx-translate/core';
import { IconLabelDirective } from '../../shared/icon-label/icon-label.directive';
import { ShortcutKeyPipe } from '../../shared/shortcuts/shortcut-key.pipe';
import { LineStudyState } from '../analysis/line-study-session';

const ICONS: Record<LineStudyState, string> = {
  new: 'cloud_queue', loading: 'cloud_sync', saving: 'cloud_sync', saved: 'cloud_done', failed: 'cloud_off', loadFailed: 'cloud_off',
};

/**
 * Kopf der Zugliste an der eigenen Partie. Zwei getrennte Schalter: die Live-Engine rechnet die Stellung, „Bewertungen“ zeigt die
 * gespeicherte Auswertung. Rechts der Speicherstand der eigenen Analyse: immer sichtbar, solange alles gut geht als Symbol;
 * gescheitert ist er ein Knopf mit Text zum erneuten Versuch.
 */
@Component({
  selector: 'app-game-study-head',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatIconModule, MatTooltipModule, TranslatePipe, IconLabelDirective, ShortcutKeyPipe],
  template: `
    <button mat-icon-button type="button" class="live-toggle" [class.on]="live()" [attr.aria-pressed]="live()" (click)="toggleLive.emit()"
            [attr.aria-keyshortcuts]="'engine' | shortcutKey: true" [appIconLabel]="'games.live.engineMenu' | translate"><mat-icon>memory</mat-icon></button>
    <button mat-icon-button type="button" class="evals-toggle" [class.on]="evals()" [attr.aria-pressed]="evals()" (click)="toggleEvals.emit()"
            [attr.aria-keyshortcuts]="'evals' | shortcutKey: true" [appIconLabel]="'games.study.evals' | translate"><mat-icon>{{ evals() ? 'visibility' : 'visibility_off' }}</mat-icon></button>
    @if (state(); as st) {
    <span class="title">{{ 'games.ownAnalysis' | translate }}</span>
    <span class="saving" role="status">
      @if (st === 'failed' || st === 'loadFailed') {
        <button type="button" class="state failed" (click)="retry.emit()">
          <mat-icon aria-hidden="true">{{ icons[st] }}</mat-icon><span>{{ 'games.study.state.' + st | translate }}</span>
        </button>
      } @else {
        <span class="state" [matTooltip]="'games.study.state.' + st | translate"><mat-icon aria-hidden="true">{{ icons[st] }}</mat-icon><span class="cdk-visually-hidden">{{ 'games.study.state.' + st | translate }}</span></span>
      }
    </span>
    }
  `,
  styles: [`
    :host { display: flex; align-items: center; gap: 4px; padding: 2px 8px 2px 4px; font-size: 0.8rem; border-bottom: 1px solid color-mix(in srgb, currentColor 12%, transparent); }
    [mat-icon-button] { --mat-icon-button-state-layer-size: 44px; flex: none; width: 44px; height: 44px; padding: 10px; }
    .on { color: var(--rh-accent); background: color-mix(in srgb, var(--rh-accent) 16%, transparent); }
    .title { flex: 1; min-width: 0; margin-left: 4px; font-weight: 600; }
    .saving { min-width: 0; }
    .state { position: relative; display: inline-flex; align-items: center; gap: 4px; text-align: left; line-height: 1.2; color: var(--mat-sys-on-surface-variant); }
    .state mat-icon { flex: none; font-size: 18px; width: 18px; height: 18px; }
    button.state { min-height: 36px; padding: 0 4px; border: 0; background: none; font: inherit; cursor: pointer; text-decoration: underline; color: var(--rh-error); }
    @media (pointer: coarse) { button.state { min-height: 44px; } }
  `],
})
export class GameStudyHeadComponent {
  /** `null` = diese Partie hat keine eigene Analyse. */
  readonly state = input.required<LineStudyState | null>();
  readonly live = input(false);
  readonly evals = input(false);
  readonly toggleLive = output<void>();
  readonly toggleEvals = output<void>();
  readonly retry = output<void>();
  readonly icons = ICONS;
}
