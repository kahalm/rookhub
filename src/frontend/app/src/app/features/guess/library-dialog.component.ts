import { CountPipe } from '../../shared/format/count';
import { Component, ChangeDetectionStrategy, ChangeDetectorRef, OnInit, OnDestroy, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { EMPTY, Subject, catchError, debounceTime, switchMap, takeUntil } from 'rxjs';
import { LoadingSpinnerComponent } from '../../shared/loading-spinner/loading-spinner.component';
import { SnackbarService } from '../../core/snackbar.service';
import { personName } from '../master-games/master-games.util';
import { LibraryGame, LibraryQuery, LibrarySemanticHit, LibraryService } from './library.service';

/**
 * „Partie anfordern": der Rohbestand kommentierter Meisterpartien als Nachschlagewerk.
 *
 * <p>Bis hierher konnte nur wählen, wer Datenbankzugang hatte — bei 130 000 Partien war die
 * Auswahl damit der Flaschenhals. Wer die Partie sucht, die er spielen will, findet sie hier
 * selbst und stellt sie in die Warteschlange.</p>
 *
 * <p><b>Gesucht wird am SERVER</b>, anders als im kuratierten Bestand daneben: der ist ein paar
 * Dutzend Zeilen und wird ganz ausgeliefert, dieser hier hat 338 MB Partietext. Getippt wird
 * gedrosselt (`SearchDebounceMs`) — ein Server-Umlauf je Buchstabe wäre bei dieser Menge das
 * Gegenteil von schnell.</p>
 */
@Component({
  changeDetection: ChangeDetectionStrategy.Default,
  selector: 'app-library-dialog',
  standalone: true,
  imports: [CommonModule, FormsModule, MatDialogModule, MatButtonModule, MatIconModule,
    MatFormFieldModule, MatInputModule, MatSelectModule, MatTooltipModule, TranslatePipe,
    LoadingSpinnerComponent, CountPipe],
  template: `
    <h2 mat-dialog-title>{{ 'guess.library.title' | translate }}</h2>

    <mat-dialog-content class="lib">
      <p class="muted small">{{ 'guess.library.intro' | translate }}</p>

      <!-- „Frag die Kommentare" (0.536.0): nur, wenn ein Embedding-Modell da ist UND der Bestand eingebettet ist. -->
      @if (semanticReady) {
        <div class="modes" role="tablist">
          <button mat-stroked-button type="button" role="tab" class="mode" [class.on]="mode === 'names'"
                  [attr.aria-selected]="mode === 'names'" (click)="setMode('names')">
            <mat-icon>search</mat-icon> {{ 'guess.library.modeNames' | translate }}
          </button>
          <button mat-stroked-button type="button" role="tab" class="mode" [class.on]="mode === 'comments'"
                  [attr.aria-selected]="mode === 'comments'" (click)="setMode('comments')">
            <mat-icon>forum</mat-icon> {{ 'guess.library.modeComments' | translate }}
          </button>
        </div>
      }

      @if (mode === 'comments') {
        <mat-form-field appearance="outline" class="ask" subscriptSizing="dynamic">
          <mat-label>{{ 'guess.library.ask' | translate }}</mat-label>
          <mat-icon matPrefix>forum</mat-icon>
          <input matInput [(ngModel)]="ask" (ngModelChange)="asked.next()"
                 [placeholder]="'guess.library.askHint' | translate">
        </mat-form-field>
        @if (asking) {
          <app-loading-spinner />
        } @else if (!ask.trim()) {
          <p class="muted">{{ 'guess.library.askEmpty' | translate }}</p>
        } @else if (hits.length === 0) {
          <p class="muted">{{ 'guess.library.askNone' | translate }}</p>
        } @else {
          @for (h of hits; track h.game.id) {
            <div class="row">
              <div class="who">
                <span class="names">{{ names(h.game) }}</span>
                <span class="muted small meta">{{ meta(h.game) }}</span>
                @for (m of h.matches.slice(0, 1); track m.fromPly) {
                  <span class="snippet small">„{{ m.text }}“</span>
                }
              </div>
              <span class="spacer"></span>
              @if (h.game.inPool || h.game.requested) {
                <button mat-stroked-button (click)="play(h.game)">
                  <mat-icon>play_arrow</mat-icon> {{ 'guess.play' | translate }}
                </button>
              } @else {
                <button mat-flat-button color="primary" [disabled]="busy === h.game.id" (click)="request(h.game)">
                  <mat-icon>hourglass_top</mat-icon> {{ 'guess.library.request' | translate }}
                </button>
              }
            </div>
          }
        }
      } @else {
      <div class="filters">
        <mat-form-field appearance="outline" class="q" subscriptSizing="dynamic">
          <mat-label>{{ 'guess.library.search' | translate }}</mat-label>
          <mat-icon matPrefix>search</mat-icon>
          <input matInput [(ngModel)]="query" (ngModelChange)="typed.next()"
                 [placeholder]="'guess.library.searchHint' | translate">
        </mat-form-field>

        <mat-form-field appearance="outline" class="small-field" subscriptSizing="dynamic">
          <mat-label>{{ 'guess.library.language' | translate }}</mat-label>
          <mat-select [(ngModel)]="language" (selectionChange)="reload(1)">
            <mat-option [value]="''">{{ 'guess.library.anyLanguage' | translate }}</mat-option>
            @for (l of languages; track l) {
              <mat-option [value]="l">{{ 'guess.library.lang.' + l | translate }}</mat-option>
            }
          </mat-select>
        </mat-form-field>

        <mat-form-field appearance="outline" class="small-field" subscriptSizing="dynamic">
          <mat-label>{{ 'guess.library.density' | translate }}</mat-label>
          <mat-select [(ngModel)]="minCommentedPlies" (selectionChange)="reload(1)">
            @for (d of densities; track d) {
              <mat-option [value]="d">
                {{ d === 0 ? ('guess.library.anyDensity' | translate)
                           : ('guess.library.fromPlies' | translate:{ plies: d }) }}
              </mat-option>
            }
          </mat-select>
        </mat-form-field>
      </div>

      @if (!loading && ignored.length && !onlyCommonWords) {
        <p class="muted small ignored">{{ 'masterGames.ignored' | translate:{ words: ignored.join(', ') } }}</p>
      }
      @if (loading) {
        <app-loading-spinner />
      } @else if (onlyCommonWords) {
        <p class="muted empty-state">{{ 'guess.library.onlyCommonWords' | translate:{ words: ignored.join(', ') } }}</p>
      } @else if (items.length === 0) {
        <p class="muted empty-state">{{ (total === 0 && !hasFilter ? 'guess.library.empty' : 'guess.library.none') | translate }}</p>
      } @else {
        <p class="muted small count">{{ (total === 1 ? 'guess.gamesCountOne' : 'guess.library.found') | translate:{ total: (total | count) } }}</p>
        @for (g of items; track g.id) {
          <div class="row">
            <div class="who">
              <span class="names">{{ names(g) }}</span>
              <span class="muted small meta">{{ meta(g) }}</span>
            </div>
            <span class="spacer"></span>
            @if (g.inPool || g.requested) {
              <button mat-stroked-button (click)="play(g)">
                <mat-icon>play_arrow</mat-icon> {{ 'guess.play' | translate }}
              </button>
            } @else {
              <button mat-flat-button color="primary" [disabled]="busy === g.id" (click)="request(g)">
                <mat-icon>hourglass_top</mat-icon> {{ 'guess.library.request' | translate }}
              </button>
            }
          </div>
        }

        @if (pages > 1) {
          <div class="pager">
            <button mat-icon-button [disabled]="page <= 1" (click)="reload(page - 1)"
                    [attr.aria-label]="'common.previous' | translate">
              <mat-icon>chevron_left</mat-icon>
            </button>
            <span class="muted small">{{ 'guess.library.page' | translate:{ page, pages } }}</span>
            <button mat-icon-button [disabled]="page >= pages" (click)="reload(page + 1)"
                    [attr.aria-label]="'common.next' | translate">
              <mat-icon>chevron_right</mat-icon>
            </button>
          </div>
        }
      }
      }
    </mat-dialog-content>

    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>{{ 'common.close' | translate }}</button>
    </mat-dialog-actions>
  `,
  styles: [`
    .filters { display: flex; gap: 10px; flex-wrap: wrap; margin-bottom: 12px; }
    .q { flex: 1 1 260px; }
    .q mat-icon[matPrefix] { margin-right: 8px; opacity: .6; }
    .small-field { flex: 0 1 160px; }
    .count, .ignored { margin: 0 0 6px; }
    .row { display: flex; align-items: center; gap: 10px; padding: 8px 0; flex-wrap: wrap; }
    .row + .row { border-top: 1px solid color-mix(in srgb, currentColor 12%, transparent); }
    .who { display: flex; flex-direction: column; min-width: 0; }
    .names { font-weight: 600; }
    .meta { white-space: normal; }
    .spacer { flex: 1 1 auto; }
    .pager { display: flex; align-items: center; justify-content: center; gap: 12px; margin-top: 10px; }
    .muted { color: var(--mat-sys-on-surface-variant); }
    .small { font-size: .8rem; }
    .modes { display: flex; gap: 8px; margin-bottom: 10px; flex-wrap: wrap; }
    .mode.on { background: color-mix(in srgb, var(--mat-sys-primary) 16%, transparent); font-weight: 600; }
    .ask { width: 100%; margin-bottom: 8px; }
    .ask mat-icon[matPrefix] { margin-right: 8px; opacity: .6; }
    .snippet { margin-top: 4px; font-style: italic; white-space: pre-line;
               display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
  `],
})
export class LibraryDialogComponent implements OnInit, OnDestroy {
  private service = inject(LibraryService);
  private snackbar = inject(SnackbarService);
  private translate = inject(TranslateService);
  private cdr = inject(ChangeDetectorRef);
  private ref = inject(MatDialogRef<LibraryDialogComponent>);

  /** Getippt wird gedrosselt — ein Umlauf je Buchstabe wäre bei 130 000 Zeilen das Gegenteil
   *  von schnell. */
  private static readonly SearchDebounceMs = 350;
  /** Fuenfzig je Seite: die Trefferliste soll etwas hergeben, ohne dass eine Seite zur Wand wird. */
  private static readonly PageSize = 50;
  /** Eine Frage wird am Server eingebettet — etwas länger warten als beim Namen, bis der Satz steht. */
  private static readonly AskDebounceMs = 600;

  readonly typed = new Subject<void>();
  /** „Frag die Kommentare": gedrosselt wie die Namenssuche, die Frage wird am Server eingebettet. */
  readonly asked = new Subject<void>();
  private readonly destroyed = new Subject<void>();
  /** Jede Suche/Frage läuft über switchMap: eine langsame ältere Antwort darf die neuere nicht
   *  überschreiben (Codereview F4-010). `null` bei der Frage = laufende verwerfen (Frage zu kurz). */
  private readonly searches = new Subject<LibraryQuery>();
  private readonly questions = new Subject<string | null>();

  /** Die vollständig gepflegten Sprachen des Bestands; alles Übrige steht unter „egal". */
  readonly languages = ['en', 'de', 'fr', 'es'];
  readonly densities = [0, 10, 20, 30];

  query = '';
  language = '';
  minCommentedPlies = 0;

  items: LibraryGame[] = [];
  /** Wörter der letzten Suche, die nicht gefiltert haben (zu kurz, Stoppwort) — der Server nennt sie. */
  ignored: string[] = [];
  /** Die Eingabe bestand nur aus sehr häufigen Wörtern — es wurde gar nicht gesucht; das sagen statt „nichts gefunden“. */
  onlyCommonWords = false;
  /** „Frag die Kommentare" (0.536.0). */
  mode: 'names' | 'comments' = 'names';
  semanticReady = false;
  ask = '';
  asking = false;
  hits: LibrarySemanticHit[] = [];
  total = 0;
  page = 1;
  loading = true;
  busy: number | null = null;

  get pages(): number { return Math.max(1, Math.ceil(this.total / LibraryDialogComponent.PageSize)); }
  get hasFilter(): boolean { return !!this.query.trim() || !!this.language || this.minCommentedPlies > 0; }

  ngOnInit(): void {
    this.typed.pipe(debounceTime(LibraryDialogComponent.SearchDebounceMs), takeUntil(this.destroyed))
      .subscribe(() => this.reload(1));
    this.asked.pipe(debounceTime(LibraryDialogComponent.AskDebounceMs), takeUntil(this.destroyed))
      .subscribe(() => this.runAsk());
    this.searches.pipe(
      switchMap(query => this.service.search(query).pipe(catchError(() => {
        this.loading = false;
        this.snackbar.warn(this.translate.instant('guess.library.loadFailed'));
        this.cdr.markForCheck();
        return EMPTY;
      }))),
      takeUntil(this.destroyed),
    ).subscribe(p => {
      this.items = p.items;
      this.total = p.total;
      this.ignored = p.ignored ?? [];
      this.onlyCommonWords = !!p.onlyCommonWords;
      this.page = p.page;
      this.loading = false;
      this.cdr.markForCheck();
    });
    this.questions.pipe(
      switchMap(q => q === null ? EMPTY : this.service.semantic(q).pipe(catchError(() => {
        this.asking = false;
        this.snackbar.warn(this.translate.instant('guess.library.loadFailed'));
        this.cdr.markForCheck();
        return EMPTY;
      }))),
      takeUntil(this.destroyed),
    ).subscribe(p => {
      this.hits = p.items;
      this.asking = false;
      this.cdr.markForCheck();
    });
    this.reload(1);
    // Gibt es die Kommentar-Suche? Ohne Frage antwortet der Server nur mit „verfügbar" und der Zahl der Stücke.
    this.service.semantic('').pipe(takeUntil(this.destroyed)).subscribe({
      next: p => { this.semanticReady = p.available && p.indexed > 0; this.cdr.markForCheck(); },
      error: () => { /* still: ohne Modell gibt es den Reiter nicht */ },
    });
  }

  ngOnDestroy(): void {
    this.destroyed.next();
    this.destroyed.complete();
  }

  reload(page: number): void {
    this.loading = true;
    this.page = page;
    this.searches.next({
      q: this.query, language: this.language || undefined,
      minCommentedPlies: this.minCommentedPlies || undefined,
      page, pageSize: LibraryDialogComponent.PageSize,
    });
  }

  setMode(mode: 'names' | 'comments'): void {
    this.mode = mode;
    this.cdr.markForCheck();
  }

  runAsk(): void {
    const q = this.ask.trim();
    if (q.length < 3) {
      this.questions.next(null);
      this.hits = [];
      this.asking = false;
      this.cdr.markForCheck();
      return;
    }
    this.asking = true;
    this.questions.next(q);
  }

  /** „Anderssen – Kieseritzky"; fehlt ein Name, bleibt der andere. */
  names(g: LibraryGame): string {
    const both = [personName(g.white), personName(g.black)].filter(Boolean).join(' – ');
    return both || g.event || this.translate.instant('guess.untitled');
  }

  /** Die Zeile unter den Namen: Turnier, Jahr, Länge, Kommentardichte, Kommentator. */
  meta(g: LibraryGame): string {
    const parts: string[] = [];
    if (g.event) parts.push(g.event);
    if (g.playedOn) parts.push(g.playedOn.slice(0, 4));
    if (g.plyCount) parts.push(this.translate.instant('guess.moves', { moves: Math.ceil(g.plyCount / 2) }));
    if (g.commentedPlies) {
      parts.push(this.translate.instant('guess.library.commented', { plies: g.commentedPlies }));
    }
    const annotator = personName(g.annotator);
    if (annotator) parts.push(annotator);
    return parts.join(' · ');
  }

  request(g: LibraryGame): void {
    if (this.busy) return;
    this.busy = g.id;
    this.service.request(g.id).subscribe({
      next: r => {
        this.busy = null;
        g.requested = true;
        g.gameAnalysisId = r.analysis.id;
        this.snackbar.success(this.translate.instant(
          r.alreadyPlayable ? 'guess.library.alreadyThere' : 'guess.library.queued'));
        this.cdr.markForCheck();
      },
      error: err => {
        this.busy = null;
        const reason = err?.error?.reason;
        this.snackbar.warn(reason
          ? this.translate.instant('guess.upload.reason.' + reason)
          : this.translate.instant('guess.library.requestFailed'));
        this.cdr.markForCheck();
      },
    });
  }

  /** Der Aufrufer bekommt die Analyse-Id und startet die Punktepartie — der Dialog selbst kennt
   *  weder Route noch Sitzung. */
  play(g: LibraryGame): void {
    if (g.gameAnalysisId) this.ref.close(g.gameAnalysisId);
  }
}
