import { ChangeDetectionStrategy, Component, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { TranslatePipe } from '@ngx-translate/core';
import { PlanRuleComponent } from './plan-rule.component';
import { PlanSavedStore } from './plan-saved.store';
import { PLAN_TEXT_MAX } from './plans.models';

/**
 * „Übernehmen“, „Umformulieren“ und „Verwerfen“ an einer vorgeschlagenen Merkregel. Umformulieren öffnet den Satz als Feld und
 * übernimmt ihn in den eigenen Worten. Ohne Speicher (reine Anzeige) bleibt die Zeile leer.
 */
@Component({
  selector: 'app-plan-rule-actions',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [FormsModule, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, TranslatePipe],
  template: `
    @if (saved) {
      @if (saved.isKept(ruleKey())) {
        <span class="kept"><mat-icon>bookmark_added</mat-icon>{{ 'plans.saved.isKept' | translate }}</span>
      } @else {
        <button mat-button type="button" class="keep" [disabled]="saved.busy().has(ruleKey())" (click)="saved.keep(ruleKey())">
          <mat-icon>bookmark_add</mat-icon>{{ 'plans.saved.keep' | translate }}
        </button>
        <button mat-button type="button" class="reword" [attr.aria-expanded]="editing()" (click)="edit()">
          <mat-icon>edit</mat-icon>{{ 'plans.saved.reword' | translate }}
        </button>
        <button mat-button type="button" class="dismiss" [disabled]="saved.busy().has(ruleKey())" (click)="saved.dismiss(ruleKey())">
          <mat-icon>close</mat-icon>{{ 'plans.saved.dismiss' | translate }}
        </button>
        @if (editing()) {
          <form class="edit" (ngSubmit)="save()">
            <mat-form-field appearance="outline" subscriptSizing="dynamic">
              <mat-label>{{ 'plans.saved.text' | translate }}</mat-label>
              <textarea matInput name="text" rows="2" [(ngModel)]="text" [maxlength]="textMax"></textarea>
            </mat-form-field>
            <div>
              <button mat-flat-button color="primary" type="submit" [disabled]="saved.busy().has(ruleKey())">{{ 'plans.saved.keep' | translate }}</button>
              <button mat-button type="button" (click)="editing.set(false)">{{ 'common.cancel' | translate }}</button>
            </div>
          </form>
        }
      }
    }
  `,
  styles: [`
    :host { display: contents; }
    .kept { display: inline-flex; align-items: center; gap: 4px; padding: 0 12px; font-size: 14px; color: var(--rh-success); --rh-ink: var(--rh-success); }
    .kept mat-icon { font-size: 18px; width: 18px; height: 18px; }
    /* Hinter allen Knöpfen der Zeile, auch hinter denen, die nach dieser Komponente kommen. */
    .edit { order: 1; flex: 1 0 100%; box-sizing: border-box; padding: 8px 0 4px 12px; display: flex; flex-direction: column; gap: 8px; }
    .edit mat-form-field { width: 100%; }
  `],
})
export class PlanRuleActionsComponent {
  /** Kennung der Regel. */
  readonly ruleKey = input.required<string>();
  protected readonly saved = inject(PlanSavedStore, { optional: true });
  private readonly rule = inject(PlanRuleComponent, { optional: true });

  readonly textMax = PLAN_TEXT_MAX;
  readonly editing = signal(false);
  text = '';

  /** Öffnet das Feld mit dem Satz, wie er gerade dasteht. */
  edit(): void {
    this.text = this.rule?.sentence() ?? '';
    this.editing.set(!this.editing());
  }

  /** Unverändert oder leer = kein eigener Wortlaut. */
  save(): void {
    const text = this.text.trim();
    this.saved?.save(this.ruleKey(), { dismissed: false, text: text && text !== this.rule?.sentence() ? text : null }, () => this.editing.set(false));
  }
}
