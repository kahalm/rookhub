import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { ThemeProgress } from './endgame-progress';

/** Fortschritt eines Themas als eine leise Zeile: gelöst und bester Abstand zum kürzesten Matt. */
@Component({
  selector: 'app-endgame-progress',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, TranslatePipe],
  host: { '[class.open]': '!progress().solved' },
  template: `
    @if (progress().solved) {
      <mat-icon class="done" aria-hidden="true">check_circle</mat-icon>
    }
    <span class="rh-dots">
      @if (label()) { <span>{{ label() }}</span> }
      @if (progress().solved) {
        <span>{{ 'endgames.' + texts() + '.solved' | translate: { count: progress().solved } }}</span>
        @if (progress().best !== null) {
          <span>{{ ('endgames.' + texts() + (progress().best ? '.best' : '.perfect')) | translate: { count: progress().best } }}</span>
        }
      } @else {
        <span>{{ 'endgames.' + texts() + '.none' | translate }}</span>
      }
    </span>
  `,
  styles: [`
    :host { display: flex; align-items: flex-start; gap: 6px; font-size: 0.875rem; line-height: 1.35; color: var(--mat-sys-on-surface-variant); }
    .rh-dots { min-width: 0; }
    .done { flex: 0 0 auto; width: 18px; height: 18px; font-size: 18px; color: var(--rh-success); }
  `],
})
export class EndgameProgressComponent {
  readonly progress = input.required<ThemeProgress>();
  /** Durchhalten in verlorener Stellung zählt anders als ein Matt. */
  readonly texts = input<'progress' | 'resisted'>('progress');
  /** Name der Etappe davor. */
  readonly label = input('');
}
