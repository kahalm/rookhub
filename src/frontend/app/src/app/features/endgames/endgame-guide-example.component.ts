import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, input, signal } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { Chess } from 'chess.js';
import { SanPipe } from '../../shared/chess/san.pipe';
import { moveNumber } from '../../shared/chess/move-number';
import { SpokenMovesDirective } from '../../shared/chess/spoken-moves.directive';
import { BoardTapComponent } from '../../shared/move-nav/board-tap.component';
import { MoveNavComponent } from '../../shared/move-nav/move-nav.component';
import { ChessBoardComponent } from '../../shared/pgn-viewer/chess-board.component';
import { GuideExample } from './endgame-guide';
import type { ShortcutId } from '../../shared/shortcuts/shortcuts';

interface Ply { ply: number; no: string; san: string; text?: string; mistake?: boolean; fen: string; lastMove: [string, string]; }

/** Beispielzugfolge einer Anleitung zum Durchspielen: Brett, Knöpfe, Zugliste, Kommentar zum Zug. */
@Component({
  selector: 'app-endgame-guide-example',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatIconModule, TranslatePipe, SanPipe, SpokenMovesDirective, MoveNavComponent, BoardTapComponent, ChessBoardComponent],
  template: `
    <div class="board">
      <div class="tap-box">
        <app-chess-board fullscreenMode="flip" [fen]="fen()" [lastMove]="current()?.lastMove" [flipped]="flipped()" [taskKey]="example()" />
        <app-board-tap (previous)="go(ply() - 1)" (next)="go(ply() + 1)" />
      </div>
      <div class="nav">
        <app-move-nav [keepFocus]="true" [atStart]="ply() === 0" [atEnd]="ply() === plies().length" (first)="go(0)" (previous)="go(ply() - 1)" (next)="go(ply() + 1)" (last)="go(plies().length)" />
      </div>
    </div>
    <div class="side">
      <div class="comment" aria-live="polite">
        @if (current(); as m) {
          <p class="move" appSpokenMoves [class.mistake]="m.mistake">
            @if (m.mistake) { <mat-icon aria-hidden="true">error_outline</mat-icon> }
            <strong>{{ m.no }}{{ m.san | san }}@if (m.mistake) {?}</strong>
            @if (m.mistake) { <span class="tag">{{ 'games.review.class.mistake' | translate }}</span> }
          </p>
          @if (m.text) { <p [attr.lang]="lang()">{{ m.text }}</p> }
          @if (ply() === plies().length) {
            @if (!m.text && example().end !== 'open') { <p>{{ 'endgames.duelReason.' + example().end | translate }}</p> }
            @if (example().closing; as c) { <p [attr.lang]="lang()">{{ c }}</p> }
          }
        } @else {
          <p>{{ (whiteStarts() ? 'common.whiteToMove' : 'common.blackToMove') | translate }}</p>
        }
      </div>
      <div class="moves">
        @for (m of plies(); track m.ply) {
          <button type="button" class="mv" appSpokenMoves [class.on]="m.ply === ply()" [class.mistake]="m.mistake"
                  [attr.aria-current]="m.ply === ply() ? 'step' : null" (click)="go(m.ply)">
            @if (m.ply === 1 || m.no.endsWith('.')) { <span class="no">{{ m.no }}</span> }{{ m.san | san }}@if (m.mistake) {?}</button>
        }
      </div>
    </div>
  `,
  styles: [`
    :host { display: flex; gap: 16px 20px; align-items: flex-start; }
    /* Brett samt Knöpfen passt in die sichtbare Höhe (cqh = Inhalt des bildschirmfüllenden Dialogs, sonst Fensterhöhe). */
    .board { flex: 0 0 auto; width: max(120px, min(100%, 320px, calc(100cqh - 84px))); }
    /* Reine Anzeige: chessground hielte sonst jedes Wischen fest, das auf einer Figur beginnt. */
    :host ::ng-deep .cb-wrap { pointer-events: none; }
    .tap-box { position: relative; }
    .nav { display: flex; justify-content: center; gap: 8px; }
    .side { flex: 1 1 0; min-width: 0; }
    .comment { min-height: 7em; line-height: 1.45; }
    p { margin: 0 0 6px; }
    .move { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 6px; }
    .move strong { font-size: 1.1rem; }
    .move.mistake { color: var(--rh-error); }
    .move mat-icon { flex: none; }
    .moves { display: flex; flex-wrap: wrap; gap: 2px; font-variant-numeric: tabular-nums; }
    .mv { border: 0; background: none; color: inherit; font-size: 0.95rem; line-height: 1.4; padding: 3px 5px; border-radius: 4px; cursor: pointer; white-space: nowrap; }
    .mv .no { color: var(--mat-sys-on-surface-variant); }
    .mv.mistake { color: var(--rh-error); }
    .mv.on { background: var(--mat-sys-primary); color: var(--mat-sys-on-primary); font-weight: 600; }
    .mv.on .no { color: inherit; }
    @media (pointer: coarse) { .mv { min-height: 44px; min-width: 44px; padding: 3px 8px; } }
    @media (max-width: 599.98px) {
      :host { flex-direction: column; }
      .board { align-self: center; }
      .side { flex: none; width: 100%; }
    }
    /* 200 % UI-Größe am Handy: vier Knöpfe zu 48 px sind breiter als das Brett. Die Höhe bleibt. */
    @media (max-width: 219.98px) {
      .nav { gap: 0; width: 100%; }
      .nav ::ng-deep .mat-mdc-icon-button { flex: 1 1 0; width: auto; min-width: 0; padding-left: 0; padding-right: 0; }
      .nav ::ng-deep .mat-mdc-button-touch-target { width: 100%; }
    }
    /* Handy quer, große UI-Größe am Desktop: Knöpfe neben dem Brett, Kommentar daneben. */
    @media (max-height: 599.98px) and (min-width: 400px) {
      :host { flex-direction: row; }
      .board { align-self: flex-start; display: grid; grid-template-columns: minmax(0, 1fr) 48px; column-gap: 4px; width: max(172px, min(100%, 372px, calc(100cqh + 16px))); }
      .nav { flex-direction: column; gap: 0; }
      .side { flex: 1 1 0; width: auto; }
    }
  `],
})
export class EndgameGuideExampleComponent {
  readonly example = input.required<GuideExample>();
  readonly flipped = input(false);
  /** Sprache der Kommentare. */
  readonly lang = input<string | null>(null);
  readonly ply = signal(0);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  readonly plies = computed<Ply[]>(() => {
    const { fen, moves } = this.example(), chess = new Chess(fen);
    return moves.map((m, i) => {
      const played = chess.move(m.san);
      const no = played.before.split(' ')[5];
      return { ply: i + 1, no: moveNumber(no, played.color === 'w'), san: m.san, text: m.text, mistake: m.mistake, fen: played.after, lastMove: [played.from, played.to] };
    });
  });
  readonly current = computed<Ply | null>(() => this.plies()[this.ply() - 1] ?? null);
  readonly fen = computed(() => this.current()?.fen ?? this.example().fen);
  protected readonly whiteStarts = computed(() => this.example().fen.split(' ')[1] === 'w');

  go(ply: number): void { this.ply.set(Math.min(Math.max(ply, 0), this.plies().length)); }

  get focused(): boolean { return this.host.contains(document.activeElement); }

  /** Ist die Brettmitte zu sehen? Nur dann gehören die Pfeiltasten diesem Beispiel, ohne dass der Fokus darin liegt. */
  inView(area: DOMRect): boolean {
    const r = this.host.querySelector('.board')!.getBoundingClientRect(), middle = (r.top + r.bottom) / 2;
    return middle > area.top && middle < area.bottom;
  }

  /** Pos1/Ende rollen sonst den Dialog, deshalb nur mit dem Fokus im Beispiel. */
  key(id: ShortcutId | null): boolean {
    const to = id === 'previous' ? this.ply() - 1 : id === 'next' ? this.ply() + 1
      : !this.focused ? null : id === 'first' ? 0 : id === 'last' ? this.plies().length : null;
    if (to === null) return false;
    this.go(to);
    return true;
  }
}
