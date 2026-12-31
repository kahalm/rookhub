import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { RouterLink } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';

/** Einstieg zum Jahresrückblick (Statistik-Seite immer, Dashboard im Dezember und Januar). */
@Component({
  selector: 'app-year-review-entry',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, RouterLink, TranslatePipe],
  template: `
    <a class="entry" routerLink="/year-review">
      <mat-icon>auto_awesome</mat-icon>
      <span class="text"><strong>{{ 'yearReview.entry.title' | translate: { year: year() } }}</strong>
        <span>{{ 'yearReview.entry.text' | translate }}</span></span>
      <mat-icon class="go">chevron_right</mat-icon>
    </a>
  `,
  styles: [`
    .entry { display: flex; align-items: center; gap: 12px; padding: 12px 16px; margin: 12px 0; border-radius: 12px; text-decoration: none; color: inherit;
      border: 1px solid var(--mat-sys-outline-variant); background: var(--mat-sys-surface-container-low); }
    .entry:hover { background: var(--mat-sys-surface-container-high); }
    .entry:focus-visible { outline: 2px solid var(--mat-sys-primary); outline-offset: 2px; }
    mat-icon { flex: none; }
    .text { display: flex; flex-direction: column; flex: 1; min-width: 0; }
    /* Niedrige Fenster (DESIGN 4.6): flacher Streifen, damit der Inhalt früher beginnt. */
    @media (max-width: 768px) and (max-height: 720px) {
      .entry { padding-block: 8px; margin-block: 8px; }
      .text > span { font-size: .875rem; }
    }
  `],
})
export class YearReviewEntryComponent {
  readonly year = input.required<number>();
}
