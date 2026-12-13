import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, inject, output, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, Router } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { AuthService } from '../../../core/auth.service';
import { SnackbarService } from '../../../core/snackbar.service';
import { ScoresheetService } from '../../games/scoresheet.service';
import { BoardPhotoService } from './board-photo.service';
import type { BoardPhotoDialogData } from './board-photo-dialog.component';

/**
 * „Stellung aus Bild“ neben „Stellung aufbauen“. Nur für Angemeldete und nur, wenn der Server es anbietet; ein erreichtes
 * Limit versteckt den Knopf NICHT — der Dialog sagt, woran es liegt. Den Dialog lädt erst der Klick.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-board-photo-button',
  standalone: true,
  imports: [MatButtonModule, MatIconModule, TranslatePipe],
  template: `
    @if (available()) {
      <button mat-stroked-button type="button" (click)="open()"><mat-icon>photo_camera</mat-icon> {{ 'analysis.boardPhoto.title' | translate }}</button>
    }
  `,
  styles: [`:host { display: contents; }`],
})
export class BoardPhotoButtonComponent implements OnInit {
  private readonly auth = inject(AuthService);
  private readonly service = inject(BoardPhotoService);
  private readonly dialog = inject(MatDialog);
  private readonly destroyRef = inject(DestroyRef);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly shared = inject(ScoresheetService);
  private readonly snackbar = inject(SnackbarService);
  private readonly translate = inject(TranslateService);

  /** Die übernommene Stellung (volle FEN). */
  readonly apply = output<string>();
  readonly available = signal(false);

  ngOnInit(): void {
    if (!this.auth.isLoggedIn) return;
    this.service.status().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: s => this.available.set(s.available),
      error: () => { /* ohne Auskunft kein Knopf */ },
    });
    this.takeShared();
  }

  /** „Teilen → RookHub“ → „Stellung analysieren“ (1.153.0): `?sharePhoto=<schlüssel>&i=<bild>` holt das geteilte Bild und
   *  öffnet den Dialog gleich bei den Ecken. Die Ablage am Server wird erst geräumt, wenn das Bild hier ist. */
  private takeShared(): void {
    const q = this.route.snapshot.queryParamMap, token = q.get('sharePhoto');
    if (!token) return;
    void this.router.navigate([], { relativeTo: this.route, queryParams: { sharePhoto: null, i: null }, queryParamsHandling: 'merge', replaceUrl: true });
    this.shared.sharedPhoto(token, Math.max(0, Math.trunc(Number(q.get('i')) || 0))).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: file => {
        void this.open(file);
        this.shared.sharedDone(token).subscribe({ error: () => { /* läuft ohnehin ab */ } });
      },
      error: (e: unknown) => this.snackbar.warn(this.translate.instant(
        e instanceof HttpErrorResponse && e.status === 404 ? 'scoresheet.shareExpired' : 'scoresheet.shareLoadFailed')),
    });
  }

  async open(photo?: Blob): Promise<void> {
    const { BoardPhotoDialogComponent } = await import('./board-photo-dialog.component');
    if (this.destroyRef.destroyed) return;
    const phone = window.matchMedia('(max-width: 719px)').matches;
    this.dialog.open<unknown, BoardPhotoDialogData, string>(BoardPhotoDialogComponent, {
      data: { photo }, autoFocus: 'dialog',
      // Nicht durch einen Klick daneben schließen: die Lesung kostet und wäre weg.
      disableClose: true,
      ...(phone ? { width: '100vw', maxWidth: '100vw', height: '100dvh', maxHeight: '100dvh' } : { width: '1080px', maxWidth: '94vw' }),
    }).afterClosed().pipe(takeUntilDestroyed(this.destroyRef)).subscribe(fen => { if (fen) this.apply.emit(fen); });
  }
}
