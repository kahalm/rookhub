import { ChangeDetectionStrategy, Component, DestroyRef, Directive, Injector, effect, inject, untracked } from '@angular/core';
import { OwnMovesComponent } from '../../shared/reading/own-moves.component';
import { ReadingViewComponent } from '../../shared/reading/reading-view.component';
import { BoardEnginePanelComponent } from './board-engine-panel.component';
import { BoardEngineService } from './board-engine.service';

/** Das Engine-Fenster in der Leseansicht: ein Zug der Linie zeigt seine Stellung und bleibt als eigener Zug stehen, der Platz in der Partie ändert sich nicht. */
@Component({
  selector: 'app-reading-engine-panel',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [BoardEnginePanelComponent, OwnMovesComponent],
  template: `<app-board-engine-panel [fen]="view.cursor().position().fen" [compact]="view.phone()" (movesPicked)="view.cursor().explore($event)" />
    @if (!view.apart() && view.cursor().own(); as own) { <app-own-moves [moves]="own" [active]="view.cursor().part()" [taker]="view.taker()" (pick)="view.cursor().pick($event)" /> }`,
  styles: [':host { display: flex; flex-direction: column; min-height: 0; }', 'app-own-moves { flex: none; max-height: 128px; overflow-y: auto; padding: 4px 0; }'],
})
export class ReadingEnginePanelComponent {
  readonly view = inject(ReadingViewComponent);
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
