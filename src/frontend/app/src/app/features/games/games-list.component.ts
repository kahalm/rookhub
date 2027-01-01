import { Component, OnInit, inject, DestroyRef, ChangeDetectionStrategy, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { MatTabsModule } from '@angular/material/tabs';
import { MatCardModule } from '@angular/material/card';
import { MatButtonModule } from '@angular/material/button';
import { GoldIconComponent } from '../../shared/gold-icon/gold-icon.component';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatInputModule } from '@angular/material/input';
import { LoadErrorComponent } from '../../shared/load-error/load-error.component';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatMenuModule } from '@angular/material/menu';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatSelectModule } from '@angular/material/select';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { Observable, Subject, Subscription, of, timer } from 'rxjs';
import { catchError, debounceTime, distinctUntilChanged, filter, map, switchMap, tap } from 'rxjs/operators';
import { rememberGamesListView } from './games-list-view';
import { GAME_KINDS, GameKind, GameKindCounts, GamesService, PgnImportResult, SavedGame, SavedGameSummaryState } from './games.service';
import { PgnImportDialogComponent } from './pgn-import-dialog.component';
import { formatTimeControl, TimeControlLabel } from './time-control.util';
import { distinctTags, filterByTag } from './tags.util';
import { distinctClassifiers, filterByClassifiers, hasUnclassified, NO_CLASSIFIER } from './classifier.util';
import { classifierToParam } from './mistakes-collection.util';
import { AnalyzeGameService } from './analyze-game.service';
import { GameActionsService } from './game-actions.service';
import { gameSourceIcon, gameSourceLabel } from './game-source';
import { GuessUploadStatus } from '../analysis/game-analysis.service';
import { SnackbarService } from '../../core/snackbar.service';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { IconLabelDirective } from '../../shared/icon-label/icon-label.directive';
import { PctPipe, formatPct } from '../../shared/format/pct';
import { HelpHintComponent } from '../../shared/help-hint/help-hint.component';

/** Solange eine Analyse läuft, holt die Liste alle zehn Sekunden den Stand — derselbe Takt wie die Kurve. */
export const ANALYSIS_POLL_MS = 10_000;
/** Entprellung des Suchfelds. */
export const SEARCH_DEBOUNCE_MS = 300;
/** So viele Treffer holt die Suche (Serverdeckel); sind es so viele, bittet die Seite ums Eingrenzen. */
export const SEARCH_TAKE = 500;

/** `?kind=` der Adresse → Lasche; Unbekanntes und Fehlendes = „Alle“ (wie am Server). */
export function parseGameKind(value: string | null | undefined): GameKind {
  return (GAME_KINDS as readonly string[]).includes(value ?? '') ? value as GameKind : 'all';
}

/** `moveCount` zählt Halbzüge; „Züge“ sind überall ganze Züge (4 Halbzüge = 2 Züge, 5 = 3). */
export function fullMoves(plies: number): number { return Math.ceil(plies / 2); }

/** `?mine=` der Adresse → „Nur meine Partien“; nur `1` (und `true`) schaltet ein, Vorgabe aus. */
export function parseMine(value: string | null | undefined): boolean {
  return value === '1' || value === 'true';
}

/** Tooltip/aria-label des Zusammenfassungs-Symbols einer Zeile (0.954.0). */
export function summaryLabelKey(s: SavedGameSummaryState): string {
  return s.status === 'done' ? 'games.summary.open' : s.status === 'running' ? 'games.summary.running' : 'games.summary.requested';
}

/** Filter hinter dem Knopf „Filter“; gesetzt erscheinen sie als Chip daneben. */
type GameFilterKey = 'filter1' | 'filter2' | 'filterTag' | 'onlyOpen' | 'mine';

/** Was die Liste zu einer Partie zeigt: Knopf (keine/gescheiterte Analyse), Prozent (läuft) oder nichts (fertig). */
export type AnalysisState = 'none' | 'running' | 'done';

/** Der nächste Schritt zu einer Partie, also der Knopf (oder die Marke) ihrer Zeile; `null` = nichts anzubieten. */
export type NextStep = 'analyze' | 'running' | 'mistakes' | 'replayed' | null;

@Component({
  changeDetection: ChangeDetectionStrategy.Default,
  selector: 'app-games-list',
  standalone: true,
  // Je Seite bereitgestellt (wie auf der Partieseite): die Dialoge öffnen über den MatDialog dieser Seite.
  providers: [GameActionsService],
  imports: [GoldIconComponent, IconLabelDirective,
    CommonModule, FormsModule, RouterLink, MatCardModule, MatButtonModule, MatIconModule, MatTooltipModule, MatInputModule, LoadErrorComponent,
    MatProgressSpinnerModule, MatCheckboxModule, MatMenuModule, MatDialogModule, MatFormFieldModule, MatSelectModule,
    TranslatePipe, PctPipe, HelpHintComponent, MatTabsModule,
  ],
  template: `
    <div class="games-page">
      <div class="page-head">
        <!-- Seitenkopf nach DESIGN 5.1: Titel links, Aktionen gruppiert rechts (d2-rk-games-kopfaktionen). -->
        <div class="header">
          <!-- d13-rk-gespeicherte-partien-vorlauf: der Erklärsatz steht auf jeder Breite im ⓘ am Titel (DESIGN 4.6) — nur
               bei gefüllter Liste; im Leerzustand bleibt er sichtbar (er nennt den RepCheck-Weg). -->
          <h1 class="overview-title">{{ 'games.title' | translate }}@if (hasGames()) {<span class="rh-nowrap">&nbsp;<app-help-hint class="hint-i" icon="info_outline" [text]="'games.hint' | translate" /></span>}</h1>
          <div class="header-actions">
            <!-- Fehler mehrerer Partien am Stück (0.748.0) — übernimmt die gewählte Liga/Saison. Am Handy im ⋮. -->
            @if (hasGames()) {
              <a mat-stroked-button class="mistakes-collection wide-only" routerLink="/games/mistakes" [queryParams]="collectionParams()">
                <mat-icon>replay</mat-icon> {{ 'games.mistakes.collection.button' | translate }}
              </a>
            }
            <!-- d3-rk-games-leer-pgn-doppelt: im Leerzustand steht die eine Aktion in der Leerkarte (DESIGN 5.10). -->
            @if (loading || hasGames()) {
              <button mat-flat-button color="primary" class="pgn-upload" (click)="uploadPgn()"
                      [attr.aria-label]="'games.pgnUpload.button' | translate" [attr.title]="'games.pgnUpload.button' | translate">
                <mat-icon>upload_file</mat-icon><span class="wide-only">{{ 'games.pgnUpload.button' | translate }}</span>
              </button>
            }
            @if (hasGames()) {
              <button mat-icon-button class="head-menu phone-only" [matMenuTriggerFor]="headMenu" [appIconLabel]="'common.moreActions' | translate">
                <mat-icon>more_vert</mat-icon>
              </button>
              <mat-menu #headMenu="matMenu">
                <a mat-menu-item routerLink="/games/mistakes" [queryParams]="collectionParams()">
                  <mat-icon>replay</mat-icon><span>{{ 'games.mistakes.collection.button' | translate }}</span>
                </a>
              </mat-menu>
            }
          </div>
        </div>
        <p class="hint" [class.has-games]="loading || hasGames()">{{ 'games.hint' | translate }}</p>
        <!-- Laschen (Wunsch 10.11.2026): Alle / Online / Am Brett, serverseitig gefiltert (kind=), die Wahl steht in der
             Adresse (?kind=, „Alle“ ohne Parameter) — Zurück und Teilen-Link treffen dieselbe Lasche. Zahlen = ganzes Konto. -->
        @if (hasGames()) {
          <nav mat-tab-nav-bar [mat-stretch-tabs]="false" class="kind-tabs row-tabs" [tabPanel]="kindPanel" [attr.aria-label]="'games.kind.label' | translate">
            @for (k of kinds; track k) {
              <a mat-tab-link class="kind-tab" [attr.data-kind]="k" routerLink="." [queryParams]="{ kind: k === 'all' ? null : k }"
                 queryParamsHandling="merge" [active]="kind() === k">{{ kindLabel[k] | translate }}@if (counts(); as c) {&nbsp;<span class="tab-count">{{ c[k] }}</span>}</a>
            }
          </nav>
        }
        <!-- Suche und „Filter“ in einer Leiste, gesetzte Filter als Chips daneben; die Felder klappen darunter auf (DESIGN 5.3). -->
        @if (hasGames()) {
        <div class="controls row-bar">
          <!-- Freitextsuche: der Server sucht über ALLE Partien des Kontos, nicht nur über die geladenen 200. -->
          <mat-form-field appearance="outline" subscriptSizing="dynamic" class="games-search list-search">
            <mat-label>{{ 'games.search.label' | translate }}</mat-label>
            <mat-icon matPrefix aria-hidden="true">search</mat-icon>
            <input matInput type="search" name="gamesSearch" maxlength="200" autocomplete="off"
                   [placeholder]="'games.search.placeholder' | translate"
                   [ngModel]="searchText" (ngModelChange)="onSearch($event)">
            @if (searchText) {
              <button mat-icon-button matSuffix type="button" class="search-clear" (click)="clearSearch()"
                      [appIconLabel]="'games.search.clear' | translate">
                <mat-icon>close</mat-icon>
              </button>
            }
          </mat-form-field>
          <button type="button" mat-stroked-button class="filters-toggle" [attr.aria-expanded]="filtersOpen()" aria-controls="games-filters"
                  (click)="filtersOpen.set(!filtersOpen())">
            <mat-icon>filter_list</mat-icon>{{ 'games.filtersToggle' | translate }}
          </button>
          @for (c of activeFilters(); track c.which) {
            <button type="button" class="filter-chip" (click)="clearFilter(c.which)"
                    [attr.aria-label]="'games.filterRemove' | translate: { value: c.label }">
              {{ c.label }} <span aria-hidden="true">✕</span>
            </button>
          }
          <span class="order-note wide-only">{{ 'games.newestFirst' | translate }}</span>
        </div>
        @if (filtersOpen()) {
          <!-- a1-rk-games-native-auswahl: Filter als Material-Felder wie auf /games/mistakes (DESIGN 5.8), nicht nativ. -->
          <div class="classifier-filters" id="games-filters">
            <!-- „Nur meine Partien“ (0.954.0, Wunsch 10.11.2026): blendet hochgeladene Vereinspartien aus, in denen man nicht
                 selbst spielt. Serverseitig (mine=true, Regel in docs/api/gespeicherte-partien.md), Zustand in der Adresse
                 (?mine=1), gilt in allen Laschen, die Zahlen der Laschen folgen ihm. -->
            <mat-checkbox class="only-mine" [checked]="mine()" (change)="setMine($event.checked)">
              {{ 'games.onlyMine' | translate }}
            </mat-checkbox>
            <!-- „Wo liegt noch Arbeit?" — der Filter zeigt nur Partien mit offenen Fehlern. Er erscheint erst, wenn es
                 überhaupt welche gibt, sonst stünde ein Schalter da, der nichts tut. -->
            @if (withOpenMistakes() > 0) {
              <mat-checkbox class="only-open" [(ngModel)]="onlyOpen" name="onlyOpen">
                {{ 'games.mistakes.onlyOpen' | translate: { count: withOpenMistakes() } }}
              </mat-checkbox>
            }
            @if (firstOptions().length > 0) {
              <mat-form-field appearance="outline" subscriptSizing="dynamic" class="filter-field">
                <mat-label>{{ 'games.classifier.first' | translate }}</mat-label>
                <mat-select [(ngModel)]="filter1" name="filter1" class="filter1">
                  <mat-option value="">{{ 'games.classifier.all' | translate }}</mat-option>
                  @for (v of firstOptions(); track v) { <mat-option [value]="v">{{ v }}</mat-option> }
                  @if (unclassified1()) { <mat-option [value]="none">{{ 'games.classifier.none' | translate }}</mat-option> }
                </mat-select>
              </mat-form-field>
            }
            @if (secondOptions().length > 0) {
              <mat-form-field appearance="outline" subscriptSizing="dynamic" class="filter-field">
                <mat-label>{{ 'games.classifier.second' | translate }}</mat-label>
                <mat-select [(ngModel)]="filter2" name="filter2" class="filter2">
                  <mat-option value="">{{ 'games.classifier.all' | translate }}</mat-option>
                  @for (v of secondOptions(); track v) { <mat-option [value]="v">{{ v }}</mat-option> }
                  @if (unclassified2()) { <mat-option [value]="none">{{ 'games.classifier.none' | translate }}</mat-option> }
                </mat-select>
              </mat-form-field>
            }
            @if (tagOptions().length > 0) {
              <mat-form-field appearance="outline" subscriptSizing="dynamic" class="filter-field">
                <mat-label>{{ 'games.tags.label' | translate }}</mat-label>
                <mat-select [(ngModel)]="filterTag" name="filterTag" class="filter-tag">
                  <mat-option value="">{{ 'games.classifier.all' | translate }}</mat-option>
                  @for (v of tagOptions(); track v) { <mat-option [value]="v">{{ v }}</mat-option> }
                </mat-select>
              </mat-form-field>
            }
          </div>
        }
        }
      </div>

      <mat-tab-nav-panel #kindPanel class="list-panel">
      @if (loading) {
        <div class="center"><mat-spinner diameter="40"></mat-spinner></div>
      } @else if (activeQuery && searchFailed) {
        <app-load-error (retry)="retrySearch()" />
      } @else if (activeQuery && shownGames().length === 0) {
        <div class="no-hits">
          <p>{{ 'games.search.none' | translate: { query: activeQuery } }}</p>
          <button mat-stroked-button type="button" class="no-hits-clear" (click)="clearSearch()">{{ 'games.search.clear' | translate }}</button>
        </div>
      } @else if (loadError && games.length === 0) {
        <!-- F2-006: ein gescheitertes Laden ist nicht „noch keine Partien“. -->
        <app-load-error class="list-load-error" [error]="loadError" (retry)="reloadList()" />
      } @else if (games.length === 0 && (kind() !== 'all' || mine())) {
        <!-- Leere Lasche: ein Satz mit dem Weg dorthin, nicht der Leerzustand des ganzen Kontos (DESIGN 5.10). Mit „Nur meine“
             (0.954.0) sagt der Satz, dass das Häkchen filtert — das Häkchen bleibt stehen. -->
        <p class="kind-empty">{{ (mine() ? 'games.onlyMineEmpty' : kind() === 'online' ? 'games.kind.emptyOnline' : 'games.kind.emptyOtb') | translate }}</p>
      } @else if (games.length === 0) {
        <mat-card class="empty-state">
          <app-gold-icon name="rook" />
          <!-- a1-rk-games-leer-zwei-saetze: ein Satz, eine Aktion (DESIGN 5.10); der RepCheck-Weg steht im .hint darüber. -->
          <p>{{ 'games.empty' | translate }}</p>
          <button mat-stroked-button class="empty-upload" (click)="uploadPgn()">
            <mat-icon>upload_file</mat-icon> {{ 'games.pgnUpload.button' | translate }}
          </button>
        </mat-card>
      } @else {
        <!-- d3-rk-games-analyse-symbol-blass: ohne Engine einmal sichtbar der Grund statt eines grauen, gesperrten Knopfs
             in jeder Zeile, dessen Grund nur im Tooltip stand (am Handy nie zu sehen; DESIGN 5.4). -->
        <!-- d4-rk-games-engine-hinweis-jargon/-engine-hinweis-jargon/-liste-engine-hinweis-verwaist/-engine-hint-unter-filter:
             eigener Satz statt des Punktepartie-Texts („eingeworfene Partien“), der sagt, WAS fehlt (die Genauigkeit,
             Spalte „–“); als Info-Zeile mit Symbol und Abstand zu den Filtern, damit er nicht wie deren Beschriftung wirkt. -->
        @if (uploadStatus?.engineAvailable === false) {
          <p class="no-engine" id="games-no-engine"><mat-icon aria-hidden="true">info_outline</mat-icon><span>{{ 'games.listNoEngine' | translate }}</span></p>
        }
        @if (activeQuery && games.length >= searchTake) {
          <p class="search-truncated">{{ 'games.search.truncated' | translate: { count: searchTake } }}</p>
        }
        <div class="table">
          <div class="row head-row row-item row-head">
            <span>{{ 'games.col.players' | translate }}</span>
            <span>{{ 'games.col.source' | translate }}</span>
            <span class="col-extra">{{ 'games.col.time' | translate }}</span>
            <span class="row-num">{{ 'games.col.accuracy' | translate }}</span>
            <span class="row-num col-extra">{{ 'games.col.moves' | translate }}</span>
            <span class="row-num">{{ 'games.col.date' | translate }}</span>
            <span></span><span></span><span></span>
          </div>
          @for (g of shownGames(); track g.id) {
            @let moves = fullMoves(g.moveCount);
            <div class="row game row-item rh-tile">
              <div class="row-main">
                <!-- Die Namen führen auf die Partie-SEITE (/games/:id); ihr Ziel deckt die ganze Zeile ab (_tile.scss). -->
                <a class="players rh-tile-target" [routerLink]="['/games', g.id]">
                  <span class="p" [class.me]="g.mySide === 'white'"><b class="score" [class.win]="score(g).white === '1'">{{ score(g).white }}</b><span class="name">@if (g.whiteTitle) {<span class="ptitle">{{ g.whiteTitle }}</span>&nbsp;}{{ g.white || '?' }}</span>@if (g.whiteElo) { <span class="elo">{{ g.whiteElo }}</span> }</span>
                  <span class="p" [class.me]="g.mySide === 'black'"><b class="score" [class.win]="score(g).black === '1'">{{ score(g).black }}</b><span class="name">@if (g.blackTitle) {<span class="ptitle">{{ g.blackTitle }}</span>&nbsp;}{{ g.black || '?' }}</span>@if (g.blackElo) { <span class="elo">{{ g.blackElo }}</span> }</span>
                </a>
                <!-- Handy: die Spalten in EINER Zeile unter den Namen. -->
                <span class="row-meta phone-line phone-only">
                  @if (g.summary; as s) { <mat-icon class="meta-icon" aria-hidden="true">{{ s.status === 'done' ? 'article' : 'hourglass_top' }}</mat-icon> }
                  {{ (g.playedAt || g.createdAt) | date:'shortDate' }} · {{ placeOf(g) }} ·
                  @if (analysisState(g) === 'done') { {{ accuracy(g) }} } @else { {{ (moves === 1 ? 'games.movesCountOne' : 'games.movesCount') | translate:{ count: moves } }} }
                  @if (g.hasAnalysisTree) { · {{ 'games.ownAnalysis' | translate }} }
                </span>
              </div>
              <!-- Woher: Turnier (0.954.0), sonst Plattform und Modus; darunter Liga/Jahrgang und eigene Tags. -->
              @let more = labelsOf(g);
              <div class="place wide-only">
                <mat-icon class="src" [matTooltip]="sourceLabel(g.source)">{{ sourceIcon(g.source) }}</mat-icon>
                <span class="place-text">
                  <span class="event" [title]="placeOf(g)">{{ placeOf(g) }}</span>
                  @if (more || g.hasAnalysisTree) {
                    <span class="row-meta classifiers" [title]="more">@if (g.hasAnalysisTree) { <span class="own-analysis" [matTooltip]="'games.ownAnalysisHint' | translate">{{ 'games.ownAnalysis' | translate }}</span>@if (more) { · } }{{ more }}</span>
                  }
                </span>
              </div>
              <span class="tc wide-only col-extra">@if (timeControl(g); as tc) { {{ 'games.tc.' + tc.key | translate: tc.params }} }</span>
              <span class="acc-cell row-num wide-only">
                @if (analysisState(g) === 'done') {
                  <span class="accuracy" [matTooltip]="'games.accuracyHint' | translate">{{ accuracy(g) }}</span>
                } @else if (uploadStatus?.engineAvailable === false) {
                  <span class="no-analysis" [matTooltip]="'games.listNoEngine' | translate">–</span>
                } @else { <span class="no-analysis">–</span> }
              </span>
              <span class="moves row-num wide-only col-extra">{{ moves }}</span>
              <span class="date row-num wide-only">{{ (g.playedAt || g.createdAt) | date:'mediumDate' }}</span>
              <!-- Zusammenfassung (0.954.0): fertig = Link dorthin, angefordert/beim Schreiben = Sanduhr (kein Knopf). Am Handy
                   Symbol in der Metazeile und Eintrag im ⋮. -->
              <span class="summary-cell wide-only">
                @if (g.summary; as s) {
                  @if (s.status === 'done') {
                    <a mat-icon-button class="summary-done" [routerLink]="s.link" [appIconLabel]="summaryLabelKey(s) | translate">
                      <mat-icon>article</mat-icon>
                    </a>
                  } @else {
                    <span class="summary-wait" role="img" [matTooltip]="summaryLabelKey(s) | translate"
                          [attr.aria-label]="summaryLabelKey(s) | translate">
                      <mat-icon aria-hidden="true">hourglass_top</mat-icon>
                    </span>
                  }
                }
              </span>
              <!-- Der nächste Schritt zu dieser Partie: rechnen lassen → Fortschritt → Fehler nachspielen → erledigt. -->
              <span class="action-cell">
                @switch (nextStep(g)) {
                  @case ('analyze') {
                    <button matButton="outlined" class="row-action analyze" (click)="analyze(g)" [disabled]="analyzingId === g.id"
                            [attr.aria-label]="'games.analyze' | translate">
                      <mat-icon>{{ analyzingId === g.id ? 'hourglass_top' : 'insights' }}</mat-icon><span class="action-label">{{ 'games.action.analyze' | translate }}</span>
                    </button>
                  }
                  @case ('running') {
                    <!-- Der Fortschritt läuft mit dem 10-s-Nachfragen mit. -->
                    <span class="progress" [matTooltip]="progressTip(g)">{{ progressPercent(g) | pct }}</span>
                  }
                  @case ('mistakes') {
                    <a [matButton]="g.mistakes ? 'tonal' : 'outlined'" class="row-action train" [routerLink]="['/games', g.id]" [queryParams]="{ train: g.mySide }"
                       [attr.aria-label]="'games.mistakes.title' | translate" [title]="mistakesTip(g)">
                      <mat-icon>replay</mat-icon><span class="action-label">{{ 'games.action.mistakes' | translate }}</span>
                    </a>
                  }
                  @case ('replayed') {
                    <span class="mistakes" role="img" [attr.aria-label]="'games.mistakes.replayed' | translate" [matTooltip]="mistakesTip(g)">
                      <mat-icon class="mistakes-icon" aria-hidden="true">task_alt</mat-icon><span class="action-label">{{ 'games.mistakes.replayed' | translate }}</span>
                    </span>
                  }
                }
              </span>
              <div class="actions">
                <!-- Alles Weitere ins ⋮: eine Zeile mit sechs Knöpfen liest sich nicht mehr. -->
                <button mat-icon-button [matMenuTriggerFor]="menu"
                        [appIconLabel]="'common.moreActions' | translate">
                  <mat-icon>more_vert</mat-icon>
                </button>
                <mat-menu #menu="matMenu">
                  @if (g.summary?.status === 'done') {
                    <a mat-menu-item class="summary-item" [routerLink]="g.summary!.link">
                      <mat-icon>article</mat-icon><span>{{ 'games.summary.open' | translate }}</span>
                    </a>
                  }
                  <!-- d3-rk-spielmenue-reihenfolge-uneinheitlich (DESIGN 5.5): Öffnen/Bearbeiten → Aktionen → Teilen/Export →
                       Löschen, wie das ⋮ der Partieseite. -->
                  <button mat-menu-item (click)="openInAnalysis(g)">
                    <mat-icon>biotech</mat-icon><span>{{ 'games.openInAnalysis' | translate }}</span>
                  </button>
                  @if (g.sourceUrl) {
                    <a mat-menu-item [href]="g.sourceUrl" target="_blank" rel="noopener">
                      <mat-icon>open_in_new</mat-icon><span>{{ 'games.openOriginal' | translate }}</span>
                    </a>
                  }
                  <a mat-menu-item [routerLink]="['/games', g.id, 'edit']">
                    <mat-icon>edit_note</mat-icon><span>{{ 'games.edit.menu' | translate }}</span>
                  </a>
                  <button mat-menu-item (click)="roast(g)">
                    <mat-icon>local_fire_department</mat-icon><span>{{ 'games.roast.menu' | translate }}</span>
                  </button>
                  <button mat-menu-item (click)="share(g)">
                    <mat-icon>share</mat-icon><span>{{ 'games.share' | translate }}</span>
                  </button>
                  <button mat-menu-item class="revoke-share" (click)="revokeShare(g)">
                    <mat-icon>link_off</mat-icon><span>{{ 'games.revokeShare' | translate }}</span>
                  </button>
                  <!-- d4-rk-partie-menue-loeschen-fehlt-partieseite: dieselben Einträge wie das ⋮ der Partieseite (DESIGN 5.5). -->
                  <button mat-menu-item class="pgn-copy" (click)="copyPgn(g)">
                    <mat-icon>content_copy</mat-icon><span>{{ 'games.pgnCopy' | translate }}</span>
                  </button>
                  <button mat-menu-item class="pgn-download" (click)="downloadPgn(g)">
                    <mat-icon>file_download</mat-icon><span>{{ 'common.downloadPgn' | translate }}</span>
                  </button>
                  @if (g.hasAnalysisTree) {
                    <button mat-menu-item class="pgn-analysis" (click)="downloadAnalysisPgn(g)">
                      <mat-icon>account_tree</mat-icon><span>{{ 'games.pgnWithAnalysis' | translate }}</span>
                    </button>
                  }
                  <!-- Partieformular (0.529.0): das Foto bleibt an der Partie; korrigieren geht bei jeder Partie. -->
                  @if (g.scanId) {
                    <button mat-menu-item (click)="photo(g, false)">
                      <mat-icon>image</mat-icon><span>{{ 'games.photo.show' | translate }}</span>
                    </button>
                    <button mat-menu-item (click)="photo(g, true)">
                      <mat-icon>download</mat-icon><span>{{ 'games.photo.download' | translate }}</span>
                    </button>
                  }
                  <!-- b1-rk-games-menue-loeschen-rot: rot über .delete-item (DESIGN 5.5) — color="warn" wirkt im M3-Thema nicht. -->
                  <button mat-menu-item class="delete-item" (click)="remove(g)">
                    <mat-icon>delete</mat-icon><span>{{ 'common.delete' | translate }}</span>
                  </button>
                </mat-menu>
              </div>
            </div>
          }
        </div>
      }
      </mat-tab-nav-panel>
    </div>
  `,
  styles: [`
    /* a1-rk-games-ultrawide-schmal: Tabellenseite in der gemeinsamen Seitenbreite, ab 2400 px breiter (DESIGN 4.1). */
    .games-page { max-width: min(var(--page-max-width), 96vw); margin: 0 auto; padding: 16px; }
    .header { display: flex; align-items: center; justify-content: space-between; gap: 8px 12px; flex-wrap: wrap; margin-bottom: 4px; }
    .header h1 { margin: 0; }
    .hint-i { display: inline-flex; }
    .header-actions { display: flex; align-items: center; gap: .5rem; }
    /* Nur im Leerzustand sichtbar, sonst im ⓘ am Titel (d13-rk-gespeicherte-partien-vorlauf). */
    .hint { color: color-mix(in srgb, var(--rh-ink) 60%, transparent); margin: 0 0 16px; font-size: 0.9rem; text-wrap: pretty; }
    .hint.has-games { display: none; }
    .center { display: flex; justify-content: center; padding: 40px; }
    .empty-state { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 32px; text-align: center; }
    .kind-empty { padding: 24px 0; text-align: center; color: var(--mat-sys-on-surface-variant); }
    .no-hits { padding: 24px 0; text-align: center; color: var(--mat-sys-on-surface-variant); }
    .no-hits p { margin: 0 0 12px; overflow-wrap: anywhere; }
    .search-truncated { margin: 8px 0; font-size: 0.875rem; color: var(--mat-sys-on-surface-variant); }

    .order-note { margin-left: auto; font-size: .875rem; color: var(--mat-sys-on-surface-variant); }
    .filter-chip { font: inherit; font-size: 0.8rem; color: inherit; cursor: pointer; min-height: 32px; max-width: 100%;
      padding: 2px 10px; overflow-wrap: anywhere; border: 0; border-radius: 16px; background: color-mix(in srgb, currentColor 10%, transparent); }
    .classifier-filters { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; margin: 0 0 12px; }
    .only-mine, .only-open { flex: none; max-width: 100%; }
    .filter-field { flex: 1 1 160px; min-width: 0; max-width: 220px; }

    .no-engine { display: flex; align-items: center; gap: 8px; margin: 8px 0 4px; font-size: 0.875rem; color: var(--mat-sys-on-surface-variant); }
    .no-engine mat-icon { flex: none; font-size: 18px; width: 18px; height: 18px; }

    /* Niedrige Fenster (Boox 200 %, 4.6): der Vorlauf knapper; die Leiste regelt _row-list.scss. */
    @media (max-width: 768px) and (max-height: 720px) {
      .games-page { padding-top: 8px; }
      .hint { margin-bottom: 8px; }
      .no-engine { margin: 4px 0; font-size: .8125rem; }
    }

    /* Spalten: Partie | Woher | Zeit | Genauigkeit | Züge | Datum | Zusammenfassung | nächster Schritt | ⋮ (Rest: _row-list.scss). */
    .row { grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr) 80px 88px 44px 104px 40px 140px 48px; }
    .players { display: block; color: inherit; text-decoration: none; }
    .p { display: flex; align-items: baseline; gap: 6px; min-width: 0; line-height: 1.45; }
    .p.me .name { font-weight: 600; }
    .name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .elo { flex: none; font-size: 0.8125rem; color: var(--mat-sys-on-surface-variant); }
    /* FIDE-Titel vor dem Namen (1.009.0, DESIGN 5.13): klein, fett, Akzentfarbe. */
    .ptitle { font-weight: 700; font-size: 0.85em; letter-spacing: 0.03em; color: var(--rh-accent); }
    .score { flex: 0 0 18px; text-align: center; font-weight: 400; font-variant-numeric: tabular-nums; color: var(--mat-sys-on-surface-variant); }
    .score.win { color: inherit; font-weight: 700; }
    .meta-icon { width: 14px; height: 14px; font-size: 14px; vertical-align: -2px; }

    .place { display: flex; align-items: center; gap: 8px; min-width: 0; font-size: .875rem; }
    .src { flex: none; width: 20px; height: 20px; font-size: 20px; color: var(--mat-sys-on-surface-variant); }
    .place-text { min-width: 0; }
    .event { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .tc { font-size: .875rem; white-space: nowrap; }
    .no-analysis { color: var(--mat-sys-on-surface-variant); }
    .summary-wait { display: inline-flex; align-items: center; justify-content: center; width: 40px; height: 40px;
      color: var(--mat-sys-on-surface-variant); cursor: default; }
    .action-cell { display: flex; justify-content: flex-end; min-width: 0; }
    .progress { display: inline-flex; align-items: center; min-height: 40px; padding: 0 12px;
      font-size: .875rem; font-variant-numeric: tabular-nums; color: var(--rh-accent); cursor: default; }
    .mistakes { display: inline-flex; align-items: center; gap: 6px; padding: 0 12px; font-size: .8125rem; white-space: nowrap;
      color: var(--mat-sys-on-surface-variant); cursor: default; }
    /* Grün wie die Zug-Klasse „best“ (MOVE_CLASS_COLORS) — das Häkchen sagt „erledigt“, der graue Text daneben bleibt ruhig. */
    .mistakes-icon { font-size: 18px; width: 18px; height: 18px; color: #96bc4b; }

    /* Unter 1100 px: Zeit und Züge fallen weg, der nächste Schritt zeigt nur sein Symbol. */
    @media (max-width: 1099.98px) {
      .col-extra, .action-label { display: none; }
      .row { grid-template-columns: minmax(0, 1.3fr) minmax(0, 1fr) 88px 104px 40px 52px 48px; }
      .row .row-action { min-width: 48px; padding: 0 14px; }
      .row .row-action .mat-icon { margin: 0; }
    }
    @media (max-width: 767.98px) {
      .games-page { padding-top: 8px; }
      .header { flex-wrap: nowrap; }
      .pgn-upload { min-width: 48px; padding: 0 12px; }
      .pgn-upload .mat-icon { margin: 0; }
      .row { grid-template-columns: minmax(0, 1fr) 48px 48px; min-height: 84px; }
      .phone-line { padding-left: 1px; }
      .progress, .mistakes { padding: 0; }
      .action-cell { justify-content: center; }
      .filter-field { flex: 1 1 100%; max-width: none; }
      /* DESIGN 4.6 Nr. 6: der Hinweis „keine Engine frei“ steht am Handy unter der Liste. */
      .list-panel { display: flex; flex-direction: column; }
      .list-panel > .no-engine { order: 1; }
    }
    @media (min-width: 2400px) {
      .games-page { max-width: min(var(--page-max-width-wide, 1880px), 96vw); }
      /* b1-rk-breitstufe-zeilen-auseinander: die Zahlenspalten wachsen mit, die Zeile bleibt verfolgbar. */
      .row { grid-template-columns: minmax(0, 1.4fr) minmax(0, 1.2fr) minmax(80px, .5fr) minmax(88px, .5fr) minmax(44px, .4fr) minmax(104px, .5fr) 40px 148px 48px; }
    }
    /* Handy mit UI-Größe ab 150 % (DESIGN 3.7): die Partie über die ganze Breite, Knopf und ⋮ darunter. */
    @media (max-width: 299.98px) { .header { flex-wrap: wrap; } .row { grid-template-columns: minmax(0, 1fr) 48px; } .row .row-main { grid-column: 1 / -1; } }
  `]
})
export class GamesListComponent implements OnInit {
  readonly fullMoves = fullMoves;
  games: SavedGame[] = [];
  loading = true;
  /** Filter „nur mit offenen Fehlern" — bewusst NICHT gemerkt: er beantwortet eine Frage von jetzt. */
  onlyOpen = false;
  /** Welche Partie gerade als Punktepartie eingeworfen wird (sperrt nur ihren Knopf). */
  analyzingId: number | null = null;
  /** Engine da / Plätze frei? `null` = Auskunft fehlt, der Server entscheidet beim Einwurf. */
  uploadStatus: GuessUploadStatus | null = null;
  /** Partien mit mindestens einem noch nicht selbst gefundenen Fehler. */
  withOpenMistakes(): number {
    return this.filterBase().filter(g => (g.mistakes?.open ?? 0) > 0).length;
  }

  /** Inhalt des Suchfelds. */
  searchText = '';
  /** Die Suche, zu der `games` gehört (entprellt, getrimmt); leer = keine. */
  activeQuery = '';
  searchFailed = false;
  /** Erstes Laden der Liste gescheitert (F2-006) — `app-load-error` statt Leerzustand. */
  loadError: unknown = null;
  readonly searchTake = SEARCH_TAKE;
  private search$ = new Subject<string>();
  /** Die Liste ohne Suche: Grundlage der Filterwerte. Sonst verschwände ein gewählter Filter, sobald die Treffer ihn nicht
   *  enthalten, und `shownGames` nähme ihn zurück — Suche und Filter müssen sich aber UND-verknüpfen. */
  private unsearched: SavedGame[] = [];

  private filterBase(): SavedGame[] { return this.activeQuery ? this.unsearched : this.games; }
  /** Hat das Konto überhaupt Partien — unabhängig davon, ob die aktuelle Suche oder Lasche etwas findet. */
  hasGames(): boolean { return this.filterBase().length > 0 || (this.counts()?.all ?? 0) > 0 || this.mine(); }

  /** Die Laschen in ihrer Reihenfolge; die gewählte kommt aus `?kind=` (unbekannt/fehlend = „Alle“). */
  readonly kinds = GAME_KINDS;
  readonly kindLabel: Record<GameKind, string> = { all: 'games.kind.all', online: 'games.kind.online', otb: 'games.kind.otb' };
  readonly kind = signal<GameKind>('all');
  /** „Nur meine Partien“ (0.954.0) aus `?mine=1`; Vorgabe aus. */
  readonly mine = signal(false);
  readonly summaryLabelKey = summaryLabelKey;

  /** Häkchen → Adresse; die Adresse lädt Liste und Zahlen neu (ngOnInit). */
  setMine(on: boolean): void {
    this.router.navigate([], { relativeTo: this.route, queryParams: { mine: on ? 1 : null }, queryParamsHandling: 'merge' });
  }
  /** Zahl je Lasche über das ganze Konto; `null` = (noch) unbekannt, dann stehen die Laschen ohne Zahl da. */
  readonly counts = signal<GameKindCounts | null>(null);

  private refreshCounts(): void {
    const mine = this.mine();
    this.service.kindCounts(mine).pipe(filter(() => mine === this.mine()), takeUntilDestroyed(this.destroyRef)).subscribe({
      next: c => this.counts.set(c),
      error: () => { /* Laschen bleiben ohne Zahl benutzbar */ },
    });
  }

  onSearch(value: string): void {
    this.searchText = value;
    this.search$.next(value.trim());
  }

  clearSearch(): void { this.onSearch(''); }

  retrySearch(): void {
    this.searchFailed = false;
    this.fetchList().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: list => this.applyList(list),
      error: () => { this.searchFailed = true; },
    });
  }

  /** Liste (neu) laden — beim Start, beim Laschenwechsel und über „Erneut versuchen“ (F2-006). */
  reloadList(): void {
    this.loading = true;
    this.loadError = null;
    this.poll?.unsubscribe();
    // Mit Suche braucht die Lasche zusätzlich ihre Liste OHNE Suche (Grundlage der Filterwerte, `unsearched`).
    if (this.activeQuery) {
      const kind = this.kind();
      const mine = this.mine();
      this.service.list(undefined, undefined, kind, mine).pipe(filter(() => kind === this.kind() && mine === this.mine()), takeUntilDestroyed(this.destroyRef))
        .subscribe({ next: list => this.unsearched = list, error: () => { /* Filterwerte bleiben die alten */ } });
    }
    this.fetchList().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: list => { this.loading = false; this.applyList(list); },
      error: (err: unknown) => { this.loading = false; this.loadError = err ?? true; },
    });
  }

  /** Die Liste zur aktuellen Suche. Eine Antwort, die zu einer inzwischen geänderten Suche gehört, fällt weg. */
  private fetchList(): Observable<SavedGame[]> {
    const q = this.activeQuery;
    const kind = this.kind();
    const mine = this.mine();
    return (q ? this.service.list(SEARCH_TAKE, q, kind, mine) : this.service.list(undefined, undefined, kind, mine))
      .pipe(filter(() => q === this.activeQuery && kind === this.kind() && mine === this.mine()));
  }

  private applyList(list: SavedGame[]): void {
    this.games = list;
    this.searchFailed = false;
    this.loadError = null;
    if (!this.activeQuery) this.unsearched = list;
    this.schedulePoll();
  }

  /** Filter der Klassifizierer (leer = alle) — wie `onlyOpen` bewusst nicht gemerkt. */
  filter1 = '';
  filter2 = '';
  /** Tag-Filter (leer = alle). */
  filterTag = '';
  tagOptions(): string[] { return distinctTags(this.filterBase()); }
  readonly none = NO_CLASSIFIER;
  /** Filterfelder aufgeklappt? Vorgabe zu (v1-rk-games-mobile-fold-lead-filters-open). */
  readonly filtersOpen = signal(false);

  /** Gesetzte Filter als Chips neben „Filter“. */
  activeFilters(): { which: GameFilterKey; label: string }[] {
    const label = (v: string) => v === NO_CLASSIFIER ? this.translate.instant('games.classifier.none') : v;
    const out: { which: GameFilterKey; label: string }[] = [];
    if (this.mine()) out.push({ which: 'mine', label: this.translate.instant('games.onlyMine') });
    if (this.onlyOpen) out.push({ which: 'onlyOpen', label: this.translate.instant('games.mistakes.onlyOpen', { count: this.withOpenMistakes() }) });
    if (this.filter1) out.push({ which: 'filter1', label: label(this.filter1) });
    if (this.filter2) out.push({ which: 'filter2', label: label(this.filter2) });
    if (this.filterTag) out.push({ which: 'filterTag', label: this.filterTag });
    return out;
  }

  clearFilter(which: GameFilterKey): void {
    if (which === 'mine') this.setMine(false);
    else if (which === 'onlyOpen') this.onlyOpen = false;
    else this[which] = '';
  }

  /** Die gewählten Klassifizierer als Adresse für „Fehler nachspielen (Liga/Saison)". */
  collectionParams(): Record<string, string | null> {
    return { c1: classifierToParam(this.filter1), c2: classifierToParam(this.filter2) };
  }

  firstOptions(): string[] { return distinctClassifiers(this.filterBase(), 1); }
  secondOptions(): string[] { return distinctClassifiers(this.filterBase(), 2); }
  unclassified1(): boolean { return hasUnclassified(this.filterBase(), 1); }
  unclassified2(): boolean { return hasUnclassified(this.filterBase(), 2); }

  /** Die angezeigte Liste — ungefiltert, oder nur die mit offenen Fehlern bzw. dem gewählten Klassifizierer. */
  shownGames(): SavedGame[] {
    const open = this.onlyOpen ? this.games.filter(g => (g.mistakes?.open ?? 0) > 0) : this.games;
    // Ein Wert, den es nach dem Löschen/Neuladen nicht mehr gibt, filtert nicht mehr: sonst stünde eine leere Liste
    // da, und die Auswahl hätte keinen Eintrag mehr, mit dem man den Filter zurücknehmen könnte.
    const known = (value: string, options: string[], hasNone: boolean): string =>
      value === NO_CLASSIFIER ? (hasNone ? value : '') : options.includes(value) ? value : '';
    const tag = this.tagOptions().some(t => t.toLowerCase() === this.filterTag.toLowerCase()) ? this.filterTag : '';
    return filterByTag(filterByClassifiers(open,
      known(this.filter1, this.firstOptions(), this.unclassified1()),
      known(this.filter2, this.secondOptions(), this.unclassified2())), tag);
  }

  /** Die beiden Punkte untereinander, wie in chess.coms Ergebnis-Spalte. Offen/unbekannt = leer. */
  score(g: SavedGame): { white: string; black: string } {
    switch (g.result) {
      case '1-0': return { white: '1', black: '0' };
      case '0-1': return { white: '0', black: '1' };
      case '1/2-1/2': return { white: '½', black: '½' };
      default: return { white: '', black: '' };
    }
  }

  /** Bedenkzeit als Schlüssel + Zahlen („3 + 2"); `null` = keine bekannt, dann steht dort nichts. */
  timeControl(g: SavedGame): TimeControlLabel | null {
    return formatTimeControl(g.timeControl);
  }

  private destroyRef = inject(DestroyRef);
  private analyzeGame = inject(AnalyzeGameService);
  private dialog = inject(MatDialog);
  private actions = inject(GameActionsService);
  private poll?: Subscription;

  private route = inject(ActivatedRoute);

  constructor(
    private service: GamesService,
    private router: Router,
    private snackbar: SnackbarService,
    private translate: TranslateService,
  ) {}

  ngOnInit(): void {
    // Lasche und „Nur meine“ folgen der Adresse: erster Wert = erstes Laden, jeder Wechsel (Klick, Zurück) lädt die Liste
    // neu; ein Wechsel von „Nur meine“ auch die Zahlen der Laschen (sie gelten für dieselbe Menge).
    let first = true;
    this.route.queryParamMap.pipe(
      map(p => ({ kind: parseGameKind(p.get('kind')), mine: parseMine(p.get('mine')) })),
      distinctUntilChanged((a, b) => a.kind === b.kind && a.mine === b.mine),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe(({ kind, mine }) => {
      const mineChanged = first || mine !== this.mine();
      first = false;
      this.kind.set(kind);
      this.mine.set(mine);
      rememberGamesListView(kind, mine);
      this.reloadList();
      if (mineChanged) this.refreshCounts();
    });
    this.search$.pipe(
      debounceTime(SEARCH_DEBOUNCE_MS),
      distinctUntilChanged(),
      tap(q => { this.activeQuery = q; this.poll?.unsubscribe(); }),
      // Innen gefangen: ein Fehlschlag darf die Suche nicht für den Rest des Seitenbesuchs beenden.
      switchMap(() => this.fetchList().pipe(catchError(() => { this.searchFailed = true; return of(null); }))),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe(list => { if (list) this.applyList(list); });
    this.analyzeGame.status().pipe(takeUntilDestroyed(this.destroyRef)).subscribe(u => this.uploadStatus = u);
  }

  /** Knopf, Prozent oder nichts: eine gescheiterte Analyse zählt wie keine — der Knopf lädt zum Neuversuch. */
  analysisState(g: SavedGame): AnalysisState {
    const s = g.analysis?.status;
    if (s === 'pending' || s === 'running') return 'running';
    if (s === 'done') return 'done';
    return 'none';
  }

  /** Rechnen lassen → läuft → Fehler nachspielen → nachgespielt. Ohne freie Engine und ohne bekannte eigene Seite kein Knopf. */
  nextStep(g: SavedGame): NextStep {
    const state = this.analysisState(g);
    if (state === 'running') return 'running';
    if (state === 'none') return this.uploadStatus?.engineAvailable === false ? null : 'analyze';
    if (g.mistakes) return g.mistakes.open > 0 ? 'mistakes' : 'replayed';
    return g.mySide ? 'mistakes' : null;
  }

  /** „9 von 11 gefunden · 2 offen“; vor dem ersten Mal nur, was der Knopf tut. */
  mistakesTip(g: SavedGame): string {
    const m = g.mistakes;
    return m ? this.translate.instant('games.mistakes.progressShort', { solved: m.solved, total: m.total, open: m.open })
      : this.translate.instant('games.mistakes.title');
  }

  /** Woher die Partie kommt: Turnier, sonst Plattform/Liga und Modus. */
  placeOf(g: SavedGame): string {
    return g.event || [g.classifier1 || this.sourceLabel(g.source), g.classifier2].filter(Boolean).join(' · ');
  }

  /** Zweite Zeile unter der Herkunft: Liga und Jahrgang, soweit das Turnier sie nicht schon nennt, und die eigenen Tags. */
  labelsOf(g: SavedGame): string {
    return [...(g.event ? [g.classifier1, g.classifier2].filter(c => c && !g.event!.includes(c) && !g.event!.includes(c.replace('/', '/20'))) : []), ...(g.tags ?? []).map(t => '#' + t)].filter(Boolean).join(' · ');
  }

  /** Genauigkeit beider Seiten: „81 · 76 %“. */
  accuracy(g: SavedGame): string {
    const w = g.analysis?.accuracyWhite, b = g.analysis?.accuracyBlack;
    return b == null ? `${this.pct(w)} · –` : `${w == null ? '–' : Math.round(w)} · ${this.pct(b)}`;
  }

  progressPercent(g: SavedGame): number {
    const a = g.analysis;
    return a && a.total > 0 ? Math.round(100 * a.analyzed / a.total) : 0;
  }

  progressTip(g: SavedGame): string {
    return this.translate.instant('games.analyzing', {
      pct: this.progressPercent(g), analyzed: g.analysis?.analyzed ?? 0, total: g.analysis?.total ?? 0,
    });
  }

  /** „87%“ (en) / „87 %“ (de) oder „—“, wenn die Seite keinen bewertbaren Zug hatte. */
  pct(value: number | null | undefined): string {
    return value == null ? '–' : formatPct(Math.round(value), this.translate.currentLang() || null);
  }

  /** Die Partie rechnen lassen — siehe {@link AnalyzeGameService}. Ohne Rückfrage: ob man Bewertungen sieht, entscheidet
   *  die Partieseite. Das PGN hat der Server; er rechnet auch nur, wenn es noch keine brauchbare Analyse gibt. Danach holt
   *  die Liste den Stand: der Knopf wird zum Fortschritt, man bleibt hier. */
  analyze(g: SavedGame): void {
    if (this.analyzingId !== null) return;
    this.analyzingId = g.id;
    this.analyzeGame.submit(this.service.analyzeUrl(g.id), this.uploadStatus)
      .subscribe(started => { this.analyzingId = null; if (started) this.refresh(); });
  }

  /** Stand aller Partien neu holen — und weiter nachfragen, solange irgendwo gerechnet wird. */
  private refresh(): void {
    this.fetchList().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: list => this.applyList(list),
      error: () => this.schedulePoll(),
    });
  }

  /** Alle zehn Sekunden, SOLANGE eine Analyse läuft — sonst ruht die Liste (kein Dauer-Poll für nichts). */
  private schedulePoll(): void {
    this.poll?.unsubscribe();
    if (!this.games.some(g => this.analysisState(g) === 'running')) return;
    this.poll = timer(ANALYSIS_POLL_MS).pipe(
      switchMap(() => this.fetchList()),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe({
      next: list => this.applyList(list),
      error: () => this.schedulePoll(),
    });
  }

  sourceIcon(source: string): string {
    return gameSourceIcon(source);
  }

  sourceLabel(source: string): string {
    return gameSourceLabel(source, this.translate);
  }

  /** „PGN hochladen": Datei oder eingefügt; danach die Liste neu. Genau EINE neue Partie → gleich öffnen. */
  uploadPgn(): void {
    const ref = this.dialog.open(PgnImportDialogComponent, { width: '608px', maxWidth: '94vw' });
    const dialog = ref.componentInstance;   // nach dem Schließen ist die Referenz leer
    ref.afterClosed()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((closed: PgnImportResult | undefined) => {
        const r = closed ?? dialog?.outcome();   // Escape / Klick daneben liefert nichts, übernommen ist es trotzdem
        if (!r) return;
        this.snackbar.info(this.translate.instant('games.pgnUpload.summary',
          { imported: r.imported, duplicates: r.duplicates, failed: r.failed.length }));
        if (r.imported === 1 && r.ids.length === 1 && !r.failed.length) {
          this.router.navigate(['/games', r.ids[0]]);
          return;
        }
        this.fetchList().pipe(takeUntilDestroyed(this.destroyRef)).subscribe(list => this.applyList(list));
        this.refreshCounts();
      });
  }

  /** ⋮-Aktionen: eine Fassung mit der Partieseite (V33, `GameActionsService`); die Liste lädt das PGN je Aktion nach. */
  /** „Roast my game" (0.535.0). */
  roast(g: SavedGame): void {
    this.actions.roast(g.id, g.shareToken ?? null, () => this.analyze(g));
  }

  /** Das Formular-Foto einer eingelesenen Partie anzeigen (Dialog) oder herunterladen. */
  photo(g: SavedGame, download: boolean): void {
    this.actions.photo(g.id, download);
  }

  /** PGN nachladen und in der Analyse-Seite öffnen (Übergabe via Router-State). */
  openInAnalysis(g: SavedGame): void {
    this.actions.openInAnalysisOf(g.id, '/games');
  }

  /** Eindeutigen Teilen-Link in die Zwischenablage kopieren. */
  share(g: SavedGame): void {
    this.actions.copyShareLink(g.shareToken);
  }

  /** Teilen-Link widerrufen (A2-006): die Zeile bekommt das neue Token, „Link kopieren" gibt danach diesen heraus. */
  revokeShare(g: SavedGame): void {
    this.actions.revokeShareLink(g.id).subscribe(token => { g.shareToken = token; });
  }

  /** PGN nachladen und in die Zwischenablage (wie „PGN kopieren“ auf der Partieseite). */
  copyPgn(g: SavedGame): void {
    this.actions.copyPgnOf(g.id);
  }

  downloadAnalysisPgn(g: SavedGame): void { this.actions.downloadAnalysisPgnOf(g.id); }

  /** PGN nachladen und als Datei „Weiß Schwarz_Datum.pgn“ speichern (wie auf der Partieseite). */
  downloadPgn(g: SavedGame): void {
    this.actions.downloadPgnOf(g.id);
  }

  /** Löschen mit Rückfrage; danach fällt die Zeile aus der Liste. */
  remove(g: SavedGame): void {
    this.actions.deleteGame(g.id).subscribe(() => {
      this.games = this.games.filter(x => x.id !== g.id);
      this.unsearched = this.unsearched.filter(x => x.id !== g.id);
      this.refreshCounts();
    });
  }
}
