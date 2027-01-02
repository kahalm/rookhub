import { Component, OnInit, ChangeDetectionStrategy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterModule } from '@angular/router';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatCardModule } from '@angular/material/card';
import { MatButtonModule } from '@angular/material/button';
import { GoldIconComponent } from '../../shared/gold-icon/gold-icon.component';
import { MatIconModule } from '@angular/material/icon';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatDialogModule, MatDialog } from '@angular/material/dialog';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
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
import { CountPipe } from '../../shared/format/count';
import { HelpHintComponent } from '../../shared/help-hint/help-hint.component';
import { IconLabelDirective } from '../../shared/icon-label/icon-label.directive';
import { openTrainOrderDialog } from './train-order-dialog.component';
import { writesColor } from './merged-tree/merged-tree.util';
import { TreeScope, askTreeScope } from '../../shared/tree-scope-dialog/tree-scope-dialog.component';

export const RECENT_DAYS = 7;
export const RECENT_MAX = 8;

/** Letzte Aktivität eines Repertoires: jüngeres von letztem Training und Anlegen (ms), 0 = unbekannt. */
export function lastActivity(r: Repertoire): number {
  const t = (s: string | null | undefined) => (s ? Date.parse(s) || 0 : 0);
  return Math.max(t(r.lastTrainedAt), t(r.createdAt));
}

/** Repertoires mit Aktivität in den letzten {@link RECENT_DAYS} Tagen, jüngste zuerst, höchstens {@link RECENT_MAX}. */
export function recentRepertoires(list: readonly Repertoire[], now: number): Repertoire[] {
  const since = now - RECENT_DAYS * 24 * 3600 * 1000;
  return list.filter(r => lastActivity(r) >= since)
    .sort((a, b) => lastActivity(b) - lastActivity(a))
    .slice(0, RECENT_MAX);
}

@Component({
  changeDetection: ChangeDetectionStrategy.Default,
  selector: 'app-repertoire-list',
  standalone: true,
  imports: [GoldIconComponent, IconLabelDirective, CommonModule, FormsModule, RouterModule, MatCardModule, MatButtonModule, MatIconModule, MatFormFieldModule, MatInputModule, MatDialogModule, MatMenuModule, MatButtonToggleModule, MatTooltipModule, CountPipe, MatSlideToggleModule, TranslatePipe, LoadingSpinnerComponent, ReprocessBannerComponent, StaleBadgeComponent, HelpHintComponent],
  template: `
    <div class="repertoire-container">
      <!-- UI-Sweep 2026-10-11 (d2-rk-rep-list-lead): der RepCheck-Tipp liegt hinter dem ⓘ
           am Seitentitel — über der Liste steht
           höchstens das Aufbereitungs-Banner. Am Handy kurze Knopfbeschriftung, damit die Titelzeile hält. -->
      <!-- d12-rk-repertoires-kopf-suche-eigene-zeile (DESIGN 8.1): Kopf wie /courses — Titel ⓘ | Suche | Knopf, ab
           1 024 px in einer Zeile, darunter die Suche in voller Breite; danach Banner, dann Liste (src/_overview.scss). -->
      <div class="header overview-head">
        <div class="title-row">
          <h1 class="title-with-info">{{ 'repertoire.list.title' | translate }}
            @if (!loading) { <ng-container [ngTemplateOutlet]="infoToggle" /> }
          </h1>
        </div>
        @if (!loading && repertoires.length > 0) {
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
        }
        <div class="header-actions" [class.two-actions]="loading || repertoires.length > 0">
          @if (!loading && !offlineList && repertoires.length > 0) {
            <!-- Am Handy nur das Symbol, damit Titel und beide Knöpfe in einer Zeile bleiben (DESIGN 5.4). -->
            <a mat-stroked-button class="merged-tree-link" [routerLink]="['/repertoires/tree']"
               [attr.aria-label]="'repertoire.mergedTree.title' | translate" [attr.title]="'repertoire.mergedTree.title' | translate">
              <mat-icon>account_tree</mat-icon><span class="new-long">{{ 'repertoire.mergedTree.title' | translate }}</span>
            </a>
            <a mat-stroked-button class="game-check-link" [routerLink]="['/repertoires/check']"
               [attr.aria-label]="'repertoire.gameCheck.title' | translate" [attr.title]="'repertoire.gameCheck.title' | translate">
              <mat-icon>fact_check</mat-icon><span class="new-long">{{ 'repertoire.gameCheck.title' | translate }}</span>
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
        <mat-button-toggle-group class="color-filter" hideSingleSelectionIndicator [value]="colorFilter" (change)="colorFilter = $event.value"
                                 [attr.aria-label]="'repertoire.list.colorFilter' | translate">
          <mat-button-toggle value="all">{{ 'repertoire.list.colorAll' | translate }}</mat-button-toggle>
          <mat-button-toggle value="w">{{ 'repertoire.holes.white' | translate }}</mat-button-toggle>
          <mat-button-toggle value="b">{{ 'repertoire.holes.black' | translate }}</mat-button-toggle>
        </mat-button-toggle-group>
      }

      @if (loading) {
        <app-loading-spinner />
      } @else {
        @if (recentRepertoires.length > 0) {
          <!-- Ganz oben (Wunsch 2026-11-07): was in den letzten 7 Tagen trainiert oder angelegt wurde, jüngstes zuerst.
               Die Karten stehen zusätzlich in ihrem eigentlichen Bereich weiter unten. -->
          <section class="repertoire-section recent-section">
            <div class="overview-section-head">
              <mat-icon class="section-icon">history</mat-icon>
              <h2>{{ 'repertoire.list.sectionRecent' | translate }}</h2>
              <app-help-hint icon="info_outline" [text]="'repertoire.list.sectionRecentHint' | translate" />
            </div>
            <div class="repertoire-grid overview-grid">
              @for (rep of recentRepertoires; track rep.id) {
                <ng-container *ngTemplateOutlet="repCard; context: { $implicit: rep }"></ng-container>
              }
            </div>
          </section>
        }
        @if (reviewRepertoires.length > 0) {
          <section class="repertoire-section review-section">
            <div class="overview-section-head">
              <mat-icon class="section-icon">fitness_center</mat-icon>
              <h2>{{ 'repertoire.list.sectionReview' | translate }}</h2>
              <app-help-hint icon="info_outline" [text]="'repertoire.list.sectionReviewHint' | translate" />
            </div>
            <div class="repertoire-grid overview-grid">
              @for (rep of reviewRepertoires; track rep.id) {
                <ng-container *ngTemplateOutlet="repCard; context: { $implicit: rep }"></ng-container>
              }
            </div>
          </section>
        }

        @if (alternativeRepertoires.length > 0) {
          <section class="repertoire-section alternatives-section">
            <div class="overview-section-head">
              <mat-icon class="section-icon">alt_route</mat-icon>
              <h2>{{ 'repertoire.list.sectionAlternatives' | translate }}</h2>
              <app-help-hint icon="info_outline" [text]="'repertoire.list.sectionAlternativesHint' | translate" />
            </div>
            <div class="repertoire-grid overview-grid">
              @for (rep of alternativeRepertoires; track rep.id) {
                <ng-container *ngTemplateOutlet="repCard; context: { $implicit: rep }"></ng-container>
              }
            </div>
          </section>
        }

        @if (sharedRepertoires.length > 0) {
          <section class="repertoire-section">
            <div class="overview-section-head">
              <mat-icon class="section-icon">group</mat-icon>
              <h2>{{ 'repertoire.list.sectionSharedWithMe' | translate }}</h2>
              <app-help-hint icon="info_outline" [text]="'repertoire.list.sectionSharedWithMeHint' | translate" />
            </div>
            <div class="repertoire-grid overview-grid">
              @for (rep of sharedRepertoires; track rep.id) {
                <ng-container *ngTemplateOutlet="repCard; context: { $implicit: rep }"></ng-container>
              }
            </div>
          </section>
        }

        <!-- Ganz unten und zu: hier liegt, was gerade zu nichts dient. Suche und Farbfilter klappen auf, sonst bliebe ein Treffer unsichtbar. -->
        @if (archivedRepertoires.length > 0) {
          <section class="repertoire-section archive-section">
            <div class="overview-section-head">
              <h2><button type="button" class="archive-toggle" [attr.aria-expanded]="archiveShown" [disabled]="filtering" (click)="archiveOpen = !archiveOpen">
                <mat-icon>{{ archiveShown ? 'expand_more' : 'chevron_right' }}</mat-icon>{{ 'repertoire.list.sectionArchive' | translate }} ({{ archivedRepertoires.length }})
              </button></h2>
              <app-help-hint icon="info_outline" [text]="'repertoire.list.sectionArchiveHint' | translate" />
            </div>
            @if (archiveShown) {
              <div class="repertoire-grid overview-grid">
                @for (rep of archivedRepertoires; track rep.id) {
                  <ng-container *ngTemplateOutlet="repCard; context: { $implicit: rep }"></ng-container>
                }
              </div>
            }
          </section>
        }

        @if (filteredRepertoires.length === 0) {
          <div class="empty-state">
            <app-gold-icon [name]="search || repertoires.length ? 'search-empty' : 'repertoire'" />
            <p>{{ (search ? 'repertoire.list.noMatch' : repertoires.length ? 'repertoire.list.noColor' : 'repertoire.list.empty') | translate:{ query: search } }}</p>
          </div>
        }
      }
    </div>

    <ng-template #repCard let-rep>
      <!-- UI-Sweep 2026-10-11 (r2-rg-rep-cards): Titel einzeilig mit Ellipse, die Art als kleine Marke in der
           Unterzeile (bei „keine" gar nicht) und die Aktionszeile unten bündig — sonst sprang „Öffnen" je Karte. -->
      <!-- Ganze Karte klickbar (DESIGN 5.2): die Fläche gehört „Öffnen"; „Trainieren" (nur offline), Offline-Schalter, ⋮ und
           die Marken mit Tooltip bleiben eigene Ziele. -->
      <mat-card class="rep-card rh-tile">
        <mat-card-header>
          <mat-card-title class="rep-title overview-card-title">
            <span class="rep-name" [title]="rep.name">{{ rep.name }}</span>
            @if (rep.useForExtension && !rep.isShared) {
              <mat-icon class="ext-badge" aria-hidden="false" [attr.aria-label]="'repertoire.list.repCheckBadge' | translate"
                        [matTooltip]="'repertoire.list.repCheckBadge' | translate">extension</mat-icon>
            }
            @if (rep.useForPreparation && !rep.isShared) {
              <mat-icon class="ext-badge prep-badge" aria-hidden="false" [attr.aria-label]="'repertoire.list.preparationBadge' | translate"
                        [matTooltip]="'repertoire.list.preparationBadge' | translate">person_search</mat-icon>
            }
            @if (rep.needsReimport) {
              <!-- Showstopper am REPERTOIRE statt als anonyme Zahl im Banner — derselbe Baustein wie an der Kurs-Karte
                   (DESIGN 8, „Gleichartige Übersichten“). -->
              <app-stale-badge section="repertoires" />
            }
            @if (rep.ownEditsLocked && !rep.isShared) {
              <mat-icon class="lock-badge" aria-hidden="false" [attr.aria-label]="'repertoire.lock.badge' | translate"
                        [matTooltip]="('repertoire.lock.badge' | translate) + (rep.chessableCourseId ? '. ' + ('repertoire.lock.chessableHint' | translate) : '')">lock</mat-icon>
            }
          </mat-card-title>
          <mat-card-subtitle class="overview-card-meta">
            @let kind = kindOf(rep);
            @if (kind !== Kind.None) {
              <span class="kind-chip overview-card-chip">{{ kindLabel(kind) | translate }}</span>
            }
            @if (rep.lineColor === 'w' || rep.lineColor === 'b') {
              {{ (rep.lineColor === 'w' ? 'repertoire.holes.white' : 'repertoire.holes.black') | translate }} ·
            }
            {{ (rep.fileCount === 1 ? 'repertoire.list.fileCountOne' : 'repertoire.list.fileCount') | translate: { count: rep.fileCount } }} · {{ (rep.isPublic ? 'repertoire.list.public' : 'repertoire.list.private') | translate }}
            @if (rep.isShared && rep.sharedByUsername) {
              · <mat-icon class="shared-badge-icon">group</mat-icon>{{ 'repertoire.share.sharedBy' | translate:{ name: rep.sharedByUsername } }}
            }
          </mat-card-subtitle>
        </mat-card-header>
        <!-- b1-rk-keine-beschreibung: ohne Beschreibung keine Füllzeile „Keine Beschreibung“. -->
        @if (rep.description) {
          <mat-card-content>
            <p class="rep-desc overview-card-meta" [title]="rep.description">{{ rep.description }}</p>
          </mat-card-content>
        }
        <mat-card-actions class="rep-actions">
          @if (offlineList) {
            <!-- Aus der Kopie: ansehen und trainieren, alles andere braucht den Server. -->
            <a mat-flat-button color="primary" class="rep-open overview-card-primary rh-tile-target" [routerLink]="['/repertoires', rep.id]">{{ 'repertoire.list.open' | translate }}</a>
            <a mat-button class="rep-train" [routerLink]="['/repertoires', rep.id, 'train']">
              <mat-icon>fitness_center</mat-icon> {{ 'repertoireTrainer.train' | translate }}
            </a>
          } @else {
            <a mat-flat-button color="primary" class="rep-open overview-card-primary rh-tile-target" [routerLink]="['/repertoires', rep.id]">{{ 'repertoire.list.open' | translate }}</a>
            <a mat-stroked-button class="rep-due" [routerLink]="['/repertoires', rep.id, 'train']" [attr.title]="'repertoireTrainer.train' | translate">
              <mat-icon>fitness_center</mat-icon>{{ rep.dueCount ? ('repertoire.list.due' | translate: { count: rep.dueCount | count }) : ('repertoireTrainer.train' | translate) }}
            </a>
            <button mat-icon-button class="offline-toggle" [disabled]="savingOffline === rep.id"
                    (click)="toggleOffline(rep)"
                    [appIconLabel]="(isOffline(rep) ? 'repertoire.list.offlineRemoveTooltip' : 'repertoire.list.offlineSaveTooltip') | translate">
              <mat-icon>{{ isOffline(rep) ? 'cloud_done' : 'cloud_download' }}</mat-icon>
            </button>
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
                <button mat-menu-item class="delete-item" (click)="deleteRepertoire(rep.id)">
                  <mat-icon>delete</mat-icon>
                  <span>{{ 'common.delete' | translate }}</span>
                </button>
              }
            </mat-menu>
          }
        </mat-card-actions>
      </mat-card>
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
      .new-long, .game-check-link { display: none; }   /* „Partien prüfen“ steht am Handy im ☰ */
      .new-short { display: inline; }
      .header-actions .mdc-button { min-width: 48px; }
    }
    /* Neben „Gesamtbaum“ passt der Kurztext bei Handybreite nicht mehr in die Titelzeile: nur „+“ (DESIGN 5.4). */
    @media (max-width: 420px) { .two-actions .new-short { display: none; } }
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
    .offline-toggle { margin-left: auto; }
    .rep-due { margin-left: 8px; white-space: nowrap; }
    @media (max-width: 359.98px) { .rep-due mat-icon { display: none; } }   /* sonst klebt das Symbol am Rand */
    .color-filter { margin: 0 0 16px; }
    .archive-toggle { display: inline-flex; align-items: center; gap: 4px; min-height: 44px; padding: 0 8px 0 0; border: 0; background: none;
      color: inherit; font: inherit; cursor: pointer; }
    .archive-toggle:disabled { cursor: default; }
    /* Rotes Icon fuer den Loeschen-Eintrag im Aktionen-Menue (wie course-card). */
    .delete-item mat-icon { color: var(--rh-error); }
    .repertoire-section { margin-bottom: 1.75rem; }
    /* Abschnittskopf: .overview-section-head (src/_overview.scss), derselbe wie auf /courses. */
    .repertoire-section .section-icon { color: var(--mat-sys-primary); }
    /* Kartenraster: .overview-grid (src/_overview.scss) — dieselben Spalten wie /courses, ab 2 400 px 360-px-Spalten
       (d12-rk-uebersichten-kartenraster; vorher 1 rem Abstand und 420 px, Kurse 12 px und 290 px). */
    /* UI-Sweep 2026-10-11 (r2-rg-rep-cards): gleich hohe Karten, Aktionszeile unten bündig, Titel einzeilig. */
    .rep-card { height: 100%; }
    /* 16 px links: der Knopf fluchtet mit dem Kartentitel. */
    .rep-actions { margin-top: auto; padding-left: 16px; }
    .rep-card mat-card-header { min-width: 0; }
    .rep-card ::ng-deep .mat-mdc-card-header-text { min-width: 0; flex: 1 1 auto; }
    .rep-title { display: flex; align-items: center; min-width: 0; }
    .rep-name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
    .rep-title mat-icon { flex: 0 0 auto; }
    /* b1-rk-repertoire-karten-ultrawide-300 (Nachprüfung): in der Breitbild-Stufe bricht ein langer Titel auf zwei Zeilen
       um (erst danach „…“) statt einzeilig gekürzt zu werden — die Karten haben dort Höhe übrig. Darunter wie bisher. */
    @media (min-width: 2400px) {
      .rep-name { white-space: normal; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; }
    }
    .kind-chip { margin-right: 6px; vertical-align: middle; }
    /* Leise Unterzeile (.overview-card-meta), höchstens zwei Zeilen; der volle Text steht auf der Detailseite. */
    .rep-desc { margin: 0; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden; overflow-wrap: anywhere; }
    /* Kleiner „RepCheck ok"-Marker im Karten-Titel, in Primärfarbe. */
    .ext-badge { color: var(--mat-sys-primary); font-size: 18px; width: 18px; height: 18px; margin-left: 8px; vertical-align: middle; opacity: 0.9; }
    .lock-badge { font-size: 18px; width: 18px; height: 18px; margin-left: 8px; opacity: 0.7; }
    .shared-badge-icon { font-size: 14px; width: 14px; height: 14px; vertical-align: middle; opacity: 0.7; }
  `]
})
export class RepertoireListComponent implements OnInit {
  repertoires: Repertoire[] = [];
  /** Freitext-Suche (filtert clientseitig nach Name + Beschreibung). */
  search = '';
  loading = true;

  colorFilter: 'all' | 'w' | 'b' = 'all';
  /** Ablage aufgeklappt (nur für diesen Besuch). */
  archiveOpen = false;

  /** Nach Farbe und Suchtext gefiltert (Name + Beschreibung, case-insensitive). „beide“ gehört zu jeder Farbe, unbekannt zu keiner. */
  get filteredRepertoires(): Repertoire[] {
    const q = this.search.trim().toLowerCase(), color = this.hasBothColors ? this.colorFilter : 'all';
    return this.repertoires.filter(r => (color === 'all' || r.lineColor === color || r.lineColor === 'both')
      && (!q || (r.name || '').toLowerCase().includes(q) || (r.description || '').toLowerCase().includes(q)));
  }

  /** Nur dann trennt der Farbfilter etwas. */
  get hasBothColors(): boolean {
    return new Set(this.repertoires.map(r => r.lineColor).filter(Boolean)).size > 1;
  }

  get filtering(): boolean { return !!this.search.trim() || this.hasBothColors && this.colorFilter !== 'all'; }

  /** Zuletzt benutzt: in den letzten {@link RECENT_DAYS} Tagen trainiert oder angelegt (auch geteilte), jüngste
   *  Aktivität zuerst, höchstens {@link RECENT_MAX}. */
  get recentRepertoires(): Repertoire[] {
    return recentRepertoires(this.filteredRepertoires, Date.now());
  }

  /** Zum Wiederholen vorgemerkte eigene Repertoires. */
  get reviewRepertoires(): Repertoire[] {
    return this.filteredRepertoires.filter(r => !r.isShared && r.useForReview !== false);
  }

  /** Nicht zum Wiederholen, aber von RepCheck oder der Vorbereitung genutzt. */
  get alternativeRepertoires(): Repertoire[] {
    return this.filteredRepertoires.filter(r => !r.isShared && r.useForReview === false && (r.useForExtension || r.useForPreparation));
  }

  /** Alle drei Schalter aus. */
  get archivedRepertoires(): Repertoire[] {
    return this.filteredRepertoires.filter(r => !r.isShared && r.useForReview === false && !r.useForExtension && !r.useForPreparation);
  }

  get archiveShown(): boolean { return this.archiveOpen || this.filtering; }

  /** Von anderen Nutzern mit mir geteilte Repertoires (eigene Sektion „Mit mir geteilt"). */
  get sharedRepertoires(): Repertoire[] {
    return this.filteredRepertoires.filter(r => r.isShared);
  }
  /** Enum im Template referenzierbar („keine Art“ zeigt kein Abzeichen). */
  readonly Kind = RepertoireKind;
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

  kindLabel(kind: RepertoireKind): string {
    return REPERTOIRE_KIND_LABELS[kind] ?? 'repertoire.kind.none';
  }

  ngOnInit(): void {
    // Zurück aus einem Repertoire: den zuletzt geladenen Stand SOFORT zeigen und still nachladen
    // (Stale-while-revalidate) — die Übersicht wartete sonst bei jedem Zurück mit Ladekreis auf /api/repertoires.
    const cached = this.repertoireService.cachedList();
    if (cached) { this.repertoires = cached; this.loading = false; }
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

  deleteRepertoire(id: number): void {
    this.confirm.ask('repertoire.list.deleteConfirm').subscribe(ok => {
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
