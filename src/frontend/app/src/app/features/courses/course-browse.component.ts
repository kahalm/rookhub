import { Component, HostListener, OnDestroy, OnInit, ChangeDetectionStrategy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { MatCardModule } from '@angular/material/card';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatMenuModule } from '@angular/material/menu';
import { IconLabelDirective } from '../../shared/icon-label/icon-label.directive';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { Key } from 'chessground/types';
import { DrawShape } from 'chessground/draw';
import { CourseService } from './course.service';
import { BookPuzzleDto } from '../puzzles/puzzle.service';
import { bookShareUrl } from '../puzzles/book-share-ref';
import { PuzzleBoardComponent } from '../puzzles/puzzle-board.component';
import { parseMoveShapes } from '../puzzles/move-shapes.util';
import { applyUci, fenSideToMove, moveNumberLabels, tryLoadFen } from '../../shared/chess/puzzle-move.util';
import { CommentSegment } from '../puzzles/comment-variation.util';
import { CommentBlockCache, lineStepAt } from '../puzzles/line-step.util';
import { latestCommentUpTo } from '../puzzles/book-comment.util';
import { SnackbarService } from '../../core/snackbar.service';
import { SendToWorksheetComponent } from '../worksheets/send-to-worksheet.component';
import { WorksheetService } from '../worksheets/worksheet.service';
import { preMoveComment } from '../worksheets/worksheet-items.util';
import { AuthService } from '../../core/auth.service';
import { FavoritesService } from '../../core/favorites.service';
import { SharePuzzleDialogComponent } from '../puzzles/share-puzzle-dialog.component';
import { LoadingSpinnerComponent } from '../../shared/loading-spinner/loading-spinner.component';
import { LineWhyComponent } from '../puzzles/line-why.component';
import { LoadErrorComponent } from '../../shared/load-error/load-error.component';
import { groupByChapter } from '../../shared/lines/chapter-groups.util';
import { MarkSet } from '../../shared/lines/mark-set';
import { CourseLanguageService, CourseRef } from './course-language.service';
import { labelOr } from './course-language.util';
import { CourseLangPickerComponent, MachineNoteComponent } from './course-lang-picker.component';
import { commentKey, commentShortcuts, showActiveMove } from '../../shared/reading/comment-keys';
import { isBoardHotkey } from '../../shared/keyboard.util';
import { ShortcutId, available, shortcutOf, LaterShortcuts } from '../../shared/shortcuts/shortcuts';
import { figurineNotation } from '../../shared/chess/san-notation';
import { SanPipe } from '../../shared/chess/san.pipe';
import { singleColumnSignal } from '../../shared/fullscreen/single-column';
import { publicOrigin } from '../../core/partner-site';
import { SpokenMovesDirective } from '../../shared/chess/spoken-moves.directive';
import { BoardTapComponent } from '../../shared/move-nav/board-tap.component';
import { MoveNavComponent } from '../../shared/move-nav/move-nav.component';

/** Eine Gruppe von Linien unter einem Kapitel (name=null → „ohne Kapitel"). Die Gruppierung selbst
 *  liegt in `shared/lines/chapter-groups.util` — sie teilt sich diese Ansicht mit der
 *  Repertoire-Linienliste. */
interface ChapterGroup {
  /** Kapitel-SCHLÜSSEL (Original); null = „ohne Kapitel". */
  name: string | null;
  /** Angezeigter Name (Übersetzung, sonst das Original). */
  label: string | null;
  lines: BookPuzzleDto[];
}

/**
 * „Durchsehen"-Ansicht eines Kurses: eine Liste ALLER Linien (optional auf ein Kapitel beschränkt)
 * links, rechts ein schreibgeschütztes Brett, auf dem die gewählte Linie Zug für Zug durchgeklickt
 * werden kann (◀/▶, Anfang/Ende, Auto-Wiedergabe, Pfeiltasten) — inkl. Zug-Kommentaren und
 * Chessable-Board-Annotationen wie in der Lösungs-Durchsicht des Buch-Puzzle-Solvers.
 *
 * Reines Ansehen: kein Quiz, kein Fortschritt, keine Zeitmessung. Stepping, Kommentar-Rückwärtssuche
 * und Kommentar-Segmente teilt sie sich mit dem Buch-Solver (`puzzles/line-step.util`,
 * `book-comment.util.latestCommentUpTo`) — ganze Linie ab FEN, Einleitung = Halbzug -1.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.Default,
  selector: 'app-course-browse',
  standalone: true,
  imports: [
    SpokenMovesDirective, CommonModule, RouterModule, MatCardModule, MatButtonModule, MatIconModule, MatTooltipModule, MatMenuModule, IconLabelDirective,
    MatDialogModule, TranslatePipe, PuzzleBoardComponent, LoadingSpinnerComponent,
    SendToWorksheetComponent, CourseLangPickerComponent, MachineNoteComponent, SanPipe, LoadErrorComponent,
    LineWhyComponent, BoardTapComponent, MoveNavComponent],
  template: `
    <div class="browse-container">
      <div class="browse-head">
        <!-- Eine Stufe hoch: zur Seite DIESES Kurses (Kapitel und Linien, ein Kapitel dort aufgeklappt), nicht zur
             Kursliste — die erreicht man von dort (Nutzerwunsch 29.11.). Feste Route, trägt auch nach Direktaufruf. -->
        <a mat-icon-button class="back-btn" [routerLink]="['/courses', bookId]" [queryParams]="backParams"
           [appIconLabel]="'courses.browse.backToCourse' | translate">
          <mat-icon>arrow_back</mat-icon>
        </a>
        <div class="head-text">
          <h1>{{ bookTitle || ('courses.browse.title' | translate) }}</h1>
          <p class="sub">
            {{ chapterName !== undefined ? (chapterDisplay || ('courses.browse.noChapter' | translate)) : ('courses.browse.allChapters' | translate) }}
            <span class="dot">·</span>{{ (lines.length === 1 ? 'courses.browse.lineCountOne' : 'courses.browse.lineCount') | translate:{ count: lines.length } }}
          </p>
        </div>
        <span class="head-spacer"></span>
        <app-course-lang-picker [languages]="courseLang.languages(langRef)"
                                [value]="courseLang.effective(langRef)"
                                (picked)="pickLanguage($event)" />
        @if (marked.size > 0) {
          <!-- UI-Sweep z1 (z1-rk-browse-titel): am Handy nur Symbol (Beschriftung als aria-label), damit der Kurstitel Platz hat. -->
          <button mat-stroked-button class="fc-btn fc-btn--marked" (click)="openMarkedFlashcards()"
                  [attr.aria-label]="('courses.flashcards.markedButton' | translate) + ' (' + marked.size + ')'"
                  [matTooltip]="'courses.flashcards.markedTooltip' | translate">
            <mat-icon>style</mat-icon>
            <span class="fc-label">{{ 'courses.flashcards.markedButton' | translate }} </span>({{ marked.size }})
          </button>
        }
        <button mat-stroked-button class="fc-btn" (click)="printFlashcards()" [disabled]="lines.length === 0"
                [attr.aria-label]="'courses.flashcards.button' | translate"
                [matTooltip]="'courses.flashcards.browseTooltip' | translate">
          <mat-icon>style</mat-icon>
          <span class="fc-label">{{ 'courses.flashcards.button' | translate }}</span>
        </button>
        <!-- UI-Sweep z3 (z3-rk-browse-symbolknopf): am Handy stehen die Flashcards-Aktionen ausgeschrieben im ⋮-Menü
             statt als unbeschriftetes Symbol (das Symbol „style" war ohne Hover nicht zu deuten). -->
        <button mat-icon-button class="fc-menu-btn" [matMenuTriggerFor]="fcMenu"
                [attr.aria-label]="'common.moreActions' | translate">
          <mat-icon>more_vert</mat-icon>
        </button>
        <mat-menu #fcMenu="matMenu" xPosition="before">
          <button mat-menu-item class="fc-menu-all" (click)="printFlashcards()" [disabled]="lines.length === 0">
            <mat-icon>style</mat-icon>
            <span>{{ 'courses.flashcards.button' | translate }}</span>
          </button>
          @if (marked.size > 0) {
            <button mat-menu-item class="fc-menu-marked" (click)="openMarkedFlashcards()">
              <mat-icon>star</mat-icon>
              <span>{{ 'courses.flashcards.markedButton' | translate }} ({{ marked.size }})</span>
            </button>
          }
        </mat-menu>
      </div>

      @if (loading) {
        <app-loading-spinner />
      } @else if (loadError !== null) {
        <app-load-error [error]="loadError" messageKey="courses.browse.loadFailed" (retry)="retryLoad()" />
      } @else if (lines.length === 0) {
        <p class="empty-state">{{ 'courses.browse.empty' | translate }}</p>
      } @else {
        <div class="browse-body">
          <!-- Linien-Liste -->
          <!-- Einfache Liste statt role=listbox (F1-016): die Zeilen tragen Kästchen und Knöpfe, eine Listbox darf nur
               Optionen enthalten und verlangt Pfeiltasten-Bedienung. Die gewählte Linie meldet aria-current. -->
          <aside class="line-list rh-scroll-hint-y" [attr.aria-label]="'courses.browse.lines' | translate">
            @for (g of groups; track g.name) {
              @if (chapterName === undefined && groups.length > 1) {
                @if (foldChapters()) {
                  <!-- Falz-Runde 16.10. (Handy 16–27 Bildschirme): einspaltig sind die Kapitel Aufklapper — offen ist das
                       Kapitel der gewählten Linie, die übrigen zeigen nur Kopf + Linienzahl (4.6 Regel 11). -->
                  <button type="button" class="chapter-head chapter-toggle" [attr.aria-expanded]="isChapterOpen(g)"
                          (click)="toggleChapter(g)">
                    <span class="chapter-name">{{ g.label || ('courses.browse.noChapter' | translate) }}</span>
                    <span class="chapter-count">{{ (g.lines.length === 1 ? 'courses.browse.lineCountOne' : 'courses.browse.lineCount') | translate:{ count: g.lines.length } }}</span>
                    <mat-icon aria-hidden="true">{{ isChapterOpen(g) ? 'expand_less' : 'expand_more' }}</mat-icon>
                  </button>
                } @else {
                  <div class="chapter-head">{{ g.label || ('courses.browse.noChapter' | translate) }}</div>
                }
              }
              @for (line of (chapterLinesShown(g)); track line.id) {
                <div class="line-row" [class.active]="selected?.id === line.id">
                  <!-- Persistente Flashcard-Markierung (Server, geräteübergreifend). -->
                  <!-- Das Label ist die Trefferfläche (am Handy 44 × 44 px, d5-rk-browse-linienzeile-tippziel-klein). -->
                  <label class="line-pick-hit">
                    <input type="checkbox" class="line-pick" [checked]="marked.has(line.id)"
                           (click)="toggleMark(line, $event)"
                           [matTooltip]="'courses.flashcards.pick' | translate"
                           [attr.aria-label]="'courses.flashcards.pick' | translate" />
                  </label>
                  <button type="button" class="line-item"
                          [attr.aria-current]="selected?.id === line.id ? 'true' : null"
                          (click)="selectLine(line)">
                    @if (!line.isInfoOnly) {
                      <span class="status-icon" [ngClass]="'status-' + lineStatus(line)">
                        @if (lineStatus(line) === 'solved') {
                          <mat-icon [matTooltip]="'courses.browse.solved' | translate">check_circle</mat-icon>
                          <span class="sr-only">{{ 'courses.browse.solved' | translate }}</span>
                        } @else if (lineStatus(line) === 'failed') {
                          <mat-icon [matTooltip]="'courses.browse.failed' | translate">cancel</mat-icon>
                          <span class="sr-only">{{ 'courses.browse.failed' | translate }}</span>
                        }
                      </span>
                    }
                    <span class="line-idx">{{ lineNumber(line) }}</span>
                    <!-- UI-Sweep 2026-10-11 (r2-rp-browse-list): zweizeilig statt abgeschnitten, voller Titel im title. -->
                    <span class="line-label" [attr.title]="lineLabel(line)">{{ lineLabel(line) || ('courses.browse.line' | translate) }}</span>
                    @if (line.isInfoOnly) {
                      <mat-icon class="info-badge" [matTooltip]="'courses.browse.infoLine' | translate">menu_book</mat-icon>
                    }
                  </button>
                  <div class="line-actions">
                    @if (isLoggedIn && !line.isInfoOnly) {
                      <button mat-icon-button class="line-action" (click)="toggleFavorite(line, $event)"
                              [class.faved]="isFavorite(line)"
                              [appIconLabel]="(isFavorite(line) ? 'courses.browse.unfavorite' : 'courses.browse.favorite') | translate"
                              [attr.aria-pressed]="isFavorite(line)">
                        <mat-icon>{{ isFavorite(line) ? 'favorite' : 'favorite_border' }}</mat-icon>
                      </button>
                    }
                    <button mat-icon-button class="line-action" (click)="shareLine(line, $event)"
                            [appIconLabel]="'courses.browse.share' | translate">
                      <mat-icon>share</mat-icon>
                    </button>
                  </div>
                </div>
              }
            }
          </aside>

          <!-- Brett + Steuerung -->
          <section class="board-pane">
            @if (selected) {
              <div class="board-wrap">
                <app-puzzle-board
                  [taskKey]="selected.id"
                  [fen]="variationPreview ? variationPreview.fen : boardFen"
                  [orientation]="orientation"
                  [turnColor]="turnColor"
                  [lastMove]="variationPreview ? variationPreview.lastMove : lastMove"
                  [viewOnly]="true"
                  [check]="variationPreview ? false : isCheck"
                  [reviewShapes]="variationPreview ? [] : reviewShapes"
                />
                <app-board-tap (previous)="prevPly()" (next)="nextPly()" />
              </div>

              <!-- Alles zum Brett in EINER Hülle: sie hat normal keinen eigenen Kasten (display: contents), im
                   App-Vollbild quer wird daraus die Spalte neben dem Brett. -->
              <div class="board-side">
              <div class="controls">
                <app-move-nav keys [atStart]="plyIndex === 0" [atEnd]="plyIndex >= totalPlies" (first)="first()" (previous)="prevPly()" (next)="nextPly()" (last)="last()">
                  <span class="ply-count">{{ plyIndex }} / {{ totalPlies }}</span>
                </app-move-nav>
                <button mat-icon-button (click)="toggleAutoplay()" [disabled]="totalPlies === 0"
                        [appIconLabel]="(autoplay ? 'courses.browse.pause' : 'courses.browse.play') | translate">
                  <mat-icon>{{ autoplay ? 'pause' : 'play_arrow' }}</mat-icon>
                </button>
                <!-- Genau DIESE Stellung aufs Aufgabenblatt — auch mitten in der Linie. -->
                <app-send-to-worksheet [asButton]="true" labelKey="worksheets.send.position"
                                       (pick)="sendPositionToWorksheet($event)" />
              </div>

              @if (sanMoves.length) {
                <div class="move-strip">
                  @for (m of sanMoves; track $index) {
                    <!-- a1-rk-zugnummer-allein: Zugnummer + weißer Zug als ein Stück — die Zeile bricht nie
                         hinter „5.“ um (DESIGN 5.13). -->
                    @if (moveNumbers[$index]; as no) {
                      <span class="move-pair"><span class="move-no">{{ no }}</span><button class="san" appSpokenMoves [class.current]="plyIndex === $index + 1"
                              (click)="goTo($index + 1)">{{ m | san }}</button></span>
                    } @else {
                      <button class="san" appSpokenMoves [class.current]="plyIndex === $index + 1"
                              (click)="goTo($index + 1)">{{ m | san }}</button>
                    }
                  }
                </div>
              }

              <!-- Persönliche Taktiken (1.001.0): warum die Linie zu ihrer Partie gehört. -->
              <app-line-why class="browse-why" [why]="selected?.why ?? null" />
              @if (comment) {
                <mat-card class="comment-card">
                  <mat-card-content>
                    @for (block of commentBlocks; track $index) {
                      <p [class.cmt-heading]="block[0]?.heading">@for (seg of block; track $index) {@if (seg.move) {<button type="button" class="cmt-move" [class.active]="seg === activeMove" [attr.aria-current]="seg === activeMove ? 'true' : null" [attr.aria-label]="figurine() ? (seg.move | san:'spokenText') : null" (click)="previewVariationMove(seg)">{{ seg.move | san:'text' }}</button>} @else {<span>{{ seg.text }}</span>}}</p>
                    }
                    @if (variationPreview) {
                      <div class="cmt-variation-bar">
                        <span>{{ (variationPreview.threat ? 'book.variation.previewingThreat' : 'book.variation.previewing') | translate }}</span>
                        <button mat-stroked-button type="button" (click)="exitVariationPreview()">
                          <mat-icon>undo</mat-icon> {{ 'common.back' | translate }}
                        </button>
                      </div>
                    }
                    @if (selected.commentMachine) {
                      <app-machine-note [clickable]="!!courseLang.source(langRef)" (original)="showOriginal()" />
                    }
                  </mat-card-content>
                </mat-card>
              }

              <div class="line-nav">
                <button mat-stroked-button (click)="prevLine()" [disabled]="selectedIndex <= 0">
                  <mat-icon>chevron_left</mat-icon>{{ 'courses.browse.prevLine' | translate }}
                </button>
                <button mat-stroked-button (click)="nextLine()" [disabled]="selectedIndex >= lines.length - 1">
                  {{ 'courses.browse.nextLine' | translate }}<mat-icon>chevron_right</mat-icon>
                </button>
              </div>
              </div>
            } @else {
              <p class="select-hint">{{ 'courses.browse.selectHint' | translate }}</p>
            }
          </section>
        </div>
      }
    </div>
  `,
  styles: [`
    /* App-Vollbild (Host-Klasse auf app-root): Seitenkopf weg — das Brett bekommt den Platz. */
    :host-context(.app-fullscreen) .browse-head { display: none; }
    .browse-container { max-width: min(var(--page-max-width), 96vw); margin: 16px auto; padding: 0 16px; }
    .browse-head { display: flex; align-items: center; gap: 8px; margin-bottom: 12px; }
    .head-spacer { flex: 1; }
    .line-pick-hit { display: inline-flex; align-items: center; justify-content: center; flex: none;
      align-self: stretch; padding: 0 2px 0 6px; cursor: pointer; }
    .line-pick { margin: 0; cursor: pointer; accent-color: var(--mat-sys-primary); }
    .head-text { min-width: 0; }
    .head-text h1 { margin: 0; font-size: 1.25rem; }
    .sub { margin: 2px 0 0; color: color-mix(in srgb, var(--rh-ink) 60%, transparent); font-size: 0.85rem; }
    .dot { margin: 0 6px; opacity: 0.5; }
    .empty-state, .select-hint { color: color-mix(in srgb, var(--rh-ink) 60%, transparent); font-style: italic; }
    .select-hint { padding: 16px 0; }

    .browse-body { display: flex; gap: 16px; align-items: flex-start; }
    /* UI-Sweep 2026-10-11 (r2-rp-browse-list): Liste breiter (Titel wie „PATTERN 1 (#1) Increasing Pawn Power"
       waren sonst nicht unterscheidbar), die Lücke zum Brett schrumpft dafür. */
    .line-list {
      flex: 0 0 clamp(300px, 34vw, 460px); max-height: calc(100vh - 160px);
      overflow: hidden auto;   /* waagrecht nie: die 48-px-Tippflächen der Symbolknöpfe ragen 4 px über den Rand */
      border: 1px solid color-mix(in srgb, currentColor 12%, transparent); border-radius: 8px;
      padding: 4px 4px 10px;   /* unten mehr: die Tippflächen der letzten Zeile machten sonst schon bei zwei Linien eine Rollleiste */
    }
    .chapter-head {
      font-size: 0.72rem; font-weight: 700; text-transform: uppercase; letter-spacing: .04em;
      color: color-mix(in srgb, var(--rh-ink) 55%, transparent); padding: 10px 8px 4px;
    }
    .chapter-toggle {
      display: flex; align-items: center; gap: 8px; width: 100%; min-height: 44px; text-align: left; cursor: pointer;
      padding: 8px; background: none; border: 0; border-top: 1px solid color-mix(in srgb, currentColor 10%, transparent); font-family: inherit;
    }
    .chapter-toggle:first-child { border-top: 0; }
    .chapter-toggle .chapter-name { flex: 1 1 auto; min-width: 0; }
    .chapter-toggle .chapter-count { flex: none; font-weight: 400; text-transform: none; letter-spacing: 0; }
    .chapter-toggle mat-icon { flex: none; font-size: 20px; width: 20px; height: 20px; }
    .line-row {
      display: flex; align-items: center; border-radius: 6px;
    }
    .line-row:hover { background: color-mix(in srgb, currentColor 8%, transparent); }
    .line-row.active { background: color-mix(in srgb, var(--mat-sys-primary, #1565c0) 18%, transparent); }
    .line-item {
      display: flex; align-items: center; gap: 8px; flex: 1; min-width: 0; text-align: left;
      background: none; border: none; cursor: pointer; color: inherit;
      padding: 7px 8px; border-radius: 6px; font-size: 0.85rem;
    }
    .line-row.active .line-item { font-weight: 600; }
    .status-icon { display: inline-flex; width: 18px; flex: none; }
    /* Status für Screenreader (das Symbol ist aria-hidden, der Tooltip hängt an einem nicht fokussierbaren Element). */
    .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
    .status-icon mat-icon { font-size: 18px; width: 18px; height: 18px; }
    .status-icon.status-solved mat-icon { color: var(--rh-success); }
    .status-icon.status-failed mat-icon { color: color-mix(in srgb, var(--rh-error) 80%, var(--rh-ink)); }
    .line-idx { font-variant-numeric: tabular-nums; opacity: 0.55; min-width: 22px; text-align: right; }
    .line-label { flex: 1; min-width: 0; overflow: hidden; display: -webkit-box; -webkit-box-orient: vertical;
      -webkit-line-clamp: 2; line-clamp: 2; overflow-wrap: anywhere; line-height: 1.3; }
    @media (max-width: 299.98px) { .line-row { flex-wrap: wrap; } .line-item { flex: 1 0 100%; box-sizing: border-box; } .line-actions { margin-left: auto; } }   /* Handy mit UI-Größe ab 150 % (DESIGN 3.7) */
    .info-badge { font-size: 16px; width: 16px; height: 16px; opacity: 0.6; }
    .line-actions { display: flex; align-items: center; flex: none; padding-right: 2px; }
    /* Herz/Teilen sitzen auf der Textzeile: ohne padding 0 rechnete der Icon-Knopf sein Polster für 40 px
       und schob das Symbol in der 30-px-Box nach unten (r2-rp-browse-list). */
    .line-action {
      width: 30px; height: 30px; line-height: 30px; padding: 0;
      display: inline-flex; align-items: center; justify-content: center;
      --mdc-icon-button-state-layer-size: 30px; --mdc-icon-button-icon-size: 17px;
      opacity: 0.5;
    }
    .line-row:hover .line-action { opacity: 0.8; }
    .line-action:hover { opacity: 1; }
    .line-action mat-icon { font-size: 17px; width: 17px; height: 17px; }
    .line-action.faved { opacity: 1; }
    .line-action.faved mat-icon { color: #e53935; }
    /* d5-rk-browse-linienzeile-tippziel-klein (DESIGN: Tippziele ≥ 44 px): am Handy/Touch waren Linienzeilen ~31 px
       hoch, Kästchen 13 px und Herz/Teilen 30 px — jetzt 44-px-Zeile, Kästchen in 44 × 44 Trefferfläche, Knöpfe 44 px. */
    @media (pointer: coarse), (max-width: 599.98px) {
      .line-row { min-height: 44px; }
      .line-pick-hit { min-width: 44px; min-height: 44px; padding: 0; }
      .line-pick { width: 20px; height: 20px; }
      .line-action { width: 44px; height: 44px; line-height: 44px; --mdc-icon-button-state-layer-size: 44px; }
    }

    /* UI-Sweep 2026-10-11 (d2-rk-browse-gross-brett-klein): am großen Bildschirm wächst das Brett mit der Höhe
       (bis 820 px), Zugleiste und Linienknöpfe bleiben über der Falz. a1-rk-browse-laptop-linienknoepfe-falz: die
       Untergrenze 560 px schob „Vorige/Nächste Linie“ am Laptop (1366 × 768) unter die Falz — jetzt 400 px, sodass
       das Brett dort der Höhe folgt (≈ 444 px). 324 px = 158 px darüber, 154 px Leiste, einzeilige Zugfolge und Linienknöpfe
       darunter, 12 px Luft. --browse-board ist die EINE Breite für Brett, Zugfolge und Kommentar (d15-rk-browse-zugfolge-brettkante). */
    .board-pane {
      --browse-board: min(60vw, max(400px, calc(100vh - 324px)), 820px);
      flex: 1; min-width: 0; display: flex; flex-direction: column; align-items: center; gap: 12px;
    }
    .board-wrap { position: relative; width: 100%; max-width: var(--browse-board); }
    .board-side { display: contents; }
    .ply-count { min-width: 56px; text-align: center; font-variant-numeric: tabular-nums; }
    /* Mit app-move-nav misst die Leiste 348 px (Maus) bzw. 364 px (Finger), ab 100 Halbzügen rund 13 px mehr. Schmale
       Handys lassen zuerst den Abstand weg (Finger 328 px, passt bei 360 px Breite); was dann nicht passt, bricht um,
       statt aus dem Fenster zu ragen. Die Tippflächen bleiben gleich groß. */
    .controls { display: flex; flex-wrap: wrap; justify-content: center; align-items: center; gap: 6px; }
    @media (max-width: 411.98px) { .controls { column-gap: 0; } }
    .move-strip {
      display: flex; flex-wrap: wrap; gap: 2px 4px; align-items: baseline; width: 100%;
      max-width: var(--browse-board); font-size: 0.85rem;
    }
    /* UI-Sweep v1 (v1-rk-browse-zugliste-handy-abgeschnitten): kein eigener Scrollkasten (DESIGN 5.11) — die
       ganze Zugfolge bricht um, die Linienknöpfe rutschen nach unten statt eine halbe Zeile abzuschneiden. */
    .move-no { opacity: 0.5; font-variant-numeric: tabular-nums; margin-left: 4px; }
    .move-pair { display: inline-flex; align-items: baseline; white-space: nowrap; }
    .san { background: none; border: none; cursor: pointer; color: inherit; padding: 1px 4px; border-radius: 4px; font-size: 0.85rem; }
    .san:hover { background: color-mix(in srgb, currentColor 10%, transparent); }
    .san.current { background: color-mix(in srgb, var(--mat-sys-primary, #1565c0) 22%, transparent); font-weight: 700; }
    .comment-card, .browse-why { width: 100%; max-width: var(--browse-board); }
    .comment-card p { margin: 0 0 6px; }
    .comment-card p:last-child { margin-bottom: 0; }
    .comment-card p.cmt-heading { font-weight: 700; margin-bottom: 2px; }
    .cmt-move {
      font: inherit; font-weight: 600; cursor: pointer;
      color: var(--mat-sys-primary, #1565c0);
      background: color-mix(in srgb, currentColor 10%, transparent);
      border: 1px solid color-mix(in srgb, currentColor 35%, transparent);
      border-radius: 4px; padding: 0 4px; margin: 0 1px; white-space: nowrap;
    }
    .cmt-move.active { scroll-margin: 16px; background: var(--mat-sys-primary); color: var(--mat-sys-on-primary); }
    .cmt-move:not(.active):hover { background: color-mix(in srgb, currentColor 22%, transparent); }
    .cmt-variation-bar {
      display: flex; align-items: center; gap: 8px; margin-top: 6px;
      font-size: 0.85em; color: color-mix(in srgb, var(--rh-ink) 70%, transparent);
    }
    .line-nav { display: flex; gap: 8px; }
    @media (max-width: 299.98px) { .line-nav { flex-wrap: wrap; } }   /* Handy mit UI-Größe ab 150 % (DESIGN 3.7) */

    /* a1-rk-browse-breitstufe (DESIGN 4.1): Brettseite ab 2400 px im breiten Token; das Brett wächst nur bis zur
       Fensterhöhe. */
    @media (min-width: 2400px) {
      .browse-container { max-width: min(var(--page-max-width-wide, 1880px), 96vw); }
      .board-pane { --browse-board: min(60vw, calc(100vh - 324px)); }
    }

    /* Einspaltig bis 899.98 px (DESIGN 4.2/5.12, b1-rk-browse-tablet-eng): am Tablet stand sonst eine 300-px-Liste mit
       gekappten Titeln neben einem 456-px-Brett. Das Brett steht mittig bis Fensterhöhe; die Liste läuft in voller
       Breite mit der Seite — kein 260-px-Kasten im Kasten (DESIGN 5.3, b1-rk-browse-liste-kasten-einspaltig), die
       Kapitelköpfe kleben beim Scrollen oben und halten die lange Liste einordenbar (4.6 Nr. 11/12). */
    @media (max-width: 899.98px) {
      .browse-body { flex-direction: column; }
      .line-list { flex: none; width: 100%; max-height: none; overflow: visible; background: none; }
      .chapter-head { position: sticky; top: 0; z-index: 1; background: var(--mat-sys-surface); }
      /* UI-Sweep 2026-10-11 (d2-rk-browse-handy-liste-vor-brett): einspaltig ist das Brett die Hauptsache — es steht
         vor der Linienliste. */
      .board-pane { --browse-board: min(100%, max(320px, calc(100vh - 300px))); order: -1; align-self: stretch; }
    }
    @media (max-width: 768px) {
      /* Der Titel bleibt einzeilig mit „…". */
      .head-text h1 { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    }
    /* App-Vollbild ab 900 px (Nutzermeldung 2026-12-13, Boox Tab X C): das Brett so groß, wie es die Fläche zulässt —
       vorher blieb es neben der Linienliste bei 566 px (hochkant) bzw. 659 px (quer), und darunter war alles leer.
       Quer: Brett links über die Höhe, rechts Steuerung, Züge, Kommentar und darunter die Liste. 370 px für die rechte
       Spalte, davon bleiben ihr 342 px: die Steuerleiste misst ohne Abstand 328 px (Finger) bzw. 312 px (Maus), ab
       100 Halbzügen rund 13 px mehr. Rechts oben Platz für die beiden Vollbild-Knöpfe. */
    @media (min-width: 900px) and (orientation: landscape) {
      :host-context(.app-fullscreen) {
        .browse-container { max-width: none; margin: 0; padding: 0.5rem; }
        .browse-body { display: grid; gap: 0.5rem 0.75rem; align-items: start; height: calc(100vh - 1rem);
          grid-template-columns: auto minmax(0, 1fr); grid-template-rows: auto minmax(0, 1fr); }
        .board-pane { display: contents; }
        .board-wrap { grid-column: 1; grid-row: 1 / span 2; max-width: none; width: min(calc(100vh - 1rem), calc(100vw - 370px)); }
        .board-side { grid-column: 2; grid-row: 1; display: flex; flex-direction: column; align-items: center; gap: 12px;
          max-height: calc(100vh - 1rem - 240px); overflow-y: auto; padding-top: 38px; }
        .controls { column-gap: 0; }
        .select-hint { grid-column: 2; grid-row: 1; }
        .line-list { grid-column: 2; grid-row: 2; max-height: 100%; box-sizing: border-box; }
        .move-strip, .comment-card, .browse-why { max-width: none; }
      }
    }
    /* Hochkant: einspaltig wie unter 900 px — Brett über die volle Breite, Steuerung und Liste darunter. */
    @media (min-width: 900px) and (orientation: portrait) {
      :host-context(.app-fullscreen) {
        .browse-container { max-width: none; margin: 0; padding: 42px 0.5rem 0.5rem; }
        .browse-body { flex-direction: column; }
        .board-pane { order: -1; align-self: stretch; }
        .board-wrap { max-width: min(100%, calc(100vh - 42px - 14rem)); }
        .move-strip, .comment-card, .browse-why { max-width: min(100%, calc(100vh - 42px - 14rem)); }
        .line-list { flex: none; width: 100%; box-sizing: border-box; max-height: none; overflow: visible; background: none; }
        .chapter-head { position: sticky; top: 0; z-index: 1; background: var(--mat-sys-surface); }
      }
    }
    .fc-menu-btn { display: none; }
    /* UI-Sweep z1 (z1-rk-browse-titel): am Handy darf der Kurstitel zwei Zeilen haben (sonst blieb nur „100 Endspiele, die …"),
       der Flashcards-Knopf wird zum Symbolknopf. */
    @media (max-width: 599.98px) {
      .head-text { flex: 1 1 auto; }
      .head-text h1 { white-space: normal; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical;
        overflow: hidden; font-size: 1.1rem; line-height: 1.3; }
      .head-spacer { display: none; }
      .fc-btn { display: none; }
      .fc-menu-btn { display: inline-flex; flex: 0 0 auto; }
    }
  `]
})
export class CourseBrowseComponent implements OnInit, OnDestroy {
  readonly figurine = figurineNotation;
  bookId!: number;
  /** undefined = ganzes Buch; sonst der (aufgelöste) Kapitelname (null = „ohne Kapitel"). */
  chapterName: string | null | undefined = undefined;
  /** Angezeigter Name des gefilterten Kapitels (Übersetzung aus der Kapitelliste, sonst das Original). */
  chapterDisplay: string | null = null;
  bookTitle = '';
  /** Gewählter Kapitel-Index (Route) — für das Neuladen in einer anderen Sprache. */
  private chapterIndex: number | null = null;
  /** Abfrage des Zurück-Pfeils: im Kapitel `?chapter=<Index>`, damit die Kursseite genau dieses Kapitel aufklappt. */
  get backParams(): Record<string, number> | null {
    return this.chapterIndex != null ? { chapter: this.chapterIndex } : null;
  }
  /** Dateiname des Kurses (aus den Linien) — Schlüssel für die Sprachwahl am Einzel-Puzzle. */
  private fileName: string | null = null;

  loading = true;
  /** Fehler des Erst-Ladens (Linien oder Kapitel, F1-014): `app-load-error` statt „keine Linien“. */
  loadError: unknown = null;
  lines: BookPuzzleDto[] = [];
  groups: ChapterGroup[] = [];

  /** Einspaltig (bis 899.98 px) werden die Kapitel zu Aufklappern (Falz-Runde 16.10.). */
  readonly foldChapters = singleColumnSignal();
  /** Ausdrücklich auf-/zugeklappte Kapitel (Schlüssel); `null` = noch nichts getippt → offen ist das Kapitel der Auswahl. */
  private openChapters: Set<string | null> | null = null;

  selected: BookPuzzleDto | null = null;
  selectedIndex = -1;

  // Zug-Durchsicht-Zustand der aktuellen Linie
  plyIndex = 0;
  totalPlies = 0;
  boardFen = '';
  orientation: 'white' | 'black' = 'white';
  turnColor: 'white' | 'black' = 'white';
  lastMove?: [Key, Key];
  isCheck = false;
  comment: string | null = null;
  reviewShapes: DrawShape[] = [];
  sanMoves: string[] = [];
  /** Zugnummer vor jedem Halbzug des Streifens („23…"/„24." bzw. null) — aus Seite am Zug und
   *  Vollzugzähler der Linien-FEN, nicht „Weiß ab 1." (Kurslinien beginnen oft mitten in der Partie). */
  moveNumbers: (string | null)[] = [];


  autoplay = false;

  /** Brett-Vorschau eines angeklickten Kommentar-Zugs (überlagert boardFen/lastMove); null = aus. */
  variationPreview: { fen: string; lastMove: [Key, Key]; threat?: boolean } | null = null;
  private readonly cmtCache = new CommentBlockCache();

  private uciMoves: string[] = [];
  private shapesByPly: Record<number, DrawShape[]> = {};
  private autoplayTimer: ReturnType<typeof setInterval> | null = null;

  /** Bearbeitungsstatus je Linie (✓ gelöst / ✗ versucht-aber-nicht-gelöst) + favorisierte Linien. */
  private solvedIds = new Set<number>();
  private failedIds = new Set<number>();
  private favoriteIds = new MarkSet<number>();

  constructor(
    private route: ActivatedRoute,
    private router: Router,
    private courseService: CourseService,
    private snackbar: SnackbarService,
    private translate: TranslateService,
    private auth: AuthService,
    private favorites: FavoritesService,
    private dialog: MatDialog,
    private worksheets: WorksheetService,
    readonly courseLang: CourseLanguageService,
  ) {}

  /** Dieser Kurs für die Sprachwahl. */
  get langRef(): CourseRef {
    return { bookId: this.bookId, fileName: this.fileName };
  }

  /** Angezeigter Linien-Titel (Übersetzung, sonst das Original). */
  lineTitle(line: BookPuzzleDto): string | null {
    return labelOr(line.titleLabel, line.title);
  }

  /** Beschriftung in der Liste: Titel, sonst die Rundenangabe der PGN — außer sie wiederholt nur die Nummer davor („1 1“). */
  lineLabel(line: BookPuzzleDto): string | null {
    const title = this.lineTitle(line);
    if (title) return title;
    return line.round && line.round !== String(this.lineNumber(line)) ? line.round : null;
  }

  /** Sprache gewählt: merken und die Linien in ihr neu laden — Linie und Zug bleiben stehen. */
  pickLanguage(lang: string): void {
    this.courseLang.setChoice(this.langRef, lang);
    this.load(this.chapterIndex, true);
  }

  /** „maschinell übersetzt" angeklickt → aufs Original. */
  showOriginal(): void {
    const source = this.courseLang.source(this.langRef);
    if (source) this.pickLanguage(source);
  }

  get isLoggedIn(): boolean { return this.auth.isLoggedIn; }

  get commentLines(): string[] {
    return (this.comment ?? '').split(/\n{2,}|\n/).map(s => s.trim()).filter(Boolean);
  }

  /** {@link commentLines} in klickbare Segmente zerlegt (Text + spielbare Zug-Chips). Gecacht je
   *  Linie + Kommentar-Inhalt — die Auflösung hängt nur von Linien-FEN/-Zügen ab, nicht vom Ply. */
  get commentBlocks(): CommentSegment[][] {
    return this.cmtCache.get(this.selected?.id ?? 0, this.commentLines, this.selected?.fen ?? '', () => this.uciMoves,
      { moveComments: this.selected?.moveComments });
  }

  /** Spielt die angeklickte Variante bis zu diesem Zug als Brett-Vorschau (view-only). */
  previewVariationMove(seg: CommentSegment): void {
    if (!seg.fen || !seg.from || !seg.to) return;
    this.stopAutoplay();
    this.pickedMove = seg;
    this.variationPreview = { fen: seg.fen, lastMove: [seg.from as Key, seg.to as Key], ...(seg.threat ? { threat: true } : {}) };
  }

  private pickedMove: CommentSegment | null = null;
  /** Der Kommentarzug, dessen Stellung auf dem Brett steht. */
  get activeMove(): CommentSegment | null { return this.variationPreview ? this.pickedMove : null; }

  /** Vorschau beenden → zurück zur aktuellen Linien-Stellung. */
  exitVariationPreview(): void { this.variationPreview = null; }

  ngOnInit(): void {
    this.bookId = Number(this.route.snapshot.paramMap.get('bookId'));
    const chapIdxRaw = this.route.snapshot.paramMap.get('chapterIndex');
    const chapterIndex = chapIdxRaw != null ? Number(chapIdxRaw) : null;
    this.chapterIndex = chapterIndex;
    this.load(chapterIndex);
    this.loadStatus();
    // Welche Sprachen der Kurs hat (für die Auswahl) — still, die Linien nennen sie ohnehin mit.
    this.courseLang.ensureLanguages(this.bookId, () => this.courseService.getTranslations(this.bookId));
  }

  /** Lädt den Pro-Linien-Bearbeitungsstatus (✓/✗) + die favorisierten Buch-Linien des Users. */
  /**
   * Die Stellung, die gerade auf dem Brett steht (beliebiger Halbzug der Linie, auch eine
   * angeklickte Kommentar-Variante), aufs Aufgabenblatt schicken. Bewusst der Brett-Stand und
   * nicht die Aufgaben-Stellung der Linie: hier blättert man durch und findet das Diagramm, das
   * man drucken will.
   */
  sendPositionToWorksheet(target: number | null): void {
    const preview = this.variationPreview;
    const fen = preview ? preview.fen : this.boardFen;
    if (!fen || !this.selected) return;
    // Steht das Brett genau auf der Aufgabenstellung der Linie, kommt der Kommentar mit, den der Löser dort
    // vor dem ersten eigenen Zug zeigt (ohne Lösung) — mitten in der Linie passte er nicht zur Stellung.
    const sp = typeof this.selected.startPly === 'number' ? this.selected.startPly : 0;
    const text = !preview && this.plyIndex === Math.max(sp + 1, 0) ? preMoveComment(this.selected) : '';
    this.worksheets.sendAndNotify(target, [{
      fen,
      ...(text ? { text } : {}),
      // Ausrichtung = wer HIER am Zug ist (nicht die Sicht der Linie): auf dem Blatt und hinter
      // dem geteilten Link löst diese Seite die Aufgabe.
      orientation: this.turnColor,
      // Lösung = der Rest der Linie ab dieser Stelle. In einer Varianten-Vorschau gibt es keine
      // (die Züge stehen nur im Kommentar) — dann bleibt die Aufgabe eine zum Rechnen.
      solutionMoves: preview ? '' : this.uciMoves.slice(this.plyIndex).join(' '),
      sourceThemes: this.selected.tags ?? '',
      source: 'Book',
      sourceId: this.selected.id,
      bookId: this.bookId,
    }]);
  }

  private loadStatus(): void {
    this.courseService.getLineStatus(this.bookId).subscribe({
      next: s => { this.solvedIds = new Set(s.solvedIds); this.failedIds = new Set(s.failedIds); },
      error: () => {},
    });
    // Persistente Flashcard-Markierungen des Users in diesem Kurs.
    this.courseService.getFlashcardMarks(this.bookId).subscribe({
      next: m => this.marked.replace(m.lineIds),
      error: () => {},
    });
    if (this.isLoggedIn) {
      this.favorites.list(500).subscribe({
        next: favs => this.favoriteIds.replace(favs.filter(f => f.source === 'Book').map(f => f.puzzleId)),
        error: () => {},
      });
    }
  }

  ngOnDestroy(): void {
    this.stopAutoplay();
  }

  /**
   * Linien laden — in der gewählten Sprache (`?lang=`). `keepPosition`: nach einem Sprachwechsel
   * dieselbe Linie und denselben Halbzug wieder aufschlagen (nur die Texte ändern sich).
   */
  private load(chapterIndex: number | null, keepPosition = false): void {
    const keep = keepPosition && this.selected ? { id: this.selected.id, ply: this.plyIndex } : null;
    if (!keep) { this.loading = true; this.loadError = null; }
    // Sprachwechsel (keep): die Linien stehen schon — nur melden, nicht durch den Ladefehler ersetzen.
    const failed = (err: unknown) => {
      this.loading = false;
      if (keep) this.snackbar.info(this.translate.instant('courses.browse.loadFailed'), { action: 'common.ok', duration: 3000 });
      else this.loadError = err ?? true;
    };
    const lang = this.courseLang.requestLang(this.langRef);
    this.courseService.getBookPuzzles(this.bookId, lang).subscribe({
      next: puzzles => {
        this.bookTitle = puzzles.find(p => p.bookTitle)?.bookTitle || puzzles[0]?.bookFileName || '';
        this.fileName = puzzles[0]?.bookFileName ?? this.fileName;
        this.courseLang.rememberFile(this.bookId, this.fileName);
        this.courseLang.noteLines(this.langRef, puzzles);
        if (chapterIndex != null) {
          // Kapitelname über die Kapitel-Übersicht auflösen, dann Linien darauf filtern. Gefiltert wird
          // über den SCHLÜSSEL (Original), angezeigt das Label.
          this.courseService.getChapters(this.bookId, lang).subscribe({
            next: chapters => {
              const ch = chapters.find(c => c.index === chapterIndex);
              this.chapterName = ch ? ch.name : null;
              this.chapterDisplay = ch ? labelOr(ch.label, ch.name) : null;
              this.setLines(puzzles.filter(p => (p.chapter || null) === (this.chapterName ?? null)), keep);
              this.loading = false;
            },
            // Kapitel angefragt, aber nicht auflösbar: Ladefehler statt stillschweigend das ganze Buch (F1-014).
            error: err => failed(err),
          });
        } else {
          this.chapterName = undefined;
          this.chapterDisplay = null;
          this.setLines(puzzles, keep);
          this.loading = false;
        }
      },
      error: err => failed(err),
    });
  }

  /** „Erneut versuchen“ des Ladefehlers. */
  retryLoad(): void { this.load(this.chapterIndex); }

  private setLines(lines: BookPuzzleDto[], keep: { id: number; ply: number } | null = null): void {
    this.lines = lines;
    this.groups = this.groupByChapter(lines);
    const again = keep ? lines.find(l => l.id === keep.id) : undefined;
    if (again) {
      this.selectLine(again);
      this.goTo(keep!.ply);
    } else if (lines.length) {
      this.selectLine(lines[0]);
    }
  }

  /** Gruppiert die Linien nach Kapitel in Vorkommens-Reihenfolge (Server liefert bereits nach Round sortiert).
   *  Gruppiert wird über den SCHLÜSSEL (`chapter`), beschriftet mit dem Label der ersten Linie, die eins trägt. */
  private groupByChapter(lines: BookPuzzleDto[]): ChapterGroup[] {
    return groupByChapter(lines, line => line.chapter || null)
      .map(g => ({
        name: g.key,
        label: labelOr(g.lines.find(l => l.chapterLabel)?.chapterLabel, g.key),
        lines: g.lines,
      }));
  }

  /** Ist das Kapitel aufgeklappt? Ohne Aufklapper (breit, ein Kapitel, Kapitelfilter) immer. */
  isChapterOpen(g: ChapterGroup): boolean {
    if (!this.foldChapters() || this.chapterName !== undefined || this.groups.length <= 1) return true;
    if (this.openChapters) return this.openChapters.has(g.name);
    return !!this.selected && g.lines.includes(this.selected);
  }

  /** Die Linien eines Kapitels, die gerade in der Liste stehen (zugeklappt: keine). */
  chapterLinesShown(g: ChapterGroup): BookPuzzleDto[] {
    return this.isChapterOpen(g) ? g.lines : [];
  }

  toggleChapter(g: ChapterGroup): void {
    const open = new Set(this.groups.filter(x => this.isChapterOpen(x)).map(x => x.name));
    if (open.has(g.name)) open.delete(g.name); else open.add(g.name);
    this.openChapters = open;
  }

  /** 1-basierte laufende Nummer der Linie in der aktuellen (gefilterten) Liste. */
  lineNumber(line: BookPuzzleDto): number {
    return this.lines.indexOf(line) + 1;
  }

  /** Bearbeitungsstatus der Linie: gelöst (✓), versucht-aber-nicht-gelöst (✗) oder noch offen. */
  lineStatus(line: BookPuzzleDto): 'solved' | 'failed' | 'none' {
    if (this.solvedIds.has(line.id)) return 'solved';
    if (this.failedIds.has(line.id)) return 'failed';
    return 'none';
  }

  isFavorite(line: BookPuzzleDto): boolean {
    return this.favoriteIds.has(line.id);
  }

  /** Linie „lieben"/entlieben (optimistisch, Rollback bei Serverfehler; idempotent). */
  toggleFavorite(line: BookPuzzleDto, ev: Event): void {
    ev.stopPropagation();
    if (!this.isLoggedIn) return;
    // Optimistisch umschalten, bei Serverfehler zurueckrollen — dieselbe Mechanik wie bei den
    // Flashcard-Markierungen, deshalb derselbe Helfer (`MarkSet`). Der Favoriten-Tracker der
    // Loeser (`features/puzzles/favorite-tracker.ts`) bleibt bewusst eigen: er fuehrt ZWEI Ids
    // und uebernimmt die Server-Antwort als Wahrheit.
    this.favoriteIds.toggle(line.id, (id, next) =>
      next ? this.favorites.add('book', id) : this.favorites.remove('book', id));
  }

  /** Teilen-Dialog für eine Linie (Deep-Link auf das einzelne Buch-Puzzle + „An Freund schicken"). */
  shareLine(line: BookPuzzleDto, ev: Event): void {
    ev.stopPropagation();
    const url = bookShareUrl(publicOrigin(), line.id);
    this.dialog.open(SharePuzzleDialogComponent, {
      data: {
        url,
        puzzleId: line.id,
        source: 'book',
        needsShareLink: this.isLoggedIn && !!line.needsShareLink,
        canChallenge: this.isLoggedIn && !line.isInfoOnly,
      },
      width: '400px',
      maxWidth: '95vw',
    });
  }

  /** PERSISTENT als Flashcard markierte Linien (Server-Zustand, beim Laden geholt). */
  marked = new MarkSet<number>();

  /** Markierung umschalten — optimistisch, bei Fehler zurückrollen (siehe `MarkSet`). */
  toggleMark(line: { id: number }, event: Event): void {
    event.stopPropagation();
    this.marked.toggle(line.id, (id, next) => this.courseService.setFlashcardMark(this.bookId, id, next));
  }

  /** Eigener Bereich „nur markierte Flashcards" dieses Kurses. */
  openMarkedFlashcards(): void {
    this.router.navigate(['/courses', this.bookId, 'flashcards'], { queryParams: { marked: 1 } });
  }

  /** Aktuelle Ansicht (Kapitel bzw. ganzer Kurs) als Flashcards. */
  printFlashcards(): void {
    const queryParams: Record<string, string> = {};
    if (this.chapterName !== undefined) queryParams['chapter'] = this.chapterName || '';
    this.router.navigate(['/courses', this.bookId, 'flashcards'], { queryParams });
  }

  selectLine(line: BookPuzzleDto): void {
    this.stopAutoplay();
    this.selected = line;
    // Springt die Auswahl (Tasten, „Nächste Linie") in ein zugeklapptes Kapitel, klappt es auf.
    if (this.openChapters) this.openChapters.add(line.chapter || null);
    this.selectedIndex = this.lines.indexOf(line);
    this.shapesByPly = parseMoveShapes(line.moveShapes);
    this.uciMoves = (line.moves || '').split(' ').filter(Boolean);
    this.totalPlies = this.uciMoves.length;
    // SAN-Folge einmal aus der FEN ableiten (für den Zug-Streifen).
    this.sanMoves = this.buildSan(line.fen, this.uciMoves);
    this.moveNumbers = moveNumberLabels(line.fen, this.sanMoves.length);
    // Orientierung aus der Seite am Zug in der Startstellung (wie Info-Durchsicht); bei einer von
    // chess.js abgelehnten Diagramm-FEN direkt aus dem 2. FEN-Feld.
    const chess = tryLoadFen(line.fen);
    this.orientation = (chess ? chess.turn() : fenSideToMove(line.fen)) === 'w' ? 'white' : 'black';
    this.goTo(0);
  }

  private buildSan(fen: string, ucis: string[]): string[] {
    const chess = tryLoadFen(fen);
    if (!chess) return [...ucis];   // illegale Diagramm-FEN → kein SAN ableitbar, roher UCI-Zug
    const san: string[] = [];
    for (const uci of ucis) {
      try { san.push(applyUci(chess, uci).san); } catch { san.push(uci); }
    }
    return san;
  }

  /** Ganze Linie ab FEN durchklicken (index = Anzahl gespielter Halbzüge) — dieselbe Regel wie
   *  der Buch-Solver (`lineStepAt`, inkl. Chessable-Muster-Diagrammen mit ILLEGALER FEN, die rein per
   *  Koordinaten nachgespielt werden). */
  goTo(index: number): void {
    if (!this.selected) return;
    this.variationPreview = null;   // Stellungswechsel → Varianten-Vorschau beenden
    const step = lineStepAt(this.selected.fen, this.uciMoves, index);
    this.plyIndex = step.index;
    this.lastMove = step.lastMove;
    this.boardFen = step.fen;
    this.turnColor = step.turnColor;
    this.isCheck = step.isCheck;
    // Zuletzt kommentierter Halbzug im Bereich [-1 .. zuletzt gespielt] (-1 = Einleitung der Linie).
    // Von Hand eingefügte Stellungen tragen nur den Linien-Kommentar.
    this.comment = latestCommentUpTo(this.selected.moveComments, -1, step.index - 1) ?? (step.index === 0 ? this.selected.comment ?? null : null);
    this.reviewShapes = this.shapesByPly[step.index - 1] ?? [];
    if (this.autoplay && step.index >= this.totalPlies) this.stopAutoplay();
  }

  nextPly(): void { this.stopAutoplay(); this.goTo(this.plyIndex + 1); }
  prevPly(): void { this.stopAutoplay(); this.goTo(this.plyIndex - 1); }
  first(): void { this.stopAutoplay(); this.goTo(0); }
  last(): void { this.stopAutoplay(); this.goTo(this.totalPlies); }

  toggleAutoplay(): void {
    if (this.autoplay) { this.stopAutoplay(); return; }
    if (this.plyIndex >= this.totalPlies) this.goTo(0);
    this.autoplay = true;
    this.autoplayTimer = setInterval(() => {
      if (this.plyIndex >= this.totalPlies) { this.stopAutoplay(); return; }
      this.goTo(this.plyIndex + 1);
    }, 1100);
  }

  private stopAutoplay(): void {
    this.autoplay = false;
    if (this.autoplayTimer) { clearInterval(this.autoplayTimer); this.autoplayTimer = null; }
  }

  prevLine(): void {
    if (this.selectedIndex > 0) this.selectLine(this.lines[this.selectedIndex - 1]);
  }
  nextLine(): void {
    if (this.selectedIndex < this.lines.length - 1) this.selectLine(this.lines[this.selectedIndex + 1]);
  }

  @HostListener('window:keydown', ['$event'])
  onKeyDown(e: KeyboardEvent): void {
    // Nicht im offenen Menue („An Aufgabenblatt"): Pfeil runter waehlte dort das Ziel UND sprang zur naechsten
    // Linie — Enter schickte dann deren Stellung aufs Blatt.
    if (!isBoardHotkey(e)) return;
    if (!this.selected) return;
    // Varianten im Kommentar gehen vor; ↓/↑ wechseln die Linie nur, wo der Kommentar keine hat. Umschalt+↓/↑ (und Bild↓/Bild↑) immer.
    const id = shortcutOf(e), move = commentKey(id, this.commentBlocks, this.activeMove);
    if (move !== undefined) {
      e.preventDefault();
      if (move) { this.previewVariationMove(move); showActiveMove(document); } else this.exitVariationPreview();
      return;
    }
    const act: Partial<Record<ShortcutId, () => void>> = {
      previous: () => this.prevPly(), next: () => this.nextPly(), first: () => this.first(), last: () => this.last(),
      variantUp: () => this.prevLine(), previousLine: () => this.prevLine(), variantDown: () => this.nextLine(), nextLine: () => this.nextLine(),
    };
    const run = id && act[id];
    if (!run) return;
    e.preventDefault();
    run();
  }

  shortcuts(): ShortcutId[] {
    if (!this.selected) return [];
    return [...commentShortcuts(this.commentBlocks, this.activeMove), ...available([this.selectedIndex < this.lines.length - 1, 'nextLine'], [this.selectedIndex > 0, 'previousLine'],
      [this.plyIndex > 0, 'previous', 'first'], [this.plyIndex < this.totalPlies, 'next', 'last'])];
  }
  laterShortcuts(): LaterShortcuts | null { return this.selected ? null : { when: 'line', keys: ['previous', 'next', 'first', 'last', 'nextLine', 'previousLine'] }; }
}
