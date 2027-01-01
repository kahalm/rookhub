import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { MoveClass } from './game-review.util';
import { MOVE_CLASS_GLYPHS, MOVE_CLASS_SYMBOLS } from './move-badge.util';

/** Zeichen einer Zug-Klasse in der Schriftfarbe der Umgebung — gezeichnet, wo das Textzeichen als Emoji erschiene. */
@Component({
  selector: 'app-move-class-symbol',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `@if (glyph(); as g) {<svg viewBox="0 0 24 24" aria-hidden="true"><path [attr.d]="g.d" [attr.fill]="g.stroke ? 'none' : 'currentColor'"
    [attr.stroke]="g.stroke ? 'currentColor' : null" [attr.stroke-width]="g.stroke ?? null" stroke-linecap="round" stroke-linejoin="round" /></svg>} @else {{{ text() }}}`,
  styles: [`svg { display: inline-block; width: 12px; height: 12px; vertical-align: -2px; }`],
})
export class MoveClassSymbolComponent {
  cls = input.required<MoveClass>();
  readonly glyph = computed(() => MOVE_CLASS_GLYPHS[this.cls()]);
  readonly text = computed(() => MOVE_CLASS_SYMBOLS[this.cls()]);
}
