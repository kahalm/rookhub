import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { TranslatePipe } from '@ngx-translate/core';

export interface CopyCourseDialogData { name: string; hasProgress: boolean; }
export interface CopyCourseDialogResult { name: string; withProgress: boolean; }

/** „Als eigenen Kurs kopieren“: Name und ob der Fortschritt mitkommt. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-copy-course-dialog',
  imports: [MatDialogModule, MatButtonModule, MatCheckboxModule, MatFormFieldModule, MatInputModule, TranslatePipe],
  template: `
    <h2 mat-dialog-title>{{ 'courses.copy.title' | translate }}</h2>
    <mat-dialog-content>
      <p class="hint">{{ 'courses.copy.hint' | translate }}</p>
      <mat-form-field appearance="outline">
        <mat-label>{{ 'courses.create.nameLabel' | translate }}</mat-label>
        <input matInput maxlength="200" autocomplete="off" [value]="name()" (input)="name.set($any($event.target).value)" (keydown.enter)="submit()">
      </mat-form-field>
      @if (data.hasProgress) {
        <mat-checkbox [checked]="withProgress()" (change)="withProgress.set($event.checked)">{{ 'courses.copy.withProgress' | translate }}</mat-checkbox>
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      @if (!name().trim()) { <span class="why" role="status">{{ 'courses.create.needName' | translate }}</span> }
      <button mat-button mat-dialog-close>{{ 'common.cancel' | translate }}</button>
      <button mat-flat-button color="primary" class="copy" [disabled]="!name().trim()" (click)="submit()">{{ 'common.copy' | translate }}</button>
    </mat-dialog-actions>
  `,
  styles: [`
    .hint { margin: 0 0 16px; font-size: 0.88rem; color: var(--mat-sys-on-surface-variant); }
    mat-form-field { width: 100%; }
  `],
})
export class CopyCourseDialogComponent {
  readonly data = inject<CopyCourseDialogData>(MAT_DIALOG_DATA);
  readonly ref = inject<MatDialogRef<CopyCourseDialogComponent, CopyCourseDialogResult>>(MatDialogRef);
  readonly name = signal(this.data.name);
  readonly withProgress = signal(this.data.hasProgress);

  submit(): void {
    const name = this.name().trim();
    if (name) this.ref.close({ name, withProgress: this.withProgress() });
  }
}
