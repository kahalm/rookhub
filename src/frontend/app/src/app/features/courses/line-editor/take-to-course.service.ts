import { Injectable, inject } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { Router } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { SnackbarService } from '../../../core/snackbar.service';
import { CourseLineContent } from '../course.types';
import { LineDraftService } from './line-draft.service';

/** „In einen Kurs“ (Analysebrett, Partie, Repertoire-Linie): Ziel wählen, dann im Linien-Editor prüfen und speichern. */
@Injectable({ providedIn: 'root' })
export class TakeToCourseService {
  private readonly dialog = inject(MatDialog);
  private readonly router = inject(Router);
  private readonly drafts = inject(LineDraftService);
  private readonly snackbar = inject(SnackbarService);
  private readonly translate = inject(TranslateService);

  async open(draft: CourseLineContent | null): Promise<void> {
    if (!draft) { this.snackbar.info(this.translate.instant('courses.take.noMoves')); return; }
    const { TakeToCourseDialogComponent } = await import('./take-to-course-dialog.component');
    this.dialog.open<unknown, void, number>(TakeToCourseDialogComponent, { width: '480px', maxWidth: '95vw' }).afterClosed().subscribe(bookId => {
      if (!bookId) return;
      this.drafts.put(draft);
      void this.router.navigate(['/courses', bookId, 'lines', 'new']);
    });
  }
}
