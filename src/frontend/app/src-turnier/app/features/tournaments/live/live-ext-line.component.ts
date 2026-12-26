import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { broadcastHost, broadcastRoundUrl } from './live-boards.util';

/** Eine fremde Runde in der Liste „Übertragungen“. `pending`: gewählte Bretter, die der Strom noch nicht gemeldet hat. */
export interface ExtRoundLine { roundId: string; title: string | null; url: string | null; error: string | null; pending: string[]; }

/**
 * Zeile einer fremden Runde in der Übertragungsliste der Live-Bretter: Link „Turnier · Runde · Herkunft“, dahinter der Fehler
 * samt „Entfernen“ oder die Zahl der noch fehlenden Partien. Das `li` samt Klasse `ext-line` bleibt bei der Seite (Raster).
 */
@Component({
  selector: 'li[app-live-ext-line]',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatIconModule, TranslatePipe],
  template: `
    @let x = round();
    <a class="ext-link" [href]="x.url || roundUrl(x.roundId)" target="_blank" rel="noopener noreferrer">{{ x.title ?? ((x.error ? 'tournaments.live.extUnnamed' : 'tournaments.live.extLoading') | translate) }} · {{ roundHost(x.roundId) }}<mat-icon class="inline-icon" aria-hidden="true">open_in_new</mat-icon></a>
    @if (x.error) {
      <span class="muted">{{ x.error }}</span>
      <button mat-button type="button" (click)="removed.emit()">{{ 'tournaments.live.removeBoard' | translate }}</button>
    } @else if (x.pending.length > 0) {
      <span class="muted">{{ (x.pending.length === 1 ? 'tournaments.live.extPendingOne' : 'tournaments.live.extPending') | translate:{ count: x.pending.length } }}</span>
    }
  `,
  styles: [`
    .ext-link { display: inline-flex; align-items: center; gap: 2px; color: var(--rh-accent); overflow-wrap: anywhere; }
    .inline-icon { font-size: 16px; width: 16px; height: 16px; }
    .muted { color: var(--mat-sys-on-surface-variant); }
  `],
})
export class LiveExtLineComponent {
  readonly round = input.required<ExtRoundLine>();
  /** „Entfernen“ an einer Runde mit Fehler. */
  readonly removed = output<void>();

  /** Link einer fremden Runde, solange der Strom noch keinen gemeldet hat. */
  roundUrl(roundId: string): string { return broadcastRoundUrl(roundId); }
  /** Herkunft einer fremden Runde (lichess.org / chess.com). */
  roundHost(roundId: string): string { return broadcastHost(broadcastRoundUrl(roundId)); }
}
