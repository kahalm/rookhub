import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogConfig, MatDialogModule } from '@angular/material/dialog';
import { TranslatePipe } from '@ngx-translate/core';

/** Kennung des Texts: der Dialog verweist per `aria-describedby` darauf, Vorleser lesen ihn beim Öffnen vor. */
const TEXT_ID = 'hh-dialog-text';

/** Einstellungen des Hilfe-Dialogs (DESIGN 5.6: 440 px; der Fokus liegt auf dem Dialog, nicht auf „Schließen“). */
export function helpHintDialogConfig(text: string): MatDialogConfig<string> {
  return { data: text, width: '440px', maxWidth: '94vw', autoFocus: 'dialog', ariaDescribedBy: TEXT_ID };
}

/**
 * Langer Hilfetext von `app-help-hint`: ein Dialog statt eines Tooltips, in dem man nicht sieht, dass er scrollt. Der
 * Inhalt ist per Tab erreichbar (`tabindex`), damit er sich mit den Pfeiltasten rollen lässt; Esc schließt, der Fokus
 * geht zurück auf das ?.
 */
@Component({
  selector: 'app-help-hint-dialog',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatDialogModule, MatButtonModule, TranslatePipe],
  template: `
    <h2 mat-dialog-title>{{ 'nav.help' | translate }}</h2>
    <mat-dialog-content class="rh-scroll-hint" tabindex="0">
      <p class="hh-dialog-text" id="${TEXT_ID}">{{ text }}</p>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>{{ 'common.close' | translate }}</button>
    </mat-dialog-actions>
  `,
  styles: ['.hh-dialog-text { margin: 0; white-space: pre-line; overflow-wrap: anywhere; }'],
})
export class HelpHintDialogComponent {
  readonly text = inject<string>(MAT_DIALOG_DATA);
}
