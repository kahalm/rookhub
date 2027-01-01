import { ChangeDetectionStrategy, Component, input, output, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { PositionRepertoiresComponent } from '../../repertoire/position-repertoires.component';
import { PositionGamesComponent } from './position-games.component';
import { PositionBooksComponent } from './position-books.component';
import { IconLabelDirective } from '../../../shared/icon-label/icon-label.directive';

export type LookupKind = 'reps' | 'games' | 'books';
export const LOOKUP_KINDS: readonly LookupKind[] = ['reps', 'games', 'books'];
const ICONS: Record<LookupKind, string> = { reps: 'menu_book', games: 'format_list_numbered', books: 'auto_stories' };

/**
 * Stellungssuche am Analysebrett (1.139.0): drei Knöpfe „In welchen Repertoires / Partien / Büchern?". Jeder öffnet
 * einen Reiter (ein zweiter Klick wählt ihn nur aus), jeder Reiter lässt sich mit × schließen. Gezeichnet wird nur der
 * gewählte Reiter — die anderen fragen beim Durchklicken nichts nach.
 */
@Component({
  selector: 'app-position-lookup-tabs',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatIconModule, TranslatePipe, IconLabelDirective,
            PositionRepertoiresComponent, PositionGamesComponent, PositionBooksComponent],
  template: `
    <div class="plt-open">
      @for (k of kinds; track k) {
        <button mat-stroked-button type="button" class="plt-btn" [class.plt-btn-on]="tabs().includes(k)" (click)="open(k)" [disabled]="!fen()">
          <mat-icon>{{ icon(k) }}</mat-icon>{{ 'positionLookup.button.' + k | translate }}
        </button>
      }
    </div>
    @if (tabs().length) {
      <div class="plt-tabs" role="tablist">
        @for (k of tabs(); track k) {
          <div class="plt-tab" [class.plt-tab-on]="active() === k">
            <button type="button" role="tab" class="plt-tab-label" [attr.aria-selected]="active() === k" [attr.id]="'plt-tab-' + k"
                    [attr.aria-controls]="'plt-panel-' + k" (click)="active.set(k)">
              <mat-icon>{{ icon(k) }}</mat-icon>{{ 'positionLookup.tab.' + k | translate }}
            </button>
            <button mat-icon-button type="button" class="plt-close" (click)="close(k)"
                    [appIconLabel]="'positionLookup.close' | translate:{ name: ('positionLookup.tab.' + k | translate) }">
              <mat-icon>close</mat-icon>
            </button>
          </div>
        }
      </div>
      <div class="plt-panel" role="tabpanel" [attr.id]="'plt-panel-' + active()" [attr.aria-labelledby]="'plt-tab-' + active()">
        @switch (active()) {
          @case ('reps') { <app-position-repertoires [fen]="fen()" [embedded]="true" (playMoves)="playMoves.emit($event)" /> }
          @case ('games') { <app-position-games [fen]="fen()" /> }
          @case ('books') { <app-position-books [fen]="fen()" /> }
        }
      </div>
    }
  `,
  styles: [`
    :host { display: block; }
    .plt-open { display: flex; flex-wrap: wrap; gap: 8px; }
    .plt-btn-on { background: color-mix(in srgb, var(--mat-sys-primary) 12%, transparent); }
    /* E-Ink: doppelt dicker Rahmen statt Tönung. */
    :host-context(html.eink) .plt-btn-on { background: var(--mat-sys-surface); box-shadow: inset 0 0 0 2px var(--mat-sys-outline); }
    .plt-tabs { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 10px; border-bottom: 1px solid color-mix(in srgb, currentColor 15%, transparent); }
    .plt-tab { display: inline-flex; align-items: center; border-radius: 8px 8px 0 0; border: 1px solid transparent; border-bottom: none; }
    .plt-tab-on { border-color: color-mix(in srgb, currentColor 15%, transparent); background: color-mix(in srgb, currentColor 5%, transparent); }
    .plt-tab-label { display: inline-flex; align-items: center; gap: 4px; font: inherit; font-size: .85rem; color: inherit; background: none; border: none; padding: 6px 4px 6px 10px; cursor: pointer; min-height: 36px; }
    .plt-tab-on .plt-tab-label { font-weight: 600; color: var(--rh-accent, inherit); }
    .plt-tab-label mat-icon { font-size: 18px; width: 18px; height: 18px; }
    .plt-close { --mdc-icon-button-state-layer-size: 32px; --mdc-icon-button-icon-size: 16px; width: 32px; height: 32px; padding: 4px; }
    .plt-close mat-icon { font-size: 16px; width: 16px; height: 16px; }
    .plt-panel { padding-top: 10px; }
    /* Am Handy nur der Name, damit drei Reiter in einer Zeile auf der Grundlinie stehen; das Symbol trägt der Knopf darüber. */
    @media (max-width: 599.98px) {
      /* Der Rollkasten schneidet ab, was über ihn ragt: Höhe für 44 px Tippfläche, Fokusrahmen innen. */
      .plt-tabs { flex-wrap: nowrap; gap: 2px; overflow-x: auto; overflow-y: hidden; margin-top: 4px; padding-top: 6px; }
      .plt-tabs button:focus-visible { outline-offset: -3px !important; }
      .plt-tab { flex: none; }
      .plt-tab-label { white-space: nowrap; padding-left: 8px; min-height: 44px; }
      .plt-tab-label mat-icon { display: none; }
    }
  `],
})
export class PositionLookupTabsComponent {
  readonly fen = input('');
  /** Baum der Repertoire-Sicht: Zugfolge aufs Brett spielen. */
  readonly playMoves = output<string[]>();

  readonly kinds = LOOKUP_KINDS;
  readonly tabs = signal<LookupKind[]>([]);
  readonly active = signal<LookupKind | null>(null);

  icon(k: LookupKind): string { return ICONS[k]; }

  open(k: LookupKind): void {
    if (!this.tabs().includes(k)) this.tabs.update(t => [...t, k]);
    this.active.set(k);
  }

  close(k: LookupKind): void {
    const rest = this.tabs().filter(t => t !== k);
    this.tabs.set(rest);
    if (this.active() === k) this.active.set(rest.length ? rest[rest.length - 1] : null);
  }
}
