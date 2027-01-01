import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, inject, linkedSignal, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { forkJoin } from 'rxjs';
import { apiErrorText } from '../../../core/api-error';
import { LoadErrorComponent } from '../../../shared/load-error/load-error.component';
import { LoadingSpinnerComponent } from '../../../shared/loading-spinner/loading-spinner.component';
import { CourseApi } from '../course-api';
import { CourseAuthoringApi } from '../course-authoring-api';
import { ChapterFieldComponent } from './chapter-field.component';

export const LAST_TARGET_KEY = 'rh.course.lastTarget';

/** Ein Kurs zur Wahl; `editable: false` = importiert oder fremd, die Linie kommt in eine bearbeitbare Kopie. */
export interface CourseTarget { bookId: number; name: string; lines: number | null; editable: boolean; chapters: string[] }

export interface TakeToCourseResult { bookId: number; chapter: string | null }

const same = (a: string, b: string) => a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();

/** Zielkurs für eine übernommene Linie: suchen und anhängen oder mit dem getippten Namen neu anlegen. Schließt mit Kurs und Kapitel. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-take-to-course-dialog',
  imports: [MatDialogModule, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, TranslatePipe, LoadErrorComponent, LoadingSpinnerComponent, ChapterFieldComponent],
  template: `
    <h2 mat-dialog-title>{{ 'courses.take.title' | translate }}</h2>
    <mat-dialog-content>
      <p class="hint">{{ 'courses.take.hint' | translate }}</p>
      @if (loadError() !== null) {
        <app-load-error [error]="loadError()" (retry)="load()" />
      } @else if (!courses()) {
        <app-loading-spinner />
      } @else {
        <mat-form-field appearance="outline" subscriptSizing="dynamic" class="search">
          <mat-label>{{ (courses()!.length ? 'courses.take.search' : 'courses.create.nameLabel') | translate }}</mat-label>
          <input #field matInput maxlength="200" autocomplete="off" [value]="text()" (input)="type($any($event.target).value)"
                 (keydown.enter)="submit()" (keydown.arrowdown)="step(1, $event)" (keydown.arrowup)="step(-1, $event)">
        </mat-form-field>
        <div class="targets" role="radiogroup" [attr.aria-label]="'courses.take.target' | translate">
          @for (c of found(); track c.bookId) {
            <button type="button" role="radio" class="target" [attr.aria-checked]="c.bookId === target()" (click)="target.set(c.bookId)">
              <mat-icon aria-hidden="true">{{ c.bookId === target() ? 'radio_button_checked' : 'radio_button_unchecked' }}</mat-icon>
              <span class="text"><span class="name">{{ c.name }}</span>
                @if (!c.editable) { <small>{{ 'courses.take.viaCopy' | translate }}</small> }
                @else if (c.lines !== null) { <small>{{ (c.lines === 1 ? 'courses.take.linesOne' : 'courses.take.lines') | translate: { count: c.lines } }}</small> }</span>
            </button>
          }
          @if (newName() || courses()!.length) {
            <button type="button" role="radio" class="target new" [attr.aria-checked]="target() === 0" (click)="pickNew()">
              <mat-icon aria-hidden="true">add</mat-icon>
              <span class="text"><span class="name">{{ (newName() ? 'courses.take.newNamed' : 'courses.take.newCourse') | translate: { name: newName() } }}</span></span>
            </button>
          }
        </div>
        @if (chosen()?.editable) { <app-chapter-field class="chapter" [chapters]="chosen()!.chapters" [(value)]="chapter" /> }
      }
      @if (failed(); as text) { <p class="failed" role="alert">{{ text }}</p> }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      @if (courses() && !ready()) { <span class="why" role="status">{{ 'courses.create.needName' | translate }}</span> }
      <button mat-button mat-dialog-close>{{ 'common.cancel' | translate }}</button>
      <button mat-flat-button color="primary" class="go" [disabled]="busy() || !ready()" (click)="submit()">{{ (chosen()?.editable === false ? 'courses.take.buttonCopy' : 'courses.take.button') | translate }}</button>
    </mat-dialog-actions>
  `,
  styles: [`
    .hint { margin: 0 0 16px; font-size: 0.88rem; color: var(--mat-sys-on-surface-variant); }
    .failed { margin: 12px 0 0; color: var(--rh-error); }
    mat-form-field { width: 100%; }
    .chapter { margin-top: 16px; }
    .targets { max-height: min(320px, 40vh); margin-top: 8px; overflow: hidden auto; }
    .target { display: flex; align-items: center; gap: 12px; width: 100%; min-height: 48px; padding: 4px 8px; border: 0; border-radius: 8px; background: none;
      color: inherit; font: inherit; text-align: start; cursor: pointer; }
    .target:hover { background: color-mix(in srgb, currentColor 6%, transparent); }
    .target[aria-checked=true] { background: var(--mat-sys-secondary-container); color: var(--mat-sys-on-secondary-container); }
    .target mat-icon { flex: none; }
    .text { min-width: 0; overflow-wrap: anywhere; }
    .text small { display: block; font-size: 0.8125rem; opacity: .8; }
  `],
})
export class TakeToCourseDialogComponent {
  private readonly api = inject(CourseAuthoringApi);
  private readonly list = inject(CourseApi);
  private readonly translate = inject(TranslateService);
  private readonly ref = inject<MatDialogRef<TakeToCourseDialogComponent, TakeToCourseResult>>(MatDialogRef);
  private readonly alive = inject(DestroyRef);
  private readonly field = viewChild<ElementRef<HTMLInputElement>>('field');

  readonly courses = signal<CourseTarget[] | null>(null);
  readonly loadError = signal<unknown>(null);
  /** Kurs-Id, `0` = neuer Kurs. */
  readonly target = signal(0);
  /** Gehört zum gewählten Kurs; bei Kopie und neuem Kurs steht das Kapitelfeld erst im Editor. */
  readonly chapter = linkedSignal<number, string>({ source: this.target, computation: () => '' });
  /** Suche und zugleich der Name eines neuen Kurses. */
  readonly text = signal('');
  readonly busy = signal(false);
  readonly failed = signal('');

  readonly found = computed(() => {
    const words = this.text().toLocaleLowerCase().split(/\s+/).filter(Boolean);
    return (this.courses() ?? []).filter(c => words.every(w => c.name.toLocaleLowerCase().includes(w)));
  });
  /** Leer, wenn es den Namen schon gibt: sonst entsteht aus Versehen ein zweiter gleichnamiger Kurs. */
  readonly newName = computed(() => this.courses()?.some(c => same(c.name, this.text())) ? '' : this.text().trim());
  readonly chosen = computed(() => this.found().find(c => c.bookId === this.target()));
  readonly ready = computed(() => !!this.courses() && (!!this.chosen() || (this.target() === 0 && !!this.newName())));

  constructor() { this.load(); }

  load(): void {
    this.loadError.set(null);
    forkJoin([this.api.getEditable(), this.list.getCourses()]).pipe(takeUntilDestroyed(this.alive)).subscribe({
      next: ([editable, all]) => {
        const count = new Map(all.map(c => [c.bookId, c.puzzleCount + (c.infoLineCount ?? 0)])), ids = new Set(editable.map(c => c.bookId));
        const targets: CourseTarget[] = [
          ...editable.map(c => ({ bookId: c.bookId, name: c.name, lines: count.get(c.bookId) ?? null, editable: true, chapters: c.chapters })),
          ...all.filter(c => !ids.has(c.bookId) && !c.isCalculation).map(c => ({ bookId: c.bookId, name: c.displayName, lines: null, editable: false, chapters: [] })),
        ];
        const last = Number(localStorage.getItem(LAST_TARGET_KEY));
        this.target.set(targets.find(c => c.bookId === last)?.bookId ?? editable[0]?.bookId ?? 0);
        this.courses.set(targets);
      },
      error: e => this.loadError.set(e ?? true),
    });
  }

  /** Beim Tippen gilt der gleichnamige Kurs, sonst die bisherige Wahl, solange sie zu sehen ist, sonst der erste Treffer oder ein neuer. */
  type(text: string): void {
    this.text.set(text);
    const found = this.found(), exact = found.find(c => same(c.name, text));
    if (exact) this.target.set(exact.bookId);
    else if (!this.chosen()) this.target.set(found[0]?.bookId ?? 0);
  }

  pickNew(): void {
    this.target.set(0);
    if (!this.newName()) this.field()?.nativeElement.focus();
  }

  step(by: number, event: Event): void {
    event.preventDefault();
    const ids = [...this.found().map(c => c.bookId), 0], at = ids.indexOf(this.target());
    this.target.set(ids[(at + by + ids.length) % ids.length]);
  }

  submit(): void {
    if (this.busy() || !this.ready()) return;
    const course = this.chosen();
    if (course?.editable) { this.done(course.bookId); return; }
    this.busy.set(true);
    this.failed.set('');
    const made = course ? this.api.copyCourse(course.bookId, this.translate.instant('courses.copy.defaultName', { name: course.name }).slice(0, 200), true)
      : this.api.createCourse(this.newName());
    made.subscribe({
      next: c => this.done(c.bookId),
      error: e => { this.busy.set(false); this.failed.set(apiErrorText(e, this.translate, course ? 'courses.copy.failed' : 'courses.take.createFailed')); },
    });
  }

  private done(bookId: number): void {
    localStorage.setItem(LAST_TARGET_KEY, String(bookId));
    this.ref.close({ bookId, chapter: this.chapter().trim() || null });
  }
}
