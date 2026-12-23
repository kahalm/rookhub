import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslatePipe } from '@ngx-translate/core';
import { ClockResetButtonComponent } from '../../../shared/clock-reset/clock-reset-button.component';
import { SanPipe } from '../../../shared/chess/san.pipe';

/**
 * Ergebnisfeld des Kalkulations-Modus (Zerlegung Z20): Festlegung, Rechenzeit an der Stellung und der Knopf
 * „Ergebnis" (die fünf Stufen stehen im Dialog — der Modus soll ein Brett bleiben, kein Formular). Reine Darstellung;
 * Texte und Zahlen rechnet die `CalculationComponent`.
 */
@Component({
  selector: 'app-calc-result-card',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatCardModule, MatIconModule, MatTooltipModule, TranslatePipe, SanPipe, ClockResetButtonComponent],
  templateUrl: './calc-result-card.component.html',
  styleUrls: ['./calc-result-card.component.scss'],
})
export class CalcResultCardComponent {
  /** Festgelegter erster Zug (SAN) oder null. */
  readonly chosenSan = input<string | null>(null);
  /** Rechenzeit an der Stellung inkl. laufender Sitzung („m:ss"). */
  readonly positionTime = input('');
  /** Läuft die Uhr? Dann lässt sich die laufende Zeit verwerfen. */
  readonly timing = input(false);
  readonly discardTime = output<void>();
  /** Ist die Stellung bewertet? */
  readonly graded = input(false);
  /** Beschriftung des Knopfes: „Ergebnis" bzw. die gewählte Stufe. */
  readonly gradeLabel = input('');
  /** Punkte der Stellung mit Maximum („2 / 4"). */
  readonly score = input('');

  readonly openGrade = output<void>();
  readonly analyze = output<void>();
  /** „Gemeinsam analysieren“ anbieten (1.103.0, nur angemeldet). */
  readonly canRoom = input(false);
  readonly room = output<void>();
}
