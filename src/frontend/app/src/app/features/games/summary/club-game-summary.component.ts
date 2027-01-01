import { ChangeDetectionStrategy, Component, Injector, OnInit, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { GoldIconComponent } from '../../../shared/gold-icon/gold-icon.component';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatDialog } from '@angular/material/dialog';
import { BreakpointObserver } from '@angular/cdk/layout';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { Observable, Subscription, forkJoin, map, switchMap } from 'rxjs';
import { ChessBoardComponent, BoardArrow } from '../../../shared/pgn-viewer/chess-board.component';
import { LoadErrorComponent } from '../../../shared/load-error/load-error.component';
import { ShareUnavailableComponent } from '../../../shared/share-unavailable/share-unavailable.component';
import { PreferencesService } from '../../../core/preferences.service';
import { GamesService, SharedGame } from '../games.service';
import { GameActionsService } from '../game-actions.service';
import { IconLabelDirective } from '../../../shared/icon-label/icon-label.directive';
import { AuthService } from '../../../core/auth.service';
import { MenuService } from '../../../core/menu.service';
import { SnackbarService } from '../../../core/snackbar.service';
import { MaximNoteComponent } from '../../../shared/maxims/maxim-note.component';
import { ClubGameSummary, ClubGameSummaryService, EbookSuggestionInfo, SummarySource, exerciseSolvable } from './club-game-summary.service';
import { ClubSummaryLinkComponent } from './club-summary-link.component';
import { SummaryLanguageBarComponent } from './summary-language-bar.component';
import { SummaryLanguageService } from './summary-language.service';
import { summaryNotation } from '../explanation-lines';
import { SummaryGameBoardComponent, SummaryJump } from './summary-game-board.component';
import { SummaryBoardSheetComponent } from './summary-board-sheet.component';
import { SummaryEvalFrameComponent } from './summary-eval-frame.component';
import { BoardEval, SummaryEvalIndex, evalAt, summaryEvalIndex } from './summary-evals.util';
import type { GameEvals } from '../game-review.util';
import { InlineBoardJump, SummaryInlineBoardComponent } from './summary-inline-board.component';
import { InlineBoardLayout, followsGame, inlineBoardLayout } from './summary-inline-board.util';
import { SanPipe } from '../../../shared/chess/san.pipe';
import type { LiveMove } from '../live-engine-session';
import { MarkOrigin } from '../../../shared/mark-position/marked-positions.service';
import { GameTextPart, gameHeadingIndex, mergeGameSection } from './summary-game-text.util';
import { DiagramSpec, InlinePart, MASTER_GAME_PATH, SummaryBlock, gameMovePairs, gamePositions, moveLabel, linkSummaryMoves, summaryMoveText, parseInline, parseSummary, positionsOf, visibleSummaryBlocks, withGameBlock, withGameBlockUnder, withoutRedThread } from './summary-markdown.util';
import { SpokenMovesDirective } from '../../../shared/chess/spoken-moves.directive';
import { formatResult } from '../../../shared/format/result';

/** Unter dieser Breite steht das Seitenbrett unter dem Text (Spalten erst ab 900 px). */
const NARROW = '(max-width: 899.98px)';

/** Ein fertig aufgelöstes Diagramm: Stellung, letzter Zug, Pfeile, Blickrichtung. */
interface ResolvedDiagram {
  fen: string;
  lastMove?: [string, string];
  arrows: BoardArrow[];
  flipped: boolean;
  label: string;
  caption?: InlinePart[];
}

/**
 * Zusammenfassung einer Vereinspartie als eigene Seite (0.913.0, `/club-games/:id/summary`). Text von Claude (Markdown),
 * Diagramme der Schlüsselstellungen aus ```diagram-Blöcken: `ply` = Stellung nach so vielen Halbzügen DIESER Partie
 * (die FEN rechnet die Seite selbst — kein erfundenes Brett), `fen` für eine Stellung aus einer Variante.
 */
@Component({
  selector: 'app-club-game-summary',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [GameActionsService],
  imports: [GoldIconComponent, SpokenMovesDirective, SummaryLanguageBarComponent, DatePipe, NgTemplateOutlet, RouterLink, MatButtonModule, MatCardModule, MatIconModule, MatMenuModule, MatProgressSpinnerModule, TranslatePipe, IconLabelDirective,
    ChessBoardComponent, LoadErrorComponent, ShareUnavailableComponent, ClubSummaryLinkComponent, SummaryGameBoardComponent, SummaryInlineBoardComponent, SummaryEvalFrameComponent, MaximNoteComponent, SanPipe],
  template: `
    <div class="summary-page" [class.with-board]="hasBoard()">
      @if (loading()) {
        <div class="center"><mat-spinner diameter="40"></mat-spinner></div>
      } @else if (notFound()) {
        <!-- Ungültiger oder gelöschter Link (404): kein „Wiederholen“ — das brächte dasselbe Ergebnis. Wie die
             Partieseite selbst (shared-game, a1-rk-vereinspartie-fehler-sackgasse); andere Fehler bleiben unten. -->
        <!-- UI-Sweep 2026-11-10 (d10-rk-zusammenfassung-ladefehler-sackgasse): 403 = Sperrkarte mit Grund und Weg zur Startseite
             statt „Wiederholen“, das bei fehlendem Vereinszugang nie hilft (DESIGN 2 Grundsatz 10, 5.11). -->
        <!-- d13-rk-zusammenfassung-sperrkarte-eigene-form: die gemeinsame Karte (40-px-Symbol, umrandete Knöpfe, DESIGN 5.10). -->
        <app-share-unavailable [icon]="locked() ? 'lock' : 'link_off'" [textKey]="notFoundKey()" [showHome]="locked() || !own">
          @if (!locked() && own) {
            <a mat-stroked-button routerLink="/games" class="to-games">{{ 'games.toMyGames' | translate }}</a>
          }
        </app-share-unavailable>
      } @else if (failed()) {
        <mat-card class="load-card"><app-load-error [messageKey]="'games.loadError'" (retry)="load()" /></mat-card>
      } @else if (game(); as g) {
        <div class="summary-layout">
        <mat-card class="summary-card">
          <div class="head">
            <!-- Anonymer Link (/ga/:token/summary): keine Partieseite dahinter — kein Zurück-Pfeil, kein „Zur Partie“, und die
                 Namen kennt die Seite gar nicht (der Server schickt keine): im Kopf stehen „Weiß – Schwarz“. -->
            @if (anonToken === null) {
              <a mat-icon-button [routerLink]="gameLink()" class="back" [attr.aria-label]="'common.back' | translate">
                <mat-icon>arrow_back</mat-icon>
              </a>
            }
            <div class="head-main">
              <!-- Elo beider Spieler gleich oben (1.051.0, Wunsch 2026-11-29): „Binder, Moriz (2212) – Shengelia, David (2503)“. -->
              <span class="players"><span class="pl"><strong>{{ anonToken !== null ? ('games.review.white' | translate) : (g.white || '?') }}</strong>@if (eloOf(g, 'white'); as e) {<span class="elo"> ({{ e }})</span>}</span> – <span class="pl"><strong>{{ anonToken !== null ? ('games.review.black' | translate) : (g.black || '?') }}</strong>@if (eloOf(g, 'black'); as e) {<span class="elo"> ({{ e }})</span>}</span><!--
             -->@if (resultText(); as r) {<span class="gap">&ngsp;</span><span class="result">{{ r }}</span> }</span>
              <span class="meta rh-dots"><span>{{ 'games.summary.title' | translate }}</span>@if (summary()?.doneAt) {<span>{{ summary()!.doneAt | date:'mediumDate' }}</span>}</span>
            </div>
            <!-- Hülle: ab 600 px brechen Knöpfe und ⋮ nur gemeinsam um (DESIGN 5.5). -->
            <div class="head-end">
            <div class="head-actions" [class.menu-only]="canShareClub() && !isAdmin">
              @if (anonToken === null) {
                <a mat-stroked-button [routerLink]="gameLink()" class="to-game" [class.in-menu]="canShare() || canShareClub()">
                  <mat-icon>sports_esports</mat-icon> {{ 'games.summary.toGame' | translate }}
                </a>
              }
              <!-- UI-Sweep 2026-11-10 (d10-rk-zusammenfassung-anfordern-textknopf): ohne Text steht „Anfordern“ als Hauptknopf im Leerzustand. -->
              @if (summary()?.markdown && !readOnly) { <app-club-summary-link [gameId]="gameId" [allowAgain]="true" [kind]="own ? 'own' : 'club'" /> }
            </div>
            <!-- ⋮ (Wunsch 2026-11-15, DESIGN 5.5): Teilen der Zusammenfassung — nur angemeldet auf der eigenen Seite bzw. der
                 Vereinspartie, und nur, wenn der geteilte Link auch einen Text zeigt. Reihenfolge Navigieren → Teilen → Widerrufen. -->
            @if (canShare() || canShareClub()) {
              <button mat-icon-button class="summary-menu" [matMenuTriggerFor]="summaryMenu" [appIconLabel]="'common.moreActions' | translate">
                <mat-icon>more_vert</mat-icon>
              </button>
              <mat-menu #summaryMenu="matMenu">
                <a mat-menu-item class="menu-to-game" [routerLink]="gameLink()">
                  <mat-icon>sports_esports</mat-icon><span>{{ 'games.summary.toGame' | translate }}</span>
                </a>
                <button mat-menu-item class="share-item" [disabled]="sharing()" (click)="own ? share() : shareClub()">
                  <mat-icon>share</mat-icon><span>{{ 'games.summary.shareLink' | translate }}</span>
                </button>
                @if (canShare()) {
                  <button mat-menu-item class="share-anon-item" [disabled]="sharing()" (click)="shareAnon()">
                    <mat-icon>visibility_off</mat-icon><span>{{ 'games.summary.shareAnon' | translate }}</span>
                  </button>
                  <button mat-menu-item class="revoke-share" (click)="revokeShare()">
                    <mat-icon>link_off</mat-icon><span>{{ 'games.revokeShare' | translate }}</span>
                  </button>
                }
              </mat-menu>
            }
            </div>
          </div>
          @if (summary()?.stale) {
            <p class="note stale"><mat-icon>info</mat-icon> {{ 'games.summary.stale' | translate }}</p>
          }
          <!-- 1.150.0: Text in einer anderen Sprache als der des Lesers → Hinweis + „Auf <Sprache> anfordern“ bzw. Stand der Übersetzung. -->
          @if (summary(); as s) {
            @if (want(); as w) {
              <app-summary-language-bar [summary]="s" [want]="w" [kind]="own ? 'own' : 'club'" [gameId]="gameId"
                                        [canRequest]="!readOnly && loggedIn" (refresh)="reloadSummary()" />
            }
          }
          @if (!summary()?.markdown) {
            <!-- UI-Sweep 2026-11-10 (d10-rk-zusammenfassung-karte-ohne-polster): Leerzustand nach DESIGN 5.10 statt Fließtext an der Kante. -->
            <div class="empty-state empty">
              <app-gold-icon name="analysis" />
              <p>{{ 'games.summary.none' | translate }}</p>
              @if (!readOnly) {
                <app-club-summary-link [gameId]="gameId" [kind]="own ? 'own' : 'club'" [prominent]="true" />
              }
            </div>
          } @else {
            <article class="summary-text">
              <!-- Roter Faden (Wunsch 2026-11-25): ganz oben — hinter dem Titel des Texts (# Weiß – Schwarz), sonst als Erstes. -->
              @if (!redThreadAfterTitle()) { <ng-container *ngTemplateOutlet="redThreadBox" /> }
              @for (b of shownBlocks(); track $index) {
                @switch (b.kind) {
                  @case ('heading') {
                    @if (b.level === 1) { <h1><ng-container *ngTemplateOutlet="inline; context: { $implicit: b.parts }" /></h1> }
                    @else if (b.level === 2) { <h2><ng-container *ngTemplateOutlet="inline; context: { $implicit: b.parts }" /></h2> }
                    @else { <h3><ng-container *ngTemplateOutlet="inline; context: { $implicit: b.parts }" /></h3> }
                  }
                  @case ('paragraph') {
                    <p><ng-container *ngTemplateOutlet="inline; context: { $implicit: b.parts, block: $index }" /></p>
                    <ng-container *ngTemplateOutlet="inlineBoard; context: { $implicit: $index }" />
                  }
                  @case ('quote') { <blockquote><ng-container *ngTemplateOutlet="inline; context: { $implicit: b.parts }" /></blockquote> }
                  @case ('rule') { <hr /> }
                  @case ('game') {
                    <!-- „Die Partie“ (Wunsch 2026-11-13): ganze Zugfolge aus dem PGN, jeder Halbzug ein Zug-Knopf; Paare brechen nie in sich um. -->
                    <section class="game-moves">
                      @if (!b.bare) { <h2>{{ 'games.summary.theGame' | translate }}</h2> }
                      <p class="game-line">@for (pair of gameMoves(); track $index) {<span class="gm-pair"><span class="gm-no">{{ pair.number }}</span>@for (m of pair.moves; track m.ply) {<button type="button" class="gm" appSpokenMoves [class.gm-on]="m.ply === boardPly()" [attr.aria-current]="m.ply === boardPly() ? 'step' : null" (click)="showGamePly(m.ply)">{{ m.san | san }}</button>}</span>}@if (resultText(); as r) {<span class="gm-result">{{ r }}</span>}</p>
                    </section>
                  }
                  @case ('gameText') {
                    <!-- Verschmolzener Abschnitt „Die Partie“ (Wunsch 2026-11-14): Partiezüge fett im Text, Varianten in Klammern kleiner und gedämpft. -->
                    @let block = $index;
                    <p class="game-text">@for (seg of b.segments; track $index) {@if (seg.variation) {<span class="gt-var"><ng-container *ngTemplateOutlet="gameParts; context: { $implicit: seg.parts, block }" /></span>} @else {<ng-container *ngTemplateOutlet="gameParts; context: { $implicit: seg.parts, block }" />}}</p>
                    <ng-container *ngTemplateOutlet="inlineBoard; context: { $implicit: block }" />
                  }
                  @case ('maxim') { <app-maxim-note class="maxim" [text]="b.value" /> }
                  @case ('book') {
                    @if (books().get(b.id); as info) {
                      <div class="book">
                        <div class="book-title">
                          @if (info.accessible) { <a [routerLink]="['/ebooks', info.id]"><strong>{{ info.title }}</strong></a> }
                          @else { <strong>{{ info.title }}</strong> }
                          @if (info.author) { <span> — {{ info.author }}</span> }
                          @if (info.year) { <span> ({{ info.year }})</span> }
                        </div>
                        @if (justBlocked().has(b.id)) {
                          <p class="book-why">{{ 'games.summary.neverSuggestDone' | translate }}
                            <button mat-button (click)="setBlocked(b.id, false)">{{ 'common.undo' | translate }}</button></p>
                        } @else {
                          <p class="book-why"><ng-container *ngTemplateOutlet="inline; context: { $implicit: b.whyParts ?? [{ text: b.why }] }" /></p>
                          @if (loggedIn) {
                            <button mat-button class="never" (click)="setBlocked(b.id, true)">
                              <mat-icon>block</mat-icon> {{ 'games.summary.neverSuggest' | translate }}
                            </button>
                          }
                        }
                      </div>
                    }
                  }
                  @case ('list') {
                    @if (b.ordered) {
                      <ol>@for (it of b.items; track $index) { <li><ng-container *ngTemplateOutlet="inline; context: { $implicit: it }" /></li> }</ol>
                    } @else {
                      <ul>@for (it of b.items; track $index) { <li><ng-container *ngTemplateOutlet="inline; context: { $implicit: it }" /></li> }</ul>
                    }
                  }
                  @case ('table') {
                    <div class="table-scroll"><table>
                      <thead><tr>@for (c of b.head; track $index) { <th><ng-container *ngTemplateOutlet="inline; context: { $implicit: c }" /></th> }</tr></thead>
                      <tbody>@for (r of b.rows; track $index) { <tr>@for (c of r; track $index) { <td><ng-container *ngTemplateOutlet="inline; context: { $implicit: c }" /></td> }</tr> }</tbody>
                    </table></div>
                  }
                  @case ('diagram') {
                    @if (diagram(b.spec); as d) {
                      <figure class="diagram">
                        <div class="diagram-board">
                          <!-- Bewertung der Partiestellung (Wunsch 2026-11-30); eine Stellung, die in der Partie nicht vorkommt, bekommt keine. -->
                          <app-summary-eval-frame [value]="evalOf(d.fen)" [flipped]="d.flipped !== dBoard.turned()">
                            <app-chess-board #dBoard [fen]="d.fen" [lastMove]="d.lastMove" [arrows]="d.arrows" [flipped]="d.flipped" />
                          </app-summary-eval-frame>
                        </div>
                        <figcaption>
                          @if (d.label) { <strong>{{ d.label | san:'text' }}</strong> }
                          @if (d.caption) { <ng-container *ngTemplateOutlet="inline; context: { $implicit: d.caption }" /> }
                          @if (b.spec.ply !== undefined) {
                            @if (anonToken === null) { <a [routerLink]="gameLink()" [queryParams]="{ ply: b.spec.ply }" class="to-ply">{{ 'games.summary.showInGame' | translate }}</a> }
                            @if (hasBoard()) {
                              <button type="button" class="to-board" (click)="showOnBoard({ ply: b.spec.ply, flipped: d.flipped !== dBoard.turned() })">{{ 'games.summary.showOnBoard' | translate }}</button>
                            }
                          }
                        </figcaption>
                      </figure>
                    }
                  }
                }
                @if ($index === 0 && redThreadAfterTitle()) { <ng-container *ngTemplateOutlet="redThreadBox" /> }
              }
            </article>
            <!-- „Taktiken trainieren“ (Wunsch 2026-11-14): die Aufgaben dieser Partie als Kapitel im Kurs „Persönliche Taktiken“ — nur
                 angemeldet mit Zugang zu den Kursen und nur, wenn die Partie lösbare Aufgaben hat. Die Übersicht der Aufgaben
                 darüber ist seit 0.973.0 weg (Wunsch 2026-11-14), der Knopf steht für sich hinter dem Text. -->
            @if (canTrain() && trainable()) {
              <div class="train">
                <button mat-stroked-button type="button" class="train-btn" [disabled]="training()" (click)="trainTactics()">
                  <mat-icon>school</mat-icon> {{ 'games.summary.exercises.train' | translate }}
                </button>
                <p class="train-hint">{{ 'games.summary.exercises.trainHint' | translate }}</p>
              </div>
            }
            @if (summary()?.model) { <p class="note model">{{ 'games.summary.writtenBy' | translate: { model: summary()!.model } }}</p> }
          }
        </mat-card>
        @if (hasBoard()) { <app-summary-game-board [pgn]="g.pgn" [flipped]="g.ownerSide === 'black'" [markSource]="markSource" [evals]="evalIndex()" /> }
        </div>
      }
    </div>

    <!-- Der rote Faden als abgesetzter Kernsatz (DESIGN 8.1, Partie-Zusammenfassung): Akzentleiste links, leicht getönte Fläche,
         etwas größere Schrift. Der Text beginnt selbst mit „Der rote Faden …“ — deshalb keine eigene Überschrift. -->
    <ng-template #redThreadBox>
      @if (redThreadParts(); as parts) {
        <aside class="red-thread"><p><ng-container *ngTemplateOutlet="inline; context: { $implicit: parts }" /></p></aside>
      }
    </ng-template>

    <!-- Text ohne Leerraum drumherum: Leerzeichen um die Interpolation im Template machten „( 45.Ta1“ und „61.Kxg5 .“ (Partie 243). -->
    <!-- Brett im Fließtext (Wunsch 2026-11-28): nur unter 900 px, wo das Seitenbrett erst hinter dem Text steht. -->
    <ng-template #inlineBoard let-i>
      @if (inlineJump(i); as j) {
        <app-summary-inline-board class="inline-board" [rootFen]="rootFen()" [jump]="j" [game]="gameLine()" [flipped]="game()?.ownerSide === 'black'" [evals]="evalIndex()"
                                  (open)="openInline($event)" />
      }
    </ng-template>

    <ng-template #inline let-parts let-block="block">
      @for (p of parts; track $index) {
        @if (p.link) { <ng-container *ngTemplateOutlet="textLink; context: { $implicit: p }" /> }
        @else if (p.line) { <button type="button" class="mv" appSpokenMoves [class.mv-b]="p.bold" [class.mv-i]="p.italic" (click)="showMove(p, block)">{{ shownMove(p).lead }}{{ shownMove(p).san | san }}{{ shownMove(p).glyph }}</button> }
        @else if (p.bold) { <strong>{{ p.text }}</strong> }
        @else if (p.italic) { <em>{{ p.text }}</em> }
        @else if (p.code) { <code>{{ p.text }}</code> }
        @else { <ng-container>{{ p.text }}</ng-container> }
      }
    </ng-template>

    <ng-template #gameParts let-parts let-block="block">
      @for (p of parts; track $index) {
        @if (p.move) { <button type="button" class="gt-mv" appSpokenMoves [class.gt-game]="p.move.ply !== undefined" [class.gt-good]="p.mark === 'good'" [class.gt-bad]="p.mark === 'bad'"
                               [class.gt-on]="p.move.ply !== undefined && p.move.ply === boardPly()" [attr.aria-current]="p.move.ply !== undefined && p.move.ply === boardPly() ? 'step' : null"
                               (click)="showGameTextMove(p, block)">{{ shownMove(p).lead }}{{ shownMove(p).san | san }}{{ p.glyph }}</button> }
        @else if (p.link) { <ng-container *ngTemplateOutlet="textLink; context: { $implicit: p }" /> }
        @else if (p.result) { @if (resultText(); as r) { <span class="gt-result">{{ r }}</span> } }
        @else if (p.bold) { <strong>{{ p.text }}</strong> }
        @else if (p.italic) { <em>{{ p.text }}</em> }
        @else if (p.code) { <code>{{ p.text }}</code> }
        @else { <ng-container>{{ p.text }}</ng-container> }
      }
    </ng-template>

    <!-- Link im Text (0.980.0): nur Ziele der Erlaubt-Liste kommen als link an (summaryLink) — die Meisterpartie über den Router
         (absoluter Pfad, ohne Angaben zur verlinkenden Partie), lichess.org in neuem Tab ohne Referrer. -->
    <ng-template #textLink let-p>
      @if (p.link.masterGame) { <a class="lnk lnk-master" [class.lnk-b]="p.bold" [class.lnk-i]="p.italic" [routerLink]="[masterGamePath, p.link.masterGame]" [queryParams]="p.link.ply === undefined ? null : { ply: p.link.ply }">{{ p.text }}</a> }
      @else { <a class="lnk lnk-ext" [class.lnk-b]="p.bold" [class.lnk-i]="p.italic" [href]="p.link.href" target="_blank" rel="noopener noreferrer">{{ p.text }}</a> }
    </ng-template>
  `,
  styles: [`
    .summary-page { max-width: 860px; margin: 0 auto; padding: 16px; }
    /* d14: Fehlerkarte so breit wie auf der Partieseite. */
    .summary-page:has(> app-share-unavailable) { max-width: var(--page-max-width, 1240px); }
    .summary-page.with-board { max-width: min(var(--page-max-width), 96vw); }
    .with-board .summary-text { max-width: 75ch; }
    @media (min-width: 900px) {
      .with-board .summary-layout { display: grid; grid-template-columns: minmax(0, 1fr) clamp(320px, 40vw, 520px); gap: 16px; align-items: start; }
    }
    .center { display: flex; justify-content: center; padding: 48px; }
    /* UI-Sweep 2026-11-10 (d10-rk-zusammenfassung-karte-ohne-polster): mat-card hat im M3-Thema kein Eigenpolster — Text,
       Kopf und Knöpfe klebten an der Kartenkante (DESIGN 3.2/5.2). Der Pfeil rückt so weit heraus, dass er mit dem Text fluchtet. */
    .summary-card, .load-card { padding: 16px; }
    .back { margin-left: -8px; }
    @media (max-width: 599.98px) { .summary-card, .load-card { padding: 12px; } }
    .head { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; margin-bottom: 8px; }
    .head-main { display: flex; flex-direction: column; flex: 1 1 320px; min-width: 0; }
    .players { font-size: 1.1rem; }
    /* Name und Elo bleiben beieinander, umgebrochen wird vor dem Spieler (wie shared-game.styles.ts). */
    .players .pl { display: inline-block; max-width: 100%; }
    .players .elo { white-space: nowrap; }
    /* d12-rk-ergebnis-bricht-am-bindestrich: „0-1“ bricht nie am Bindestrich um. */
    .result { white-space: nowrap; }
    /* Abstand zum Ergebnis als Leerzeichen: bricht das Ergebnis um, verschwindet er und es beginnt an der Textkante. */
    .gap { word-spacing: 8px; }
    .meta, .note { color: var(--mat-sys-on-surface-variant); font-size: 0.875rem; }
    .head-end { display: flex; align-items: center; gap: 12px; max-width: 100%; }
    .head-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; min-width: 0; }
    .note { display: flex; align-items: center; gap: 6px; }
    .note.stale { color: var(--rh-warning); }
    .summary-text { line-height: 1.6; overflow-wrap: anywhere; }
    .summary-text h1 { font-size: 1.5rem; margin: 16px 0 8px; }
    .summary-text h2 { font-size: 1.25rem; margin: 24px 0 8px; }
    .summary-text h3 { font-size: 1.05rem; margin: 20px 0 6px; }
    .summary-text .book { margin: 10px 0; padding: 8px 12px; border: 1px solid color-mix(in srgb, currentColor 14%, transparent); border-radius: 6px; }
    .summary-text .book-title a { color: inherit; }
    .summary-text .book-why { margin: 4px 0; }
    .summary-text .never { margin-left: -8px; opacity: 0.75; }
    .summary-text blockquote { margin: 12px 0; padding: 4px 12px; border-left: 3px solid var(--rh-accent);
      background: color-mix(in srgb, var(--rh-accent) 8%, transparent); }
    .summary-text code { font-family: monospace; font-size: 0.9em; }
    .red-thread { margin: 8px 0 16px; padding: 10px 16px; border-left: 4px solid var(--rh-accent); border-radius: 0 8px 8px 0;
      background: color-mix(in srgb, var(--rh-accent) 10%, transparent); max-width: 75ch; }
    .red-thread p { margin: 0; font-size: 1.05rem; line-height: 1.6; }
    @media (max-width: 599.98px) { .red-thread { padding: 8px 12px; } }
    .table-scroll { overflow-x: auto; margin: 12px 0; }
    .table-scroll table { border-collapse: collapse; min-width: 100%; }
    .table-scroll th, .table-scroll td { border-bottom: 1px solid var(--mat-sys-outline-variant); padding: 4px 8px;
      text-align: left; vertical-align: top; }
    .diagram { margin: 16px auto; max-width: 360px; }
    .diagram-board { width: 100%; }
    .diagram figcaption { margin-top: 6px; font-size: 0.875rem; display: flex; flex-wrap: wrap; gap: 4px 8px; }
    .mv { all: unset; cursor: pointer; font-weight: 500; color: var(--rh-accent, inherit); border-radius: 3px;
      text-decoration: underline dotted; text-underline-offset: 2px; }
    .mv:hover, .mv:focus-visible { background: color-mix(in srgb, currentColor 12%, transparent); outline: none; }
    /* Link auf eine Meisterpartie: wie jeder Link im Fließtext (Akzentfarbe, unterstrichen) — durchgezogen, damit er sich von
       den gepunktet unterstrichenen Zügen unterscheidet. */
    .lnk { color: var(--rh-accent); text-decoration: underline; text-underline-offset: 2px; font-style: normal; }
    .lnk.lnk-b { font-weight: 700; }
    .lnk.lnk-i { font-style: italic; }
    .mv.mv-b { font-weight: 700; }
    .mv.mv-i { font-style: italic; }
    .to-ply { margin-left: auto; color: var(--rh-accent); text-decoration: underline; }
    /* Das ⋮ steht nie allein in einer Zeile (DESIGN 5.5): ab 600 px hinter den Knöpfen, mit ihnen in einer Hülle; darunter oben
       rechts neben den Namen, die Knöpfe bekommen die Zeile darunter (bei 320 px rutschte es sonst unter „Neu schreiben“). */
    .summary-menu { flex: 0 0 auto; margin-right: -8px; }
    @media (max-width: 599.98px) {
      .head-end { display: contents; }
      .head-main { flex: 1 1 0; }
      .head-actions { order: 1; flex: 1 1 100%; }
    }
    /* Am Handy steht „Zur Partie“ nur im ⋮ (und als Zurück-Pfeil), sobald es das Menü gibt — sonst bricht die Knopfzeile um. */
    @media (max-width: 599.98px) { .to-game.in-menu, .head-actions.menu-only { display: none; } }
    @media (max-width: 299.98px) { .head-main { order: 1; flex: 1 0 100%; } .head-actions { max-width: 100%; } .head-actions mat-icon { display: none; } .summary-menu { margin-left: auto; } }   /* Handy mit UI-Größe ab 150 % (DESIGN 3.7) */
    .game-line { line-height: 1.9; overflow-wrap: normal; }
    .gm-pair { display: inline-block; white-space: nowrap; margin-right: 0.6em; }
    .gm-no { color: var(--mat-sys-on-surface-variant); margin-right: 0.15em; }
    .gm { all: unset; cursor: pointer; padding: 0 2px; margin-right: 0.2em; border-radius: 3px; font-weight: 500; color: var(--rh-accent, inherit);
      text-decoration: underline dotted; text-underline-offset: 2px; }
    .gm:hover, .gm:focus-visible { background: color-mix(in srgb, currentColor 12%, transparent); outline: none; }
    .gm.gm-on { background: color-mix(in srgb, var(--rh-accent) 18%, transparent); font-weight: 700; text-decoration: none; }
    .gm-result { font-weight: 700; white-space: nowrap; }
    /* Verschmolzener Text: Partiezüge fett in Textfarbe, Varianten (Klammern) kleiner, kursiv, gedämpft; Zugzeichen färben den Zug. */
    .game-text { line-height: 1.75; }
    .gt-mv { all: unset; cursor: pointer; font-weight: 500; font-style: normal; font-variant-numeric: tabular-nums; white-space: nowrap;
      padding: 0 2px; margin: 0 -1px; border-radius: 4px; }
    .gt-mv.gt-game { font-weight: 700; }
    .gt-mv:hover, .gt-mv:focus-visible { background: color-mix(in srgb, var(--rh-accent) 16%, transparent); }
    .gt-mv:focus-visible { outline: 2px solid var(--rh-accent); outline-offset: 1px; }
    .gt-mv.gt-good { color: var(--rh-success); }
    .gt-mv.gt-bad { color: var(--rh-error); }
    .gt-mv.gt-on, .gt-mv.gt-on.gt-good, .gt-mv.gt-on.gt-bad { background: var(--rh-accent); color: var(--mat-sys-on-primary); }
    .gt-var { color: var(--mat-sys-on-surface-variant); font-size: 0.9em; font-style: italic; }
    .gt-result { font-weight: 700; white-space: nowrap; margin-left: 0.3em; }
    /* Einzelner Aktionsblock hinter dem Text: Trennlinie + Abstand statt Überschrift (DESIGN 8, Partie-Zusammenfassung). */
    .train { max-width: 75ch; margin: 24px 0 8px; padding-top: 16px; border-top: 1px solid var(--mat-sys-outline-variant); }
    .train-hint { color: var(--mat-sys-on-surface-variant); font-size: 0.875rem; margin: 6px 0 0; }
    .to-board { background: none; border: 0; padding: 0; font: inherit; color: var(--rh-accent); text-decoration: underline; cursor: pointer; }
  `],
})
export class ClubGameSummaryComponent implements OnInit {
  private route = inject(ActivatedRoute);
  private games = inject(GamesService);
  private summaries = inject(ClubGameSummaryService);
  private snackbar = inject(SnackbarService);
  private translate = inject(TranslateService);
  readonly preferences = inject(PreferencesService);
  /** Ziel der Links auf Meisterpartien (ohne Kennung) — absolut, damit sie von jedem der fünf Wege auf diese Seite aus stimmen. */
  readonly masterGamePath = MASTER_GAME_PATH.replace(/\/$/, '');

  gameId = 0;
  /** `/games/:id/summary` (0.923.0): eigene Partie statt Vereinspartie. */
  own = false;
  /** `/s/:token/club-games/:id/summary` (Wunsch 2026-11-09): über den LeagueHub-Teilen-Link, ohne Anmeldung, nur lesend. */
  shareToken: string | null = null;
  /** `/g/:token/summary` (Wunsch 2026-11-09): eigene Partie über ihren Teilen-Link, ohne Anmeldung, nur lesend. */
  gameShareToken: string | null = null;
  /** Link einer einzelnen Vereinspartie `/cg/:token` (2026-11-09): nur lesen. */
  clubLinkToken: string | null = null;
  /** `/ga/:token/summary` (Wunsch 2026-11-15): eigene Partie über ihren ANONYMEN Link — der Server liefert weder Namen noch Kopfdaten. */
  anonToken: string | null = null;
  /** Über einen der vier Links geöffnet: nur lesen, nichts anfordern, nichts teilen. */
  get readOnly(): boolean {
    return this.shareToken !== null || this.gameShareToken !== null || this.clubLinkToken !== null || this.anonToken !== null;
  }
  /**
   * Herkunft für den „+“-Knopf am Seitenbrett — je Ansicht dieselbe wie auf der Partieseite (`SharedGameComponent.markSource`):
   * Vereinspartie (auch über `/s/:token`) ihre Id, eigene Partie ihre Id, `/g/:token` der Teilen-Link; über `/cg/:token`
   * keine Partie (der Link ist nur zum Lesen da) — markiert wird dort nur die Stellung.
   */
  markSource: Partial<MarkOrigin> = {};
  gameLink(): (string | number)[] {
    if (this.clubLinkToken !== null) return ['/cg', this.clubLinkToken];
    if (this.gameShareToken !== null) return ['/g', this.gameShareToken];
    if (this.anonToken !== null) return ['/'];   // hinter dem anonymen Link gibt es keine Partieseite (die Links dorthin sind ausgeblendet)
    return this.shareToken !== null ? ['/s', this.shareToken, 'club-games', this.gameId] : [this.own ? '/games' : '/club-games', this.gameId];
  }
  readonly loading = signal(true);
  readonly failed = signal(false);
  /** Partie bzw. Link gibt es nicht (404/410) — eigener Zustand ohne „Wiederholen“ (UI-Sweep 10.11.2026). */
  readonly notFound = signal(false);
  /** Vereinspartie ohne Mitgliedschaft (403, UI-Sweep 2026-11-10 d10-rk-zusammenfassung-ladefehler-sackgasse): Sperrkarte. */
  readonly locked = signal(false);
  /** Text für {@link notFound}: über einen Teilen-Link „geteilte Partie gibt es nicht“, sonst „Partie gibt es nicht“. */
  notFoundKey(): string {
    if (this.locked()) return 'games.clubNoAccess';
    return this.readOnly ? 'games.shared.notFound' : 'games.notFound';
  }
  readonly game = signal<SharedGame | null>(null);
  readonly summary = signal<ClubGameSummary | null>(null);
  /** Text ohne den Absatz mit dem roten Faden — der steht oben ({@link redThreadParts}), an der alten Stelle nicht doppelt. */
  readonly blocks = computed<SummaryBlock[]>(() => parseSummary(withoutRedThread(this.summary()?.markdown ?? '', this.redThread())));
  /** Roter Faden (Wunsch 2026-11-25: „ganz oben toll“) — welcher Absatz es ist, sagt der Server (`redThread`); nur mit Text. */
  private readonly redThread = computed(() => this.summary()?.markdown ? (this.summary()?.redThread ?? null) : null);
  readonly redThreadParts = computed<InlinePart[] | null>(() => { const t = this.redThread(); return t ? parseInline(t.replace(/\n/g, ' ')) : null; });
  /** Steht vorn der Titel des Texts (`# Weiß – Schwarz`), kommt der rote Faden direkt darunter, sonst als Erstes. */
  readonly redThreadAfterTitle = computed(() => { const b = this.visibleBlocks()[0]; return b?.kind === 'heading' && b.level === 1; });
  /** „Empfohlene Literatur“ (Wunsch 2026-11-09): nur Bücher, die der Server kennt und dieser Leser nicht gesperrt hat. */
  readonly books = signal<ReadonlyMap<number, EbookSuggestionInfo>>(new Map());
  /** In dieser Sitzung gesperrt — die Zeile bleibt mit „Rückgängig“ stehen. */
  readonly justBlocked = signal<ReadonlySet<number>>(new Set());
  readonly loggedIn = inject(AuthService).isLoggedIn;
  /** Die Partie hat mindestens eine lösbare Aufgabe (sonst gäbe es kein Kapitel) — `false` auch bei Fehlern und solange nichts geladen ist. */
  readonly trainable = signal(false);
  /** Menü-Sichtbarkeit nur für Angemeldete (anonym gibt es „Taktiken trainieren“ nicht — und keinen Menü-Abruf dafür). */
  private readonly menuKeys = this.loggedIn ? toSignal(inject(MenuService).visible$, { initialValue: new Set<string>() }) : null;
  /** „Taktiken trainieren“ (Wunsch 2026-11-14): angemeldet UND mit dem Menüpunkt „Kurse“ — sonst wiese der Kurs-Löser ab. */
  readonly canTrain = computed(() => !!this.menuKeys?.().has('courses'));
  readonly training = signal(false);
  /**
   * Die Aufgaben der Partie braucht nur noch der Knopf (seit 0.973.0 zeigt die Seite sie nicht mehr): gefragt wird erst, wenn es
   * einen fertigen Text gibt UND der Betrachter trainieren darf — ohne Anmeldung (Teilen-Links) also gar nicht.
   */
  private readonly trainableLoader = effect(() => {
    // Über den anonymen Link gibt es „Taktiken trainieren“ nicht (das Kapitel hinge am Konto des Lesers an einer fremden Partie).
    const ready = this.canTrain() && !!this.summary()?.markdown && this.anonToken === null;
    untracked(() => this.loadTrainable(ready));
  });
  private readonly router = inject(Router);
  /** Ohne Bücher und ohne deren Überschrift, wenn von der Literatur-Liste nichts übrig bleibt. */
  /** Züge im Text werden klickbar, sobald es das Seitenbrett gibt, das sie zeigen kann. */
  /** Figurenbuchstaben des Texts nach seiner Sprache (1.150.0: ungarische Fassung mit K V B F H). */
  private readonly notation = computed(() => summaryNotation(this.summary()?.lang));
  private readonly mergedSection = computed(() => this.hasBoard() ? mergeGameSection(this.blocks(), this.positions(), this.notation()) : { blocks: this.blocks(), merged: false, hasHeading: false });
  private readonly linkedBlocks = computed<SummaryBlock[]>(() => this.hasBoard() ? linkSummaryMoves(this.mergedSection().blocks, this.positions(), this.notation()) : this.blocks());
  /**
   * Mit Brett (= es gibt Züge) steht „Die Partie“ immer da: erzählt der Text sie selbst (Abschnitt „## Die Partie“ mit den
   * Partiezügen, Wunsch 2026-11-14), bleibt es bei ihm; sonst (alte Zusammenfassungen) setzt die Seite die Zugliste aus dem PGN ein.
   */
  readonly visibleBlocks = computed<SummaryBlock[]>(() => {
    const shown = visibleSummaryBlocks(this.linkedBlocks(), b => this.books().has(b.id));
    if (!this.hasBoard() || this.mergedSection().merged) return shown;
    // d12: erzählt der Text die Partie nur teilweise, kommt die Zugliste OHNE eigenes „Die Partie“ unter seine Überschrift.
    const at = gameHeadingIndex(shown);
    return at >= 0 ? withGameBlockUnder(shown, at) : withGameBlock(shown);
  });
  /** Ergebnis im Kopf und hinter dem letzten Partiezug („½–½“ statt „1/2-1/2“). */
  readonly resultText = computed(() => formatResult(this.game()?.result));
  readonly gameMoves = computed(() => gameMovePairs(this.positions()));
  private readonly positions = computed(() => positionsOf(this.game()?.pgn ?? ''));
  /** Bewertungen der tiefen Analyse (Wunsch 2026-11-30); `null` = keine geladen (dann keine Leisten). */
  readonly evals = signal<GameEvals | null>(null);
  /** Bewertung je Stellung der Partie — Grundlage der Leiste an jedem Brett ({@link summaryEvalIndex}). */
  readonly evalIndex = computed<SummaryEvalIndex>(() => summaryEvalIndex(this.positions().fens, this.evals()));
  /** Seitenbrett nur, wenn es Text gibt, neben dem es steht, und Züge zum Durchklicken. */
  readonly hasBoard = computed(() => !!this.summary()?.markdown && this.positions().sans.length > 0);
  readonly sideBoard = viewChild(SummaryGameBoardComponent);
  /** Halbzug, den das Seitenbrett zeigt (für die Hervorhebung in „Die Partie“); in einer Variante keiner. */
  readonly boardPly = computed(() => { const b = this.sideBoard(); return b && !b.variation() ? b.ply() : -1; });
  private readonly dialog = inject(MatDialog);
  private readonly breakpoints = inject(BreakpointObserver);
  /** Unter 900 px steht das Seitenbrett hinter dem ganzen Text — dann kommen Bretter in den Fließtext. */
  private readonly narrow = toSignal(this.breakpoints.observe(NARROW).pipe(map(r => r.matches)), { initialValue: this.breakpoints.isMatched(NARROW) });
  /** Die ganze Partie als Zugfolge (für die Bretter im Text). */
  readonly gameLine = computed(() => { const g = gamePositions(this.positions()); return g[g.length - 1].path; });
  readonly rootFen = computed(() => this.positions().fens[0]);
  /**
   * Bretter im Text ({@link inlineBoardLayout}): schmal ggf. geteilte Absätze — das Brett steht dort, wo der Text die gezeigte
   * Stellung bespricht (Fehler 2026-12-11) —, wo ein Brett steht und welcher Block es steuert. Breit unverändert, ohne Bretter.
   */
  private readonly inlineLayout = computed<InlineBoardLayout>(() => this.narrow() && this.hasBoard()
    ? inlineBoardLayout(this.visibleBlocks(), this.gameLine())
    : { blocks: this.visibleBlocks(), plan: new Map<number, InlineBoardJump>(), owner: new Map<number, number>() });
  /** Die Blöcke, wie die Seite sie zeigt (schmal mit geteilten Absätzen). */
  readonly shownBlocks = computed(() => this.inlineLayout().blocks);
  private readonly inlinePlan = computed(() => this.inlineLayout().plan);
  /** Klick auf einen Zug im Absatz stellt dessen Brett um (statt das Blatt zu öffnen). */
  private readonly inlineClicked = signal<ReadonlyMap<number, InlineBoardJump>>(new Map());

  /** Stand des Bretts hinter Block `i` — `null`, wenn dort keins steht. */
  inlineJump(i: number): InlineBoardJump | null {
    const planned = this.inlinePlan().get(i);
    return planned ? this.inlineClicked().get(i) ?? planned : null;
  }

  /** Großes Brett (Blatt) an der Stellung eines Bretts im Text — als Partiezug, wenn die Folge bis dorthin die Partie ist. */
  openInline(j: InlineBoardJump): void {
    const view = j.flipped === undefined ? {} : { flipped: j.flipped };
    this.showOnBoard(followsGame(j.line, j.at, this.gameLine()) ? { ply: j.at, ...view } : { line: [...j.line], at: j.at, ...view });
  }

  /** Zug im Text: hat der Absatz ein Brett (hinter ihm oder, geteilt, hinter seiner ersten Hälfte), zeigt das ihn; sonst Seitenbrett bzw. Blatt. */
  private jump(block: number | undefined, line: readonly LiveMove[], at: number, fallback: SummaryJump): void {
    const board = block === undefined ? undefined : this.inlineLayout().owner.get(block);
    if (board !== undefined && this.inlinePlan().has(board)) {
      const game = this.gameLine();
      const j: InlineBoardJump = followsGame(line, at, game) ? { line: game, at } : { line, at };
      this.inlineClicked.update(m => new Map(m).set(board, j));
      return;
    }
    this.showOnBoard(fallback);
  }

  ngOnInit(): void {
    this.gameId = Number(this.route.snapshot.paramMap.get('id'));
    this.own = this.route.snapshot.data?.['mode'] === 'own';
    if (this.route.snapshot.data?.['mode'] === 'club-share') this.shareToken = this.route.snapshot.paramMap.get('token') || '';
    if (this.route.snapshot.data?.['mode'] === 'club-link') this.clubLinkToken = this.route.snapshot.paramMap.get('token') || '';
    if (this.route.snapshot.data?.['mode'] === 'own-share') this.gameShareToken = this.route.snapshot.paramMap.get('token') || '';
    if (this.route.snapshot.data?.['mode'] === 'own-anon') this.anonToken = this.route.snapshot.paramMap.get('token') || '';
    // Anonymer Link wie /cg/: markiert wird nur die Stellung, ohne Verweis auf die Partie.
    this.markSource = this.clubLinkToken !== null || this.anonToken !== null ? {}
      : this.gameShareToken !== null ? { shareToken: this.gameShareToken }
      : this.own ? { savedGameId: this.gameId } : { clubGameId: this.gameId };
    this.load();
  }

  /**
   * Elo einer Seite für den Kopf (1.051.0) — immer, auch die der „Schwaz“-Seite einer anonymisierten Partie (Entscheidung des Users
   * 2026-11-29); `null` = keine Elo da, oder der anonyme Link der eigenen Partie (dort stehen auch keine Namen).
   */
  eloOf(g: SharedGame, side: 'white' | 'black'): number | null {
    if (this.anonToken !== null) return null;
    const elo = side === 'white' ? g.whiteElo : g.blackElo;
    return typeof elo === 'number' && elo > 0 ? elo : null;
  }

  private readonly languages = inject(SummaryLanguageService);
  /** Gewünschte Sprache der Zusammenfassung (Profil-Einstellung bzw. Oberfläche), gesetzt beim Laden. */
  readonly want = signal<string | null>(null);

  /** Die Zusammenfassung in der gewünschten Sprache, über den Weg der Ansicht. */
  private summaryOf(lang: string): Observable<ClubGameSummary> {
    if (this.anonToken !== null) return this.summaries.getAnonOwn(this.anonToken, lang);
    if (this.clubLinkToken !== null) return this.summaries.getLinked(this.clubLinkToken, lang);
    if (this.gameShareToken !== null) return this.summaries.getSharedOwn(this.gameShareToken, lang);
    if (this.shareToken !== null) return this.summaries.getShared(this.shareToken, this.gameId, lang);
    return this.own ? this.summaries.getOwn(this.gameId, lang) : this.summaries.get(this.gameId, lang);
  }

  /** Nur den Stand der Zusammenfassung neu holen (Sprachzeile: nach dem Anfordern, während die Übersetzung läuft). */
  reloadSummary(): void {
    const lang = this.want();
    if (!lang) return;
    this.summaryOf(lang).subscribe({
      next: s => {
        const before = this.summary();
        this.summary.set(s);
        if (s.markdown && s.markdown !== before?.markdown) { this.loadBooks(); this.loadEvals(); }
      },
      error: () => { /* Hintergrund-Abfrage: der nächste Lauf versucht es wieder */ },
    });
  }

  load(): void {
    this.loading.set(true);
    this.failed.set(false);
    this.notFound.set(false);
    this.locked.set(false);
    const token = this.shareToken;
    const ownToken = this.gameShareToken;
    const link = this.clubLinkToken;
    const anon = this.anonToken;
    const game$: Observable<SharedGame> = anon !== null ? this.games.getAnonShared(anon)
      : link !== null ? this.games.linkedClubGame(link)
      : ownToken !== null ? this.games.getShared(ownToken)
      : token !== null ? this.games.sharedClubGame(token, this.gameId)
      : this.own ? this.games.get(this.gameId)
      : this.games.clubGame(this.gameId);
    // Sprache zuerst (Profil, je Konto ohnehin einmal geladen; Gäste sofort die Oberfläche), dann Partie + Text.
    const load: Observable<[SharedGame, ClubGameSummary]> = this.languages.effective().pipe(
      switchMap(lang => { this.want.set(lang); return forkJoin([game$, this.summaryOf(lang)]); }));
    load.subscribe({
      next: ([g, s]) => {
        this.game.set(g); this.summary.set(s); this.loading.set(false); this.loadBooks(); this.loadEvals();
        if (this.own) this.ownShareToken.set((g as { shareToken?: string | null }).shareToken ?? null);
      },
      error: (e: { status?: number } | null) => {
        // UI-Sweep 2026-11-10 (d10-rk-zusammenfassung-ladefehler-sackgasse): wie die Partieseite — 403 bei einer Vereinspartie
        // = gesperrt, sonst 4xx = gibt es nicht; nur Netz/5xx (und 408/429) behalten „Wiederholen“.
        const status = e?.status ?? 0;
        const locked = status === 403 && !this.own && this.gameShareToken === null && this.anonToken === null;
        const gone = status >= 400 && status < 500 && status !== 408 && status !== 429;
        this.locked.set(locked);
        (gone ? this.notFound : this.failed).set(true);
        this.loading.set(false);
      },
    });
  }

  private readonly injector = inject(Injector);
  /** Die Aktionen der Partie (Teilen, Widerrufen mit Rückfrage) — erst beim ersten Klick geholt: die Lese-Seite braucht sie nicht. */
  private get actions(): GameActionsService { return this.injector.get(GameActionsService); }
  private readonly auth = inject(AuthService);
  /** Ohne Admin-Recht gibt es an der Vereinspartie kein „Neu schreiben“ — am Handy bliebe unter dem Kopf eine leere Knopfzeile. */
  get isAdmin(): boolean { return this.auth.isAdmin; }
  /** Teilen-Token der eigenen Partie (kommt mit `GET /api/games/{id}`); nach „Widerrufen“ das neue. */
  private readonly ownShareToken = signal<string | null>(null);
  /** Läuft gerade ein Teilen-Aufruf (Token anlegen)? Sperrt die Einträge gegen Doppelklick. */
  readonly sharing = signal(false);
  /**
   * Eigene Partie teilen (Wunsch 2026-11-15): nur mit einem EIGENEN fertigen Text — über `/g/{token}/summary` bzw. den anonymen
   * Link gibt es keinen Rückfall auf den Text der verbundenen Vereinspartie (`source: 'club'`), der Link zeigte dann nichts.
   */
  readonly canShare = computed(() => this.own && !!this.ownShareToken() && !!this.summary()?.markdown && this.summary()?.source !== 'club');
  /** Vereinspartie teilen: angemeldet mit `league.view` (das Recht, das `POST …/club/games/{id}/share` verlangt) und fertigem Text. */
  readonly canShareClub = computed(() => !this.own && !this.readOnly && !!this.summary()?.markdown && this.loggedIn && this.auth.has('league.view'));

  /** „Link teilen“ der eigenen Partie: `/g/{token}/summary` — das Token hat jede gespeicherte Partie schon. */
  share(): void {
    const token = this.ownShareToken();
    if (token) this.actions.shareLink(this.games.summaryShareUrl(token));
  }

  /**
   * „Anonym teilen“: der Server legt das eigene Token des anonymen Links bei Bedarf an; geteilt wird `/ga/{token}/summary`.
   * Zeigt der Link keinen Text (ein Name ließ sich nicht sicher entfernen), sagt die Rückmeldung das dazu.
   */
  shareAnon(): void {
    if (this.sharing()) return;
    this.sharing.set(true);
    this.games.createAnonShare(this.gameId).subscribe({
      next: r => {
        this.sharing.set(false);
        this.actions.shareCreatedLink(this.games.anonSummaryShareUrl(r.token), 'games.summary.anonCopied',
          r.summaryAvailable ? undefined : this.translate.instant('games.summary.anonNoText'));
      },
      error: () => { this.sharing.set(false); this.snackbar.warn(this.translate.instant('games.summary.shareFailed')); },
    });
  }

  /** „Link teilen“ der Vereinspartie: ihr eigener Link `/cg/{token}/summary`, beim ersten Mal angelegt (ein vorhandener bleibt). */
  shareClub(): void {
    if (this.sharing()) return;
    this.sharing.set(true);
    this.games.createClubGameShare(this.gameId).subscribe({
      next: r => { this.sharing.set(false); this.actions.shareCreatedLink(this.games.clubSummaryShareUrl(r.token)); },
      error: () => { this.sharing.set(false); this.snackbar.warn(this.translate.instant('games.summary.shareFailed')); },
    });
  }

  /** „Teilen-Link widerrufen“ (mit Rückfrage): der normale UND der anonyme Link sind danach tot; das neue Token gilt ab sofort. */
  revokeShare(): void {
    this.actions.revokeShareLink(this.gameId).subscribe(token => this.ownShareToken.set(token));
  }

  private loadBooks(): void {
    const ids = this.blocks().flatMap(b => b.kind === 'book' ? [b.id] : []);
    if (!ids.length) return;
    this.summaries.suggestions(ids).subscribe({
      next: list => this.books.set(new Map(list.filter(x => !x.blocked).map(x => [x.id, x]))),
      error: () => this.books.set(new Map()),   // still: dann eben keine Literatur-Liste
    });
  }

  /** Bewertungen für die Leisten an den Brettern; ein Fehler lässt sie still weg (Zusatz, der Text steht ohne sie). */
  private loadEvals(): void {
    this.evalsSub?.unsubscribe();
    this.evals.set(null);
    const src = this.anonToken !== null ? { kind: 'own-anon' as const, token: this.anonToken } : this.source();
    this.evalsSub = this.summaries.evals(src).subscribe({ next: e => this.evals.set(e), error: () => this.evals.set(null) });
  }
  private evalsSub?: Subscription;

  /** Bewertung einer Diagrammstellung — nur, wenn die Partie sie enthält (FEN ohne Zugzähler), sonst keine. */
  evalOf(fen: string): BoardEval | null { return evalAt(this.evalIndex(), fen); }

  /** Woher die Seite liest — dieselben fünf Wege für die Aufgaben der Partie. */
  private source(): SummarySource {
    if (this.clubLinkToken !== null) return { kind: 'club-link', token: this.clubLinkToken };
    if (this.gameShareToken !== null) return { kind: 'own-share', token: this.gameShareToken };
    if (this.shareToken !== null) return { kind: 'club-share', token: this.shareToken, id: this.gameId };
    return this.own ? { kind: 'own', id: this.gameId } : { kind: 'club', id: this.gameId };
  }

  /** Ein Fehler lässt den Knopf still weg (Zusatz, kein Kern der Seite). */
  private loadTrainable(ready: boolean): void {
    this.trainableSub?.unsubscribe();
    this.trainable.set(false);
    if (!ready) return;
    this.trainableSub = this.summaries.exercises(this.source()).subscribe({
      next: groups => this.trainable.set(groups.some(g => g.exercises.some(exerciseSolvable))),
      error: () => this.trainable.set(false),
    });
  }
  private trainableSub?: Subscription;

  /**
   * „Taktiken trainieren“: Kapitel dieser Partie im Kurs „Persönliche Taktiken“ anlegen bzw. öffnen und direkt in den
   * Kurs-Löser springen (sequenziell, wie jeder Kurs). Ein Kapitel ohne abfragbare Linie führt auf die Kursseite.
   */
  trainTactics(): void {
    if (this.training()) return;
    this.training.set(true);
    this.summaries.trainTactics(this.source(), this.translate.getCurrentLang() || 'en').subscribe({
      next: c => {
        this.training.set(false);
        void this.router.navigate(c.chapterIndex === null
          ? ['/courses', c.bookId] : ['/courses', c.bookId, 'chapter', c.chapterIndex, 'sequential']);
      },
      error: () => {
        this.training.set(false);
        this.snackbar.warn(this.translate.instant('games.summary.exercises.trainFailed'));
      },
    });
  }

  /** „Nicht mehr vorschlagen“ (je Konto) bzw. zurücknehmen. */
  setBlocked(id: number, blocked: boolean): void {
    this.summaries.setSuggestionBlocked(id, blocked).subscribe({
      next: () => this.justBlocked.update(s => { const n = new Set(s); if (blocked) n.add(id); else n.delete(id); return n; }),
      error: () => this.snackbar.warn(this.translate.instant('games.summary.neverSuggestFailed')),
    });
  }

  /** Klick auf einen Zug im Text: Partiezug oder Variante aufs Seitenbrett. */
  showMove(p: InlinePart, block?: number): void {
    if (p.line && p.at) this.jump(block, p.line, p.at, { line: p.line, at: p.at });
  }

  /** Zug-Knopf im Text: Zugnummer wie geschrieben, der Zug aus dem ERKANNTEN Zug — der Text trägt die Buchstaben seiner
   *  eigenen Sprache (ungarisch „Bb8" = Turm), die Pipe kennt nur englische. */
  shownMove(p: InlinePart | GameTextPart): { lead: string; san: string; glyph: string } {
    const move = 'move' in p && p.move ? p.move : p as InlinePart;
    return summaryMoveText(p.text, move.line![move.at! - 1].san);
  }

  /** Klick auf einen Zug im verschmolzenen Text: Partiezug als Halbzug (hebt ihn hervor), Variante als Zugfolge. */
  showGameTextMove(p: GameTextPart, block?: number): void {
    if (!p.move) return;
    const { line, at, ply } = p.move;
    this.jump(block, line, ply ?? at, ply !== undefined ? { ply } : { line, at });
  }

  /** Klick auf einen Zug in „Die Partie“. */
  showGamePly(ply: number): void {
    this.showOnBoard({ ply });
  }

  /**
   * Ab 900 px (Brett neben dem Text) springt das Seitenbrett. Darunter (Wunsch 2026-11-13) öffnet sich das Brett als Blatt
   * über dem Text — kein Sprung ans Seitenende, die Leseposition und das Seitenbrett bleiben, wie sie sind.
   */
  showOnBoard(jump: SummaryJump): void {
    const g = this.game();
    if (g && this.breakpoints.isMatched(NARROW)) {
      SummaryBoardSheetComponent.open(this.dialog, { pgn: g.pgn, flipped: g.ownerSide === 'black', jump, markSource: this.markSource, evals: this.evalIndex() });
      return;
    }
    const board = this.sideBoard();
    if (!board) return;
    if ('line' in jump) board.showLine(jump.line, jump.at, jump.flipped); else board.showPly(jump.ply, jump.flipped);
  }

  /** Diagramm-Block → Brett; `null`, wenn der Halbzug außerhalb der Partie liegt (dann lieber keins als ein falsches). */
  diagram(spec: DiagramSpec): ResolvedDiagram | null {
    const own = this.game()?.ownerSide === 'black';
    const flipped = spec.orientation ? spec.orientation === 'black' : own;
    const arrows: BoardArrow[] = spec.arrows.map(a => ({ ...a, brush: 'green' }));
    if (spec.ply !== undefined) {
      const { fens, lastMoves, sans } = this.positions();
      if (spec.ply >= fens.length) return null;
      return { fen: fens[spec.ply], lastMove: lastMoves[spec.ply], arrows, flipped,
        label: moveLabel({ fens, sans }, spec.ply), caption: spec.caption };
    }
    return { fen: spec.fen!, arrows, flipped, label: '', caption: spec.caption };
  }

}
