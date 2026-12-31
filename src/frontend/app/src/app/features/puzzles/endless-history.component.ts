import { eloDeltaText } from '../../shared/elo-delta.util';
import { Component, OnInit, ChangeDetectionStrategy, inject } from '@angular/core';
import { CommonModule, formatDate } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { HttpClient } from '@angular/common/http';
import { MatCardModule } from '@angular/material/card';
import { MatButtonModule } from '@angular/material/button';
import { GoldIconComponent } from '../../shared/gold-icon/gold-icon.component';
import { MatIconModule } from '@angular/material/icon';
import { MatTableModule } from '@angular/material/table';
import { MatPaginatorModule, PageEvent } from '@angular/material/paginator';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { SelectionModel } from '@angular/cdk/collections';
import { FORMAT_LOCALES, LocaleService } from '../../core/locale.service';
import { SnackbarService } from '../../core/snackbar.service';
import { apiErrorText } from '../../core/api-error';
import { IconLabelDirective } from '../../shared/icon-label/icon-label.directive';
import { LoadErrorComponent } from '../../shared/load-error/load-error.component';
import { DurationText, durationText } from '../../shared/format/duration';
import { timedLabel } from './endless-prefetch.util';

interface EndlessSessionDto {
  id: number;
  timestamp: number;
  totalSolved: number;
  maxRating: number;
  durationSeconds: number;
  configJson: string;
  mistakeAtRatings: string;
  isArchived: boolean;
  /** Lauf auf Zeit (1.049.0): Zeitlimit in Sekunden; fehlt/null = klassischer Lauf. */
  timeLimitSeconds?: number | null;
  /** Zeitgutschrift je gelöstem Puzzle (1.065.0); fehlt/0 = ohne. */
  timeIncrementSeconds?: number | null;
  /** Art der Gutschrift (1.092.0): „bonus“ oder „delay“ (Bronstein); fehlt = „bonus“. */
  timeIncrementMode?: string | null;
}

/**
 * View-Model: einmal beim Laden berechnet (statt pro Change-Detection-Zyklus). Die früheren
 * template-gebundenen `formatConfig(s.configJson)`/`formatMistakes(...)`/`formatEloDelta(...)`
 * haben pro sichtbarer Zeile JSON.parse + Locale-Formatierung in jedem CD-Tick ausgeführt.
 */
interface SessionRow extends EndlessSessionDto {
  dateText: string;
  configText: string;
  /** Schnellstart-Schwellen des Laufs (nur im Tooltip der Start-Rating-Zelle). */
  t1: number | null;
  t2: number | null;
  mistakesText: string;
  eloText: string;
  eloClass: string;
  /** Dauer als Übersetzungsschlüssel + Werte (b1-rk-endless-verlauf-dauer), null = keine Angabe. */
  dur: DurationText | null;
  /** Lauf auf Zeit: Zeitangabe fürs Abzeichen „3 min + 5 s auf Zeit“ (Schlüssel + Werte); null = klassischer Lauf. */
  timed: { key: string; params: { n: number; inc: number } } | null;
}

interface EndlessHistoryResponse {
  items: EndlessSessionDto[];
  totalCount: number;
  page: number;
  pageSize: number;
}

@Component({
  changeDetection: ChangeDetectionStrategy.Default,
  selector: 'app-endless-history',
  standalone: true,
  imports: [
    GoldIconComponent, CommonModule, MatCardModule, MatButtonModule, MatIconModule,
    MatTableModule, MatPaginatorModule, MatProgressSpinnerModule,
    MatCheckboxModule, MatButtonToggleModule, MatTooltipModule, TranslatePipe, LoadErrorComponent, RouterLink,
    IconLabelDirective
  ],
  template: `
    <div class="history-container">
      <mat-card>
        <mat-card-header>
          <mat-card-title>
            <a mat-icon-button class="back" routerLink="/puzzles/endless" [appIconLabel]="'endless.history.backToEndless' | translate"><mat-icon>arrow_back</mat-icon></a>
            {{ 'endless.history.title' | translate }}
          </mat-card-title>
        </mat-card-header>
        <mat-card-content>
          @if (loading) {
            <div class="loading"><mat-spinner diameter="40"></mat-spinner></div>
          } @else if (loadError !== null) {
            <app-load-error [error]="loadError" (retry)="loadPage()" />
          } @else if (totalCount === 0 && archiveFilter === null) {
            <div class="empty-state">
              <app-gold-icon name="puzzle" />
              <p>{{ 'endless.history.noSessions' | translate }}</p>
              <button mat-flat-button color="primary" (click)="router.navigate(['/puzzles/endless'])">
                <mat-icon>play_arrow</mat-icon> {{ 'endless.history.startPlaying' | translate }}
              </button>
            </div>
          } @else {
            <div class="toolbar">
              <mat-button-toggle-group [value]="archiveFilterValue" (change)="onFilterChange($event.value)">
                <mat-button-toggle value="all">{{ 'endless.history.filterAll' | translate }}</mat-button-toggle>
                <mat-button-toggle value="active">{{ 'endless.history.filterActive' | translate }}</mat-button-toggle>
                <mat-button-toggle value="archived">{{ 'endless.history.filterArchived' | translate }}</mat-button-toggle>
              </mat-button-toggle-group>

              @if (selection.hasValue()) {
                <div class="bulk-actions">
                  <span class="selection-count">{{ 'endless.history.selected' | translate:{ count: selection.selected.length } }}</span>
                  @if (hasUnarchived()) {
                    <button mat-raised-button (click)="archiveSelected(true)">
                      <mat-icon>archive</mat-icon> {{ 'endless.history.archive' | translate }}
                    </button>
                  }
                  @if (hasArchived()) {
                    <button mat-raised-button (click)="archiveSelected(false)">
                      <mat-icon>unarchive</mat-icon> {{ 'endless.history.unarchive' | translate }}
                    </button>
                  }
                </div>
              }
            </div>

            @if (totalCount === 0) {
              <div class="empty-state">
                <p>{{ (archiveFilter === true ? 'endless.history.noArchivedSessions' : 'endless.history.noActiveSessions') | translate }}</p>
              </div>
            } @else {
              <!-- Desktop table -->
              <div class="desktop-only rh-scroll-hint-x">
                <table mat-table [dataSource]="sessions" class="history-table">
                  <ng-container matColumnDef="select">
                    <th mat-header-cell *matHeaderCellDef>
                      <mat-checkbox
                        (change)="$event ? toggleAllRows() : null"
                        [checked]="selection.hasValue() && isAllSelected()"
                        [indeterminate]="selection.hasValue() && !isAllSelected()"
                        [aria-label]="'puzzles.challenge.selectAll' | translate">
                      </mat-checkbox>
                    </th>
                    <td mat-cell *matCellDef="let s">
                      <mat-checkbox
                        (click)="$event.stopPropagation()"
                        (change)="$event ? selection.toggle(s) : null"
                        [checked]="selection.isSelected(s)" [aria-label]="s.dateText">
                      </mat-checkbox>
                    </td>
                  </ng-container>
                  <ng-container matColumnDef="date">
                    <th mat-header-cell *matHeaderCellDef>{{ 'endless.history.colDate' | translate }}</th>
                    <td mat-cell *matCellDef="let s"><a class="run-open rh-tile-target" routerLink="/puzzles/endless" [queryParams]="{ session: s.id }">{{ s.dateText }}</a>
                      @if (s.timed; as t) {
                        <span class="timed-chip"><mat-icon aria-hidden="true">timer</mat-icon>{{ 'endless.timed.historyChip' | translate:{ time: (t.key | translate:t.params) } }}</span>
                      }
                      @if (s.isArchived) {
                        <span class="timed-chip archived-chip"><mat-icon aria-hidden="true">archive</mat-icon>{{ 'endless.history.filterArchived' | translate }}</span>
                      }
                    </td>
                  </ng-container>
                  <ng-container matColumnDef="maxRating">
                    <th mat-header-cell *matHeaderCellDef>{{ 'endless.history.colMaxRating' | translate }}</th>
                    <td mat-cell *matCellDef="let s">{{ s.maxRating }}</td>
                  </ng-container>
                  <ng-container matColumnDef="elo">
                    <th mat-header-cell *matHeaderCellDef>{{ 'endless.history.colEloDelta' | translate }}</th>
                    <td mat-cell *matCellDef="let s" [class]="s.eloClass">{{ s.eloText }}</td>
                  </ng-container>
                  <ng-container matColumnDef="solved">
                    <th mat-header-cell *matHeaderCellDef>{{ 'endless.history.colSolved' | translate }}</th>
                    <td mat-cell *matCellDef="let s">{{ s.totalSolved }}</td>
                  </ng-container>
                  <ng-container matColumnDef="duration">
                    <th mat-header-cell *matHeaderCellDef>{{ 'endless.history.colDuration' | translate }}</th>
                    <td mat-cell *matCellDef="let s">{{ s.dur ? (s.dur.key | translate: s.dur) : '–' }}</td>
                  </ng-container>
                  <ng-container matColumnDef="config">
                    <!-- UI-Sweep z1 (z1-rk-endless-history-config): Spalte heißt „Start-Rating“, fehlt es: „–“ wie bei den
                         übrigen Spalten; die Schwellen stehen nur noch im Tooltip (statt Fachkürzel T1/T2). -->
                    <th mat-header-cell *matHeaderCellDef>{{ 'endless.config.startRating' | translate }}</th>
                    <!-- Mit Tooltip liegt die Zelle über der Zeilenfläche (rh-tile) — sie öffnet den Lauf deshalb selbst. -->
                    <td mat-cell *matCellDef="let s" (click)="openSession(s)" [matTooltip]="s.t1 ? (('endless.config.firstThreshold' | translate) + ': ' + s.t1 + (s.t2 ? ' · ' + ('endless.config.secondThreshold' | translate) + ': ' + s.t2 : '')) : ''">{{ s.configText }}</td>
                  </ng-container>
                  <ng-container matColumnDef="mistakes">
                    <th mat-header-cell *matHeaderCellDef>{{ 'endless.history.colMistakes' | translate }}</th>
                    <td mat-cell *matCellDef="let s">{{ s.mistakesText }}</td>
                  </ng-container>
                  <tr mat-header-row *matHeaderRowDef="displayedColumns"></tr>
                  <tr mat-row *matRowDef="let row; columns: displayedColumns;"
                      class="clickable-row rh-tile"
                      [class.archived-row]="row.isArchived"></tr>
                </table>
              </div>

              <!-- Mobile cards -->
              <div class="mobile-only">
                @for (s of sessions; track s.id) {
                  <div class="session-card clickable-row" [class.archived-row]="s.isArchived" (click)="openSession(s)"
                       role="button" tabindex="0"
                       (keydown.enter)="openSession(s)" (keydown.space)="$event.preventDefault(); openSession(s)">
                    <div class="session-card-header">
                      <mat-checkbox
                        (click)="$event.stopPropagation()"
                        (change)="$event ? selection.toggle(s) : null"
                        [checked]="selection.isSelected(s)" [aria-label]="s.dateText">
                      </mat-checkbox>
                      <div class="session-head-text">
                        <span class="session-date">{{ s.dateText }}</span>
                        @if (s.timed; as t) {
                          <span class="timed-chip"><mat-icon aria-hidden="true">timer</mat-icon>{{ 'endless.timed.historyChip' | translate:{ time: (t.key | translate:t.params) } }}</span>
                        }
                        @if (s.isArchived) {
                          <span class="timed-chip archived-chip"><mat-icon aria-hidden="true">archive</mat-icon>{{ 'endless.history.filterArchived' | translate }}</span>
                        }
                      </div>
                    </div>
                    <div class="session-card-stats">
                      <div class="session-stat">
                        <span class="session-stat-value">{{ s.maxRating }}</span>
                        <span class="session-stat-label">{{ 'endless.history.colMaxRating' | translate }}</span>
                      </div>
                      <div class="session-stat">
                        <span class="session-stat-value" [class]="s.eloClass">{{ s.eloText }}</span>
                        <span class="session-stat-label">{{ 'endless.history.colEloDelta' | translate }}</span>
                      </div>
                      <div class="session-stat">
                        <span class="session-stat-value">{{ s.totalSolved }}</span>
                        <span class="session-stat-label">{{ 'endless.history.colSolved' | translate }}</span>
                      </div>
                      <div class="session-stat">
                        <span class="session-stat-value">{{ s.dur ? (s.dur.key | translate: s.dur) : '–' }}</span>
                        <span class="session-stat-label">{{ 'endless.history.colDuration' | translate }}</span>
                      </div>
                      <div class="session-stat">
                        <span class="session-stat-value">{{ s.configText }}</span>
                        <span class="session-stat-label">{{ 'endless.config.startRating' | translate }}</span>
                      </div>
                    </div>
                    @if (s.mistakesText !== '–') {
                      <div class="session-mistakes">
                        <mat-icon>heart_broken</mat-icon>
                        <span>{{ s.mistakesText }}</span>
                      </div>
                    }
                  </div>
                }
              </div>

              <mat-paginator
                [length]="totalCount"
                [pageSize]="pageSize"
                [pageIndex]="page - 1"
                [pageSizeOptions]="[10, 20, 50]"
                (page)="onPageChange($event)"
                showFirstLastButtons>
              </mat-paginator>
            }
          }
        </mat-card-content>
      </mat-card>
    </div>
  `,
  styles: [`
    /* UI-Sweep a1 (a1-rk-endless-verlauf-ultrawide): gemeinsame Seitenbreite statt fester 900 px; ab 2400 px die
       Breitbild-Stufe der Tabellenseiten (DESIGN 4.1). */
    .history-container { max-width: min(var(--page-max-width), 96vw); margin: 2rem auto; padding: 0 1rem; }
    @media (min-width: 2400px) {
      .history-container { max-width: min(var(--page-max-width-wide, 1880px), 96vw); }
    }
    mat-card-title { display: flex; align-items: center; gap: 0.5rem; }
    .loading { display: flex; justify-content: center; padding: 3rem 0; }
    .empty-state { text-align: center; padding: 3rem 1rem; }
    /* UI-Sweep a1 (a1-rk-endless-verlauf-leer-kontrast): der Satz erklärt die ganze Seite → Sekundärtext-Token
       (≥ 4,5:1 hell und dunkel); das Symbol ist Schmuck und darf leiser bleiben, aber sichtbar. */
    .empty-state p { color: var(--mat-sys-on-surface-variant); margin: 1rem 0; }
    /* a1-rk-endless-verlauf-tabelle-datum: Zellen einzeilig, eine zu breite Tabelle scrollt in ihrem Kasten (4.4). */
    /* d13-rk-endless-verlauf-scrollhinweis: Weiterscroll-Schatten (rh-scroll-hint-x) in Kartenfarbe; die Tabelle ohne
       eigenen Grund, sonst verdeckt sie ihn. */
    .desktop-only { overflow-x: auto; --rh-scroll-bg: var(--mat-card-elevated-container-color, var(--mat-sys-surface-container-low)); }
    .history-table { width: 100%; --mat-table-background-color: transparent; }
    .history-table th, .history-table td { white-space: nowrap; }
    /* d14-rk-endlos-verlauf-zahlen-rechts: Zahlen rechtsbündig mit gleich breiten Ziffern (DESIGN 5.3). */
    .history-table :is(.mat-column-maxRating, .mat-column-elo, .mat-column-solved, .mat-column-duration, .mat-column-config) {
      text-align: right; font-variant-numeric: tabular-nums;
    }
    .history-table .mat-column-mistakes { padding-left: 24px; }
    /* d14: Blätterleiste wie die Tabelle ohne eigenen Grund auf der Karte. */
    mat-paginator { --mat-paginator-container-background-color: transparent; }
    .back { margin-left: -8px; }
    th.mat-mdc-header-cell { font-weight: 600; }
    .elo-pos { color: var(--rh-success); font-weight: 600; }
    .elo-neg { color: var(--rh-error); font-weight: 600; }
    /* UI-Sweep z2 (z2-rk-endless-verlauf-filter): 12 px Luft unter dem Kartenkopf, statt am Titel zu kleben. */
    .toolbar { display: flex; align-items: center; gap: 1rem; margin: 12px 0 16px; flex-wrap: wrap; }
    .bulk-actions { display: flex; align-items: center; gap: 0.5rem; flex-wrap: wrap; }
    .selection-count { font-size: 0.875rem; color: color-mix(in srgb, var(--rh-ink) 60%, transparent); }
    /* d14-rk-endlos-verlauf-archiviert-blass: nur Text gedämpft (≥ 4,5:1), dazu das Abzeichen „Archiviert“. */
    tr.archived-row td:not(.elo-pos, .elo-neg), .archived-row .session-date, .archived-row .session-stat-value:not(.elo-pos, .elo-neg) {
      color: color-mix(in srgb, var(--rh-ink) 65%, transparent);
    }
    .clickable-row { cursor: pointer; }
    .session-card.clickable-row:focus-visible { outline: 2px solid var(--rh-accent); outline-offset: 2px; }
    /* Zeile als Kachel (DESIGN 5.2): 'contain' wirkt an Tabellenzeilen nicht, Bezugskasten der Fläche wird sie über
       'transform'. Fokusring nach innen, der Tabellenkasten schneidet ab. */
    tr.rh-tile { transform: translate(0); --rh-tile-focus-offset: -2px; }
    .run-open { color: inherit; text-decoration: none; }
    .session-card.clickable-row:hover { background: color-mix(in srgb, currentColor 6%, transparent); }

    .mobile-only { display: none; }
    .session-card {
      padding: 0.75rem; border-bottom: 1px solid color-mix(in srgb, currentColor 8%, transparent);
    }
    .session-card-header {
      display: flex; align-items: center; gap: 0.5rem; margin-bottom: 0.5rem;
    }
    /* Abzeichen brechen unter dem Datum um, nicht unter dem Ankreuzfeld. */
    .session-head-text { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; flex: 1; min-width: 0; }
    .session-card-header .timed-chip { margin-left: 0; }
    .session-date { font-weight: 500; font-size: 0.9rem; }
    /* Lauf auf Zeit (1.049.0): Abzeichen neben dem Datum, damit er nicht mit klassischen Läufen verwechselt wird. */
    .timed-chip {
      display: inline-flex; align-items: center; gap: 2px; margin-left: 6px; padding: 1px 8px; border-radius: 10px;
      font-size: 0.75rem; white-space: nowrap; vertical-align: middle;
      border: 1px solid color-mix(in srgb, currentColor 30%, transparent);
    }
    .timed-chip mat-icon { font-size: 14px; width: 14px; height: 14px; }
    .session-card-stats {
      display: grid; grid-template-columns: repeat(4, 1fr); gap: 0.25rem; text-align: center;
    }
    .session-stat-value { font-weight: 600; font-size: 0.95rem; display: block; }
    /* a1-rk-endless-verlauf-handykarte: Beschriftung lesbar (0,75 rem, 65 %), nicht 0,7 rem in 50 %. */
    .session-stat-label { font-size: 0.75rem; color: color-mix(in srgb, var(--rh-ink) 65%, transparent); }
    .session-mistakes {
      display: flex; align-items: center; gap: 0.25rem; margin-top: 0.4rem;
      font-size: 0.8rem; color: var(--rh-error);
    }
    .session-mistakes mat-icon { font-size: 14px; width: 14px; height: 14px; }

    @media (max-width: 768px) {
      .history-container { margin: 0.75rem auto; }
      .desktop-only { display: none; }
      .mobile-only { display: block; }
      /* Fünf Kennzahlen als 3 + 2 statt 2 + 2 + 1 (kein verwaistes „Start-Rating“). */
      .session-card-stats { grid-template-columns: repeat(3, 1fr); gap: 0.5rem; }
    }
  `]
})
export class EndlessHistoryComponent implements OnInit {
  sessions: SessionRow[] = [];
  totalCount = 0;
  page = 1;
  pageSize = 20;
  loading = true;
  /** Fehler des letzten Ladens (F1-004): dann `app-load-error` statt „Noch keine Läufe“. */
  loadError: unknown = null;
  archiveFilter: boolean | null = null;
  /** „Fehler“ nur, wenn ein geladener Lauf einen Wert hat (DESIGN 5.3: Spalten ohne Inhalt weglassen). */
  displayedColumns: string[] = [];
  selection = new SelectionModel<SessionRow>(true, []);

  private readonly snackbar = inject(SnackbarService);
  private readonly translate = inject(TranslateService);

  constructor(private http: HttpClient, public router: Router, private locale: LocaleService) {}

  get archiveFilterValue(): string {
    if (this.archiveFilter === null) return 'all';
    return this.archiveFilter ? 'archived' : 'active';
  }

  ngOnInit(): void {
    this.loadPage();
  }

  loadPage(): void {
    this.loading = true;
    this.loadError = null;
    this.selection.clear();
    const params: Record<string, string> = {
      page: this.page.toString(),
      pageSize: this.pageSize.toString()
    };
    if (this.archiveFilter !== null) {
      params['archived'] = this.archiveFilter.toString();
    }
    this.http.get<EndlessHistoryResponse>('/api/endless/history', { params }).subscribe({
      next: (res) => {
        this.sessions = res.items.map(s => this.toRow(s));
        this.displayedColumns = ['select', 'date', 'maxRating', 'elo', 'solved', 'duration', 'config',
          ...(this.sessions.some(s => s.mistakesText !== '–') ? ['mistakes'] : [])];
        this.totalCount = res.totalCount;
        this.page = res.page;
        this.pageSize = res.pageSize;
        this.loading = false;
      },
      error: err => { this.loadError = err ?? true; this.loading = false; }
    });
  }

  /** Detail-Ansicht eines Laufs öffnen (gleiches Game-Over-Layout wie direkt nach Spielende). */
  openSession(s: EndlessSessionDto): void {
    this.router.navigate(['/puzzles/endless'], { queryParams: { session: s.id } });
  }

  onPageChange(event: PageEvent): void {
    this.page = event.pageIndex + 1;
    this.pageSize = event.pageSize;
    this.loadPage();
  }

  onFilterChange(value: string): void {
    this.archiveFilter = value === 'all' ? null : value === 'archived';
    this.page = 1;
    this.loadPage();
  }

  isAllSelected(): boolean {
    return this.selection.selected.length === this.sessions.length;
  }

  toggleAllRows(): void {
    if (this.isAllSelected()) {
      this.selection.clear();
    } else {
      this.selection.select(...this.sessions);
    }
  }

  hasArchived(): boolean {
    return this.selection.selected.some(s => s.isArchived);
  }

  hasUnarchived(): boolean {
    return this.selection.selected.some(s => !s.isArchived);
  }

  archiveSelected(archive: boolean): void {
    const ids = this.selection.selected
      .filter(s => s.isArchived !== archive)
      .map(s => s.id);
    if (ids.length === 0) return;

    this.http.post('/api/endless/archive', { sessionIds: ids, archive }).subscribe({
      next: () => this.loadPage(),
      error: err => this.snackbar.warn(apiErrorText(err, this.translate, 'endless.history.archiveFailed')),
    });
  }

  /**
   * Knapper Zeitpunkt im Locale-Format `short` (DESIGN 5.13, a1-rk-endless-verlauf-tabelle-datum): de „10.10.26, 00:20“,
   * en „10/10/26, 12:20 AM“. Nur FORMAT_LOCALES haben registrierte Locale-Daten — die übrigen Sprachen formatieren
   * wie en (sonst wirft formatDate NG0701).
   */
  formatDate(timestamp: number): string {
    const d = new Date(timestamp);
    if (isNaN(d.getTime())) return '–';
    const cur = this.locale.current;
    return formatDate(d, 'short', FORMAT_LOCALES.includes(cur) ? cur : 'en');
  }

  /** Baut die einmal-berechnete Anzeigezeile (siehe {@link SessionRow}). */
  private toRow(s: EndlessSessionDto): SessionRow {
    return {
      ...s,
      dateText: this.formatDate(s.timestamp),
      configText: this.formatConfig(s.configJson),
      ...this.thresholds(s.configJson),
      mistakesText: this.formatMistakes(s.mistakeAtRatings),
      eloText: this.formatEloDelta(s),
      eloClass: this.eloDeltaClass(s),
      dur: s.durationSeconds ? durationText(s.durationSeconds) : null,
      timed: s.timeLimitSeconds ? timedLabel(s.timeLimitSeconds, s.timeIncrementSeconds, s.timeIncrementMode) : null,
    };
  }

  /** Start-Rating des Laufs; ohne Wert „-“ wie die übrigen Spalten (kein nacktes „?“). */
  formatConfig(configJson: string): string {
    try {
      const c = JSON.parse(configJson);
      return typeof c?.startElo === 'number' ? `${c.startElo}` : '–';
    } catch {
      return '–';
    }
  }

  /** Schnellstart-Schwellen (für den Tooltip). */
  thresholds(configJson: string): { t1: number | null; t2: number | null } {
    try {
      const c = JSON.parse(configJson);
      return { t1: c?.fasttrackThreshold1 || null, t2: c?.fasttrackThreshold2 || null };
    } catch {
      return { t1: null, t2: null };
    }
  }

  /** Elo-Aufstieg im Lauf = erreichtes Max-Rating minus Start-Elo (aus der Lauf-Config). null wenn unbekannt. */
  eloDelta(s: EndlessSessionDto): number | null {
    try {
      const start = JSON.parse(s.configJson)?.startElo;
      if (typeof start !== 'number') return null;
      return s.maxRating - start;
    } catch {
      return null;
    }
  }

  formatEloDelta(s: EndlessSessionDto): string {
    const d = this.eloDelta(s);
    return d === null ? '–' : eloDeltaText(d);
  }

  eloDeltaClass(s: EndlessSessionDto): string {
    const d = this.eloDelta(s);
    if (d === null || d === 0) return '';
    return d > 0 ? 'elo-pos' : 'elo-neg';
  }

  formatMistakes(mistakeAtRatings: string): string {
    if (!mistakeAtRatings) return '–';
    const ratings = mistakeAtRatings.split(',').filter(r => r.trim());
    return ratings.length > 0 ? ratings.join(', ') : '–';
  }
}
