import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { SnackbarService } from '../../core/snackbar.service';
import { AnalysisHistoryEntry, AnalysisHistoryService } from './analysis-history.service';
import { IconLabelDirective } from '../../shared/icon-label/icon-label.directive';
// UI-Sweep 2026-11-10 (d10-rk-sanpipe-dialoge-ebook-zugliste): Vorschau-Zugfolge in den Figurenbuchstaben der Oberflächensprache.
import { SanPipe } from '../../shared/chess/san.pipe';
import { SpokenMovesDirective } from '../../shared/chess/spoken-moves.directive';

const START_BOARD = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR';

/**
 * Analyse-Verlauf (0.603.0): die letzten 20 Analysen des Analysebretts zur Auswahl. Schließt mit dem gewählten Eintrag;
 * das Brett holt ihn samt Zugbaum (die Liste trägt ihn nicht mit) und lädt Stand, Varianten und Sterne.
 */
@Component({
  selector: 'app-analysis-history-dialog',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SpokenMovesDirective, IconLabelDirective, DatePipe, MatDialogModule, MatButtonModule, MatIconModule, MatProgressBarModule, TranslatePipe, SanPipe],
  template: `
    <h2 mat-dialog-title>{{ 'analysis.history.title' | translate }}</h2>
    <mat-dialog-content>
      @if (loading()) {
        <mat-progress-bar mode="indeterminate" />
      } @else if (entries().length === 0) {
        <p class="muted empty-state">{{ 'analysis.history.empty' | translate }}</p>
      } @else {
        <div class="list">
          @for (e of entries(); track e.id) {
            <div class="row">
              <button type="button" class="pick" appSpokenMoves (click)="choose(e)">
                <span class="head">
                  <span class="name">{{ e.title || (fromStart(e) ? ('analysis.history.fromStart' | translate) : ('analysis.history.fromPosition' | translate)) }}</span>
                  @if (e.starCount > 0) { <span class="stars">★ {{ e.starCount }}</span> }
                </span>
                <span class="preview">{{ (e.preview | san:'text') || ('analysis.history.noMoves' | translate) }}</span>
                <span class="muted small rh-dots">
                  <span>{{ e.updatedAt | date:'short' }}</span>
                  <span>{{ 'analysis.history.moves' | translate:{ count: e.moveCount } }}</span>
                  @if (e.nodeCount > e.moveCount) { <span>{{ 'analysis.history.variationMoves' | translate:{ count: e.nodeCount - e.moveCount } }}</span> }
                </span>
              </button>
              <button mat-icon-button type="button" (click)="remove(e)" [appIconLabel]="'common.delete' | translate">
                <mat-icon>delete</mat-icon>
              </button>
            </div>
          }
        </div>
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>{{ 'common.close' | translate }}</button>
    </mat-dialog-actions>
  `,
  styles: [`
    /* d7-rk-letzte-analysen-leertext-kontrast: im Dialog ist currentColor schon gedimmt — nie Prozent davon (DESIGN 3.1). */
    .muted { color: var(--mat-sys-on-surface-variant); }
    /* d8-rk-verlauf-leerzustand-luftig: im Dialog ohne das Seitenpolster der globalen .empty-state (2rem 1rem, zentriert) —
       zusammen mit 24 px Rand standen je ≈ 90 px Leere über und unter dem einen Satz. Linksbündig wie Fließtext (DESIGN 5.10). */
    .empty-state { color: var(--mat-sys-on-surface); margin: 0; padding: 8px 0 4px; text-align: left; }
    .small { font-size: .78rem; }
    .list { display: flex; flex-direction: column; gap: 2px; }
    .row { display: flex; align-items: center; gap: 4px; }
    .pick { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; text-align: left; padding: 6px 8px;
      border: 0; border-radius: 6px; background: transparent; color: inherit; font: inherit; cursor: pointer; }
    .pick:hover { background: color-mix(in srgb, currentColor 6%, transparent); }
    .head { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; }
    .name { font-weight: 500; }
    .stars { color: #f9a825; font-size: .8rem; font-weight: 600; }
    .preview { font-family: 'Roboto Mono', monospace; font-size: .82rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  `],
})
export class AnalysisHistoryDialogComponent implements OnInit {
  private readonly api = inject(AnalysisHistoryService);
  private readonly ref = inject(MatDialogRef<AnalysisHistoryDialogComponent>);
  private readonly snackbar = inject(SnackbarService);
  private readonly translate = inject(TranslateService);

  readonly entries = signal<AnalysisHistoryEntry[]>([]);
  readonly loading = signal(true);

  ngOnInit(): void {
    this.api.list().subscribe({
      next: e => { this.entries.set(e); this.loading.set(false); },
      error: () => { this.loading.set(false); this.snackbar.warn(this.translate.instant('analysis.history.loadFailed')); },
    });
  }

  fromStart(e: AnalysisHistoryEntry): boolean { return e.startFen.split(' ')[0] === START_BOARD; }

  choose(e: AnalysisHistoryEntry): void { this.ref.close(e); }

  remove(e: AnalysisHistoryEntry): void {
    this.api.delete(e.id).subscribe({
      next: () => this.entries.set(this.entries().filter(x => x.id !== e.id)),
      error: () => this.snackbar.warn(this.translate.instant('analysis.history.deleteFailed')),
    });
  }
}
