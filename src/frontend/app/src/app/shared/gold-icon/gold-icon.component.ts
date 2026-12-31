import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { GOLD_ICONS, GoldIconName, GoldIconShape } from './gold-icons';

let nextId = 0;

/**
 * Großes goldenes Schmuck-Symbol (Startseiten-Kacheln, Leerzustände; docs/DESIGN.md 3.5). Farben aus `--rh-gold-*`:
 * hell ein dunkleres Gold, E-Ink schwarz. Rein dekorativ (`aria-hidden`) — der Text daneben trägt die Bedeutung.
 */
@Component({
  selector: 'app-gold-icon',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { 'aria-hidden': 'true', '[style.width.px]': 'size()', '[style.height.px]': 'size()' },
  template: `
    <svg viewBox="0 0 128 128" focusable="false">
      <defs>
        <!-- userSpaceOnUse: Punkte auf einer Linie haben eine Box ohne Höhe, ein Verlauf an der Box malte sie nicht. -->
        <linearGradient [attr.id]="gradientId" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="128" y2="128">
          <stop class="g1" offset="0" /><stop class="g2" offset=".34" /><stop class="g3" offset=".7" /><stop class="g1" offset="1" />
        </linearGradient>
      </defs>
      <path class="line" [attr.d]="shape().d" [attr.stroke]="stroke" />
      @if (shape().dots; as dots) { <path class="dots" [attr.d]="dots" [attr.stroke]="stroke" /> }
    </svg>
  `,
  styles: [`
    :host { display: block; flex: none; }
    svg { display: block; width: 100%; height: 100%; overflow: visible; }
    path { fill: none; stroke-linecap: round; stroke-linejoin: round; }
    .line { stroke-width: 6; }
    .dots { stroke-width: 13; }
    .g1 { stop-color: var(--rh-gold-light); }
    .g2 { stop-color: var(--rh-gold-mid); }
    .g3 { stop-color: var(--rh-gold-deep); }
  `],
})
export class GoldIconComponent {
  readonly name = input.required<GoldIconName>();
  readonly size = input(56);
  protected readonly shape = computed<GoldIconShape>(() => GOLD_ICONS[this.name()]);
  protected readonly gradientId = `rh-gold-${nextId++}`;
  protected readonly stroke = `url(#${this.gradientId})`;
}
