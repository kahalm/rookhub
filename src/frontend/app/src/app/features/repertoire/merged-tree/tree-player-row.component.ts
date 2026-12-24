import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { IconLabelDirective } from '../../../shared/icon-label/icon-label.directive';
import { PLAYER_YEARS, PlayerRole, TreePlayer } from './tree-player.util';

/** Schalter „Gegner | Vorbild“, breit in der Spielerzeile und am Handy in den Optionen. */
@Component({
  selector: 'app-tree-player-role',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonToggleModule, TranslatePipe],
  template: `
    <mat-button-toggle-group [value]="role()" (change)="roleChange.emit($event.value)" hideSingleSelectionIndicator="true"
                             [attr.aria-label]="'repertoire.mergedTree.player.roleRow' | translate">
      <mat-button-toggle value="opponent">{{ 'repertoire.mergedTree.player.opponent' | translate }}</mat-button-toggle>
      <mat-button-toggle value="model">{{ 'repertoire.mergedTree.player.model' | translate }}</mat-button-toggle>
    </mat-button-toggle-group>
  `,
  styles: [`:host { display: block; flex: none; --mat-button-toggle-height: 44px; }`],
})
export class TreePlayerRoleComponent {
  readonly role = input.required<PlayerRole>();
  readonly roleChange = output<PlayerRole>();
}

/** Zeile über der Zugliste, solange ein Spieler gewählt ist. Am Handy zeigt sie nur den Stand, umgestellt wird in den Optionen. */
@Component({
  selector: 'app-tree-player-row',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatIconModule, TranslatePipe, IconLabelDirective, TreePlayerRoleComponent],
  template: `
    @let p = player();
    @if (compact()) {
      <button type="button" class="status" [disabled]="locked()" (click)="openOptions.emit()">
        <mat-icon>person</mat-icon>
        <span class="text">
          <span class="player-name">{{ p.name }}</span>
          <small>{{ 'repertoire.mergedTree.player.' + (p.role === 'model' ? 'asModel' : 'asOpponent') | translate }} ·
            {{ 'repertoire.mergedTree.player.' + (p.allYears ? 'statusAllYears' : 'statusLastYears') | translate: { years } }}</small>
        </span>
      </button>
    } @else {
      <mat-icon>person</mat-icon>
      <span class="player-name">{{ p.name }}</span>
      <button mat-button type="button" class="all-years" [attr.aria-pressed]="p.allYears" (click)="toggleYears.emit()">
        {{ (p.allYears ? 'repertoire.mergedTree.player.allYears' : 'repertoire.mergedTree.player.lastYears') | translate: { years } }}
      </button>
      <app-tree-player-role [role]="p.role" (roleChange)="roleChange.emit($event)" />
    }
    <button mat-icon-button type="button" class="clear-player" (click)="clear.emit()"
            [appIconLabel]="'repertoire.mergedTree.player.useEveryone' | translate">
      <mat-icon>close</mat-icon>
    </button>
  `,
  styles: [`
    :host { flex: none; display: flex; flex-wrap: wrap; align-items: center; gap: 2px 8px; min-height: 48px; padding-left: 12px;
      background: color-mix(in srgb, var(--mat-sys-primary) 10%, transparent); }
    :host(.compact) { flex-wrap: nowrap; padding-left: 0; }
    mat-icon { flex: none; }
    .player-name { flex: 1 1 8rem; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 500; }
    button { flex: none; min-height: 44px; }
    .clear-player { margin-left: auto; --mat-icon-button-state-layer-size: 44px; }
    /* Schmale Spalte neben dem Brett: Name und ✕ oben, die Schalter darunter. */
    @media (min-width: 600px) and (max-width: 899.98px) {
      .player-name { flex-basis: calc(100% - 100px); }
      .clear-player { order: 1; }
      .all-years, app-tree-player-role { order: 2; }
    }
    .status { flex: 1 1 auto; min-width: 0; min-height: 48px; display: flex; align-items: center; gap: 8px; padding: 2px 0 2px 12px; border: 0;
      background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }
    .status:disabled { cursor: default; }
    .status:focus-visible { outline: 2px solid var(--mat-sys-primary); outline-offset: -2px; }
    .text { flex: 1; min-width: 0; line-height: 1.3; }
    .text .player-name, .text small { display: block; }
    .text small { font-size: 0.75rem; color: color-mix(in srgb, var(--rh-ink) 70%, transparent); }
  `],
  host: { '[class.compact]': 'compact()' },
})
export class TreePlayerRowComponent {
  readonly player = input.required<TreePlayer>();
  /** Handy: eine Statuszeile statt der Schalter. */
  readonly compact = input(false);
  /** Bei offenem Entwurf gibt es keine Reiter, also auch keinen Weg in die Optionen. */
  readonly locked = input(false);
  readonly openOptions = output<void>();
  readonly toggleYears = output<void>();
  readonly roleChange = output<PlayerRole>();
  readonly clear = output<void>();
  readonly years = PLAYER_YEARS;
}
