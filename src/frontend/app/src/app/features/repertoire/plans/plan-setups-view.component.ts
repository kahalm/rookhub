import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { SanPipe } from '../../../shared/chess/san.pipe';
import { CountPipe } from '../../../shared/format/count';
import { IconLabelDirective } from '../../../shared/icon-label/icon-label.directive';
import { BoardArrow, ChessBoardComponent } from '../../../shared/pgn-viewer/chess-board.component';
import { PlanChapter } from './plans.models';
import { PlanPins } from './plan-pins.store';
import { blackPly, fenAt } from './plans.util';

/**
 * Ansicht „Aufbau“: je Spielweise des Gegners eine Karte mit der typischsten Stellung. Eingekreist sind eigene Figuren,
 * die nur in diesem Aufbau so stehen; darunter die eigenen Züge, die fast immer bzw. manchmal dazugehören.
 */
@Component({
  selector: 'app-plan-setups-view',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatIconModule, TranslatePipe, SanPipe, CountPipe, IconLabelDirective, ChessBoardComponent],
  template: `
    <p class="desc">{{ 'plans.setups.desc' | translate }}</p>
    <div class="grid">
      @for (c of cards(); track $index) {
        <article>
          <h2>
            @for (s of c.setup.steps; track s.ply) { <span>{{ number(s.ply) }}{{ s.san | san }}</span>{{ ' ' }} }
            @empty { {{ 'plans.setups.all' | translate }} }
          </h2>
          <p class="n">{{ (c.setup.lines === 1 ? 'plans.linesOne' : 'plans.lines') | translate: { count: c.setup.lines | count } }}</p>
          <div class="board"><app-chess-board [fen]="c.fen" [arrows]="c.marks" [flipped]="chapter().color === 'b'" fullscreenMode="none" /></div>
          <p class="moves"><span class="label">{{ 'plans.setups.always' | translate }}</span>
            @for (m of c.setup.always; track m.san) { <span [class.distinct]="m.distinct">{{ dots() }}{{ m.san | san }}</span>{{ ' ' }} } @empty { – }
          </p>
          @if (c.setup.sometimes.length) {
            <p class="moves"><span class="label">{{ 'plans.setups.sometimes' | translate }}</span>
              @for (m of c.setup.sometimes; track m.san) { <span [class.distinct]="m.distinct">{{ dots() }}{{ m.san | san }}</span>{{ ' ' }} }
            </p>
          }
          @if (c.setup.spot.ply >= 0) {
            <button mat-icon-button type="button" class="pin" [class.on]="pins.isAt(c.setup.spot)" [attr.aria-pressed]="pins.isAt(c.setup.spot)"
                    [disabled]="pins.full && !pins.isPinned(c.setup.spot)" (click)="pins.toggle(c.setup.spot)"
                    [appIconLabel]="(pins.isAt(c.setup.spot) ? 'plans.pins.unpin' : pins.full && !pins.isPinned(c.setup.spot) ? 'plans.pins.full' : 'plans.pins.pin') | translate">
              <mat-icon>push_pin</mat-icon>
            </button>
          }
        </article>
      }
    </div>
  `,
  styles: [`
    :host { display: block; }
    .desc { margin: 0 0 12px; font-size: 13px; color: color-mix(in srgb, var(--rh-ink) 60%, transparent); }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(260px, 100%), 1fr)); gap: 16px; }
    article { position: relative; min-width: 0; padding: 12px; border-radius: 12px; background: var(--mat-sys-surface-container); }
    h2 { margin: 0; padding-right: 40px; font-size: 1.125rem; }
    .n { margin: 2px 0 8px; font-size: 13px; color: color-mix(in srgb, var(--rh-ink) 60%, transparent); }
    .board { width: 100%; aspect-ratio: 1; }
    .board app-chess-board { display: block; width: 100%; }
    .moves { margin: 8px 0 0; line-height: 1.5; }
    .moves span { white-space: nowrap; }
    .label { margin-right: 4px; font-size: 13px; color: color-mix(in srgb, var(--rh-ink) 60%, transparent); }
    .distinct { padding: 0 4px; border-radius: 4px; font-weight: 600; background: color-mix(in srgb, var(--rh-accent) 22%, transparent); }
    .pin { position: absolute; right: 4px; top: 4px; }
    .pin.on { color: var(--rh-accent); }
  `],
})
export class PlanSetupsViewComponent {
  readonly chapter = input.required<PlanChapter>();
  protected readonly pins = inject(PlanPins);

  readonly dots = computed(() => this.chapter().color === 'b' ? '…' : '');
  readonly cards = computed(() => (this.chapter().setups ?? []).map(setup => ({
    setup,
    fen: fenAt(this.chapter(), setup.spot.line, setup.spot.ply),
    marks: setup.marks.map((sq): BoardArrow => ({ from: sq, to: sq, brush: 'yellow' })),
  })));

  number(ply: number): string { return Math.floor(ply / 2) + 1 + (blackPly(ply) ? '…' : '.'); }
}
