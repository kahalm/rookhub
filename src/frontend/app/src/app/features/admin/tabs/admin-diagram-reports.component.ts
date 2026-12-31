import { ChangeDetectionStrategy, Component, OnInit, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { RouterLink } from '@angular/router';
import { firstValueFrom } from 'rxjs';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatSelectModule } from '@angular/material/select';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { SnackbarService } from '../../../core/snackbar.service';
import { AdminDiagramCorrectionsComponent, copyDiagramFen, sideToMoveKey } from './admin-diagram-corrections.component';
import { HelpHintComponent } from '../../../shared/help-hint/help-hint.component';
import { IconLabelDirective } from '../../../shared/icon-label/icon-label.directive';
import { LoadErrorComponent } from '../../../shared/load-error/load-error.component';
import { ChessBoardComponent } from '../../../shared/pgn-viewer/chess-board.component';

/** Gemeldete falsche Stellung (`GET /api/admin/ebooks/diagram-reports`). */
export interface EbookDiagramReportRow {
  id: number; ebookId: number; ebookTitle: string; diagramId: number; diagramExists: boolean; page: number; fen: string;
  note: string | null; username: string | null; fontFamily: string | null; createdAt: string;
}

/** Fehlendes Diagramm (`GET /api/admin/ebooks/missed-diagrams`, 0.945.0): Leser-Rückfrage oder importierter Fund. */
export interface EbookMissedDiagramRow {
  id: number; ebookId: number; ebookTitle: string; page: number; x: number; y: number;
  epubRef: string | null; epubChapter: string | null; isDiagram: boolean; note: string | null; source: string | null;
  userId: number; username: string | null; createdAt: string;
}

/** Lage eines Klickpunkts (Anteile 0–1, links oben) als Drittel-Raster: „tl“ = oben links … „br“ = unten rechts. */
export function positionKey(x: number, y: number): string {
  const third = (v: number) => (v < 1 / 3 ? 0 : v < 2 / 3 ? 1 : 2);
  return 'tmb'[third(y)] + 'lcr'[third(x)];
}

/**
 * Admin-Tab „Diagramm-Meldungen“ (0.945.0): korrigierte Stellungen zum Nachprüfen (1.151.0, eigene Komponente), falsche Stellungen
 * und fehlende Diagramme der E-Book-Bibliothek, je Zeile ein Link in den Leser auf die Seite. Filter nach Buch (über alle Listen).
 */
@Component({
  selector: 'app-admin-diagram-reports',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, RouterLink, MatButtonModule, MatFormFieldModule, MatIconModule, MatSelectModule, TranslatePipe, HelpHintComponent,
    IconLabelDirective, LoadErrorComponent, ChessBoardComponent, AdminDiagramCorrectionsComponent],
  template: `
    <div class="diag">
      <p class="intro">{{ 'admin.diagrams.intro' | translate }}<span class="rh-nowrap">&nbsp;<app-help-hint [text]="'admin.diagrams.introHelp' | translate" /></span></p>
      @if (books().length) {
        <mat-form-field appearance="outline" subscriptSizing="dynamic" class="book-filter">
          <mat-label>{{ 'admin.diagrams.book' | translate }}</mat-label>
          <mat-select canSelectNullableOptions [value]="bookId()" (selectionChange)="bookId.set($event.value)">
            <mat-option [value]="null">{{ 'admin.diagrams.allBooks' | translate }}</mat-option>
            @for (b of books(); track b.id) {
              <mat-option [value]="b.id">{{ b.title }}</mat-option>
            }
          </mat-select>
        </mat-form-field>
      }

      <app-admin-diagram-corrections [bookId]="bookId()" (booksLoaded)="addCorrectionBooks($event)" />

      @if (error()) {
        <app-load-error (retry)="load()" />
      } @else if (reports() && missed()) {
        <h3>{{ 'admin.diagrams.wrongTitle' | translate }} ({{ shownReports().length }})</h3>
        @if (!shownReports().length) {
          <p class="empty-state">{{ 'admin.diagrams.empty' | translate }}</p>
        } @else {
          <div class="scroll rh-scroll-hint-x"><table class="tbl reports">
            <thead><tr>
              <th>{{ 'admin.diagrams.book' | translate }}</th><th class="num">{{ 'admin.diagrams.page' | translate }}</th>
              <th>{{ 'analysis.boardPhoto.position' | translate }}</th>@if (reportsHaveNote()) { <th>{{ 'admin.diagrams.note' | translate }}</th> }<th>{{ 'admin.diagrams.who' | translate }}</th>
              <th>{{ 'admin.diagrams.when' | translate }}</th>
            </tr></thead>
            <tbody>
              @for (r of shownReports(); track r.id) {
                <tr [class.gone]="!r.diagramExists">
                  <td class="book"><a [routerLink]="['/ebooks', r.ebookId]" [queryParams]="{ page: r.page }">{{ r.ebookTitle }}</a>
                    @if (!r.diagramExists) { <div class="muted gone-note">{{ 'admin.diagrams.gone' | translate }}</div> }</td>
                  <td class="num">{{ r.page }}</td>
                  <!-- d13-rk-admin-diagramme-rohe-fen: FEN nie roh (DESIGN 5.12), Brett wie bei „Korrigierte Stellungen“ -->
                  <td class="position">
                    <figure>
                      @defer (on viewport) {
                        <app-chess-board [fen]="r.fen" fullscreenMode="none" />
                      } @placeholder {
                        <div class="board-ph"></div>
                      }
                      <figcaption>
                        <div class="cap"><span>{{ side(r.fen) | translate }}</span>
                          <button mat-icon-button type="button" (click)="copy(r.fen)" [appIconLabel]="'ebooks.reader.copyFen' | translate"><mat-icon>content_copy</mat-icon></button></div>
                        @if (r.fontFamily) { <div class="font">{{ r.fontFamily }}</div> }</figcaption>
                    </figure>
                  </td>
                  @if (reportsHaveNote()) { <td class="note">{{ r.note }}</td> }
                  <td>{{ r.username }}</td>
                  <td class="when">{{ r.createdAt | date:'short' }}</td>
                </tr>
              }
            </tbody>
          </table></div>
        }

        <h3>{{ 'admin.diagrams.missedTitle' | translate }} ({{ shownMissed().length }})</h3>
        @if (!shownMissed().length) {
          <p class="empty-state">{{ 'admin.diagrams.empty' | translate }}</p>
        } @else {
          <div class="scroll rh-scroll-hint-x"><table class="tbl missed">
            <thead><tr>
              <th>{{ 'admin.diagrams.book' | translate }}</th><th class="num">{{ 'admin.diagrams.page' | translate }}</th>
              <th>{{ 'admin.diagrams.place' | translate }}</th><th>{{ 'admin.diagrams.answer' | translate }}</th>
              @if (missedHaveNote()) { <th>{{ 'admin.diagrams.note' | translate }}</th> }<th>{{ 'admin.diagrams.source' | translate }}</th>
              <th>{{ 'admin.diagrams.when' | translate }}</th>
            </tr></thead>
            <tbody>
              @for (m of shownMissed(); track m.id) {
                <tr [class.gone]="!m.isDiagram">
                  <td class="book">@if (m.page > 0) {
                      <a [routerLink]="['/ebooks', m.ebookId]" [queryParams]="{ page: m.page }">{{ m.ebookTitle }}</a>
                    } @else {
                      <a [routerLink]="['/ebooks', m.ebookId]">{{ m.ebookTitle }}</a>
                    }</td>
                  <td class="num">{{ m.page > 0 ? m.page : '–' }}</td>
                  <td class="place">@if (m.page > 0) {
                      {{ ('admin.diagrams.pos.' + pos(m)) | translate }}
                      <span class="muted">{{ 'admin.diagrams.pct' | translate:{ x: pct(m.x), y: pct(m.y) } }}</span>
                    } @else {
                      <span class="muted">{{ m.epubRef ?? m.epubChapter }}</span>
                    }</td>
                  <td>{{ (m.isDiagram ? 'admin.diagrams.yes' : 'admin.diagrams.no') | translate }}</td>
                  @if (missedHaveNote()) { <td class="note">{{ m.note }}</td> }
                  <td>{{ m.source ?? ('admin.diagrams.reader' | translate) }}@if (m.username) { <span class="muted"> · {{ m.username }}</span> }</td>
                  <td class="when">{{ m.createdAt | date:'short' }}</td>
                </tr>
              }
            </tbody>
          </table></div>
        }
      }
    </div>
  `,
  styles: [`
    .diag { padding: 16px 0; }
    .intro { color: var(--mat-sys-on-surface-variant); max-width: 75ch; }
    .book-filter { min-width: 260px; max-width: 100%; margin-bottom: 8px; }
    h3 { margin: 16px 0 8px; }
    .scroll { overflow-x: auto; }
    /* Mindestbreite: am Handy scrollt der Wrapper waagerecht, statt sechs/sieben Spalten in 390 px zu pressen */
    .tbl { width: 100%; min-width: 760px; border-collapse: collapse; }
    .tbl.reports { min-width: 640px; }
    .tbl .book { min-width: 16ch; }
    .tbl .book a { color: var(--rh-accent); }
    /* Erste Spalte bleibt beim Querscrollen stehen (DESIGN 4.4, d13-rk-admin-tabellen-ohne-scrollhinweis) */
    .tbl th:first-child, .tbl td:first-child { position: sticky; left: 0; z-index: 1; background: var(--rh-scroll-bg, var(--mat-sys-surface)); }
    @media (max-width: 599.98px) {
      .tbl .book { min-width: 0; max-width: min(150px, 45vw); overflow-wrap: break-word; }
    }
    .tbl th, .tbl td { text-align: left; padding: 6px 8px; border-bottom: 1px solid rgba(128,128,128,.25); vertical-align: top; }
    .tbl .num { text-align: right; white-space: nowrap; }
    .note { max-width: 40ch; overflow-wrap: anywhere; }
    /* isolation: die Figuren des Bretts haben eigene z-index-Werte und lägen sonst über der klebenden Spalte */
    figure { margin: 0; width: 160px; isolation: isolate; }
    .board-ph { width: 160px; height: 160px; background: color-mix(in srgb, currentColor 8%, transparent); }
    figcaption { font-size: .85em; color: var(--mat-sys-on-surface-variant); }
    /* 160 px: „Schwarz am Zug“ und der Knopf passen in eine Zeile, der Knopf steht immer rechts */
    .cap { display: flex; justify-content: space-between; align-items: center; }
    .cap span { flex: 1; min-width: 0; }
    .cap button { flex: none; }
    .font { overflow-wrap: anywhere; }
    .when, .place { white-space: nowrap; }
    .muted { color: var(--mat-sys-on-surface-variant); }
    /* Verwaiste Meldung bzw. Antwort „nein“: Text gedämpft, aber lesbar, Deckkraft nur am Brett (DESIGN 5.3). Buchlink
       und Kopierknopf bleiben voll sichtbar. */
    tr.gone td { color: var(--mat-sys-on-surface-variant); }
    tr.gone app-chess-board, tr.gone .board-ph { opacity: .6; }
  `],
})
export class AdminDiagramReportsComponent implements OnInit {
  private readonly http = inject(HttpClient);
  private readonly snack = inject(SnackbarService);
  private readonly translate = inject(TranslateService);

  readonly reports = signal<EbookDiagramReportRow[] | null>(null);
  readonly missed = signal<EbookMissedDiagramRow[] | null>(null);
  readonly error = signal(false);
  /** Gewähltes Buch, `null` = alle. */
  readonly bookId = signal<number | null>(null);

  /** Alle Bücher, die in einer der Listen vorkommen, nach Titel. */
  readonly books = computed(() => {
    const map = new Map<number, string>(this.correctionBooks());
    for (const r of this.reports() ?? []) map.set(r.ebookId, r.ebookTitle);
    for (const m of this.missed() ?? []) map.set(m.ebookId, m.ebookTitle);
    return [...map].map(([id, title]) => ({ id, title })).sort((a, b) => a.title.localeCompare(b.title));
  });
  /** Bücher der bisher geladenen Korrektur-Seiten (die Liste kommt seitenweise vom Server). */
  private readonly correctionBooks = signal<ReadonlyMap<number, string>>(new Map());
  readonly shownReports = computed(() => this.only(this.reports() ?? []));
  readonly shownMissed = computed(() => this.only(this.missed() ?? []));
  /** Spalte „Hinweis“ nur, wenn eine gezeigte Zeile einen trägt (DESIGN 5.3). */
  readonly reportsHaveNote = computed(() => this.shownReports().some(r => !!r.note));
  readonly missedHaveNote = computed(() => this.shownMissed().some(m => !!m.note));

  ngOnInit(): void {
    void this.load();
  }

  async load(): Promise<void> {
    this.error.set(false);
    try {
      const [reports, missed] = await Promise.all([
        firstValueFrom(this.http.get<EbookDiagramReportRow[]>('/api/admin/ebooks/diagram-reports')),
        firstValueFrom(this.http.get<EbookMissedDiagramRow[]>('/api/admin/ebooks/missed-diagrams')),
      ]);
      this.reports.set(reports);
      this.missed.set(missed);
    } catch {
      this.error.set(true);
    }
  }

  addCorrectionBooks(books: { id: number; title: string }[]): void {
    this.correctionBooks.update(old => new Map([...old, ...books.map(b => [b.id, b.title] as const)]));
  }

  readonly side = sideToMoveKey;

  copy(fen: string): void {
    copyDiagramFen(fen, this.snack, this.translate);
  }

  pos(m: EbookMissedDiagramRow): string {
    return positionKey(m.x, m.y);
  }

  pct(v: number): number {
    return Math.round(v * 100);
  }

  private only<T extends { ebookId: number }>(rows: T[]): T[] {
    const id = this.bookId();
    return id == null ? rows : rows.filter(r => r.ebookId === id);
  }
}
