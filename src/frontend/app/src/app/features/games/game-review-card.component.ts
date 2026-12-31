import { ChangeDetectionStrategy, Component, input, output, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { localStore, readRaw, writeRaw } from '../../core/local-json-store';
import { GameEvalsStatus } from './game-review.util';

const OPEN_KEY = 'rookhub_game_review_open';

/**
 * Zuklappbarer Bereich „Auswertung“ an der eigenen Partie: anfangs zu, je Gerät gemerkt. Der Inhalt (Rückblick, Fehler-Training)
 * bleibt auch zugeklappt im DOM — er liefert der Seite die Aufgaben, den Analysestand und die Zeichen der Zugliste.
 */
@Component({
  selector: 'app-game-review-card',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatIconModule, TranslatePipe],
  template: `
    <button type="button" class="head" [attr.aria-expanded]="open()" aria-controls="game-review-body" (click)="toggle()">
      <mat-icon aria-hidden="true">insights</mat-icon><span class="title">{{ 'games.review.title' | translate }}</span>
      <span class="state">
        @if (status() === 'none') { {{ 'games.study.none' | translate }} }
        @else if (status() === 'pending' || status() === 'running') { {{ 'games.review.pending' | translate: progress() }} }
      </span>
      <mat-icon aria-hidden="true">{{ open() ? 'expand_less' : 'expand_more' }}</mat-icon>
    </button>
    <div class="body" id="game-review-body" [hidden]="!open()">
      @if (status() === 'none') {
        <p class="note">{{ 'games.study.noneHint' | translate }}</p>
      } @else if (!evalsShown()) {
        <p class="note">{{ 'games.study.evalsHidden' | translate }}</p>
        <button mat-stroked-button class="evals-show" (click)="showEvals.emit()"><mat-icon>visibility</mat-icon> {{ 'games.study.evalsShow' | translate }}</button>
      }
      <ng-content />
    </div>
  `,
  styles: [`
    :host { display: block; box-sizing: border-box; border-radius: 10px; border: 1px solid color-mix(in srgb, currentColor 12%, transparent); }
    .head { display: flex; align-items: center; gap: 8px; width: 100%; min-height: 44px; padding: 0 14px; border: 0; background: none;
      color: inherit; font: inherit; text-align: left; cursor: pointer; border-radius: 10px; }
    .head:hover { background: color-mix(in srgb, currentColor 6%, transparent); }
    .title { font-weight: 600; }
    .state { flex: 1; min-width: 0; font-size: 0.8rem; color: var(--mat-sys-on-surface-variant); }
    .body { display: flex; flex-direction: column; align-items: flex-start; gap: 10px; padding: 2px 14px 12px; }
    .body[hidden] { display: none; }
    .note { margin: 0; font-size: 0.85rem; color: var(--mat-sys-on-surface-variant); }
  `],
})
export class GameReviewCardComponent {
  readonly status = input.required<GameEvalsStatus>();
  readonly progress = input<{ done: number; total: number }>({ done: 0, total: 0 });
  readonly evalsShown = input(false);
  readonly showEvals = output<void>();

  readonly open = signal(readRaw(localStore(), OPEN_KEY) === '1');

  toggle(): void {
    this.open.update(o => !o);
    writeRaw(localStore(), OPEN_KEY, this.open() ? '1' : '0');
  }
}
