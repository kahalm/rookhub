import { Injectable, inject } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { Observable, Subject } from 'rxjs';
import { apiErrorText } from '../../core/api-error';
import { SnackbarService } from '../../core/snackbar.service';
import { CourseAuthoringApi } from './course-authoring-api';
import { CourseSolvedChange } from './course.types';

/** Von Hand als gelöst/ungelöst markieren, mit „Rückgängig“ in der Meldung. */
@Injectable({ providedIn: 'root' })
export class CourseSolvedActions {
  private readonly api = inject(CourseAuthoringApi);
  private readonly snackbar = inject(SnackbarService);
  private readonly translate = inject(TranslateService);

  /** Meldet nach jeder Änderung (auch nach „Rückgängig“), dass die Seite neu lesen soll. */
  mark(bookId: number, solved: boolean, target: { lineIds: number[] } | { chapter: string | null }): Observable<void> {
    const changed = new Subject<void>();
    this.api.setSolved(bookId, solved, target).subscribe({
      next: r => { this.report(bookId, solved, r, changed); changed.next(); },
      error: e => { this.snackbar.warn(apiErrorText(e, this.translate, 'courses.solved.failed')); changed.error(e); },
    });
    return changed;
  }

  private report(bookId: number, solved: boolean, r: CourseSolvedChange, changed: Subject<void>): void {
    const key = `courses.solved.${solved ? 'done' : 'undone'}${r.changed === 1 ? 'One' : ''}`;
    if (!r.undoToken) { this.snackbar.info(this.translate.instant('courses.solved.nothing')); return; }
    this.snackbar.show(this.translate.instant(key, { count: r.changed }), { action: 'common.undo', duration: 10000 }).onAction().subscribe(() =>
      this.api.undoSolved(bookId, r.undoToken!).subscribe({
        next: () => changed.next(),
        error: e => this.snackbar.warn(apiErrorText(e, this.translate, 'courses.solved.undoFailed')),
      }));
  }
}
