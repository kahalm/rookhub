import { ChangeDetectionStrategy, Component, DestroyRef, Directive, Injector, effect, inject, untracked } from '@angular/core';
import { Chess } from 'chess.js';
import { ReadingViewComponent } from '../../shared/reading/reading-view.component';
import { BoardEnginePanelComponent } from './board-engine-panel.component';
import { BoardEngineService } from './board-engine.service';

/** Das Engine-Fenster in der Leseansicht: ein Zug der Linie zeigt nur seine Stellung, der Platz in der Partie bleibt. */
@Component({
  selector: 'app-reading-engine-panel',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BoardEnginePanelComponent],
  template: `<app-board-engine-panel [fen]="view.cursor().position().fen" [compact]="view.phone()" (movesPicked)="show($event)" />`,
  styles: [':host { display: flex; flex-direction: column; min-height: 0; }'],
})
export class ReadingEnginePanelComponent {
  readonly view = inject(ReadingViewComponent);

  show(sans: readonly string[]): void {
    const cursor = this.view.cursor();
    try {
      const chess = new Chess(cursor.position().fen);
      let last;
      for (const san of sans) last = chess.move(san);
      if (last) cursor.preview.set({ fen: chess.fen(), lastMove: [last.from, last.to], arrows: [] });
    } catch { /* die Linie gehört noch zur vorigen Stellung */ }
  }
}

/**
 * Engine in der Leseansicht: `<app-reading-view appReadingEngine …>`. Die Ansicht liegt in `shared/` und kennt die Engine nicht, sie
 * bekommt von hier Schalter, Fenster und Pfeile.
 */
@Directive({ selector: 'app-reading-view[appReadingEngine]', standalone: true, providers: [BoardEngineService] })
export class ReadingEngineDirective {
  constructor() {
    const view = inject(ReadingViewComponent), engine = inject(BoardEngineService);
    view.engine.set({
      on: engine.on, toggle: () => engine.toggle(), arrows: () => engine.session()?.arrows() ?? [],
      panel: ReadingEnginePanelComponent, injector: inject(Injector),
    });
    effect(() => {
      const on = engine.on(), fen = view.cursor().position().fen, visible = view.engineVisible();
      untracked(() => { if (on) engine.show(fen, visible); else engine.release(); });
    });
    inject(DestroyRef).onDestroy(() => view.engine.set(null));
  }
}
