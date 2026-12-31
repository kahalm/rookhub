import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { formatPct } from '../format/pct';

/**
 * Ergebnisbalken Weiß/Remis/Schwarz (Gesamtbaum, Eröffnungs-Explorer). Jeder Teil zeigt seine Zahl, sobald sie hineinpasst, mit
 * Prozentzeichen erst bei mehr Platz. Es zählt die gezeichnete Breite, nicht der Anteil: 20 % sind am Handy schmal, breit nicht.
 */
@Component({
  selector: 'app-result-bar',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { role: 'img', '[attr.aria-label]': 'label()' },
  template: `
    @for (p of parts(); track p.side) {
      <span class="part" [class]="p.side" [style.width.%]="p.width"><span class="short">{{ p.short }}</span><span class="long">{{ p.long }}</span></span>
    }
  `,
  styles: [`
    :host { display: flex; box-sizing: border-box; height: 16px; overflow: hidden; border: 1px solid color-mix(in srgb, currentColor 30%, transparent);
      border-radius: 3px; font-size: 10px; line-height: 14px; text-align: center; white-space: nowrap; font-variant-numeric: tabular-nums; }
    .part { container-type: inline-size; overflow: hidden; }
    .white { background: var(--rh-result-white); color: var(--rh-on-result-white); }
    .draws { background: var(--rh-result-draw); color: var(--rh-on-result-draw); }
    .black { background: var(--rh-result-black); color: var(--rh-on-result-black); }
    .short, .long { display: none; }
    @container (min-width: 16px) { .short { display: inline; } }
    @container (min-width: 32px) { .short { display: none; } .long { display: inline; } }
  `],
})
export class ResultBarComponent {
  /** Anteile in Prozent (0–100). */
  readonly white = input.required<number>();
  readonly draws = input.required<number>();
  readonly black = input.required<number>();
  readonly label = input.required<string>();

  readonly parts = computed(() => ([['white', this.white()], ['draws', this.draws()], ['black', this.black()]] as const)
    .map(([side, width]) => ({ side, width, short: width.toFixed(0), long: formatPct(width) })));
}
