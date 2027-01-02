import { Component, EventEmitter, Input, OnChanges, OnDestroy, OnInit, Output, computed, inject, input, signal, ChangeDetectionStrategy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { Subscription } from 'rxjs';
import { ParsedGame } from '../../shared/pgn-viewer/pgn-parser';
import { HelpHintComponent } from '../../shared/help-hint/help-hint.component';
import { IconLabelDirective } from '../../shared/icon-label/icon-label.directive';
import { TrainColor, chapterColorsOf } from '../../shared/repertoire/repertoire-color.util';
import {
  ExplorerAnalysisResult, ExplorerSettings, ExplorerSources, RepertoireExplorerService, RepertoireHole, formatPath, holeMoveLabel,
  fitToLocal, formatPercent, positionAfterHole, readExplorerSettings, saveExplorerSettings,
} from './repertoire-explorer.service';
import { explorerSummary } from './explorer-rating-range';
import { openExplorerSettingsDialog } from './explorer-settings-dialog.component';
import type { RepertoireScope } from '../../core/repertoire.service';
import { SanPipe } from '../../shared/chess/san.pipe';
import { formatCount } from '../../shared/format/count';
import { SpokenMovesDirective } from '../../shared/chess/spoken-moves.directive';

/** Was das Brett zeigen soll, wenn ein Loch angewählt ist: die Stellung NACH dem fehlenden Zug. */
export interface HoleBoardView {
  fen: string;
  lastMove: [string, string];
  /** Züge ab der Grundstellung bis VOR den fehlenden; fehlt bei einer Linie mit eigener Startstellung. */
  path?: readonly string[];
}

/**
 * Lochfinder: welche häufigen Gegnerzüge beantwortet das Repertoire nicht? Oben Farbe, Suche und die geltende
 * Explorer-Auswahl als eine Zeile (Quelle, Datenbank, Elo, Bedenkzeit, Schwelle — ändern im ⚙-Dialog,
 * `explorer-settings-dialog.component.ts`), darunter die Löcher nach Häufigkeit. Ein Klick
 * zeigt die Stellung nach dem fehlenden Zug auf dem Brett der Detailseite.
 *
 * <p>Zustand in Signalen: die Antworten kommen über HttpClient (fetch), und eine Feldzuweisung
 * im Abonnenten löst dort keine Aenderungserkennung aus (siehe Turnierkalender).</p>
 */
@Component({
  selector: 'app-repertoire-holes',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    SpokenMovesDirective, CommonModule, FormsModule, RouterLink, MatButtonModule, MatButtonToggleModule, MatIconModule,
    MatProgressBarModule, MatTooltipModule, TranslatePipe, SanPipe, HelpHintComponent, IconLabelDirective,
  ],
  template: `
    <div class="holes">
      <div class="settings">
        <!-- Lochfinder-Einstellungen (1.061.0): Quelle, Datenbank, Elo von–bis, Tempo und Grenzwert stehen im ⚙-Dialog;
             hier nur Farbe, Suche und EINE Zeile mit der geltenden Auswahl, damit man ohne Öffnen sieht, womit gerechnet
             wird. d3-rk-holes-kapitel-mit-schwarz-label: die Seite einfarbiger Repertoires als leiser Chip. -->
        <div class="row">
          @if (colorsPresent().length > 1) {
            <mat-button-toggle-group [value]="color()" (change)="setColor($event.value)" hideSingleSelectionIndicator="true"
                                     [attr.aria-label]="'repertoire.holes.color' | translate">
              <mat-button-toggle value="w">{{ 'repertoire.holes.white' | translate }}</mat-button-toggle>
              <mat-button-toggle value="b">{{ 'repertoire.holes.black' | translate }}</mat-button-toggle>
            </mat-button-toggle-group>
          } @else {
            <span class="side-chip">{{ (color() === 'w' ? 'repertoire.holes.asWhite' : 'repertoire.holes.asBlack') | translate }}</span>
          }
          <span class="spacer"></span>
          @if (running()) {
            <button mat-stroked-button type="button" (click)="cancel()">
              <mat-icon>stop</mat-icon> {{ 'common.cancel' | translate }}
            </button>
          } @else {
            <button mat-flat-button color="primary" type="button" class="search" (click)="start()" [disabled]="!canStart()">
              <mat-icon>travel_explore</mat-icon> {{ 'repertoire.holes.search' | translate }}
            </button>
          }
        </div>
        <div class="row summary-row">
          <span class="summary" data-testid="holes-summary">
            @for (part of summary(); track $index) {
              @if (!$first) { <span class="sep" aria-hidden="true"> · </span> }
              <span class="part">@for (it of part; track $index) {@if (!$first) {, }{{ it.key | translate: it.params }}}</span>
            }
          </span>
          <app-help-hint [text]="'repertoire.holes.help' | translate" />
          <button mat-icon-button type="button" class="settings-btn" (click)="openSettings()"
                  [appIconLabel]="'repertoire.holes.settings.title' | translate">
            <mat-icon>settings</mat-icon>
          </button>
        </div>
      </div>

      @if (result(); as r) {
        @if (running() || !r.complete) {
          <div class="progress">
            <mat-progress-bar mode="determinate" [value]="progressPercent()" />
            <span>{{ 'repertoire.holes.progress' | translate: { done: r.positionsAnalyzed, open: r.positionsPending } }}</span>
          </div>
        }
        @if (r.rateLimited && running()) {
          <p class="note">{{ 'repertoire.holes.rateLimited' | translate: { seconds: r.retryAfterSeconds ?? 60 } }}</p>
        }
        @if (r.tokenMissing) {
          <p class="note warn">{{ 'repertoire.holes.tokenMissing' | translate }}
            <a routerLink="/profile">{{ 'repertoire.holes.toProfile' | translate }}</a></p>
        }
        @if (r.tokenInvalid) {
          <p class="note warn">{{ 'repertoire.holes.tokenInvalid' | translate }}
            <a routerLink="/profile">{{ 'repertoire.holes.toProfile' | translate }}</a></p>
        }
        @if (r.fetchFailed) {
          <p class="note warn">{{ 'repertoire.holes.fetchFailed' | translate }}</p>
        }
        @if (!running() && !r.complete && !r.tokenMissing && !r.tokenInvalid && !r.fetchFailed) {
          <p class="note">{{ 'repertoire.holes.incomplete' | translate }}</p>
        }

        <div class="list-head">
          @if (scope() && r.repertoires === 0) {
            {{ 'repertoire.mergedHoles.noLines' | translate }}
          } @else if (r.holes.length) {
            {{ (r.holes.length === 1 ? 'repertoire.holes.countOne' : 'repertoire.holes.count') | translate: { count: r.holes.length } }}
          } @else if (r.complete) {
            {{ 'repertoire.holes.none' | translate }}
          }
        </div>
        <div class="list">
          @for (h of r.holes; track keyOf(h)) {
            <button type="button" class="hole" appSpokenMoves [class.sel]="selectedKey() === keyOf(h)" (click)="select(h)">
              <div class="hole-main">
                <span class="move">{{ label(h) | san:'text' }}</span>
                <span class="share" [matTooltip]="'repertoire.holes.shareTip' | translate">{{ pct(h.share) }}</span>
                <span class="freq" [matTooltip]="'repertoire.holes.frequencyTip' | translate">
                  {{ 'repertoire.holes.frequency' | translate: { value: pct(h.frequency) } }}
                </span>
              </div>
              <div class="hole-path">{{ (path(h) | san:'text') || ('repertoire.holes.startPosition' | translate) }}</div>
              <div class="hole-meta">
                @if (h.opening) { <span>{{ h.eco }} {{ h.opening }}</span> · }
                <span>{{ (h.games === 1 ? 'repertoire.holes.gamesOne' : 'repertoire.holes.games') | translate: { count: num(h.games) } }}</span>
              </div>
            </button>
          }
        </div>
      } @else if (!running()) {
        <!-- b1-rk-holes-intro-lokal: ein Satz passend zur Auswahl (lokal kein Lichess-Limit, Meister ohne Elo/Tempo);
             das Abfrage-Limit von lichess.org steht hinter dem ⓘ. -->
        <p class="intro">{{ introKey() | translate }}</p>
        @if (!scope()) {
          <p class="intro"><a class="all-link" [routerLink]="['/repertoires/holes']" [queryParams]="{ color: color() }">{{ 'repertoire.mergedHoles.all' | translate }}</a></p>
        }
      }
    </div>
  `,
  styles: [`
    :host { display: block; height: 100%; }
    .holes { display: flex; flex-direction: column; height: 100%; min-height: 0; }
    .settings { padding: 8px; display: flex; flex-direction: column; gap: 6px;
      border-bottom: 1px solid color-mix(in srgb, currentColor 15%, transparent); }
    .row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
    .side-chip { font-size: .72rem; font-weight: 500; padding: 1px 7px; border-radius: 999px;
      background: color-mix(in srgb, currentColor 10%, transparent); }
    .spacer { flex: 1; }
    .summary-row { flex-wrap: nowrap; gap: 2px; }
    .summary { flex: 1 1 auto; min-width: 0; font-size: 12px; line-height: 1.4;
      color: color-mix(in srgb, var(--rh-ink) 75%, transparent); }
    .summary .part { white-space: nowrap; }
    .progress { padding: 6px 8px; font-size: 12px; display: flex; flex-direction: column; gap: 4px; }
    .note { margin: 4px 8px; font-size: 12px; color: color-mix(in srgb, var(--rh-ink) 70%, transparent); }
    .note.warn { color: var(--mat-sys-error, #b00020); }
    .intro { margin: 12px 8px; font-size: 13px; color: color-mix(in srgb, var(--rh-ink) 70%, transparent); }
    .all-link { color: var(--mat-sys-primary); }
    .list-head { padding: 4px 8px; font-size: 12px; font-weight: 500; }
    .list { flex: 1; overflow-y: auto; min-height: 0; }
    .hole { display: block; width: 100%; text-align: left; font: inherit; color: inherit; cursor: pointer;
      background: transparent; border: 0; border-bottom: 1px solid color-mix(in srgb, currentColor 10%, transparent);
      padding: 6px 8px; }
    .hole:hover { background: color-mix(in srgb, currentColor 6%, transparent); }
    .hole.sel { background: color-mix(in srgb, var(--mat-sys-primary) 14%, transparent); }
    .hole-main { display: flex; align-items: baseline; gap: 8px; }
    .move { font-weight: 600; font-family: 'Roboto Mono', monospace; }
    .share { font-size: 13px; }
    .freq { font-size: 12px; margin-left: auto; color: color-mix(in srgb, var(--rh-ink) 65%, transparent); }
    .hole-path { font-family: 'Roboto Mono', monospace; font-size: 12px; white-space: nowrap; overflow: hidden;
      text-overflow: ellipsis; color: color-mix(in srgb, var(--rh-ink) 75%, transparent); }
    .hole-meta { font-size: 11px; color: color-mix(in srgb, var(--rh-ink) 60%, transparent); }
  `],
})
export class RepertoireHolesComponent implements OnInit, OnChanges, OnDestroy {
  /** Eines von beiden: ein Repertoire samt `games`, oder die Auswahl des Gesamtbaums. */
  @Input() repertoireId = 0;
  readonly scope = input<RepertoireScope | null>(null);
  /** Linien des Repertoires ohne Info-Linien — daraus die Farbe je Kapitel (wie im Trainer). */
  @Input() games: ParsedGame[] = [];
  /** Andere Farbe gewählt, nur mit `scope`. */
  @Output() scopeColor = new EventEmitter<TrainColor>();
  @Output() holeSelected = new EventEmitter<HoleBoardView | null>();
  /** true, sobald eine Suche läuft oder ein Ergebnis steht; false nach dem Verwerfen (a1-rk-holes-karte-leer-hoch:
   *  vorher ist die Karte nur so hoch wie Auswahl + Suchknopf, danach braucht die Trefferliste die feste Höhe). */
  @Output() searchActive = new EventEmitter<boolean>();

  readonly settings = signal<ExplorerSettings>(readExplorerSettings());
  /** Angebotene Quellen; null = noch nicht bekannt (dann gibt es keinen Umschalter). */
  readonly sources = signal<ExplorerSources | null>(null);
  /** Erklärsatz vor der ersten Suche — nennt nur, was es bei der gewählten Quelle/Datenbank wirklich gibt. */
  readonly introKey = computed(() => {
    const s = this.settings();
    if (s.database === 'masters') return 'repertoire.holes.introMasters';
    return s.source === 'local' ? 'repertoire.holes.introLocal' : 'repertoire.holes.intro';
  });

  /** Die geltende Auswahl als kurze Zeile über der Liste. */
  readonly summary = computed(() => explorerSummary(this.settings(), this.sources()));
  readonly color = signal<TrainColor>('b');
  readonly colorsPresent = signal<TrainColor[]>([]);
  readonly running = signal(false);
  readonly result = signal<ExplorerAnalysisResult | null>(null);
  /** Angewähltes Loch als Schlüssel — jede Runde liefert neue Objekte für dieselben Löcher. */
  readonly selectedKey = signal<string | null>(null);

  readonly canStart = computed(() => {
    const s = this.settings();
    return this.colorsPresent().length > 0
      && (s.database === 'masters' || (s.ratings.length > 0 && s.speeds.length > 0));
  });

  readonly progressPercent = computed(() => {
    const r = this.result();
    if (!r) return 0;
    const all = r.positionsAnalyzed + r.positionsPending;
    return all === 0 ? 100 : Math.round(100 * r.positionsAnalyzed / all);
  });

  private chapterColors = new Map<string, TrainColor>();
  private sub: Subscription | null = null;

  private readonly dialog = inject(MatDialog);
  private readonly translate = inject(TranslateService, { optional: true });

  /** Zahl in der App-Sprache gruppiert (DESIGN 5.13). */
  num(n: number): string { return formatCount(n, this.translate?.currentLang()); }


  constructor(private explorer: RepertoireExplorerService) {}

  ngOnChanges(): void {
    if (this.scope()) {
      this.colorsPresent.set(['w', 'b']);
      this.color.set(this.scope()!.color);
      return;
    }
    this.chapterColors = chapterColorsOf(this.repertoireId, this.games);
    const count = { w: 0, b: 0 };
    for (const g of this.games) count[this.chapterColors.get((g.headers['Black'] || '').trim()) ?? 'w']++;
    const present = (['w', 'b'] as TrainColor[]).filter(c => count[c] > 0);
    this.colorsPresent.set(present);
    if (present.length === 1) this.color.set(present[0]);
    else if (present.length === 2 && !this.result()) this.color.set(count.b > count.w ? 'b' : 'w');
  }

  ngOnInit(): void {
    this.explorer.sources().subscribe(src => {
      this.sources.set(src);
      // „Lokal" (gemerkt oder Vorgabe), aber hier nicht eingerichtet → online. NICHT speichern: auf
      // einem Server MIT lokalem Explorer soll wieder die eigentliche Wahl gelten.
      if (this.settings().source === 'local') {
        if (src.local) this.settings.set(fitToLocal(this.settings(), src));
        else this.settings.set({ ...this.settings(), source: 'online' });
      }
    });
  }

  ngOnDestroy(): void { this.cancel(); }

  setColor(c: TrainColor): void {
    if (c === this.color()) return;
    this.color.set(c);
    this.clearResult();
    if (this.scope()) this.scopeColor.emit(c);
  }

  /** ⚙: Einstellungen im Dialog ändern; übernommen → gespeichert, und eine schon laufende/stehende Suche beginnt neu. */
  openSettings(): void {
    openExplorerSettingsDialog(this.dialog, { settings: this.settings(), sources: this.sources() })
      .subscribe(next => { if (next) this.applySettings(next); });
  }

  /** Neue Auswahl übernehmen (gemerkt je Gerät). Nichts geändert → nichts tun; gab es schon eine Suche, läuft sie neu. */
  applySettings(next: ExplorerSettings): void {
    if (JSON.stringify(next) === JSON.stringify(this.settings())) return;
    const hadSearch = this.running() || this.result() !== null;
    this.settings.set(next);
    saveExplorerSettings(next);
    if (hadSearch) this.start();
  }

  start(): void {
    this.cancel();
    const s = this.settings();
    this.result.set(null);
    this.select(null);
    this.running.set(true);
    this.searchActive.emit(true);
    this.sub = this.explorer.run(this.scope() ?? this.repertoireId, {
      color: this.color(),
      chapterColors: Object.fromEntries(this.chapterColors),
      source: s.source,
      database: s.database,
      ratings: s.ratings,
      speeds: s.speeds,
      thresholdPercent: s.thresholdPercent,
      includeHoles: true,
      includeLineFrequencies: false,
    }).subscribe({
      next: r => this.result.set(r),
      error: () => {
        this.running.set(false);
        this.result.update(r => ({ ...(r ?? EMPTY_RESULT), fetchFailed: true }));
      },
      complete: () => this.running.set(false),
    });
  }

  cancel(): void {
    this.sub?.unsubscribe();
    this.sub = null;
    this.running.set(false);
  }

  select(h: RepertoireHole | null): void {
    this.selectedKey.set(h ? this.keyOf(h) : null);
    const view = h && positionAfterHole(h);
    this.holeSelected.emit(view ? { ...view, ...(h.startFen === null && { path: h.path }) } : null);
  }

  keyOf(h: RepertoireHole): string { return h.fen + '|' + h.uci; }

  label(h: RepertoireHole): string { return holeMoveLabel(h); }

  path(h: RepertoireHole): string { return formatPath(h.startFen, h.path); }

  pct(x: number): string { return formatPercent(x); }

  private clearResult(): void {
    this.cancel();
    this.result.set(null);
    this.select(null);
    this.searchActive.emit(false);
  }
}

const EMPTY_RESULT: ExplorerAnalysisResult = {
  complete: false, positionsAnalyzed: 0, positionsPending: 0, rateLimited: false, retryAfterSeconds: null,
  tokenMissing: false, tokenInvalid: false, fetchFailed: false, holes: [], lineFrequencies: null,
};
