import { Injectable, inject } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { Observable, map } from 'rxjs';
import { TakeMovesData, TakeMovesDialogComponent, TakeMovesResult } from './take-moves-dialog.component';

/** Öffnet „Züge übernehmen“; `null` = abgebrochen. */
@Injectable({ providedIn: 'root' })
export class TakeMovesService {
  private readonly dialog = inject(MatDialog);

  open(data: TakeMovesData): Observable<TakeMovesResult | null> {
    return this.dialog.open<TakeMovesDialogComponent, TakeMovesData, TakeMovesResult | ''>(TakeMovesDialogComponent, {
      data, width: '480px', maxWidth: '94vw', autoFocus: 'dialog',
    }).afterClosed().pipe(map(r => r || null));
  }
}
