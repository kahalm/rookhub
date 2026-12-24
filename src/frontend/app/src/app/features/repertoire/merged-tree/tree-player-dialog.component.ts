import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialog, MatDialogModule } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { Observable, Subject, catchError, debounceTime, from, map, of, switchMap } from 'rxjs';
import { PrepApiService } from '../../prep/prep-api.service';
import type { PrepHit } from '../../prep/prep.models';
import type { PlayerRole } from './tree-player.util';

export interface PlayerRef { id: number; name: string; }

/** Der schon gewählte Spieler; seine Rolle bestimmt den Hinweis unter der Suche. */
export type CurrentPlayer = PlayerRef & { role: PlayerRole };

/** Gewählter Spieler, „von allen“ oder abgebrochen (`null`). */
export type PlayerChoice = PlayerRef | 'everyone' | null;

const MIN_QUERY = 2;
const SEARCH_DELAY_MS = 250;

export function openTreePlayerDialog(dialog: MatDialog, current: CurrentPlayer | null): Observable<PlayerChoice> {
  return dialog.open<TreePlayerDialogComponent, CurrentPlayer | null, PlayerChoice>(TreePlayerDialogComponent, {
    data: current, width: '560px', maxWidth: '94vw', autoFocus: 'input',
  }).afterClosed().pipe(map(r => r || null));
}

/** „Statistik von …“: einen Spieler des Partiebestands suchen; ohne Eingabe stehen die Gegner früherer Vorbereitungen da. */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-tree-player-dialog',
  standalone: true,
  imports: [MatDialogModule, MatButtonModule, MatFormFieldModule, MatIconModule, MatInputModule, MatProgressBarModule, TranslatePipe],
  template: `
    <h2 mat-dialog-title>{{ 'repertoire.mergedTree.player.title' | translate }}</h2>
    <mat-dialog-content class="rh-scroll-hint">
      <mat-form-field appearance="outline" class="q" subscriptSizing="dynamic">
        <mat-label>{{ 'prep.searchLabel' | translate }}</mat-label>
        <input matInput type="search" autocomplete="off" spellcheck="false" (input)="onInput($any($event.target).value)" />
      </mat-form-field>
      <div class="bar">@if (loading()) { <mat-progress-bar mode="indeterminate" /> }</div>
      @if (failed()) { <p class="err" role="alert">{{ 'prep.searchError' | translate }}</p> }
      @if (hits(); as list) {
        @for (h of list; track h.id) {
          <button mat-stroked-button type="button" class="player" [mat-dialog-close]="{ id: h.id, name: h.name }">
            <span class="name">{{ h.name }}</span><span class="meta">{{ meta(h) }}</span>
          </button>
        } @empty {
          <p role="status">{{ 'prep.noHits' | translate }}</p>
        }
      } @else if (!loading() && !failed() && recent().length > 0) {
        <h3>{{ 'prep.history.title' | translate }}</h3>
        @for (p of recent(); track p.id) {
          <button mat-stroked-button type="button" class="player" [mat-dialog-close]="p"><span class="name">{{ p.name }}</span></button>
        }
      }
      <p class="hint">{{ (current?.role === 'model' ? 'repertoire.mergedTree.player.hintModel' : 'repertoire.mergedTree.player.hint') | translate }}</p>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      @if (current) {
        <button mat-stroked-button type="button" class="everyone" mat-dialog-close="everyone">{{ 'repertoire.mergedTree.player.useEveryone' | translate }}</button>
      }
      <button mat-button mat-dialog-close>{{ 'common.cancel' | translate }}</button>
    </mat-dialog-actions>
  `,
  styles: [`
    .q { width: 100%; margin-top: 4px; }
    .bar { height: 4px; margin: 4px 0; }
    h3 { margin: 0 0 8px; font-size: 1rem; }
    .player { display: flex; width: 100%; height: auto; min-height: 44px; padding-block: 6px; margin-bottom: 8px; }
    .player ::ng-deep .mdc-button__label { display: flex; flex: 1; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 0 12px; }
    .name { min-width: 0; overflow-wrap: anywhere; text-align: start; }
    .meta { font-size: .85rem; color: var(--mat-sys-on-surface-variant); }
    .hint { margin: 0; font-size: .85rem; color: var(--mat-sys-on-surface-variant); }
    .err { color: var(--rh-error); }
  `],
})
export class TreePlayerDialogComponent {
  readonly current = inject<CurrentPlayer | null>(MAT_DIALOG_DATA);
  private readonly api = inject(PrepApiService);
  private readonly translate = inject(TranslateService);

  /** `null` = noch nichts gesucht (oder zu kurz). */
  readonly hits = signal<readonly PrepHit[] | null>(null);
  readonly loading = signal(false);
  readonly failed = signal(false);

  // Frühere Vorbereitungen sind nur eine Abkürzung: scheitert der Abruf, bleibt die Suche.
  private readonly history = toSignal(from(this.api.history()).pipe(catchError(() => of([]))), { initialValue: [] });
  readonly recent = computed((): readonly PlayerRef[] =>
    this.history().flatMap(e => (e.playerId === null ? [] : [{ id: e.playerId, name: e.name }]))
      .filter((p, i, all) => all.findIndex(x => x.id === p.id) === i));

  private readonly queries = new Subject<string>();

  constructor() {
    this.queries.pipe(
      debounceTime(SEARCH_DELAY_MS),
      switchMap(q => {
        this.failed.set(false);
        if (q.length < MIN_QUERY) return of(null);
        this.loading.set(true);
        return from(this.api.search(q)).pipe(catchError(() => { this.failed.set(true); return of(null); }));
      }),
      takeUntilDestroyed(),
    ).subscribe(hits => { this.loading.set(false); this.hits.set(hits); });
  }

  onInput(value: string): void { this.queries.next(value.trim()); }

  meta(h: PrepHit): string {
    const lang = this.translate.currentLang() || 'en';
    const parts = [this.translate.instant('prep.games', { games: h.games.toLocaleString(lang) }) as string];
    if (h.maxElo) parts.push(this.translate.instant('prep.maxElo', { elo: h.maxElo }) as string);
    return parts.join(' · ');
  }
}
