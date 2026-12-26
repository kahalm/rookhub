import { ChangeDetectionStrategy, Component, ElementRef, afterRenderEffect, input, output, viewChild } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { SanPipe } from '../../../shared/chess/san.pipe';
import { figurineNotation } from '../../../shared/chess/san-notation';
import { IconLabelDirective } from '../../../shared/icon-label/icon-label.directive';
import type { TreeCrumb } from '../repertoire-tree.component';

/** Zugzeile: „Einen Zug zurück“, dann Start und Züge in einer wischbaren Zeile. Am Handy unter dem Brett, breit rechts daneben mit Schaltern am Ende. */
@Component({
  selector: 'app-tree-move-row',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatIconModule, TranslatePipe, SanPipe, IconLabelDirective],
  template: `
    <button mat-icon-button type="button" class="row-back" [disabled]="crumbs().length === 0" (click)="back.emit()"
            [appIconLabel]="'repertoire.tree.back' | translate">
      <mat-icon>{{ backIcon() }}</mat-icon>
    </button>
    <div #scroller class="moves rh-scroll-hint-x">
      <button type="button" class="move" (click)="depth.emit(0)">{{ 'repertoire.tree.start' | translate }}</button>
      @for (crumb of crumbs(); track crumb.depth) {
        <mat-icon class="sep">chevron_right</mat-icon>
        <button type="button" class="move" [class.draft]="crumb.draft" [attr.aria-label]="figurine() ? (crumb.san | san:'spoken') + (crumb.sign ?? '') : null"
                (click)="depth.emit(crumb.depth)">{{ crumb.san | san }}{{ crumb.sign }}</button>
      }
    </div>
    <ng-content />
  `,
  styles: [`
    :host { display: flex; align-items: center; gap: 4px; min-width: 0; padding: 0 8px; }
    .row-back { flex: none; --mat-icon-button-state-layer-size: 44px; }
    .moves { flex: 1; min-width: 0; display: flex; align-items: center; overflow-x: auto; white-space: nowrap; scrollbar-width: none; }
    .move { flex: none; min-width: 44px; min-height: 44px; padding: 0 6px; border: 0; border-radius: 4px; background: none;
      color: inherit; font: inherit; font-weight: 500; cursor: pointer; }
    .move.draft { font-weight: 400; font-style: italic; color: color-mix(in srgb, var(--rh-ink) 65%, transparent); }
    .move:focus-visible { outline: 2px solid var(--mat-sys-primary); outline-offset: -2px; }
    .sep { flex: none; font-size: 18px; width: 18px; height: 18px; color: color-mix(in srgb, var(--rh-ink) 40%, transparent); }
  `],
})
export class TreeMoveRowComponent {
  readonly figurine = figurineNotation;
  readonly crumbs = input<readonly TreeCrumb[]>([]);
  readonly backIcon = input('undo');
  readonly back = output<void>();
  /** Zu dieser Tiefe des Zugpfads; 0 = Start. */
  readonly depth = output<number>();
  private readonly scroller = viewChild.required<ElementRef<HTMLElement>>('scroller');

  constructor() {
    // Nach jedem Zug das Ende zeigen.
    afterRenderEffect(() => {
      this.crumbs();
      const el = this.scroller().nativeElement;
      el.scrollLeft = el.scrollWidth;
    });
  }
}
