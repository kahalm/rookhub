import { ChangeDetectionStrategy, Component, Injector, inject, input, signal } from '@angular/core';
import { Router } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { AuthService } from '../../../core/auth.service';
import { SnackbarService } from '../../../core/snackbar.service';
import { apiErrorText } from '../../../core/api-error';
import { AnalysisNode, toDto } from '../analysis-tree';
import { uciPath } from './analysis-room-state';
import { AnalysisRoomService } from './analysis-room.service';
import { RoomShareDialogComponent } from './room-share-dialog.component';

/**
 * Kopfknopf „Gemeinsam analysieren“ des Analysebretts: legt einen Raum mit Ausgangsstellung, ganzem Baum und der aktuellen
 * Stelle an, zeigt den Link (Mitmachen/Nur zusehen, Kopieren) und führt mit „Raum öffnen“ hinein. Eigener Baustein, damit das
 * Analysebrett den Raum-Dienst (und dessen HTTP) erst beim Klick braucht.
 */
@Component({
  selector: 'app-start-room-button',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatIconModule, TranslatePipe],
  template: `
    <button mat-stroked-button type="button" class="room-btn" (click)="start()" [disabled]="busy() || disabled()">
      <mat-icon>groups</mat-icon> {{ 'analysisRoom.start' | translate }}
    </button>
  `,
})
export class StartRoomButtonComponent {
  private readonly injector = inject(Injector);
  readonly root = input.required<AnalysisNode>();
  readonly current = input.required<AnalysisNode>();
  readonly disabled = input(false);
  readonly busy = signal(false);

  start(): void {
    if (this.busy()) return;
    const rooms = this.injector.get(AnalysisRoomService);
    const auth = this.injector.get(AuthService);
    const translate = this.injector.get(TranslateService);
    this.busy.set(true);
    const name = auth.isLoggedIn ? null : (rooms.guestName() || null);
    rooms.create(this.root().fen, toDto(this.root()).tree, uciPath(this.current()), name).subscribe({
      next: room => {
        this.busy.set(false);
        if (room.editKey) rooms.rememberKey(room.token, room.editKey);
        this.injector.get(MatDialog).open(RoomShareDialogComponent, {
          data: { token: room.token, editKey: room.editKey ?? null, created: true }, autoFocus: false, maxWidth: '95vw',
        }).afterClosed().subscribe(r => {
          if (r === 'open') void this.injector.get(Router).navigate(['/analysis/room', room.token]);
        });
      },
      error: err => {
        this.busy.set(false);
        this.injector.get(SnackbarService).warn(apiErrorText(err, translate, 'analysisRoom.createFailed'));
      },
    });
  }
}
