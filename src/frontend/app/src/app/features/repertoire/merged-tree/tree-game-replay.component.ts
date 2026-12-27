import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { GameReplayComponent } from '../../../shared/player-card/game-replay.component';
import type { TreeGame } from '../../prep/prep.models';

/** Eine Partie des Spielers nachspielen; sie beginnt an der Stellung, aus der sie geöffnet wurde. */
@Component({
  selector: 'app-tree-game-replay',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatIconModule, TranslatePipe, GameReplayComponent],
  template: `
    <button mat-button type="button" class="close-game" (click)="closed.emit()">
      <mat-icon>arrow_back</mat-icon>{{ 'common.back' | translate }}
    </button>
    <lh-game-replay [pgn]="game().pgn!" [flipped]="flipped()" [startAt]="startAt()" />
  `,
  /* lh-game-replay bringt nur wenig eigene Gestaltung mit, die Regeln stehen sonst bei LeagueHub und der Vorbereitung. */
  styles: [`
    :host { display: block; }
    .close-game { min-height: 44px; margin-left: -8px; }
    :host ::ng-deep {
      .replay { outline: none; }
      .replay-head { margin: 4px 0 12px; overflow-wrap: anywhere; }
      .replay-head .muted { display: block; font-size: 0.85rem; }
      .muted { color: color-mix(in srgb, var(--rh-ink) 65%, transparent); }
      .replay-body { display: grid; grid-template-columns: minmax(0, clamp(280px, min(52vw, calc(100dvh - 260px)), 640px)) minmax(0, 1fr); gap: 16px; align-items: start; }
      .replay-nav { display: flex; gap: 8px; margin-top: 8px; }
      .replay-nav button { flex: 1; min-height: 44px; font-size: 16px; border: 1px solid var(--mat-sys-outline); border-radius: 22px;
        background: none; color: var(--mat-sys-primary); cursor: pointer; }
      .replay-nav button:disabled { opacity: 0.38; cursor: default; }
      .replay-moves ol { list-style: none; margin: 0; padding: 0; columns: 2 9rem; column-gap: 12px; }
      .replay-moves li { break-inside: avoid; font-variant-numeric: tabular-nums; }
      .replay-moves .mv { min-width: 44px; min-height: 32px; padding: 2px 6px; border: 0; border-radius: 4px; background: none; color: inherit;
        font: inherit; cursor: pointer; }
      .replay-moves .mv:hover { background: color-mix(in srgb, currentColor 8%, transparent); }
      .replay-moves .mv.on { background: var(--mat-sys-primary); color: var(--mat-sys-on-primary); }
    }
    @media (max-width: 599.98px) {
      :host { padding: 0 12px 16px; }
      .close-game { margin-left: -4px; }
      :host ::ng-deep .replay-body { grid-template-columns: minmax(0, 1fr); }
      :host ::ng-deep .replay-board { justify-self: center; width: min(100%, max(240px, calc(100dvh - 300px))); }
      :host ::ng-deep .replay-moves .mv { min-height: 40px; }
    }
  `],
})
export class TreeGameReplayComponent {
  readonly game = input.required<TreeGame>();
  readonly flipped = input(false);
  readonly closed = output<void>();
  /** Der Halbzug DIESER Partie, nach dem die Stellung steht; bei Zugumstellung ein anderer als im Baum. */
  readonly startAt = computed(() => ({ kind: 'ply' as const, ply: this.game().ply - 1 }));
}
