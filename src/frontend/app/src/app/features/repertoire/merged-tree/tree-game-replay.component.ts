import { ChangeDetectionStrategy, Component, computed, effect, inject, input, output, untracked } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { parsePgnTextWithSource } from '../../../shared/pgn-viewer/pgn-parser';
import { cardDate, cardLang } from '../../../shared/player-card/card-lang';
import { ReadingCursor } from '../../../shared/reading/reading-cursor';
import { ReadingViewComponent } from '../../../shared/reading/reading-view.component';
import { readingOf } from '../../../shared/reading/reading.util';
import { ReadingEngineDirective } from '../../games/reading-engine.directive';
import type { TreeGame } from '../../prep/prep.models';
import { splitLineComment } from '../reading-comment.util';

/** Eine Partie des Spielers in der Leseansicht; sie beginnt an der Stellung, aus der sie geöffnet wurde. */
@Component({
  selector: 'app-tree-game-replay',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatIconModule, TranslatePipe, ReadingEngineDirective, ReadingViewComponent],
  template: `
    <div class="head">
      <button mat-button type="button" class="close-game" (click)="closed.emit()">
        <mat-icon>arrow_back</mat-icon>{{ 'common.back' | translate }}
      </button>
      <p class="title"><b>{{ players() }}</b><span>{{ about() }}</span></p>
    </div>
    @if (parsed()) {
      <app-reading-view appReadingEngine [cursor]="cursor" [flipped]="flipped()" [split]="split" />
    } @else {
      <p class="unreadable">{{ 'playerCard.unreadable' | translate }}</p>
    }
  `,
  styles: [`
    :host { display: block; --reading-around: 300px; }
    :host-context(.app-fullscreen) { --reading-around: 210px; }
    app-reading-view { --reading-board: clamp(400px, calc(100vh - var(--reading-around)), 640px); }
    .head { display: flex; align-items: center; gap: 4px 12px; margin-bottom: 8px; }
    .close-game { flex: none; min-height: 44px; margin-left: -8px; }
    .title { min-width: 0; margin: 0; overflow-wrap: anywhere; }
    .title span { display: block; font-size: 0.85rem; color: color-mix(in srgb, var(--rh-ink) 65%, transparent); }
    @media (max-width: 599.98px) {
      .head { flex: none; margin: 0; padding: 0 12px 4px 0; }
      .close-game { margin-left: 0; }
      .title { font-size: 0.875rem; }
      .unreadable { padding: 0 12px; }
    }
    @media (min-width: 2400px) { app-reading-view { --reading-board: clamp(400px, calc(100vh - var(--reading-around)), 1040px); } }
  `],
})
export class TreeGameReplayComponent {
  readonly game = input.required<TreeGame>();
  readonly flipped = input(false);
  readonly closed = output<void>();

  readonly cursor = new ReadingCursor();
  readonly split = splitLineComment;
  private readonly translate = inject(TranslateService);

  readonly parsed = computed(() => {
    try { return parsePgnTextWithSource(this.game().pgn ?? '')[0] ?? null; } catch { return null; }
  });
  readonly players = computed(() => `${this.header('White')} – ${this.header('Black')}`);
  readonly about = computed(() => {
    const result = this.game().result ?? '';
    return [this.header('Event', ''), cardDate(this.header('Date', ''), cardLang(this.translate)), result === '1/2-1/2' ? '½–½' : result.replace('-', '–')]
      .filter(Boolean).join(' · ');
  });

  constructor() {
    effect(() => {
      const p = this.parsed(), { ply } = this.game();
      // `ply` zählt in DIESER Partie; bei Zugumstellung ist das ein anderer als im Baum.
      if (p) untracked(() => this.cursor.load(readingOf(p.game, p.raw), ply - 1));
    });
  }

  private header(name: string, missing = '?'): string {
    const value = this.parsed()?.game.headers[name];
    return value && value !== '?' ? value : missing;
  }
}
