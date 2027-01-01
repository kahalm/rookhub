import { ChangeDetectionStrategy, Component } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { IconLabelDirective } from '../icon-label/icon-label.directive';
import { MovedNotice } from './moved-notice';

/** Umzugshinweis in Material für RookHub und die Turnierseite; Regeln und Texte: {@link MovedNotice}. */
@Component({
  selector: 'app-moved-banner',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatIconModule, TranslatePipe, IconLabelDirective],
  template: `
    @if (visible()) {
      <div class="mb" role="region" [attr.aria-label]="titleKey | translate: params">
        <mat-icon class="mb-icon" aria-hidden="true">info_outline</mat-icon>
        <span class="mb-text"><strong>{{ titleKey | translate: params }}</strong>
          {{ textKey() | translate: params }}</span>
        <button mat-flat-button color="primary" type="button" class="mb-go" [disabled]="busy()" (click)="go()">{{ goKey | translate: params }}</button>
        <button mat-icon-button type="button" class="mb-close" (click)="dismiss()" [appIconLabel]="'common.close' | translate"><mat-icon>close</mat-icon></button>
      </div>
    }
  `,
  styles: [`
    :host { display: block; }
    @media print { :host { display: none; } }
    .mb {
      display: flex; align-items: center; justify-content: center; gap: 4px 12px; padding: 4px 12px;
      background: color-mix(in srgb, var(--rh-info) 14%, var(--mat-sys-surface));
      border-bottom: 1px solid color-mix(in srgb, var(--rh-info) 35%, transparent);
      color: var(--mat-sys-on-surface); font-size: 0.875rem; line-height: 1.35;
    }
    .mb-icon { flex: none; color: var(--rh-info); }
    .mb-text { flex: 0 1 auto; min-width: 0; }
    .mb-go, .mb-close { flex: none; }
    @media (max-width: 599px) {
      .mb { display: grid; grid-template-columns: minmax(0, 1fr) auto; padding: 8px 4px 8px 12px; }
      .mb-icon { display: none; }
      .mb-go { grid-row: 2; grid-column: 1 / -1; justify-self: start; }
      .mb-close { grid-row: 1; grid-column: 2; }
    }
  `],
})
export class MovedBannerComponent extends MovedNotice {}
