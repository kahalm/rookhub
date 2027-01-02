import { Component, OnInit, ChangeDetectionStrategy, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatButtonModule } from '@angular/material/button';
import { GoldIconComponent } from '../../shared/gold-icon/gold-icon.component';
import { MatIconModule } from '@angular/material/icon';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatDialogModule, MatDialog } from '@angular/material/dialog';
import { MatTabsModule } from '@angular/material/tabs';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { SnackbarService } from '../../core/snackbar.service';
import { ConfirmService } from '../../shared/confirm-dialog/confirm-dialog.component';
import { LoadingSpinnerComponent } from '../../shared/loading-spinner/loading-spinner.component';
import { CreateRepertoireDialogComponent } from './create-repertoire-dialog.component';
import { ShareRepertoireDialogComponent, ShareRepertoireDialogData } from './share-repertoire-dialog.component';
import { mergeChapterColorsFromServer, storeRepertoireColor } from '../../shared/repertoire/repertoire-color.util';
import { EMPTY, Subscription, forkJoin, of, catchError, map, takeUntil } from 'rxjs';
import { Repertoire } from '../../core/models';
import { RepertoireService } from '../../core/repertoire.service';
import { RepertoireKind, REPERTOIRE_KIND_LABELS, toRepertoireKind } from '../../core/repertoire.types';
import { ReprocessBannerComponent } from '../../shared/reprocess-banner/reprocess-banner.component';
import { StaleBadgeComponent } from '../../shared/reprocess-banner/stale-badge.component';
import { packPositions } from './repertoire-position-book';
import { RepertoireTrainingService } from './repertoire-training.service';
import { saveRepertoireOffline, hasRepertoireOffline, removeRepertoireOffline, cachedRepertoires, tidyRepertoireOffline } from './repertoire-offline.util';
import { isOfflineMode, setOfflineMode } from '../../core/offline-mode';
import { downloadBlob } from '../../shared/download.util';
import { repertoireDownloadPgn } from '../../shared/pgn-export.util';
import { LastDayPipe } from '../../shared/format/last-day';
import { CountPipe } from '../../shared/format/count';
import { HelpHintComponent } from '../../shared/help-hint/help-hint.component';
import { IconLabelDirective } from '../../shared/icon-label/icon-label.directive';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatSelectModule } from '@angular/material/select';
import { RepertoireSort, RepertoireTableViewService, RepertoireType, RepertoireUse, SORTS, TYPES, USES, hasUse, nextSort, sortRepertoires, startsDesc, typeOf } from './repertoire-table';
import { openTrainOrderDialog } from './train-order-dialog.component';
import { writesColor } from './merged-tree/merged-tree.util';
import { TreeScope, askTreeScope } from '../../shared/tree-scope-dialog/tree-scope-dialog.component';

@Component({
  changeDetection: ChangeDetectionStrategy.Default,
  selector: 'app-repertoire-list',
  standalone: true,
  providers: [RepertoireTableViewService],
  imports: [MatCheckboxModule, MatSelectModule, GoldIconComponent, IconLabelDirective, CommonModule, FormsModule, RouterModule, MatButtonModule, MatIconModule, MatFormFieldModule, MatInputModule, MatDialogModule, MatMenuModule, MatTabsModule, LastDayPipe, MatTooltipModule, CountPipe, MatSlideToggleModule, TranslatePipe, LoadingSpinnerComponent, ReprocessBannerComponent, StaleBadgeComponent, HelpHintComponent],
  template: `
    <div class="repertoire-container">
      <!-- UI-Sweep 2026-10-11 (d2-rk-rep-list-lead): der RepCheck-Tipp liegt hinter dem ⓘ
           am Seitentitel — über der Liste steht
           höchstens das Aufbereitungs-Banner. Am Handy kurze Knopfbeschriftung, damit die Titelzeile hält. -->
      <!-- Kopf nach DESIGN 5.3 „Listen-Seiten“: Titel ⓘ | Gesamtbaum, Neu, ⋮; Reiter, Suche und Zeilen darunter. -->
      <div class="header overview-head">
        <div class="title-row">
          <h1 class="title-with-info">{{ 'repertoire.list.title' | translate }}
            @if (!loading) { <ng-container [ngTemplateOutlet]="infoToggle" /> }
          </h1>
        </div>
        <div class="header-actions" [class.two-actions]="loading || repertoires.length > 0">
          @if (!loading && !offlineList && repertoires.length > 0) {
            <a mat-stroked-button class="merged-tree-link" [routerLink]="['/repertoires/tree']"
               >
              <mat-icon>account_tree</mat-icon>{{ 'repertoire.mergedTree.title' | translate }}
            </a>
          }
          <!-- Offline-Liste: nur, was ohne Server geht (DESIGN 8.1). -->
          @if (!offlineList) {
            <button mat-flat-button color="primary" class="new-btn" (click)="openCreateDialog()"
                    [attr.aria-label]="'repertoire.list.new' | translate" [attr.title]="'repertoire.list.new' | translate">
              <mat-icon>add</mat-icon>
              <span class="new-long">{{ 'repertoire.list.new' | translate }}</span>
              <span class="new-short overview-short">{{ 'repertoire.list.newShort' | translate }}</span>
            </button>
          }
          @if (!loading && !offlineList && repertoires.length > 0) {
            <button mat-icon-button class="head-more" [matMenuTriggerFor]="headMenu" [appIconLabel]="'common.moreActions' | translate">
              <mat-icon>more_vert</mat-icon>
            </button>
            <mat-menu #headMenu="matMenu">
              <a mat-menu-item class="phone-only" [routerLink]="['/repertoires/tree']">
                <mat-icon>account_tree</mat-icon><span>{{ 'repertoire.mergedTree.title' | translate }}</span>
              </a>
              <a mat-menu-item class="game-check-link" [routerLink]="['/repertoires/check']">
                <mat-icon>fact_check</mat-icon><span>{{ 'repertoire.gameCheck.title' | translate }}</span>
              </a>
              <a mat-menu-item class="holes-link" [routerLink]="['/repertoires/holes']">
                <mat-icon>travel_explore</mat-icon><span>{{ 'repertoire.detail.modeHoles' | translate }}</span>
              </a>
            </mat-menu>
          }
        </div>
      </div>
      @if (!loading && infoOpen) { <ng-container [ngTemplateOutlet]="infoPanel" /> }

      <ng-template #infoToggle>
        <button type="button" class="info-toggle" (click)="infoOpen = !infoOpen" [attr.aria-expanded]="infoOpen"
                [attr.aria-label]="'repertoire.list.infoLabel' | translate">
          <mat-icon>info_outline</mat-icon>
        </button>
      </ng-template>
      <ng-template #infoPanel>
        <div class="info-panel">
          <p>{{ 'repertoire.list.extHint' | translate }}
            <a routerLink="/help" fragment="extension">{{ 'repertoire.list.extHintLink' | translate }}</a></p>
        </div>
      </ng-template>

      @if (!offlineList) { <app-reprocess-banner section="repertoires" (done)="loadRepertoires()" /> }

      <!-- Schalter für schlechtes Netz (8.1): erst sichtbar, wenn es eine Kopie gibt. Auch beim Laden, dann hilft er am meisten. -->
      @if (offlineMode || hasCopies) {
        <mat-slide-toggle class="offline-mode" [checked]="offlineMode" (change)="switchOfflineMode($event.checked)">
          {{ 'repertoire.offline.mode' | translate }}
        </mat-slide-toggle>
      }
      @if (offlineList) {
        <div class="offline-banner">
          <mat-icon>cloud_off</mat-icon>
          <span>{{ (offlineMode ? 'repertoire.offline.listMode' : 'repertoire.offline.listFallback') | translate }}</span>
        </div>
      }

      @if (!loading && hasBothColors) {
        <nav mat-tab-nav-bar [mat-stretch-tabs]="false" class="color-filter row-tabs" [tabPanel]="list" [attr.aria-label]="'repertoire.list.colorFilter' | translate">
          @for (c of colors; track c) {
            <button mat-tab-link type="button" class="color-tab" [active]="colorFilter === c" (click)="colorFilter = c">{{ colorLabel[c] | translate }}&nbsp;<span class="tab-count">{{ countOf(c) | count }}</span></button>
          }
        </nav>
      }
      @if (!loading && repertoires.length > 0) {
        <div class="row-bar">
        <mat-form-field appearance="outline" class="list-search" subscriptSizing="dynamic">
          <mat-icon matPrefix>search</mat-icon>
          <input matInput [(ngModel)]="search" [placeholder]="'repertoire.list.searchPlaceholder' | translate"
                 [attr.aria-label]="'common.search' | translate">
          @if (search) {
            <button matSuffix mat-icon-button (click)="search = ''" [attr.aria-label]="'common.clear' | translate">
              <mat-icon>close</mat-icon>
            </button>
          }
        </mat-form-field>
        <button type="button" mat-stroked-button class="filters-toggle" [attr.aria-expanded]="filtersOpen" aria-controls="repertoire-filters" (click)="filtersOpen = !filtersOpen">
          <mat-icon>filter_list</mat-icon>{{ 'games.filtersToggle' | translate }}
        </button>
        @for (t of view.without; track t) {
          @if (typeCount(t)) {
            @let label = 'repertoire.list.without' | translate: { type: typeLabel[t] | translate };
            <button type="button" class="filter-chip" (click)="toggleType(t, true)" [attr.aria-label]="'games.filterRemove' | translate: { value: label }">{{ label }} <span aria-hidden="true">✕</span></button>
          }
        }
        @if (view.use !== 'all') {
          @let label = useLabel[view.use] | translate;
          <button type="button" class="filter-chip" (click)="setUse('all')" [attr.aria-label]="'games.filterRemove' | translate: { value: label }">{{ label }} <span aria-hidden="true">✕</span></button>
        }
        <!-- Mit Platz offen in der Zeile, sonst hinter „Filter“ (Breiten im CSS). -->
        <div class="list-filters" [class.open]="filtersOpen" id="repertoire-filters">
          <div class="type-filter" role="group" [attr.aria-label]="'repertoire.list.colType' | translate">
            @for (t of types; track t) {
              @if (typeCount(t); as n) {
                <mat-checkbox [checked]="!view.without.includes(t)" (change)="toggleType(t, $event.checked)">{{ typeLabel[t] | translate }} ({{ n | count }})</mat-checkbox>
              }
            }
          </div>
          <mat-form-field appearance="outline" subscriptSizing="dynamic" class="use-filter">
            <mat-label>{{ 'repertoire.list.colUse' | translate }}</mat-label>
            <mat-select [value]="view.use" (valueChange)="setUse($event)">
              @for (u of uses; track u) { <mat-option [value]="u">{{ useLabel[u] | translate }}</mat-option> }
            </mat-select>
          </mat-form-field>
          <!-- Am Handy gibt es keinen Spaltenkopf zum Anklicken. -->
          <mat-form-field appearance="outline" subscriptSizing="dynamic" class="sort-filter phone-only">
            <mat-label>{{ 'repertoire.list.sortBy' | translate }}</mat-label>
            <mat-select [value]="view.sort" (valueChange)="sortFrom($event)">
              @for (c of sorts; track c) { <mat-option [value]="c">{{ sortLabel[c] | translate }}</mat-option> }
            </mat-select>
          </mat-form-field>
        </div>
        @if (hiddenCount) {
          <button mat-button type="button" class="hidden-toggle" [attr.aria-pressed]="showHidden" (click)="showHidden = !showHidden">
            <mat-icon>{{ showHidden ? 'visibility' : 'visibility_off' }}</mat-icon>{{ 'repertoire.list.hiddenCount' | translate: { count: hiddenCount } }}
          </button>
        }
        </div>
      }

      <mat-tab-nav-panel #list>
      @if (loading) {
        <app-loading-spinner />
      } @else {
        @let rows = filteredRepertoires;
        @if (rows.length > 0) {
          <div class="repertoire-rows" role="table" [attr.aria-label]="'repertoire.list.title' | translate">
            <div class="row-item row-head rep-row" role="row">
              @for (c of columns; track c.sort) {
                <span role="columnheader" [class]="c.cls" [attr.aria-sort]="view.sort !== c.sort ? 'none' : view.desc ? 'descending' : 'ascending'">
                  <button type="button" class="sort-btn" [class.active]="view.sort === c.sort" (click)="sortBy(c.sort)">{{ sortLabel[c.sort] | translate }}<mat-icon aria-hidden="true">{{ view.sort !== c.sort ? 'unfold_more' : view.desc ? 'arrow_downward' : 'arrow_upward' }}</mat-icon></button>
                </span>
                @if (c.sort === 'color') { <span role="columnheader" class="use-col">{{ 'repertoire.list.colUse' | translate }}</span> }
              }
              @if (!offlineList) { <span role="columnheader"><span class="cdk-visually-hidden">{{ 'common.moreActions' | translate }}</span></span> }
            </div>
            @for (rep of rows; track rep.id) {
              <ng-container *ngTemplateOutlet="repCard; context: { $implicit: rep }"></ng-container>
            }
          </div>
        } @else {
          <div class="empty-state">
            <app-gold-icon [name]="search || repertoires.length ? 'search-empty' : 'repertoire'" />
            <p>{{ (search ? 'repertoire.list.noMatch' : repertoires.length ? 'repertoire.list.noFiltered' : 'repertoire.list.empty') | translate:{ query: search } }}</p>
          </div>
        }
      }
      </mat-tab-nav-panel>
    </div>

    <ng-template #repCard let-rep>
      <!-- Ganze Zeile klickbar (DESIGN 5.2): die Fläche gehört dem Namen; Üben, ⋮ und die Marken mit Tooltip bleiben eigene Ziele. -->
      <div class="rep-card rep-row row-item rh-tile" role="row" [class.is-hidden]="isHidden(rep)">
        <div class="row-main" role="cell">
          <div class="row-headline">
            <a class="rep-open rep-name row-title rh-tile-target" [routerLink]="['/repertoires', rep.id]" [title]="rep.name">{{ rep.name }}</a>
            @if (rep.needsReimport) {
              <!-- Showstopper am Repertoire statt als anonyme Zahl im Banner, derselbe Baustein wie an der Kurs-Karte (DESIGN 8). -->
              <app-stale-badge section="repertoires" />
            }
          </div>
          <span class="row-meta phone-only">
            @if (typeOf(rep) !== 'own') { {{ typeLabel[typeOf(rep)] | translate }} · }
            @if (colorLabelOf(rep); as c) { {{ c | translate }} · }
            @if (!offlineList) { {{ rep.lastTrainedAt ? (rep.lastTrainedAt | lastDay) : ('repertoire.list.neverTrained' | translate) }} · }
            {{ (rep.fileCount === 1 ? 'repertoire.list.fileCountOne' : 'repertoire.list.fileCount') | translate: { count: rep.fileCount } }}
          </span>
          @let about = aboutOf(rep);
          @if (about) { <span class="row-meta rep-desc" [title]="about">{{ about }}</span> }
        </div>
        <span class="wide-only type-col" role="cell" [attr.title]="rep.isShared ? ('repertoire.list.sectionSharedWithMeHint' | translate) : null">{{ typeLabel[typeOf(rep)] | translate }}</span>
        <span class="wide-only color-col" role="cell">
          @if (colorLabelOf(rep); as c) { <span class="row-color" [class]="rep.lineColor">{{ c | translate }}</span> }
        </span>
        <span class="row-marks wide-only use-col" role="cell">
          @if (rep.useForReview !== false && !rep.isShared) {
            <mat-icon class="ext-badge review-badge" aria-hidden="false" [attr.aria-label]="'repertoire.list.reviewBadge' | translate"
                      [matTooltip]="'repertoire.list.reviewBadge' | translate">event_repeat</mat-icon>
          }
          @if (rep.useForExtension && !rep.isShared) {
            <mat-icon class="ext-badge" aria-hidden="false" [attr.aria-label]="'repertoire.list.repCheckBadge' | translate"
                      [matTooltip]="'repertoire.list.repCheckBadge' | translate">extension</mat-icon>
          }
          @if (rep.useForPreparation && !rep.isShared) {
            <mat-icon class="ext-badge prep-badge" aria-hidden="false" [attr.aria-label]="'repertoire.list.preparationBadge' | translate"
                      [matTooltip]="'repertoire.list.preparationBadge' | translate">person_search</mat-icon>
          }
          @if (rep.isPublic) {
            <mat-icon class="public-badge" aria-hidden="false" [attr.aria-label]="'repertoire.list.public' | translate"
                      [matTooltip]="'repertoire.list.public' | translate">public</mat-icon>
          }
          @if (rep.ownEditsLocked && !rep.isShared) {
            <mat-icon class="lock-badge" aria-hidden="false" [attr.aria-label]="'repertoire.lock.badge' | translate"
                      [matTooltip]="('repertoire.lock.badge' | translate) + (rep.chessableCourseId ? '. ' + ('repertoire.lock.chessableHint' | translate) : '')">lock</mat-icon>
          }
          @if (!offlineList && isOffline(rep)) {
            <mat-icon class="offline-badge" aria-hidden="false" [attr.aria-label]="'repertoire.list.offlineBadge' | translate"
                      [matTooltip]="'repertoire.list.offlineBadge' | translate">cloud_done</mat-icon>
          }
        </span>
        <span class="row-num wide-only" role="cell">@if (!offlineList) {{{ rep.lastTrainedAt ? (rep.lastTrainedAt | lastDay) : ('repertoire.list.neverTrained' | translate) }}}</span>
        <!-- Aus der Kopie: ansehen und üben, alles andere braucht den Server. -->
        <span class="rep-act" role="cell">
        <a [matButton]="rep.dueCount ? 'tonal' : 'outlined'" class="rep-due row-action" [routerLink]="['/repertoires', rep.id, 'train']"
           [attr.aria-label]="(rep.dueCount ? ('repertoire.list.due' | translate: { count: rep.dueCount | count }) : ('repertoire.lines.sr.addShort' | translate)) + ': ' + rep.name">
          <mat-icon>fitness_center</mat-icon>{{ rep.dueCount ? ('repertoire.list.due' | translate: { count: rep.dueCount | count }) : ('repertoire.lines.sr.addShort' | translate) }}
        </a>
        </span>
        @if (!offlineList) {
          <div class="rep-actions" role="cell">
            <button mat-icon-button [matMenuTriggerFor]="repMenu"
                    [appIconLabel]="'common.moreActions' | translate">
              <mat-icon>more_vert</mat-icon>
            </button>
            <mat-menu #repMenu="matMenu">
              <!-- Trainer-Einstellung je Nutzer und Repertoire (0.996.0) — auch für ein geteiltes fremdes Repertoire. -->
              <button mat-menu-item class="train-order-item" (click)="openTrainOrder(rep)">
                <mat-icon>sort</mat-icon>
                <span>{{ 'repertoire.trainOrder.title' | translate }}</span>
              </button>
              <button mat-menu-item class="offline-toggle" [disabled]="savingOffline === rep.id" (click)="toggleOffline(rep)">
                <mat-icon>{{ isOffline(rep) ? 'cloud_off' : 'cloud_download' }}</mat-icon>
                <span>{{ (isOffline(rep) ? 'repertoire.list.offlineRemoveTooltip' : 'repertoire.list.offlineSaveTooltip') | translate }}</span>
              </button>
              <button mat-menu-item class="hide-item" (click)="toggleHidden(rep)">
                <mat-icon>{{ isHidden(rep) ? 'visibility' : 'visibility_off' }}</mat-icon>
                <span>{{ (isHidden(rep) ? 'repertoire.list.unhide' : 'repertoire.list.hide') | translate }}</span>
              </button>
              @if (!rep.isShared) {
                <button mat-menu-item (click)="openEditDialog(rep)">
                  <mat-icon>edit</mat-icon>
                  <span>{{ 'common.edit' | translate }}</span>
                </button>
                <button mat-menu-item class="lock-item" role="menuitemcheckbox" [attr.aria-checked]="!!rep.ownEditsLocked"
                        (click)="toggleLock(rep)">
                  <mat-icon>{{ rep.ownEditsLocked ? 'check_box' : 'check_box_outline_blank' }}</mat-icon>
                  <span>{{ 'repertoire.lock.toggle' | translate }}</span>
                </button>
                <button mat-menu-item [disabled]="converting === rep.id" (click)="convertToCourse(rep)">
                  <mat-icon>school</mat-icon>
                  <span>{{ 'repertoire.list.convertToCourse' | translate }}</span>
                </button>
              }
              <!-- Zwei Downloads (1.172.0): wie gespeichert (eine Partie je Linie) oder als ein Zugbaum. -->
              <button mat-menu-item class="download-lines" (click)="downloadPgn(rep, 'lines')">
                <mat-icon>download</mat-icon>
                <span>{{ 'common.downloadLines' | translate }}</span>
              </button>
              <button mat-menu-item class="download-tree" (click)="downloadPgn(rep, 'tree')">
                <mat-icon>account_tree</mat-icon>
                <span>{{ 'common.downloadTree' | translate }}</span>
              </button>
              @if (!rep.isShared) {
                <button mat-menu-item (click)="openShareDialog(rep)">
                  <mat-icon>group_add</mat-icon>
                  <span>{{ 'repertoire.share.action' | translate }}</span>
                </button>
                <button mat-menu-item class="delete-item" (click)="deleteRepertoire(rep)">
                  <mat-icon>delete</mat-icon>
                  <span>{{ 'common.delete' | translate }}</span>
                </button>
              }
            </mat-menu>
          </div>
        }
      </div>
    </ng-template>
  `,
  styles: [`
    .repertoire-container { padding: 16px; max-width: min(var(--page-max-width), 96vw); margin: 0 auto; }
    /* UI-Sweep u1 (u1-x-breite-stufe): Breitbild-Stufe ab 2400 px — Kartenraster breiter (DESIGN 4.1). */
    @media (min-width: 2400px) {
      .repertoire-container { max-width: min(var(--page-max-width-wide, 1880px), 96vw); }
    }
    .title-with-info { display: flex; align-items: center; gap: 4px; }
    .new-short { display: none; }
    @media (max-width: 599.98px) {
      .new-long, .merged-tree-link { display: none; }
      .new-short { display: inline; }
      .header-actions .mdc-button { min-width: 48px; }
    }
    @media (max-width: 420px) { .two-actions .new-short { display: none; } }   /* neben ⋮ nur „+“ (DESIGN 5.4) */
    .rep-row { grid-template-columns: minmax(0, 1fr) 92px 144px 152px 124px 136px 48px; }
    /* Schmaler: erst die Verwendung, dann die Art weglassen; beides bleibt im Filter. */
    @media (max-width: 1099.98px) { .rep-row { grid-template-columns: minmax(0, 1fr) 92px 144px 124px 136px 48px; } .use-col { display: none; } }
    @media (max-width: 899.98px) { .rep-row { grid-template-columns: minmax(0, 1fr) 144px 124px 136px 48px; } .type-col { display: none; } }
    .type-col { font-size: .875rem; }
    .row-head .type-col { font-size: inherit; }
    .rep-act { justify-self: end; }
    .rep-row.is-hidden .row-main, .rep-row.is-hidden .wide-only { opacity: .6; }
    .sort-btn { display: inline-flex; align-items: center; gap: 2px; min-height: 34px; padding: 0; border: 0; background: none; color: inherit; font: inherit;
      white-space: nowrap; cursor: pointer; }
    .sort-btn.active { font-weight: 600; color: var(--mat-sys-on-surface); }
    .sort-btn mat-icon { width: 16px; height: 16px; font-size: 16px; }
    .sort-btn:not(.active) mat-icon { opacity: .5; }
    @media (pointer: coarse) { .sort-btn { min-height: 44px; } }
    .filters-toggle { min-height: 44px; }
    .filter-chip { font: inherit; font-size: 0.8rem; color: inherit; cursor: pointer; min-height: 32px; max-width: 100%;
      padding: 2px 10px; overflow-wrap: anywhere; border: 0; border-radius: 16px; background: color-mix(in srgb, currentColor 10%, transparent); }
    .list-filters { display: none; flex-wrap: wrap; align-items: center; gap: 8px 16px; }
    .list-filters.open { display: flex; }
    @media (max-width: 1199.98px) { .list-filters { order: 1; flex: 1 1 100%; } }
    /* Ab hier passt alles neben die Suche: Knopf und Chips braucht es dann nicht. */
    @media (min-width: 1200px) {
      .filters-toggle, .filter-chip { display: none; }
      .list-filters { display: flex; flex-wrap: nowrap; }
      .type-filter { flex-wrap: nowrap; }
      .row-bar .list-search { flex: 1 1 200px; max-width: 340px; }
      .use-filter { flex: 0 1 200px; }
    }
    .type-filter { display: flex; flex-wrap: wrap; gap: 0 12px; }
    .use-filter, .sort-filter { flex: 1 1 180px; min-width: 0; max-width: 260px; }
    @media (max-width: 767.98px) {
      .rep-row { grid-template-columns: minmax(0, 1fr) auto 48px; }
      .merged-tree-link { display: none; }
      .rep-desc { display: none; }
    }
    /* Handy mit UI-Größe ab 150 % (DESIGN 3.7): der Name über die ganze Breite, Knopf und ⋮ darunter. */
    @media (max-width: 299.98px) { .rep-row { grid-template-columns: minmax(0, 1fr) 48px; } .rep-row .row-main { grid-column: 1 / -1; } }
    /* „1.234 fällig“ und ein langer Name: am schmalsten Handy ohne Symbol. */
    @media (max-width: 359.98px) { .rep-due mat-icon { display: none; } }
    /* Niedrige Fenster (Boox 200 % = 480 × 640, DESIGN 4.6): oben 8 px wie bei den Kursen. */
    @media (max-width: 768px) and (max-height: 720px) {
      .repertoire-container { padding-top: 8px; }
    }
    /* Maße wie app-help-hint (22 px, Symbol 18 px, auf Touch 34 px Trefferfläche). */
    .info-toggle { position: relative; display: inline-flex; align-items: center; justify-content: center; width: 22px; height: 22px;
      padding: 0; border: 0; border-radius: 50%; background: none; color: inherit; opacity: 0.6; cursor: pointer;
      font-size: 1rem; font-weight: 400; }
    .info-toggle:hover, .info-toggle:focus-visible, .info-toggle[aria-expanded="true"] { opacity: 1; }
    .info-toggle mat-icon { font-size: 18px; width: 18px; height: 18px; }
    @media (pointer: coarse) { .info-toggle::after { content: ''; position: absolute; inset: -6px; } }
    .info-panel { margin: 0 0 0.75rem; padding: 8px 12px; border-radius: 8px; font-size: 0.88rem; max-width: 75ch;
      background: color-mix(in srgb, currentColor 7%, transparent);
      color: color-mix(in srgb, var(--rh-ink) 80%, transparent); }
    .info-panel p { margin: 0 0 6px; }
    .info-panel p:last-child { margin-bottom: 0; }
    .info-panel a { color: inherit; text-decoration: underline; cursor: pointer; }
    .offline-mode { display: block; margin: 0 0 12px; }
    .offline-banner { display: flex; align-items: center; gap: 8px; margin: 0 0 1rem;
                      padding: 10px 12px; border-radius: 8px; font-size: 0.9rem;
                      background: color-mix(in srgb, currentColor 7%, transparent);
                      color: color-mix(in srgb, var(--rh-ink) 80%, transparent); }
    .offline-banner mat-icon { flex: 0 0 auto; opacity: 0.7; }
    /* Rotes Icon fuer den Loeschen-Eintrag im Aktionen-Menue (wie course-card). */
    .delete-item mat-icon { color: var(--rh-error); }
    .lock-badge { opacity: .7; }
  `]
})
export class RepertoireListComponent implements OnInit {
  repertoires: Repertoire[] = [];
  /** Freitext-Suche (filtert clientseitig nach Name + Beschreibung). */
  search = '';
  loading = true;

  colorFilter: 'all' | 'w' | 'b' = 'all';
  private readonly table = inject(RepertoireTableViewService);
  get view() { return this.table.view(); }
  filtersOpen = false;
  /** Ausgeblendete mit zeigen (nur für diesen Besuch). */
  showHidden = false;

  readonly typeOf = typeOf;
  readonly types = TYPES;
  readonly uses = USES;
  readonly sorts = SORTS;
  readonly typeLabel: Record<RepertoireType, string> = {
    own: 'repertoire.list.type.own', course: 'repertoire.list.type.course', prep: 'repertoire.list.type.prep', shared: 'repertoire.list.type.shared',
  };
  readonly useLabel: Record<RepertoireUse, string> = {
    all: 'repertoire.list.colorAll', review: 'repertoire.dialog.useForReview', repCheck: 'repertoire.dialog.useForRepCheck',
    preparation: 'repertoire.dialog.useForPreparation', none: 'repertoire.list.useNone',
  };
  readonly sortLabel: Record<RepertoireSort, string> = {
    recent: 'repertoire.list.sortRecent', name: 'repertoire.list.colName', type: 'repertoire.list.colType', color: 'repertoire.list.colorFilter',
    trained: 'repertoire.list.colTrained', due: 'repertoire.list.colDue',
  };
  readonly columns: readonly { sort: RepertoireSort; cls: string }[] = [
    { sort: 'name', cls: '' }, { sort: 'type', cls: 'type-col' }, { sort: 'color', cls: '' }, { sort: 'trained', cls: 'row-num' }, { sort: 'due', cls: 'row-num' },
  ];

  /** Sichtbare Zeilen in der gewählten Reihenfolge. Die Suche findet auch Ausgeblendetes, sonst bliebe ein Treffer unsichtbar. */
  get filteredRepertoires(): Repertoire[] {
    const shown = this.matching(this.repertoires, this.hasBothColors ? this.colorFilter : 'all');
    const { sort, desc } = this.view;
    return sortRepertoires(this.showHidden || this.search.trim() ? shown : shown.filter(r => !this.isHidden(r)), sort, desc);
  }

  /** Nach Farbe, Art, Verwendung und Suchtext (Name + Beschreibung); Ausgeblendetes ist noch dabei. */
  private matching(list: readonly Repertoire[], color: 'all' | 'w' | 'b'): Repertoire[] {
    const q = this.search.trim().toLowerCase(), { without, use } = this.view;
    return list.filter(r => this.hasColor(r, color) && !without.includes(typeOf(r)) && hasUse(r, use)
      && (!q || (r.name || '').toLowerCase().includes(q) || (r.description || '').toLowerCase().includes(q)));
  }

  typeCount(type: RepertoireType): number { return this.repertoires.filter(r => typeOf(r) === type).length; }

  toggleType(type: RepertoireType, show: boolean): void {
    this.table.set({ without: show ? this.view.without.filter(t => t !== type) : [...this.view.without, type] });
  }

  setUse(use: RepertoireUse): void { this.table.set({ use }); }
  sortBy(sort: RepertoireSort): void { this.table.set(nextSort(this.view, sort)); }
  sortFrom(sort: RepertoireSort): void { this.table.set({ sort, desc: startsDesc(sort) }); }

  isHidden(r: Repertoire): boolean { return this.view.hidden.includes(r.id); }
  get hiddenCount(): number { return this.repertoires.filter(r => this.isHidden(r)).length; }

  toggleHidden(rep: Repertoire): void {
    const known = this.view.hidden.filter(id => id !== rep.id && this.repertoires.some(r => r.id === id));
    this.table.set({ hidden: this.isHidden(rep) ? known : [...known, rep.id] });
  }

  readonly colors = ['all', 'w', 'b'] as const;
  readonly colorLabel = { all: 'repertoire.list.colorAll', w: 'repertoire.holes.white', b: 'repertoire.holes.black' } as const;

  private hasColor(r: Repertoire, color: 'all' | 'w' | 'b'): boolean { return color === 'all' || r.lineColor === color || r.lineColor === 'both'; }

  /** Zahl am Reiter: so viele Zeilen stehen dort. */
  countOf(color: 'all' | 'w' | 'b'): number {
    return this.matching(this.repertoires, color).filter(r => this.showHidden || this.search.trim() || !this.isHidden(r)).length;
  }

  colorLabelOf(r: Repertoire): string | null {
    return r.lineColor === 'both' ? 'repertoire.list.colorBoth' : r.lineColor ? this.colorLabel[r.lineColor] : null;
  }

  /** Nur dann trennt der Farbfilter etwas. */
  get hasBothColors(): boolean {
    return new Set(this.repertoires.map(r => r.lineColor).filter(Boolean)).size > 1;
  }

  /** id des Repertoires, das gerade in einen Kurs umgewandelt wird (Button-Sperre). */
  converting: number | null = null;
  /** id des Repertoires, das gerade offline gespeichert wird (Button-Sperre). */
  savingOffline: number | null = null;
  /** true = Anzeige aus dem Offline-Cache (nur heruntergeladene): Schalter an oder Server nicht erreichbar. */
  offlineList = false;
  /** Schalter „Offline-Modus“ (je Gerät). */
  offlineMode = isOfflineMode();
  /** Liegt mindestens eine Kopie auf dem Gerät? Einmal gelesen, nicht je Prüflauf. */
  hasCopies = false;
  private listSub?: Subscription;
  /** RepCheck-Tipp aufgeklappt (ⓘ)? */
  infoOpen = false;

  constructor(private repertoireService: RepertoireService, private training: RepertoireTrainingService, private dialog: MatDialog, private snackbar: SnackbarService, private translate: TranslateService, private confirm: ConfirmService) {}

  /** UI-Sweep 2026-10-11 (r2-rg-rep-cards): Art als Enum — die API schickt den NAMEN („None", „Opening", …). */
  kindOf(rep: Repertoire): RepertoireKind {
    return toRepertoireKind(rep.kind);
  }

  /** Unterzeile: Art, von wem geteilt, Beschreibung; leer, wenn es nichts zu sagen gibt. */
  aboutOf(rep: Repertoire): string {
    const kind = this.kindOf(rep);
    return [
      kind === RepertoireKind.None ? '' : this.translate.instant(REPERTOIRE_KIND_LABELS[kind]),
      rep.isShared && rep.sharedByUsername ? this.translate.instant('repertoire.share.sharedBy', { name: rep.sharedByUsername }) : '',
      rep.description,
    ].filter(Boolean).join(' · ');
  }

  ngOnInit(): void {
    // Zurück aus einem Repertoire: den zuletzt geladenen Stand SOFORT zeigen und still nachladen
    // (Stale-while-revalidate) — die Übersicht wartete sonst bei jedem Zurück mit Ladekreis auf /api/repertoires.
    const cached = this.repertoireService.cachedList();
    if (cached) { this.repertoires = cached; this.loading = false; }
    this.table.load();
    this.loadRepertoires();
    void tidyRepertoireOffline();
  }

  /** Lädt die Übersicht. Steht schon eine Liste da (Zwischenstand oder Nachladen nach einer Aktion), bleibt sie
   *  sichtbar, bis die frische Antwort sie ersetzt — der Ladekreis kommt nur beim allerersten Laden. */
  loadRepertoires(loaded?: (list: Repertoire[]) => void): void {
    this.listSub?.unsubscribe();
    const copies = cachedRepertoires();
    this.hasCopies = copies.length > 0;
    if (this.offlineMode) {
      this.repertoires = copies;
      this.offlineList = true;
      this.loading = false;
      return;
    }
    this.loading = this.repertoires.length === 0;
    this.listSub = this.repertoireService.list().subscribe({
      next: (r) => {
        for (const x of r) storeRepertoireColor(x.id, x.color);   // gilt auch offline im Trainer
        this.repertoires = r; this.offlineList = false; this.loading = false; loaded?.(r); },
      error: () => {
        // Offline/Server weg → heruntergeladene Repertoires aus dem Offline-Cache zeigen
        // (nur Trainieren möglich). Ohne Cache bleibt es beim bisherigen Fehlerhinweis.
        const cached = cachedRepertoires();
        if (cached.length > 0) {
          this.repertoires = cached;
          this.offlineList = true;
        } else {
          this.snackbar.info(this.translate.instant('repertoire.list.loadFailed'));
        }
        this.loading = false;
      }
    });
  }

  /** An: sofort nur die gespeicherten, eine laufende Anfrage zählt nicht mehr. Aus: wieder vom Server. */
  switchOfflineMode(on: boolean): void {
    setOfflineMode(on);
    this.offlineMode = on;
    this.loadRepertoires();
  }

  isOffline(rep: Repertoire): boolean {
    return hasRepertoireOffline(rep.id);
  }

  /** Repertoire für unterwegs (ansehen, trainieren) herunterladen (PGN + SR-Zustände + Intervalle) bzw. die
   * Offline-Kopie wieder entfernen. */
  toggleOffline(rep: Repertoire): void {
    if (hasRepertoireOffline(rep.id)) {
      removeRepertoireOffline(rep.id);
      this.hasCopies = cachedRepertoires().length > 0;
      this.snackbar.info(this.translate.instant('repertoire.list.offlineRemoved', { name: rep.name }), { action: 'common.ok', duration: 2000 });
      return;
    }
    this.savingOffline = rep.id;
    forkJoin({
      pgn: this.repertoireService.getPgnText(rep.id),
      states: this.training.getLineStates(rep.id),
      positions: (this.training.getPositionStates?.(rep.id) ?? of(null)).pipe(map(p => p && packPositions(p)), catchError(() => of(null))),
      // Config ist fürs Offline-Fälligkeits-Rechnen nice-to-have — ohne sie greifen die Defaults.
      config: this.training.getConfig(rep.id).pipe(catchError(() => of(null))),
    }).subscribe({
      next: async ({ pgn, states, positions, config }) => {
        if (config) { storeRepertoireColor(rep.id, config.repertoireColor); mergeChapterColorsFromServer(rep.id, config.chapterColors); }
        const ok = await saveRepertoireOffline({ meta: rep, pgn, states, positions, config: config?.effective ?? null, lineOrder: config?.lineOrder ?? null, savedAt: new Date().toISOString() });
        this.savingOffline = null;
        if (ok) this.hasCopies = true;
        const key = ok ? 'repertoire.list.offlineSaved' : 'repertoire.list.offlineFailed';
        this.snackbar.info(this.translate.instant(key, { name: rep.name }), { action: 'common.ok', duration: 2500 });
      },
      error: () => {
        this.savingOffline = null;
        this.snackbar.info(this.translate.instant('repertoire.list.offlineFailed'), { action: 'common.ok', duration: 3000 });
      }
    });
  }

  openCreateDialog(): void {
    const dialogRef = this.dialog.open(CreateRepertoireDialogComponent, { width: '400px', maxWidth: '94vw' });
    dialogRef.afterClosed().subscribe(result => {
      if (result) {
        this.repertoireService.create(result).subscribe({
          next: () => this.loadRepertoires(),
          error: () => this.snackbar.info(this.translate.instant('repertoire.list.createFailed'))
        });
      }
    });
  }

  /** Öffnet den „Repertoire teilen"-Dialog (Freunde auswählen / Freigaben verwalten). */
  /** „Reihenfolge im Training" dieses Repertoires — der geteilte Dialog (auch im Trainer und auf der Detailseite). */
  openTrainOrder(rep: Repertoire): void {
    openTrainOrderDialog(this.dialog, { repertoireId: rep.id, repertoireName: rep.name });
  }

  openShareDialog(rep: Repertoire): void {
    this.dialog.open<ShareRepertoireDialogComponent, ShareRepertoireDialogData>(
      ShareRepertoireDialogComponent, {
        width: '440px', maxWidth: '94vw',
        data: { repertoireId: rep.id, repertoireName: rep.name, ownLinesPrivate: rep.ownLinesPrivate }
      }).componentInstance.ownLinesChanged = on => { rep.ownLinesPrivate = on; };
  }

  openEditDialog(rep: Repertoire): void {
    const dialogRef = this.dialog.open(CreateRepertoireDialogComponent, { width: '400px', maxWidth: '94vw', data: rep });
    // Nur für den Hinweis zur Farbe; ohne Antwort fehlt er.
    // `?.`: Test-Doubles ohne die Methode.
    this.repertoireService.detectedColors?.(rep.id).pipe(takeUntil(dialogRef.afterClosed()), catchError(() => EMPTY))
      .subscribe(d => dialogRef.componentInstance.detected.set(d));
    dialogRef.afterClosed().subscribe(result => {
      if (result) this.saveRepertoire(rep, result);
    });
  }

  toggleLock(rep: Repertoire): void {
    this.saveRepertoire(rep, rep.ownEditsLocked ? { ownEditsLocked: false } : { ownEditsLocked: true, ownLinesAllowed: true });
  }

  private saveRepertoire(before: Repertoire, dto: unknown): void {
    this.repertoireService.update(before.id, dto).subscribe({
      next: () => this.loadRepertoires(list => this.reportSideEffects(before, list.find(r => r.id === before.id))),
      error: () => this.snackbar.info(this.translate.instant('repertoire.list.updateFailed'))
    });
  }

  /** Nach dem Speichern sagen, was sich nebenbei geändert hat: Schreibziel weg (Sperre, oder die Farbe des Repertoires schließt
   *  die andere aus), beim Sperren auch, dass Chessable weiterläuft. */
  private reportSideEffects(before: Repertoire, after: Repertoire | undefined): void {
    if (!after) return;
    const lost = (['w', 'b'] as const).filter(c => writesColor(before.writeTarget, c) && !writesColor(after.writeTarget, c));
    const parts: string[] = [];
    if (after.ownEditsLocked && !before.ownEditsLocked) {
      if (lost.length) parts.push(this.translate.instant('repertoire.lock.lostTarget', { name: after.name }));
      if (after.chessableCourseId) parts.push(this.translate.instant('repertoire.lock.chessableHint'));
    } else if (after.color && after.color !== before.color && lost.some(c => c !== after.color)) {
      parts.push(this.translate.instant(after.color === 'w' ? 'repertoire.dialog.colorLostTargetBlack' : 'repertoire.dialog.colorLostTargetWhite',
        { name: after.name }));
    }
    if (parts.length) this.snackbar.info(parts.join(' '), { action: 'common.ok', duration: 5000 });
  }

  deleteRepertoire({ id, name }: { id: number; name: string }): void {
    this.confirm.ask('repertoire.list.deleteConfirm', { name }).subscribe(ok => {
      if (!ok) return;
      this.repertoireService.remove(id).subscribe({
        next: () => this.loadRepertoires(),
        error: () => this.snackbar.info(this.translate.instant('repertoire.list.deleteFailed'))
      });
    });
  }

  /** Repertoire in einen persönlichen Kurs umwandeln (nur bei Puzzle-PGN im Chessable-Stil). Der Server
   *  verschiebt: das Repertoire wird danach samt Trainingsstand und Freigaben ALLER Nutzer gelöscht —
   *  deshalb vorher die Rückfrage wie beim Löschen. Nur mit eigenen Zügen aus dem Gesamtbaum bleibt es erhalten. */
  convertToCourse(rep: Repertoire): void {
    this.confirm.ask('repertoire.list.convertMoveConfirm', { name: rep.name }, { confirm: this.translate.instant('common.convert') }).subscribe(ok => {
      if (!ok) return;
      this.converting = rep.id;
      this.repertoireService.convertToCourse(rep.id).subscribe({
        next: course => {
          this.converting = null;
          if (course.repertoireKept) {
            this.snackbar.info(this.translate.instant('repertoire.list.convertedToCourseKept', { name: course.displayName }), { action: 'common.ok', duration: 8000 });
            return;
          }
          // Verschieben: das Original-Repertoire wurde serverseitig entfernt → aus der Liste nehmen.
          this.repertoires = this.repertoires.filter(r => r.id !== rep.id);
          this.snackbar.info(this.translate.instant('repertoire.list.convertedToCourse', { name: course.displayName }), { action: 'common.ok', duration: 3000 });
        },
        error: (e) => {
          this.converting = null;
          // 400 hat zwei Ursachen, die der Nutzer klar unterscheiden können muss:
          // code 'repertoire_empty' = noch gar kein PGN drin (dann fehlt der Import, nicht der Puzzle-Marker),
          // sonst = PGN vorhanden, aber kein quiz-barer Inhalt (reines Eröffnungs-PGN).
          const key = e?.status === 400
            ? (e?.error?.code === 'repertoire_empty'
              ? 'repertoire.list.convertToCourseEmpty'
              : 'repertoire.list.convertToCourseNoPuzzles')
            : 'repertoire.list.convertToCourseFailed';
          this.snackbar.info(this.translate.instant(key), { action: 'common.ok', duration: 4000 });
        }
      });
    });
  }

  /** „Als Linien/Als Baum herunterladen“; beim Baum fragt RookHub zuerst: ganzes Repertoire oder je Kapitel (1.175.0). */
  downloadPgn(rep: Repertoire, format: 'lines' | 'tree' = 'lines'): void {
    if (format === 'tree') {
      askTreeScope(this.dialog, 'repertoire').subscribe(scope => { if (scope) this.fetchPgn(rep, 'tree', scope); });
      return;
    }
    this.fetchPgn(rep, 'lines', 'course');
  }

  private fetchPgn(rep: Repertoire, format: 'lines' | 'tree', scope: TreeScope): void {
    // Derselbe Endpunkt beliefert Viewer und Trainer (die brauchen [%alt]) — die internen Marker werden
    // deshalb erst hier, beim Speichern, entfernt. Der Baum kommt fertig zusammengeführt vom Server.
    this.repertoireService.getPgnText(rep.id, format, scope).subscribe({
      next: pgn => {
        const safe = (rep.name || 'repertoire').replace(/[^A-Za-z0-9]+/g, '_');
        const name = format === 'tree' ? (scope === 'chapter' ? `${safe}_chapters_tree.pgn` : `${safe}_tree.pgn`) : `${safe}.pgn`;
        downloadBlob(new Blob([repertoireDownloadPgn(pgn)], { type: 'application/x-chess-pgn' }), name);
      },
      error: () => this.snackbar.info(this.translate.instant('common.downloadFailed'))
    });
  }
}
