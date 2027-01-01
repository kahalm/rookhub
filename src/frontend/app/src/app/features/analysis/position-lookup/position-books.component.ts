import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { Subject, catchError, debounceTime, of, switchMap } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { PositionBook, PositionBookGame, PositionBooksResult, PositionSearchService, isStartPosition } from './position-search.service';
import { GAMES_DEBOUNCE_MS } from './position-games.component';
import { analysisTitle } from '../analysis-title.util';
import { ebookAuthor } from '../../ebooks/ebook.service';

/**
 * „In welchen Büchern?" am Analysebrett (1.139.0): Bücher der E-Book-Bibliothek, in denen die Stellung als erkanntes
 * Diagramm steht oder (1.142.0) eine Buchpartie durch sie geht — nur Bücher, die der Nutzer sehen darf (der Server filtert
 * nach Gruppenfreigaben). Je Buch die Zahl der Treffer (Pille), darunter „n Diagramme · m Partien“, die ersten
 * Diagramm-Fundstellen und die ersten Partien (Spieler, Jahr) als Sprung in den Leser (`/ebooks/:id?page=…&diagram=…`);
 * kennt eine Partie keine Seite, öffnet der Link das Buch. Server begrenzt (50 Bücher, je Buch 5 Fundstellen und
 * 5 Partien); beim Durchklicken erst nach einer kurzen Pause gefragt.
 */
@Component({
  selector: 'app-position-books',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MatButtonModule, MatIconModule, MatProgressSpinnerModule, TranslatePipe],
  template: `
    <div class="pb">
      <div class="pb-hint">{{ 'positionBooks.hint' | translate }}</div>
      @if (start()) {
        <div class="pb-muted">{{ 'positionBooks.start' | translate }}</div>
      } @else if (loading()) {
        <div class="pb-muted"><mat-spinner diameter="16" /> {{ 'positionBooks.loading' | translate }}</div>
      } @else if (error()) {
        <div class="pb-muted pb-error" role="alert">{{ 'positionBooks.error' | translate }}
          <button mat-button type="button" (click)="reload()">{{ 'positionGames.retry' | translate }}</button></div>
      } @else if (result(); as r) {
        @if (r.gamesIndexPending > 0) {
          <div class="pb-muted pb-pending">{{ 'positionBooks.pending' | translate:{ count: r.gamesIndexPending } }}</div>
        }
        @if (r.books.length === 0) {
          <div class="pb-muted">{{ 'positionBooks.none' | translate }}</div>
        } @else {
          <div class="pb-count">{{ (r.totalBooks === 1 ? 'positionBooks.countOne' : 'positionBooks.count') | translate:{ books: r.totalBooks, diagrams: r.totalDiagrams, games: r.totalGames } }}
            @if (r.books.length < r.totalBooks) { · {{ 'positionBooks.shown' | translate:{ count: r.books.length } }} }</div>
          <ul class="pb-list">
            @for (b of r.books; track b.ebookId) {
              <li>
                <a class="pb-title" [routerLink]="['/ebooks', b.ebookId]" [queryParams]="firstSpot(b)">{{ b.title }}</a>
                <span class="pb-badge" [attr.aria-label]="(b.hits + b.gameHits === 1 ? 'positionBooks.hitsOne' : 'positionBooks.hits') | translate:{ count: b.hits + b.gameHits }">{{ b.hits + b.gameHits }}</span>
                @let author = ebookAuthor(b.author);
                @if (author || b.year) { <span class="pb-author">{{ author }}@if (author && b.year) {, }{{ b.year }}</span> }
                <span class="pb-kinds">
                  @if (b.hits > 0) { {{ (b.hits === 1 ? 'positionBooks.diagramsOne' : 'positionBooks.diagrams') | translate:{ count: b.hits } }} }
                  @if (b.hits > 0 && b.gameHits > 0) { · }
                  @if (b.gameHits > 0) { {{ (b.gameHits === 1 ? 'positionBooks.gamesOne' : 'positionBooks.games') | translate:{ count: b.gameHits } }} }
                </span>
                @if (b.diagrams.length > 0) {
                  <span class="pb-spots">
                    @for (d of b.diagrams; track d.diagramId) {
                      <a [routerLink]="['/ebooks', b.ebookId]" [queryParams]="{ page: d.page, diagram: d.diagramId }">{{ (d.label ? 'positionBooks.spotLabel' : 'positionBooks.spot') | translate:{ page: d.page, label: d.label } }}</a>
                    }
                    @if (b.hits > b.diagrams.length) { <span class="pb-more">{{ 'positionBooks.moreSpots' | translate:{ count: b.hits - b.diagrams.length } }}</span> }
                  </span>
                }
                @if (b.games.length > 0) {
                  <ul class="pb-games">
                    @for (g of b.games; track g.gameId) {
                      <li>
                        <a [routerLink]="['/ebooks', b.ebookId]" [queryParams]="g.page != null ? { page: g.page, diagram: g.diagramId } : null"
                           [attr.title]="g.page == null ? ('positionBooks.gameOpensBook' | translate) : null">{{ players(g) }}</a>
                        @if (g.year) { <span class="pb-meta">{{ g.year }}</span> }
                        @if (g.page != null) { <span class="pb-meta">· {{ 'positionBooks.spot' | translate:{ page: g.page } }}</span> }
                      </li>
                    }
                    @if (b.gameHits > b.games.length) { <li class="pb-more">{{ (b.gameHits - b.games.length === 1 ? 'positionBooks.moreGamesOne' : 'positionBooks.moreGames') | translate:{ count: b.gameHits - b.games.length } }}</li> }
                  </ul>
                }
              </li>
            }
          </ul>
        }
      }
    </div>
  `,
  styles: [`
    :host { display: block; }
    .pb-hint { font-size: .78rem; color: color-mix(in srgb, var(--rh-ink) 60%, transparent); margin-bottom: 6px; }
    .pb-muted { color: color-mix(in srgb, var(--rh-ink) 60%, transparent); display: flex; align-items: center; gap: 8px; font-size: .88rem; }
    .pb-error { color: var(--rh-error); }
    .pb-count { font-size: .82rem; color: color-mix(in srgb, var(--rh-ink) 60%, transparent); margin-bottom: 4px; }
    .pb-list { list-style: none; margin: 0; padding: 0; }
    .pb-list li { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 8px; padding: 5px 0; border-bottom: 1px solid color-mix(in srgb, currentColor 8%, transparent); }
    .pb-title { font-weight: 600; font-size: .9rem; overflow-wrap: anywhere; }
    .pb-badge { font-size: .72rem; background: var(--mat-sys-primary); color: var(--mat-sys-on-primary); border-radius: 10px; padding: 1px 7px; }
    .pb-author { font-size: .78rem; color: color-mix(in srgb, var(--rh-ink) 60%, transparent); }
    .pb-spots { flex-basis: 100%; display: flex; flex-wrap: wrap; gap: 2px 10px; font-size: .8rem; }
    .pb-more { color: color-mix(in srgb, var(--rh-ink) 60%, transparent); }
    .pb-kinds { flex-basis: 100%; font-size: .78rem; color: color-mix(in srgb, var(--rh-ink) 60%, transparent); }
    .pb-pending { margin-bottom: 4px; }
    .pb-list .pb-games { flex-basis: 100%; list-style: none; margin: 0; padding: 0; font-size: .8rem; }
    .pb-list .pb-games li { display: block; padding: 1px 0; border: 0; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .pb-meta { margin-left: 6px; color: color-mix(in srgb, var(--rh-ink) 60%, transparent); font-variant-numeric: tabular-nums; }
  `],
})
export class PositionBooksComponent {
  readonly fen = input('');
  readonly ebookAuthor = ebookAuthor;
  private readonly api = inject(PositionSearchService);
  private readonly translate = inject(TranslateService);

  readonly result = signal<PositionBooksResult | null>(null);
  readonly loading = signal(false);
  readonly error = signal(false);
  readonly start = computed(() => isStartPosition(this.fen()));
  private readonly requests = new Subject<void>();

  constructor() {
    this.requests.pipe(
      debounceTime(GAMES_DEBOUNCE_MS),
      switchMap(() => {
        const fen = this.fen();
        if (!fen || isStartPosition(fen)) return of(null);
        this.loading.set(true);
        return this.api.books(fen).pipe(catchError(() => of(undefined)));
      }),
      takeUntilDestroyed(inject(DestroyRef)),
    ).subscribe(res => {
      this.loading.set(false);
      this.error.set(res === undefined);
      this.result.set(res ?? null);
    });
    effect(() => { this.fen(); this.requests.next(); });
  }

  reload(): void { this.requests.next(); }

  /** Sprungziel des Buchtitels: erstes Diagramm, sonst die erste Partie mit Seite, sonst einfach das Buch. */
  firstSpot(b: PositionBook): { page: number; diagram: number | null } | null {
    const d = b.diagrams[0];
    if (d) return { page: d.page, diagram: d.diagramId };
    for (const g of b.games) if (g.page != null) return { page: g.page, diagram: g.diagramId };
    return null;
  }

  /** „Weiß – Schwarz“; fehlt ein Name, steht „ohne Name“, fehlen beide, „Ohne Titel“ (wie bei den Partie-Analysen). */
  players(g: PositionBookGame): string {
    return analysisTitle(`${g.white || '?'} – ${g.black || '?'}`, {
      untitled: this.translate.instant('gameAnalysis.untitled'), noName: this.translate.instant('gameAnalysis.noName'),
    });
  }
}
