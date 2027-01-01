import { ChangeDetectionStrategy, Component, computed, input, model } from '@angular/core';
import { MatAutocompleteModule } from '@angular/material/autocomplete';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { TranslatePipe } from '@ngx-translate/core';

/** Kapitel wählen oder mit neuem Namen anlegen; der Hinweis darunter sagt, was von beidem geschieht. Leer = „ohne Kapitel“. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-chapter-field',
  imports: [MatAutocompleteModule, MatFormFieldModule, MatInputModule, TranslatePipe],
  template: `
    <mat-form-field appearance="outline" subscriptSizing="dynamic">
      <mat-label>{{ 'courses.editor.chapter' | translate }}</mat-label>
      <input matInput maxlength="200" autocomplete="off" [matAutocomplete]="list" [value]="value()" (input)="value.set($any($event.target).value)">
      <mat-autocomplete #list="matAutocomplete" (optionSelected)="value.set($event.option.value)">
        @for (c of matches(); track c) { <mat-option [value]="c">{{ c }}</mat-option> }
      </mat-autocomplete>
      <mat-hint role="status">{{ hint() | translate }}</mat-hint>
    </mat-form-field>
  `,
  styles: [':host, mat-form-field { display: block; width: 100%; }'],
})
export class ChapterFieldComponent {
  readonly chapters = input.required<string[]>();
  readonly value = model('');

  private readonly typed = computed(() => this.value().trim().toLocaleLowerCase());
  private readonly known = computed(() => this.chapters().some(c => c.toLocaleLowerCase() === this.typed()));
  /** Nach der Wahl wieder alle, damit man ohne Löschen wechseln kann. */
  readonly matches = computed(() => this.known() ? this.chapters() : this.chapters().filter(c => c.toLocaleLowerCase().includes(this.typed())));
  readonly hint = computed(() => `courses.move.${!this.typed() ? 'hintNone' : this.known() ? 'hintKnown' : 'hintNew'}`);
}
