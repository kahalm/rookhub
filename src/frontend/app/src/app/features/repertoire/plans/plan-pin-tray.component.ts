import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { BoardArrow, ChessBoardComponent } from '../../../shared/pgn-viewer/chess-board.component';
import { IconLabelDirective } from '../../../shared/icon-label/icon-label.directive';
import { SanPipe } from '../../../shared/chess/san.pipe';
import { PlanChapter } from './plans.models';
import { PlanPins } from './plan-pins.store';
import { diffSquares, fenAt, lastMoveAt, sequence } from './plans.util';

/**
 * Die angepinnten Bretter nebeneinander. Jedes lässt sich in seiner Linie vor- und zurückblättern; ab dem zweiten sind die
 * Felder eingekreist, die anders besetzt sind als im ersten Brett.
 */
@Component({
  selector: 'app-plan-pin-tray',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatIconModule, TranslatePipe, ChessBoardComponent, IconLabelDirective, SanPipe],
  template: `
    @if (boards().length) {
      <section class="tray" [attr.aria-label]="'plans.pins.title' | translate">
        <div class="head">
          <h2>{{ 'plans.pins.title' | translate }}</h2>
          @if (boards().length > 1) { <span class="hint">{{ 'plans.pins.diffHint' | translate }}</span> }
          <button mat-button type="button" (click)="pins.clear()">{{ 'plans.pins.clear' | translate }}</button>
        </div>
        <div class="boards rh-scroll-hint-x" [style.--n]="boards().length">
          @for (b of boards(); track b.line) {
            <div class="pin">
              <div class="pin-head">
                <span class="name" [attr.title]="b.name">{{ b.name || ('repertoire.lines.lineN' | translate: { n: b.number }) }}</span>
                <button mat-icon-button type="button" class="small" (click)="pins.remove($index)"
                        [appIconLabel]="'plans.pins.remove' | translate"><mat-icon>close</mat-icon></button>
              </div>
              <div class="board">
                <app-chess-board [fen]="b.fen" [lastMove]="b.lastMove" [flipped]="chapter().color === 'b'" [arrows]="b.marks" />
              </div>
              <div class="nav">
                <button mat-icon-button type="button" [disabled]="b.ply <= 0" (click)="pins.step(chapter(), $index, -1)"
                        [appIconLabel]="'plans.pins.back' | translate"><mat-icon>chevron_left</mat-icon></button>
                <span class="seq">
                  @for (p of b.parts; track p.ply) {
                    <span [class.hit]="p.ply === b.ply">{{ p.text }}{{ p.san | san }}</span>{{ ' ' }}
                  }
                </span>
                <button mat-icon-button type="button" [disabled]="b.ply >= b.last" (click)="pins.step(chapter(), $index, 1)"
                        [appIconLabel]="'plans.pins.forward' | translate"><mat-icon>chevron_right</mat-icon></button>
              </div>
            </div>
          }
        </div>
      </section>
    }
  `,
  styles: [`
    .tray { margin: 0 0 20px; padding: 12px; border-radius: 12px; background: var(--mat-sys-surface-container); }
    .head { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 12px; }
    h2 { margin: 0; font-size: 1.125rem; }
    .hint { flex: 1 1 auto; font-size: 13px; color: color-mix(in srgb, var(--rh-ink) 60%, transparent); }
    .head button { margin-left: auto; }
    .boards { --rh-scroll-bg: var(--mat-sys-surface-container); display: grid; grid-template-columns: repeat(var(--n), minmax(0, 360px)); gap: 12px; margin-top: 8px; }
    .pin { min-width: 0; }
    .pin-head { display: flex; align-items: center; gap: 4px; min-height: 40px; }
    .name { flex: 1 1 auto; min-width: 0; font-size: 13px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .board { width: 100%; }
    .board app-chess-board { display: block; width: 100%; }
    .nav { display: flex; align-items: flex-start; gap: 4px; margin-top: 4px; }
    .seq { flex: 1 1 auto; min-width: 0; padding-top: 10px; font-size: 13px; line-height: 1.5; overflow-wrap: anywhere; }
    .hit { padding: 0 4px; border-radius: 4px; font-weight: 600; background: color-mix(in srgb, var(--rh-accent) 22%, transparent); }
    /* 2 px Polster an den Seiten: Im E-Ink-Modus liegt der Brettrahmen als Schatten außerhalb des Bretts.
       Handy: drei Bretter nebeneinander wären je gut 100 px breit. Sie bleiben groß und werden im Kasten seitlich
       gewischt (der Kasten rollt, nicht die Seite); das nächste Brett schaut am Rand hervor. */
    @media (max-width: 599.98px) {
      .boards { grid-template-columns: repeat(var(--n), min(78%, 300px)); overflow-x: auto; scroll-snap-type: x proximity;
        overscroll-behavior-x: contain; padding: 0 2px 4px; margin-inline: -2px; scroll-padding-inline: 2px; }
      .pin { scroll-snap-align: start; }
    }
  `],
})
export class PlanPinTrayComponent {
  readonly chapter = input.required<PlanChapter>();
  protected readonly pins = inject(PlanPins);

  readonly boards = computed(() => {
    const c = this.chapter();
    const pins = this.pins.pins().filter(p => c.lines[p.line]);
    const first = pins[0] ? fenAt(c, pins[0].line, pins[0].ply) : '';
    return pins.map((p, i) => {
      const fen = fenAt(c, p.line, p.ply);
      const name = c.lines[p.line].name;
      const marks: BoardArrow[] = i === 0 ? [] : diffSquares(first, fen).map(sq => ({ from: sq, to: sq, brush: 'yellow' }));
      return {
        line: p.line, ply: p.ply, fen, marks, name: name === '?' ? '' : name, number: c.lines[p.line].number ?? p.line + 1,
        lastMove: lastMoveAt(c, p.line, p.ply), last: c.lines[p.line].moves.length - 1,
        parts: sequence(c, p.line, Math.min(c.commonPlies, p.ply), p.ply),
      };
    });
  });
}
