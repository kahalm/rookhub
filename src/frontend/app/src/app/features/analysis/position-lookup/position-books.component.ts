import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { TranslatePipe } from '@ngx-translate/core';
import { Subject, catchError, debounceTime, of, switchMap } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { PositionBooksResult, PositionSearchService, isStartPosition } from './position-search.service';
import { GAMES_DEBOUNCE_MS } from './position-games.component';

/**
 * „In welchen Büchern?" am Analysebrett (1.139.0): Bücher der E-Book-Bibliothek, in denen die Stellung als erkanntes
 * Diagramm steht — nur Bücher, die der Nutzer sehen darf (der Server filtert nach Gruppenfreigaben). Je Buch die Zahl
 * der Diagramme und die ersten Fundstellen als Sprung in den Leser (`/ebooks/:id?page=…&diagram=…`). Server begrenzt
 * (50 Bücher, 5 Fundstellen je Buch); beim Durchklicken erst nach einer kurzen Pause gefragt.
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
        @if (r.books.length === 0) {
          <div class="pb-muted">{{ 'positionBooks.none' | translate }}</div>
        } @else {
          <div class="pb-count">{{ (r.totalBooks === 1 ? 'positionBooks.countOne' : 'positionBooks.count') | translate:{ books: r.totalBooks, diagrams: r.totalDiagrams } }}
            @if (r.books.length < r.totalBooks) { · {{ 'positionBooks.shown' | translate:{ count: r.books.length } }} }</div>
          <ul class="pb-list">
            @for (b of r.books; track b.ebookId) {
              <li>
                <a class="pb-title" [routerLink]="['/ebooks', b.ebookId]" [queryParams]="{ page: b.diagrams[0]?.page, diagram: b.diagrams[0]?.diagramId }">{{ b.title }}</a>
                <span class="pb-badge" [attr.aria-label]="(b.hits === 1 ? 'positionBooks.hitsOne' : 'positionBooks.hits') | translate:{ count: b.hits }">{{ b.hits }}</span>
                @if (b.author || b.year) { <span class="pb-author">{{ b.author }}@if (b.author && b.year) {, }{{ b.year }}</span> }
                <span class="pb-spots">
                  @for (d of b.diagrams; track d.diagramId) {
                    <a [routerLink]="['/ebooks', b.ebookId]" [queryParams]="{ page: d.page, diagram: d.diagramId }">{{ (d.label ? 'positionBooks.spotLabel' : 'positionBooks.spot') | translate:{ page: d.page, label: d.label } }}</a>
                  }
                  @if (b.hits > b.diagrams.length) { <span class="pb-more">{{ 'positionBooks.moreSpots' | translate:{ count: b.hits - b.diagrams.length } }}</span> }
                </span>
              </li>
            }
          </ul>
        }
      }
    </div>
  `,
  styles: [`
    :host { display: block; }
    .pb-hint { font-size: .78rem; color: color-mix(in srgb, currentColor 60%, transparent); margin-bottom: 6px; }
    .pb-muted { color: color-mix(in srgb, currentColor 60%, transparent); display: flex; align-items: center; gap: 8px; font-size: .88rem; }
    .pb-error { color: var(--rh-error); }
    .pb-count { font-size: .82rem; color: color-mix(in srgb, currentColor 60%, transparent); margin-bottom: 4px; }
    .pb-list { list-style: none; margin: 0; padding: 0; }
    .pb-list li { display: flex; flex-wrap: wrap; align-items: baseline; gap: 2px 8px; padding: 5px 0; border-bottom: 1px solid color-mix(in srgb, currentColor 8%, transparent); }
    .pb-title { font-weight: 600; font-size: .9rem; overflow-wrap: anywhere; }
    .pb-badge { font-size: .72rem; background: var(--mat-sys-primary); color: var(--mat-sys-on-primary); border-radius: 10px; padding: 1px 7px; }
    .pb-author { font-size: .78rem; color: color-mix(in srgb, currentColor 60%, transparent); }
    .pb-spots { flex-basis: 100%; display: flex; flex-wrap: wrap; gap: 2px 10px; font-size: .8rem; }
    .pb-more { color: color-mix(in srgb, currentColor 60%, transparent); }
  `],
})
export class PositionBooksComponent {
  readonly fen = input('');
  private readonly api = inject(PositionSearchService);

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
}
