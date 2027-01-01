import { ChangeDetectionStrategy, Component, effect, inject, input, output, signal, untracked } from '@angular/core';
import { DatePipe } from '@angular/common';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatIconModule } from '@angular/material/icon';
import { MatPaginatorModule } from '@angular/material/paginator';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { SnackbarService } from '../../../core/snackbar.service';
import { copyText } from '../../../shared/clipboard.util';
import { ConfirmService } from '../../../shared/confirm-dialog/confirm-dialog.component';
import { IconLabelDirective } from '../../../shared/icon-label/icon-label.directive';
import { LatestRequest } from '../../../shared/latest-request.util';
import { LoadErrorComponent } from '../../../shared/load-error/load-error.component';
import { ChessBoardComponent } from '../../../shared/pgn-viewer/chess-board.component';

/** Eine Zeile der Prüfliste (`GET /api/admin/ebooks/diagram-corrections`, 1.151.0). */
export interface EbookDiagramCorrectionRow {
  id: number; ebookId: number; ebookTitle: string; diagramId: number; diagramExists: boolean; page: number;
  oldFen: string; newFen: string; oldSideKnown: boolean | null; username: string | null; reason: string | null;
  createdAt: string; reviewedAt: string | null; reviewedBy: string | null; revertedAt: string | null; canRevert: boolean;
}

/** i18n-Schlüssel für das Zugrecht einer FEN (auch für die gemeldeten Stellungen im selben Tab). */
export function sideToMoveKey(fen: string): string {
  return fen.split(' ')[1] === 'b' ? 'common.blackToMove' : 'common.whiteToMove';
}

/** FEN kopieren; ohne Zwischenablage steht sie zum Markieren in der Meldung. */
export function copyDiagramFen(fen: string, snack: SnackbarService, translate: TranslateService): void {
  void copyText(fen).then(ok => ok ? snack.copy(translate.instant('ebooks.reader.fenCopied')) : snack.warn(fen, { duration: 0 }));
}

interface CorrectionPage { items: EbookDiagramCorrectionRow[]; total: number; open: number; page: number; pageSize: number; }

/**
 * „Korrigierte Stellungen“ im Admin-Tab „Diagramm-Meldungen“ (1.151.0): jeder Angemeldete darf eine Buchstellung korrigieren, hier
 * sieht die Verwaltung, wer was geändert hat — vorher/nachher als Bretter, abhaken, zurücksetzen. Neueste zuerst, seitenweise.
 */
@Component({
  selector: 'app-admin-diagram-corrections',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, RouterLink, MatButtonModule, MatButtonToggleModule, MatIconModule, MatPaginatorModule, TranslatePipe,
    IconLabelDirective, LoadErrorComponent, ChessBoardComponent],
  template: `
    <div class="head">
      <h3>{{ 'admin.diagrams.corrections.title' | translate }}</h3>
      <mat-button-toggle-group [value]="status()" (change)="setStatus($event.value)" [hideSingleSelectionIndicator]="true"
                               [attr.aria-label]="'admin.diagrams.corrections.title' | translate">
        <mat-button-toggle value="open">{{ 'admin.diagrams.corrections.open' | translate }}@if (data(); as d) { ({{ d.open }})}</mat-button-toggle>
        <mat-button-toggle value="all">{{ 'admin.diagrams.corrections.all' | translate }}</mat-button-toggle>
      </mat-button-toggle-group>
    </div>
    @if (error()) {
      <app-load-error (retry)="load()" />
    } @else if (data(); as d) {
      @if (!d.items.length) {
        <p class="empty-state">{{ (status() === 'open' ? 'admin.diagrams.corrections.emptyOpen' : 'admin.diagrams.corrections.empty') | translate }}</p>
      } @else {
        <ul class="rows">
          @for (c of d.items; track c.id) {
            <li class="row" [class.done]="!!c.reviewedAt">
              <div class="boards">
                <figure>
                  <app-chess-board [fen]="c.oldFen" fullscreenMode="none" />
                  <figcaption><span class="cap"><strong>{{ 'admin.diagrams.corrections.before' | translate }}</strong> {{ side(c.oldFen) | translate }}
                    @if (c.oldSideKnown === false) { <span>{{ 'admin.diagrams.corrections.sideUnknown' | translate }}</span> }</span>
                    <button mat-icon-button type="button" (click)="copy(c.oldFen)" [appIconLabel]="'ebooks.reader.copyFen' | translate"><mat-icon>content_copy</mat-icon></button></figcaption>
                </figure>
                <figure>
                  <app-chess-board [fen]="c.newFen" fullscreenMode="none" />
                  <figcaption><span class="cap"><strong>{{ 'admin.diagrams.corrections.after' | translate }}</strong> {{ side(c.newFen) | translate }}</span>
                    <button mat-icon-button type="button" (click)="copy(c.newFen)" [appIconLabel]="'ebooks.reader.copyFen' | translate"><mat-icon>content_copy</mat-icon></button></figcaption>
                </figure>
              </div>
              <div class="info">
                <a class="book" [routerLink]="['/ebooks', c.ebookId]" [queryParams]="{ page: c.page, diagram: c.diagramId }">{{ c.ebookTitle }}</a>
                <div>{{ 'admin.diagrams.page' | translate }} {{ c.page }}</div>
                <div><span class="who">{{ c.username ?? ('admin.diagrams.corrections.deletedUser' | translate) }}</span> · {{ c.createdAt | date:'short' }}</div>
                @if (c.reason === 'revert') {
                  <div class="muted">{{ 'admin.diagrams.corrections.isRevert' | translate }}</div>
                } @else if (c.reason) {
                  <div class="muted">{{ 'admin.diagrams.corrections.bulk' | translate }} · {{ c.reason }}</div>
                }
                @if (!c.diagramExists) { <div class="muted">{{ 'admin.diagrams.gone' | translate }}</div> }
                @if (c.revertedAt) {
                  <div class="mark">↩ {{ 'admin.diagrams.corrections.revertedMark' | translate:{ when: (c.revertedAt | date:'short') } }}@if (c.reviewedBy) { · {{ c.reviewedBy }}}</div>
                } @else if (c.reviewedAt) {
                  <div class="mark">✓ {{ (c.reviewedBy ? 'admin.diagrams.corrections.reviewedMark' : 'admin.diagrams.corrections.autoMark') | translate:{ when: (c.reviewedAt | date:'short') } }}@if (c.reviewedBy) { · {{ c.reviewedBy }}}</div>
                }
              </div>
              <div class="acts">
                <button mat-stroked-button type="button" class="review-btn" [disabled]="busy() !== null" (click)="toggleReviewed(c)">
                  <mat-icon>{{ c.reviewedAt ? 'undo' : 'task_alt' }}</mat-icon> {{ (c.reviewedAt ? 'admin.uploads.reopen' : 'admin.diagrams.corrections.review') | translate }}</button>
                @if (c.canRevert) {
                  <button mat-stroked-button type="button" class="revert-btn" [disabled]="busy() !== null" (click)="revert(c)">
                    <mat-icon>restore</mat-icon> {{ 'admin.diagrams.corrections.revert' | translate }}</button>
                }
              </div>
            </li>
          }
        </ul>
      }
      @if (d.total > d.pageSize) {
        <mat-paginator [length]="d.total" [pageSize]="d.pageSize" [pageIndex]="page() - 1" [hidePageSize]="true" (page)="goTo($event.pageIndex + 1)" />
      }
    }
  `,
  styles: [`
    :host { display: block; }
    .head { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 16px; margin: 16px 0 8px; }
    h3 { margin: 0; }
    .rows { list-style: none; margin: 0; padding: 0; }
    .row { display: flex; flex-wrap: wrap; gap: 12px 24px; padding: 12px 0; border-bottom: 1px solid var(--mat-sys-outline-variant); }
    .boards { display: flex; gap: 12px; max-width: 100%; }
    figure { margin: 0; width: 200px; min-width: 0; flex: 0 1 200px; }
    figcaption { display: flex; justify-content: space-between; align-items: flex-start; font-size: .85em; color: var(--mat-sys-on-surface-variant); }
    /* erste Zeile auf Höhe der Symbolmitte, auch neben einer mehrzeiligen Unterschrift */
    figcaption .cap { flex: 1; min-width: 0; line-height: 20px; padding-top: 10px; }
    figcaption button { flex: none; }
    .book { color: var(--rh-accent); }
    .info { flex: 1 1 220px; min-width: 0; overflow-wrap: anywhere; }
    .who { font-weight: 500; }
    .muted, .mark { font-size: .85em; color: var(--mat-sys-on-surface-variant); }
    .acts { display: flex; flex-wrap: wrap; gap: 8px; align-content: flex-start; }
    /* Erledigtes gedämpft, Texte über die Farbe (≥ 4,5:1), die Knöpfe nicht (DESIGN 5.4 „Erledigt markieren“) */
    .row.done app-chess-board { opacity: .55; }
    .row.done figcaption, .row.done .info > :not(a) { color: color-mix(in srgb, var(--rh-ink) 65%, transparent); }
  `],
})
export class AdminDiagramCorrectionsComponent {
  private readonly http = inject(HttpClient);
  private readonly confirm = inject(ConfirmService);
  private readonly snack = inject(SnackbarService);
  private readonly translate = inject(TranslateService);
  private readonly request = new LatestRequest();
  private static readonly URL = '/api/admin/ebooks/diagram-corrections';

  /** Buchfilter des Tabs, `null` = alle. */
  readonly bookId = input<number | null>(null);
  /** Bücher der geladenen Seite — der Tab nimmt sie in seine Buchauswahl auf. */
  readonly booksLoaded = output<{ id: number; title: string }[]>();

  readonly data = signal<CorrectionPage | null>(null);
  readonly error = signal(false);
  readonly status = signal<'open' | 'all'>('open');
  readonly page = signal(1);
  /** Id der Zeile, die gerade gespeichert wird. */
  readonly busy = signal<number | null>(null);

  constructor() {
    effect(() => {
      this.bookId();
      untracked(() => this.goTo(1));
    });
  }

  setStatus(status: 'open' | 'all'): void {
    this.status.set(status);
    this.goTo(1);
  }

  goTo(page: number): void {
    this.page.set(page);
    this.load();
  }

  load(): void {
    this.error.set(false);
    const params: Record<string, string | number> = { status: this.status(), page: this.page(), pageSize: 10 };
    const book = this.bookId();
    if (book != null) params['ebookId'] = book;
    this.request.run(this.http.get<CorrectionPage>(AdminDiagramCorrectionsComponent.URL, { params }), {
      next: d => {
        // Letzte Zeile einer hinteren Seite abgehakt: eine Seite zurück statt einer leeren Liste.
        if (!d.items.length && d.total > 0 && this.page() > 1) { this.goTo(this.page() - 1); return; }
        this.data.set(d);
        this.booksLoaded.emit(d.items.map(c => ({ id: c.ebookId, title: c.ebookTitle })));
      },
      error: () => this.error.set(true),
    });
  }

  readonly side = sideToMoveKey;

  copy(fen: string): void {
    copyDiagramFen(fen, this.snack, this.translate);
  }

  /** Abhaken bzw. wieder öffnen — ohne Rückfrage, es lässt sich zurücknehmen. */
  async toggleReviewed(c: EbookDiagramCorrectionRow): Promise<void> {
    await this.save(c, () => firstValueFrom(
      this.http.put(`${AdminDiagramCorrectionsComponent.URL}/${c.id}/reviewed`, { reviewed: !c.reviewedAt })));
  }

  async revert(c: EbookDiagramCorrectionRow): Promise<void> {
    const ok = await firstValueFrom(this.confirm.ask('admin.diagrams.corrections.revertConfirm', { book: c.ebookTitle, page: c.page },
      { confirm: this.translate.instant('admin.diagrams.corrections.revert') }));
    if (!ok) return;
    await this.save(c, () => firstValueFrom(this.http.post(`${AdminDiagramCorrectionsComponent.URL}/${c.id}/revert`, {})),
      'admin.diagrams.corrections.reverted');
  }

  private async save(c: EbookDiagramCorrectionRow, send: () => Promise<unknown>, doneKey?: string): Promise<void> {
    this.busy.set(c.id);
    try {
      await send();
      if (doneKey) this.snack.success(this.translate.instant(doneKey));
    } catch (e) {
      // 409: das Diagramm zeigt inzwischen eine andere Stellung — die Liste unten zeigt den neuen Stand.
      const stale = e instanceof HttpErrorResponse && e.status === 409;
      this.snack.warn(this.translate.instant(stale ? 'admin.diagrams.corrections.stale' : 'common.error'));
    } finally {
      this.busy.set(null);
    }
    this.load();
  }
}
