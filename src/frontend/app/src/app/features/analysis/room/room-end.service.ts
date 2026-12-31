import { Injectable, inject } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { MatDialog } from '@angular/material/dialog';
import { TranslateService } from '@ngx-translate/core';
import { Observable, catchError, map, of, switchMap } from 'rxjs';
import { apiErrorText } from '../../../core/api-error';
import { SnackbarService } from '../../../core/snackbar.service';
import { AnalysisHistoryService } from '../analysis-history.service';
import { NodeShapes } from '../analysis-game-pgn';
import { LineStudyService } from '../line-study.service';
import { AnalysisRoomState } from './analysis-room-state';
import { RoomAddition, pickedTree, roomAdditions } from './room-additions';
import { RoomEndDialogComponent, RoomEndDialogData } from './room-end-dialog.component';

/** „Raum beenden“: fragen, was übernommen wird, und es ablegen. Den Raum selbst ändert der Aufrufer. */
@Injectable({ providedIn: 'root' })
export class RoomEndService {
  private readonly dialog = inject(MatDialog);
  private readonly studies = inject(LineStudyService);
  private readonly history = inject(AnalysisHistoryService);
  private readonly snackbar = inject(SnackbarService);
  private readonly translate = inject(TranslateService);

  /** `false` = weiter im Raum: abgebrochen, oder das Übernehmen ist gescheitert und nichts soll verloren gehen. */
  end(state: AnalysisRoomState, shapes: NodeShapes): Observable<boolean> {
    const line = state.sourceLine;
    const data: RoomEndDialogData = { additions: roomAdditions(state), study: !!line };
    return this.dialog.open<RoomEndDialogComponent, RoomEndDialogData, readonly RoomAddition[]>(RoomEndDialogComponent,
      { data, autoFocus: 'dialog', width: '520px', maxWidth: '95vw' }).afterClosed().pipe(
      switchMap(picked => {
        if (!picked?.length) return of(!!picked);
        const title = state.title || this.translate.instant('analysisRoom.savedTitle');
        const req = { startFen: state.root.fen, title, tree: pickedTree(state, picked, line, shapes), current: -1 };
        const saved: Observable<unknown> = line ? this.studies.merge(req) : this.history.save({ id: null, ...req });
        return saved.pipe(map(() => { this.snackbar.success(this.translate.instant('analysisRoom.end.done')); return true; }));
      }),
      catchError((err: HttpErrorResponse) => {
        this.snackbar.warn(apiErrorText(err, this.translate, 'analysisRoom.saveFailed'));
        return of(false);
      }),
    );
  }
}
