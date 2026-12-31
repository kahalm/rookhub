import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { apiErrorText } from '../../../core/api-error';
import { LoadErrorComponent } from '../../../shared/load-error/load-error.component';
import { LoadingSpinnerComponent } from '../../../shared/loading-spinner/loading-spinner.component';
import { CourseAuthoringApi } from '../course-authoring-api';
import { EditableCourse } from '../course.types';

export const LAST_TARGET_KEY = 'rh.course.lastTarget';

/** Zielkurs für eine übernommene Linie: ein eigener oder ein neuer. Schließt mit der Kurs-Id. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-take-to-course-dialog',
  imports: [MatDialogModule, MatButtonModule, MatFormFieldModule, MatInputModule, MatSelectModule, TranslatePipe, LoadErrorComponent, LoadingSpinnerComponent],
  template: `
    <h2 mat-dialog-title>{{ 'courses.take.title' | translate }}</h2>
    <mat-dialog-content>
      <p class="hint">{{ 'courses.take.hint' | translate }}</p>
      @if (loadError() !== null) {
        <app-load-error [error]="loadError()" (retry)="load()" />
      } @else if (!courses()) {
        <app-loading-spinner />
      } @else {
        @if (courses()!.length) {
          <mat-form-field appearance="outline" class="target">
            <mat-label>{{ 'courses.take.target' | translate }}</mat-label>
            <mat-select [value]="target()" (selectionChange)="target.set($event.value)">
              @for (c of courses(); track c.bookId) { <mat-option [value]="c.bookId">{{ c.name }}</mat-option> }
              <mat-option [value]="0">{{ 'courses.take.newCourse' | translate }}</mat-option>
            </mat-select>
          </mat-form-field>
        }
        @if (!target()) {
          <mat-form-field appearance="outline" class="name">
            <mat-label>{{ 'courses.create.nameLabel' | translate }}</mat-label>
            <input matInput maxlength="200" autocomplete="off" [value]="name()" (input)="name.set($any($event.target).value)" (keydown.enter)="submit()">
          </mat-form-field>
        }
      }
      @if (failed(); as text) { <p class="failed" role="alert">{{ text }}</p> }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      @if (courses() && !ready()) { <span class="why" role="status">{{ 'courses.create.needName' | translate }}</span> }
      <button mat-button mat-dialog-close>{{ 'common.cancel' | translate }}</button>
      <button mat-flat-button color="primary" class="go" [disabled]="busy() || !ready()" (click)="submit()">{{ 'courses.take.button' | translate }}</button>
    </mat-dialog-actions>
  `,
  styles: [`
    .hint { margin: 0 0 16px; font-size: 0.88rem; color: var(--mat-sys-on-surface-variant); }
    .failed { margin: 0; color: var(--rh-error); }
    mat-form-field { width: 100%; }
  `],
})
export class TakeToCourseDialogComponent {
  private readonly api = inject(CourseAuthoringApi);
  private readonly translate = inject(TranslateService);
  private readonly ref = inject<MatDialogRef<TakeToCourseDialogComponent, number>>(MatDialogRef);
  private readonly alive = takeUntilDestroyed<EditableCourse[]>();

  readonly courses = signal<EditableCourse[] | null>(null);
  readonly loadError = signal<unknown>(null);
  /** Kurs-Id, `0` = neuer Kurs. */
  readonly target = signal(0);
  readonly name = signal('');
  readonly busy = signal(false);
  readonly failed = signal('');
  readonly ready = computed(() => !!this.courses() && (this.target() > 0 || !!this.name().trim()));

  constructor() { this.load(); }

  load(): void {
    this.loadError.set(null);
    this.api.getEditable().pipe(this.alive).subscribe({
      next: list => {
        const last = Number(localStorage.getItem(LAST_TARGET_KEY));
        this.target.set(list.find(c => c.bookId === last)?.bookId ?? list[0]?.bookId ?? 0);
        this.courses.set(list);
      },
      error: e => this.loadError.set(e ?? true),
    });
  }

  submit(): void {
    if (this.busy() || !this.ready()) return;
    if (this.target()) { this.done(this.target()); return; }
    this.busy.set(true);
    this.failed.set('');
    this.api.createCourse(this.name().trim()).subscribe({
      next: c => this.done(c.bookId),
      error: e => { this.busy.set(false); this.failed.set(apiErrorText(e, this.translate, 'courses.take.createFailed')); },
    });
  }

  private done(bookId: number): void {
    localStorage.setItem(LAST_TARGET_KEY, String(bookId));
    this.ref.close(bookId);
  }
}
