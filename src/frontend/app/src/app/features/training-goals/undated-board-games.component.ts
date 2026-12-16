import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';
import { catchError, map, of } from 'rxjs';
import { BoardGameTimeService } from '../games/board-game-time.service';

/** „2 Partien am Brett zählen noch nicht: Das Datum fehlt.“ mit Links zum Nachtragen; ohne solche Partien nichts. */
@Component({
  selector: 'app-undated-board-games',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, TranslatePipe],
  template: `
    @if (games(); as list) {
      @if (list.length) {
        <div class="undated">
          <p>{{ (list.length === 1 ? 'trainingGoals.undatedGame' : 'trainingGoals.undatedGames') | translate: { count: list.length } }}</p>
          <ul>
            @for (g of list; track g.gameId) {
              <li><a [routerLink]="['/games', g.gameId, 'edit']">{{ g.white || '?' }} – {{ g.black || '?' }}</a></li>
            }
          </ul>
        </div>
      }
    }
  `,
  styles: [`
    .undated { margin-top: 16px; }
    p { margin: 0 0 4px; }
    ul { margin: 0; padding-inline-start: 20px; }
    a { display: inline-block; padding: 4px 0; color: var(--mat-sys-primary); }
  `],
})
export class UndatedBoardGamesComponent {
  readonly games = toSignal(inject(BoardGameTimeService).list().pipe(
    map(list => list.filter(g => g.reason === 'noDate')), catchError(() => of([]))));
}
