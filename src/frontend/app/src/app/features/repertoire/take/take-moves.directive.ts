import { DestroyRef, Directive, computed, inject, input, output, signal } from '@angular/core';
import { ReadingViewComponent } from '../../../shared/reading/reading-view.component';
import type { TrainColor } from '../../../shared/repertoire/repertoire-color.util';
import { pathInReading } from '../shown-path';
import type { TakeMovesResult } from './take-moves-dialog.component';
import type { TakeContent } from './take-moves';
import { TakeMovesService } from './take-moves.service';

/** Aus welchem Repertoire die gelesene Linie stammt. */
export interface TakeHome {
  repertoireId: number;
  color: TrainColor;
  /** Wenn er schon zerlegt vorliegt; sonst lädt ihn das Fenster. */
  content?: TakeContent;
}

/** „Bis … übernehmen“ an den ausprobierten Zügen der Leseansicht: `<app-reading-view [appTakeMoves]="…">`; `null` = nicht möglich. */
@Directive({ selector: 'app-reading-view[appTakeMoves]', standalone: true })
export class TakeMovesDirective {
  readonly home = input.required<TakeHome | null>({ alias: 'appTakeMoves' });
  readonly movesTaken = output<TakeMovesResult>();

  constructor() {
    const view = inject(ReadingViewComponent), service = inject(TakeMovesService), done = signal<TakeMovesResult | null>(null);
    const path = computed(() => view.cursor().own() ? pathInReading(view.cursor()) : null);
    view.taker.set({
      can: () => !!this.home() && !!path()?.length,
      // Was vor dem letzten übernommenen Zug steht, ist mit übernommen.
      taken: () => { const d = done(), p = path(); return d && p?.length && p.length <= d.moves.length && p.every((m, i) => m === d.moves[i]) ? d.name : null; },
      take: () => {
        const home = this.home(), moves = path();
        if (!home || !moves) return;
        service.open({ moves, color: home.color, home: home.repertoireId, content: home.content }).subscribe(result => {
          if (!result) return;
          done.set(result);
          this.movesTaken.emit(result);
        });
      },
    });
    inject(DestroyRef).onDestroy(() => view.taker.set(null));
  }
}
