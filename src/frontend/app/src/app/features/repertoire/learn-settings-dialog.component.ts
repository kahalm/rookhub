import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { TranslatePipe } from '@ngx-translate/core';
import { IconLabelDirective } from '../../shared/icon-label/icon-label.directive';
import {
  LEARN_PASSES_MAX, LEARN_SIZE_MAX, LearnSettings, SECOND_BOARD_WIDTHS, learnPortions, readLearnSettings, saveLearnSettings,
} from './repertoire-learn-settings';

/** „Lernen einstellen": Portionsgröße, Aufteilung und Wiederholungen (#88). Schließt mit den gespeicherten Werten. */
@Component({
  selector: 'app-learn-settings-dialog',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatDialogModule, MatButtonModule, MatIconModule, MatSlideToggleModule, MatFormFieldModule, MatSelectModule, TranslatePipe, IconLabelDirective],
  template: `
    <h2 mat-dialog-title>{{ 'repertoireTrainer.learnSettings.title' | translate }}</h2>
    <mat-dialog-content class="rh-scroll-hint">
      <div class="row size">
        <span class="name">{{ 'repertoireTrainer.learnSettings.size' | translate }}</span>
        <span class="step">
          <button mat-icon-button class="less" (click)="change('size', -1)" [disabled]="value().size <= 1"
                  [appIconLabel]="'common.showLess' | translate"><mat-icon>remove</mat-icon></button>
          <output aria-live="polite">{{ value().size }}</output>
          <button mat-icon-button class="more" (click)="change('size', 1)" [disabled]="value().size >= sizeMax"
                  [appIconLabel]="'common.showMore' | translate"><mat-icon>add</mat-icon></button>
        </span>
      </div>
      @if (value().size === 1) {
        <p class="hint">{{ 'repertoireTrainer.learnSettings.singleHint' | translate }}</p>
      } @else {
        <p class="hint">{{ 'repertoireTrainer.learnSettings.sizeHint' | translate }}</p>
        <mat-slide-toggle class="even" [checked]="value().even" (change)="set({ even: $event.checked })">
          {{ 'repertoireTrainer.learnSettings.even' | translate }}</mat-slide-toggle>
        <p class="hint example">
          @for (e of examples(); track e.n) {
            <span>{{ 'repertoireTrainer.learnSettings.example' | translate: { n: e.n, parts: e.parts } }}</span>
          }
        </p>
      }
      <div class="row passes">
        <span class="name">{{ 'repertoireTrainer.learnSettings.passes' | translate }}</span>
        <span class="step">
          <button mat-icon-button class="less" (click)="change('passes', -1)" [disabled]="value().passes <= 1"
                  [appIconLabel]="'common.showLess' | translate"><mat-icon>remove</mat-icon></button>
          <output aria-live="polite">{{ value().passes }}</output>
          <button mat-icon-button class="more" (click)="change('passes', 1)" [disabled]="value().passes >= passesMax"
                  [appIconLabel]="'common.showMore' | translate"><mat-icon>add</mat-icon></button>
        </span>
      </div>
      @if (value().size > 1) {
        <mat-slide-toggle class="whole" [checked]="value().whole" (change)="set({ whole: $event.checked })">
          {{ 'repertoireTrainer.learnSettings.whole' | translate }}</mat-slide-toggle>
      }
      <mat-slide-toggle class="read" [checked]="value().read" (change)="set({ read: $event.checked })">
        {{ 'repertoireTrainer.learnSettings.read' | translate }}</mat-slide-toggle>
      <p class="hint">{{ 'repertoireTrainer.learnSettings.readHint' | translate }}</p>
      <mat-slide-toggle class="only-new" [checked]="value().onlyNew" (change)="set({ onlyNew: $event.checked })">
        {{ 'repertoireTrainer.learnSettings.onlyNew' | translate }}</mat-slide-toggle>
      <p class="hint">{{ 'repertoireTrainer.learnSettings.onlyNewHint' | translate }}</p>
      <mat-form-field appearance="outline" class="second" subscriptSizing="dynamic">
        <mat-label>{{ 'repertoireTrainer.learnSettings.second' | translate }}</mat-label>
        <mat-select [value]="value().secondBoard" (selectionChange)="set({ secondBoard: $event.value })">
          <mat-option [value]="0">{{ 'repertoireTrainer.learnSettings.second0' | translate }}</mat-option>
          @for (w of widths; track w) { <mat-option [value]="w">{{ 'repertoireTrainer.learnSettings.second' + w | translate }}</mat-option> }
        </mat-select>
        <mat-hint>{{ (value().secondBoard && width >= value().secondBoard ? 'repertoireTrainer.learnSettings.secondOn' : 'repertoireTrainer.learnSettings.secondOff') | translate: { width } }}</mat-hint>
      </mat-form-field>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>{{ 'common.cancel' | translate }}</button>
      <button mat-flat-button color="primary" class="save" (click)="save()">{{ 'common.save' | translate }}</button>
    </mat-dialog-actions>
  `,
  styles: [`
    .row { display: flex; align-items: center; justify-content: space-between; gap: 12px; min-height: 48px; }
    .row.passes { margin-top: 8px; }
    .name { min-width: 0; }
    .step { display: flex; align-items: center; flex: none; }
    output { min-width: 28px; text-align: center; font-weight: 600; font-variant-numeric: tabular-nums; }
    mat-slide-toggle { display: block; padding: 8px 0; }
    .hint { margin: 0 0 4px; color: var(--mat-sys-on-surface-variant); font-size: .85rem; line-height: 1.35; }
    .second { width: 100%; margin: 8px 0 4px; }
    .example span { display: block; }
  `],
})
export class LearnSettingsDialogComponent {
  private readonly ref = inject<MatDialogRef<LearnSettingsDialogComponent, LearnSettings>>(MatDialogRef);
  readonly sizeMax = LEARN_SIZE_MAX;
  readonly passesMax = LEARN_PASSES_MAX;
  readonly widths = SECOND_BOARD_WIDTHS;
  readonly width = window.innerWidth;
  readonly value = signal<LearnSettings>(readLearnSettings());

  /** Knapp über einer und über zwei vollen Portionen — dort sieht man, was die Aufteilung ausmacht. */
  readonly examples = computed(() => {
    const { size, even } = this.value();
    return [size + 1, size * 2 + 1].map(n => ({ n, parts: learnPortions(n, size, even).join(' + ') }));
  });

  change(field: 'size' | 'passes', by: number): void {
    const max = field === 'size' ? LEARN_SIZE_MAX : LEARN_PASSES_MAX;
    this.set({ [field]: Math.min(max, Math.max(1, this.value()[field] + by)) });
  }

  set(patch: Partial<LearnSettings>): void { this.value.update(v => ({ ...v, ...patch })); }

  save(): void {
    saveLearnSettings(this.value());
    this.ref.close(this.value());
  }
}
