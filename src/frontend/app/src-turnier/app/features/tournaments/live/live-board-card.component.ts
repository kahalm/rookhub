import { afterNextRender, ChangeDetectionStrategy, Component, computed, DestroyRef, effect, ElementRef, inject, input, linkedSignal, output,
  signal, untracked, viewChild } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { AuthService } from '@rh/core/auth.service';
import { uiZoomFactor } from '@rh/core/ui-scale';
import { BoardArrow, ChessBoardComponent } from '@rh/shared/pgn-viewer/chess-board.component';
import { whiteToMove } from '@rh/shared/chess/fen-side';
import { localizeSan } from '@rh/shared/chess/keyboard-move.util';
import { formatSecondsClock } from '@rh/shared/clock-format.util';
import { exitFullscreen, fullscreenSupported, isFullscreen, onFullscreenChange, requestFullscreen } from '@rh/shared/fullscreen/fullscreen.util';
import { isBoardHotkey } from '@rh/shared/keyboard.util';
import { Subscription } from 'rxjs';
import { LiveBoardEnginesService, PinnedBoard } from './live-board-engines.service';
import { LiveBoardPinComponent } from './live-board-pin.component';
import { LiveBoardStudyComponent } from './live-board-study.component';
import { LiveBoardsService } from './live-boards.service';
import { LiveStudy, readLiveFsPrefs } from './live-study';
import { chessTitle } from '../tournament-table.util';
import { LiveEval, LiveGame, LivePlayer } from './live-boards.models';
import { LiveAlert } from './live-vibrate';
import { analysisLinkTarget, evalText, isMated, lastMovePair, liveBestMove, liveMoveNumber, resultLabel, shownClock, whiteShare } from './live-boards.util';

/**
 * Ein Brett der Live-Ansicht: oben die Gegenseite, unten die eigene Seite (Name, Titel, Elo, Uhr), dazwischen das
 * geteilte Brett (`app-chess-board`, nur Anzeige — ein Klick tut vorerst nichts) mit markiertem letzten Zug und
 * optional dem Engine-Balken links. Am Zug: Uhr fett mit Akzentrahmen; fertig: Ergebnis als Chip.
 *
 * Vollbild (1.036.0, Wunsch 2026-11-27): der Vollbild-Knopf des Bretts schickt die GANZE Karte ins Vollbild (bzw. legt
 * sie ohne Element-Vollbild — iOS — fest über das Fenster): Brett groß, daneben/darunter die Zugliste zum Nachspielen,
 * die Browser-Engine mit Linien und „Selbst ziehen“ ({@link LiveStudy}, {@link LiveBoardStudyComponent}).
 *
 * Feste Engine (1.119.0): eine gewählte Engine rechnet an diesem Brett mit und folgt jedem Zug ({@link LiveBoardEnginesService});
 * Balken und Pfeil zeigen dann ihren Wert. Im Vollbild und am großen Brett folgt sie der Stellung am Brett (Blättern, eigene Züge).
 *
 * Großes Brett (1.120.0): `main` zeigt die Karte mit demselben Seitenteil wie das Vollbild in der Seite, `compact` die übrigen klein —
 * ein Klick irgendwo auf eine kleine Karte (`pick`) macht sie zum großen Brett.
 */
@Component({
  selector: 'app-live-board-card',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ChessBoardComponent, TranslatePipe, MatButtonModule, MatIconModule, LiveBoardStudyComponent, LiveBoardPinComponent],
  host: { '(document:keydown)': 'onKey($event)', '[class.main]': 'main()' },
  template: `
    <article #card class="lb-card" [class.lb-fs]="fs()" [class.lb-main]="main() && !fs()" [class.lb-compact]="compact()" [class.lb-flash-result]="flash() === 'result'" [class.lb-flash-swing]="flash() === 'swing'" [class.lb-wide]="!!study() && wide()" [attr.role]="fs() ? 'dialog' : null" [attr.aria-modal]="fs() ? 'true' : null" [attr.tabindex]="fs() ? -1 : null" [attr.aria-label]="('tournaments.live.boardN' | translate:{ board: board() }) + ': ' + game().white.name + ' – ' + game().black.name">
      @if (compact()) {
        <!-- Kleines Brett: die ganze Karte ist EIN Knopf -->
        <button type="button" class="lb-pick" (click)="pick.emit()"
                [attr.aria-label]="'tournaments.live.main.pick' | translate:{ white: game().white.name, black: game().black.name }"></button>
      }
      <div class="lb-top">
        <span class="lb-board" [title]="caption() ?? ''">{{ 'tournaments.live.boardN' | translate:{ board: board() } }}@if (!subRow() && caption(); as c) { <span class="lb-caption">&nbsp;· {{ c }}</span> }</span>
        @if (!game().finished && moveNo(); as n) {
          <!-- Zuganzahl (Wunsch 2026-11-26): laufend der Zug, der gerade gespielt wird, fertig der letzte -->
          <span class="lb-move" [title]="(game().finished ? 'tournaments.live.moveTipEnd' : (game().whiteToMove ? 'common.whiteToMove' : 'common.blackToMove')) | translate">{{ 'tournaments.live.moveN' | translate:{ move: n } }}</span>
        }
        @if (game().finished) {
          <!-- Fertig: nur das Ergebnis, die Zugzahl steht im Tooltip (schmale Karte, 26.11.: „½–½“ brach in zwei Zeilen um) -->
          <span class="lb-result" [title]="moveNo() ? ('tournaments.live.moveN' | translate:{ move: moveNo() }) : null">{{ resultText() }}</span>
        }
        @if (!compact()) {
        <!-- Nur dieses Brett drehen (Wunsch 2026-11-26): lokal für diesen Zuschauer, die Vorgabe (eigene Mannschaft unten) bleibt sonst -->
        <button mat-icon-button type="button" class="lb-icon lb-turn" (click)="turn.emit()" [attr.aria-pressed]="turned()"
                [attr.aria-label]="'tournaments.live.turnBoard' | translate" [title]="'tournaments.live.turnBoard' | translate">
          <mat-icon>swap_vert</mat-icon>
        </button>
        @if (analysisUrl(); as url) {
          <!-- Partie samt Zügen, Kopfzeilen und Uhren auf RookHubs Analysebrett, neuer Tab (1.026.0) -->
          <a mat-icon-button class="lb-icon lb-analyse" [href]="url" [target]="linkTarget" rel="noopener"
             [attr.aria-label]="'tournaments.live.openAnalysis' | translate" [title]="'tournaments.live.openAnalysis' | translate">
            <mat-icon>biotech</mat-icon>
          </a>
        }
        @if (loggedIn && (fs() || main() || !removable()) && roomUrl(); as url) {
          <!-- Gemeinsam analysieren (1.085.0, seit 1.103.0 auch in der kleinen Karte), nur angemeldet (DESIGN 5.12): RookHub fragt nach dem Namen des Raums
               (Vorschlag aus der Paarung + Turnier) und legt ihn mit der Partie bis zum gezeigten Zug an, dann Teilen-Dialog.
               Kleine Karte eines hinzugefügten Bretts (mit ✕): kein Platz für einen vierten Knopf — dort nur im Vollbild. -->
          <a mat-icon-button class="lb-icon lb-room" [href]="url" [target]="linkTarget" rel="noopener"
             [attr.aria-label]="'analysisRoom.start' | translate" [title]="'analysisRoom.start' | translate">
            <mat-icon>groups</mat-icon>
          </a>
        }
        @if (removable()) {
          <!-- Hinzugefügtes Brett wieder herausnehmen (1.025.0) -->
          <button mat-icon-button type="button" class="lb-icon lb-remove" (click)="remove.emit()"
                  [attr.aria-label]="'tournaments.live.removeBoard' | translate" [title]="'tournaments.live.removeBoard' | translate">
            <mat-icon>close</mat-icon>
          </button>
        }
        }
        @if (fs()) {
          <!-- Vollbild verlassen (auch Esc) — letzter Knopf im Kopf -->
          <button mat-icon-button type="button" class="lb-icon lb-fs-close" (click)="closeFs()"
                  [attr.aria-label]="'common.fullscreenExit' | translate" [title]="'common.fullscreenExit' | translate">
            <mat-icon>close_fullscreen</mat-icon>
          </button>
        }
      </div>
      @if (subRow() && (caption() || reserveSub())) {
        <!-- d13-t-live-kopf-zusatz-unlesbar: Begegnung/Turnier in eigener leiser Zeile (im Kopf blieb neben den Knöpfen nur „Brett 1· …“);
             leer, aber gleich hoch, sobald ein anderes Brett im Raster einen Zusatz hat (reserveSub) — die Bretter einer Reihe stehen auf einer Höhe. -->
        <div class="lb-sub" [title]="caption() ?? ''">{{ caption() }}</div>
      }
      <div class="lb-player lb-ptop" [class.to-move]="toMove(flipped())">
        <!-- Elo in eigener Zeile unter dem Namen (Wunsch 2026-11-27): lange Namen kürzen mit „…“, die Elo bleibt sichtbar -->
        <span class="lb-who">
          <span class="lb-name">@if (title(topPlayer()); as t) { <span class="lb-title">{{ t }}</span> }{{ topPlayer().name }}</span>
          @if (topPlayer().elo) { <span class="lb-elo">{{ topPlayer().elo }}</span> }
        </span>
        @if (onlyMove() && atLive() && toMove(flipped())) {
          <!-- „Nur ein Zug“ (1.033.0): neben der Uhr der Seite am Zug; verrät den Zug nicht (Pfeil nur mit „Besten Zug zeigen“) -->
          <span class="lb-only" [title]="'tournaments.live.onlyMoveTip' | translate:onlyMoveTip()">{{ 'tournaments.live.onlyMove' | translate }}</span>
        }
        @if (clock(flipped()); as c) { <span class="lb-clock" role="timer">{{ c }}</span> }
      </div>
      <div class="lb-boardrow" [class.measured]="boardBox() !== null">
        @if (barOn()) {
          <div class="lb-evalbar" [class.empty]="share() === null" [class.flipped]="flipped()" role="img"
               [style.height.px]="boardBox()?.height" [style.margin-top.px]="boardBox()?.top"
               [attr.aria-label]="share() === null ? ('tournaments.live.noEval' | translate) : ('tournaments.live.evalLabel' | translate:{ value: evalLabel() })">
            <div class="lb-evalwhite" [style.height.%]="share() ?? 0"></div>
          </div>
        }
        <div class="lb-cg" #cg>
          <app-chess-board [flipTool]="false" [fen]="boardFen()" [lastMove]="boardLastMove()" [flipped]="flipped()" [arrows]="bestArrows()"
                           [playable]="!!study()?.ownMoves()" (userMove)="study()?.play($event)"
                           [fullscreenMode]="fs() || compact() ? 'none' : 'custom'" (fullscreenRequest)="openFs()" />
          @if (game().finished && !study()) {
            <!-- Fertig (Wunsch 2026-11-28): Brett abgedunkelt, Ergebnis groß darüber; Klicks gehen durch (pointer-events: none),
                 im Vollbild nicht — dort wird nachgespielt. -->
            <div class="lb-final" role="img" [attr.aria-label]="'tournaments.live.resultOverlay' | translate:{ result: resultText() }"
                 [style.top.px]="boardBox()?.top" [style.left.px]="boardBox()?.left" [style.height.px]="boardBox()?.height" [style.width.px]="boardBox()?.height">
              <span class="lb-final-text" aria-hidden="true">{{ resultText() }}</span>
            </div>
          }
        </div>
      </div>
      <div class="lb-player lb-pbot" [class.to-move]="toMove(!flipped())">
        <!-- Elo in eigener Zeile unter dem Namen (Wunsch 2026-11-27): lange Namen kürzen mit „…“, die Elo bleibt sichtbar -->
        <span class="lb-who">
          <span class="lb-name">@if (title(bottomPlayer()); as t) { <span class="lb-title">{{ t }}</span> }{{ bottomPlayer().name }}</span>
          @if (bottomPlayer().elo) { <span class="lb-elo">{{ bottomPlayer().elo }}</span> }
        </span>
        @if (onlyMove() && atLive() && toMove(!flipped())) {
          <!-- „Nur ein Zug“ (1.033.0): neben der Uhr der Seite am Zug; verrät den Zug nicht (Pfeil nur mit „Besten Zug zeigen“) -->
          <span class="lb-only" [title]="'tournaments.live.onlyMoveTip' | translate:onlyMoveTip()">{{ 'tournaments.live.onlyMove' | translate }}</span>
        }
        @if (clock(!flipped()); as c) { <span class="lb-clock" role="timer">{{ c }}</span> }
        @if (pinnable() && !compact() && !footOn()) {
          <!-- Ohne Fußzeile steht die Engine-Wahl neben der Uhr: die Karte wird nicht höher (Bretterwand, zwei Reihen) -->
          <app-live-board-pin class="lb-pin" [board]="pinned" [pin]="null" [target]="pinTarget()" />
        }
      </div>
      @if (footOn()) {
        <div class="lb-foot">
          @if (evalLine()) {
            <!-- Quelle dezent (1.015.0): Tooltip „Übertragung / Lichess-Cloud / RookHub-Engine“, Tiefe in der Zeile. -->
            <div class="lb-evaltext" [title]="('tournaments.live.evalSource.' + shownEval()!.source) | translate">
              {{ evalLabel() }}@if (evalDepth(); as d) { · {{ 'tournaments.live.depth' | translate:{ depth: d } }} }@if (bestSan(); as san) { · <span class="lb-best" [title]="'tournaments.live.bestMoveLabel' | translate:{ move: san }">{{ san }}</span> }
            </div>
          } @else if (noEval()) {
            <div class="lb-evaltext">{{ 'tournaments.live.noEval' | translate }}</div>
          }
          @if (pinnable() && (!compact() || pin())) {
            <app-live-board-pin class="lb-pin" [class.on]="!!pin()" [board]="pinned" [pin]="pin()" [target]="pinTarget()" [readonly]="compact()" [small]="compact()" />
          }
        </div>
      }
      @if (study(); as st) {
        <app-live-board-study class="lb-side" [study]="st" [pgnState]="pgnState()" (retry)="loadPgn()"
                              [board]="pinned" [pin]="pin()" [target]="pinTarget()" [choose]="!fs()" [finished]="game().finished" />
      }
    </article>
  `,
  styles: [`
    :host { display: block; min-width: 0; }
    /* height 100 %: der Rahmen füllt die Rasterzelle — alle Karten einer Reihe enden gleich (DESIGN 5.2, d14) */
    .lb-card { height: 100%; box-sizing: border-box;
      border: 1px solid color-mix(in srgb, currentColor 14%, transparent); border-radius: 8px; padding: 8px;
      display: flex; flex-direction: column; gap: 4px; background: var(--mat-sys-surface-container-low);
      --rh-scroll-bg: var(--mat-sys-surface-container-low);
    }
    /* Kopf eng (Karte ab 240 px, bis zu drei Symbolknöpfe à 40 px): Abstand 4 px, „Brett n“ behält mind. 3,5 em, der Zusatz kürzt mit „…“ */
    .lb-top { display: flex; align-items: center; justify-content: space-between; gap: 4px; font-size: 0.85rem;
      color: var(--mat-sys-on-surface-variant); }
    .lb-board { font-weight: 500; min-width: 3.5em; flex: 1 1 auto; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .lb-caption { font-weight: 400; }
    .lb-sub { box-sizing: border-box; height: 1.1em; margin-top: -4px; font-size: 0.75rem; line-height: 1.1; color: var(--mat-sys-on-surface-variant);
      overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .lb-move { flex: 0 0 auto; font-variant-numeric: tabular-nums; white-space: nowrap; }
    /* Klein im Kopf der Karte, Tippziel bleibt 40 px (die Karte ist kein Formular) */
    .lb-icon { flex: 0 0 auto; width: 40px; height: 40px; padding: 8px; margin: -8px -4px -8px 0; }
    @media (max-width: 299.98px) { .lb-top { flex-wrap: wrap; row-gap: 8px; } }   /* Handy mit UI-Größe ab 150 % (DESIGN 3.7) */
    .lb-icon mat-icon { font-size: 20px; width: 20px; height: 20px; }
    .lb-result { flex: 0 0 auto; white-space: nowrap; line-height: 1.5; font-weight: 700; color: var(--mat-sys-on-surface);
      padding: 0 8px; border-radius: 999px; border: 1px solid var(--mat-sys-outline); font-variant-numeric: tabular-nums; }
    .lb-player { display: flex; align-items: center; justify-content: space-between; gap: 8px; min-width: 0; }
    .lb-who { display: flex; flex-direction: column; min-width: 0; flex: 1 1 auto; }
    .lb-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .lb-title { font-weight: 700; font-size: 0.85em; color: var(--rh-accent); margin-right: 0.25em; }
    /* Zwei Zeilen (Name, Elo) eng gesetzt: die Bretterwand muss bei 1920 × 1080 weiter zwei Reihen zeigen (Spec „Bretterwand“) */
    .lb-elo { color: var(--mat-sys-on-surface-variant); font-size: 0.75rem; line-height: 1.1; font-variant-numeric: tabular-nums; }
    .lb-clock { flex: 0 0 auto; font-variant-numeric: tabular-nums; padding: 0 6px; border-radius: 4px;
      border: 1px solid transparent; }
    .to-move .lb-clock { font-weight: 700; border-color: var(--rh-accent); }
    /* „Nur ein Zug“ (1.033.0): kleiner Akzent-Chip direkt vor der Uhr; niedriger als die Zeile → kein Sprung, der Name kürzt mit „…“ */
    .lb-only { flex: 0 0 auto; margin-left: auto; margin-right: -2px; white-space: nowrap; font-size: 0.72rem; font-weight: 600;
      line-height: 1.3; align-self: center; margin-block: -2px; padding: 0 6px; border-radius: 999px; color: var(--rh-accent);
      border: 1px solid var(--rh-accent);
      background: color-mix(in srgb, var(--rh-accent) 12%, transparent); }
    :host-context(html.eink) .lb-only { color: black; border-color: black; background: none; }
    /* Aufblitzen (1.042.0): Ergebnis in Akzentfarbe, Bewertungssprung in Warnfarbe — dreimal kurz Rahmen + getönte Fläche.
       Ohne Bewegung (prefers-reduced-motion, E-Ink) ein ruhiger Rahmen, solange die Klasse steht (3 s). Die Bedeutung trägt
       nicht die Farbe allein: Ergebnis-Chip bzw. Wertzeile ändern sich zugleich. */
    .lb-card.lb-flash-result { --lb-flash: var(--rh-accent); }
    .lb-card.lb-flash-swing { --lb-flash: var(--rh-warn); }
    .lb-card.lb-flash-result, .lb-card.lb-flash-swing { animation: lb-flash 0.6s ease-in-out 3; }
    @keyframes lb-flash {
      0%, 100% { box-shadow: 0 0 0 0 transparent; }
      50% { box-shadow: 0 0 0 3px var(--lb-flash); background: color-mix(in srgb, var(--lb-flash) 16%, var(--mat-sys-surface-container-low)); }
    }
    @media (prefers-reduced-motion: reduce) {
      .lb-card.lb-flash-result, .lb-card.lb-flash-swing { animation: none; box-shadow: 0 0 0 3px var(--lb-flash); }
    }
    :host-context(html.eink) .lb-card.lb-flash-result, :host-context(html.eink) .lb-card.lb-flash-swing {
      animation: none; box-shadow: 0 0 0 3px black; }
    /* Balken genau so hoch wie das gezeichnete Brett (Wunsch 2026-11-26: „0.0 genau zwischen 4 und 5“) — Chessground
       rastet auf ein Vielfaches von acht und steht oben links, die Zeile kann also etwas höher sein als das Brett. Höhe und
       Versatz misst boardBox(); ohne Messung (erstes Bild) streckt sich der Balken wie bisher. */
    .lb-boardrow { display: flex; gap: 4px; align-items: stretch; }
    .lb-boardrow.measured { align-items: flex-start; }
    .lb-cg { flex: 1 1 auto; min-width: 0; position: relative; }
    /* Ergebnis-Schleier (1.043.0): deckt genau das gezeichnete Brett (boardBox; ungemessen unten, quadratisch über die
       Breite), Schrift wächst mit der Brettgröße (cqmin). Schleier aus dem Scrim-Token, im Dunkeln kräftiger; E-Ink ohne
       Transparenz: weißes Schild mit schwarzem Rahmen, das Brett bleibt sichtbar. Namen/Elo liegen außerhalb. */
    :host { --lb-final-scrim: color-mix(in srgb, var(--mat-sys-scrim, black) 45%, transparent); --lb-final-ink: white; }
    :host-context(html.dark-theme) { --lb-final-scrim: color-mix(in srgb, var(--mat-sys-scrim, black) 60%, transparent); }
    .lb-final { position: absolute; left: 0; bottom: 0; width: 100%; aspect-ratio: 1 / 1; z-index: 5; pointer-events: none;
      display: grid; place-items: center; container-type: size; border-radius: 2px;
      background: var(--lb-final-scrim); color: var(--lb-final-ink); }
    .lb-final-text { font-size: clamp(1.5rem, 26cqmin, 8rem); font-weight: 800; line-height: 1; white-space: nowrap;
      font-variant-numeric: tabular-nums; letter-spacing: 0.02em; text-shadow: 0 1px 3px rgb(0 0 0 / 0.6); }
    :host-context(html.eink) .lb-final { background: none; }
    :host-context(html.eink) .lb-final-text { color: black; background: white; border: 3px solid black; border-radius: 8px;
      padding: 0.08em 0.25em; text-shadow: none; }
    .lb-evalbar { flex: 0 0 10px; box-sizing: border-box; position: relative; display: flex; flex-direction: column-reverse;
      background: color-mix(in srgb, black 80%, white); border: 1px solid var(--mat-sys-outline); border-radius: 2px; overflow: hidden; }
    .lb-evalbar.flipped { flex-direction: column; }
    .lb-evalbar.empty { background: transparent; border-style: dashed; }
    .lb-evalwhite { background: white; width: 100%; }
    .lb-best { font-weight: 600; color: var(--mat-sys-on-surface); }
    /* Fußzeile: Wert links, Engine-Wahl rechts; mit fester Engine nimmt deren Anzeige die ganze Breite */
    .lb-foot { display: flex; align-items: center; gap: 4px; min-height: 20px; }
    .lb-foot .lb-evaltext { flex: 1 1 auto; min-width: 0; }
    .lb-pin { flex: 0 0 auto; margin-left: auto; min-width: 0; }
    .lb-player .lb-pin { margin-left: -4px; }
    .lb-pin.on { flex: 1 1 auto; margin-left: 0; }
    .lb-evaltext { font-size: 0.8rem; color: var(--mat-sys-on-surface-variant); font-variant-numeric: tabular-nums; }
    /* Vollbild (1.036.0): die Karte deckt das Fenster ab (echtes Element-Vollbild, ohne — iOS — fest übers Fenster).
       Hochformat: Brett volle Breite, darunter Zugliste + Engine, die Karte scrollt. Quer/breit: Brett so groß, wie die
       Höhe erlaubt, rechts das Seitenteil mit eigener Scrollfläche. */
    .lb-card.lb-fs { position: fixed; inset: 0; z-index: 1100; border: 0; border-radius: 0; padding: 8px 12px 12px;
      background: var(--mat-sys-surface); --rh-scroll-bg: var(--mat-sys-surface); overflow-y: auto; overscroll-behavior: contain; gap: 6px; font-size: 1rem; }
    .lb-card.lb-fs::backdrop { background: var(--mat-sys-surface); }
    .lb-fs .lb-top { font-size: 0.95rem; }
    .lb-fs .lb-player { font-size: 1.05rem; }
    .lb-fs .lb-side { margin-top: 6px; }
    .lb-card.lb-fs.lb-wide { display: grid; overflow: hidden; column-gap: 16px; row-gap: 4px; align-content: start;
      --lb-fs-board: min(calc(100dvh - 150px), calc(100vw - 420px));
      grid-template-columns: calc(var(--lb-fs-board) + 14px) minmax(280px, 1fr);
      grid-template-rows: auto auto auto auto minmax(0, 1fr); height: 100dvh; box-sizing: border-box; }
    /* Großes Brett in der Seite (1.120.0): dieselbe Aufteilung wie im Vollbild, so hoch wie das Brett; schmal untereinander */
    :host(.main) { grid-column: 1 / -1; }
    .lb-card.lb-main { padding: 8px 12px 12px; gap: 6px; }
    .lb-card.lb-main.lb-wide { display: grid; column-gap: 16px; row-gap: 4px; --lb-fs-board: clamp(320px, min(calc(100dvh - 300px), calc(100vw - 460px)), 760px);
      grid-template-columns: calc(var(--lb-fs-board) + 14px) minmax(280px, 1fr); grid-template-rows: repeat(5, auto); }
    .lb-main.lb-wide .lb-side { height: 0; min-height: 100%; }
    /* Kleines Brett: nur Namen, Uhren, Brett und Wert; der Knopf liegt über der ganzen Karte */
    .lb-compact { position: relative; padding: 6px; font-size: 0.8rem; }
    .lb-compact .lb-top { font-size: 0.75rem; }
    .lb-compact .lb-elo, .lb-compact .lb-only { display: none; }
    .lb-pick { position: absolute; inset: 0; z-index: 6; padding: 0; border: 0; border-radius: 8px; background: none; cursor: pointer; }
    .lb-pick:hover { box-shadow: inset 0 0 0 2px var(--rh-accent); }
    .lb-pick:focus-visible { outline: 3px solid var(--rh-accent); outline-offset: -1px; }
    .lb-wide .lb-top { grid-column: 1 / -1; }
    .lb-wide .lb-ptop, .lb-wide .lb-boardrow, .lb-wide .lb-pbot, .lb-wide .lb-foot { grid-column: 1; }
    .lb-wide .lb-side { grid-column: 2; grid-row: 2 / -1; margin-top: 0; min-height: 0; overflow-y: auto; }
  `],
})
export class LiveBoardCardComponent {
  private readonly translate = inject(TranslateService);
  readonly game = input.required<LiveGame>();
  readonly board = input.required<number>();
  /** Schwarz unten (z. B. die gewählte Mannschaft spielt an diesem Brett Schwarz). */
  readonly flipped = input(false);
  readonly showEval = input(false);
  /** Wann die Partie zuletzt kam und „jetzt" — für die laufende Uhr der Seite am Zug. */
  readonly receivedAt = input(0);
  readonly now = input(0);
  /** Zusatz (hinzugefügte Bretter: Begegnung bzw. Turnier): eigene Zeile unter dem Kopf; Vollbild, großes und kleines Brett neben „Brett n“. */
  readonly caption = input<string | null>(null);
  /** Zusatzzeile auch ohne Zusatz freihalten (ein anderes Brett im selben Raster hat einen). */
  readonly reserveSub = input(false);
  /** Zeigt ein ✕ zum Herausnehmen (hinzugefügte Bretter). */
  readonly removable = input(false);
  /** Link aufs Analysebrett (RookHub, neuer Tab); `null` = kein Knopf (z. B. ohne Partnerseite auf localhost). */
  readonly analysisUrl = input<string | null>(null);
  /** „Besten Zug zeigen“ (1.030.0): Pfeil + SAN des besten Zugs der Bewertung — nur mit Engine-Balken. */
  readonly showBest = input(false);
  /** Aufblitzen (1.042.0): die Seite setzt es für 3 s (`LIVE_FLASH_MS`) nach einem Ergebnis bzw. Bewertungssprung. */
  readonly flash = input<LiveAlert | null>(null);
  readonly remove = output<void>();
  /** „Brett drehen“ gedrückt — die Seite merkt es je Partie und gibt das neue `flipped` herein. */
  readonly turn = output<void>();
  /** Von Hand gedreht (gegen die Vorgabe) — nur für `aria-pressed`. */
  readonly turned = input(false);
  /** Lichess-Runde der Partie — fürs PGN (Zugliste) im Vollbild; ohne bleibt die Zugliste leer. */
  readonly roundId = input<string | null>(null);
  /** FIDE-ID des Spielers, dem diese Ansicht folgt (`?fide=`, `?player=`, verfolgte Spieler): seine feste Engine wandert in die nächste Runde mit. */
  readonly followFide = input<string | null>(null);

  /** Großes Brett der Seite (Seitenteil daneben/darunter) bzw. kleines Brett darunter (1.120.0). */
  readonly main = input(false);
  readonly compact = input(false);
  readonly pick = output<void>();
  /** Normale Karte: der Zusatz steht in eigener Zeile (Vollbild/großes Brett: Platz im Kopf; kleines Brett: niedrig halten). */
  readonly subRow = computed(() => !this.fs() && !this.main() && !this.compact());

  private readonly auth = inject(AuthService);
  get loggedIn(): boolean { return this.auth.isLoggedIn; }

  private readonly engines = inject(LiveBoardEnginesService);
  /** Feste Engine dieses Bretts (1.119.0): Wahl (je Gerät) und Rechenstand. */
  readonly pinned = new PinnedBoard();
  readonly pinTarget = computed(() => ({ roundId: this.roundId(), gameId: this.game().id, fide: this.followFide() }),
    { equal: (a, b) => a.roundId === b.roundId && a.gameId === b.gameId && a.fide === b.fide });
  readonly pin = computed(() => this.game().finished ? null : this.engines.pinOf(this.pinTarget()));
  readonly pinnable = computed(() => !this.game().finished && !this.study());
  /** Balken an, aber (noch) kein Wert: die Zeile steht mit „Keine Bewertung“ da — auch bei einer fertigen Partie. */
  readonly noEval = computed(() => this.showEval() && !this.evalLine() && !this.study() && !this.pin());
  /** Fußzeile der Karte: mit Balken immer (kein Sprung, wenn der erste Wert kommt), sonst nur mit fester Engine. */
  readonly footOn = computed(() => this.evalLine() || this.noEval() || (this.pinnable() && !!this.pin()));
  private releaseFocus?: () => void;
  private shareSub?: Subscription;
  /** Wusste das Seitenteil beim letzten Abgleich von einer festen Engine? */
  private studyPinned = false;

  /** Analyse-Link: in der installierten App im selben Fenster, sonst neuer Tab. */
  readonly linkTarget = analysisLinkTarget();

  /**
   * „Gemeinsam analysieren“ (1.085.0): RookHubs `/analysis/room/new` mit derselben Partie (`live=`) bis zum Zug, den das
   * Vollbild gerade zeigt (`ply`; eigene Züge im Vollbild zählen nicht). Der Raum entsteht auf RookHubs Domain — nur dort
   * gehören Teilnehmer-Kennung und Schlüssel dem, der ihn anlegt. `null` = kein Analyse-Link (kein Knopf).
   */
  roomUrl(): string | null {
    const url = this.analysisUrl();
    if (!url || !url.includes('/analysis?')) return null;
    const st = this.study();
    const ply = st ? st.index() + 1 : this.game().plies;
    return url.replace('/analysis?', '/analysis/room/new?') + (ply >= 0 ? `&ply=${ply}` : '');
  }

  private readonly service = inject(LiveBoardsService);
  /** Vollbild-Ansicht offen (1.036.0). */
  readonly fs = signal(false);
  /** Nachspielen/Engine/eigene Züge — nur solange das Vollbild offen ist. */
  readonly study = signal<LiveStudy | null>(null);
  readonly pgnState = signal<'loading' | 'ok' | 'error'>('loading');
  /** Quer und breit genug: Seitenteil neben dem Brett statt darunter. */
  readonly wide = signal(false);
  private readonly cardEl = viewChild<ElementRef<HTMLElement>>('card');
  /** Die Karte war wirklich im Element-Vollbild — verlässt der Browser es (Esc), schließt die Ansicht mit. */
  private realFs = false;
  private pgnTimer: ReturnType<typeof setTimeout> | null = null;
  /** Laufender Abruf der Zugliste — gehört dem offenen Stand und endet mit ihm. */
  private pgnSub: Subscription | null = null;
  private offFs?: () => void;
  private wideQuery: MediaQueryList | null = null;
  private readonly onWide = () => this.wide.set(!!this.wideQuery?.matches);

  /** Brett zeigt genau die Live-Stellung (außerhalb des Vollbilds immer). */
  readonly atLive = computed(() => this.study()?.atLive() ?? true);
  readonly boardFen = computed(() => this.study()?.fen() ?? this.game().fen);
  readonly boardLastMove = computed(() => { const st = this.study(); return st ? st.lastMove() : this.lastMove(); });
  /** Balken: wie bisher mit dem Schalter der Seite; im Vollbild auch, solange die Browser-Engine rechnet (dann ihr Wert). */
  readonly barOn = computed(() => this.showEval() || !!this.pin() || !!this.study()?.engineOn());
  /** Wertzeile der Übertragung/Server-Engine — die feste Engine zeigt ihren eigenen Wert. */
  readonly evalLine = computed(() => this.showEval() && !!this.evalLabel() && this.atLive() && !this.study()?.engineOn() && !this.pin());

  readonly topPlayer = computed<LivePlayer>(() => this.flipped() ? this.game().white : this.game().black);
  readonly bottomPlayer = computed<LivePlayer>(() => this.flipped() ? this.game().black : this.game().white);
  readonly lastMove = computed(() => lastMovePair(this.game().lastMove));
  /** Der Balken hält nach einem Zug den letzten Wert, bis für die neue Stellung einer da ist (Wunsch 2026-11-26: kein
   *  Leerlauf/Ausschlag direkt nach dem Zug). Eine neue Partie auf der Karte beginnt leer; ein Matt wird nicht gehalten
   *  (Zug zurückgenommen: sonst stünde das Ergebnis der falschen Seite da). */
  readonly shownEval = linkedSignal<{ id: string; eval: LiveEval | null }, LiveEval | null>({
    source: () => ({ id: this.game().id, eval: this.game().eval }),
    computation: (src, prev) => src.eval ?? (prev && prev.source.id === src.id && !isMated(prev.value) ? prev.value : null),
  });
  /** Wie {@link shownEval}, aber die feste Engine geht vor, sobald sie für die aktuelle Stellung einen Wert hat. */
  private readonly boardEval = linkedSignal<{ id: string; eval: LiveEval | null }, LiveEval | null>({
    source: () => {
      const own = this.pin() ? this.pinned.eval() : null;
      return { id: this.game().id, eval: own ? { ...own, source: 'engine', depth: null } : this.game().eval };
    },
    computation: (src, prev) => src.eval ?? (prev && prev.source.id === src.id && !isMated(prev.value) ? prev.value : null),
  });
  /** Wert des Balkens: Browser-Engine (Vollbild, an) → ihre beste Linie; abseits der Live-Stellung ohne sie leer. */
  readonly barEval = computed<LiveEval | null>(() => {
    const st = this.study();
    if (st?.engineOn()) { const t = st.session.topEval(); return t ? { ...t, source: 'engine', depth: st.session.depth() } : null; }
    if (this.atLive()) return this.boardEval();
    const own = this.pin() ? this.pinned.eval() : null;
    return own ? { ...own, source: 'engine', depth: null } : null;
  });
  readonly share = computed(() => whiteShare(this.barEval(), whiteToMove(this.boardFen())));
  readonly evalLabel = computed(() => evalText(this.shownEval(), this.game().whiteToMove));
  /** Rechentiefe hinter dem Wert; bei Matt auf dem Brett steht dort das Ergebnis, ohne Tiefe. */
  readonly evalDepth = computed(() => isMated(this.shownEval()) ? null : this.shownEval()?.depth);
  /** Zugnummer aus den Halbzügen: läuft die Partie, der Zug am Brett (`plies/2 + 1`), fertig der letzte gespielte; vor dem ersten Zug nichts. */
  readonly moveNo = computed(() => liveMoveNumber(this.game()));
  /** Bester Zug NUR aus der Bewertung der aktuellen Stellung (`game().eval`) — der nach einem Zug gehaltene alte Wert
   *  (`shownEval`) zeigt keinen Pfeil, der gehörte zur Stellung davor. */
  readonly best = computed(() => this.showEval() && this.showBest() && !this.game().finished
    ? liveBestMove(this.game().fen, this.game().eval?.best) : null);
  readonly bestArrows = computed<BoardArrow[]>(() => {
    const st = this.study();
    if (st?.engineOn()) return st.arrows();
    const own = this.pin() && (st || this.showBest()) ? liveBestMove(this.boardFen(), this.pinned.best()) : null;
    const b = own ?? (this.atLive() ? this.best() : null);
    return b ? [{ from: b.from, to: b.to, brush: 'blue' }] : [];
  });
  readonly bestSan = computed(() => {
    const b = this.best();
    return b ? localizeSan(b.san, this.translate.getCurrentLang()) : null;
  });
  /** „Nur ein Zug“ (1.033.0) — nur zur Bewertung der AKTUELLEN Stellung (nicht zum gehaltenen alten Wert), nur mit Balken,
   *  nur laufende Partie; gilt für die Seite am Zug. Die Regel rechnet der Server (`onlyMove`). */
  readonly onlyMove = computed(() => this.showEval() && !this.game().finished && this.game().eval?.onlyMove === true);
  /** Tooltip-Werte (Weiß-Sicht wie die Wertzeile): „bester +0.3, nächstbester −1.2“. */
  readonly onlyMoveTip = computed(() => {
    const { eval: ev, whiteToMove: white } = this.game();
    return { best: evalText(ev, white), second: evalText(ev ? { ...ev, cp: ev.secondCp ?? null, mate: ev.secondMate ?? null } : null, white) };
  });
  readonly resultText = computed(() => resultLabel(this.game().result));

  /** Lage des gezeichneten Bretts (cg-board) in der Brettzeile — Balkenhöhe und -versatz. */
  readonly boardBox = signal<{ top: number; left: number; height: number } | null>(null);
  private readonly cgHost = viewChild<ElementRef<HTMLElement>>('cg');

  constructor() {
    const destroyRef = inject(DestroyRef);
    afterNextRender(() => {
      if (typeof ResizeObserver === 'undefined') return;
      const observed = new Set<Element>();
      const ro = new ResizeObserver(() => this.measureBoard(ro, observed));
      const host = this.cgHost()?.nativeElement;
      if (host) { ro.observe(host); observed.add(host); }
      this.measureBoard(ro, observed);
      destroyRef.onDestroy(() => ro.disconnect());
    });
    // Live-Ereignisse in die Vollbild-Ansicht: passt der Zug nicht an die Zugliste, das PGN neu holen (gebündelt).
    effect(() => {
      const g = this.game();
      const st = this.study();
      if (!st) return;
      untracked(() => { if (st.update(g) === 'stale' && st.loaded()) this.schedulePgn(); });
    });
    // Feste Engine: neuer Zug → neue Stellung; Partie zu Ende oder „Keine“ → Schluss.
    effect(() => {
      const pin = this.pin();
      const fen = this.boardFen();
      const st = this.study();
      const lines = st?.session.lineSlots();
      untracked(() => {
        // EINE Rechnung je Brett: mit fester Engine ruht die Browser-Engine des Seitenteils, ohne gilt die gemerkte Wahl.
        if (st && !!pin !== this.studyPinned) { this.studyPinned = !!pin; st.setEngine(!pin && readLiveFsPrefs().engine); }
        this.engines.update(this.pinned, pin, fen, lines, !!st);
      });
    });
    effect(() => {
      const main = this.main();
      untracked(() => { if (main) this.openStudy(); else if (!this.fs()) this.closeStudy(); });
    });
    // Engine im Link (1.133.0): das große Brett schreibt die Marke seiner Engine in die Adresse — wer sie kopiert und weitergibt,
    // gibt die Engine für diese Partie mit (auch an Gäste). Browser/keine Engine → Parameter heraus.
    effect(() => {
      if (!this.main()) return;
      const pin = this.pin();
      const round = this.roundId();
      const id = this.game().id;
      untracked(() => {
        this.shareSub?.unsubscribe();
        const share = this.engines.shareFor(round, id, pin);
        if (share !== 'keep') this.shareSub = share.subscribe(t => { if (this.main()) this.engines.publishShare(t); });
      });
    });
    destroyRef.onDestroy(() => { this.shareSub?.unsubscribe(); this.leaveFs(); this.closeStudy(); this.engines.release(this.pinned); });
  }

  /** Vollbild-Knopf des Bretts: Karte groß, Zugliste + Engine dazu. */
  openFs(): void {
    if (this.fs()) return;
    this.openStudy();
    this.releaseFocus = this.engines.focusOn(this.pinned);
    this.fs.set(true);
    this.watchWide();
    const el = this.cardEl()?.nativeElement;
    if (el && fullscreenSupported()) {
      this.offFs = onFullscreenChange(() => {
        const now = isFullscreen(el);
        if (now) this.realFs = true;
        else if (this.realFs) this.closeFs();
      });
      requestFullscreen(el).catch(() => { /* abgelehnt: die Karte deckt das Fenster trotzdem ab */ });
    }
    queueMicrotask(() => el?.focus({ preventScroll: true }));
  }

  /** Nachspielen/Engine/eigene Züge einschalten (großes Brett und Vollbild teilen sich EINEN Stand). */
  private openStudy(): void {
    if (this.study()) return;
    const prefs = readLiveFsPrefs();
    this.studyPinned = !!this.pin();
    const st = new LiveStudy(undefined, { ...prefs, engine: prefs.engine && !this.studyPinned });
    st.update(this.game());
    this.study.set(st);
    this.watchWide();
    this.loadPgn();
  }

  private closeStudy(): void {
    if (this.pgnTimer) { clearTimeout(this.pgnTimer); this.pgnTimer = null; }
    this.pgnSub?.unsubscribe();
    this.pgnSub = null;
    this.wideQuery?.removeEventListener?.('change', this.onWide);
    this.wideQuery = null;
    this.study()?.destroy();
    this.study.set(null);
  }

  /** Seitenteil neben dem Brett: im Vollbild quer, in der Seite erst ab 900 px Breite. */
  private watchWide(): void {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    this.wideQuery?.removeEventListener?.('change', this.onWide);
    this.wideQuery = window.matchMedia(this.fs() ? '(orientation: landscape) and (min-width: 600px)' : '(min-width: 900px)');
    this.onWide();
    this.wideQuery.addEventListener?.('change', this.onWide);
  }

  closeFs(): void {
    if (!this.fs()) return;
    const wasReal = this.realFs && isFullscreen(this.cardEl()?.nativeElement);
    this.leaveFs();
    this.fs.set(false);
    if (this.main()) this.watchWide(); else this.closeStudy();
    if (wasReal) exitFullscreen().catch(() => { /* schon draußen */ });
  }

  /** PGN der Partie holen (Zugliste); ohne Lichess-Runde bleibt nur die Live-Stellung. */
  loadPgn(): void {
    const st = this.study();
    const round = this.roundId();
    if (!st) return;
    if (!round) { this.pgnState.set('error'); return; }
    if (this.pgnSub && !this.pgnSub.closed) return;
    if (!st.loaded()) this.pgnState.set('loading');
    this.pgnSub = this.service.pgn(round, this.game().id).subscribe({
      next: pgn => this.pgnState.set(st.loadPgn(pgn) ? 'ok' : 'error'),
      error: () => { if (!st.loaded()) this.pgnState.set('error'); },
    });
  }

  /** Tasten im Vollbild und am großen Brett: ←/→ Zug zurück/vor, Pos1/Ende, Esc schließt (auch ohne Element-Vollbild). */
  onKey(e: KeyboardEvent): void {
    const st = this.study();
    if (!st) return;
    if (this.fs() && e.key === 'Escape') { e.preventDefault(); this.closeFs(); return; }
    if (!isBoardHotkey(e)) return;
    switch (e.key) {
      case 'ArrowLeft': st.prev(); break;
      case 'ArrowRight': st.next(); break;
      case 'Home': st.first(); break;
      case 'End': st.last(); break;
      default: return;
    }
    e.preventDefault();
  }

  private schedulePgn(): void {
    if (this.pgnTimer) return;
    this.pgnTimer = setTimeout(() => { this.pgnTimer = null; this.loadPgn(); }, 1500);
  }

  private leaveFs(): void {
    this.offFs?.(); this.offFs = undefined;
    this.realFs = false;
    this.releaseFocus?.();
    this.releaseFocus = undefined;
  }

  /** Misst cg-board relativ zur Brettzeile; beobachtet es zusätzlich, sobald Chessground es angelegt hat. */
  measureBoard(ro?: ResizeObserver, observed?: Set<Element>): void {
    const host = this.cgHost()?.nativeElement;
    const board = host?.querySelector('cg-board') as HTMLElement | null;
    if (!host || !board) return;
    if (ro && observed && !observed.has(board)) { ro.observe(board); observed.add(board); }
    const h = board.getBoundingClientRect();
    const row = host.getBoundingClientRect();
    if (h.height <= 0) return;
    // Gemessen wird in Bildschirm-px, gesetzt in CSS-px der (mit der UI-Größe gezoomten) Karte; auf 1/100 px statt ganze,
    // sonst stünde der Balken bei UI-Größe 200 % wieder bis zu 1 px daneben.
    const css = (px: number) => Math.round(px / uiZoomFactor() * 100) / 100;
    // `left`: das Brett sitzt mittig in seinem Platz (snappedBoardWidth), der Schleier muss ihm folgen.
    const next = { top: css(h.top - row.top), left: css(h.left - row.left), height: css(h.height) };
    const cur = this.boardBox();
    if (!cur || cur.top !== next.top || cur.left !== next.left || cur.height !== next.height) this.boardBox.set(next);
  }

  title(p: LivePlayer): string | null { return chessTitle(p.title); }

  /** Die Seite (Weiß = true) ist am Zug — und die Partie läuft. */
  toMove(white: boolean): boolean { return !this.game().finished && this.game().whiteToMove === white; }

  clock(white: boolean): string | null {
    const s = shownClock(this.game(), white, this.receivedAt(), this.now() || this.receivedAt());
    return s === null ? null : formatSecondsClock(s);
  }
}
