import { ChangeDetectionStrategy, Component } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import { MovedNotice } from './moved-notice';

/**
 * Umzugshinweis ohne Material für die Oberflächen mit eigener Gestaltung (LeagueHub, KidHub, ClubHub); Regeln und Texte:
 * {@link MovedNotice}. Farben, Schrift und Rundung setzt die Oberfläche über `--moved-*` (leaguehub.scss, clubhub.scss,
 * KidHubs Hülle).
 */
@Component({
  selector: 'app-moved-strip',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslatePipe],
  template: `
    @if (visible()) {
      <div class="ms" role="region" [attr.aria-label]="titleKey | translate: params">
        <span class="ms-text"><strong>{{ titleKey | translate: params }}</strong>
          {{ textKey() | translate: params }}</span>
        <button type="button" class="ms-go" [disabled]="busy()" (click)="go()">{{ goKey | translate: params }}</button>
        <button type="button" class="ms-close" (click)="dismiss()" [attr.aria-label]="'common.close' | translate" [title]="'common.close' | translate"><svg
          viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" d="M6 6l12 12M18 6L6 18"/></svg></button>
      </div>
    }
  `,
  styles: [`
    :host { display: block; }
    @media print { :host { display: none; } }
    .ms {
      display: flex; align-items: center; justify-content: center; gap: 4px 12px; padding: 4px 12px;
      background: var(--moved-bg); color: var(--moved-ink); border-bottom: 1px solid var(--moved-line);
      font-size: 0.9375rem; line-height: 1.35;
    }
    .ms-text { flex: 0 1 auto; min-width: 0; overflow-wrap: anywhere; }
    .ms-go, .ms-close { flex: none; cursor: pointer; min-height: 44px; }
    .ms-go {
      font: var(--moved-go-font); padding: 0 16px; border: 0; border-radius: var(--moved-go-radius);
      background: var(--moved-go-bg); color: var(--moved-go-ink);
    }
    .ms-go:disabled { cursor: progress; }
    .ms-close { display: inline-grid; place-items: center; width: 44px; padding: 0; border: 0; border-radius: 50%; background: none; color: inherit; }
    .ms-close:hover { background: color-mix(in srgb, var(--moved-ink) 10%, transparent); }
    .ms-go:focus-visible, .ms-close:focus-visible { outline: 3px solid var(--moved-focus); outline-offset: -3px; }
    .ms-go:focus-visible { outline-offset: 2px; }
    @media (max-width: 599.98px) {
      .ms { display: grid; grid-template-columns: minmax(0, 1fr) auto; padding: 8px 4px 8px 16px; }
      .ms-go { grid-row: 2; grid-column: 1 / -1; justify-self: start; }
      .ms-close { grid-row: 1; grid-column: 2; }
    }
  `],
})
export class MovedStripComponent extends MovedNotice {}
