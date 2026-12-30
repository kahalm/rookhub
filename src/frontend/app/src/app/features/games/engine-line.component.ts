import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import { SanPipe } from '../../shared/chess/san.pipe';
import { figurineNotation } from '../../shared/chess/san-notation';
import { LiveMove } from './live-engine-session';
import { ActiveLine, activeAt, clickableLine } from './engine-line.util';

/** Klick auf einen Zug einer Engine-Linie: die ganze Linie ab ihrer Stellung und wie viele Züge davon gelten. */
export interface EngineLinePick { fen: string; line: LiveMove[]; at: number; }

/**
 * Eine Engine-Linie als Zugfolge, deren Züge Textknöpfe sind (1.107.0, Wunsch 2026-12-05): Klick zeigt die Stellung nach
 * dem Zug auf dem Brett der Seite, ← → laufen weiter. Der Zug, der gerade auf dem Brett steht, ist hervorgehoben (fett,
 * Akzentfläche, `aria-current` — im E-Ink-Modus Rahmen statt Fläche). Was nicht als Zug lesbar ist, bleibt Text.
 */
@Component({
  selector: 'app-engine-line',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SanPipe, TranslatePipe],
  template: `@for (p of line().parts; track $index) {@if (p.at) {<button type="button" class="mv" [class.on]="p.at === current()"
    [attr.aria-current]="p.at === current() ? 'step' : null" [attr.title]="'games.engineLine.show' | translate"
    [attr.aria-label]="figurine() ? (p.text | san:'spokenText') : null" (click)="pick(p.at)">{{ p.text | san:'text' }}</button>} @else {{{ p.text | san:'text' }}}}`,
  styles: [`
    :host { display: inline; }
    .mv {
      all: unset; cursor: pointer; border-radius: 3px; padding: 0 1px;
      text-decoration: underline dotted color-mix(in srgb, currentColor 35%, transparent); text-underline-offset: 2px;
    }
    .mv:hover { background: color-mix(in srgb, currentColor 12%, transparent); }
    .mv:focus-visible { outline: 2px solid var(--rh-accent, currentColor); outline-offset: 1px; }
    .mv.on { font-weight: 700; background: color-mix(in srgb, var(--rh-accent, currentColor) 22%, transparent); text-decoration: none; }
    :host-context(.eink) .mv.on { background: none; box-shadow: inset 0 0 0 2px currentColor; }
  `],
})
export class EngineLineComponent {
  readonly figurine = figurineNotation;
  /** Stellung, für die die Linie gerechnet wurde. */
  readonly fen = input.required<string>();
  /** Die Linie in SAN mit Zugnummern („7... Qc7 8. h3"). */
  readonly san = input.required<string>();
  /** Variante auf dem Brett (Kennung + Zeiger) — trifft sie diese Linie, ist ihr Zug hervorgehoben. */
  readonly active = input<ActiveLine | null>(null);
  readonly picked = output<EngineLinePick>();

  readonly line = computed(() => clickableLine(this.fen(), this.san()));
  readonly current = computed(() => activeAt(this.line(), this.active()));

  pick(at: number): void {
    this.picked.emit({ fen: this.fen(), line: this.line().moves, at });
  }
}
