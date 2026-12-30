import { ChangeDetectionStrategy, Component, inject, model } from '@angular/core';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatSelectModule } from '@angular/material/select';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { localizeSan } from './keyboard-move.util';
import { MOVE_NOTATIONS, MoveNotation } from './san-notation';

/**
 * Auswahl „Zugschreibweise" mit Beispiel je Wert — EIN Baustein für „Brett & Figuren" und das Profil. Ändert nur seinen
 * `model()`-Wert; speichern tut der Verwender. Die Überschrift setzt er ebenfalls selbst.
 */
@Component({
  selector: 'app-move-notation-select',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatFormFieldModule, MatSelectModule, TranslatePipe],
  template: `
    <mat-form-field appearance="outline" subscriptSizing="dynamic" class="mns-field">
      <mat-select data-testid="move-notation" [value]="value()" (selectionChange)="value.set($event.value)"
                  [aria-label]="'moveNotation.title' | translate">
        @for (n of options; track n) {
          <mat-option [value]="n">{{ 'moveNotation.' + n | translate: { example: example(n) } }}</mat-option>
        }
      </mat-select>
    </mat-form-field>
  `,
  styles: [`
    :host { display: block; }
    .mns-field { width: 100%; }
  `],
})
export class MoveNotationSelectComponent {
  readonly value = model.required<MoveNotation>();
  readonly options = MOVE_NOTATIONS;
  private readonly translate = inject(TranslateService);

  /** „Nf3" in der jeweiligen Schreibweise; „wie die Sprache" folgt der Oberflächensprache. */
  example(n: MoveNotation): string { return localizeSan('Nf3', this.translate.currentLang(), n); }
}
