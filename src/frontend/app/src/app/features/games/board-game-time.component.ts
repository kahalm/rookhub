import { ChangeDetectionStrategy, Component, DestroyRef, effect, inject, input, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { catchError, of } from 'rxjs';
import { BoardGameTime, BoardGameTimeService } from './board-game-time.service';
import { BoardGameTimeDialogComponent } from './board-game-time-dialog.component';

/** „2 h 54 min Training · von der Uhr“ in der Kopfzeile der eigenen Partie; ein Klick erklärt und ändert. Online und fremd: nichts. */
@Component({
  selector: 'app-board-game-time',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, TranslatePipe],
  template: `
    @if (time(); as t) {
      <button type="button" class="board-time" [class.off]="t.reason" (click)="open(t)">
        <mat-icon aria-hidden="true">{{ t.reason ? 'timer_off' : 'timer' }}</mat-icon>
        @if (t.reason) {
          {{ 'games.boardTime.off.' + t.reason | translate }}
        } @else {
          {{ 'games.boardTime.counts' | translate: { h: hours(t), m: minutes(t) } }} · {{ 'games.boardTime.origin.' + t.origin | translate }}
        }
      </button>
    }
  `,
  styles: [`
    .board-time {
      display: inline-flex; align-items: center; gap: 4px; padding: 2px 0; border: 0; background: none; color: inherit; font: inherit;
      text-align: start; text-decoration: underline; text-decoration-style: dotted; text-underline-offset: 3px; cursor: pointer;
    }
    .board-time mat-icon { width: 18px; height: 18px; font-size: 18px; flex: none; }
    @media (pointer: coarse) { .board-time { min-height: 44px; } }
  `],
})
export class BoardGameTimeComponent {
  private service = inject(BoardGameTimeService);
  private dialog = inject(MatDialog);
  private destroyRef = inject(DestroyRef);
  readonly gameId = input.required<number>();
  readonly time = signal<BoardGameTime | null>(null);

  constructor() {
    effect(onCleanup => {
      this.time.set(null);
      // Nebensache der Seite: schlägt der Abruf fehl, fehlt nur diese Zeile.
      const sub = this.service.get(this.gameId()).pipe(catchError(() => of(null))).subscribe(t => this.time.set(t));
      onCleanup(() => sub.unsubscribe());
    });
  }

  hours(t: BoardGameTime): number { return Math.floor(t.seconds / 3600); }
  minutes(t: BoardGameTime): string { return String(Math.round(t.seconds % 3600 / 60)).padStart(2, '0'); }

  open(t: BoardGameTime): void {
    this.dialog.open<BoardGameTimeDialogComponent, BoardGameTime, BoardGameTime>(BoardGameTimeDialogComponent, { data: t, width: '420px', maxWidth: '95vw' })
      .afterClosed().pipe(takeUntilDestroyed(this.destroyRef)).subscribe(next => { if (next && next.gameId === this.gameId()) this.time.set(next); });
  }
}
