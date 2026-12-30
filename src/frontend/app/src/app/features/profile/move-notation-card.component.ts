import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import { PreferencesService } from '../../core/preferences.service';
import { MoveNotationSelectComponent } from '../../shared/chess/move-notation-select.component';

/** Profil: „Zugschreibweise" — gilt sofort für alle angezeigten Züge, gespeichert am Gerät und am Konto. */
@Component({
  selector: 'app-move-notation-card',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MoveNotationSelectComponent, TranslatePipe],
  template: `
    <h4>{{ 'moveNotation.title' | translate }}</h4>
    <app-move-notation-select class="mnc-select" [value]="prefs.moveNotation" (valueChange)="prefs.setMoveNotation($event)" />
  `,
  styles: [`
    :host { display: block; }
    h4 { margin: 0 0 0.5rem; color: var(--rh-accent); }
    .mnc-select { max-width: 320px; }
  `],
})
export class MoveNotationCardComponent {
  readonly prefs = inject(PreferencesService);
}
