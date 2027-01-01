import { ChangeDetectionStrategy, Component, Injector, afterNextRender, booleanAttribute, computed, inject, input, output, viewChild } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { SanPipe } from '../chess/san.pipe';
import { IconLabelDirective } from '../icon-label/icon-label.directive';
import { ShortcutKeyPipe } from '../shortcuts/shortcut-key.pipe';
import { BoardArrow, ChessBoardComponent } from '../pgn-viewer/chess-board.component';
import { MoveTaker, OwnMovesComponent } from './own-moves.component';
import type { ReadingPosition } from './reading-cursor';
import type { CommentPart } from './reading.util';

/** Was das zweite Brett zeigt. */
export interface VariationView {
  /** Stellung in der Variante; `null` = man ist in der Linie. */
  position: ReadingPosition | null;
  /** Vorher: Stellung, in der die erste Variante beginnt, sonst die der Linie. Von dort aus zieht man selbst. */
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
 * Zweites Brett für Varianten (DESIGN 8.1): das erste bleibt bei der Linie stehen, geblättert wird mit dessen Leiste. Auf schmalen
 * Bildschirmen steht alles zusammen; sonst das Brett gleich groß daneben (`part="board"`) und was dazu gehört in der Spalte (`part="info"`).
 */
@Component({
  selector: 'app-variation-board',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatIconModule, TranslatePipe, ShortcutKeyPipe, SanPipe, IconLabelDirective, ChessBoardComponent, OwnMovesComponent],
  host: { '(click)': '$event.stopPropagation()' },
  template: `
    @let v = view();
    @let t = taker();
    @if (part() !== 'info' && fen(); as shown) {
      @if (part() === 'board') { <div class="name">{{ (v.position ? ('boardView.line' | translate: { move: v.move }) : (locked() ? 'reading.second.here' : 'reading.second.tryHere') | translate) | san:'text' }}</div> }
      <div class="board"><app-chess-board fullscreenMode="none" [fen]="shown" [lastMove]="v.position?.lastMove" [flipped]="flipped()" [arrows]="arrows()" [playable]="!locked()" (userMove)="played($event.san)" /></div>
    }
    @if (part() === 'board') {}
    @else if (v.position) {
      <div class="cap">
        @if (v.own; as own) { <app-own-moves [moves]="own" [active]="v.part ?? null" [taker]="t" (pick)="pick.emit($event)" /> }
        @else { <span role="status">@if (v.n) { <b>{{ 'reading.second.of' | translate: { n: v.n, of: v.count } }}</b> } {{ v.move | san:'text' }}</span> }
        @if (!v.own && t?.can() && !t!.taken()) {
          <button mat-icon-button type="button" class="take-variant" (click)="t!.take()" [appIconLabel]="'reading.second.take' | translate: { move: (v.move | san:'text') }"><mat-icon>playlist_add</mat-icon></button>
        }
        @if ((v.own || t?.taken()) && t?.canNote()) {
          <button mat-icon-button type="button" class="note" (click)="t!.note()" [appIconLabel]="'reading.writeComment' | translate: { move: (v.move | san:'text') }"><mat-icon>add_comment</mat-icon></button>
        }
        @if (v.n && v.n < v.count) {
          <button mat-icon-button type="button" class="down" [attr.aria-keyshortcuts]="'variantDown' | shortcutKey: true" (click)="step.emit('down')" [appIconLabel]="('reading.second.next' | translate) + ' (' + ('variantDown' | shortcutKey) + ')'"><mat-icon>keyboard_arrow_down</mat-icon></button>
        }
        <button mat-icon-button type="button" class="out" [attr.aria-keyshortcuts]="'out' | shortcutKey: true" (click)="step.emit('out')" [appIconLabel]="('reading.second.back' | translate) + ' (' + ('out' | shortcutKey) + ')'"><mat-icon>close</mat-icon></button>
      </div>
    } @else if (v.count && !locked()) {
      <button mat-button type="button" class="open" [attr.aria-keyshortcuts]="'variantDown' | shortcutKey: true" (click)="step.emit('down')">{{ (v.count === 1 ? 'reading.second.one' : 'reading.second.many') | translate: { n: v.count } }} <kbd>{{ 'variantDown' | shortcutKey }}</kbd></button>
    }
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .name { height: 24px; font-size: 0.8125rem; line-height: 24px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: var(--mat-sys-on-surface-variant); }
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
  readonly part = input<'all' | 'board' | 'info'>('all');
  /** Mitten in der Aufgabe: nur ansehen, und nichts nennt Varianten. */
  readonly locked = input(false, { transform: booleanAttribute });
  /** Was ohne Variante dasteht, statt deren Anfang. */
  readonly rest = input<string | null>(null);
  readonly taker = input<MoveTaker | null>(null);
  readonly step = output<VariationStep>();
  readonly pick = output<CommentPart>();
  /** Selbst gezogen, aus der gezeigten Stellung `fen`. */
  readonly play = output<{ san: string; fen: string }>();
  readonly fen = computed(() => this.view().position?.fen ?? this.rest() ?? this.view().idle);
  private readonly board = viewChild(ChessBoardComponent);
  private readonly injector = inject(Injector);

  played(san: string): void {
    const fen = this.fen();
    if (!fen) return;
    this.play.emit({ san, fen });
    // Nimmt die Seite den Zug gerade nicht an, geht die Figur zurück.
    afterNextRender(() => { if (this.fen() === fen) this.board()?.resync(); }, { injector: this.injector });
  }
}
