import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { HttpErrorResponse } from '@angular/common/http';
import { DatePipe } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { LoadErrorComponent } from '../../shared/load-error/load-error.component';
import { LoadingSpinnerComponent } from '../../shared/loading-spinner/loading-spinner.component';
import { LatestRequest } from '../../shared/latest-request.util';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { Chess } from 'chess.js';
import { interval } from 'rxjs';
import { BoardArrow, ChessBoardComponent } from '../../shared/pgn-viewer/chess-board.component';
import { PreferencesService } from '../../core/preferences.service';
import { SnackbarService } from '../../core/snackbar.service';
import { ConfirmService } from '../../shared/confirm-dialog/confirm-dialog.component';
import {
  MoveComparison, MoveComparisonCandidate, MoveComparisonReply, MoveComparisonService, MoveComparisonSummary,
  MoveComparisonTest, MoveComparisonWhatIf,
} from './move-comparison.service';
import { IconLabelDirective } from '../../shared/icon-label/icon-label.directive';
import { whiteToMove } from '../../shared/chess/fen-side';
import { numberedLine } from '../../shared/chess/move-number';
import { SanPipe } from '../../shared/chess/san.pipe';
import { localizeSanText } from '../../shared/chess/keyboard-move.util';
import { MaximNoteComponent } from '../../shared/maxims/maxim-note.component';
import { splitMaxim } from '../../shared/maxims/chess-maxims.service';
import { SpokenMovesDirective } from '../../shared/chess/spoken-moves.directive';

/** Was das Brett gerade zeigt: eine Stellung des Vergleichs samt Pfeil für den nächsten Zug. */
interface BoardView { key: string; fen: string; arrows: BoardArrow[]; lastMove?: [string, string]; caption: string; }

/** Ein Zug einer Zusatzlinie: Beschriftung (englische SAN mit Zugnummer) und die Stellung, die ein Klick zeigt. */
interface WhatIfMove { text: string; view: BoardView; }
/** Eine Zusatzlinie: `moves[at]` ist der andere Zug, davor der Weg dorthin, danach die Linie der Engine. */
interface WhatIfRow { key: string; at: number; evalText: string | null; moves: WhatIfMove[]; }
interface WhatIfGroup { kind: MoveComparisonWhatIf['kind']; base: MoveComparisonCandidate; rows: WhatIfRow[]; }

/** So viele Halbzüge zeigt eine Zusatzlinie nach dem anderen Zug. */
const WHAT_IF_PLIES = 6;

const POLL_MS = 3_000;

/**
 * „Züge vergleichen" (0.602.0) — das Ergebnis eines Vergleichs: die Kandidaten nach Stärke, je schwächerem Kandidaten
 * die Begründung und die Tabelle „beste Antworten des Gegners darauf — und was sie gegen den besten Zug taugen". Ein
 * Klick auf einen Zug, eine Antwort oder eine eigene Erwiderung stellt die Stellung aufs Brett. Solange gerechnet
 * wird, fragt die Seite alle drei Sekunden nach; fertig ruht sie.
 */
@Component({
  selector: 'app-move-comparison',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SpokenMovesDirective, IconLabelDirective, DatePipe, RouterLink, MatButtonModule, MatCardModule, MatIconModule, MatProgressBarModule, TranslatePipe, ChessBoardComponent, SanPipe, LoadErrorComponent, LoadingSpinnerComponent, MaximNoteComponent],
  template: `
    <div class="cmp-page">
      <!-- b1-rk-zuege-vergleichen-zwei-knoepfe: „Zum Analysebrett" ist ein Rücklink über dem Titel (Textknopf), nicht ein
           zweiter gleicher Knopf neben „Im Analysebrett öffnen" — so bleibt im Kopf genau eine Aktion. -->
      <!-- Vergleich zu einem Fehler einer Vereinspartie (0.908.0, ?clubGame=): zurück zur Partie statt zum Analysebrett. -->
      @if (clubGame(); as g) {
        <a mat-button [routerLink]="['/club-games', g]" class="back-link"><mat-icon>arrow_back</mat-icon> {{ 'moveCompare.page.backToGame' | translate }}</a>
      } @else if (ownGame(); as g) {
        <a mat-button [routerLink]="['/games', g]" class="back-link"><mat-icon>arrow_back</mat-icon> {{ 'moveCompare.page.backToGame' | translate }}</a>
      } @else {
        <a mat-button routerLink="/analysis" class="back-link"><mat-icon>arrow_back</mat-icon> {{ 'moveCompare.page.back' | translate }}</a>
      }
      <div class="header">
        <h1>{{ 'moveCompare.page.title' | translate }}</h1>
        @if (data(); as d) {
          <span class="head-actions">
            <a mat-stroked-button routerLink="/analysis" [queryParams]="{ fen: boardFen() }">
              <mat-icon>science</mat-icon> {{ 'moveCompare.page.openInBoard' | translate }}
            </a>
          </span>
        }
      </div>

      @if (notFound()) {
        <mat-card><mat-card-content><p>{{ 'moveCompare.page.notFound' | translate }}</p></mat-card-content></mat-card>
      } @else if (loadError() && !data()) {
        <!-- d3-rk-vergleich-leere-seite-balken: gescheitertes Laden (≠ 404) = Meldung + „Erneut versuchen", kein
             Ladebalken für immer. Der Balken bleibt dem laufenden Vergleich vorbehalten (DESIGN 5.10). -->
        <app-load-error (retry)="load()" />
      } @else if (data(); as d) {
        <!-- Statuszeile nur, solange sie etwas sagt — fertig steht allein „Fertig." über dem Brett (b1). -->
        @if (d.status !== 'done') {
          <div class="status" [class.failed]="d.status === 'failed'">
            <span>{{ ('moveCompare.page.status.' + d.status) | translate:{ error: d.error ?? '' } }}</span>
            @if (running()) {
              <span class="muted">· {{ 'moveCompare.page.progress' | translate:{ pending: d.pending, total: d.total } }}</span>
            }
          </div>
        }
        @if (running()) { <mat-progress-bar mode="indeterminate" /> }

        <div class="body">
          <div class="board-col">
            <app-chess-board [fen]="boardFen()" [arrows]="boardArrows()" [lastMove]="view()?.lastMove"
                             [flipped]="!d.whiteToMove" />
            <div class="caption">
              <span>{{ view()?.caption ?? ('moveCompare.page.startPosition' | translate) }}</span>
              @if (view()) {
                <button mat-button type="button" (click)="reset()"><mat-icon>undo</mat-icon> {{ 'moveCompare.page.showStart' | translate }}</button>
              }
            </div>
            <p class="muted small">{{ 'moveCompare.page.clickHint' | translate }}</p>
          </div>

          <div class="detail-col">
            <!-- d3-rk-vergleich-vorzeichen-widerspruch: alle Bewertungen der Seite (Liste, Antworten, Erwiderungen) aus
                 Sicht der Seite am Zug — dieselbe Sicht wie die Begründung; hier einmal gesagt. -->
            <p class="muted small perspective">{{ (d.whiteToMove ? 'moveCompare.page.perspectiveWhite' : 'moveCompare.page.perspectiveBlack') | translate }}</p>
            <mat-card class="cands">
              <mat-card-content>
                @for (c of d.candidates; track c.uci; let i = $index) {
                  <button type="button" class="cand-row" appSpokenMoves [class.active]="view()?.key === 'c:' + c.uci" (click)="showCandidate(c)">
                    <span class="rank">{{ c.state === 'done' && d.bestUci ? i + 1 : '·' }}</span>
                    <span class="san">{{ moveLabel(c.san) }}</span>
                    @if (c.isBest) { <span class="best">{{ 'moveCompare.page.best' | translate }}</span> }
                    <span class="spacer"></span>
                    @if (c.state === 'pending') {
                      <span class="muted small">{{ 'moveCompare.page.calculating' | translate:{ depth: c.depth } }}</span>
                    } @else if (c.state === 'failed') {
                      <span class="muted small">{{ 'moveCompare.page.failed' | translate }}</span>
                    }
                    @if (c.evalText) { <span class="ev" [class.neg]="!c.isBest && isNeg(c.evalText)">{{ c.evalText }}</span> }
                  </button>
                  @if (c.replies.length > 0) {
                    <div class="line muted">{{ lineLabel(afterFen(c.uci), c.replies[0].line) }}</div>
                  }
                }
              </mat-card-content>
            </mat-card>

            @if (best(); as b) {
              @for (w of weaker(); track w.uci) {
                <mat-card class="pair">
                  <mat-card-content>
                    <h3>{{ 'moveCompare.page.whyBetter' | translate:{ best: moveLabel(b.san), weak: moveLabel(w.san) } }}</h3>
                    <div class="evals">
                      <span>{{ moveLabel(b.san) }} <span class="ev">{{ b.evalText }}</span></span>
                      <span>{{ moveLabel(w.san) }} <span class="ev" [class.neg]="isNeg(w.evalText)">{{ w.evalText }}</span></span>
                    </div>
                    @if (w.explanation) {
                      @let ex = splitMaxim(w.explanation);
                      <p class="expl">{{ ex.body }}</p>
                      <!-- Merksatz aus der kuratierten Liste mit (i) → Buchstellen (0.917.0). -->
                      @if (ex.maxim) { <app-maxim-note [text]="ex.maxim" /> }
                    } @else if (d.status === 'explaining' || (d.explanationsAvailable && d.status !== 'done' && d.status !== 'failed')) {
                      <p class="muted small">{{ 'moveCompare.page.explaining' | translate }}</p>
                    } @else if (d.explanationsAvailable && d.status === 'done') {
                      <p class="muted small">{{ 'moveCompare.page.noExplanation' | translate }}</p>
                    }

                    <table class="tests">
                      <thead>
                        <tr>
                          <th>{{ 'moveCompare.page.repliesTo' | translate:{ move: moveLabel(w.san) } }}</th>
                          <th>{{ 'moveCompare.page.against' | translate:{ move: moveLabel(b.san) } }}</th>
                        </tr>
                      </thead>
                      <tbody>
                        @for (r of shownReplies(w); track r.uci) {
                          <tr>
                            <td>
                              <button type="button" class="cell" appSpokenMoves [class.active]="view()?.key === 'r:' + w.uci + ':' + r.uci" (click)="showReply(w, r)">
                                <span class="san">{{ lineLabel(afterFen(w.uci), [r.san]) }}</span>
                                <span class="ev" [class.neg]="isNeg(r.evalText)">{{ r.evalText }}</span>
                              </button>
                            </td>
                            <td>
                              @if (testFor(w, r.uci); as t) {
                                @if (t.state === 'illegal') {
                                  <span class="na">{{ 'moveCompare.page.notPossible' | translate }}</span>
                                } @else if (t.state === 'pending') {
                                  <span class="muted small">{{ 'moveCompare.page.calculating' | translate:{ depth: t.depth } }}</span>
                                } @else if (t.state === 'failed') {
                                  <span class="muted small">{{ 'moveCompare.page.failed' | translate }}</span>
                                } @else {
                                  <button type="button" class="cell" appSpokenMoves [class.active]="view()?.key === 't:' + w.uci + ':' + t.replyUci" (click)="showTest(b, t)">
                                    <span class="ev" [class.neg]="isNeg(t.evalText)">{{ t.evalText }}</span>
                                    @if (t.line.length > 0) {
                                      <span class="muted small">{{ 'moveCompare.page.yourReply' | translate }}</span>
                                      <span class="san">{{ testLine(b, t) }}</span>
                                    }
                                  </button>
                                }
                              } @else {
                                <span class="muted small">{{ 'moveCompare.page.pending' | translate }}</span>
                              }
                            </td>
                          </tr>
                        }
                      </tbody>
                    </table>

                    <!-- Zusatzlinien, die für die Begründung gerechnet wurden (1.224.0); ohne solche kein Abschnitt. -->
                    @if (whatIfs().get(w.uci); as groups) {
                      <button type="button" class="wi-toggle" [attr.aria-expanded]="whatIfOpen().has(w.uci)"
                              [attr.aria-controls]="'what-if-' + w.uci" (click)="toggleWhatIf(w.uci)">
                        <mat-icon>{{ whatIfOpen().has(w.uci) ? 'expand_more' : 'chevron_right' }}</mat-icon>
                        {{ 'moveCompare.page.whatIf' | translate }}
                      </button>
                      <div class="wi" [id]="'what-if-' + w.uci" [hidden]="!whatIfOpen().has(w.uci)">
                        @if (whatIfOpen().has(w.uci)) {
                          @for (g of groups; track g.kind) {
                            <h4>{{ ('moveCompare.page.whatIfKind.' + g.kind) | translate:{ move: moveLabel(g.base.san) } }}</h4>
                            @for (r of g.rows; track r.key) {
                              <div class="wi-row">
                                <span class="wi-line">@for (m of r.moves; track $index) {<button type="button" class="mv" appSpokenMoves
                                  [class.key]="$index === r.at" [class.active]="view()?.key === m.view.key" (click)="showWhatIf(m)">{{ m.text | san:'text' }}</button>{{ ' ' }}}</span>
                                @if (r.evalText) { <span class="ev" [class.neg]="isNeg(r.evalText)">{{ r.evalText }}</span> }
                              </div>
                            }
                          }
                        }
                      </div>
                    }
                  </mat-card-content>
                </mat-card>
              }
            }
          </div>
        </div>
      } @else {
        <app-loading-spinner />
      }

      @if (history().length > 1) {
        <mat-card class="history">
          <mat-card-content>
            <h3>{{ 'moveCompare.page.history' | translate }}</h3>
            @for (h of history(); track h.id) {
              <div class="hist-row" [class.current]="h.id === currentId()">
                <a appSpokenMoves [routerLink]="['/analysis/compare', h.id]">{{ h.moves.join(' · ') | san:'text' }}</a>
                <span class="muted small">{{ h.createdAt | date:'short' }}</span>
                @if (h.bestSan) { <span class="best">{{ h.bestSan | san }}</span> }
                <span class="spacer"></span>
                <button mat-icon-button type="button" (click)="remove(h)" [appIconLabel]="'moveCompare.page.delete' | translate">
                  <mat-icon>delete</mat-icon>
                </button>
              </div>
            }
          </mat-card-content>
        </mat-card>
      }
    </div>
  `,
  styles: [`
    .cmp-page { padding: 1rem; max-width: min(var(--page-max-width, 1240px), 96vw); margin: 0 auto; }
    .header { display: flex; justify-content: space-between; align-items: center; gap: 1rem; flex-wrap: wrap; }
    .header h1 { margin: 0; }
    .back-link { margin-bottom: 4px; }
    .head-actions { display: flex; gap: 8px; flex-wrap: wrap; }
    .status { margin: .5rem 0; display: flex; gap: 6px; flex-wrap: wrap; }
    .status.failed { color: var(--rh-error); }
    .perspective { margin: 0; }
    .muted { color: color-mix(in srgb, var(--rh-ink) 60%, transparent); }
    .small { font-size: .8rem; }
    .body { display: grid; grid-template-columns: minmax(260px, 380px) 1fr; gap: 16px; align-items: start; margin-top: 10px; }
    .board-col app-chess-board { display: block; width: 100%; }
    .caption { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 6px; font-size: .9rem; }
    .detail-col { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
    .cand-row { display: flex; align-items: center; gap: 8px; width: 100%; padding: 6px 8px; border: 0; border-radius: 6px;
      background: transparent; color: inherit; font: inherit; cursor: pointer; text-align: left; }
    .cand-row:hover, .cell:hover { background: color-mix(in srgb, currentColor 6%, transparent); }
    .cand-row.active, .cell.active { background: color-mix(in srgb, var(--mat-sys-primary, #1976d2) 14%, transparent); }
    @media (max-width: 299.98px) { .cand-row { flex-wrap: wrap; } }   /* Handy mit UI-Größe ab 150 % (DESIGN 3.7) */
    .rank { width: 1.4em; text-align: right; font-weight: 600; }
    .san { font-family: 'Roboto Mono', monospace; }
    .line { font-family: 'Roboto Mono', monospace; font-size: .78rem; padding: 0 8px 6px 2.6em; }
    .spacer { flex: 1; }
    .best { font-size: .7rem; font-weight: 700; padding: 1px 8px; border-radius: 999px; background: color-mix(in srgb, var(--rh-success) 18%, transparent); color: var(--rh-success); }
    .ev { font-family: 'Roboto Mono', monospace; font-weight: 600; color: var(--rh-success); }
    .ev.neg { color: var(--rh-error); }
    .pair h3, .history h3 { margin: 0 0 6px; font-size: 1rem; }
    .evals { display: flex; gap: 18px; flex-wrap: wrap; font-size: .9rem; margin-bottom: 6px; }
    .expl { line-height: 1.5; margin: 6px 0 10px; }
    .tests { width: 100%; border-collapse: collapse; font-size: .88rem; }
    .tests th { text-align: left; font-weight: 600; font-size: .78rem; padding: 4px 6px;
      border-bottom: 1px solid color-mix(in srgb, currentColor 15%, transparent); }
    .tests td { padding: 2px 0; vertical-align: top; }
    .cell { display: flex; flex-wrap: wrap; gap: 6px; align-items: baseline; width: 100%; padding: 4px 6px; border: 0; border-radius: 6px;
      background: transparent; color: inherit; font: inherit; cursor: pointer; text-align: left; }
    .na { display: inline-block; padding: 4px 6px; font-weight: 600; color: var(--rh-success); }
    .wi-toggle { display: inline-flex; align-items: center; gap: 2px; min-height: 44px; margin-top: 4px; padding: 0 8px 0 0; border: 0;
      background: none; color: inherit; font: inherit; font-weight: 600; cursor: pointer; }
    .wi h4 { margin: 4px 0 2px; font-size: .78rem; font-weight: 600; }
    .wi-row { display: flex; align-items: baseline; gap: 8px; padding: 4px 6px; font-size: .88rem; }
    .wi-line { flex: 1 1 auto; min-width: 0; line-height: 1.8; font-family: 'Roboto Mono', monospace; }
    .wi .mv { all: unset; cursor: pointer; padding: 2px; border-radius: 3px; color: color-mix(in srgb, var(--rh-ink) 70%, transparent); }
    .wi .mv.key { font-weight: 700; color: inherit; }
    .wi .mv:hover, .wi .mv:focus-visible { background: color-mix(in srgb, currentColor 12%, transparent); }
    .wi .mv:focus-visible { outline: 2px solid currentColor; }
    .wi .mv.active { background: color-mix(in srgb, var(--mat-sys-primary, #1976d2) 14%, transparent); }
    @media (pointer: coarse) { .wi .mv { padding: 8px 4px; } .wi-line { line-height: 2.6; } }
    .history { margin-top: 16px; }
    .hist-row { display: flex; align-items: center; gap: 10px; font-size: .88rem; }
    .hist-row.current a { font-weight: 600; }
    @media (max-width: 768px) { .body { grid-template-columns: 1fr; } .board-col { max-width: 420px; } }
    /* b1-rk-analyse-unterseiten-brett-1920: ab 1200 px wächst das Brett bis 620 px, höchstens bis zur Fensterhöhe
       (vorher 376 px bei 1920 × 1080, die halbe Höhe leer). Seite bleibt in --page-max-width. */
    @media (min-width: 1200px) {
      .body { grid-template-columns: minmax(260px, min(620px, calc(100vh - 260px))) 1fr; }
    }
    /* a1-rk-analyse-unterseiten-ultrawide: Breitbild-Stufe (DESIGN 4.1) — ab 2400 px 1 880-px-Spalte, das Brett wächst
       bis 900 px, höchstens bis zur Fensterhöhe. Darunter unverändert. */
    @media (min-width: 2400px) {
      .cmp-page { max-width: min(var(--page-max-width-wide, 1880px), 96vw); }
      .body { grid-template-columns: minmax(380px, min(900px, calc(100vh - 260px))) 1fr; }
    }
  `],
})
export class MoveComparisonComponent implements OnInit {
  /** Erklärung ohne die Merksatz-Zeile + der Merksatz (0.917.0). */
  readonly splitMaxim = splitMaxim;
  readonly preferences = inject(PreferencesService);
  private readonly api = inject(MoveComparisonService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly translate = inject(TranslateService);
  private readonly snackbar = inject(SnackbarService);
  private readonly confirm = inject(ConfirmService);
  private readonly destroyRef = inject(DestroyRef);

  readonly data = signal<MoveComparison | null>(null);
  readonly notFound = signal(false);
  readonly loadError = signal(false);
  readonly view = signal<BoardView | null>(null);
  readonly history = signal<MoveComparisonSummary[]>([]);
  readonly currentId = signal(0);
  /** Vereinspartie (`?clubGame=`, 0.908.0): der Vergleich gehört zu einem ihrer Fehler — gelesen über die Partie, ohne
   *  „Frühere Vergleiche" (die sind die eigenen). */
  readonly clubGame = signal<number | null>(null);
  /** Eigene Partie (`?ownGame=`, 0.923.0): wie `clubGame`, gelesen über die gespeicherte Partie. */
  readonly ownGame = signal<number | null>(null);
  private loading = false;
  /** Laufende Anfrage — ein Wechsel der Kennung bricht sie ab (F2-023). */
  private readonly loadRequest = new LatestRequest();

  readonly running = computed(() => { const s = this.data()?.status; return !!s && s !== 'done' && s !== 'failed'; });
  readonly best = computed(() => this.data()?.candidates.find(c => c.isBest) ?? null);
  readonly weaker = computed(() => (this.data()?.candidates ?? []).filter(c => !c.isBest && c.state === 'done' && !!this.data()?.bestUci));
  /** Aufgeklappte „Was, wenn …?"-Abschnitte (UCI des schwächeren Kandidaten) — ab Werk alle zu. */
  readonly whatIfOpen = signal<ReadonlySet<string>>(new Set());
  /** Zusatzlinien je schwächerem Kandidaten, samt der Stellung nach jedem Zug; Kandidaten ohne solche fehlen. */
  readonly whatIfs = computed(() => {
    const d = this.data();
    const best = this.best();
    const out = new Map<string, WhatIfGroup[]>();
    if (!d || !best) return out;
    for (const w of this.weaker()) {
      const groups = ([['defence', w], ['bestMoveTry', best]] as const).map(([kind, base]) => ({
        kind, base,
        rows: (w.whatIfs ?? []).filter(x => x.kind === kind).map(x => whatIfRow(d, base, x, w.uci)).filter(r => r !== null),
      })).filter(g => g.rows.length > 0);
      if (groups.length) out.set(w.uci, groups);
    }
    return out;
  });
  readonly boardFen = computed(() => this.view()?.fen ?? this.data()?.fen ?? new Chess().fen());

  /** Ohne Auswahl: je Kandidat ein Pfeil — der beste grün, die übrigen blass, mit der Rangziffer der Liste. */
  readonly boardArrows = computed<BoardArrow[]>(() => {
    const v = this.view();
    if (v) return v.arrows;
    const d = this.data();
    if (!d) return [];
    return d.candidates.map((c, i) => ({
      from: c.uci.slice(0, 2), to: c.uci.slice(2, 4), brush: c.isBest ? 'green' : 'paleBlue',
      ...(c.isBest ? {} : { lineWidth: 10 }),
      ...(c.state === 'done' && d.bestUci ? { label: String(i + 1) } : {}),
    }));
  });

  ngOnInit(): void {
    this.route.paramMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(p => {
      const id = Number(p.get('id'));
      const club = Number(this.route.snapshot?.queryParamMap?.get('clubGame'));
      this.clubGame.set(Number.isInteger(club) && club > 0 ? club : null);
      const own = Number(this.route.snapshot?.queryParamMap?.get('ownGame'));
      this.ownGame.set(Number.isInteger(own) && own > 0 ? own : null);
      // F2-023: eine noch laufende Anfrage gehört zur ALTEN Kennung — abbrechen, sonst zeigte ihre Antwort A unter B.
      this.loadRequest.cancel();
      this.loading = false;
      this.currentId.set(id);
      this.data.set(null);
      this.view.set(null);
      this.whatIfOpen.set(new Set());
      this.notFound.set(false);
      this.loadError.set(false);
      this.load();
      this.loadHistory();
    });
    interval(POLL_MS).pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
      if (this.running()) this.load();
    });
  }

  protected load(): void {
    const id = this.currentId();
    if (!id || this.loading) return;
    this.loading = true;
    const club = this.clubGame();
    const own = this.ownGame();
    this.loadRequest.run((club ? this.api.getClub(club, id) : own ? this.api.getOwn(own, id) : this.api.get(id)).pipe(takeUntilDestroyed(this.destroyRef)), {
      next: d => {
        this.loading = false;
        if (id !== this.currentId()) return;
        this.loadError.set(false);
        const wasRunning = this.running();
        this.data.set(d);
        if (wasRunning && !this.running()) this.loadHistory();
      },
      error: (e: HttpErrorResponse) => {
        this.loading = false;
        if (e.status === 404) this.notFound.set(true);
        else this.loadError.set(true);
      },
    });
  }

  private loadHistory(): void {
    if (this.clubGame() || this.ownGame()) { this.history.set([]); return; }
    this.api.list().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({ next: h => this.history.set(h), error: () => {} });
  }

  // ── Beschriftung ─────────────────────────────────────────────────────────────────────────────

  // Nur Anzeige: Figurenbuchstaben der Oberflächensprache (DESIGN 5.14, v1-rk-san-english-in-de-ui). Pfeile und
  // Züge auf dem Brett (arrowOf/play) bekommen weiter englisches SAN.
  moveLabel(san: string): string {
    const d = this.data();
    return this.localized(d ? numberedLine(d.fen, [san]) : san);
  }

  lineLabel(fen: string | null, sans: readonly string[]): string {
    return this.localized(fen ? numberedLine(fen, sans, 6) : sans.slice(0, 6).join(' '));
  }

  private localized(text: string): string {
    return localizeSanText(text, this.translate.currentLang());
  }

  /** Die eigene Erwiderung auf die Antwort nach dem besten Zug, nummeriert ab der Stellung danach. */
  testLine(best: MoveComparisonCandidate, t: MoveComparisonTest): string {
    const after = play(this.afterFen(best.uci), [t.replySan]);
    return this.lineLabel(after?.fen ?? null, t.line.slice(0, 4));
  }

  /** Schlecht für die Seite am Zug (die Werte kommen aus ihrer Sicht) — rot. Der beste Zug wird nie rot gefärbt. */
  isNeg(ev: string | null | undefined): boolean {
    return !!ev && ev.startsWith('-') || !!ev && ev.startsWith('#-');
  }

  /**
   * Die Zeilen der Tabelle: nur Antworten, zu denen es einen Test gibt — einen, der nach dem besten Zug ein ANDERER Zug wäre,
   * lässt der Server weg (0.908.0, `ReplyTransfers`). Beim Vergleich zu einem Fehler einer Vereinspartie zusätzlich ohne
   * „geht nicht" (Befund Partie 236: dort sagen sie dem Leser nichts).
   */
  shownReplies(w: MoveComparisonCandidate): MoveComparisonReply[] {
    const club = !!this.clubGame() || !!this.ownGame();
    return w.replies.filter(r => {
      const t = this.testFor(w, r.uci);
      return !!t && !(club && t.state === 'illegal');
    });
  }

  testFor(w: MoveComparisonCandidate, replyUci: string): MoveComparisonTest | null {
    return w.tests.find(t => t.replyUci === replyUci) ?? null;
  }

  afterFen(uci: string): string | null {
    const d = this.data();
    return d ? play(d.fen, [uci])?.fen ?? null : null;
  }

  // ── Brett ────────────────────────────────────────────────────────────────────────────────────

  reset(): void { this.view.set(null); }

  /** Stellung nach dem Kandidaten, Pfeil für die beste Antwort des Gegners. */
  showCandidate(c: MoveComparisonCandidate): void {
    const d = this.data();
    const after = d && play(d.fen, [c.uci]);
    if (!d || !after) return;
    const reply = c.replies[0];
    const arrow = reply ? arrowOf(after.fen, reply.san, 'red') : null;
    this.view.set({ key: 'c:' + c.uci, fen: after.fen, lastMove: after.last, arrows: arrow ? [arrow] : [],
      caption: this.moveLabel(c.san) });
  }

  /** Stellung nach dem schwächeren Kandidaten und der Antwort, Pfeil für den nächsten Zug der Linie. */
  showReply(w: MoveComparisonCandidate, r: MoveComparisonReply): void {
    const d = this.data();
    const after = d && play(d.fen, [w.uci, r.san]);
    if (!d || !after) return;
    const next = r.line[1];
    const arrow = next ? arrowOf(after.fen, next, 'green') : null;
    this.view.set({ key: 'r:' + w.uci + ':' + r.uci, fen: after.fen, lastMove: after.last, arrows: arrow ? [arrow] : [],
      caption: this.moveLabel(w.san) + ' ' + this.lineLabel(this.afterFen(w.uci), [r.san]) });
  }

  /** Stellung nach dem besten Zug und derselben Antwort, Pfeil für die eigene Erwiderung. */
  showTest(b: MoveComparisonCandidate, t: MoveComparisonTest): void {
    const d = this.data();
    const after = d && play(d.fen, [b.uci, t.replySan]);
    if (!d || !after) return;
    const next = t.line[0];
    const arrow = next ? arrowOf(after.fen, next, 'green') : null;
    this.view.set({ key: 't:' + (d.candidates.find(c => c.tests.includes(t))?.uci ?? '') + ':' + t.replyUci, fen: after.fen,
      lastMove: after.last, arrows: arrow ? [arrow] : [],
      caption: this.moveLabel(b.san) + ' ' + this.lineLabel(this.afterFen(b.uci), [t.replySan]) });
  }

  toggleWhatIf(uci: string): void {
    const open = new Set(this.whatIfOpen());
    if (!open.delete(uci)) open.add(uci);
    this.whatIfOpen.set(open);
  }

  /** Stellung nach diesem Zug einer Zusatzlinie, Pfeil für den nächsten. */
  showWhatIf(m: WhatIfMove): void {
    this.view.set({ ...m.view, caption: this.localized(m.view.caption) });
  }

  remove(h: MoveComparisonSummary): void {
    this.confirm.ask('moveCompare.page.deleteConfirm').subscribe(ok => {
      if (!ok) return;
      this.api.delete(h.id).subscribe({
        next: () => {
          this.history.set(this.history().filter(x => x.id !== h.id));
          if (h.id === this.currentId()) this.router.navigate(['/analysis']);
        },
        error: () => this.snackbar.warn(this.translate.instant('moveCompare.page.deleteFailed')),
      });
    });
  }
}

/** Züge (UCI oder SAN) ab einer Stellung spielen; `null`, wenn einer nicht geht. */
export function play(fen: string | null, moves: readonly string[]): { fen: string; last?: [string, string] } | null {
  if (!fen) return null;
  let chess: Chess;
  try { chess = new Chess(fen); } catch { return null; }
  let last: [string, string] | undefined;
  for (const m of moves) {
    try {
      const mv = /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(m)
        ? chess.move({ from: m.slice(0, 2), to: m.slice(2, 4), promotion: m[4] })
        : chess.move(m);
      last = [mv.from, mv.to];
    } catch { return null; }
  }
  return { fen: chess.fen(), last };
}

/** Eine Zusatzlinie Zug für Zug; `null`, wenn sie sich bis zum anderen Zug nicht nachspielen lässt. Pfeile wie sonst auf der
 *  Seite: grün für die Seite am Zug der Ausgangsstellung, rot für den Gegner. */
function whatIfRow(d: MoveComparison, base: MoveComparisonCandidate, x: MoveComparisonWhatIf, weakUci: string): WhatIfRow | null {
  const at = x.path.length;
  const sans = [...x.path, x.san, ...x.line.slice(0, WHAT_IF_PLIES)];
  const start = play(d.fen, [base.uci]);
  if (!start) return null;
  const labels = numberedLine(start.fen, sans).split(' ');
  const key = `w:${weakUci}:${x.kind}:${[...x.path, x.san].join(' ')}`;
  const moves: WhatIfMove[] = [];
  let fen = start.fen;
  for (let i = 0; i < sans.length; i++) {
    const after = play(fen, [sans[i]]);
    if (!after) break;
    fen = after.fen;
    const next = sans[i + 1];
    const arrow = next ? arrowOf(fen, next, whiteToMove(fen) === d.whiteToMove ? 'green' : 'red') : null;
    moves.push({ text: labels[i], view: { key: `${key}:${i}`, fen, lastMove: after.last, arrows: arrow ? [arrow] : [],
      caption: numberedLine(d.fen, [base.san, ...sans.slice(0, i + 1)]) } });
  }
  return moves.length > at ? { key, at, evalText: x.evalText, moves } : null;
}

/** Pfeil für einen SAN-Zug in der Stellung (`null`, wenn er dort nicht geht). */
export function arrowOf(fen: string, san: string, brush: string): BoardArrow | null {
  try {
    const mv = new Chess(fen).move(san);
    return { from: mv.from, to: mv.to, brush };
  } catch { return null; }
}
