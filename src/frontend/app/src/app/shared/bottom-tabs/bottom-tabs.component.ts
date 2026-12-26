import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';

export interface BottomTab<T extends string = string> { id: T; icon: string; /** i18n-Schlüssel */ label: string; }

/**
 * Feste Reiterleiste unten (Handy): Symbol und Beschriftung, der gewählte Reiter mit `aria-pressed`. Der Inhalt darüber gehört
 * der Seite; die Leiste meldet nur die Wahl. Benutzt vom Gesamtbaum und vom Partiefenster (DESIGN 8.1).
 */
@Component({
  selector: 'app-bottom-tabs',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, TranslatePipe],
  template: `
    <nav class="tabs" [attr.aria-label]="label() | translate">
      @for (t of tabs(); track t.id) {
        <button type="button" [class]="'tab tab-' + t.id" [attr.aria-pressed]="selected() === t.id" (click)="selectedChange.emit(t.id)">
          <mat-icon>{{ t.icon }}</mat-icon>
          <span>{{ t.label | translate }}</span>
        </button>
      }
    </nav>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    .tabs { display: flex; }
    .tab { flex: 1; min-width: 0; min-height: 56px; display: flex; flex-direction: column; align-items: center; justify-content: center;
      gap: 2px; padding: 4px 2px; border: 0; background: none; font: inherit; font-size: 0.75rem; cursor: pointer;
      color: var(--mat-sys-on-surface-variant); }
    .tab span { max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .tab mat-icon { box-sizing: content-box; padding: 2px 14px; border-radius: 999px; }
    .tab[aria-pressed='true'] { color: var(--mat-sys-primary); }
    .tab[aria-pressed='true'] mat-icon { background: var(--mat-sys-secondary-container); color: var(--mat-sys-on-secondary-container); }
    .tab:focus-visible { outline: 2px solid var(--mat-sys-primary); outline-offset: -2px; }
  `],
})
export class BottomTabsComponent<T extends string = string> {
  readonly tabs = input.required<readonly BottomTab<T>[]>();
  readonly selected = input.required<T>();
  /** i18n-Schlüssel: Name der Leiste für Vorleser. */
  readonly label = input.required<string>();
  readonly selectedChange = output<T>();
}
