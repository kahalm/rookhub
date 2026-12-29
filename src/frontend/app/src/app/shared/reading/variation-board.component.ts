import { ChangeDetectionStrategy, Component, booleanAttribute, computed, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { SanPipe } from '../chess/san.pipe';
import { IconLabelDirective } from '../icon-label/icon-label.directive';
import { ShortcutKeyPipe } from '../shortcuts/shortcut-key.pipe';
import { MoveNavComponent } from '../move-nav/move-nav.component';
import { BoardArrow, ChessBoardComponent } from '../pgn-viewer/chess-board.component';
import { MoveTaker, OwnMovesComponent } from './own-moves.component';
import type { ReadingPosition } from './reading-cursor';
import type { CommentPart } from './reading.util';

/** Was das zweite Brett zeigt. */
export interface VariationView {
  /** Stellung in der Variante; `null` = man ist in der Linie. */
  position: ReadingPosition | null;
  /** Vorher: Stellung, in der die erste Variante beginnt. */
  idle: string | null;
  /** Varianten an dieser Stelle und die wievielte offen ist (ab 1; 0 = keine davon). */
  count: number;
  n: number;
  /** Der Zug auf dem Brett, in der Linie der, zu dem die Varianten gehören. */
  move: string;
  atEnd: boolean;
  /** Selbst ausprobierte Züge und der gezeigte davon. */
  own?: readonly CommentPart[] | null;
  part?: CommentPart | null;
}
export type VariationStep = 'first' | 'previous' | 'next' | 'last' | 'down' | 'out';

/**
 * Zweites Brett für Varianten (DESIGN 8.1): das große bleibt bei der Linie stehen. `compact` = neben dem großen Brett (schmaler
 * Bildschirm), dort blättert dessen Leiste.
 */
@Component({
  selector: 'app-variation-board',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatIconModule, TranslatePipe, ShortcutKeyPipe, SanPipe, IconLabelDirective, MoveNavComponent, ChessBoardComponent, OwnMovesComponent],
  host: { '(click)': '$event.stopPropagation()' },
  template: `
    @let v = view();
    @if (fen(); as shown) {
      <div class="board" [class.on]="v.position" [class.tall]="v.own && taker()"><app-chess-board fullscreenMode="none" [fen]="shown" [lastMove]="v.position?.lastMove" [flipped]="flipped()" [arrows]="arrows()" /></div>
    } @else { <div class="board none">{{ (v.move ? 'reading.second.none' : 'reading.second.noneAtStart') | translate: { move: (v.move | san:'text') } }}</div> }
    @if (v.position) {
      @if (!compact()) {
        <div class="nav"><app-move-nav keys [keepFocus]="true" [atEnd]="v.atEnd" (first)="step.emit('first')" (previous)="step.emit('previous')" (next)="step.emit('next')" (last)="step.emit('last')" /></div>
      }
      <div class="cap">
        @if (v.own; as own) { <app-own-moves [moves]="own" [active]="v.part ?? null" [taker]="taker()" (pick)="pick.emit($event)" /> }
        @else { <span role="status">@if (v.n) { <b>{{ 'reading.second.of' | translate: { n: v.n, of: v.count } }}</b> } {{ v.move | san:'text' }}</span> }
        @if (v.n && v.n < v.count) {
          <button mat-icon-button type="button" class="down" [attr.aria-keyshortcuts]="'variantDown' | shortcutKey: true" (click)="step.emit('down')" [appIconLabel]="('reading.second.next' | translate) + ' (' + ('variantDown' | shortcutKey) + ')'"><mat-icon>keyboard_arrow_down</mat-icon></button>
        }
        <button mat-icon-button type="button" class="out" [attr.aria-keyshortcuts]="'out' | shortcutKey: true" (click)="step.emit('out')" [appIconLabel]="('reading.second.back' | translate) + ' (' + ('out' | shortcutKey) + ')'"><mat-icon>close</mat-icon></button>
      </div>
    } @else if (v.count) {
      <button mat-button type="button" class="open" [attr.aria-keyshortcuts]="'variantDown' | shortcutKey: true" (click)="step.emit('down')">{{ (v.count === 1 ? 'reading.second.one' : 'reading.second.many') | translate: { n: v.count } }} <kbd>{{ 'variantDown' | shortcutKey }}</kbd></button>
    }
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    /* Neben dem Text (dort ist die Spalte ein Größen-Container) bleibt unter dem Brett Platz für Leiste und Zeile. */
    .board { width: min(100%, max(140px, 100cqh - 100px)); margin: 0 auto; opacity: 0.45; }
    .board.tall { width: min(100%, max(140px, 100cqh - 154px)); }   /* eigene Züge und „Übernehmen“ sind höher als eine Zeile */
    .board.on { opacity: 1; outline: 3px dashed var(--rh-warn); outline-offset: 1px; }
    .none { display: grid; place-items: center; box-sizing: border-box; aspect-ratio: 1; padding: 12px; opacity: 1; border: 1px dashed var(--mat-sys-outline-variant);
      color: var(--mat-sys-on-surface-variant); font-size: 0.875rem; text-align: center; }
    .board + .cap { margin-top: 8px; }
    .nav { display: flex; justify-content: center; margin-top: 4px; }
    .nav app-move-nav { --mat-icon-button-state-layer-size: 40px; }
    .cap { display: flex; align-items: center; min-height: 40px; font-size: 0.875rem; }
    .cap span, .cap app-own-moves { flex: 1; min-width: 0; line-height: 1.3; }
    .cap b { display: block; font-weight: 600; }
    .cap button { flex: none; }
    .open { margin-top: 4px; }
    kbd { margin-left: 4px; padding: 0 5px; border: 1px solid currentColor; border-radius: 4px; font: inherit; }
    @media (hover: none) { kbd { display: none; } }
  `],
})
export class VariationBoardComponent {
  readonly view = input.required<VariationView>();
  readonly flipped = input(false);
  readonly arrows = input<BoardArrow[]>([]);
  readonly compact = input(false, { transform: booleanAttribute });
  readonly taker = input<MoveTaker | null>(null);
  readonly step = output<VariationStep>();
  readonly pick = output<CommentPart>();
  readonly fen = computed(() => this.view().position?.fen ?? this.view().idle);
}
