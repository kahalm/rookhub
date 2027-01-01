import { Component, OnInit, OnDestroy, ChangeDetectionStrategy, ChangeDetectorRef, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { MatCardModule } from '@angular/material/card';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatSelectModule } from '@angular/material/select';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { Subscription, interval } from 'rxjs';
import { ChessBoardComponent } from '../../shared/pgn-viewer/chess-board.component';
import { LoadingSpinnerComponent } from '../../shared/loading-spinner/loading-spinner.component';
import { AuthService } from '../../core/auth.service';
import { PreferencesService } from '../../core/preferences.service';
import { SnackbarService } from '../../core/snackbar.service';
import { LatestRequest } from '../../shared/latest-request.util';
import { ConfirmService } from '../../shared/confirm-dialog/confirm-dialog.component';
import { AnalysisJob, AnalysisJobLive, AnalysisJobsService } from './analysis-jobs.service';
import { EngineDisplayLine, formatElapsed, formatKiloNodes, formatKiloNps, mapBrokerLine, toDisplayLines } from './engine-lines.util';
import { ExternalEngineInfo, ExternalEngineService, engineTagKey } from './external-engine.service';
import { JOB_DEPTH_OPTIONS, JOB_LINE_OPTIONS } from './analysis-job-dialog.component';
import type { EngineAnalyseLine } from './external-engine.service';
import { whiteToMove } from '../../shared/chess/fen-side';
import { SanPipe } from '../../shared/chess/san.pipe';
import { SpokenMovesDirective } from '../../shared/chess/spoken-moves.directive';
import { jobTitleParts } from './analysis-title.util';
import { IconLabelDirective } from '../../shared/icon-label/icon-label.directive';
import { HelpHintComponent } from '../../shared/help-hint/help-hint.component';
import { localStore, readRaw, writeRaw } from '../../core/local-json-store';
import { JobLivenessHint, livenessHint } from './job-liveness.util';
import { JobErrorPipe } from './job-error.util';

/** Gerät-lokal gemerkt: „Versteckte Aufträge einblenden“ (1.108.0). */
export const SHOW_HIDDEN_JOBS_KEY = 'rookhub_analysis_jobs_show_hidden';

/**
 * Seite „Analyse-Aufträge" (`/analysis/jobs`): alle Hintergrund-Aufträge des Users mit Status,
 * erreichter Tiefe, Rechenzeit und der Bewertung der Hauptvariante. Aufklappen zeigt Brett + die
 * gespeicherten Linien — OHNE dass eine Engine anläuft (Ergebnis-Zeile wird wie der Live-Stream
 * abgebildet). Dort lassen sich Zieltiefe/Linien nachträglich ändern („weiter bis Tiefe 50";
 * mehr Linien = Suche startet neu, das bisherige Ergebnis bleibt sichtbar) — nicht bei Aufträgen auf der
 * Haus-Engine (`houseEngine`), die ändert nur ein Admin (`canTune`). Aktualisiert sich alle
 * 10 s, solange Aufträge offen sind.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.Default,
  selector: 'app-analysis-jobs',
  standalone: true,
  imports: [IconLabelDirective, CommonModule, FormsModule, RouterLink, MatCardModule, MatButtonModule, MatIconModule, MatTooltipModule,
    MatFormFieldModule, MatSelectModule, MatProgressSpinnerModule, MatCheckboxModule, TranslatePipe, ChessBoardComponent, LoadingSpinnerComponent, SanPipe, SpokenMovesDirective, HelpHintComponent, JobErrorPipe],
  template: `
    <div class="jobs-container">
      <div class="header">
        <div class="head-title">
          <a mat-icon-button routerLink="/analysis" [appIconLabel]="'analysisJobs.toAnalysis' | translate"><mat-icon>arrow_back</mat-icon></a>
          <h1>{{ 'analysisJobs.title' | translate }}
            <app-help-hint [text]="'analysisJobs.introMore' | translate" /></h1>
        </div>
        <span class="head-actions">
          <a mat-stroked-button routerLink="/analysis/games">
            <mat-icon>sports_esports</mat-icon> {{ 'analysisJobs.toGames' | translate }}
          </a>
        </span>
      </div>
      <p class="muted intro">{{ 'analysisJobs.intro' | translate }}</p>
      @if (analysisFilter !== null) {
        <!-- Von der Partieseite („Fehleranalyse läuft“, 1.138.0): nur die Aufträge dieser Analyse, versteckte inklusive. -->
        <div class="show-hidden filter-line">
          <span>{{ 'analysisJobs.filteredToGame' | translate }}</span>
          <a mat-button routerLink="/analysis/jobs">{{ 'analysisJobs.showAll' | translate }}</a>
        </div>
      } @else {
        <div class="show-hidden">
          <mat-checkbox [checked]="showHidden" (change)="setShowHidden($event.checked)">
            {{ 'analysisJobs.showHidden' | translate }}</mat-checkbox>&nbsp;<app-help-hint [text]="'analysisJobs.showHiddenMore' | translate" />
        </div>
      }

      @if (loading) {
        <app-loading-spinner />
      } @else if (jobs.length === 0) {
        <mat-card><mat-card-content class="empty-state">
          @if (analysisFilter !== null) {
            <p>{{ 'analysisJobs.emptyForGame' | translate }}</p>
          } @else {
            <p>{{ 'analysisJobs.empty' | translate }}</p>
            <p class="muted">{{ 'analysisJobs.emptyHint' | translate }}</p>
          }
        </mat-card-content></mat-card>
      } @else {
        @for (job of jobs; track job.id) {
          <mat-card class="job" [class.expanded]="expandedId === job.id">
            <div class="job-head rh-tile">
              <mat-icon class="chevron" aria-hidden="true">{{ expandedId === job.id ? 'expand_more' : 'chevron_right' }}</mat-icon>
              <div class="job-main">
                <div class="job-title">
                  <button type="button" appSpokenMoves class="job-open rh-tile-target" [attr.aria-expanded]="expandedId === job.id"
                          (click)="toggle(job)">@if (job.title) { @let t = titleParts(job.title); {{ t.head }}{{ t.moves | san:'text' }} } @else { {{ 'analysisJobs.untitled' | translate }} }</button>
                  <span class="status" [ngClass]="job.status">{{ ('analysisJobs.status.' + job.status) | translate }}</span>
                  @if (job.hidden; as h) { <span class="kind">{{ ('analysisJobs.kind.' + h.kind) | translate }}</span> }
                </div>
                @if (job.hidden; as h) {
                  <div class="job-ref rh-dots">
                    @if (h.origin) { <span>{{ ('analysisJobs.origin.' + h.origin) | translate }}</span> }
                    @if (h.ply != null) { <span>{{ 'analysisJobs.ref.move' | translate:{ move: moveNo(h.ply) } }}</span> }
                    @if (h.comparisonId) {
                      <a [routerLink]="['/analysis/compare', h.comparisonId]">{{ 'analysisJobs.ref.comparison' | translate }}</a>
                    } @else if (h.gameAnalysisId) {
                      <a [routerLink]="['/analysis/games', h.gameAnalysisId]">{{ 'analysisJobs.ref.analysis' | translate }}</a>
                    }
                  </div>
                }
                <div class="job-meta rh-dots">
                  <span>{{ 'analysisJobs.depthOf' | translate:{ reached: job.reachedDepth, target: job.targetDepth } }}
                    @if (job.status === 'running' && depthNowOf(job) > 0) {
                      <span class="now">{{ 'analysisJobs.runningAt' | translate:{ depth: depthNowOf(job) } }}</span>
                    }
                  </span>
                  <span>{{ (job.multiPv === 1 ? 'analysisJobs.linesOne' : 'analysisJobs.lines') | translate:{ count: job.multiPv } }}</span>
                  <span>{{ elapsedOf(job) }}</span>
                  @if (speedOf(job); as sp) { <span>{{ sp }}</span> }
                  @if (evalOf(job); as ev) { <span><span class="eval" [class.neg]="!ev.positive">{{ ev.evalText }}</span></span> }
                </div>
                @if (job.status === 'running' && livenessOf(job); as lv) {
                  <div class="job-liveness" data-testid="job-liveness"><mat-icon aria-hidden="true">hourglass_top</mat-icon>
                    <span class="rh-dots">
                      <span>{{ 'analysisJobs.stillAt' | translate:{ depth: lv.depth, minutes: lv.minutes } }}</span>
                      @if (lv.signalSeconds != null) { <span>{{ 'analysisJobs.signal' | translate:{ seconds: lv.signalSeconds } }}</span> }
                    </span>
                  </div>
                }
                @if (job.lastError) { <div class="job-error"><mat-icon>error_outline</mat-icon> {{ job.lastError | jobError }}</div> }
              </div>
              <button mat-icon-button (click)="openInBoard(job)"
                      [appIconLabel]="'analysisJobs.openInBoard' | translate"><mat-icon>biotech</mat-icon></button>
              @if (!job.hidden) {
                <button mat-icon-button (click)="remove(job)"
                        [appIconLabel]="'common.delete' | translate"><mat-icon>delete</mat-icon></button>
              } @else {
                <span class="no-delete" aria-hidden="true"></span>
              }
            </div>

            @if (expandedId === job.id) {
              <div class="job-body">
                <div class="board"><app-chess-board [fen]="job.fen" /></div>
                <div class="detail">
                  @if (linesOf(job); as lines) {
                    @if (lines.length === 0) {
                      <p class="muted">{{ 'analysisJobs.noResult' | translate }}</p>
                    } @else {
                      <div class="lines">
                        @for (l of lines; track $index) {
                          <div class="line-row"><span class="line-eval" [class.neg]="!l.positive">{{ l.evalText }}</span><span class="line-san">{{ l.san | san:'text' }}</span></div>
                        }
                      </div>
                    }
                  }
                  <div class="edit" [class.fields]="canTune(job)">
                    @if (canTune(job)) {
                      <mat-form-field appearance="outline" class="num" subscriptSizing="dynamic">
                        <mat-label>{{ 'analysisJobs.dialog.depth' | translate }}</mat-label>
                        <mat-select [(ngModel)]="editDepth">
                          @for (d of depthOptions; track d) { <mat-option [value]="d">{{ d }}</mat-option> }
                        </mat-select>
                      </mat-form-field>
                      <mat-form-field appearance="outline" class="num" subscriptSizing="dynamic">
                        <mat-label>{{ 'analysisJobs.dialog.lines' | translate }}</mat-label>
                        <mat-select [(ngModel)]="editLines">
                          @for (n of lineOptions; track n) { <mat-option [value]="n">{{ n }}</mat-option> }
                        </mat-select>
                      </mat-form-field>
                      @if (engines.length > 0) {
                        <mat-form-field appearance="outline" class="engine" subscriptSizing="dynamic">
                          <mat-label>{{ 'analysisJobs.engine' | translate }}</mat-label>
                          <mat-select [(ngModel)]="editEngineId" panelWidth="">
                            @for (e of engines; track e.id) {
                              <mat-option [value]="e.id">{{ e.name }}@if (tagOf(e); as tag) { · {{ tag | translate }} }</mat-option>
                            }
                          </mat-select>
                        </mat-form-field>
                      }
                      <span class="apply-wrap">
                        <button mat-stroked-button [disabled]="saving || !dirty(job)" (click)="save(job)">
                          <mat-icon>save</mat-icon> {{ 'analysisJobs.apply' | translate }}
                        </button>
                        <!-- Gesperrter Knopf sagt sichtbar, warum (DESIGN 5.4). -->
                        @if (!saving && !dirty(job)) { <p class="muted small reason">{{ 'analysisJobs.changeFirst' | translate }}</p> }
                      </span>
                    } @else {
                      <p class="muted small house-hint"><mat-icon>lock</mat-icon> {{ 'analysisJobs.houseEngineHint' | translate }}</p>
                    }
                    @if (job.status !== 'done') {
                      <button mat-stroked-button [disabled]="saving" (click)="restart(job)"
                              [matTooltip]="'analysisJobs.restartTooltip' | translate">
                        <mat-icon>restart_alt</mat-icon> {{ 'analysisJobs.restart' | translate }}
                      </button>
                    }
                  </div>
                  @if (job.hidden) { <p class="muted small hidden-hint">{{ 'analysisJobs.hiddenNoDelete' | translate }}</p> }
                  @if (nodesOf(job); as n) { <p class="muted small">{{ 'analysisJobs.nodes' | translate:{ nodes: n } }}</p> }
                  @if (editLines > job.multiPv) { <p class="muted small">{{ 'analysisJobs.moreLinesHint' | translate }}</p> }
                  <p class="muted small side">{{ (whiteToMove(job.fen) ? 'common.whiteToMove' : 'common.blackToMove') | translate }}</p>
                </div>
              </div>
            }
          </mat-card>
        }
      }
    </div>
  `,
  styles: [`
    .head-actions { display: flex; gap: 8px; flex-wrap: wrap; }
    .jobs-container { padding: 1rem; max-width: min(var(--page-max-width, 1240px), 96vw); margin: 0 auto; }
    .header { display: flex; justify-content: space-between; align-items: center; gap: 1rem; flex-wrap: wrap; }
    .head-title { display: flex; align-items: center; gap: 4px; min-width: 0; margin-left: -12px; }
    .header h1 { margin: 0; min-width: 0; }
    /* a1-rk-jobs-kopf-handy: 12 px Luft zu den Kopfknöpfen (am Handy klebte der Satz an der Knopfzeile). */
    .intro { margin: 12px 0 1rem; }
    .muted { color: color-mix(in srgb, var(--rh-ink) 60%, transparent); }
    .show-hidden { display: flex; align-items: center; margin: -4px 0 12px; }
    .filter-line { gap: 8px; flex-wrap: wrap; }
    .kind { font-size: .72rem; font-weight: 600; padding: 1px 8px; border-radius: 999px;
      border: 1px solid color-mix(in srgb, currentColor 35%, transparent); }
    .job-ref { font-size: .8rem; color: color-mix(in srgb, var(--rh-ink) 65%, transparent); margin-top: 2px; }
    .job-ref a { color: var(--mat-sys-primary); }
    .no-delete { flex: 0 0 auto; width: 40px; }
    .hidden-hint { margin: 8px 0 0; }
    .reason { margin: 4px 0 0; }
    /* a1-rk-leer-hinweis-blass: der Leerzustand blasst schon auf 60 % ab — die Hinweiszeile nicht ein zweites Mal
       (sonst 36 %, hell ~2,5:1); sie unterscheidet sich über die Größe (DESIGN 5.10). */
    .empty-state .muted { color: inherit; font-size: .9em; }
    .small { font-size: .8rem; }
    .job { margin-bottom: 10px; }
    .job-head { display: flex; align-items: center; gap: 8px; padding: 10px 12px; --rh-tile-focus-offset: -2px; border-radius: inherit; }
    .job.expanded .job-head { border-bottom-left-radius: 0; border-bottom-right-radius: 0; }
    /* Der Titel ist der echte Knopf; seine Fläche ist der ganze Kopf (rh-tile, DESIGN 5.2). */
    .job-open { font: inherit; color: inherit; text-align: left; padding: 0; border: 0; background: none; cursor: pointer; min-width: 0; }
    .chevron { flex: 0 0 auto; }
    .job-main { flex: 1; min-width: 0; }
    .job-title { display: flex; align-items: center; gap: 8px; font-weight: 500; }
    .job-meta { font-size: .85rem; color: color-mix(in srgb, var(--rh-ink) 65%, transparent); margin-top: 2px; }
    .job-error { display: flex; align-items: center; gap: 4px; font-size: .8rem; color: var(--rh-warn); margin-top: 2px; }
    .job-error mat-icon { font-size: 16px; width: 16px; height: 16px; }
    .job-liveness { display: flex; align-items: center; gap: 4px; font-size: .8rem; color: var(--mat-sys-on-surface-variant); margin-top: 2px; }
    .job-liveness mat-icon { font-size: 16px; width: 16px; height: 16px; }
    .status { font-size: .72rem; font-weight: 700; padding: 1px 8px; border-radius: 999px; text-transform: uppercase;
      background: color-mix(in srgb, currentColor 12%, transparent); }
    .status.running { background: color-mix(in srgb, var(--rh-success) 18%, transparent); color: var(--rh-success); }
    .status.paused { background: color-mix(in srgb, var(--rh-warn) 18%, transparent); color: var(--rh-warn); }
    .status.done { background: color-mix(in srgb, var(--rh-info) 15%, transparent); color: var(--rh-info); }
    .status.failed { background: color-mix(in srgb, var(--rh-error) 15%, transparent); color: var(--rh-error); }
    .now { margin-left: 6px; padding: 0 6px; border-radius: 999px; font-size: .72rem;
      background: color-mix(in srgb, var(--rh-success) 16%, transparent); color: var(--rh-success); }
    :host-context(html.eink) .status { border: 1px solid currentColor; }
    /* Bewertung aus den Zustands-Tokens (UX-015), wie am Analysebrett. */
    .eval, .line-eval { font-family: 'Roboto Mono', monospace; font-weight: 600; color: var(--rh-success); }
    .eval.neg, .line-eval.neg { color: var(--rh-error); }
    .job-body { display: flex; gap: 16px; padding: 12px 12px 12px 44px; align-items: flex-start; flex-wrap: wrap; }
    .board { width: 260px; flex: 0 0 auto; }
    .board app-chess-board { display: block; width: 260px; }
    .detail { flex: 1; min-width: 260px; }
    .lines { display: flex; flex-direction: column; gap: 4px; margin-bottom: 10px; }
    .line-row { display: flex; gap: 10px; font-size: .9rem; }
    .line-eval { flex: 0 0 auto; min-width: 52px; }
    .line-san { font-family: 'Roboto Mono', monospace; }
    .edit { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
    /* Knöpfe mittig zu den 56 px hohen Feldern; der Grund unter „Übernehmen“ verschiebt die Zeile nicht. */
    .edit.fields { align-items: flex-start; }
    .edit.fields button { margin-top: 8px; }
    .apply-wrap { display: inline-flex; flex-direction: column; align-items: flex-start; max-width: 280px; }
    .num { width: 150px; }
    .engine { width: 220px; }
    .house-hint { display: flex; align-items: center; gap: 4px; margin: 0; flex: 1 1 240px; }
    .house-hint mat-icon { font-size: 16px; width: 16px; height: 16px; flex: 0 0 auto; }
    @media (max-width: 768px) { .job-body { padding-left: 12px; } .num { width: calc(50% - 5px); max-width: 150px; } .board, .board app-chess-board { width: 100%; max-width: 320px; margin-inline: auto; } }
  `],
})
export class AnalysisJobsComponent implements OnInit, OnDestroy {
  readonly titleParts = jobTitleParts;
  jobs: AnalysisJob[] = [];
  loading = true;
  expandedId: number | null = null;
  editDepth = 30;
  editLines = 3;
  editEngineId = '';
  /** Externe Engines des Kontos — für den Engine-Wechsel je Auftrag (inkl. Hintergrund-Engine). */
  engines: ExternalEngineInfo[] = [];
  /** Zusatz hinter dem Engine-Namen („über Lichess" / „offline", siehe `engineTagKey`). */
  tagOf(e: ExternalEngineInfo): string | null { return engineTagKey(e); }
  saving = false;
  /** „Versteckte Aufträge einblenden“ (Zugvergleiche, Stapel-Analysen, Taktik-Ernte, Vorausanalysen) — je Gerät gemerkt. */
  showHidden = readRaw(localStore(), SHOW_HIDDEN_JOBS_KEY) === '1';
  /** `?analysis=<GameAnalysisId>` (1.138.0, Link der Partieseite): nur die Aufträge dieser Analyse; `null` = alle. */
  analysisFilter: number | null = null;
  private readonly route = inject(ActivatedRoute);
  private querySub?: Subscription;
  private readonly auth = inject(AuthService);
  private readonly confirm = inject(ConfirmService);
  /** Zieltiefen zur Auswahl, samt der des aufgeklappten Auftrags: Stapel-Analysen rechnen auf 22, das Feld stand sonst leer. */
  depthOptions: readonly number[] = JOB_DEPTH_OPTIONS;
  readonly lineOptions = JOB_LINE_OPTIONS;
  readonly formatElapsed = formatElapsed;
  protected readonly whiteToMove = whiteToMove;
  private pollSub?: Subscription;
  private tick = 0;
  /** Laufender Stand je Auftrag (Sekundentakt); leer, solange nichts rechnet. */
  private liveById = new Map<number, AnalysisJobLive>();
  /** Ergebnis-Zeilen je Auftrag — nur bei geändertem resultJson neu gemappt (Template-Getter dürfen nicht rechnen). */
  private linesCache = new Map<number, { json: string | null; fen: string; multiPv: number; lines: EngineDisplayLine[] }>();
  /** Geparste Roh-Zeile je Auftrag (für Tempo/Knoten) — gleiche Cache-Regel. */
  private rawCache = new Map<number, { json: string | null; raw: EngineAnalyseLine | null }>();

  /** Gespeicherte Broker-Zeile eines Auftrags, geparst; null ohne/mit kaputtem Ergebnis. */
  private rawOf(job: AnalysisJob): EngineAnalyseLine | null {
    const c = this.rawCache.get(job.id);
    if (c && c.json === job.resultJson) return c.raw;
    let raw: EngineAnalyseLine | null = null;
    if (job.resultJson) { try { raw = JSON.parse(job.resultJson) as EngineAnalyseLine; } catch { raw = null; } }
    this.rawCache.set(job.id, { json: job.resultJson, raw });
    return raw;
  }

  constructor(private jobsApi: AnalysisJobsService, private snackbar: SnackbarService, private translate: TranslateService,
              private router: Router, public preferences: PreferencesService, private cdr: ChangeDetectorRef,
              private externalEngines: ExternalEngineService) {}

  ngOnInit(): void {
    // Der Filter kommt aus der Adresse; „Alle Aufträge“ navigiert ohne ihn auf dieselbe Seite (Komponente bleibt).
    this.querySub = this.route.queryParamMap.subscribe(q => {
      const id = Number(q.get('analysis'));
      this.analysisFilter = Number.isInteger(id) && id > 0 ? id : null;
      this.load();
    });
    // Engine-Liste für den Wechsel je Auftrag (stiller Hintergrund-Feed; ohne sie bleibt die Auswahl aus).
    this.externalEngines.listEngines().subscribe({
      next: r => { this.engines = r.engines; this.cdr.markForCheck(); },
      error: () => {},
    });
    // Zwei Takte: SEKÜNDLICH nur der laufende Stand (winzige Antwort ohne Datenbank — Zeit tickt, Tempo
    // und Tiefe bleiben aktuell), und deutlich seltener die ganze Liste (Status/Ergebnis/Fehler). Ist alles
    // fertig, ruht beides.
    this.pollSub = interval(1_000).subscribe(() => {
      this.tick++;
      const running = this.jobs.some(j => j.status === 'running');
      if (running) {
        // Zwischen zwei Antworten läuft die Uhr lokal weiter — sonst hinge die Anzeige an der Antwortzeit.
        for (const l of this.liveById.values()) l.seconds++;
        this.cdr.markForCheck();
        this.jobsApi.live().subscribe({
          next: rows => { this.liveById = new Map(rows.map(r => [r.id, r])); this.cdr.markForCheck(); },
          error: () => {},
        });
      } else if (this.liveById.size) { this.liveById.clear(); this.cdr.markForCheck(); }
      if (this.listBusy) return;   // eine langsame Antwort nicht durch die nächste Nachfrage abbrechen
      if (running) { if (this.tick % 5 === 0) this.load(true); return; }
      if (this.tick % 10 === 0 && this.jobs.some(j => j.status === 'queued' || j.status === 'paused')) this.load(true);
    });
  }

  ngOnDestroy(): void { this.pollSub?.unsubscribe(); this.querySub?.unsubscribe(); this.listRequest.cancel(); }

  private readonly listRequest = new LatestRequest();
  private listBusy = false;

  load(silent = false): void {
    if (this.loading) silent = false;   // löst ein sichtbares Laden ab: dann gilt dessen Fehlermeldung
    if (!silent) this.loading = true;
    this.listBusy = true;
    const list$ = this.analysisFilter !== null ? this.jobsApi.listForAnalysis(this.analysisFilter) : this.jobsApi.list(this.showHidden);
    this.listRequest.run(list$, {
      next: jobs => { this.jobs = jobs; this.loading = this.listBusy = false; this.cdr.markForCheck(); },
      error: () => {
        this.loading = this.listBusy = false;
        if (!silent) this.snackbar.warn(this.translate.instant('analysisJobs.loadFailed'));
        this.cdr.markForCheck();
      },
    });
  }

  /** Nach einer eigenen Änderung: eine noch offene Nachfrage kennt sie womöglich nicht. */
  private dropPoll(): void {
    if (this.loading) return;
    this.listRequest.cancel();
    this.listBusy = false;
  }

  setShowHidden(on: boolean): void {
    this.showHidden = on;
    writeRaw(localStore(), SHOW_HIDDEN_JOBS_KEY, on ? '1' : '0');
    this.load(true);
  }

  /** Halbzug → Zugnummer wie in der Notation: 0 → „1“, 1 → „1…“ (Schwarz am Zug). */
  moveNo(ply: number): string {
    return `${Math.floor(ply / 2) + 1}${ply % 2 ? '…' : ''}`;
  }

  toggle(job: AnalysisJob): void {
    if (this.expandedId === job.id) { this.expandedId = null; return; }
    this.expandedId = job.id;
    this.editDepth = job.targetDepth;
    this.depthOptions = [...new Set([...JOB_DEPTH_OPTIONS, job.targetDepth])].sort((a, b) => a - b);
    this.editLines = job.multiPv;
    this.editEngineId = job.engineId;
  }

  /** Darf der Nutzer Tiefe/Linien/Engine dieses Auftrags ändern? Nicht bei einem Auftrag auf der Haus-Engine
   *  (fremde Rechenzeit) — das darf nur ein Admin, derselbe Riegel wie am Server (Codereview 2026-09-29, A4-001).
   *  Titel, Neustart und Löschen bleiben. */
  canTune(job: AnalysisJob): boolean {
    return !job.houseEngine || this.auth.isAdmin;
  }

  /** Gibt es überhaupt etwas zu übernehmen? (sonst bleibt der Knopf aus) */
  dirty(job: AnalysisJob): boolean {
    return this.editDepth !== job.targetDepth || this.editLines !== job.multiPv || this.editEngineId !== job.engineId;
  }

  /** Verstrichene Rechenzeit: solange gerechnet wird der sekündlich mitlaufende Stand, sonst das
   *  gespeicherte Ergebnis. */
  elapsedOf(job: AnalysisJob): string {
    return formatElapsed(this.liveById.get(job.id)?.seconds ?? job.secondsSpent);
  }

  /** Tiefe, an der die Engine GERADE rechnet (0 = rechnet nicht/noch keine Zeile). */
  livenessOf(job: AnalysisJob): JobLivenessHint | null {
    return livenessHint(this.liveById.get(job.id), job.targetDepth);
  }

  depthNowOf(job: AnalysisJob): number {
    return this.liveById.get(job.id)?.depth || job.currentDepth || 0;
  }

  /** Suchtempo in kN/s: solange der Auftrag rechnet der LAUFENDE Wert (bewegt sich), sonst der des
   *  gespeicherten Ergebnisses (der Broker liefert dort nodes + verstrichene time). */
  speedOf(job: AnalysisJob): string | null {
    if (job.status === 'running') {
      const nps = this.liveById.get(job.id)?.nps || job.currentNps;
      if (nps) return formatKiloNps(nps);
    }
    const raw = this.rawOf(job);
    if (!raw || !raw.time || !raw.nodes) return null;
    return formatKiloNps(raw.nodes * 1000 / raw.time);
  }

  /** Durchsuchte Stellungen des gespeicherten Ergebnisses (kN). */
  nodesOf(job: AnalysisJob): string | null {
    const raw = this.rawOf(job);
    return raw?.nodes ? formatKiloNodes(raw.nodes) : null;
  }

  restart(job: AnalysisJob): void {
    if (this.saving) return;
    this.saving = true;
    this.jobsApi.restart(job.id).subscribe({
      next: updated => {
        this.saving = false;
        this.jobs = this.replaced(updated);
        this.snackbar.success(this.translate.instant('analysisJobs.restarted'));
        this.cdr.markForCheck();
      },
      error: () => { this.saving = false; this.snackbar.warn(this.translate.instant('analysisJobs.updateFailed')); this.cdr.markForCheck(); },
    });
  }

  /** Alle gespeicherten Linien eines Auftrags (SAN), gecacht je resultJson. */
  linesOf(job: AnalysisJob): EngineDisplayLine[] {
    const c = this.linesCache.get(job.id);
    if (c && c.json === job.resultJson && c.fen === job.fen && c.multiPv === job.multiPv) return c.lines;
    const raw = this.rawOf(job);
    const lines: EngineDisplayLine[] = raw ? toDisplayLines(job.fen, mapBrokerLine(job.fen, raw, job.multiPv), 14) : [];
    this.linesCache.set(job.id, { json: job.resultJson, fen: job.fen, multiPv: job.multiPv, lines });
    return lines;
  }

  /** Bewertung der Hauptvariante für die Kopfzeile (null ohne Ergebnis). */
  evalOf(job: AnalysisJob): EngineDisplayLine | null {
    return this.linesOf(job)[0] ?? null;
  }

  save(job: AnalysisJob): void {
    if (this.saving || !this.canTune(job)) return;
    this.saving = true;
    this.jobsApi.update(job.id, { targetDepth: this.editDepth, multiPv: this.editLines, engineId: this.editEngineId }).subscribe({
      next: updated => {
        this.saving = false;
        this.jobs = this.replaced(updated);
        this.snackbar.success(this.translate.instant('analysisJobs.updated'));
        this.cdr.markForCheck();
      },
      error: () => { this.saving = false; this.snackbar.warn(this.translate.instant('analysisJobs.updateFailed')); this.cdr.markForCheck(); },
    });
  }

  /** Antwort von PUT/Neustart einsetzen — sie trägt kein `hidden` (nur die Liste kennt den Bezug), das alte bleibt. */
  private replaced(updated: AnalysisJob): AnalysisJob[] {
    this.dropPoll();
    return this.jobs.map(j => j.id === updated.id ? { ...updated, hidden: updated.hidden ?? j.hidden } : j);
  }

  /** Versteckte Aufträge (Vergleich, Stapel …) nicht löschen: die Pumpe wertete das als gescheiterte Zeile/Stellung. */
  remove(job: AnalysisJob): void {
    if (job.hidden) return;
    this.confirm.ask('analysisJobs.deleteConfirm').subscribe(ok => {
      if (!ok) return;
      this.jobsApi.delete(job.id).subscribe({
        next: () => { this.dropPoll(); this.jobs = this.jobs.filter(j => j.id !== job.id); if (this.expandedId === job.id) this.expandedId = null; this.cdr.markForCheck(); },
        error: () => this.snackbar.warn(this.translate.instant('analysisJobs.deleteFailed')),
      });
    });
  }

  /** Im Analysebrett öffnen und dort MIT DERSELBEN Engine weiterrechnen: der Provider hat die Stellung
   *  noch in seiner Hashtabelle, die Suche ist also in Sekunden wieder auf der erreichten Tiefe (ein neuer
   *  Auftrag an dieselbe Engine ersetzt den laufenden — der Hintergrund-Auftrag pausiert dabei sauber). */
  openInBoard(job: AnalysisJob): void {
    this.router.navigate(['/analysis'], {
      queryParams: { fen: job.fen, engine: job.engineId, depth: job.targetDepth, lines: job.multiPv },
    });
  }
}
