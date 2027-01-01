import { Component, OnInit, OnDestroy, ChangeDetectionStrategy, ChangeDetectorRef, LOCALE_ID, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { MatDialog } from '@angular/material/dialog';
import { MatCardModule } from '@angular/material/card';
import { MatButtonModule } from '@angular/material/button';
import { GoldIconComponent } from '../../shared/gold-icon/gold-icon.component';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { TextFieldModule } from '@angular/cdk/text-field';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { Subscription, interval } from 'rxjs';
import { LoadingSpinnerComponent } from '../../shared/loading-spinner/loading-spinner.component';
import { LoadErrorComponent } from '../../shared/load-error/load-error.component';
import { formatEta } from '../../shared/eta.util';
import { SnackbarService } from '../../core/snackbar.service';
import { apiErrorText } from '../../core/api-error';
import { ConfirmService } from '../../shared/confirm-dialog/confirm-dialog.component';
import { AnalysisThroughput, GameAnalysis, GameAnalysisService } from './game-analysis.service';
import { AuthService } from '../../core/auth.service';
import { JOB_DEPTH_OPTIONS } from './analysis-job-dialog.component';
import { formatKiloNps } from './engine-lines.util';
import { ExternalEngineService } from './external-engine.service';
import {
  GameAnalysisNodesDialogComponent, GameAnalysisNodesDialogData, GameAnalysisNodesDialogResult,
} from './game-analysis-nodes-dialog.component';
import { IconLabelDirective } from '../../shared/icon-label/icon-label.directive';
import { analysisTitle } from './analysis-title.util';
import { HelpHintComponent } from '../../shared/help-hint/help-hint.component';
import { formatDecimal } from '../../shared/format/count';
import { formatResult } from '../../shared/format/result';
import { JobErrorPipe } from './job-error.util';

/**
 * Seite „Partie-Analysen" (`/analysis/games`): eine ganze Partie einwerfen und von der
 * Hintergrund-Engine Stellung für Stellung durchrechnen lassen — statt jede Stellung einzeln
 * einzureihen. Zeigt je Partie den Fortschritt; Details (Brett + Bewertung je Zug) liegen unter
 * `/analysis/games/:id`.
 *
 * <p>Der Poll läuft NUR, solange eine Partie offen ist (wie auf der Auftragsseite) — eine
 * abgeschlossene Liste erzeugt keinen Verkehr.</p>
 */
@Component({
  changeDetection: ChangeDetectionStrategy.Default,
  selector: 'app-game-analyses',
  standalone: true,
  imports: [GoldIconComponent, IconLabelDirective, CommonModule, FormsModule, RouterLink, MatCardModule, MatButtonModule, MatIconModule,
    MatTooltipModule, MatFormFieldModule, MatInputModule, MatSelectModule, MatProgressBarModule,
    TextFieldModule, TranslatePipe, LoadingSpinnerComponent, LoadErrorComponent, HelpHintComponent, JobErrorPipe],
  template: `
    <div class="ga-container">
      <div class="header">
        <!-- a1-rk-ga-intro-zeile / a1-rk-partie-analysen-vorlauf: ein Satz als Einleitung, der Rest im ⓘ am Titel. -->
        <h1>{{ 'gameAnalysis.title' | translate }}
          <app-help-hint [text]="('gameAnalysis.intro' | translate) + '\n\n' + ('gameAnalysis.introMore' | translate)" /></h1>
        <!-- Beide Sprünge in EINER Gruppe am rechten Rand: mit drei Kindern im
             space-between stand die Punktepartie zwischen Überschrift und Aufträgen. -->
        <div class="header-actions">
          <a mat-stroked-button routerLink="/guess">
            <!-- d3-rk-punktepartie-benennung: dasselbe Symbol wie Menü (🎯) und Startseiten-Kachel. -->
            <mat-icon>track_changes</mat-icon> {{ 'gameAnalysis.toGuess' | translate }}
          </a>
          @if (isAdmin) {
            <a mat-stroked-button routerLink="/analysis/jobs">
              <mat-icon>list</mat-icon> {{ 'gameAnalysis.toJobs' | translate }}
            </a>
          }
          <!-- a1-rk-partie-analysen-vorlauf: mit vorhandenen Analysen ist das Formular zugeklappt — die Liste steht
               über der Falz, der Einwurf ist der Hauptknopf (rechts, zuletzt). -->
          @if (!showForm && !loading && !loadError) {
            <button mat-flat-button color="primary" class="add-btn" (click)="formOpen = true">
              <mat-icon>add</mat-icon> {{ 'gameAnalysis.addGame' | translate }}
            </button>
          }
        </div>
      </div>
      <!-- Falz-Runde 16.10. (Vorlauf 40–54 %): der Einleitungssatz gehört zum Einwurf-Formular — er steht nur bei offenem
           Formular (in dessen Karte), sonst im ⓘ am Titel. Ohne Analysen steht der Leerhinweis VOR dem Formular. -->
      <!-- d3-rk-ladefehler-endlos-spinner: gescheitertes Laden steht an der Stelle des Leerzustands (DESIGN 2.6/5.10) —
           vorher kam nur eine Snackbar, danach „noch keine Analysen" samt offenem Formular. -->
      @if (loadError) {
        <app-load-error messageKey="gameAnalysis.loadFailed" (retry)="load()" />
      } @else if (!loading && analyses.length === 0) {
        <mat-card class="empty-card"><mat-card-content class="empty-state">
          <app-gold-icon name="analysis" />
          <p>{{ 'gameAnalysis.empty' | translate }}</p>
        </mat-card-content></mat-card>
      }

      @if (totalPlies > 0) {
        <div class="overall">
          <span>{{ 'gameAnalysis.overall' | translate:{ done: analyzedPlies, total: totalPlies, percent: overallPercent } }}</span>
          <mat-progress-bar mode="determinate" [value]="overallPercent" />
          <span class="muted small">
            @if (rate; as r) {
              {{ 'gameAnalysis.rate' | translate:{ rate: r.perMinute } }}
              @if (r.eta) { · {{ 'gameAnalysis.eta' | translate:{ eta: r.eta } }} }
            }
            @if (engines; as e) {
              @if (rate) { · }
              {{ 'gameAnalysis.engines' | translate:{ count: e.count } }}
              @if (e.nps) { · {{ e.nps }} }
            }
            @if (peak; as p) {
              @if (rate || engines) { · }
              <span class="peak" [title]="'gameAnalysis.peakHint' | translate">{{ 'gameAnalysis.peak' | translate:{ engines: p.engines, nps: p.nps } }}</span>
            }
            @if (openCount > 0) {
              @if (rate || engines || peak) { · }
              {{ 'gameAnalysis.overallOpen' | translate:{ count: openCount } }}
            }
            @if (failedCount > 0) {
              @if (openCount > 0 || rate || engines || peak) { · }
              {{ 'gameAnalysis.overallFailed' | translate:{ count: failedCount } }}
            }
          </span>
        </div>
      }

      @if (showForm) {
      <mat-card class="new-card">
        <mat-card-content>
          <p class="muted intro">{{ 'gameAnalysis.intro' | translate }}</p>
          <mat-form-field appearance="outline" class="full">
            <mat-label>{{ 'gameAnalysis.pgnLabel' | translate }}</mat-label>
            <textarea matInput spellcheck="false" cdkTextareaAutosize cdkAutosizeMinRows="3" cdkAutosizeMaxRows="12"
                      [(ngModel)]="pgn" [disabled]="creating"
                      [placeholder]="'gameAnalysis.pgnPlaceholder' | translate"></textarea>
          </mat-form-field>
          <div class="new-row">
            @if (isAdmin) {
              <mat-form-field appearance="outline" class="depth">
                <mat-label>{{ 'gameAnalysis.depth' | translate }}</mat-label>
                <mat-select [(ngModel)]="depth" [disabled]="creating">
                  @for (d of depthOptions; track d) { <mat-option [value]="d">{{ d }}</mat-option> }
                </mat-select>
              </mat-form-field>
              <span class="muted small hint">{{ 'gameAnalysis.depthHint' | translate }}</span>
            }
            <div class="new-actions">
              @if (analyses.length > 0) {
                <button mat-button class="cancel-btn" [disabled]="creating" (click)="formOpen = false">
                  {{ 'common.cancel' | translate }}
                </button>
              }
              @if (isAdmin) {
                <button mat-stroked-button class="nodes-btn" [disabled]="creating || !pgn.trim()" (click)="openNodesDialog()"
                        [matTooltip]="'gameAnalysis.nodes.buttonHint' | translate">
                  <mat-icon>memory</mat-icon> {{ 'gameAnalysis.nodes.button' | translate }}
                </button>
              }
              <button mat-flat-button color="primary" [disabled]="creating || !pgn.trim()" (click)="create()">
                <mat-icon>play_arrow</mat-icon> {{ 'gameAnalysis.start' | translate }}
              </button>
            </div>
          </div>
          <!-- Gesperrte Knöpfe sagen sichtbar, warum (DESIGN 5.4, v1-rk-analysis-jobs-disabled-no-reason). -->
          @if (!pgn.trim() && !creating) {
            <p class="muted small reason">{{ 'gameAnalysis.pgnFirst' | translate }}</p>
          }
        </mat-card-content>
      </mat-card>
      }

      @if (loading) {
        <app-loading-spinner />
      } @else if (analyses.length > 0) {
        @for (a of analyses; track a.id) {
          <!-- Ganze Karte klickbar (DESIGN 5.2): die Fläche gehört dem Titel-Link; Neu starten und Löschen bleiben eigene Ziele. -->
          <mat-card class="ga rh-tile">
            <mat-card-content>
              <!-- Zwei Teile: links Titel/Status/Tiefe (bricht um), rechts die Knöpfe fest in der ersten Zeile —
                   sonst rutscht am Handy der Papierkorb allein in eine eigene Zeile (v1-rk-analysis-jobs-percent-wrap). -->
              <div class="ga-head">
                <div class="ga-main">
                  <a class="ga-title rh-tile-target" [routerLink]="['/analysis/games', a.id]">{{ title(a) }}</a>
                  <span class="chip" [class]="'st-' + a.status">{{ 'gameAnalysis.status.' + a.status | translate }}</span>
                  @if (a.targetNodes) {
                    <span class="ga-meta muted small">
                      @if (engineName(a.engineId); as en) { {{ en }} · }
                      {{ (a.multiPv === 1 ? 'gameAnalysis.nodesLinesOne' : 'gameAnalysis.nodesLines') | translate:{ nodes: (a.targetNodes | number), lines: a.multiPv } }}
                    </span>
                  } @else {
                    <span class="ga-meta muted small">{{ (a.multiPv === 1 ? 'gameAnalysis.depthLinesOne' : 'gameAnalysis.depthLines') | translate:{ depth: a.targetDepth, lines: a.multiPv } }}</span>
                  }
                </div>
                <div class="ga-actions">
                  <button mat-icon-button [disabled]="restarting === a.id"
                          [attr.aria-label]="'gameAnalysis.restart' | translate"
                          [matTooltip]="'gameAnalysis.restartHint' | translate" (click)="restart(a)">
                    <mat-icon>refresh</mat-icon>
                  </button>
                  <button mat-icon-button
                          [appIconLabel]="'common.delete' | translate" (click)="remove(a)">
                    <mat-icon>delete</mat-icon>
                  </button>
                </div>
              </div>
              <mat-progress-bar mode="determinate" [value]="percent(a)"></mat-progress-bar>
              <div class="ga-foot rh-dots muted small">
                <span>{{ 'gameAnalysis.progress' | translate:{ done: a.analyzedPlies, total: a.plyCount } }}</span>
                @if (formatResult(a.result); as r) { <span>{{ r }}</span> }
                @if (a.lastError) { <span class="err">{{ a.lastError | jobError }}</span> }
              </div>
            </mat-card-content>
          </mat-card>
        }
      }
    </div>
  `,
  styles: [`
    .ga-container { max-width: min(var(--page-max-width), 96vw); margin: 16px auto; padding: 0 12px; }
    .header { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
    .header-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    /* b1-rk-h1-uneinheitlich: Seitentitel in der Material-Größe wie die Geschwister (Analyse, Katalog, Statistik). */
    h1 { margin: 0; }
    .overall { display: flex; flex-direction: column; gap: 4px; margin: 0 0 14px; font-variant-numeric: tabular-nums; }
    .overall mat-progress-bar { border-radius: 3px; }
    /* a1-rk-ga-intro-zeile: Fließtext ≤ ~75 Zeichen je Zeile (DESIGN 4.6 Regel 4). */
    .intro { margin: 0 0 12px; max-width: 75ch; }
    .empty-card { margin: 0 0 12px; }
    .empty-card .empty-state p { margin: 0; }
    .header { margin-bottom: 12px; }
    .new-card { margin-bottom: 16px; }
    .full { width: 100%; }
    .new-row { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
    /* a1-rk-ga-grund-abseits: Knöpfe immer rechts — auch ohne Admin-Tiefenfeld (dort stand „Analyse starten“ links, der
       Grund darunter am anderen Kartenrand). */
    .new-actions { display: flex; flex-wrap: wrap; align-items: center; justify-content: flex-end; gap: 8px 12px; margin-left: auto; }
    /* Grund unter gesperrten Knöpfen: leise, rechtsbündig unter ihnen (am Handy linksbündig). */
    .reason { margin: 6px 0 0; text-align: right; }
    .depth { width: 120px; }
    .hint { flex: 1 1 220px; }
    .nodes-btn { white-space: nowrap; }
    /* Am Handy beide Knöpfe untereinander in voller Breite — nebeneinander reichte der Platz nicht für den ganzen Text. */
    @media (max-width: 599.98px) {
      .new-actions { flex: 1 1 100%; }
      .new-actions > button { flex: 1 1 100%; }
      .reason { text-align: left; }
    }
    .ga { margin-bottom: 10px; }
    /* Kopf ohne Umbruch: der linke Teil schrumpft (min-width: 0) und bricht in sich um, die Knöpfe bleiben
       rechts in der ersten Zeile (flex: none). */
    .ga-head { display: flex; align-items: flex-start; gap: 8px; flex-wrap: nowrap; margin-bottom: 8px; }
    .ga-main { flex: 1 1 auto; min-width: 0; display: flex; align-items: center; flex-wrap: wrap; gap: 4px 10px;
      min-height: 40px; }
    /* a1-rk-ga-meta-umbruch: am Handy steht die Meta als eigene linksbündige Zeile unter Titel + Abzeichen (rechts
       geschoben brach sie mittig unter das Abzeichen); erst ab 600 px rückt sie an den rechten Rand. */
    @media (min-width: 600px) { .ga-meta { margin-left: auto; } }
    @media (max-width: 599.98px) { .ga-meta { flex-basis: 100%; } }
    .ga-actions { flex: none; display: flex; align-items: center; }
    .ga-title { font-weight: 600; text-decoration: none; color: inherit; min-width: 0; overflow-wrap: anywhere; }
    .ga-title:hover { text-decoration: underline; }
    /* Status-Abzeichen wie auf der Schwesterseite Analyse-Aufträge (.status). */
    .chip { font-size: .72rem; font-weight: 700; padding: 1px 8px; border-radius: 999px; text-transform: uppercase;
      background: color-mix(in srgb, currentColor 12%, transparent); }
    .st-running { background: color-mix(in srgb, var(--rh-success) 18%, transparent); color: var(--rh-success); }
    .st-done { background: color-mix(in srgb, var(--rh-info) 15%, transparent); color: var(--rh-info); }
    .st-failed { background: color-mix(in srgb, var(--rh-error) 15%, transparent); color: var(--rh-error); }
    :host-context(html.eink) .chip { border: 1px solid currentColor; }
    .ga-foot { margin-top: 6px; }
    .err { color: var(--rh-error); }
    .muted { color: color-mix(in srgb, var(--rh-ink) 60%, transparent); }
    .small { font-size: .8rem; }
  `],
})
export class GameAnalysesComponent implements OnInit, OnDestroy {
  protected readonly formatResult = formatResult;
  private service = inject(GameAnalysisService);
  private snackbar = inject(SnackbarService);
  private confirm = inject(ConfirmService);
  private translate = inject(TranslateService);
  private cdr = inject(ChangeDetectorRef);
  private locale = inject(LOCALE_ID);
  private dialog = inject(MatDialog);
  private externalEngines = inject(ExternalEngineService);

  analyses: GameAnalysis[] = [];
  loading = true;
  loadError = false;
  creating = false;
  /**
   * Nur Admins waehlen die Tiefe. Fuer alle anderen setzt sie der SERVER — dort rechnet meist
   * die Haus-Engine, und ein Regler waere Selbstbedienung an fremder Rechenzeit (Tiefe 40 kostet
   * grob das Zehnfache von 30). Dasselbe gilt seit 0.463.0 schon fuer den Einwurf auf der
   * Punktepartie-Seite; das Feld hier war die letzte Stelle, an der es noch offenstand.
   */
  readonly isAdmin = inject(AuthService).isAdmin;
  /** Id der Partie, die gerade neu angestossen wird (sperrt ihren Knopf). */
  restarting: number | null = null;
  pgn = '';
  /**
   * Einwurf-Formular aufgeklappt (a1-rk-partie-analysen-vorlauf): mit vorhandenen Analysen ist es zu — die Liste ist
   * die Hauptsache; im Leerzustand steht es immer offen.
   */
  formOpen = false;
  depth = GameAnalysisService.DefaultDepth;
  readonly depthOptions = JOB_DEPTH_OPTIONS;

  /** Anzeigenamen der Engines (Kennung → Name), nur für Knoten-Analysen in der Liste; erst bei Bedarf geladen. */
  private engineNames: Record<string, string> = {};
  private engineNamesRequested = false;

  private poll?: Subscription;

  ngOnInit(): void {
    this.load();
    // 10-s-Takt wie auf der Auftragsseite — und nur, solange etwas offen ist.
    this.poll = interval(10000).subscribe(() => { if (this.hasOpen()) this.load(true); });
  }

  ngOnDestroy(): void { this.poll?.unsubscribe(); }

  get showForm(): boolean {
    return this.formOpen || (!this.loading && !this.loadError && this.analyses.length === 0);
  }

  hasOpen(): boolean {
    return this.analyses.some(a => a.status === 'pending' || a.status === 'running');
  }

  /**
   * Gesamtfortschritt über die Partien, die WIRKLICH in Arbeit sind. Je Partie steht der eigene
   * Balken schon in der Liste; was dort fehlte, ist die Antwort auf „wie lange dauert das noch
   * insgesamt" — bei zwei Dutzend Partien in der Warteschlange scrollt man sonst und rechnet selbst
   * zusammen.
   *
   * <b>Gescheiterte bleiben draussen.</b> Sie kommen nie voran; mitgezählt drücken sie den Balken
   * dauerhaft nach unten und lassen ihn stillstehen, obwohl die Engine arbeitet — genau so gemeldet
   * am 2026-09-10 („beim progress bewegt sich gar nix"), als 13 zurückgestellte Analysen 800 der
   * 1900 Halbzüge stellten. Wie viele es sind, sagt die Zeile darunter; verschwiegen wird nichts.
   */
  private get counted(): GameAnalysis[] { return this.analyses.filter(a => a.status !== 'failed'); }

  get totalPlies(): number { return this.counted.reduce((n, a) => n + a.plyCount, 0); }

  get analyzedPlies(): number { return this.counted.reduce((n, a) => n + a.analyzedPlies, 0); }

  /** Gescheiterte/zurückgestellte Partien — sie stehen nicht im Balken. */
  get failedCount(): number { return this.analyses.filter(a => a.status === 'failed').length; }

  get overallPercent(): number {
    const total = this.totalPlies;
    return total > 0 ? Math.round((100 * this.analyzedPlies) / total) : 0;
  }

  /** Wie viele Partien noch offen sind — die Zahl erklaert einen stehenden Balken. */
  get openCount(): number {
    return this.analyses.filter(a => a.status === 'pending' || a.status === 'running').length;
  }

  /**
   * Tempo und Restdauer — gerechnet vom SERVER, aus den Zeitstempeln der fertigen Stellungen.
   *
   * Der Balken bewegt sich bei tausend Stellungen um Bruchteile eines Prozents je Stellung und
   * sieht deshalb aus, als stuende er; die eigentliche Frage („wie lange noch?") beantwortet erst
   * eine Rate.
   *
   * <p>Frueher zaehlte der Browser selbst mit: eine Probe je Abruf, mindestens eine Minute offene
   * Seite, bevor ueberhaupt etwas dastand — und beim naechsten Seitenaufruf fing er wieder bei null
   * an. Wer abends eine Partie einwirft und morgens nachsieht, bekam also genau dann nichts zu
   * sehen, wenn er es wissen wollte. Die Stellungen tragen ihren Zeitstempel ohnehin; der Server
   * liest ihn und die Antwort steht mit dem ersten Abruf da.</p>
   */
  throughput: AnalysisThroughput | null = null;

  get rate(): { perMinute: string; eta: string | null } | null {
    const t = this.throughput;
    if (!t || t.perMinute <= 0) return null;
    return {
      // Unter einer Stellung je Minute braucht es zwei Nachkommastellen. Mit einer stand dort
      // „0.0 Stellungen/min" NEBEN einer Restdauer von 155 Stunden — die Zahl war richtig
      // (0,03/min), die Anzeige machte daraus einen Widerspruch.
      perMinute: formatDecimal(t.perMinute, t.perMinute >= 10 ? 0 : t.perMinute >= 1 ? 1 : 2, this.translate.currentLang()),
      eta: t.etaMinutes ? formatEta(t.etaMinutes, this.translate) : null,
    };
  }

  /**
   * Wie viele Engines GERADE fuer die eigenen Analysen rechnen und wie schnell zusammen. Erklaert
   * das Tempo: sinkt es, sieht man hier, ob eine Engine fehlt oder alle langsamer sind (tiefere
   * Stellungen). Kommt aus dem Arbeitsspeicher der API — nach einem Neustart steht dort kurz nichts.
   */
  get engines(): { count: number; nps: string | null } | null {
    const t = this.throughput;
    if (!t?.runningEngines) return null;
    return {
      count: t.runningEngines,
      nps: t.nodesPerSecond > 0 ? formatKiloNps(t.nodesPerSecond, this.locale) : null,
    };
  }

  /**
   * Die Spitze der letzten 24 h — der Vergleichswert zu „engines: n · kN/s". Am Schwanz einer Partie
   * rechnet oft nur noch eine Engine (die Pumpe fuettert die naechste Partie erst, wenn Engines frei
   * sind), und „engines: 1 · 1 164 kN/s" allein sah wie ein Ausfall aus. Gezeigt wird die Spitze nur,
   * wenn sie ueber dem Stand von jetzt liegt — sonst STEHT der Stand von jetzt schon da.
   */
  get peak(): { engines: number; nps: string } | null {
    const t = this.throughput;
    if (!t || !(t.maxRunningEngines24h > 0)) return null;
    const above = t.maxRunningEngines24h > t.runningEngines || t.maxNodesPerSecond24h > t.nodesPerSecond;
    if (!above) return null;
    return { engines: t.maxRunningEngines24h, nps: formatKiloNps(t.maxNodesPerSecond24h, this.locale) };
  }

  private loadThroughput(): void {
    this.service.throughput().subscribe({
      next: t => { this.throughput = t; this.cdr.markForCheck(); },
      error: () => { /* Anzeige-Beiwerk: bleibt beim letzten Stand, statt eine Meldung zu werfen */ },
    });
  }

  engineName(id: string | null): string | null { return (id && this.engineNames[id]) || null; }

  /** Namen der Engines holen — nur wenn die Liste eine Knoten-Analyse zeigt und der Nutzer sie anlegen darf. */
  private ensureEngineNames(): void {
    if (this.engineNamesRequested || !this.isAdmin || !this.analyses.some(a => !!a.targetNodes)) return;
    this.engineNamesRequested = true;
    this.externalEngines.listEngines().subscribe({
      next: r => {
        this.engineNames = Object.fromEntries(r.engines.map(e => [e.id, e.name]));
        this.cdr.markForCheck();
      },
      error: () => { /* Beiwerk: ohne Namen steht nur die Knotenzahl da */ },
    });
  }

  percent(a: GameAnalysis): number {
    return a.plyCount > 0 ? Math.round((100 * a.analyzedPlies) / a.plyCount) : 0;
  }

  protected load(silent = false): void {
    if (!silent) this.loading = true;
    this.service.list(true).subscribe({
      next: list => {
        this.analyses = list;
        this.loading = false;
        this.loadError = false;
        this.ensureEngineNames();
        this.loadThroughput();
        this.cdr.markForCheck();
      },
      // Poll-Fehler bleiben still (nächster Durchlauf kommt), der ERSTE Ladefehler nicht: er ersetzt den Leerzustand.
      error: () => {
        this.loading = false;
        if (!silent) this.loadError = true;
        this.cdr.markForCheck();
      },
    });
  }

  /**
   * „Mit lc0 …": Engine und Knoten je Stellung wählen und die Partie von dieser Engine rechnen lassen, auf Wunsch
   * zusätzlich zur Tiefen-Analyse. Zur Wahl stehen die Hintergrund-Engines des Nutzers — nur sie nimmt der Server an.
   */
  openNodesDialog(): void {
    const pgn = this.pgn.trim();
    if (!pgn || this.creating) return;
    this.externalEngines.listEngines().subscribe({
      next: r => {
        const background = new Set(r.backgroundEngineIds ?? []);
        const engines = r.engines.filter(e => background.has(e.id)).map(e => ({ id: e.id, name: e.name }));
        this.engineNames = { ...this.engineNames, ...Object.fromEntries(engines.map(e => [e.id, e.name])) };
        const data: GameAnalysisNodesDialogData = { engines, depth: this.depth, lines: 3 };
        this.dialog.open(GameAnalysisNodesDialogComponent, { data, width: '460px', maxWidth: '94vw' })
          .afterClosed().subscribe((res: GameAnalysisNodesDialogResult | null | undefined) => {
            if (res) this.createWithNodes(pgn, res);
          });
        this.cdr.markForCheck();
      },
      error: () => {
        this.snackbar.warn(this.translate.instant('gameAnalysis.nodes.enginesFailed'));
        this.cdr.markForCheck();
      },
    });
  }

  /**
   * Die Knoten-Analyse anlegen, danach (wenn gewünscht) die Tiefen-Analyse derselben Partie. Scheitert nur die zweite,
   * läuft die erste schon: Formular zu und den Teil-Erfolg melden — ein zweiter Klick legte sie sonst doppelt an (F2-022).
   */
  private createWithNodes(pgn: string, res: GameAnalysisNodesDialogResult): void {
    this.creating = true;
    this.service.create({ pgn, engineId: res.engineId, targetNodes: res.nodes, multiPv: res.multiPv }).subscribe({
      next: first => {
        this.analyses = [first, ...this.analyses];
        this.pgn = '';
        this.formOpen = false;
        if (!res.alsoDepth) { this.finishCreate(); return; }
        this.service.create({ pgn, targetDepth: this.depth }).subscribe({
          next: second => { this.analyses = [second, ...this.analyses]; this.finishCreate(); },
          error: err => {
            this.creating = false;
            this.snackbar.warn(this.translate.instant('gameAnalysis.nodes.depthFailed',
              { reason: apiErrorText(err, this.translate, 'gameAnalysis.startFailed') }));
            this.cdr.markForCheck();
          },
        });
      },
      error: err => {
        this.creating = false;
        this.snackbar.warn(apiErrorText(err, this.translate, 'gameAnalysis.startFailed'));
        this.cdr.markForCheck();
      },
    });
  }

  private finishCreate(): void {
    this.creating = false;
    this.snackbar.success(this.translate.instant('gameAnalysis.started'));
    this.cdr.markForCheck();
  }

  create(): void {
    const pgn = this.pgn.trim();
    if (!pgn || this.creating) return;
    this.creating = true;
    this.service.create({ pgn, targetDepth: this.depth }).subscribe({
      next: created => {
        this.creating = false;
        this.pgn = '';
        this.formOpen = false;
        this.analyses = [created, ...this.analyses];
        this.snackbar.success(this.translate.instant('gameAnalysis.started'));
        this.cdr.markForCheck();
      },
      error: err => {
        this.creating = false;
        // Der Nutzer hat gerade etwas ausgelöst → konkrete Meldung (fehlende Engine, kaputtes PGN), übersetzt (F2-021).
        this.snackbar.warn(apiErrorText(err, this.translate, 'gameAnalysis.startFailed'));
        this.cdr.markForCheck();
      },
    });
  }

  /**
   * Die Partie noch einmal anstossen. Gedacht fuer den Fall, dass die letzten Halbzuege haengen:
   * ein Auftrag klebt an DER Engine, die beim Anlegen die kuerzeste Schlange hatte, und wechselt
   * nie wieder — ist die Maschine danach aus, versucht er es ewig dort und nirgends sonst. Der
   * Server verwirft die alten Auftraege und legt sie neu an; erst dadurch wird die Engine neu
   * gewaehlt. Aufgegebene Stellungen kommen dabei ebenfalls zurueck.
   */
  restart(a: GameAnalysis): void {
    if (this.restarting) return;
    this.restarting = a.id;
    this.service.restart(a.id).subscribe({
      next: updated => {
        this.restarting = null;
        this.analyses = this.analyses.map(x => (x.id === updated.id ? updated : x));
        this.snackbar.success(this.translate.instant('gameAnalysis.restarted'));
        // Nachsehen uebernimmt der laufende 10-s-Takt: hasOpen() ist jetzt wieder wahr.
        this.cdr.markForCheck();
      },
      error: () => {
        this.restarting = null;
        this.snackbar.warn(this.translate.instant('gameAnalysis.restartFailed'));
        this.cdr.markForCheck();
      },
    });
  }

  /**
   * Loeschen fragt vorher nach: der Muelleimer steht direkt neben „Neu anstossen", und der Server
   * nimmt alle gerechneten Stellungen und alle Punktepartie-Laeufe darauf mit — bei einer
   * kuratierten (oeffentlichen) Partie auch die fremder Spieler. Nichts davon ist rueckholbar.
   */
  /** Titel ohne PGN-Platzhalter („? – ?" → „Ohne Titel", v1-rk-analysis-pgn-placeholder-title). */
  title(a: GameAnalysis): string {
    return analysisTitle(a.title, {
      untitled: this.translate.instant('gameAnalysis.untitled'), noName: this.translate.instant('gameAnalysis.noName'),
    });
  }

  remove(a: GameAnalysis): void {
    const key = a.isPublic ? 'gameAnalysis.deleteConfirmPublic' : 'gameAnalysis.deleteConfirm';
    const title = this.title(a);
    this.confirm.ask(key, { title }, { confirm: this.translate.instant('common.delete') }).subscribe(ok => {
      if (!ok) return;
      this.service.delete(a.id).subscribe({
        next: () => {
          this.analyses = this.analyses.filter(x => x.id !== a.id);
          this.cdr.markForCheck();
        },
        error: () => this.snackbar.warn(this.translate.instant('gameAnalysis.deleteFailed')),
      });
    });
  }
}
