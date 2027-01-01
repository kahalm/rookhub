import { ChangeDetectionStrategy, Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCardModule } from '@angular/material/card';
import { MatDialog } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { GoldIconComponent } from '../../shared/gold-icon/gold-icon.component';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { Observable, Subject, catchError, map, of, switchMap } from 'rxjs';
import { formatSecondsClock } from '../../shared/clock-format.util';
import { ClampMoreDirective } from '../../shared/clamp-more/clamp-more.directive';
import { HelpHintComponent } from '../../shared/help-hint/help-hint.component';
import { IconLabelDirective } from '../../shared/icon-label/icon-label.directive';
import { mediaSignal } from '../../shared/layout/wide-media';
import { LoadErrorComponent } from '../../shared/load-error/load-error.component';
import { LoadingSpinnerComponent } from '../../shared/loading-spinner/loading-spinner.component';
import { ChessBoardComponent } from '../../shared/pgn-viewer/chess-board.component';
import { SanPipe } from '../../shared/chess/san.pipe';
import { whiteToMove } from '../../shared/chess/fen-side';
import { apiErrorText } from '../../core/api-error';
import { TrainingListState } from './training-list-state';
import { TrainingPositionDialogComponent, TrainingPositionDialogData } from './training-position-dialog.component';
import {
  TRAINING_PARTS, TrainingGame, TrainingLessonListItem, TrainingPart, TrainingSearchHit, TrainingVideosService, trainingGameLabel,
  trainingPartKey,
} from './training-videos.service';

const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
/** Figurenfeld einer FEN (8 Reihen) am Anfang der Eingabe — dann ist es eine Stellungssuche. */
const FEN_BOARD = /^\s*([1-8pnbrqkPNBRQK]{1,8}\/){7}[1-8pnbrqkPNBRQK]{1,8}(\s|$)/;

/** Ist die Eingabe eine FEN (auch nur das Figurenfeld)? */
export function looksLikeFen(q: string): boolean {
  return FEN_BOARD.test(q);
}

/** Für die Anzeige des Bretts eine volle FEN (nur Figurenfeld → Weiß am Zug ergänzt). */
export function displayFen(fen: string): string {
  const t = fen.trim().split(/\s+/);
  return t.length >= 2 ? t.join(' ') : `${t[0]} w - - 0 1`;
}

/** Teil eines Listeneintrags (ältere Antworten ohne Feld: privat). */
export function lessonPart(l: Pick<TrainingLessonListItem, 'part'>): TrainingPart {
  return l.part === 'general' ? 'general' : 'private';
}

/** Gewählter Teil: der aus der Adresse, sonst „privat“ — außer es gibt nur allgemeine Einträge. */
export function pickPart(requested: string | null, lessons: readonly TrainingLessonListItem[]): TrainingPart {
  if (requested === 'private' || requested === 'general') return requested;
  const hasPrivate = lessons.some(l => lessonPart(l) === 'private');
  return !hasPrivate && lessons.length > 0 ? 'general' : 'private';
}

/** Stellungssuche: Treffer mit gleichem Zugrecht zuerst, sonst die Reihenfolge des Servers. */
export function sortPositionHits(hits: readonly TrainingSearchHit[]): TrainingSearchHit[] {
  return [...hits].sort((a, b) => Number(b.sameSide === true) - Number(a.sameSide === true));
}

/** So viele Stunden zuerst; der Rest per „Alle n zeigen“. */
const LESSONS_FIRST = 12;

interface SearchState {
  kind: 'text' | 'position';
  /** Nur Stellungssuche: die gesuchte Stellung (zum Anzeigen als Brett). */
  fen: string | null;
  hits: TrainingSearchHit[];
  truncated: boolean;
  error: string | null;
}

/**
 * `/training-videos` „Trainerstunden“: Stunden als Karten (Datum, Dauer, Zusammenfassung, Partien), getrennt nach
 * „Private Partien“ (eigene Partien) und „Allgemeine Partien“ (Lehrbeispiele/Übungen) per Umschalter (`?part=`), dazu die Suche —
 * Text (MariaDB-Volltext, ≥ 3 Buchstaben) oder Stellung (FEN einfügen, „Brett aufbauen“, `?fen=` vom Analysebrett).
 * Doku: `docs/frontend/trainerstunden.md`.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-training-videos-list',
  standalone: true,
  imports: [GoldIconComponent, DatePipe, RouterLink, MatButtonModule, MatButtonToggleModule, MatCardModule, MatFormFieldModule, MatIconModule, MatInputModule,
    MatProgressBarModule, TranslatePipe, ClampMoreDirective, HelpHintComponent, IconLabelDirective, LoadErrorComponent, LoadingSpinnerComponent, ChessBoardComponent, SanPipe],
  template: `
    <div class="page">
      <div class="header">
        <!-- d13-rk-trainerstunden-liste-vorlauf: Einleitung im ⓘ am Titel; am Handy stehen alle Nebenknöpfe als Symbol
             in der Titel- bzw. Suchzeile (Name dann im aria-label/Tooltip, DESIGN 4.6). -->
        <h1 class="overview-title">{{ 'trainingVideos.title' | translate }}<span class="rh-nowrap">&nbsp;<app-help-hint icon="info_outline" [text]="'trainingVideos.intro' | translate" /></span></h1>
        <div class="header-actions">
          <a mat-stroked-button routerLink="/training-videos/notebook" class="tv-notebook compact"
             [appIconLabel]="narrow() ? ('trainingVideos.notebook.open' | translate) : ''">
            <mat-icon>menu_book</mat-icon><span class="btn-text">{{ 'trainingVideos.notebook.open' | translate }}</span>
          </a>
          <a mat-stroked-button routerLink="/training-videos/questions" class="tv-questions compact"
             [appIconLabel]="narrow() ? ('trainingVideos.questionSet' | translate) : ''">
            <mat-icon>quiz</mat-icon><span class="btn-text">{{ 'trainingVideos.questionSet' | translate }}</span>
          </a>
        </div>
      </div>

      <section class="search" [attr.aria-label]="'trainingVideos.search.title' | translate">
        <form class="search-row" (submit)="$event.preventDefault(); submit()">
          <mat-form-field appearance="outline" class="q-field" subscriptSizing="dynamic">
            <mat-label>{{ 'trainingVideos.search.label' | translate }}</mat-label>
            <input matInput name="q" [value]="query()" (input)="query.set($any($event.target).value)" autocomplete="off" />
            @if (hint(); as h) { <mat-hint>{{ h | translate }}</mat-hint> }
          </mat-form-field>
          <button mat-flat-button color="primary" type="submit" class="tv-search compact"
                  [appIconLabel]="narrow() ? ('common.search' | translate) : ''">
            <mat-icon>search</mat-icon><span class="btn-text">{{ 'common.search' | translate }}</span>
          </button>
          <button mat-stroked-button type="button" class="tv-setup compact" (click)="openSetup()"
                  [appIconLabel]="narrow() ? ('trainingVideos.search.setup' | translate) : ''">
            <mat-icon>grid_on</mat-icon><span class="btn-text">{{ 'trainingVideos.search.setup' | translate }}</span>
          </button>
        </form>

        @if (searching()) { <mat-progress-bar mode="indeterminate" /> }
        @if (search(); as s) {
          <div class="results">
            @if (s.kind === 'position' && s.fen) {
              <div class="searched">
                <div class="mini-board"><app-chess-board fullscreenMode="none" [fen]="boardFen(s.fen)" /></div>
                <div class="searched-meta">
                  <strong>{{ 'trainingVideos.search.position' | translate }}</strong>
                  <span>{{ (whiteMoves(s.fen) ? 'common.whiteToMove' : 'common.blackToMove') | translate }}</span>
                  <button mat-button type="button" class="tv-clear" (click)="clear()">
                    <mat-icon>close</mat-icon>{{ 'common.clear' | translate }}
                  </button>
                </div>
              </div>
            }
            @if (s.error) {
              <p class="error" role="alert">{{ s.error }}</p>
            } @else if (s.hits.length === 0) {
              <p class="muted no-hits">{{ 'trainingVideos.search.none' | translate }}</p>
            } @else {
              <ul class="hits">
                @for (h of s.hits; track $index) {
                  <!-- Ganze Zeile klickbar (DESIGN 5.2): die Fläche gehört „Ansehen“, „Nachspielen ab hier“ bleibt eigenes Ziel. -->
                  <li class="hit rh-tile">
                    <div class="rh-dots hit-meta">
                      <span>{{ h.date | date: 'mediumDate' }}</span>
                      @if (h.startSec != null) { <span class="time">▶ {{ clock(h.startSec) }}</span> }
                      <span class="part">{{ partKey(h.part) | translate }}</span>
                      @if (h.gameLabel) { <span class="game">{{ h.gameLabel }}</span> }
                      @if (h.kind === 'note') { <span class="chip">{{ 'trainingVideos.search.note' | translate }}</span> }
                      @if (s.kind === 'position' && h.sameSide === false) {
                        <span class="chip">{{ 'trainingVideos.search.otherSide' | translate }}</span>
                      }
                    </div>
                    @if (h.move || h.text) {
                      <p class="snippet">@if (h.move) {<strong>{{ h.move | san }}</strong>&ngsp;}{{ h.text | san: 'text' }}</p>
                    }
                    <div class="hit-actions">
                      <a mat-button class="tv-hit-watch rh-tile-target" [routerLink]="['/training-videos', h.lessonId]" [queryParams]="hitParams(h)" [state]="listState()">
                        <mat-icon>play_circle</mat-icon>{{ 'trainingVideos.watch' | translate }}
                      </a>
                      @if (h.kind === 'segment' && h.segmentId != null) {
                        <a mat-button class="tv-hit-drill" [routerLink]="['/training-videos', h.lessonId, 'drill']" [queryParams]="{ seg: h.segmentId }" [state]="listState()">
                          <mat-icon>replay</mat-icon>{{ 'trainingVideos.search.drillFromHere' | translate }}
                        </a>
                      }
                    </div>
                  </li>
                }
              </ul>
              @if (s.truncated) { <p class="muted">{{ 'trainingVideos.search.truncated' | translate: { count: s.hits.length } }}</p> }
            }
          </div>
        }
      </section>

      @if (loading()) {
        <app-loading-spinner />
      } @else if (loadFailed()) {
        <app-load-error (retry)="load()" />
      } @else if (lessons().length === 0) {
        <div class="empty-state">
          <app-gold-icon name="video-lesson" />
          <p>{{ 'trainingVideos.empty' | translate }}</p>
        </div>
      } @else {
        <mat-button-toggle-group class="parts" [value]="part()" (change)="selectPart($event.value)"
                                 [attr.aria-label]="'trainingVideos.part.label' | translate">
          @for (p of parts; track p) {
            <mat-button-toggle [value]="p" [class]="'tv-part-' + p">
              {{ partKey(p) | translate }} ({{ partCount()[p] }})
            </mat-button-toggle>
          }
        </mat-button-toggle-group>
        <p class="part-hint muted">{{ (part() === 'general' ? 'trainingVideos.part.generalHint' : 'trainingVideos.part.privateHint') | translate }}</p>
        @if (shown().length === 0) {
          <p class="empty-state">{{ (part() === 'general' ? 'trainingVideos.part.generalEmpty' : 'trainingVideos.part.privateEmpty') | translate }}</p>
        }
        <div class="lessons">
          @for (l of visible(); track l.id) {
            <!-- Ganze Karte klickbar (DESIGN 5.2): die Fläche gehört „Ansehen“; „Mehr“ und „Nachspielen“ bleiben eigene Ziele. -->
            <mat-card appearance="outlined" class="lesson rh-tile">
              <div class="lesson-head">
                <h2>{{ l.date | date: 'mediumDate' }} <span class="part-label">· {{ partKey(l.part) | translate }}</span></h2>
                <div class="rh-dots meta">
                  @if (l.durationSec) { <span class="duration" [attr.aria-label]="'trainingVideos.duration' | translate: { time: clock(l.durationSec) }">{{ clock(l.durationSec) }}</span> }
                  <span>{{ (l.segmentCount === 1 ? 'trainingVideos.positionsOne' : 'trainingVideos.positions') | translate: { count: l.segmentCount } }}</span>
                  @if (!l.hasVideo) { <span>{{ 'trainingVideos.noVideoShort' | translate }}</span> }
                  @if (l.ownerName) { <span>{{ 'trainingVideos.owner' | translate: { name: l.ownerName } }}</span> }
                </div>
              </div>
              @if (l.summary) {
                <p class="summary" [id]="'tv-sum-' + l.id" [appClampMore]="l.summary | san: 'text'" [clampLines]="3" [clampExpanded]="open().has(l.id)">
                  <span class="clamp-text"></span>
                  <button type="button" class="clamp-more" [attr.aria-controls]="'tv-sum-' + l.id" [attr.aria-expanded]="open().has(l.id)"
                          (click)="toggle(l.id)">{{ (open().has(l.id) ? 'common.showLess' : 'common.showMore') | translate }}</button>
                </p>
              }
              @if (l.games.length) {
                <ul class="games">
                  @for (g of l.games; track g.key) {
                    <li><span class="game-name">{{ label(g) }}</span>&ngsp;<span class="chip kind">{{ kindKey(g) | translate }}</span></li>
                  }
                </ul>
              }
              <div class="actions">
                <a mat-flat-button color="primary" class="tv-watch rh-tile-target" [routerLink]="['/training-videos', l.id]" [state]="listState()">
                  <mat-icon>play_arrow</mat-icon>{{ 'trainingVideos.watch' | translate }}
                </a>
                <a mat-stroked-button class="tv-drill" [routerLink]="['/training-videos', l.id, 'drill']" [state]="listState()">
                  <mat-icon>replay</mat-icon>{{ 'trainingVideos.replay' | translate }}
                </a>
              </div>
            </mat-card>
          }
        </div>
        @if (shown().length > visible().length) {
          <button mat-stroked-button type="button" class="tv-all" (click)="showAll()">{{ 'trainingVideos.notebook.moreOpenings' | translate: { count: shown().length } }}</button>
        }
      }
    </div>
  `,
  styles: [`
    .page { max-width: min(var(--page-max-width), 96vw); margin: 0 auto; padding: 16px; }
    /* Breitbild-Stufe wie die übrigen Kartenraster (DESIGN 4.1). */
    @media (min-width: 2400px) { .page { max-width: min(var(--page-max-width-wide, 1880px), 96vw); } }
    .header { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; }
    .header h1 { margin: 0; }
    .header-actions { display: flex; gap: .5rem; flex-wrap: wrap; }
    .search { margin: 8px 0 24px; }
    .search-row { display: flex; flex-wrap: wrap; gap: 8px; align-items: flex-start; }
    .q-field { flex: 1 1 260px; min-width: 0; }
    .search-row button { min-height: 44px; margin-top: 6px; }
    .results { margin-top: 12px; }
    .searched { display: flex; gap: 12px; align-items: center; margin-bottom: 8px; flex-wrap: wrap; }
    .mini-board { width: 160px; flex: none; }
    .searched-meta { display: flex; flex-direction: column; gap: 4px; align-items: flex-start; }
    .hits { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
    .hit { border: 1px solid var(--mat-sys-outline-variant); border-radius: 8px; padding: 8px 12px 0; min-width: 0; }
    .hit-meta { font-size: .85rem; color: var(--mat-sys-on-surface-variant); }
    .hit-meta .time { font-variant-numeric: tabular-nums; }
    .snippet { margin: 4px 0 0; overflow-wrap: anywhere; }
    .hit-actions { display: flex; flex-wrap: wrap; gap: 4px; }
    .hit-actions a { min-height: 44px; }
    .error { color: var(--rh-error); }
    .muted { color: var(--mat-sys-on-surface-variant); }
    .empty-state { text-align: center; padding: 2rem 1rem; }
    .lessons { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 340px), 1fr)); gap: 16px; }
    .tv-all { display: block; min-height: 44px; margin: 16px auto 0; }
    .lesson { display: flex; flex-direction: column; gap: 8px; padding: 16px; min-width: 0; }
    .lesson-head h2 { margin: 0; font-size: 1.1rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .part-label { font-weight: 400; font-size: .95rem; color: var(--mat-sys-on-surface-variant); }
    .parts { flex-wrap: wrap; max-width: 100%; }
    .parts mat-button-toggle { min-height: 44px; }
    .part-hint { margin: 6px 0 12px; font-size: .9rem; }
    .meta { font-size: .85rem; color: var(--mat-sys-on-surface-variant); font-variant-numeric: tabular-nums; }
    .summary { margin: 0; overflow-wrap: anywhere; }
    .clamp-more { background: none; border: 0; padding: 0 2px; color: var(--rh-accent); cursor: pointer; font: inherit; text-decoration: underline; }
    .games { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; font-size: .9rem; }
    .games li { min-width: 0; overflow-wrap: anywhere; }
    /* Abstand am Namen, nicht an der Art: rutscht sie in die nächste Zeile, steht sie bündig. */
    .games .game-name { margin-inline-end: 4px; }
    .chip { font-size: .72rem; padding: 1px 7px; border-radius: 999px; background: color-mix(in srgb, currentColor 10%, transparent); white-space: nowrap; }
    .actions { display: flex; flex-wrap: wrap; gap: 8px; margin-top: auto; padding-top: 4px; }
    /* Handy: Titel + zwei Symbolknöpfe in einer Zeile, Suchfeld + zwei Symbolknöpfe in der nächsten (erst unter ~270 px
       Breite, also bei großer UI-Größe, brechen die Knöpfe um). Grenze wie das Signal narrow. */
    @media (max-width: 599.98px) {
      .header { gap: 8px; }
      .header h1 { flex: 1 1 10rem; min-width: 0; overflow-wrap: anywhere; }
      .header-actions { flex: none; }
      .q-field { flex: 1 1 8rem; }
      .search { margin-bottom: 12px; }
      .page .compact { width: 44px; min-width: 44px; height: 44px; padding: 0; }
      .page .compact > mat-icon { margin: 0; }
      .compact .btn-text { display: none; }
    }
    /* Niedrige Fenster (Boox 200 % = 480 × 640, DESIGN 4.6): die erste Stunde beginnt unter 40 % der Höhe. */
    @media (max-width: 768px) and (max-height: 720px) { .page { padding-top: 8px; } }
  `],
})
export class TrainingVideosListComponent implements OnInit {
  private readonly svc = inject(TrainingVideosService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly dialog = inject(MatDialog);
  private readonly translate = inject(TranslateService);
  private readonly destroyRef = inject(DestroyRef);

  /** Handy: Nebenknöpfe nur als Symbol — dann trägt `appIconLabel` den Namen. Dieselbe Grenze wie im Stil. */
  readonly narrow = mediaSignal('(max-width: 599.98px)');
  readonly lessons = signal<TrainingLessonListItem[]>([]);
  readonly loading = signal(true);
  readonly loadFailed = signal(false);
  readonly open = signal<ReadonlySet<number>>(new Set());

  /** Teil aus der Adresse (`?part=private|general`), null = Vorgabe (`pickPart`). */
  private readonly requestedPart = signal<string | null>(null);
  readonly parts = TRAINING_PARTS;
  readonly part = computed(() => pickPart(this.requestedPart(), this.lessons()));
  readonly partCount = computed(() => {
    const c: Record<TrainingPart, number> = { private: 0, general: 0 };
    for (const l of this.lessons()) c[lessonPart(l)]++;
    return c;
  });
  readonly shown = computed(() => this.lessons().filter(l => lessonPart(l) === this.part()));
  /** Aus der Adresse (`?all=1`): so zeigt Zurück aus einer Stunde wieder die ganze Liste an derselben Stelle. */
  private readonly all = signal(false);
  /** Geht mit in die Stunde, damit auch ihr Zurück-Pfeil genau hierher führt. */
  readonly listState = signal<TrainingListState>({});
  readonly visible = computed(() => this.all() ? this.shown() : this.shown().slice(0, LESSONS_FIRST));

  readonly query = signal('');
  readonly searching = signal(false);
  readonly search = signal<SearchState | null>(null);
  /** Hinweis unter dem Suchfeld (zu kurz / keine gültige Stellung) — erst nach einem Absenden. */
  readonly hint = signal<string | null>(null);

  /** `null` = keine Suche (bricht auch eine laufende ab). */
  private readonly searches = new Subject<{ kind: 'text' | 'position'; value: string } | null>();
  /** Stellung bzw. Suchwort in der Adresse, wie zuletzt gesehen. */
  private urlFen: string | null = null;
  private urlQ: string | null = null;

  ngOnInit(): void {
    this.load();
    this.searches.pipe(
      switchMap(wanted => {
        if (!wanted) return of(null);
        const { kind, value } = wanted;
        this.searching.set(true);
        const req: Observable<SearchState> = (kind === 'text' ? this.svc.searchText(value) : this.svc.searchPosition(value)).pipe(
          map(r => ({
            kind, fen: kind === 'position' ? value : null,
            hits: kind === 'position' ? sortPositionHits(r.hits ?? []) : (r.hits ?? []),
            truncated: !!r.truncated, error: null,
          })),
          // catchError INNEN: sonst endet der Strom beim ersten Fehler (F5-004)
          catchError(err => of({ kind, fen: kind === 'position' ? value : null, hits: [], truncated: false,
            error: apiErrorText(err, this.translate, 'trainingVideos.search.failed') })),
        );
        return req;
      }),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe(s => { this.searching.set(false); this.search.set(s); });

    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(p => {
      this.listState.set({ trainingList: this.router.url });
      this.requestedPart.set(p.get('part'));
      this.all.set(p.has('all'));
      const fen = p.get('fen'), q = p.get('q'), before = this.urlFen ?? this.urlQ;
      if (fen === this.urlFen && q === this.urlQ) return;   // nur der Teil hat gewechselt
      this.urlFen = fen;
      this.urlQ = q;
      if (fen && looksLikeFen(fen)) {
        this.query.set(fen);
        this.hint.set(null);
        this.searches.next({ kind: 'position', value: fen.trim() });
      } else if (q) {
        this.query.set(q);
        this.hint.set(null);
        this.searches.next({ kind: 'text', value: q });
      } else if (this.query() === before) {
        // Zurück zur Adresse ohne Suche (steht im Feld schon etwas anderes, bleibt es stehen)
        this.query.set('');
        this.searches.next(null);
      }
    });
  }

  load(): void {
    this.loading.set(true);
    this.loadFailed.set(false);
    this.svc.list().subscribe({
      next: list => { this.lessons.set(list ?? []); this.loading.set(false); },
      error: () => { this.loadFailed.set(true); this.loading.set(false); },
    });
  }

  submit(): void {
    const q = this.query().trim();
    if (looksLikeFen(q)) { this.runPosition(q); return; }
    if (!q && this.search()) { this.hint.set(null); this.clear(); return; }
    const letters = q.replace(/[^\p{L}\p{N}]/gu, '');
    if (letters.length < 3) { this.hint.set('trainingVideos.search.tooShort'); return; }
    this.hint.set(null);
    this.runSearch('text', q);
  }

  private runPosition(fen: string): void {
    this.hint.set(null);
    this.runSearch('position', fen);
  }

  /** Suche über die Adresse (`?q=` bzw. `?fen=`), damit Zurück aus einer Stunde und Teilen dieselbe Suche zeigen. */
  private runSearch(kind: 'text' | 'position', value: string): void {
    const key = kind === 'text' ? 'q' : 'fen';
    if (this.route.snapshot.queryParamMap.get(key) === value) { this.searches.next({ kind, value }); return; }
    const queryParams = { q: null, fen: null, [key]: value };
    void this.router.navigate([], { relativeTo: this.route, queryParams, queryParamsHandling: 'merge', replaceUrl: false });
  }

  openSetup(): void {
    const q = this.query().trim();
    const data: TrainingPositionDialogData = { fen: looksLikeFen(q) ? displayFen(q) : START_FEN };
    this.dialog.open<TrainingPositionDialogComponent, TrainingPositionDialogData, string>(TrainingPositionDialogComponent,
      { data, width: '560px', maxWidth: '94vw', autoFocus: false })
      .afterClosed().subscribe(fen => {
        if (!fen) return;
        this.query.set(fen);
        this.runPosition(fen);
      });
  }

  clear(): void {
    this.query.set('');
    this.searches.next(null);
    // Die Adresse nennt sonst eine Suche, die nicht mehr läuft; der Teil bleibt.
    const p = this.route.snapshot.queryParamMap;
    if (!p.has('fen') && !p.has('q')) return;
    void this.router.navigate([], { relativeTo: this.route, queryParams: { fen: null, q: null }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  /** Teil wählen — über die Adresse, damit Zurück aus einer Stunde in derselben Gruppe landet. */
  selectPart(part: TrainingPart): void {
    this.requestedPart.set(part);
    this.all.set(false);
    void this.router.navigate([], { relativeTo: this.route, queryParams: { part, all: null }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  showAll(): void {
    this.all.set(true);
    void this.router.navigate([], { relativeTo: this.route, queryParams: { all: 1 }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  partKey(part: string | null | undefined): string { return trainingPartKey(part); }

  toggle(id: number): void {
    const next = new Set(this.open());
    if (next.has(id)) next.delete(id); else next.add(id);
    this.open.set(next);
  }

  hitParams(h: TrainingSearchHit): Record<string, number> {
    const p: Record<string, number> = {};
    if (h.startSec != null) p['t'] = h.startSec;
    if (h.segmentId != null) p['seg'] = h.segmentId;
    return p;
  }

  clock(sec: number): string { return formatSecondsClock(sec); }
  boardFen(fen: string): string { return displayFen(fen); }
  whiteMoves(fen: string): boolean { return whiteToMove(displayFen(fen)); }
  label(g: TrainingGame): string { return trainingGameLabel(g, this.translate.instant('trainingVideos.unknownPlayer')); }
  kindKey(g: TrainingGame): string {
    return ['own', 'lesson', 'exercise'].includes(g.kind) ? 'trainingVideos.kind.' + g.kind : 'trainingVideos.kind.lesson';
  }
}
