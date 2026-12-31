import { ChangeDetectionStrategy, Component, ElementRef, afterNextRender, inject, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { LoadErrorComponent } from '../../../shared/load-error/load-error.component';
import { cardDate, cardLang } from '../../../shared/player-card/card-lang';
import type { TreeGame } from '../../prep/prep.models';
import { GAMES_PAGE, TreePlayerGamesService } from './tree-player-games.service';

/** Partien des gewählten Spielers zur Stellung, an der Stelle der Zugliste. */
@Component({
  selector: 'app-tree-player-games',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatIconModule, TranslatePipe, LoadErrorComponent],
  template: `
    <div class="head">
      <button mat-button type="button" class="to-moves" (click)="svc.closeList()">
        <mat-icon>arrow_back</mat-icon>{{ 'repertoire.mergedTree.player.games.toMoves' | translate }}
      </button>
      @if (svc.loaded() && svc.total() > 0) {
        <span class="count" role="status">{{ (svc.total() === 1 ? 'repertoire.tree.gamesOne' : 'repertoire.mergedTree.player.games.count') | translate: { count: svc.total() } }}</span>
      }
    </div>
    <div class="list rh-scroll-hint-y">
      @if (svc.error(); as err) {
        <app-load-error class="state" [error]="err" messageKey="repertoire.mergedTree.player.games.failed" (retry)="svc.retry()" />
      } @else if (svc.loaded() && svc.games().length === 0) {
        <p class="empty">{{ (svc.tooDeep() ? 'repertoire.mergedTree.player.tooDeep' : 'repertoire.mergedTree.player.games.none') | translate }}</p>
      }
      @for (g of svc.games(); track g.key) {
        @if (g.pgn) {
          <button type="button" class="game" [attr.data-key]="g.key" (click)="opened.emit(g.key)">
            <span class="text">
              <span class="vs">{{ g.vs && g.vs !== '?' ? g.vs : g.online ? ('repertoire.mergedTree.player.games.online' | translate) : '?' }}@if (g.vs_elo) { <span class="elo">{{ g.vs_elo }}</span> }</span>
              <span class="where">{{ where(g) }}</span>
            </span>
            <span class="result">{{ result(g) }}</span>
            <mat-icon>chevron_right</mat-icon>
          </button>
        } @else {
          <div class="game">
            <span class="text">
              <span class="vs">{{ g.vs && g.vs !== '?' ? g.vs : g.online ? ('repertoire.mergedTree.player.games.online' | translate) : '?' }}@if (g.vs_elo) { <span class="elo">{{ g.vs_elo }}</span> }</span>
              <span class="where">{{ where(g) }}@if (g.partial) { <span class="partial">{{ 'repertoire.mergedTree.player.games.partial' | translate }}</span> }</span>
            </span>
            <span class="result">{{ result(g) }}</span>
          </div>
        }
      }
      @if (svc.moreFailed()) { <p class="more-failed" role="alert">{{ 'repertoire.mergedTree.player.games.moreFailed' | translate }}</p> }
      @if (svc.loaded() && svc.remaining(); as rest) {
        <button mat-button type="button" class="more" [disabled]="svc.loadingMore()" (click)="svc.more()">
          {{ 'repertoire.mergedTree.player.games.more' | translate: { count: rest < page ? rest : page } }}
        </button>
      } @else if (svc.loaded() && svc.limited()) {
        <p class="limited">{{ 'repertoire.mergedTree.player.games.limited' | translate: { since: since() } }}</p>
      }
    </div>
  `,
  styles: [`
    :host { flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; }
    .head { flex: none; display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0 8px; padding: 0 12px 0 4px;
      border-bottom: 1px solid color-mix(in srgb, currentColor 12%, transparent); }
    .to-moves, .more { min-height: 44px; }
    .count { font-size: 13px; color: color-mix(in srgb, var(--rh-ink) 65%, transparent); }
    .list { flex: 1 1 auto; min-height: 0; overflow-y: auto; }
    .state { display: block; padding: 0 12px; }
    .empty { margin: 0; padding: 24px 16px; text-align: center; color: color-mix(in srgb, var(--rh-ink) 65%, transparent); }
    .game { box-sizing: border-box; width: 100%; min-height: 56px; display: flex; align-items: center; gap: 8px; padding: 8px 12px 8px 16px;
      border: 0; border-bottom: 1px solid color-mix(in srgb, currentColor 12%, transparent); background: none; color: inherit; font: inherit; text-align: left; }
    button.game { cursor: pointer; }
    button.game:hover { background: color-mix(in srgb, currentColor 4%, transparent); }
    button.game:focus-visible { outline: 2px solid var(--mat-sys-primary); outline-offset: -2px; }
    /* Ohne Pfeil: das Ergebnis steht trotzdem in einer Flucht. */
    div.game { padding-right: 44px; }
    .text { flex: 1 1 auto; min-width: 0; }
    .vs, .where { display: block; overflow-wrap: anywhere; }
    .vs { font-weight: 500; }
    .elo { margin-left: 6px; font-size: 13px; font-weight: 400; color: color-mix(in srgb, var(--rh-ink) 65%, transparent); }
    .where { font-size: 13px; color: color-mix(in srgb, var(--rh-ink) 65%, transparent); }
    .partial { display: block; font-style: italic; }
    .result { flex: none; font-variant-numeric: tabular-nums; }
    .game mat-icon { flex: none; color: color-mix(in srgb, var(--rh-ink) 55%, transparent); }
    .more { width: 100%; }
    .limited { margin: 0; padding: 12px 16px; font-size: 13px; color: color-mix(in srgb, var(--rh-ink) 65%, transparent); }
    .more-failed { margin: 0; padding: 12px 16px 0; color: var(--mat-sys-error); }
  `],
})
export class TreePlayerGamesComponent {
  readonly svc = inject(TreePlayerGamesService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly translate = inject(TranslateService);
  readonly opened = output<string>();
  readonly page = GAMES_PAGE;

  constructor() {
    // Der Knopf, der die Liste geöffnet hat, ist weg: die Tastatur geht hier weiter.
    afterNextRender(() => queueMicrotask(() => {   // im Zeichnen selbst löste focus() ein zweites aus (NG0101)
      if (document.activeElement === document.body) this.host.nativeElement.querySelector<HTMLElement>('.to-moves')?.focus({ preventScroll: true });
    }));
  }

  /** Der Teil, der in der breiten Ansicht rollt. */
  get list(): HTMLElement { return this.host.nativeElement.querySelector<HTMLElement>('.list')!; }

  focusGame(key: string): void {
    [...this.list.querySelectorAll<HTMLElement>('button.game')].find(b => b.dataset['key'] === key)?.focus({ preventScroll: true });
  }

  since(): string { return cardDate(this.svc.since(), cardLang(this.translate)); }

  where(g: TreeGame): string {
    const year = /^\d{4}/.exec(g.date ?? '')?.[0];
    return [year, g.event].filter(x => x && x !== '?').join(' · ');
  }

  result(g: TreeGame): string {
    return !g.result || g.result === '*' ? '' : g.result === '1/2-1/2' ? '½–½' : g.result.replace('-', '–');
  }
}
