import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { IconLabelDirective } from '../icon-label/icon-label.directive';

/**
 * „Uhr auf 0 setzen“ neben einer hochzählenden Löse-Uhr (Wunsch 08.12.2026: „wenn ich nicht da war“). Ein Klick, keine
 * Rückfrage. Zwei Pfeile im Kreis — der einzelne Pfeil (`replay`) gehört „Zurücksetzen“ der Aufgabe.
 *
 * Ein Klick mit Maus oder Finger nimmt den Fokus nicht mit: Leertaste, Pfeile und das Feld „Zug eingeben“ gehören weiter
 * dem Löser. Per Tastatur ausgelöst bleibt der Fokus, wo er ist. 44 px Tippziel ohne eigene Zeilenhöhe (negativer Rand),
 * damit die Karte gleich hoch bleibt, wenn der Knopf verschwindet.
 */
@Component({
  selector: 'app-clock-reset-button',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatIconModule, TranslatePipe, IconLabelDirective],
  template: `
    <button mat-icon-button type="button" class="clock-reset" [appIconLabel]="labelKey() | translate"
            (mousedown)="$event.preventDefault()" (click)="onClick($event)">
      <mat-icon>autorenew</mat-icon>
    </button>
  `,
  styles: [`
    :host { display: inline-flex; flex: none; margin: -12px 0; }
    .clock-reset.mat-mdc-icon-button { --mat-icon-button-state-layer-size: 44px; width: 44px; height: 44px; padding: 12px; color: inherit; }
    .clock-reset mat-icon { width: 20px; height: 20px; font-size: 20px; line-height: 20px; }
  `],
})
export class ClockResetButtonComponent {
  readonly labelKey = input('puzzles.resetClock');
  readonly resetClicked = output<void>();

  protected onClick(event: MouseEvent): void {
    if (event.detail > 0) (event.currentTarget as HTMLElement).blur();
    this.resetClicked.emit();
  }
}
