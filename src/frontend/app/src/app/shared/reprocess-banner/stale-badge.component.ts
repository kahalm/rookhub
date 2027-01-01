import { ChangeDetectionStrategy, Component, Input, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslatePipe } from '@ngx-translate/core';

/**
 * Markierung „veraltet, braucht einen neuen Import" an einer Karte der Übersicht — EIN Baustein für Repertoires und
 * Kurse (DESIGN 8, „Gleichartige Übersichten“): warnfarbenes (!) neben dem Titel, Erklärung im Tooltip. Ein Tipp/Klick
 * schaltet den Tooltip um (am Handy gibt es kein Hovern). Gehört zum Aktualisieren-Banner
 * (<c>app-reprocess-banner</c>): dort steht, was der Knopf erledigt, hier, was er NICHT erledigen kann.
 */
@Component({
  selector: 'app-stale-badge',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, MatTooltipModule, TranslatePipe],
  template: `
    <button type="button" class="stale-badge" #tip="matTooltip" [matTooltip]="key | translate"
            [attr.aria-label]="key | translate" (click)="$event.stopPropagation(); tip.toggle()">
      <mat-icon>error_outline</mat-icon>
    </button>
  `,
  styles: [`
    :host { display: inline-flex; flex: 0 0 auto; vertical-align: middle; margin-left: 8px; }
    /* (!) am Eintrag: klein und warnfarben, aber nicht schreiend — es ist ein Hinweis, kein Fehler. */
    .stale-badge {
      display: inline-flex; align-items: center; justify-content: center; padding: 0; border: 0; background: none;
      color: var(--rh-warn); cursor: help; line-height: 0; border-radius: 50%;
    }
    .stale-badge mat-icon { font-size: 18px; width: 18px; height: 18px; }
    .stale-badge:focus-visible { outline: 2px solid var(--mat-sys-primary); outline-offset: 1px; }
  `],
})
export class StaleBadgeComponent {
  /** Übersicht, an deren Karte die Markierung steht (wählt den Erklärtext). */
  @Input({ required: true }) section!: 'courses' | 'repertoires';

  /** Kurs aus einer PGN-Datei: RepCheck hilft dort nicht, die Datei muss neu hochgeladen werden. */
  readonly pgn = input(false);

  /** Kurs, den man nicht verwaltet: neu holen oder hochladen ergäbe nur einen zweiten Kurs ohne den bisherigen Fortschritt. */
  readonly foreign = input(false);

  get key(): string {
    if (this.section === 'courses' && this.foreign()) return 'reprocess.itemNeedsReimport.coursesForeign';
    return this.section === 'courses' && this.pgn()
      ? 'reprocess.itemNeedsReimport.coursesPgn' : `reprocess.itemNeedsReimport.${this.section}`;
  }
}
