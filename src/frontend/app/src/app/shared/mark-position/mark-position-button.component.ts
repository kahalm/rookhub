import { ChangeDetectionStrategy, Component, OnInit, computed, inject, input } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { IconLabelDirective } from '../icon-label/icon-label.directive';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { SnackbarService } from '../../core/snackbar.service';
import { apiErrorText } from '../../core/api-error';
import { MarkOrigin, MarkedPositionsService, positionKey } from './marked-positions.service';
import { MarkNotesDialogComponent, MarkNotesDialogData, MarkNotesDialogResult } from './mark-notes-dialog.component';

/**
 * Der „+"-Knopf (0.749.0, Wunsch 2026-10-11: „besonders gute Stellungen mit einem + markieren — in der Analyse und beim
 * Fehler-Nachspielen"). Markiert die übergebene Stellung bzw. nimmt die Markierung zurück; markiert = grün gefüllt.
 * Seit 0.847.0 auch ohne Anmeldung (dann unter der anonymen Kennung, beim Anmelden ins Konto übernommen). Die Stellungen
 * sind der Vorrat für ein späteres „Stellungen für alle nachspielen".
 * Seit 0.862.0 (Wunsch 2026-10-27: „Tags vergeben + Kommentare") markiert ein Klick und öffnet das Fenster für Schlagworte
 * und Kommentar (`MarkNotesDialogComponent`); auf einer markierten Stellung öffnet er es nur — dort steht auch „entfernen".
 */
@Component({
  selector: 'app-mark-position-button',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, IconLabelDirective, TranslatePipe],
  template: `
    @if (fen()) {
      <button mat-icon-button type="button" class="mark" [class.on]="marked()" (click)="toggle()"
              [attr.aria-pressed]="marked()"
              [appIconLabel]="(marked() ? 'markPosition.edit' : 'markPosition.mark') | translate">
        <span class="plus" aria-hidden="true"></span>
      </button>
    }
  `,
  styles: [`
    :host { display: inline-flex; align-items: center; vertical-align: middle; }
    /* Das Kreuz ist gezeichnet, kein „+"-Zeichen: die Glyphe saß je nach Schrift unter der Mitte des Kreises
       (gemeldet 2026-10-26 „das + ist zu niedrig"). Zwei Balken, exakt mittig. */
    /* 20-px-Kreis im 24-px-Kasten, wie ein Material-Symbol ihn zeichnet. */
    .plus { position: relative; display: block; width: 20px; height: 20px; margin: 2px; border-radius: 50%;
      border: 2px solid currentColor; box-sizing: border-box; }
    .plus::before, .plus::after { content: ''; position: absolute; left: 50%; top: 50%; background: currentColor;
      border-radius: 1px; transform: translate(-50%, -50%); }
    .plus::before { width: 10px; height: 2px; }
    .plus::after { width: 2px; height: 10px; }
    /* Zustandsfarbe aus dem Token (docs/DESIGN.md 3.1): --rh-success ist im Dunkelmodus HELL — darum die Schrift in der
       Flächenfarbe statt fest weiß (hell: weiß auf Dunkelgrün, dunkel: dunkel auf Hellgrün, beide ≥ 4,5:1). */
    .mark.on .plus { background: var(--rh-success); border-color: var(--rh-success); color: var(--mat-sys-surface); }
  `],
})
export class MarkPositionButtonComponent implements OnInit {
  private readonly service = inject(MarkedPositionsService);
  private readonly dialog = inject(MatDialog);
  private readonly snackbar = inject(SnackbarService);
  private readonly translate = inject(TranslateService);

  /** Die Stellung, die der Knopf meint (FEN). */
  readonly fen = input<string | null | undefined>(null);
  /** Herkunft der Stellung — geht mit der Markierung an den Server. */
  readonly origin = input<MarkOrigin>({ context: 'analysis' });

  readonly marked = computed(() => {
    const fen = this.fen();
    return !!fen && this.service.keys().has(positionKey(fen));
  });

  ngOnInit(): void {
    this.service.ensureLoaded();
  }

  /** Markieren (falls noch nicht) und das Fenster für Schlagworte + Kommentar öffnen. */
  toggle(): void {
    const fen = this.fen();
    if (!fen) return;
    const origin = this.origin();
    this.service.mark(fen, origin).subscribe({
      next: () => this.dialog.open<MarkNotesDialogComponent, MarkNotesDialogData, MarkNotesDialogResult>(MarkNotesDialogComponent,
        { data: { fen, origin }, width: '440px', maxWidth: '94vw' }),
      // Der Knopf ist schon zurückgedreht; die Nutzeraktion braucht trotzdem eine Meldung (G3-006).
      error: err => this.snackbar.warn(apiErrorText(err, this.translate, 'markPosition.saveFailed')),
    });
  }
}
