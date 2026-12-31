import { Component, Input, ChangeDetectionStrategy, inject } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltip, MatTooltipModule } from '@angular/material/tooltip';
import { TranslatePipe } from '@ngx-translate/core';
import { HelpHintDialogComponent, helpHintDialogConfig } from './help-hint-dialog.component';

/** Ab dieser Länge öffnet das ? einen Dialog statt eines Tooltips (DESIGN 5.11). */
export const HELP_DIALOG_MIN_CHARS = 280;

/**
 * Kleines Hilfe-Icon (?) statt Fließtext-Absätzen: der Erklärtext liegt in einem Tooltip —
 * Desktop hovert, Touch/Maus können ihn zusätzlich per Klick auf-/zuklappen (matTooltip zeigt
 * auf Touch sonst nur bei Long-Press).
 *
 * UI-Welle 2 (docs/todo-archiv.md „Überladung"): pro Karte höchstens ein Satz sichtbarer Fließtext,
 * alles Erklärende wandert hinter dieses Icon. Mehrzeilige Texte per \n\n trennen
 * (white-space: pre-line in der globalen .hh-tooltip-Klasse).
 *
 * Ab `HELP_DIALOG_MIN_CHARS` Zeichen öffnet der Knopf einen Dialog (Klick, Enter, Leertaste): einem Tooltip sieht man
 * nicht an, dass er scrollt. Der Knopf trägt dann nur „Hilfe: <erster Satz>“ als Namen statt des ganzen Texts und
 * `aria-haspopup="dialog"`; den Text liest der Vorleser im Dialog.
 */
@Component({
  selector: 'app-help-hint',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatTooltipModule, TranslatePipe],
  template: `
    <button type="button" class="hh-btn" #tt="matTooltip"
            [matTooltip]="long ? '' : text" matTooltipClass="hh-tooltip"
            (click)="open(tt)"
            [attr.aria-haspopup]="long ? 'dialog' : null"
            [attr.aria-label]="long ? ('nav.help' | translate) + ': ' + teaser : text">
      <mat-icon inline>{{ icon }}</mat-icon>
    </button>
  `,
  styles: [`
    :host { display: inline-flex; vertical-align: middle; }
    .hh-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 22px; height: 22px;
      padding: 0;
      border: 0;
      border-radius: 50%;
      background: transparent;
      color: currentColor;
      opacity: 0.55;
      cursor: pointer;
      font-size: 18px;
    }
    .hh-btn mat-icon { width: 18px; height: 18px; line-height: 18px; }
    .hh-btn:hover, .hh-btn:focus-visible { opacity: 1; }
    /* Touch: 22px sind ohne Hover der EINZIGE Zugang zum Tipp — daneben getippt passiert
       nichts. Das unsichtbare Pseudo-Element hebt die Trefferflaeche auf 34x34px, ohne Layout,
       Nachbar-Glyph (gap 0.4rem bleibt frei) oder Tooltip-Anker (Host-Rect) zu veraendern;
       Maus/Desktop bleibt pixelidentisch. */
    @media (pointer: coarse) {
      .hh-btn { position: relative; }
      .hh-btn::after { content: ''; position: absolute; inset: -6px; }
    }
  `],
})
export class HelpHintComponent {
  /** Bereits übersetzter Hilfetext (mehrere Sätze mit \n\n trennen). */
  @Input() text = '';
  /** Material-Symbolname; Standard ist das Fragezeichen. */
  @Input() icon = 'help_outline';

  private readonly dialog = inject(MatDialog);

  get long(): boolean { return (this.text ?? '').length >= HELP_DIALOG_MIN_CHARS; }

  /** Erster Satz (höchstens 120 Zeichen) — unterscheidet mehrere ? auf einer Seite, ohne alles vorzulesen. */
  get teaser(): string {
    const first = /^.*?[.!?:](?=\s|$)/.exec(this.text.trim())?.[0] ?? this.text.trim().split('\n')[0];
    return first.length > 120 ? first.slice(0, 119).trimEnd() + '…' : first;
  }

  open(tooltip: MatTooltip): void {
    if (this.long) this.dialog.open(HelpHintDialogComponent, helpHintDialogConfig(this.text));
    else tooltip.toggle();
  }
}
