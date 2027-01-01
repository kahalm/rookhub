import { Component, OnInit, inject, DestroyRef, ChangeDetectionStrategy, ChangeDetectorRef } from '@angular/core';
import { OpenRoomButtonComponent } from '../analysis/room/open-room-button.component';
import { RoomLaunch } from '../analysis/room/room-launch';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { interval } from 'rxjs';
import { CommonModule } from '@angular/common';
import { RouterLink } from '@angular/router';
import { MatCardModule } from '@angular/material/card';
import { MatButtonModule } from '@angular/material/button';
import { GoldIconComponent } from '../../shared/gold-icon/gold-icon.component';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { IconLabelDirective } from '../../shared/icon-label/icon-label.directive';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { ChessBoardComponent } from '../../shared/pgn-viewer/chess-board.component';
import { PreferencesService } from '../../core/preferences.service';
import { MatDialog } from '@angular/material/dialog';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { SnackbarService } from '../../core/snackbar.service';
import { ConfirmService } from '../../shared/confirm-dialog/confirm-dialog.component';
import { AuthService } from '../../core/auth.service';
import { RememberedService, RememberedPosition } from '../../core/remembered.service';
import { copyText } from '../../shared/clipboard.util';
import { whiteToMove } from '../../shared/chess/fen-side';
import { fenMoveNumber } from '../reconstruct/reconstruct-moves.util';

/** Auffrisch-Takt, solange ein Auftrag offen ist (wie auf der Auftragsseite). */
const POLL_MS = 10_000;
import { ExternalEngineService } from '../analysis/external-engine.service';
import { AnalysisJobDialogComponent } from '../analysis/analysis-job-dialog.component';
import { AnalysisJobViewData, AnalysisJobViewDialogComponent } from '../analysis/analysis-job-view-dialog.component';
import { titleHintQuery } from '../analysis/analysis-title.util';

/**
 * Zeigt die über die RepCheck-Extension („Remember line" auf chessable.com) gemerkten Stellungen
 * des Users — und die Stellungen der Hintergrund-Analyseaufträge (der Server merkt sie beim Anlegen
 * eines Auftrags mit): je Eintrag Brett-Vorschau (FEN), Kursname/-Link — bei Auftrags-Stellungen öffnen Name und
 * Analyse-Zeile „Brett + aktueller Stand" (`AnalysisJobViewDialogComponent`) —, Datum, die Analyse-Info des
 * Auftrags (Status, Tiefe, Bewertung) + Aktionen
 * (In Analyse öffnen · Im Hintergrund analysieren · FEN kopieren · Löschen).
 */
@Component({
  changeDetection: ChangeDetectionStrategy.Default,
  selector: 'app-remembered-lines',
  standalone: true,
  imports: [
    GoldIconComponent, CommonModule, RouterLink, MatCardModule, MatButtonModule, MatIconModule, MatMenuModule, MatTooltipModule, IconLabelDirective,
    MatProgressSpinnerModule, MatCheckboxModule, TranslatePipe, ChessBoardComponent, OpenRoomButtonComponent,
  ],
  template: `
    <div class="remembered-page">
      <div class="header">
        <h1>{{ 'remembered.title' | translate }}</h1>
        <p class="hint">{{ 'remembered.hint' | translate }}</p>
      </div>

      @if (!loading && auth.isLoggedIn && selectable.length > 0) {
        <div class="select-bar" [class.active]="selected.size > 0">
          <mat-checkbox [checked]="allSelected" [indeterminate]="selected.size > 0 && !allSelected" (change)="toggleAll($event.checked)">
            {{ 'remembered.selectAll' | translate:{ count: selectable.length } }}
          </mat-checkbox>
          @if (selected.size > 0) {
            <span class="sel-count">{{ 'remembered.selectedCount' | translate:{ count: selected.size } }}</span>
            <button mat-flat-button color="primary" (click)="queueSelected()">
              <mat-icon>schedule</mat-icon> {{ 'analysis.queueBackground' | translate }}
            </button>
            <button mat-button (click)="selected.clear()">{{ 'remembered.clearSelection' | translate }}</button>
          } @else {
            <span class="sel-hint">{{ 'remembered.selectHint' | translate }}</span>
          }
        </div>
      }

      @if (loading) {
        <div class="center"><mat-spinner diameter="40"></mat-spinner></div>
      } @else if (items.length === 0) {
        <mat-card class="empty-state">
          <app-gold-icon name="pin" />
          <p>{{ 'remembered.empty' | translate }}</p>
          <!-- UI-Sweep z1 (z1-rk-remembered-leer): ein Weg zur Erweiterung (Hilfe-Abschnitt mit Chrome-/Firefox-Link). -->
          <a mat-stroked-button class="setup-repcheck" routerLink="/help" fragment="extension">
            <mat-icon>extension</mat-icon> {{ 'remembered.setupRepCheck' | translate }}
          </a>
        </mat-card>
      } @else {
        <div class="grid">
          @for (p of items; track p.id) {
            <mat-card class="item" [class.selected]="selected.has(p.id)">
              <div class="board">
                <app-chess-board [fen]="p.fen" [fenTool]="false" />
              </div>
              <div class="meta">
                <div class="title-row"><div class="course">
                  @if (p.analysis) {
                    <button type="button" class="link" (click)="openJob(p)" [matTooltip]="'remembered.analysisTooltip' | translate">{{ labelOf(p) }}</button>
                  } @else if (p.sourceUrl && p.sourceUrl.startsWith('/')) {
                    <a [routerLink]="p.sourceUrl">{{ labelOf(p) }}</a>
                  } @else if (p.sourceUrl) {
                    <a [href]="p.sourceUrl" target="_blank" rel="noopener">{{ labelOf(p) }}<mat-icon class="ext">open_in_new</mat-icon></a>
                  } @else {
                    <span>{{ labelOf(p) }}</span>
                  }
                </div>
                @if (!p.analysis && auth.isLoggedIn) {
                  <mat-checkbox class="pick" [checked]="selected.has(p.id)" (change)="toggleOne(p, $event.checked)"
                                [aria-label]="'remembered.selectForAnalysis' | translate" />
                }
                </div>
                <div class="date">{{ p.createdAt | date:'short' }}</div>
                @if (p.analysis; as a) {
                  <button type="button" class="analysis" (click)="openJob(p)" [matTooltip]="'remembered.analysisTooltip' | translate">
                    <span class="status" [ngClass]="a.status">{{ ('analysisJobs.status.' + a.status) | translate }}</span>
                    <span>{{ 'analysisJobs.depthOf' | translate:{ reached: a.reachedDepth, target: a.targetDepth } }} · {{ (a.multiPv === 1 ? 'analysisJobs.linesOne' : 'analysisJobs.lines') | translate:{ count: a.multiPv } }}</span>
                    @if (a.evalText) { <span class="eval" [class.neg]="a.evalText.startsWith('-') || a.evalText.startsWith('#-')">{{ a.evalText }}</span> }
                  </button>
                }
                <div class="to-move">{{ positionLine(p) }}</div>
              </div>
              <div class="actions">
                <a mat-stroked-button routerLink="/analysis" [queryParams]="analysisParams(p)">
                  <mat-icon>science</mat-icon> {{ 'remembered.analyze' | translate }}
                </a>
                <span class="icon-acts">
                <app-open-room-button kind="icon" [launch]="roomLaunch(p)" />
                @if (!p.analysis && auth.isLoggedIn) {
                  <button mat-icon-button (click)="queueAnalysis(p)" [appIconLabel]="'analysis.queueBackground' | translate">
                    <mat-icon>schedule</mat-icon>
                  </button>
                }
                <button mat-icon-button (click)="copyFen(p)" [appIconLabel]="'remembered.copyFen' | translate">
                  <mat-icon>content_copy</mat-icon>
                </button>
                <button mat-icon-button [matMenuTriggerFor]="itemMenu" [appIconLabel]="'common.moreActions' | translate">
                  <mat-icon>more_vert</mat-icon>
                </button>
                <mat-menu #itemMenu="matMenu">
                  <button mat-menu-item class="delete-item" (click)="remove(p)">
                    <mat-icon>delete</mat-icon>
                    <span>{{ 'common.delete' | translate }}</span>
                  </button>
                </mat-menu>
                </span>
              </div>
            </mat-card>
          }
        </div>
      }
    </div>
  `,
  styles: [`
    .remembered-page { max-width: 1100px; margin: 0 auto; padding: 16px; }
    .header h1 { margin: 0 0 4px; }
    .header .hint { color: color-mix(in srgb, var(--rh-ink) 60%, transparent); margin: 0 0 16px; }
    .center { display: flex; justify-content: center; padding: 40px; }
    .empty-state .setup-repcheck mat-icon { font-size: 18px; width: 18px; height: 18px; opacity: 1; }
    /* UI-Sweep z2 (z2-rk-remembered-knopf-breit): kompakt und mittig unter dem Satz, nicht über die ganze Kartenbreite. */
    .empty-state .setup-repcheck { align-self: center; margin-top: 8px; }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 240px), 1fr)); gap: 16px; }
    .item { padding: 10px; display: flex; flex-direction: column; gap: 8px; }
    .item.selected { outline: 2px solid var(--mat-sys-primary); }
    .title-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    /* Die 40-px-Fläche des Häkchens macht die Titelzeile nicht höher als in der Nachbarkarte ohne Häkchen. */
    .pick { flex: none; margin-block: -11px; }
    .select-bar { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; padding: 6px 10px; margin-bottom: 12px;
      border-radius: 8px; background: color-mix(in srgb, currentColor 6%, transparent); position: sticky; top: 0; z-index: 2; }
    .select-bar.active { background: color-mix(in srgb, var(--mat-sys-primary) 14%, transparent); }
    .sel-count { font-weight: 600; }
    .sel-hint { font-size: .85rem; color: color-mix(in srgb, var(--rh-ink) 60%, transparent); }
    .board { width: 100%; }
    .board app-chess-board { display: block; width: 100%; }
    .meta { display: flex; flex-direction: column; gap: 3px; min-width: 0; padding-top: 3px; }
    .course { font-weight: 500; min-width: 0; overflow-wrap: anywhere; }
    .course a { display: inline-flex; align-items: center; gap: 3px; color: var(--rh-accent); text-decoration: none; }
    .course a:hover, .course .link:hover { text-decoration: underline; }
    .course .link { font: inherit; font-weight: 500; color: var(--rh-accent); background: none; border: 0; padding: 0; cursor: pointer; text-align: left; }
    .course .ext { font-size: 14px; width: 14px; height: 14px; }
    .date, .to-move { font-size: 0.8rem; color: color-mix(in srgb, var(--rh-ink) 60%, transparent); }
    .analysis { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; font-size: 0.8rem; margin-top: 2px;
      color: inherit; text-decoration: none; font-family: inherit; background: none; border: 0; padding: 0;
      cursor: pointer; text-align: left; }
    .analysis:hover { text-decoration: underline; }
    .status { font-size: 0.68rem; font-weight: 700; padding: 1px 7px; border-radius: 999px; text-transform: uppercase;
      background: color-mix(in srgb, currentColor 12%, transparent); }
    .status.running { background: color-mix(in srgb, var(--rh-success) 18%, transparent); color: var(--rh-success); }
    .status.paused { background: color-mix(in srgb, var(--rh-warn) 18%, transparent); color: var(--rh-warn); }
    .status.done { background: color-mix(in srgb, var(--rh-info) 15%, transparent); color: var(--rh-info); }
    .status.failed { background: color-mix(in srgb, var(--rh-error) 15%, transparent); color: var(--rh-error); }
    :host-context(html.eink) .status { border: 1px solid currentColor; }
    .eval { font-family: monospace; font-weight: 600; color: var(--rh-success); }
    .eval.neg { color: var(--rh-error); }
    .actions { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 4px; margin-top: auto; }
    .actions a { flex: 1 0 auto; }
    /* Die Symbole brechen nur gemeinsam um, nie eines allein. */
    .icon-acts { display: flex; flex: none; align-items: center; gap: 4px; }
  `]
})
export class RememberedLinesComponent implements OnInit {
  items: RememberedPosition[] = [];
  loading = true;
  private destroyRef = inject(DestroyRef);
  private confirm = inject(ConfirmService);

  /** Hintergrund-Engine des Users (für den Dialog: ohne sie nur der Hinweis). null = noch nicht geladen. */
  private hasBackgroundEngine: boolean | undefined;

  constructor(
    private remembered: RememberedService,
    public preferences: PreferencesService,
    private snackbar: SnackbarService,
    private translate: TranslateService,
    public auth: AuthService,
    private dialog: MatDialog,
    private externalEngines: ExternalEngineService,
    private cdr: ChangeDetectorRef,
  ) {}

  /** Mehrfachauswahl (nur Stellungen OHNE Auftrag) für „Analysieren" mit einer Tiefe/Linienzahl für alle. */
  readonly selected = new Set<number>();
  get selectable(): RememberedPosition[] { return this.items.filter(p => !p.analysis); }
  get allSelected(): boolean { return this.selectable.length > 0 && this.selectable.every(p => this.selected.has(p.id)); }
  toggleOne(p: RememberedPosition, on: boolean): void { if (on) this.selected.add(p.id); else this.selected.delete(p.id); }
  toggleAll(on: boolean): void {
    if (on) this.selectable.forEach(p => this.selected.add(p.id)); else this.selected.clear();
  }

  /** Alle ausgewählten Stellungen mit EINER Tiefe/Linienzahl vormerken (Batch-Endpoint). */
  queueSelected(): void {
    const fens = this.items.filter(p => this.selected.has(p.id)).map(p => p.fen);
    if (fens.length === 0) return;
    this.withBackgroundEngine(hasEngine => {
      const ref = this.dialog.open(AnalysisJobDialogComponent, {
        width: '440px', data: { fens, depth: 30, lines: 3, hasBackgroundEngine: hasEngine },
      });
      ref.afterClosed().pipe(takeUntilDestroyed(this.destroyRef)).subscribe(res => {
        if (!res || !('created' in res)) return;
        const skipped = res.skipped.length;
        this.snackbar.success(this.translate.instant('analysisJobs.createdMany', { count: res.created.length })
          + (skipped ? ' ' + this.translate.instant('analysisJobs.skippedSome', { count: skipped }) : ''));
        this.selected.clear();
        this.load();
      });
    });
  }

  /** Hintergrund-Engine einmal ermitteln (für den Dialog: ohne sie nur der Hinweis). */
  private withBackgroundEngine(run: (hasEngine: boolean) => void): void {
    if (this.hasBackgroundEngine !== undefined) { run(this.hasBackgroundEngine); return; }
    this.externalEngines.listEngines().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: r => { this.hasBackgroundEngine = (r.backgroundEngineIds ?? []).length > 0; run(this.hasBackgroundEngine); },
      // Bei einem Fehlschlag (Lichess kurz weg → 502) NICHT merken: sonst behauptete die Seite den Rest der
      // Sitzung „keine Hintergrund-Engine", obwohl eine eingerichtet ist. Nächster Versuch fragt neu.
      error: () => { this.hasBackgroundEngine = undefined; run(false); },
    });
  }

  /** Anzeigename: Kursname, sonst Kurs-ID, sonst bei Auftrags-Stellungen „Analyse-Auftrag", sonst „Unbekannter Kurs". */
  /** Analysebrett mit der Stellung; der Kurs, aus dem sie gemerkt wurde, steht dort oben (2026-11-29). */
  analysisParams(p: RememberedPosition): Record<string, string> {
    return { fen: p.fen, ...titleHintQuery(p.courseName || p.courseId) };
  }

  /** „Gemeinsam analysieren“ (1.103.0): die Stellung in einen Raum, Name = Kurs bzw. Herkunft (Funktion je Eintrag gemerkt). */
  roomLaunch(p: RememberedPosition): () => RoomLaunch {
    let fn = this.roomLaunches.get(p.id);
    if (!fn) { fn = () => ({ title: this.labelOf(p), fen: p.fen }); this.roomLaunches.set(p.id, fn); }
    return fn;
  }
  private readonly roomLaunches = new Map<number, () => RoomLaunch>();

  /** „Weiß am Zug · Zug 5“ statt der rohen FEN (DESIGN 5.12). */
  positionLine(p: RememberedPosition): string {
    const side = this.translate.instant(whiteToMove(p.fen) ? 'reconstruct.sideWhite' : 'reconstruct.sideBlack');
    return this.translate.instant('reconstruct.posToMove', { side, move: fenMoveNumber(p.fen) });
  }

  labelOf(p: RememberedPosition): string {
    if (p.courseName) return p.courseName;
    if (p.courseId) return p.courseId;
    return this.translate.instant(p.analysis || p.sourceUrl?.startsWith('/') ? 'remembered.analysisOrigin' : 'remembered.unknownCourse');
  }

  /** Klick auf „Analyse-Auftrag" bzw. die Analyse-Zeile: Brett + aktueller Stand des Auftrags, ohne Engine —
   *  der Auftrag rechnet weiter (das Analysebrett mit der Auftrags-Engine würde ihn pausieren). */
  openJob(p: RememberedPosition): void {
    if (!p.analysis) return;
    const data: AnalysisJobViewData = { jobId: p.analysis.jobId, fen: p.fen, title: p.courseName };
    this.dialog.open(AnalysisJobViewDialogComponent, { width: '760px', maxWidth: '94vw', data })
      .afterClosed().pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => this.load(true));   // Karte auf den neuen Stand
  }

  /** „Im Hintergrund analysieren" für eine gemerkte Stellung — derselbe Dialog wie im Analysebrett. */
  queueAnalysis(p: RememberedPosition): void {
    this.withBackgroundEngine(hasEngine => {
      const ref = this.dialog.open(AnalysisJobDialogComponent, {
        width: '440px', data: { fen: p.fen, depth: 30, lines: 3, hasBackgroundEngine: hasEngine },
      });
      ref.afterClosed().pipe(takeUntilDestroyed(this.destroyRef)).subscribe(job => {
        if (!job) return;
        this.snackbar.success(this.translate.instant('analysisJobs.created'));
        this.load();   // Karte zeigt jetzt die Analyse-Info
      });
    });
  }

  ngOnInit(): void {
    this.load();
    // Solange ein Auftrag offen ist, den Stand nachziehen — sonst stünde hier „wartet", während die
    // Engine längst rechnet. Ruht vollständig, wenn nichts offen ist (kein Dauer-Poll).
    interval(POLL_MS).pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
      if (this.hasOpenJob) this.load(true);
    });
  }

  /** Mindestens ein Auftrag noch nicht in einem Endzustand → es lohnt sich nachzuladen. */
  get hasOpenJob(): boolean {
    return this.items.some(p => p.analysis
      && (p.analysis.status === 'queued' || p.analysis.status === 'running' || p.analysis.status === 'paused'));
  }

  /** @param silent true = Hintergrund-Auffrischung: kein Spinner, kein Fehler-Hinweis (der nächste Lauf heilt). */
  load(silent = false): void {
    if (!silent) this.loading = true;
    this.remembered.list().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: items => {
        this.items = items; this.loading = false;
        for (const id of [...this.selected]) if (!items.some(p => p.id === id && !p.analysis)) this.selected.delete(id);
        this.cdr.markForCheck();
      },
      error: () => {
        this.loading = false;
        if (!silent) this.snackbar.info(this.translate.instant('remembered.errors.load'));
        this.cdr.markForCheck();
      },
    });
  }

  copyFen(p: RememberedPosition): void {
    void copyText(p.fen).then(ok => ok
      ? this.snackbar.copy(this.translate.instant('remembered.copied'))
      : this.snackbar.info(this.translate.instant('remembered.copyFailed')));
  }

  remove(p: RememberedPosition): void {
    this.confirm.ask('remembered.deleteConfirm').subscribe(ok => {
      if (!ok) return;
      this.remembered.remove(p.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
        next: () => { this.items = this.items.filter(x => x.id !== p.id); },
        error: () => this.snackbar.info(this.translate.instant('remembered.errors.delete')),
      });
    });
  }
}
