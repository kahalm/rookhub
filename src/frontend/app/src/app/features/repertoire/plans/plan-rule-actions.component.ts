import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { PlanSavedStore } from './plan-saved.store';

/** „Übernehmen“ und „Verwerfen“ an einer vorgeschlagenen Merkregel. Ohne Speicher (reine Anzeige) bleibt die Zeile leer. */
@Component({
  selector: 'app-plan-rule-actions',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatIconModule, TranslatePipe],
  template: `
    @if (saved) {
      @if (saved.isKept(ruleKey())) {
        <span class="kept"><mat-icon>bookmark_added</mat-icon>{{ 'plans.saved.isKept' | translate }}</span>
      } @else {
        <button mat-button type="button" class="keep" [disabled]="saved.busy().has(ruleKey())" (click)="saved.keep(ruleKey())">
          <mat-icon>bookmark_add</mat-icon>{{ 'plans.saved.keep' | translate }}
        </button>
        <button mat-button type="button" class="dismiss" [disabled]="saved.busy().has(ruleKey())" (click)="saved.dismiss(ruleKey())">
          <mat-icon>close</mat-icon>{{ 'plans.saved.dismiss' | translate }}
        </button>
      }
    }
  `,
  styles: [`
    :host { display: contents; }
    .kept { display: inline-flex; align-items: center; gap: 4px; padding: 0 12px; font-size: 14px; color: var(--rh-success); --rh-ink: var(--rh-success); }
    .kept mat-icon { font-size: 18px; width: 18px; height: 18px; }
  `],
})
export class PlanRuleActionsComponent {
  /** Kennung der Regel. */
  readonly ruleKey = input.required<string>();
  protected readonly saved = inject(PlanSavedStore, { optional: true });
}
