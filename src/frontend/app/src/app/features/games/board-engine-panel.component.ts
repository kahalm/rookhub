import { ChangeDetectionStrategy, Component, inject, input, output } from '@angular/core';
import { PositionDifficultyComponent } from '../analysis/position-difficulty.component';
import { BoardEngineService } from './board-engine.service';
import { LiveEnginePanelComponent } from './live-engine-panel.component';

/** Die Engine zur Stellung auf dem Brett samt Fehlergefahr. Rechnen und Schalter hält der {@link BoardEngineService} der Seite. */
@Component({
  selector: 'app-board-engine-panel',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [LiveEnginePanelComponent, PositionDifficultyComponent],
  template: `
    @if (engine.session(); as s) {
      <app-live-engine-panel [session]="s" [gameFen]="fen()" [external]="true" [compact]="compact()" (movesPicked)="movesPicked.emit($event)" (closed)="engine.toggle()">
        <app-position-difficulty [session]="s" [fen]="fen()" [compact]="compact()" />
      </app-live-engine-panel>
    }
  `,
  styles: [':host { display: flex; flex-direction: column; min-height: 0; }'],
})
export class BoardEnginePanelComponent {
  readonly engine = inject(BoardEngineService);
  readonly fen = input.required<string>();
  /** Am Handy: nur die beste Linie. */
  readonly compact = input(false);
  /** Züge (SAN) ab der Stellung auf dem Brett bis zum angeklickten. */
  readonly movesPicked = output<string[]>();
}
