import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import { EinkService } from '@rh/core/eink.service';
import { LEGEND_PIN, einkPinImage } from './pin-eink';
import { MIXED, PIN_COLOUR_SCHEMES, PinColourBy, PinPattern, legendOf } from './pin-palette';

/**
 * Das Kartenzubehoer der Turnierkarte: Auswahl „Einfaerben nach" und die aufklappbare Legende.
 * Reine Darstellung — die Wahl geht als `colourPicked` an die Karte, die die Punkte umfaerbt und
 * sie nach draussen meldet. Die Karte haelt den umgebenden Kasten (`.map-chrome`), weil dort
 * Leaflets `disableClickPropagation` sitzt.
 */
@Component({
  selector: 'app-map-legend',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslatePipe],
  template: `
    <label class="colour-by">
      <span>{{ 'tournamentDirectory.map.colourBy' | translate }}</span>
      <!-- [selected] je Option: [value] am <select> greift beim ersten Zeichnen, bevor die
           @for-Optionen stehen — ein gemerktes Merkmal zeigte dann „Bedenkzeit" (P15/4e). -->
      <select [value]="colourBy()" (change)="pick($event)">
        @for (scheme of schemes; track scheme) {
          <option [value]="scheme" [selected]="scheme === colourBy()">
            {{ 'tournamentDirectory.map.colourScheme.' + scheme | translate }}
          </option>
        }
      </select>
    </label>

    <button type="button" class="legend-toggle" (click)="toggleLegend()"
            [attr.aria-expanded]="legendOpen()">
      <span class="chevron" [class.open]="legendOpen()">&#9656;</span>
      {{ 'tournamentDirectory.map.legendTitle' | translate }}
    </button>

    @if (legendOpen()) {
    <ul class="legend">
      @for (category of legend(); track category.key) {
        <li>
          @if (eink) { <img [src]="pins[category.pattern]" alt="" [width]="pinSize.width" [height]="pinSize.height" /> }
          @else { <i [style.background]="category.fill" [style.border-color]="category.stroke"></i> }
          {{ category.label | translate }}
        </li>
      }
      @if (mixed()) {
        <li>
          @if (eink) { <img [src]="pins[mixedCategory.pattern]" alt="" [width]="pinSize.width" [height]="pinSize.height" /> }
          @else { <i [style.background]="mixedCategory.fill" [style.border-color]="mixedCategory.stroke"></i> }
          {{ mixedCategory.label | translate }}
        </li>
      }
      <li>
        @if (eink) { <img [src]="pins.marked" alt="" [width]="pinSize.width" [height]="pinSize.height" /> } @else { <i class="marked"></i> }
        {{ 'tournamentDirectory.map.legend.bookmarked' | translate }}
      </li>
      <li>
        @if (eink) { <img [src]="pins.vague" alt="" [width]="pinSize.width" [height]="pinSize.height" /> } @else { <i class="vague"></i> }
        {{ 'tournamentDirectory.map.legend.approximate' | translate }}
      </li>
    </ul>
    }
  `,
  styleUrls: ['./map-legend.component.scss'],
  host: { '[class.eink]': 'eink' },
})
export class MapLegendComponent {
  /** Das gewaehlte Merkmal; die Legende zeigt seine Klassen in dieser Reihenfolge. */
  readonly colourBy = input<PinColourBy>('speed');
  /**
   * Steht auf der Karte ein gebuendelter Punkt mit UNTERSCHIEDLICHEN Klassen? Nur dann gehoert
   * „gemischt" in die Legende — sonst erklaerte sie eine Farbe, die nirgends vorkommt.
   */
  readonly mixed = input(false);
  /** Der Betrachter hat ein anderes Merkmal gewaehlt. */
  readonly colourPicked = output<PinColourBy>();

  /** E-Ink-Modus: die Legende zeigt dieselben gezeichneten Pins wie die Karte (`pin-eink`). */
  protected readonly eink = inject(EinkService).enabled();
  protected readonly pinSize = LEGEND_PIN;
  protected readonly pins = this.eink ? {
    solid: einkPinImage({ pattern: 'solid' }), open: einkPinImage({ pattern: 'open' }), hatch: einkPinImage({ pattern: 'hatch' }),
    dots: einkPinImage({ pattern: 'dots' }), unknown: einkPinImage({ pattern: 'unknown' }),
    marked: einkPinImage({ pattern: 'open', marked: true }), vague: einkPinImage({ pattern: 'open', vague: true }),
  } : {} as Record<PinPattern | 'marked' | 'vague', string>;

  readonly schemes = PIN_COLOUR_SCHEMES;
  readonly mixedCategory = MIXED;
  readonly legend = computed(() => legendOf(this.colourBy()));

  /**
   * Ist die Legende aufgeklappt? Zugeklappt als Vorgabe: sie erklaert eine Bildsprache, die man
   * EINMAL nachliest — dauerhaft aufgeklappt verdeckt sie auf einem Handy ein Viertel der Karte,
   * also genau das, wofuer man sie aufgeschlagen hat. Im E-Ink-Modus offen: Muster statt Farben
   * erklaeren sich nicht von selbst.
   */
  readonly legendOpen = signal(this.eink);

  toggleLegend(): void {
    this.legendOpen.update(open => !open);
  }

  pick(event: Event): void {
    this.colourPicked.emit((event.target as HTMLSelectElement).value as PinColourBy);
  }
}
