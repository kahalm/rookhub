import { ChangeDetectionStrategy, Component, Signal, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { apiErrorText } from '../../../core/api-error';
import { MoveNote, OwnLinesUndo, RepertoireService } from '../../../core/repertoire.service';
import { SnackbarService } from '../../../core/snackbar.service';
import { SanPipe } from '../../../shared/chess/san.pipe';
import { downloadBlob } from '../../../shared/download.util';
import { IconLabelDirective } from '../../../shared/icon-label/icon-label.directive';
import { pgnFileName, repertoireDownloadPgn } from '../../../shared/pgn-export.util';
import { START_FEN } from '../../../shared/pgn-viewer/pgn-parser';
import { prettyMoveLabel } from '../repertoire-move-format.util';
import { CourseNote, noteText } from '../take/own-notes';
import type { LostChoice, SupplementLine } from './supplements';

export interface SupplementsDialogData {
  repertoireId: number;
  name: string;
  lines: Signal<readonly SupplementLine[]>;
  /** Eigene Kommentare an Zügen des Kurses. */
  notes: Signal<readonly CourseNote[]>;
  lost: Signal<readonly LostChoice[]>;
  /** Ganz gesperrt: nur ansehen und laden. */
  locked: boolean;
  /** Nach dem Entfernen und Zurückholen: die Seite lädt neu, die Signale oben ziehen nach. */
  changed: () => void;
}
type Part = 'course' | 'own' | null;

/** Die eigenen Linien eines Repertoires: ansehen, einzeln entfernen, als PGN laden. */
@Component({
  selector: 'app-supplements-dialog',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MatButtonModule, MatDialogModule, MatIconModule, TranslatePipe, SanPipe, IconLabelDirective],
  template: `
    <h2 mat-dialog-title>{{ 'repertoire.supplements.title' | translate }}</h2>
    <mat-dialog-content class="rh-scroll-hint">
      <p class="hint">{{ 'repertoire.supplements.intro' | translate: { name: data.name } }}</p>
      @for (l of data.lost(); track $index) {
        <p class="notice"><mat-icon aria-hidden="true">info</mat-icon><span>{{ (l.open ? 'repertoire.supplements.lostOpen' : 'repertoire.supplements.lost') | translate: { move: (l.move | san:'text') } }}
          <a [routerLink]="['/repertoires', data.repertoireId, 'decisions']" mat-dialog-close>{{ 'repertoire.decisions.title' | translate }}</a></span></p>
      }
      <ul>
        @for (line of data.lines(); track $index) {
          <li>
            <span class="line"><span class="moves">{{ text(line) | san:'text' }}</span>
              @if (line.chapter && line.chapter !== '?') { <span class="hint">{{ line.chapter }}</span> }
              @if (line.inCourse) { <span class="in-course">{{ 'repertoire.supplements.inCourse' | translate }}</span> }</span>
            @if (!data.locked) {
              <button mat-icon-button type="button" class="remove" [disabled]="busy()" (click)="remove(line)" [appIconLabel]="'common.remove' | translate"><mat-icon>delete</mat-icon></button>
            }
          </li>
        } @empty { @if (!data.notes().length) { <li class="hint">{{ 'repertoire.supplements.empty' | translate }}</li> } }
        @for (n of data.notes(); track $index) {
          <li class="note">
            <span class="line"><span class="moves">{{ text(n) | san:'text' }}</span><span class="own-text rh-own-comment"><mat-icon aria-hidden="true">edit_note</mat-icon>{{ noteText(n.note) }}</span></span>
            @if (!data.locked) {
              <button mat-icon-button type="button" class="remove" [disabled]="busy()" (click)="removeNote(n)" [appIconLabel]="'common.remove' | translate"><mat-icon>delete</mat-icon></button>
            }
          </li>
        }
      </ul>
      <h3>{{ 'common.downloadPgn' | translate }}</h3>
      <div class="downloads">
        @for (d of downloads; track d.label) {
          <button mat-stroked-button type="button" (click)="download(d.part, d.label)"><mat-icon>download</mat-icon>{{ 'repertoire.supplements.' + d.label | translate }}</button>
        }
      </div>
    </mat-dialog-content>
    <mat-dialog-actions align="end"><button mat-button type="button" mat-dialog-close>{{ 'common.close' | translate }}</button></mat-dialog-actions>
  `,
  styles: [`
    .hint { font-size: 0.85rem; color: var(--mat-sys-on-surface-variant); }
    p { margin: 0 0 12px; }
    .notice { display: flex; gap: 8px; padding: 10px 12px; border-radius: 8px; background: color-mix(in srgb, currentColor 7%, transparent); }
    .notice mat-icon { flex: none; }
    ul { list-style: none; margin: 0 0 16px; padding: 0; }
    li { display: flex; align-items: center; gap: 8px; padding: 6px 0; border-top: 1px solid color-mix(in srgb, currentColor 10%, transparent); }
    .line { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
    .moves { overflow-wrap: anywhere; }
    .own-text { font-size: 0.9rem; overflow-wrap: anywhere; }
    .own-text mat-icon { width: 18px; height: 18px; margin-right: 4px; font-size: 18px; vertical-align: text-bottom; }
    .in-course { font-size: 0.85rem; font-weight: 500; }
    h3 { margin: 0 0 8px; font-size: 0.95rem; }
    .downloads { display: flex; flex-wrap: wrap; gap: 8px; }
  `],
})
export class SupplementsDialogComponent {
  readonly data = inject<SupplementsDialogData>(MAT_DIALOG_DATA);
  private readonly api = inject(RepertoireService);
  private readonly snackbar = inject(SnackbarService);
  private readonly translate = inject(TranslateService);
  readonly busy = signal(false);
  readonly downloads: readonly { part: Part; label: string }[] = [{ part: 'course', label: 'original' }, { part: 'own', label: 'supplement' }, { part: null, label: 'both' }];

  readonly noteText = noteText;
  text({ moves }: { moves: readonly string[] }): string {
    return moves.map((m, i) => i % 2 ? m : prettyMoveLabel(START_FEN, m, i)).join(' ');
  }

  remove({ moves, color }: SupplementLine): void {
    if (this.busy()) return;
    this.busy.set(true);
    this.api.removeOwnLine(this.data.repertoireId, { moves, color, supplement: true }, { whole: true }).subscribe({
      next: ({ undo }) => {
        this.busy.set(false);
        this.data.changed();
        this.snackbar.info(this.translate.instant('repertoire.mergedTree.removed', { name: this.data.name }), { action: 'common.undo', duration: 8000 })
          .onAction().subscribe(() => this.restore(undo));
      },
      error: err => {
        this.busy.set(false);
        this.snackbar.warn(apiErrorText(err, this.translate, 'repertoire.mergedTree.removeFailed'));
      },
    });
  }

  removeNote(n: CourseNote): void {
    if (this.busy()) return;
    this.busy.set(true);
    this.setNote(n, {}, () => this.snackbar.info(this.translate.instant('repertoire.supplements.commentRemoved'), { action: 'common.undo', duration: 8000 })
      .onAction().subscribe(() => this.setNote(n, n.note, () => this.snackbar.quick(this.translate.instant('repertoire.mergedTree.restored')))));
  }
  private setNote({ moves, color }: CourseNote, note: MoveNote, done: () => void): void {
    this.api.setOwnLineNote(this.data.repertoireId, { moves, color, note, supplement: true }).subscribe({
      next: () => { this.busy.set(false); this.data.changed(); done(); },
      error: err => { this.busy.set(false); this.snackbar.warn(apiErrorText(err, this.translate, 'repertoire.mergedTree.note.failed')); },
    });
  }

  private restore(undo: OwnLinesUndo): void {
    this.api.restoreOwnLines(this.data.repertoireId, undo).subscribe({
      next: () => { this.data.changed(); this.snackbar.quick(this.translate.instant('repertoire.mergedTree.restored')); },
      error: err => this.snackbar.warn(apiErrorText(err, this.translate, 'repertoire.mergedTree.restoreFailed')),
    });
  }

  download(part: Part, label: string): void {
    this.api.getPgnText(this.data.repertoireId, 'lines', 'course', part).subscribe({
      next: pgn => downloadBlob(new Blob([repertoireDownloadPgn(pgn)], { type: 'application/x-chess-pgn' }),
        pgnFileName(this.data.name, part ? this.translate.instant('repertoire.supplements.' + label) : '')),
      error: () => this.snackbar.info(this.translate.instant('common.downloadFailed')),
    });
  }
}
