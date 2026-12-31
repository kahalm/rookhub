import { localStore, readRaw, writeRaw } from '../../core/local-json-store';
import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { Chess } from 'chess.js';
import { LiveEngineSession } from './live-engine-session';
import { TablebasePanelComponent } from '../analysis/tablebase-panel.component';
import { IconLabelDirective } from '../../shared/icon-label/icon-label.directive';
import { EngineLineComponent, EngineLinePick } from './engine-line.component';
import { UserBoardMove } from '../../shared/pgn-viewer/chess-board.component';
import { SanPipe } from '../../shared/chess/san.pipe';

/** Nur die beste Linie zeigen? */
const FOLD_KEY = 'rookhub_game_live_folded';

/**
 * Leiste der Live-Engine unter dem Brett der Partieseite: welche Engine rechnet und wie tief, die eigene
 * Nebenvariante (mit „Zug zurück" und „Zurück zur Partie") und die Linien der Stellung auf dem Brett. Den
 * Zustand hält die {@link LiveEngineSession}; hier wird nur gezeigt und weitergereicht.
 */
@Component({
  selector: 'app-live-engine-panel',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [IconLabelDirective, EngineLineComponent, DecimalPipe, MatButtonModule, MatIconModule, TranslatePipe, SanPipe, TablebasePanelComponent],
  template: `
    @let s = session();
    <section class="live">
      <div class="head">
        <mat-icon class="engine-icon">memory</mat-icon>
        @if (s.fallback()) {
          <!-- Die gewaehlte Engine antwortet nicht: ehrlich sagen, wer gerade rechnet. -->
          <span class="engine">{{ 'games.live.browser' | translate }}</span>
          <span class="fallback">{{ 'games.live.unreachable' | translate: { name: s.engineName() } }}</span>
        } @else {
          <span class="engine">{{ s.engineName() ?? ('games.live.browser' | translate) }}</span>
        }
        @if (foldable() && s.lines()[0]; as best) { <span class="line-eval" [class.white]="best.positive">{{ best.evalText }}</span> }
        @if (s.depth() > 0) { <span class="depth">{{ 'games.live.depth' | translate: { depth: s.depth() } }}</span> }
        <!-- Lc0: Knoten daneben — seine Tiefe allein sagt wenig, die Knoten zeigen, wie weit er ist. -->
        @if (s.isLc0() && s.nodes() > 0) {
          <span class="nodes">{{ 'games.live.nodes' | translate: { nodes: (s.nodes() | number:'1.0-0') } }}</span>
        }
        <span class="spacer"></span>
        @if (foldable()) {
          <button mat-icon-button type="button" class="close fold" [attr.aria-expanded]="!folded()" (click)="toggleFold()"
                  [appIconLabel]="(folded() ? 'games.live.allLines' : 'games.live.bestLine') | translate"><mat-icon>{{ folded() ? 'expand_more' : 'expand_less' }}</mat-icon></button>
        }
        <button mat-icon-button type="button" class="close" (click)="closed.emit()"
                [appIconLabel]="'common.close' | translate">
          <mat-icon>close</mat-icon>
        </button>
      </div>
      @if (!showVariation() || external()) {
        <!-- Nebenvariante zeigt der Aufrufer selbst (Live-Bretter im Vollbild, 1.036.0) -->
      } @else if (s.variation().length || s.canRedo()) {
        <div class="variation">
          <span class="variation-san">{{ s.variationSan() | san:'text' }}</span>
          @if (steps()) {
            <button mat-stroked-button type="button" class="undo" (click)="s.undo(gameFen())">
              <mat-icon>undo</mat-icon> {{ 'games.live.undo' | translate }}
            </button>
            @if (s.canRedo()) {
              <button mat-stroked-button type="button" class="redo" (click)="s.redo(gameFen())">
                <mat-icon>redo</mat-icon> {{ 'games.live.redo' | translate }}
              </button>
            }
          }
          <button mat-stroked-button type="button" class="back" (click)="s.reset(gameFen())">
            <mat-icon>replay</mat-icon> {{ 'games.live.backToGame' | translate }}
          </button>
        </div>
      } @else if (!foldable()) {
        <div class="hint">{{ 'games.live.hint' | translate }}</div>
      }
      <ol class="lines">
        <!-- Immer LIVE_LINES Zeilen (leere als Platzhalter): beim Zugwechsel leert die Sitzung die Linien und füllt sie neu —
             ohne feste Höhe schrumpfte die Seite jedes Mal, und weiter unten gerollt sprang der ganze Bildschirm (gemeldet
             2026-10-06, „ruckelt bei den Pfeiltasten"). -->
        @for (i of slots(); track i) {
          @if (s.lines()[i]; as l) {
            <li>
              <span class="line-eval" [class.white]="l.positive">{{ l.evalText }}</span>
              <!-- Züge klickbar (1.107.0): die Linie hängt sich an die Stellung auf dem Brett, ← → laufen durch sie. -->
              <span class="line-san"><app-engine-line [fen]="s.fen(gameFen())" [san]="l.san" [active]="s.activeLine()" (picked)="pickLine($event)" /></span>
            </li>
          } @else {
            <li class="empty" aria-hidden="true"><span class="line-eval">&nbsp;</span><span class="line-san">&nbsp;</span></li>
          }
        }
      </ol>
      <!-- Zeile des Aufrufers unter den Linien (Schwierigkeit im Gesamtbaum) -->
      <ng-content />
      <!-- Ab 7 Steinen das genaue Ergebnis von Lichess (0.729.0); ein Klick spielt den Zug in die eigene Variante. -->
      <app-tablebase-panel [fen]="s.fen(gameFen())" (playSan)="playSan($event)" />
    </section>
  `,
  styles: [`
    /* Bekommt das Fenster weniger Höhe als der Inhalt braucht, scrollt es innen und der Rahmen bleibt ganz. */
    :host { display: flex; flex-direction: column; min-height: 0; width: 100%; }
    .live {
      display: flex; flex-direction: column; gap: 4px; min-height: 0; overflow: hidden auto; padding: 6px 8px; border-radius: 6px;
      border: 1px solid color-mix(in srgb, #42a5f5 45%, transparent);
    }
    .head { display: flex; align-items: center; gap: 6px; font-size: 0.85rem; }
    .engine-icon { font-size: 18px; width: 18px; height: 18px; color: #42a5f5; }
    .engine { font-weight: 600; }
    .depth, .nodes { color: color-mix(in srgb, var(--rh-ink) 65%, transparent); font-variant-numeric: tabular-nums; }
    .fallback { color: var(--rh-warn); font-size: 0.8rem; }
    .spacer { flex: 1 1 auto; }
    .close { --mat-icon-button-state-layer-size: 30px; width: 30px; height: 30px; padding: 3px; }
    @media (pointer: coarse) { .fold, .fold + .close { --mat-icon-button-state-layer-size: 44px; width: 44px; height: 44px; padding: 10px; } }
    .close mat-icon { font-size: 20px; width: 20px; height: 20px; }
    .variation { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; font-size: 0.85rem; }
    .variation-san { font-weight: 500; min-width: 0; overflow-wrap: anywhere; }
    .hint { font-size: 0.8rem; color: color-mix(in srgb, var(--rh-ink) 65%, transparent); }
    .lines { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; font-size: 0.82rem; }
    .lines li { display: flex; gap: 8px; align-items: baseline; min-width: 0; padding: 1px 4px; }
    .line-eval {
      flex: 0 0 auto; min-width: 3.4em; text-align: center; padding: 0 4px; border-radius: 3px;
      font-weight: 600; font-variant-numeric: tabular-nums; background: #403e3b; color: #fff;
    }
    .line-eval.white { background: #fff; color: #262421; box-shadow: inset 0 0 0 1px rgba(0, 0, 0, 0.2); }
    .line-san { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .lines li.empty .line-eval { background: transparent; }
  `],
})
export class LiveEnginePanelComponent {
  session = input.required<LiveEngineSession>();
  /** Stellung der Partie am aktuellen Zug — dorthin führen „Zug zurück" (am Anfang) und „Zurück zur Partie". */
  gameFen = input.required<string>();
  closed = output<void>();
  /** Eigene Knöpfe „Zug zurück/vor". Auf der Partieseite aus (0.667.0): dort laufen die Knöpfe unter dem Brett durch die
   *  Variante. Im Fehler-Training an — dort gibt es unter dem Brett keine. */
  steps = input(true);
  /** Nebenvariante samt Knöpfen in der Leiste zeigen. Aus, wenn der Aufrufer sie selbst darstellt (Live-Bretter, 1.036.0). */
  readonly showVariation = input(true);
  /** Der Aufrufer spielt angeklickte Züge selbst ({@link movesPicked}), die Sitzung bekommt keine Nebenvariante (Gesamtbaum). */
  readonly external = input(false);
  /** Mit {@link external}: die Züge (SAN) ab der Stellung auf dem Brett bis zum angeklickten. */
  readonly movesPicked = output<string[]>();
  /** Spielt einen Zug der Tablebase-Liste anstelle der Sitzung (eigene Partie: er wird gespeichert). */
  readonly player = input<((move: UserBoardMove) => void) | null>(null);
  /** Nur die beste Linie: am Handy bleiben sonst kaum Züge zu sehen. */
  readonly compact = input(false);
  /** Knapp über der Zugliste (eigene Partie): Bewertung im Kopf, ohne Hinweiszeile, auf die beste Linie einklappbar (je Gerät gemerkt). */
  readonly foldable = input(false);
  readonly folded = signal(readRaw(localStore(), FOLD_KEY) === '1');
  toggleFold(): void {
    this.folded.update(f => !f);
    writeRaw(localStore(), FOLD_KEY, this.folded() ? '1' : '0');
  }

  /** Feste Zeilenzahl der Linienliste (siehe Template) — so viele, wie die Sitzung rechnet (Vorgabe LIVE_LINES). */
  readonly slots = computed(() => Array.from({ length: this.compact() || (this.foldable() && this.folded()) ? 1 : this.session().lineSlots() }, (_, i) => i));

  /** Zug einer Linie angeklickt: die Linie ab der Stellung auf dem Brett anhängen. */
  pickLine(e: EngineLinePick): void {
    if (this.external()) { this.movesPicked.emit(e.line.slice(0, e.at).map(m => m.san)); return; }
    this.session().extend(this.gameFen(), e.line, e.at);
  }

  /** Zug aus der Tablebase-Liste in die eigene Variante spielen (wie am Brett gezogen). */
  playSan(san: string): void {
    if (this.external()) { this.movesPicked.emit([san]); return; }
    const s = this.session();
    try {
      const c = new Chess(s.fen(this.gameFen()));
      const m = c.move(san);
      const move: UserBoardMove = { from: m.from, to: m.to, san: m.san, fen: c.fen(), promotion: m.promotion as never };
      const player = this.player();
      if (player) player(move); else s.play(move, this.gameFen());
    } catch { /* Zug passt nicht mehr zur Stellung (inzwischen weitergeklickt) — nichts tun */ }
  }
}
