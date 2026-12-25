import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { TranslatePipe } from '@ngx-translate/core';
import { SanPipe } from '../../shared/chess/san.pipe';

/** „Ab hier gelöst“ unter der Status-Karte des Woodpecker-Lösers (1.114.0), nur in der Durchsicht nach der Wertung. */
@Component({
  selector: 'app-woodpecker-solve-point',
  imports: [MatButtonModule, TranslatePipe, SanPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="wsp" data-testid="solve-point">
      <span class="wsp-text" aria-live="polite">
        {{ 'woodpecker.solvePoint.label' | translate }}
        <strong>{{ move() ? (move() | san: 'spokenText') : ('woodpecker.solvePoint.wholeLine' | translate) }}</strong>
        ({{ (own() ? 'woodpecker.solvePoint.own' : 'woodpecker.solvePoint.book') | translate }})
      </span>
      @if (candidate() !== null) {
        <button mat-button type="button" data-testid="solve-point-set" [disabled]="busy()" (click)="pointSet.emit(candidate()!)">
          {{ (candidateWhole() ? 'woodpecker.solvePoint.setWhole' : 'woodpecker.solvePoint.set') | translate }}
        </button>
      }
      @if (own()) {
        <button mat-button type="button" data-testid="solve-point-reset" [disabled]="busy()" (click)="pointReset.emit()">
          {{ 'woodpecker.solvePoint.reset' | translate }}
        </button>
      }
      @if (candidate() === null && !own()) { <span class="wsp-hint">{{ 'woodpecker.solvePoint.hint' | translate }}</span> }
    </div>
  `,
  styles: `
    .wsp { display: flex; flex-wrap: wrap; align-items: center; gap: 0 8px; min-height: 44px; padding: 0 4px; font-size: 0.85rem; }
    .wsp-text { overflow-wrap: anywhere; }
    .wsp-hint { color: var(--mat-sys-on-surface-variant); }
    @media (pointer: coarse) { .wsp button { min-height: 44px; } }
  `,
})
export class WoodpeckerSolvePointComponent {
  /** Gültiger Punkt als Zug („4.Qxf6“); leer = ganze Linie. */
  readonly move = input('');
  /** Eigene Angabe (sonst Standard des Buchs). */
  readonly own = input(false);
  /** Was der angesteuerte Zug als Punkt ergäbe; null = kein eigener Zug oder schon der gültige Punkt. */
  readonly candidate = input<number | null>(null);
  readonly candidateWhole = input(false);
  readonly busy = input(false);
  readonly pointSet = output<number>();
  readonly pointReset = output<void>();
}
