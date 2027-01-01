import { ChangeDetectorRef, Component, HostListener, OnDestroy, OnInit, ChangeDetectionStrategy, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { RepertoireService } from '../../core/repertoire.service';
import { MatCardModule } from '@angular/material/card';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { MatDialog } from '@angular/material/dialog';
import { SnackbarService } from '../../core/snackbar.service';
import { apiErrorText } from '../../core/api-error';
import { AuthService } from '../../core/auth.service';
import { LoadErrorComponent } from '../../shared/load-error/load-error.component';
import { LoadingSpinnerComponent } from '../../shared/loading-spinner/loading-spinner.component';
import { BoardArrow, ChessBoardComponent, UserBoardMove } from '../../shared/pgn-viewer/chess-board.component';
import { canonSan, readTreeArrowsOn, sameArrows, treeArrows, writeTreeArrowsOn } from './repertoire-tree-arrows.util';
import { START_FEN } from '../../shared/pgn-viewer/pgn-parser';
import { RepertoireLinesComponent } from './repertoire-lines.component';
import { RepertoireTreeComponent } from './repertoire-tree.component';
import { RepertoireEditComponent } from './repertoire-edit.component';
import { HoleBoardView, RepertoireHolesComponent } from './repertoire-holes.component';
import { isInfoLineGame } from './repertoire-info-line.util';
import { TreePopularityService } from './tree-popularity.service';
import { Subscription, map, switchMap, timer } from 'rxjs';
import { ParsedGame } from '../../shared/pgn-viewer/pgn-parser';
import { TrainColor, chapterColorsOf, readChapterColorOverrides, readRepertoireColor, setChapterColorOverride, storeRepertoireColor } from '../../shared/repertoire/repertoire-color.util';
import { RepertoireLine, RepertoireViewerService, lineTitle } from './repertoire-viewer.service';
import { parsedGameToPgn } from './repertoire-line-pgn.util';
import { ShareLineDialogComponent } from './share-line-dialog.component';
import { CreateSubsetDialogComponent, CreateSubsetDialogData, CreateSubsetDialogResult } from './create-subset-dialog.component';
import { chaptersOf, subsetPgn } from './repertoire-subset.util';
import { MoveTreeService } from './move-tree.service';
import { exceedsSyncLimits } from '../../shared/pgn-viewer/pgn-parser';
import { commonStartFen, findPositionInGames, formatSansWithNumbers, mergeServerMatches, normalizeFen } from './position-filter.util';
import { RepertoireDetail } from '../../core/models';
import { isOfflineMode, setOfflineMode } from '../../core/offline-mode';
import { getRepertoireOffline, hasRepertoireOffline, readRepertoireOfflinePgn, refreshRepertoireOfflinePgn } from './repertoire-offline.util';
import { loadErrorKind } from '../../shared/load-error/load-error-cause';
import { downloadBlob } from '../../shared/download.util';
import { pgnFileName, repertoireDownloadPgn } from '../../shared/pgn-export.util';
import { isBoardHotkey } from '../../shared/keyboard.util';
import { ShortcutId, available, shortcutOf, LaterShortcuts } from '../../shared/shortcuts/shortcuts';
import { BoardViewService } from '../../shared/board-view/board-view.service';
import { injectLineStores } from '../lines/line-stores';
import { LineViewComponent } from '../lines/line-view.component';
import { RepertoireSupplementsComponent } from './supplements/supplements.component';
import { TakeHome, injectMoveTaker } from './take/move-taker';
import { AskSupplementStore, SupplementHome, SupplementStore } from './take/supplement-store';
import { RepertoireTrainingService } from './repertoire-training.service';
import { HasPresentation, PresentView } from '../../shared/present/present-frame';
import { mainPath, pathInReading } from './shown-path';
import { OwnMoves, pathOfCursor, placeOf } from '../../shared/reading/own-moves';
import { LineStore, OfflineLines } from '../lines/line-store';
import { formatResult } from '../../shared/format/result';
import { splitLineComment } from './reading-comment.util';
import { IconLabelDirective } from '../../shared/icon-label/icon-label.directive';
import { turnColorOf } from '../../shared/pgn-viewer/board-moves.util';
import { RepertoireShareButtonComponent } from './share/repertoire-share-button.component';
import { RepertoireShareTarget, lineShareTarget, treeShareTarget } from './share/repertoire-share.util';
import { UserVideosPanelComponent } from '../user-videos/user-videos-panel.component';
import { publicOrigin } from '../../core/partner-site';
import { SanPipe } from '../../shared/chess/san.pipe';
import { localizeSan } from '../../shared/chess/keyboard-move.util';
import { spokenNotation } from '../../shared/chess/san-notation';

type ViewMode = 'lines' | 'tree' | 'holes' | 'edit';

@Component({
  changeDetection: ChangeDetectionStrategy.Default,
  selector: 'app-repertoire-detail',
  standalone: true,
  imports: [IconLabelDirective,
    CommonModule, RouterLink, MatCardModule, MatButtonModule, MatIconModule, MatButtonToggleModule,
    TranslatePipe, SanPipe, LoadingSpinnerComponent, LoadErrorComponent, ChessBoardComponent,
    RepertoireLinesComponent, RepertoireTreeComponent, RepertoireEditComponent, RepertoireHolesComponent,
    RepertoireShareButtonComponent, UserVideosPanelComponent, RepertoireSupplementsComponent, LineViewComponent,
  ],
  // Komponenten-bezogen (nicht providedIn:'root') — jede Instanz hat ihren eigenen
  // Viewer-/Tree-Zustand; per DI statt `new` für Testbarkeit.
  providers: [RepertoireViewerService, MoveTreeService, TreePopularityService],
  template: `
    @if (loading) {
      <app-loading-spinner />
      @if (loadSlow) {
        <!-- Es dauert, und es gibt eine Kopie: nicht warten müssen. -->
        <div class="load-slow">
          <button mat-stroked-button type="button" (click)="switchOfflineMode(true)">
            <mat-icon>cloud_off</mat-icon>{{ 'repertoire.offline.openCopy' | translate }}
          </button>
        </div>
      }
    } @else if (loadError !== null) {
      <app-load-error [error]="loadError" (retry)="retryLoad()" />
    } @else if (repertoire) {
      <div class="detail-container">
        @if (pgnError !== null) {
          <!-- Linien nicht ladbar: sagen statt ein leeres Repertoire zu zeigen (F1-005). -->
          <app-load-error class="pgn-error" [error]="pgnError" messageKey="repertoire.detail.pgnLoadFailed"
                          (retry)="retryPgn()" />
        }
        @if (parseProgress; as p) {
          <div class="parse-progress" role="status">
            <mat-icon>hourglass_top</mat-icon>
            {{ 'repertoire.detail.parsing' | translate: { done: p.done, total: p.total || '…' } }}
          </div>
        }
        @if (offline) {
          <div class="offline-banner" role="status">
            <mat-icon>cloud_off</mat-icon>
            <span class="offline-text">{{ 'repertoire.offline.copyFrom' | translate: { date: (copySavedAt | date:'short') } }}
              @if (!offlineMode) { {{ 'repertoire.offline.noServer' | translate }} }</span>
            <button mat-stroked-button type="button" (click)="switchOfflineMode(false)">
              {{ (offlineMode ? 'repertoire.offline.leave' : 'common.retry') | translate }}
            </button>
          </div>
        }
        <div class="detail-header" [class.reading-hide]="reading">
          <div class="title-wrap">
            <!-- Zurück zur Repertoire-Liste (Nutzerwunsch 29.11.: Linie → „Alle Linien“ → Liste aller Repertoires).
                 Feste Route statt history.back — trägt auch nach Direktaufruf/Deep-Link (?line=…). -->
            <a mat-icon-button class="back-btn" [routerLink]="['/repertoires']"
               [appIconLabel]="'repertoire.detail.backToList' | translate">
              <mat-icon>arrow_back</mat-icon>
            </a>
            <div class="header-info">
              <h2 [attr.title]="repertoire.name">{{ repertoire.name }}</h2>
              <!-- b1-rk-keine-beschreibung: Untertitel nur mit Inhalt (keine Füllzeile „Keine Beschreibung“). -->
              @if (repertoire.description) {
                <span class="subtitle">{{ repertoire.description }}</span>
              }
            </div>
          </div>
          <div class="header-actions">
            <!-- UI-Sweep z1 (z1-rk-rep-abfragen-doppelt): in der Linien-Ansicht steht „Abfragen“ als Hauptknopf in der
                 Linienleiste neben „Lernen“ — hier nur in Baum/Lochfinder, wo es die Leiste nicht gibt.
                 UI-Sweep 2026-10-12 (v1-rk-repertoire-abfragen-knopf-wandert): rechts neben der Moduswahl statt als
                 dritte Zeile unter dem Untertitel — der Kopf bleibt in allen Modi gleich hoch, Brett und Panel springen nicht. -->
            @if (mode !== 'lines' && hasContent) {
              <!-- Nachrunde: am Handy nur das Symbol (Beschriftung als aria-label/Tooltip), damit Knopf und
                   Moduswahl in EINER Zeile stehen und der Kopf in allen Modi gleich hoch bleibt. -->
              <!-- UI-Sweep a1 (a1-rk-holes-zwei-hauptknoepfe): im Lochfinder ist „Löcher suchen“ die Hauptaktion —
                   „Abfragen“ tritt dort als Rahmenknopf zurück (5.4: genau ein Primärknopf je Ansicht). -->
              @if (mode === 'holes') {
                <a mat-stroked-button class="train-btn" [routerLink]="['/repertoires', id, 'train']"
                   [attr.aria-label]="'repertoireTrainer.modeQuiz' | translate"
                   [attr.title]="'repertoireTrainer.modeQuiz' | translate">
                  <mat-icon>replay</mat-icon><span class="train-label">{{ 'repertoireTrainer.modeQuiz' | translate }}</span>
                </a>
              } @else {
                <a mat-flat-button color="primary" class="train-btn" [routerLink]="['/repertoires', id, 'train']"
                   [attr.aria-label]="'repertoireTrainer.modeQuiz' | translate"
                   [attr.title]="'repertoireTrainer.modeQuiz' | translate">
                  <mat-icon>replay</mat-icon><span class="train-label">{{ 'repertoireTrainer.modeQuiz' | translate }}</span>
                </a>
              }
            }
            @if (!offline && mode === 'lines' && hasContent) {
              <a mat-stroked-button class="decisions-btn" [routerLink]="['/repertoires', id, 'decisions']"
                 [attr.aria-label]="'repertoire.decisions.title' | translate" [attr.title]="'repertoire.decisions.compare' | translate">
                <mat-icon>alt_route</mat-icon><span class="train-label">{{ 'repertoire.decisions.title' | translate }}</span>
              </a>
            }
            <!-- „Pläne“ (#72): eigene Seite je Repertoire; am Handy wie „Abfragen“ nur das Symbol. Rechnet der Server, offline also weg. -->
            @if (!offline && hasContent) {
              <a mat-stroked-button class="plans-btn" [routerLink]="['/repertoires', id, 'plans']"
                 [attr.aria-label]="'plans.title' | translate" [attr.title]="'plans.title' | translate">
                <mat-icon>lightbulb</mat-icon><span class="plans-label">{{ 'plans.title' | translate }}</span>
              </a>
            }
            @if (!offline && hasCopy) {
              <button mat-icon-button type="button" class="go-offline" (click)="switchOfflineMode(true)"
                      [appIconLabel]="'repertoire.offline.openCopy' | translate">
                <mat-icon>cloud_off</mat-icon>
              </button>
            }
            @if (!offline && shareable) { <app-repertoire-share-button class="compact" [target]="shareTarget" /> }
            <!-- [aria-label] als Eingabe: nur so landet der Name am inneren Knopf, [attr.aria-label] bliebe am Host hängen. -->
            <mat-button-toggle-group [value]="mode" (change)="setMode($event.value)" appearance="standard" hideSingleSelectionIndicator="true">
              <mat-button-toggle value="lines" [aria-label]="'repertoire.detail.modeLines' | translate" [attr.title]="'repertoire.detail.modeLines' | translate">
                <mat-icon>list</mat-icon>
              </mat-button-toggle>
              <mat-button-toggle value="tree" [aria-label]="'repertoire.detail.modeTree' | translate" [attr.title]="'repertoire.detail.modeTree' | translate">
                <mat-icon>account_tree</mat-icon>
              </mat-button-toggle>
              @if (!offline) {
              <mat-button-toggle value="holes" [aria-label]="'repertoire.detail.modeHoles' | translate" [attr.title]="'repertoire.detail.modeHoles' | translate">
                <mat-icon>travel_explore</mat-icon>
              </mat-button-toggle>
              }
              @if (!offline && repertoire.isOwner !== false) {
                <mat-button-toggle value="edit" [aria-label]="'common.edit' | translate" [attr.title]="'common.edit' | translate">
                  <mat-icon>edit</mat-icon>
                </mat-button-toggle>
              }
            </mat-button-toggle-group>
          </div>
        </div>

        @if (mode === 'edit') {
          <div class="edit-panel">
            <app-repertoire-edit
              [repertoireId]="id"
              [files]="repertoire.files"
              [ownEditsLocked]="!!repertoire.ownEditsLocked"
              [chessable]="!!repertoire.chessableCourseId"
              [chessableCourseId]="repertoire.chessableCourseId"
              (fileUploaded)="onFileChanged()"
              (fileDeleted)="onFileChanged()" />
          </div>
        } @else {
          <!-- a1-rk-holes-handy-brett-vor-werkzeug: im Lochfinder ohne gewähltes Loch zeigt das Brett nur die
               Grundstellung — am Handy steht dann das Werkzeug zuerst (.holes-idle, CSS unter 900 px). -->
          @if (reading) {
            <app-line-view area="repertoires" [cursor]="viewerService.reading" [store]="store()!" [title]="(lineTitle || ('repertoire.lines.lineN' | translate:{ n: viewerService.selectedLineIndex + 1 }))"
                           [chips]="lineChips" [flipped]="boardFlipped" [split]="splitComment" [taker]="offline ? null : taker">
              <button mat-icon-button type="button" class="back all-lines" (click)="showAllLines()" [appIconLabel]="'repertoire.lines.allLines' | translate"><mat-icon>arrow_back</mat-icon></button>
              @if (!offline) { <span line-actions class="beside-menu"><app-repertoire-share-button kind="icon" [target]="shareTarget" /></span> }
            </app-line-view>
          }
          <!-- Beim Lesen nur ausgeblendet: „Alle Linien“ kommt auf dieselben offenen Kapitel zurück. -->
          <div class="viewer-layout" [class.off]="reading" [class.holes-idle]="mode === 'holes' && !holeView" [class.viewer-layout--tree]="mode === 'tree'">
            @if (!reading) {<div class="board-section">
              <app-chess-board
                [fen]="boardFen"
                [lastMove]="boardLastMove"
                [flipped]="boardFlipped"
                [playable]="filterBoardActive || mode === 'tree'"
                [arrows]="boardArrows"
                (fullscreenChange)="boardFullscreen = $event"
                (userMove)="onBoardMove($event)">
                @if (mode === 'tree' && boardFullscreen) {
                  <!-- Im Brett-Vollbild fehlen Brotkrumen und Liste: „Zurück" einen Zug im Baum (auch Pfeil links). -->
                  <button boardFsOverlay mat-icon-button type="button" class="tree-fs-back"
                          [disabled]="treeService.breadcrumbs.length === 0" (click)="treeBack()"
                          [appIconLabel]="'repertoire.tree.back' | translate">
                    <mat-icon>arrow_back</mat-icon>
                  </button>
                }
              </app-chess-board>
              @if (mode === 'tree') {
                <!-- Baum: alle Fortsetzungen als Pfeile, Breite = Häufigkeit auf Lichess; im Brett-Vollbild immer an. -->
                <div class="tree-board-bar">
                  <button mat-stroked-button type="button" class="tree-arrows-toggle" [class.on]="treeArrowsOn"
                          [attr.aria-pressed]="treeArrowsOn" (click)="toggleTreeArrows()">
                    <mat-icon>{{ treeArrowsOn ? 'visibility' : 'visibility_off' }}</mat-icon>
                    {{ 'repertoire.tree.arrows' | translate }}
                  </button>
                  <span class="tree-board-hint">{{ 'repertoire.tree.dragHint' | translate }}</span>
                </div>
              }
              @if (filterBoardActive) {
                <!-- Stellungs-Filter: Züge auf dem Brett grenzen rechts die Linien auf die ein,
                     die die erreichte Stellung enthalten (Transpositionen zählen). -->
                <div class="filter-bar">
                  @if (filterStack.length > 0) {
                    <span class="filter-moves" [attr.title]="filterMovesText | san:'text'">{{ filterMovesText | san:'text' }}</span>
                    <button mat-icon-button (click)="undoFilterMove()"
                            [appIconLabel]="'repertoire.positionFilter.undo' | translate">
                      <mat-icon>undo</mat-icon>
                    </button>
                    <button mat-icon-button (click)="resetFilter()"
                            [appIconLabel]="'repertoire.positionFilter.reset' | translate">
                      <mat-icon>close</mat-icon>
                    </button>
                  } @else {
                    <span class="filter-hint">{{ 'repertoire.positionFilter.hint' | translate }}</span>
                  }
                </div>
                @if (filterStack.length > 0) {
                  <div class="filter-count">{{ (visibleLines.length === 1 ? 'repertoire.positionFilter.matchesOne' : 'repertoire.positionFilter.matches') | translate:{ count: visibleLines.length } }}</div>
                }
              }
            </div>}
            <!-- UI-Sweep z1 (z1-rk-rep-brett-gross): die Linienliste ist nur so hoch wie ihr Inhalt (scrollt erst ab
                 Fensterhöhe); Zugansicht, Baum und Lochfinder behalten die feste Höhe (sie scrollen innen).
                 a1-rk-holes-karte-leer-hoch: der Lochfinder vor der ersten Suche ebenfalls nur so hoch wie sein Inhalt. -->
            <div class="side-panel" [class.side-panel--fit]="sidePanelFits">
              @if (mode === 'lines') {
                @if (!offline && repertoire.isOwner !== false) { <app-repertoire-supplements [repertoire]="repertoire" [games]="trainableGames" [notes]="viewerService.courseNotes" [colorOf]="lineColor" (changed)="refreshContent()" /> }
                <app-repertoire-lines
                  [lines]="visibleLines"
                  [filtered]="filterStack.length > 0"
                  [repertoireId]="id"
                  [offline]="offline"
                  (lineSelected)="onLineSelected($event)"
                  (shareLine)="onShareLine($event)"
                  (shareChapter)="onShareChapter($event)"
                  (downloadLine)="onDownloadLine($event)"
                  (createSubset)="onCreateSubset($event)"
                  (chapterColorChanged)="refreshChapterColors()" />
              } @else if (mode === 'holes') {
                <app-repertoire-holes
                  [repertoireId]="id"
                  [games]="trainableGames"
                  (holeSelected)="holeView = $event"
                  (searchActive)="holesSearchActive = $event" />
              } @else if (mode === 'tree') {
                <app-repertoire-tree
                  [children]="treeService.children"
                  [breadcrumbs]="treeService.breadcrumbs"
                  [popularity]="offline ? null : treePopularity()"
                  [popularityLoading]="!offline && treePopLoading()"
                  [popularityNote]="offline ? null : treePopNote()"
                  (nodeSelected)="treeService.selectChild($event); loadTreePopularity()"
                  (goUp)="treeService.goUp(); loadTreePopularity()"
                  (goToRoot)="treeService.goToRoot(); loadTreePopularity()"
                  (goToDepth)="treeService.goToDepth($event); loadTreePopularity()"
                  (filterLines)="showTreePositionLines()" />
              }
            </div>
          </div>
        }
        @if (!offline) { <app-user-videos-panel [class.reading-hide]="reading" kind="repertoire" [refId]="id" /> }
      </div>
    }
  `,
  styles: [`
    .load-slow { display: flex; justify-content: center; }
    .offline-banner { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin-bottom: 12px; padding: 8px 12px;
      border-radius: 8px; background: color-mix(in srgb, currentColor 8%, transparent); }
    .offline-banner mat-icon { flex: none; opacity: .7; }
    .offline-text { flex: 1 1 220px; }
    .parse-progress { display: flex; align-items: center; gap: 6px; font-size: .85rem; margin-bottom: 8px;
      color: color-mix(in srgb, var(--rh-ink) 65%, transparent); }
    .parse-progress mat-icon { font-size: 18px; width: 18px; height: 18px; }
    .detail-container { padding: 1rem; max-width: min(var(--page-max-width), 96vw); margin: 0 auto; }
    .detail-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 1rem;
      gap: 1rem;
    }
    .title-wrap { display: flex; align-items: center; gap: 4px; min-width: 0; }
    .back-btn { flex: none; margin-left: -8px; }
    .header-info { display: flex; flex-direction: column; align-items: flex-start; gap: 6px; min-width: 0; }
    .header-info h2 { margin: 0; }
    .subtitle { color: color-mix(in srgb, var(--rh-ink) 60%, transparent); font-size: 14px; }
    .header-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; justify-content: flex-end; }

    /* UI-Sweep z1 (z1-rk-rep-brett-gross): das Brett wächst mit der Fensterhöhe (400–640 px) statt fest 400 px. */
    .viewer-layout {
      --board-size: clamp(400px, calc(100vh - 300px), 640px);
      display: flex;
      flex-direction: row;
      gap: 1rem;
      align-items: flex-start;
    }
    .viewer-layout.off { display: none; }
    /* Beim Lesen einer Linie gehört das Fenster Brett und Text; „Alle Linien“ bringt den Kopf zurück. */
    .detail-header.reading-hide { display: none; }
    .detail-container:has(> app-line-view) { max-width: none; padding: 0; }
    .board-section {
      width: var(--board-size);
      flex-shrink: 0;
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 8px;
    }
    .board-section app-chess-board {
      display: block;
      width: var(--board-size);
    }
    /* Im Brett-Vollbild links oben im schwarzen Balken, Gegenstück zum Vollbild-Knopf rechts oben (fixed löst gegen das
       Vollbild-Element auf); 44-px-Tippziel. */
    .tree-fs-back {
      position: fixed; top: 8px; left: 8px; z-index: 90;
      width: 44px; height: 44px;
      background: rgba(0, 0, 0, 0.35); color: #fff;
    }
    .tree-fs-back:disabled { opacity: 0.35; color: #fff; }
    .tree-board-bar { display: flex; align-items: center; gap: 8px; width: 100%; max-width: 400px; flex-wrap: wrap; }
    .tree-arrows-toggle.on { border-color: currentColor; }
    .tree-board-hint { font-size: 12px; color: color-mix(in srgb, var(--rh-ink) 55%, transparent); }
    .filter-bar { display: flex; align-items: center; gap: 4px; width: 100%; max-width: var(--board-size, 400px); min-height: 40px; }
    .filter-moves { flex: 1; font-family: 'Roboto Mono', monospace; font-size: 13px;
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .filter-hint { flex: 1; text-align: center; font-size: 12px;
      color: color-mix(in srgb, var(--rh-ink) 55%, transparent); }
    .filter-count { font-size: 12px; color: color-mix(in srgb, var(--rh-ink) 65%, transparent); }
    /* a1-rk-linienliste-scrollkasten: mindestens so hoch wie Brett + Hinweiszeile (vorher fest 440 px, am Laptop
       kürzer als das 468-px-Brett); am hohen Bildschirm wächst das Panel mit, statt die halbe Seite leer zu lassen. */
    .side-panel {
      flex: 1;
      min-width: 250px;
      border: 1px solid color-mix(in srgb, currentColor 15%, transparent);
      border-radius: 4px;
      height: max(calc(var(--board-size) + 56px), calc(100vh - 260px));
      overflow: hidden;
    }
    /* Weiterscroll-Hinweis ohne Skript: ein Schatten am unteren Rand (fest), den eine mitlaufende Abdeckung in
       Seitenfarbe am Listenende verdeckt — sichtbar also nur, solange unten noch etwas kommt. */
    .side-panel--fit {
      height: auto;
      max-height: max(calc(var(--board-size) + 56px), calc(100vh - 260px));
      overflow-y: auto;
      background:
        linear-gradient(to bottom, transparent, var(--mat-sys-surface) 70%) center bottom / 100% 32px no-repeat local,
        radial-gradient(farthest-side at 50% 100%, color-mix(in srgb, currentColor 30%, transparent), transparent)
          center bottom / 100% 14px no-repeat scroll;
    }
    /* a1-rk-repertoire-edit-breite: kein eigener 800-px-Deckel mehr — Ablage und Dateiliste nehmen die Kopfbreite
       (ab 900 px zweispaltig, siehe repertoire-edit). */

    @media (max-width: 899.98px) {
      .detail-header { flex-wrap: wrap; }
      /* Moduswahl (und in Baum/Lochfinder der Abfragen-Knopf) rechtsbündig in EINER Zeile — in allen Modi an derselben
         Stelle und gleich hoch (v1-rk-repertoire-abfragen-knopf-wandert, Nachrunde). */
      .header-actions { flex-wrap: wrap; margin-left: auto; }
      .viewer-layout {
        flex-direction: column;
        align-items: center;
      }
      /* a1-rk-tablet-brett-400: Brett bis 640 px (Tablet), höchstens so hoch, dass darunter noch die Liste beginnt;
         am Handy wie bisher volle Breite. */
      /* d4-rk-repertoire-brett-winzig: Untergrenze 300 px — bei 640 px Fensterhöhe (Boox 200 %) ergab 100vh − 480px nur
         160 px. */
      .board-section { width: 100%; max-width: min(100%, 640px, max(300px, calc(100vh - 480px))); }
      .board-section app-chess-board { width: 100%; }
      .filter-bar { max-width: 100%; }
      .side-panel { width: 100%; min-width: 0; height: 400px; }
      /* a1-rk-linienliste-scrollkasten: einspaltig läuft die Liste mit der Seite — kein Kasten im Kasten. */
      .side-panel--fit { height: auto; max-height: none; overflow: visible; }
      /* a1-rk-holes-handy-brett-vor-werkzeug: Lochfinder ohne gewähltes Loch — Werkzeug vor dem leeren Brett. */
      .viewer-layout.holes-idle .side-panel { order: -1; }
    }
    /* Unter 320 px (Handy mit UI-Größe 125–200 %, DESIGN 3.7) bricht die Leiste um, statt aus dem Fenster zu ragen;
       narrow-window.spec.ts sucht die Regel in diesem Block. */
    @media (max-width: 319.98px) { .header-actions { flex-wrap: wrap; } }
    /* Falz-Runde 16.10. (Baum am Tablet 73 %: 640-px-Brett über dem Baum): im Baum-Modus stehen Brett und Baum ab
       600 px nebeneinander — der Baum ist schmal (Zug, Prozent, Linienzahl) und braucht keine volle Breite (4.6 Regel 4). */
    @media (min-width: 600px) and (max-width: 899.98px) {
      .viewer-layout--tree { flex-direction: row; align-items: flex-start; }
      .viewer-layout--tree .board-section { width: min(56%, calc(100vh - 300px)); max-width: none; flex-shrink: 0; }
      .viewer-layout--tree .side-panel { flex: 1 1 0; width: auto; min-width: 0; height: max(400px, calc(100vh - 300px)); }
    }
    /* Niedrige Fenster (DESIGN 4.6, d4-rk-repertoire-brett-winzig): Brett ≈ Fensterhöhe − 300 px (Boox 480 × 640 →
       340 px), der Baum beginnt darunter; nie unter 300 px. */
    @media (max-width: 768px) and (max-height: 720px) {
      .board-section { max-width: min(100%, max(300px, calc(100vh - 300px))); }
    }
    /* Am Handy der Titel in EINER Zeile (ganzer Name im title-Attribut): ein zweizeiliger Repertoirename schob Brett
       und Baum um eine Zeile nach unten (Falz-Runde 16.10.). */
    @media (max-width: 599.98px) {
      .title-wrap { flex: 1 1 100%; }
      .header-info { flex: 1 1 auto; }
      .header-info h2 { font-size: 1.15rem; line-height: 1.3; max-width: 100%;
        white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .detail-header { margin-bottom: .5rem; row-gap: .5rem; }
    }
    /* u1-rk-repertoire-brett: ab 2400 px die gemeinsame Breitbild-Breite (1 880 px) und ein Brett bis 1 040 px
       (höchstens Fensterhöhe) — vorher 640 px in 1 240 px, 64 % der Fläche leer. Die Seitenspalte behält ≈ 790 px. */
    @media (min-width: 2400px) {
      .detail-container { max-width: min(var(--page-max-width-wide, 1880px), 96vw); }
      .viewer-layout { --board-size: clamp(400px, calc(100vh - 300px), 1040px); }
      .side-panel { min-width: 480px; }
    }
    /* Abfragen ist am Handy ein Symbolknopf; der Name steht im aria-label. */
    .train-label { margin-left: 4px; }
    @media (max-width: 599.98px) {
      .train-label { display: none; }
      .train-btn, .decisions-btn { min-width: 48px; padding: 0 12px; }
      .train-btn mat-icon, .decisions-btn mat-icon { margin: 0; }
      .plans-label { display: none; }
      .plans-btn { min-width: 44px; padding: 0 10px; }
      .plans-btn mat-icon { margin: 0; }
    }
    /* Vier Dinge in der Zeile (Abfragen bzw. Entscheidungen, Pläne, Teilen, Moduswahl), mit Offline-Kopie fünf: der enge Abstand hält sie am Handy
       nebeneinander; was nicht passt, bricht um statt die Seite zu verbreitern (4.4). */
    @media (max-width: 599.98px) { .header-actions { gap: 4px; } }
    app-user-videos-panel { margin-top: 1rem; }
  `]
})
export class RepertoireDetailComponent implements HasPresentation, OnInit, OnDestroy {
  repertoire: RepertoireDetail | null = null;
  loading = true;
  /** Fehler beim Laden des Repertoires (F1-005): `app-load-error` statt leerer Seite. */
  loadError: unknown = null;
  /** Fehler beim Laden des PGN (F1-005): eigener Hinweis statt scheinbar leerem Repertoire. */
  pgnError: unknown = null;
  mode: ViewMode = 'lines';
  /** Deep-Link-Ziel aus der Stellungssuche („Ansehen"): lineKey + Halbzug, einmalig nach dem Laden angewandt. */
  private focusLineKey: string | null = null;
  private readonly cdr = inject(ChangeDetectorRef);
  /** Lesestand eines großen Repertoires (Portionen, 0.712.0); `null` = fertig. */
  parseProgress: { done: number; total: number } | null = null;
  private focusPly: number | null = null;
  id!: number;

  /** Die Seite zeigt die gespeicherte Kopie: Schalter an oder Server nicht erreichbar. */
  offline = false;
  /** Schalter „Offline-Modus“ (je Gerät, gilt für alle Repertoires). */
  offlineMode = isOfflineMode();
  /** Gibt es eine Kopie dieses Repertoires? Von wann ist sie? */
  hasCopy = false;
  copySavedAt: string | null = null;
  /** Das Laden dauert schon {@link SLOW_LOAD_MS} und es gibt eine Kopie. */
  loadSlow = false;
  static readonly SLOW_LOAD_MS = 3000;
  private detailSub?: Subscription;
  private pgnSub?: Subscription;
  private slowSub?: Subscription;
  private copySub?: Subscription;
  /** Zählt die Ladevorgänge: ein überholtes Zerlegen in Portionen schreibt nichts mehr in die Seite. */
  private pgnSeq = 0;

  /** Stellungs-Filter der Linien-Ansicht: auf dem Brett gespielte Züge (jeweils Stellung DANACH). */
  filterStack: { san: string; fen: string; lastMove: [string, string] }[] = [];
  /** Linien, die die aktuelle Filter-Stellung enthalten (nur gültig solange filterStack nicht leer). */
  private filteredLines: RepertoireLine[] = [];
  /** Je gameIndex der Halbzug (fens-Index) des Treffers — fürs Vorspulen beim Anwählen. */
  private filterPlyByGame = new Map<number, number>();

  /** Ausgangsstellung des Filterbretts = gemeinsame Startstellung der Linien (Endspiel-Repertoire: deren FEN);
   *  null = die Linien starten aus verschiedenen Stellungen, dann kein Filter (b1-rk-repertoire-filterbrett-fen-start). */
  filterRootFen: string | null = START_FEN;

  /** Brett spielbar = Linien-Ansicht ohne ausgewählte Linie (dann filtert es die Liste). */
  get filterBoardActive(): boolean {
    return this.mode === 'lines' && this.viewerService.selectedLineIndex < 0 && this.filterRootFen != null;
  }

  /** Eine Linie ist offen: die Leseansicht ersetzt Brett und Liste. */
  get reading(): boolean { return this.mode === 'lines' && this.viewerService.selectedLineIndex >= 0 && !!this.store(); }
  readonly splitComment = splitLineComment;
  protected readonly formatResult = formatResult;
  get lineTitle(): string { return lineTitle(this.viewerService.lines[this.viewerService.selectedLineIndex]); }

  get boardFen(): string {
    if (this.mode === 'holes') return this.holeView?.fen ?? START_FEN;
    if (this.mode !== 'lines') return this.treeService.currentFen;
    if (this.viewerService.selectedLineIndex >= 0) return this.viewerService.currentFen;
    if (this.filterStack.length) return this.filterStack[this.filterStack.length - 1].fen;
    return this.filterRootFen ?? this.viewerService.lines[0]?.startFen ?? START_FEN;
  }

  get boardLastMove(): [string, string] | undefined {
    if (this.mode === 'holes') return this.holeView?.lastMove;
    if (this.mode !== 'lines') return this.treeService.lastMove;
    return this.filterStack.length ? this.filterStack[this.filterStack.length - 1].lastMove : undefined;
  }

  /** Trainingsfarbe je Kapitel (Auto-Erkennung + eigene Festlegungen) — dieselbe Rechnung wie Trainer und Lochfinder. */
  private chapterColors = new Map<string, TrainColor>();
  lineColor: (game: ParsedGame) => TrainColor = () => 'w';

  /**
   * d3-rk-schwarz-repertoire-brett-nicht-gedreht: Schwarz unten, wenn die gewählte Linie zu einem Schwarz-Kapitel gehört —
   * ohne gewählte Linie, wenn ALLE Kapitel Schwarz sind (Schwarz-Repertoire). Wie im Trainer (`[orientation]`).
   */
  get boardFlipped(): boolean {
    const game = this.mode === 'lines' ? this.viewerService.selectedGame : null;
    // Reine Info-Kapitel haben keine eigene Farbe, sie folgen der des Repertoires.
    if (game) return (this.chapterColors.get((game.headers['Black'] || '').trim()) ?? readRepertoireColor(this.id)) === 'b';
    const colors = [...this.chapterColors.values()];
    return colors.length > 0 && colors.every(c => c === 'b');
  }

  /** Nach dem Laden und nach jeder Farb-Festlegung im Linien-Panel neu rechnen. */
  refreshChapterColors(): void {
    const colors = this.chapterColors = chapterColorsOf(this.id, this.trainableGames);
    this.lineColor = game => colors.get((game.headers['Black'] || '').trim()) ?? 'w';
    this.cdr.markForCheck();
  }

  /** Lochfinder: die angewählte Stellung (nach dem fehlenden Gegnerzug), sonst Grundstellung. */
  holeView: HoleBoardView | null = null;
  /** Lochfinder: Suche läuft oder hat ein Ergebnis — dann feste Panelhöhe (Trefferliste scrollt innen). */
  holesSearchActive = false;

  /** Panel so hoch wie sein Inhalt: Linienliste ohne gewählte Linie, Lochfinder vor der ersten Suche. */
  get sidePanelFits(): boolean {
    return this.mode === 'lines'
      || (this.mode === 'holes' && !this.holesSearchActive);
  }

  /** Baum: Zugstatistik der aktuellen Stellung. */
  private readonly popularity = inject(TreePopularityService);
  readonly treePopularity = this.popularity.position;
  readonly treePopLoading = this.popularity.loading;
  readonly treePopNote = this.popularity.note;

  /** Linien ohne Info-Linien — für die Farbe je Kapitel im Lochfinder (dieselbe Auswahl wie im Trainer). */
  trainableGames: ParsedGame[] = [];

  /** Rechts angezeigte Linien: bei aktivem Filter nur die Treffer, sonst alle. */
  get visibleLines(): RepertoireLine[] {
    if (!this.filterStack.length || this.viewerService.selectedLineIndex >= 0) return this.viewerService.lines;
    return this.filteredLines;
  }

  get filterMovesText(): string {
    return formatSansWithNumbers(this.filterStack.map(s => s.san), this.filterRootFen ?? undefined);
  }

  /** Baum: Pfeile an (gemerkt je Gerät); im Brett-Vollbild immer an. */
  treeArrowsOn = readTreeArrowsOn();
  boardFullscreen = false;
  private arrowsCache: BoardArrow[] = [];

  toggleTreeArrows(): void {
    this.treeArrowsOn = !this.treeArrowsOn;
    writeTreeArrowsOn(this.treeArrowsOn);
  }

  /** Pfeile fürs Brett — dieselbe Liste, solange sich nichts ändert (das Brett zeichnet sonst bei jedem Prüflauf neu). */
  get boardArrows(): BoardArrow[] {
    const want = this.mode === 'tree' && (this.treeArrowsOn || this.boardFullscreen)
      ? treeArrows(this.treeService.children.map(c => ({ san: c.san, from: c.node.from, to: c.node.to, count: c.count })),
          this.offline ? null : this.treePopularity(), turnColorOf(this.treeService.currentFen) === (this.boardFlipped ? 'black' : 'white'))
      : [];
    if (!sameArrows(want, this.arrowsCache)) this.arrowsCache = want;
    return this.arrowsCache;
  }

  /** Baum einen Zug zurück (Vollbild-Knopf, Pfeil links). */
  treeBack(): void {
    if (this.treeService.breadcrumbs.length === 0) return;
    this.treeService.goUp();
    this.loadTreePopularity();
  }

  onBoardMove(move: UserBoardMove): void {
    if (this.mode === 'tree') this.onTreeBoardMove(move);
    else this.onFilterMove(move);
  }

  /** Baum: ein Zug auf dem Brett folgt der Fortsetzung mit diesem Zug; ein Zug, den das Repertoire hier nicht hat,
   *  springt zurück. */
  onTreeBoardMove(move: UserBoardMove): void {
    const san = canonSan(move.san);
    const child = this.treeService.children.find(c => canonSan(c.san) === san);
    if (!child) {
      this.board()?.resync();
      this.snackbar.quick(this.translate.instant('repertoire.tree.notInRepertoire', { san: localizeSan(move.san, this.translate.currentLang(), spokenNotation()) }));
      return;
    }
    this.treeService.selectChild(child.san);
    this.loadTreePopularity();
  }

  /**
   * Baum → „Linien dieser Stellung“ (Wunsch 03.12.): der Weg zur Baum-Stellung wird zum Stellungsfilter der Linienliste —
   * derselbe Filter wie Züge aufs Filterbrett (FEN-Vergleich, Zugumstellungen und Server-Varianten zählen), mit Zugfolge,
   * Zurück und ✕ in der Filterleiste unter dem Brett.
   */
  showTreePositionLines(): void {
    const crumbs = this.treeService.breadcrumbs;
    if (!crumbs.length) return;
    // Filterbrett gilt nur ohne gewählte Linie; ein alter Deep-Link (?line=&ply=) fliegt in DERSELBEN Navigation mit raus.
    this.closeLine();
    this.viewerService.deselectLine();
    this.filterStack = crumbs.map(c => ({ san: c.san, fen: c.node.fen, lastMove: [c.node.from, c.node.to] as [string, string] }));
    this.mode = 'lines';
    this.router.navigate([], {
      queryParams: { mode: 'lines', line: null, ply: null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
    this.recomputeFilter();
    this.cdr.markForCheck();
  }

  onFilterMove(move: UserBoardMove): void {
    this.filterStack.push({ san: move.san, fen: move.fen, lastMove: [move.from, move.to] });
    this.recomputeFilter();
  }

  undoFilterMove(): void {
    this.filterStack.pop();
    this.recomputeFilter();
  }

  resetFilter(): void {
    this.filterStack = [];
    this.recomputeFilter();
  }

  /** „Alle Linien“: zurück in die Linienliste. Ein Deep-Link `?line=…&ply=…` fliegt aus der Adresse, sonst öffnete ein
   *  Neuladen wieder die eben verlassene Linie; Filter und übrige Parameter (mode) bleiben. */
  showAllLines(): void {
    this.closeLine();
    this.viewerService.deselectLine();
    if (this.takenHere) { this.takenHere = false; this.refreshContent(); }
    const q = this.route.snapshot.queryParamMap;
    if (q?.has('line') || q?.has('ply')) {
      this.router.navigate([], { queryParams: { line: null, ply: null }, queryParamsHandling: 'merge', replaceUrl: true });
    }
  }

  /** Linie aus der (ggf. gefilterten) Liste öffnen — bei aktivem Filter direkt zur Trefferstellung. */
  onLineSelected(index: number): void {
    this.openLine(index);
    if (!this.filterStack.length) return;
    const gameIndex = this.viewerService.lines[index]?.gameIndex ?? -1;
    const at = this.filterPlyByGame.get(gameIndex);
    if (at != null) this.viewerService.goToMove(at - 1);
  }

  /** Treffer einmal je Zug berechnen (nicht im Getter — der läuft in jedem CD-Zyklus). */
  private recomputeFilter(): void {
    const root = commonStartFen(this.viewerService.lines.map(l => l.startFen), START_FEN);
    // Andere Ausgangsstellung (frisch geladenes Repertoire) → alte Filterzüge passen nicht mehr.
    if (root == null || this.filterRootFen == null || normalizeFen(root) !== normalizeFen(this.filterRootFen)) this.filterStack = [];
    this.filterRootFen = root;
    if (!this.filterStack.length) {
      this.filterLookup?.unsubscribe();
      this.filteredLines = [];
      this.filterPlyByGame = new Map();
      return;
    }
    const fen = this.filterStack[this.filterStack.length - 1].fen;
    const res = findPositionInGames(this.viewerService.games, fen);
    this.applyFilterResult(res);
    // Varianten kennt nur der Server-Index: dessen Treffer kommen dazu, sobald er antwortet (offline bleibt es beim lokalen)
    this.filterLookup?.unsubscribe();
    if (this.offline) return;
    // Nur DIESES Repertoire, alle Linien (die Übersicht trägt je Repertoire nur die ersten 20)
    this.filterLookup = this.repertoireService.lookupPosition(fen, { repertoireId: this.id, take: 0 }).subscribe({
      next: server => {
        if (this.filterStack[this.filterStack.length - 1]?.fen !== fen) return;   // überholt
        this.applyFilterResult(mergeServerMatches(res, server, this.id, this.viewerService.games.length));
        this.cdr.markForCheck();
      },
      error: () => { /* ohne Server: die Hauptlinien-Treffer bleiben */ },
    });
  }

  private filterLookup: Subscription | null = null;

  private applyFilterResult(res: { gameIndices: Set<number>; plyByGame: Map<number, number> }): void {
    this.filterPlyByGame = res.plyByGame;
    this.filteredLines = this.viewerService.lines.filter(l => res.gameIndices.has(l.gameIndex));
  }

  readonly board = viewChild(ChessBoardComponent);

  /** Es gibt etwas abzufragen: ohne Datei fehlen „Abfragen“, „Entscheidungen“ und „Pläne“. Fehlt die Dateiliste, bleiben sie. */
  get hasContent(): boolean { return this.offline || this.repertoire?.files?.length !== 0; }

  constructor(
    private route: ActivatedRoute,
    private router: Router,
    private repertoireService: RepertoireService,
    public viewerService: RepertoireViewerService,
    public treeService: MoveTreeService,
    private dialog: MatDialog,
    private snackbar: SnackbarService,
    private translate: TranslateService,
  ) {}

  /**
   * Baum: die Beliebtheit der Züge in der aktuellen Stellung holen — für eigene wie gegnerische Züge
   * dieselbe Frage „wie oft wird dieser Zug hier gespielt?". Je Stellung und Auswahl einmal; eine
   * späte Antwort für eine schon verlassene Stellung wird verworfen.
   */
  loadTreePopularity(): void {
    if (this.mode !== 'tree' || this.offline) return;
    this.popularity.load(this.treeService.currentFen);
  }

  /** „Teilen“ (Wunsch 05.12.2026): gewählte Linie bis zum aktuellen Zug bzw. alle Linien durch die Baum-Stellung. */
  get shareable(): boolean { return this.mode === 'tree' || (this.mode === 'lines' && this.viewerService.selectedLineIndex >= 0); }
  readonly shareTarget = (): RepertoireShareTarget | null => {
    const v = this.viewerService, line = v.lines[v.selectedLineIndex];
    const base = { repertoireId: this.id, repertoireName: this.repertoire?.name ?? null, flipped: this.boardFlipped,
      canPublish: this.repertoire?.isOwner !== false };
    if (this.mode === 'tree') return treeShareTarget({ ...base, games: v.games, raws: v.rawGames, sans: this.treeService.breadcrumbs.map(c => c.san) });
    return v.selectedGame && line ? lineShareTarget({ ...base, game: v.selectedGame, raw: v.rawGames[line.gameIndex], ply: v.currentMoveIndex + 1 }) : null;
  };

  /** Teilt eine einzelne Linie als öffentlichen Nur-Ansehen-Link: PGN bauen → API → Link-Dialog. */
  onShareLine(line: RepertoireLine): void {
    const game = this.viewerService.games[line.gameIndex];
    if (!game) return;
    const title = line.opening || line.chapter || `${line.white} vs ${line.black}`;
    const pgn = parsedGameToPgn(game, { title });
    this.repertoireService.shareLine(this.id, { pgn, title }).subscribe({
      next: res => {
        const url = `${publicOrigin()}/l/${res.shareToken}`;
        this.dialog.open(ShareLineDialogComponent, { data: { url, lineTitle: title, expiresAt: res.expiresAt } });
      },
      error: () => this.snackbar.info(this.translate.instant('repertoire.shareLine.error')),
    });
  }

  /** Teilt ein ganzes Kapitel: je Linie eine Partie im PGN (Titel = Eröffnung/Variante der Linie) → ein Link. */
  onShareChapter(ev: { chapter: string; lines: RepertoireLine[] }): void {
    const chapterTitle = ev.chapter || this.translate.instant('repertoire.lines.noChapter');
    const pgn = ev.lines
      .map(line => {
        const game = this.viewerService.games[line.gameIndex];
        return game ? parsedGameToPgn(game, { title: line.opening || line.chapter || chapterTitle }).trim() : '';
      })
      .filter(p => p.length > 0)
      .join('\n\n') + '\n';
    if (pgn.trim().length === 0) return;
    this.repertoireService.shareLine(this.id, { pgn, title: chapterTitle, chapter: true }).subscribe({
      next: res => {
        const url = `${publicOrigin()}/l/${res.shareToken}`;
        this.dialog.open(ShareLineDialogComponent, { data: { url, lineTitle: chapterTitle, expiresAt: res.expiresAt, chapter: true } });
      },
      error: () => this.snackbar.info(this.translate.instant('repertoire.shareLine.error')),
    });
  }

  /** Lädt eine einzelne Linie als PGN herunter: bevorzugt ihr Originaltext aus dem Repertoire (mit Varianten
   *  und Kommentaren), sonst aus der geparsten Linie gebaut — jeweils ohne die internen Marker [%alt]/[%info]. */
  onDownloadLine(line: RepertoireLine): void {
    const game = this.viewerService.games[line.gameIndex];
    if (!game) return;
    const title = line.opening || line.chapter || `${line.white} vs ${line.black}`;
    const raw = this.viewerService.rawGames[line.gameIndex];
    const pgn = repertoireDownloadPgn(raw ? raw.trimEnd() + '\n' : parsedGameToPgn(game, { title }));
    const suffix = [line.chapter, line.white].filter(s => s && s !== '?').join(' ') || title;
    downloadBlob(new Blob([pgn], { type: 'application/x-chess-pgn' }), pgnFileName(this.repertoire?.name, suffix));
  }

  /**
   * „Neues Repertoire aus Auswahl" (Wunsch 2026-10-19): Kapitel und/oder Linien wählen (markierte vorgewählt) → eigenes
   * Repertoire mit den ORIGINALabschnitten (Varianten, Kommentare, [FEN] bleiben), Art und Extension-Häkchen wie die
   * Quelle, privat. Selbst gesetzte Kapitelfarben und die Farbe der Quelle gelten weiter; erkannte nicht: als eigene Wahl
   * überstimmten sie später die Farbe des Repertoires.
   */
  onCreateSubset(markedKeys: string[]): void {
    if (!this.repertoire || this.parseProgress) return;
    const source = this.repertoire;
    const lines = this.viewerService.lines;
    const ref = this.dialog.open<CreateSubsetDialogComponent, CreateSubsetDialogData, CreateSubsetDialogResult>(
      CreateSubsetDialogComponent,
      { data: { repertoireName: source.name, lines, markedKeys }, width: '640px', maxWidth: '94vw', autoFocus: false });
    ref.afterClosed().subscribe(result => {
      if (!result) return;
      const { pgn, count } = subsetPgn(this.viewerService.rawGames, result.gameIndices);
      if (!count) return;
      const colors = readChapterColorOverrides(source.id);
      const chapters = chaptersOf(lines, new Set(result.gameIndices));
      const description = this.translate.instant('repertoire.subset.description', { source: source.name, n: count });
      this.repertoireService.create({
        name: result.name, description: description.slice(0, 1000), isPublic: false,
        kind: source.kind, useForExtension: source.useForExtension, color: source.color ?? 'auto',
      }).pipe(
        switchMap(created => {
          const newId = (created as { id: number }).id;
          const form = new FormData();
          form.append('file', new File([pgn], 'auswahl.pgn', { type: 'application/x-chess-pgn' }));
          return this.repertoireService.uploadFile(newId, form).pipe(map(() => newId));
        }),
      ).subscribe({
        next: newId => {
          for (const ch of chapters) {
            const c = colors[ch];
            if (c) setChapterColorOverride(newId, ch, c);
          }
          this.snackbar.show(this.translate.instant('repertoire.subset.created', { name: result.name, n: count }),
            { action: 'repertoire.subset.open', duration: 8000 })
            .onAction().subscribe(() => this.router.navigate(['/repertoires', newId]));
        },
        error: () => this.snackbar.info(this.translate.instant('repertoire.subset.failed')),
      });
    });
  }

  ngOnInit(): void {
    this.id = +this.route.snapshot.paramMap.get('id')!;
    const modeParam = this.route.snapshot.queryParamMap.get('mode');
    if (modeParam === 'tree' || modeParam === 'holes' || modeParam === 'edit') {
      this.mode = modeParam;
    }
    // Deep-Link „Ansehen" aus der Stellungssuche: ?line=<lineKey>&ply=<n> → nach dem Laden auf genau
    // diese Linie springen (Linien-Ansicht) und bis zur gesuchten Stellung vorspulen.
    this.focusLineKey = this.route.snapshot.queryParamMap.get('line');
    const plyParam = this.route.snapshot.queryParamMap.get('ply');
    this.focusPly = plyParam != null ? parseInt(plyParam, 10) : null;
    if (this.focusLineKey && !modeParam) this.mode = 'lines';
    // Frisch angelegtes Trainings-Repertoire („Show me lines to train", 2026-10-07): ?trainColor=w|b sichert die Trainingsfarbe
    // aller seiner Kapitel — die Auto-Erkennung könnte an der Auswahl der Linien kippen.
    const tc = this.route.snapshot.queryParamMap.get('trainColor');
    this.pendingTrainColor = tc === 'w' || tc === 'b' ? tc : null;
    this.loadRepertoire();
  }

  /**
   * Der Baum eines Repertoires ist der Gesamtbaum mit nur diesem (#70). Er beginnt in der Grundstellung; fängt hier keine
   * Linie dort an (Stellungssammlung), bleibt der Baum dieser Seite. `false` = bleibt.
   */
  private openTree(replaceUrl: boolean): boolean {
    if (this.offline) return false;   // der Gesamtbaum braucht den Server
    if (!this.viewerService.games.some(g => normalizeFen(g.fens[0]) === normalizeFen(START_FEN))) return false;
    const black = this.trainableGames.filter(g => this.chapterColors.get((g.headers['Black'] || '').trim()) === 'b').length;
    const color: TrainColor = black * 2 > this.trainableGames.length ? 'b' : 'w';
    this.router.navigate(['/repertoires/tree'], { queryParams: { only: this.id, color }, replaceUrl });
    return true;
  }

  setMode(mode: ViewMode): void {
    if (mode === 'tree' && this.openTree(false)) return;
    // Der Lochfinder wird beim Moduswechsel neu aufgebaut — sein Ergebnis und das gewählte Loch gehen mit.
    if (mode !== this.mode) { this.holeView = null; this.holesSearchActive = false; }
    this.mode = mode;
    if (mode === 'tree') this.loadTreePopularity();
    this.router.navigate([], {
      queryParams: { mode },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  // ---- Offene Linie ----
  readonly store = signal<LineStore | null>(null);
  private readonly lineStores = injectLineStores(inject(RepertoireViewerService).reading);
  private readonly training = inject(RepertoireTrainingService);
  private readonly auth = inject(AuthService);
  private readonly boardView = inject(BoardViewService);
  /** Eigene Züge gleich speichern oder erst auf Knopfdruck. */
  private readonly saveTo = computed(() => this.boardView.settings('repertoires').save ?? 'supplement');
  private readonly saveToChanged = effect(() => {
    this.saveTo();
    untracked(() => { if (this.store()) this.openLine(this.viewerService.selectedLineIndex, true); });
  });

  private openLine(index: number, stay = false): void {
    const v = this.viewerService, line = v.lines[index];
    if (!line) return;
    const place = stay ? pathOfCursor(v.reading) : null, own = this.store()?.own();
    this.closeLine();
    if (!stay) v.selectLine(index);
    const store = this.storeFor(line, own);
    v.reading.load(store.lines());
    const at = place && placeOf(store.lines(), place);
    if (at) v.reading.goTo(at.line, at.index);
    this.store.set(store);
  }

  private closeLine(): void {
    const store = this.store();
    this.store.set(null);
    store?.destroy();
  }

  /** Eigenes Repertoire: Ergänzungen. Geteilte, gesperrte, „Prep: …“ und Linien aus einer freien Stellung kennen keine. */
  private storeFor(line: RepertoireLine, own?: OwnMoves): LineStore {
    const v = this.viewerService, r = this.repertoire, base = v.baseOf(line);
    const locked = !!r?.ownEditsLocked && !r.ownLinesAllowed, fromStart = normalizeFen(line.startFen) === normalizeFen(START_FEN);
    if (!r || this.offline || !this.auth.isLoggedIn) return new OfflineLines(base, own ?? v.ownOf(line));
    if (r.isOwner === false || locked || r.name.startsWith('Prep: ') || !fromStart) return this.lineStores(base, this.lineTitle || r.name);
    const home: SupplementHome = {
      repertoireId: this.id, color: this.boardFlipped ? 'b' : 'w', direct: this.saveTo() === 'direct' && !!r.directAllowed,
      content: () => ({ lines: this.trainableGames, colorOf: this.lineColor }),
      saved: () => {
        // Kam die Antwort erst, als die Liste schon wieder dastand, ist sie veraltet.
        if (this.store() || this.left) this.takenHere = true; else this.refreshContent();
      },
      failed: err => { if (!this.store() || (err as { status?: number }).status! >= 400) this.snackbar.warn(apiErrorText(err, this.translate, 'analysis.lineStudy.saveFailed')); },
    };
    return new (this.saveTo() === 'ask' ? AskSupplementStore : SupplementStore)(base, own ?? v.ownOf(line), this.repertoireService, this.training, home);
  }

  get lineChips(): string[] {
    const line = this.viewerService.lines[this.viewerService.selectedLineIndex];
    return [this.repertoire?.name ?? '', line.own ? this.translate.instant('repertoire.tree.own') : '', line.result === '*' ? '' : formatResult(line.result)].filter(Boolean);
  }

  private readonly lineView = viewChild(LineViewComponent);
  presentView(): PresentView | null {
    const line = this.lineView();
    if (line) return line.presentView();
    const board = this.board();
    return !board ? null : { fen: this.boardFen, lastMove: this.boardLastMove, flipped: board.viewColor === 'black', title: this.repertoire?.name ?? '', move: null, arrows: [] };
  }

  /** In der offenen Linie wurde etwas gespeichert: „Alle Linien“ lädt nach. */
  takenHere = false;
  private homeOf: { game: ParsedGame; home: TakeHome } | null = null;
  get takeHome(): TakeHome | null {
    const game = this.viewerService.selectedGame;
    if (!game) return null;
    if (this.homeOf?.game !== game) this.homeOf = { game, home: { repertoireId: this.id, color: this.boardFlipped ? 'b' : 'w' } };
    return this.homeOf.home;
  }

  readonly taker = injectMoveTaker({
    home: () => this.takeHome,
    shared: () => this.repertoire?.isOwner === false,
    path: onLine => (onLine ? mainPath : pathInReading)(this.viewerService.reading),
    taken: result => {
      if (result.repertoireId !== this.id) return;
      this.takenHere = true;
      const store = this.store();
      if (store instanceof AskSupplementStore) store.taken(result.moves);
    },
    noteAt: moves => this.store()?.note(moves) ?? null,
    noted: () => { this.takenHere = true; },
  });

  /** Linien und Dateien neu holen, ohne die Seite abzubauen. */
  refreshContent(): void {
    this.repertoireService.getDetail<RepertoireDetail>(this.id).subscribe({ next: r => { this.repertoire = r; this.cdr.markForCheck(); }, error: () => { /* die Linien melden sich selbst */ } });
    this.loadCombinedPgn();
  }

  onFileChanged(): void {
    this.loadRepertoire();
    this.loadCombinedPgn();
  }

  shortcuts(): ShortcutId[] { return available([this.mode === 'tree', 'previous']); }
  laterShortcuts(): LaterShortcuts | null { return this.mode === 'tree' ? null : { when: 'tree', keys: ['previous'] }; }

  @HostListener('window:keydown', ['$event'])
  onKeyDown(event: KeyboardEvent): void {
    if (this.mode === 'tree' && shortcutOf(event) === 'previous' && isBoardHotkey(event)) {
      event.preventDefault();
      this.treeBack();
      return;
    }
  }

  private left = false;
  ngOnDestroy(): void { this.left = true; this.cancelLoad(); this.closeLine(); }

  private cancelLoad(): void {
    this.detailSub?.unsubscribe();
    this.pgnSub?.unsubscribe();
    this.slowSub?.unsubscribe();
    this.copySub?.unsubscribe();
    this.pgnSeq++;
    this.loadSlow = false;
    this.parseProgress = null;
  }

  private loadRepertoire(): void {
    this.cancelLoad();
    this.hasCopy = hasRepertoireOffline(this.id);
    this.loadError = null;
    this.loading = true;
    if (this.offlineMode) this.openCopy(() => this.loadFromServer()); else this.loadFromServer();
  }

  private loadFromServer(): void {
    if (this.hasCopy) {
      this.slowSub = timer(RepertoireDetailComponent.SLOW_LOAD_MS).subscribe(() => { this.loadSlow = this.loading; this.cdr.markForCheck(); });
    }
    this.detailSub = this.repertoireService.getDetail<RepertoireDetail>(this.id).subscribe({
      next: (r) => {
        this.offline = false;
        this.repertoire = r;
        if (storeRepertoireColor(this.id, r.color)) this.refreshChapterColors();
        // Geteiltes (nicht eigenes) Repertoire: Bearbeiten-Modus ist nicht erlaubt → auf Linien zurück.
        if (r.isOwner === false && this.mode === 'edit') this.mode = 'lines';
        this.loading = false;
        this.loadCombinedPgn();
      },
      error: err => {
        // Netz oder Server weg: die Kopie. Gelöscht oder nicht mehr geteilt (4xx) bleibt ein Fehler.
        const fail = () => { this.loadError = err ?? true; this.loading = false; this.cdr.markForCheck(); };
        if (loadErrorKind(err) === 'failed') this.openCopy(fail); else fail();
      }
    });
  }

  /** Die gespeicherte Kopie zeigen, ohne den Server zu fragen; `none`, wenn es keine (lesbare) gibt. */
  private openCopy(none: () => void): void {
    if (!hasRepertoireOffline(this.id)) { none(); return; }
    this.copySub?.unsubscribe();
    this.copySub = readRepertoireOfflinePgn(this.id).subscribe(pgn => { if (pgn === null) none(); else this.showCopy(pgn); });
  }

  private showCopy(pgn: string): void {
    const copy = getRepertoireOffline(this.id);
    if (!copy) return;
    this.cancelLoad();
    this.repertoire = { ...copy.meta, files: [], isOwner: !copy.meta.isShared } as RepertoireDetail;
    this.offline = true;
    this.copySavedAt = copy.savedAt || null;
    if (this.mode === 'edit' || this.mode === 'holes') this.mode = 'lines';
    this.loading = false;
    this.pgnError = null;
    this.cdr.markForCheck();
    void this.showPgn(pgn);
  }

  /** Knopf im Kopf, beim langen Laden und im Hinweis der Kopie. */
  switchOfflineMode(on: boolean): void {
    setOfflineMode(on);
    this.offlineMode = on;
    this.loadRepertoire();
  }

  retryLoad(): void { this.loadRepertoire(); }

  retryPgn(): void { this.loadCombinedPgn(); }

  private loadCombinedPgn(): void {
    this.pgnError = null;
    this.pgnSub?.unsubscribe();
    this.pgnSub = this.repertoireService.getPgnText(this.id).subscribe({
      next: pgn => {
        if (this.hasCopy && this.repertoire) void refreshRepertoireOfflinePgn(this.id, pgn, this.repertoire);
        void this.showPgn(pgn);
      },
      error: err => {
        const fail = () => {
          this.pgnError = err ?? true;
          this.viewerService.loadPgn('');
          this.treeService.buildTree('');
          this.recomputeFilter();
          this.cdr.markForCheck();
        };
        if (loadErrorKind(err) === 'failed') this.openCopy(fail); else fail();
      }
    });
  }

  /** Beim Nachladen bleibt die offene Linie offen. */
  private keepOpen(): void {
    if (!this.reading || this.focusLineKey) return;
    this.focusLineKey = this.viewerService.lines[this.viewerService.selectedLineIndex].lineKey;
    this.focusPly = this.viewerService.currentMoveIndex + 1;
  }

  private async showPgn(pgn: string): Promise<void> {
    const seq = ++this.pgnSeq;
    // In Portionen (0.712.0): ein großes Chessable-Repertoire braucht am Stück Sekunden; die Seite bleibt bedienbar
    // und zeigt den Fortschritt. Vorher las der Browser nur die ersten 2 MB/500 Partien.
    if (exceedsSyncLimits(pgn)) {
      this.parseProgress = { done: 0, total: 0 };
      this.cdr.markForCheck();
      const loaded = await this.viewerService.loadPgnAsync(pgn, (done, total) => {
        if (seq !== this.pgnSeq) return;
        this.parseProgress = { done, total };
        this.cdr.markForCheck();
      }, () => { if (seq === this.pgnSeq) this.keepOpen(); return seq === this.pgnSeq; });
      if (!loaded) return;
      this.parseProgress = null;
    } else {
      this.keepOpen();
      this.viewerService.loadPgn(pgn);
    }
    this.closeLine();
    this.treeService.buildTreeFromGames(this.viewerService.games);
    this.cdr.markForCheck();
    this.trainableGames = this.viewerService.games.filter((_, i) => !isInfoLineGame(this.viewerService.rawGames[i]));
    this.applyTrainColor();
    this.refreshChapterColors();
    if (this.mode === 'tree' && this.openTree(true)) return;   // alter Link mit ?mode=tree
    this.loadTreePopularity();
    this.applyFocusLine();
    this.recomputeFilter();   // Filter-Treffer gegen den frischen Linien-Stand
  }

  /** Trainingsfarbe aus ?trainColor= einmalig anwenden (nur im eigenen Repertoire). Trägt das Repertoire die Farbe schon selbst,
   *  wird jede alte Kapitelfarbe zurückgenommen (auch die gleiche: sie stammt aus einem früheren ?trainColor=). Sonst je Kapitel
   *  festlegen. Danach fliegt der Parameter aus der Adresse, sonst nähme ein Neuladen eine spätere eigene Wahl zurück. */
  private pendingTrainColor: TrainColor | null = null;

  private applyTrainColor(): void {
    const color = this.pendingTrainColor;
    this.pendingTrainColor = null;
    if (!color) return;
    // Läuft schon eine Navigation (etwa zum Trainer), nicht dazwischenfunken: sie würde abgebrochen.
    if (!this.router.currentNavigation())
      this.router.navigate([], { queryParams: { trainColor: null }, queryParamsHandling: 'merge', replaceUrl: true });
    if (this.repertoire?.isOwner === false) return;
    const fixed = this.repertoire?.color === color;
    const own = readChapterColorOverrides(this.id);
    for (const chapter of new Set(this.trainableGames.map(g => (g.headers['Black'] || '').trim()))) {
      if (!fixed) setChapterColorOverride(this.id, chapter, color);
      else if (own[chapter]) setChapterColorOverride(this.id, chapter, 'auto');
    }
  }

  /** Springt einmalig auf die per Deep-Link (?line=&ply=) gewählte Linie/Stellung (Stellungssuche „Ansehen"). */
  private applyFocusLine(): void {
    if (!this.focusLineKey) return;
    const key = this.focusLineKey;
    const ply = this.focusPly;
    this.focusLineKey = null; // nur einmal anwenden
    this.focusPly = null;
    const index = this.viewerService.lines.findIndex(l => l.lineKey === key);
    if (index < 0) return;
    this.mode = 'lines';
    this.openLine(index);
    if (ply != null && ply > 0) this.viewerService.goToMove(ply - 1);
  }
}
