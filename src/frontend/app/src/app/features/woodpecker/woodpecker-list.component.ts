import { ChangeDetectionStrategy, Component, computed, DestroyRef, inject, OnInit, signal, viewChild } from '@angular/core';
import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { apiErrorText } from '../../core/api-error';
import { SnackbarService } from '../../core/snackbar.service';
import { ConfirmService } from '../../shared/confirm-dialog/confirm-dialog.component';
import { formatSecondsClock } from '../../shared/clock-format.util';
import { PctPipe } from '../../shared/format/pct';
import { HelpHintComponent } from '../../shared/help-hint/help-hint.component';
import { IconLabelDirective } from '../../shared/icon-label/icon-label.directive';
import { LoadErrorComponent } from '../../shared/load-error/load-error.component';
import { LoadingSpinnerComponent } from '../../shared/loading-spinner/loading-spinner.component';
import { CourseService } from '../courses/course.service';
import { WoodpeckerCreateDialogComponent, WoodpeckerDialogData, isWoodpeckerCourse } from './woodpecker-create-dialog.component';
import { WoodpeckerDeadlinePrompt } from './woodpecker-deadline-dialog.component';
import { WoodpeckerFinishService } from './woodpecker-finish.service';
import { woodpeckerCycleStats } from './woodpecker-stats.util';
import { WoodpeckerStatsDialogComponent } from './woodpecker-stats-dialog.component';
import { WoodpeckerTogetherComponent } from './woodpecker-together.component';
import { daysLeft, isArchivedWoodpeckerPlan, isOpenEndedCycle, isOverdue, nextCycleDays, openRecap, shownCycle, WOODPECKER_MAX_RECAPS, WoodpeckerCycle, WoodpeckerPlan, WoodpeckerRecap, WoodpeckerService } from './woodpecker.service';

/**
 * `/woodpecker`: eigene Woodpecker-Trainings. Je Training eine Karte mit dem laufenden Zyklus (Frist, Fortschritt),
 * den bisherigen Zyklen als kleine Tabelle und GENAU einer Hauptaktion: „Weiter lösen“ bzw. „Zyklus N starten“.
 *
 * Seit 0.958.0 gibt es je Nutzer EIN aktives Training (Nutzerentscheidung 10.11.): „Archivieren“ im ⋮ legt es ab,
 * „Neues Training“ archiviert das bisherige mit (Hinweis im Dialog). Archivierte stehen zugeklappt unter „Archiv (N)“
 * — nur lesbar, mit „Wiederherstellen“ (nur ohne aktives Training, sonst Grund im Eintrag) und „Löschen“. Altbestand mit
 * mehreren aktiven zeigt alle als Karten, bis archiviert wird.
 *
 * Statistik auch von hier (Wunsch 04.12.2026: „Die Statistik sollt ich auch aus der Übersicht aufrufen können“): Knopf
 * „Statistik“ je Karte mit Versuchen öffnet dasselbe Fenster wie im Löser (ohne Pause-Hinweis) und schreibt
 * `?stats=<planId>` in die Adresse — so ist das Fenster direkt verlinkbar (`/woodpecker?stats=12` öffnet es nach dem Laden).
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-woodpecker-list',
  standalone: true,
  imports: [DatePipe, NgTemplateOutlet, RouterLink, MatButtonModule, MatCardModule, MatIconModule, MatMenuModule, MatProgressBarModule, MatSlideToggleModule,
    TranslatePipe, PctPipe, HelpHintComponent, IconLabelDirective, LoadErrorComponent, LoadingSpinnerComponent, WoodpeckerTogetherComponent],
  template: `
    <div class="page">
      <div class="header">
        <h1>{{ 'woodpecker.title' | translate }}</h1>
        <div class="header-actions">
          @if (active().length > 0) {
            <button mat-stroked-button (click)="create()"><mat-icon>add</mat-icon>{{ 'woodpecker.new' | translate }}</button>
          }
        </div>
      </div>
      @let intro = 'woodpecker.intro' | translate;
      <!-- Letztes Wort + (?) untrennbar: ein geschütztes Leerzeichen vor dem Inline-Block-Hinweis hält in Chrome NICHT (Tablet brach das (?) allein um). -->
      <p class="intro">{{ introHead(intro) }}<span class="intro-tail">{{ introTail(intro) }}<span class="rh-nowrap">&nbsp;<app-help-hint [text]="'woodpecker.rules' | translate" /></span></span></p>

      @if (loading()) {
        <app-loading-spinner />
      } @else if (loadFailed()) {
        <app-load-error (retry)="load()" />
      } @else if (active().length === 0) {
        <!-- d3-rk-woodpecker-leerdialog-luecke-abbrechen: ohne lösbaren Kurs gleich der einzige Weg weiter („Zu den
             Kursen“) statt „Neues Training“ → Dialog → anderer Knopf. Solange die Kursliste lädt oder scheitert, bleibt
             „Neues Training“ (der Dialog meldet den Fehler selbst). -->
        <div class="empty-state">
          @if (hasCourses() === false) {
            <p>{{ 'woodpecker.create.noCourses' | translate }}</p>
            <a mat-flat-button color="primary" routerLink="/courses">{{ 'woodpecker.create.toCourses' | translate }}</a>
          } @else {
            <p>{{ (archived().length > 0 ? 'woodpecker.emptyArchived' : 'woodpecker.empty') | translate }}</p>
            <button mat-flat-button color="primary" (click)="create()"><mat-icon>add</mat-icon>{{ 'woodpecker.new' | translate }}</button>
          }
        </div>
      } @else {
        <div class="plans">
          @for (p of active(); track p.id) {
            @let c = current(p);
            <mat-card appearance="outlined" class="plan">
              <div class="plan-head">
                <div class="plan-title">
                  <h2 [title]="p.name">{{ p.name }}</h2>
                  <div class="meta">
                    <span class="chip" [class.done]="p.status === 'completed'">{{ ('woodpecker.status.' + p.status) | translate }}</span>
                    <!-- Bereit: Nummer und Zieldauer gehören zum Zyklus, den der Knopf startet. -->
                    @let target = p.status === 'ready' ? nextDays(p) : c.targetDays;
                    <span class="rh-dots">
                    <span>{{ 'woodpecker.cycleOf' | translate: { n: shownCycle(p), max: p.maxCycles } }}</span>
                    @if (target !== null) {
                      <span>{{ (target === 1 ? 'woodpecker.targetOne' : 'woodpecker.target') | translate: { days: target } }}</span>
                    } @else {
                      <span>{{ 'woodpecker.fixed.fixedName' | translate }}</span>
                    }
                    @if (p.status === 'solving' && c.colorsSwapped) { <span class="swapped">{{ 'woodpecker.swap.badge' | translate }}</span> }
                    </span>
                  </div>
                </div>
                <button mat-icon-button [matMenuTriggerFor]="menu" [appIconLabel]="'common.moreActions' | translate"><mat-icon>more_vert</mat-icon></button>
                <mat-menu #menu="matMenu">
                  @if (p.status === 'solving' && c.number === 1) {
                    <button mat-menu-item (click)="changeStart(p)"><mat-icon>event</mat-icon>{{ 'woodpecker.changeStart' | translate }}</button>
                    @if (p.setSize > 0 && p.mode !== 'fixed') {
                      <button mat-menu-item (click)="finishSet(p)"><mat-icon>flag</mat-icon>{{ 'woodpecker.finishSet' | translate }}</button>
                    }
                  }
                  @if (p.mode !== 'fixed' && (c.number > 1 || c.finishedAt)) {
                    <button mat-menu-item class="save-collection" (click)="saveCollection(p)"><mat-icon>bookmark_add</mat-icon>{{ 'woodpecker.share.saveAs' | translate }}</button>
                  }
                  @if (p.status !== 'completed') {
                    <button mat-menu-item class="swap-setting" role="menuitemcheckbox" [attr.aria-checked]="!!p.swapEverySecond" [disabled]="busy() === p.id"
                      (click)="toggleSwapSetting(p)"><mat-icon>{{ p.swapEverySecond ? 'check_box' : 'check_box_outline_blank' }}</mat-icon>{{ 'woodpecker.swap.everySecond' | translate }}</button>
                  }
                  <button mat-menu-item (click)="archive(p)"><mat-icon>archive</mat-icon>{{ 'woodpecker.archive' | translate }}</button>
                  <button mat-menu-item class="delete-item" (click)="remove(p)"><mat-icon>delete</mat-icon>{{ 'common.delete' | translate }}</button>
                </mat-menu>
              </div>

              <div class="state">
                @switch (p.status) {
                  @case ('solving') {
                    <!-- d3-rk-woodpecker-balken-zeit-statt-satz: Zyklus 1 misst der Balken die verstrichene Frist — er steht
                         deshalb direkt unter der Fristzeile (mit Beschriftung), nicht unter „Satz: 0 Aufgaben“. -->
                    @if (c.number === 1 && p.mode !== 'fixed') {
                      <p>{{ (p.setSize === 1 ? 'woodpecker.setGrowingOne' : 'woodpecker.setGrowing') | translate: { n: p.setSize, total: p.availableCount } }}</p>
                    } @else {
                      <p>{{ 'woodpecker.cycleProgress' | translate: { done: c.attempted, total: p.setSize } }}</p>
                      <mat-progress-bar mode="determinate" [value]="p.setSize ? 100 * c.attempted / p.setSize : 0" />
                    }
                    @if (c.deadline === null) {
                      <p class="deadline">@if (eta(p); as at) { {{ 'woodpecker.fixed.eta' | translate: { date: (at | date: 'mediumDate') } }} } @else { {{ 'woodpecker.fixed.noDeadline' | translate }} }</p>
                    } @else {
                    <p class="deadline rh-dots" [class.over]="overdue(c)">
                      <span>{{ (overdue(c) ? 'woodpecker.overdue' : (left(c) === 1 ? 'woodpecker.daysLeftOne' : 'woodpecker.daysLeft')) | translate: { days: left(c) } }}</span>
                      <span>{{ c.deadline | date: 'short' }}</span>
                    </p>
                    }
                    @if (p.deadlinePassed) {
                      <!-- 1.007.0: Frist um, nicht alles bearbeitet — die Frage („verlängern oder abschließen?“) kommt beim
                           Öffnen von selbst; nach „Später“ hier wieder erreichbar. -->
                      <button mat-stroked-button class="decide" [disabled]="busy() === p.id" (click)="decide(p)">
                        <mat-icon>event_repeat</mat-icon>{{ 'woodpecker.deadline.decide' | translate }}
                      </button>
                    } @else if (c.number === 1 && c.deadline !== null) {
                      <mat-progress-bar class="time-bar" mode="determinate" [value]="timePercent(c)"
                        [attr.aria-label]="'woodpecker.timeBar' | translate: { used: elapsedDays(c), total: c.targetDays }" />
                    }
                  }
                  @case ('break') {
                    <p>{{ 'woodpecker.breakUntil' | translate: { n: c.number + 1, at: (p.nextCycleAt | date: 'mediumDate') + ', ' + (p.nextCycleAt | date: 'shortTime') } }}</p>
                  }
                  @case ('ready') {
                    <p>{{ (nextDays(p) === 1 ? 'woodpecker.readyOne' : 'woodpecker.ready') | translate: { n: c.number + 1, days: nextDays(p), size: p.setSize } }}</p>
                    <mat-slide-toggle class="swap-next" [checked]="swapNext(p)" [disabled]="busy() === p.id" (change)="chooseSwap(p, $event.checked)">{{ 'woodpecker.swap.next' | translate }}</mat-slide-toggle>
                  }
                  @case ('completed') {
                    <p>{{ 'woodpecker.completedAt' | translate: { at: (p.completedAt | date: 'mediumDate') } }}</p>
                    @if (lastRecap(p); as r) {
                      <p class="recap-line">{{ 'woodpecker.recap.last' | translate: { n: r.number, date: (r.startedAt | date: 'mediumDate'), done: r.attempted, total: p.setSize, pct: (r.attempted ? (100 * r.solved / r.attempted | pct) : '–') } }}</p>
                    }
                  }
                }
              </div>

              @if (hasFinishedCycle(p)) {
                <ng-container *ngTemplateOutlet="cyclesTable; context: { $implicit: p }" />
              }

              <div class="actions">
                @switch (p.status) {
                  @case ('solving') {
                    <a mat-flat-button color="primary" [routerLink]="['/woodpecker', p.id, 'solve']"><mat-icon>play_arrow</mat-icon>{{ 'woodpecker.continue' | translate }}</a>
                  }
                  @case ('ready') {
                    <button mat-flat-button color="primary" [disabled]="busy() === p.id" (click)="startNext(p)"><mat-icon>replay</mat-icon>{{ 'woodpecker.startCycle' | translate: { n: c.number + 1 } }}</button>
                  }
                  @case ('completed') {
                    @if (!recapsFull(p)) { <button mat-flat-button class="recap-btn" color="primary" [disabled]="busy() === p.id" (click)="recap(p)"><mat-icon>replay</mat-icon>{{ (openRecap(p) ? 'woodpecker.recap.continue' : 'woodpecker.recap.start') | translate: { n: openRecap(p)?.number } }}</button> }
                  }
                  @case ('break') {
                    <div class="locked">
                      <button mat-flat-button color="primary" disabled><mat-icon>replay</mat-icon>{{ 'woodpecker.startCycle' | translate: { n: c.number + 1 } }}</button>
                      <span class="reason">{{ 'woodpecker.breakReason' | translate }}</span>
                    </div>
                  }
                }
                @if (p.status === 'solving' && openEnded(p) && c.attempted > 0) {
                  <button mat-stroked-button class="finish-btn" [disabled]="busy() === p.id" (click)="finishSet(p)"><mat-icon>flag</mat-icon>{{ 'woodpecker.fixed.finish' | translate }}</button>
                }
                @if (hasAttempts(p)) {
                  <button mat-stroked-button class="stats-btn" (click)="openStats(p)"><mat-icon>bar_chart</mat-icon>{{ 'woodpecker.statistics' | translate }}</button>
                }
              </div>
            </mat-card>
          }
        </div>
      }

      <!-- 0.958.0: Archiv zugeklappt unter den aktiven; ohne archivierte kein Abschnitt. -->
      @if (!loading() && !loadFailed() && archived().length > 0) {
        <details class="archive">
          <summary class="archive-summary">{{ 'woodpecker.archiveSection' | translate: { n: archived().length } }}</summary>
          <div class="archive-list">
            @for (p of archived(); track p.id) {
              <mat-card appearance="outlined" class="plan archived-plan">
                <div class="plan-head">
                  <div class="plan-title">
                    <h3 [title]="p.name">{{ p.name }}</h3>
                    <div class="meta">
                      <span class="rh-dots">
                      <span>{{ 'woodpecker.archivedAt' | translate: { at: (p.archivedAt | date: 'mediumDate') } }}</span>
                      <span>{{ 'woodpecker.cycleOf' | translate: { n: current(p).number, max: p.maxCycles } }}</span>
                      </span>
                      @if (p.completedAt) {
                        <span class="chip done">{{ 'woodpecker.status.completed' | translate }}</span>
                      }
                    </div>
                  </div>
                  <button mat-icon-button [matMenuTriggerFor]="archMenu" [appIconLabel]="'common.moreActions' | translate"><mat-icon>more_vert</mat-icon></button>
                  <mat-menu #archMenu="matMenu">
                    <!-- DESIGN 2.8/5.4: gesperrt nur mit Grund als zweite leise Zeile im Eintrag. -->
                    <button mat-menu-item class="restore-item" [disabled]="active().length > 0 || busy() === p.id" (click)="restore(p)">
                      <mat-icon>unarchive</mat-icon>
                      <span class="mi-text">{{ 'woodpecker.restore' | translate }}
                        @if (active().length > 0) { <span class="why">{{ 'woodpecker.restoreBlocked' | translate }}</span> }
                      </span>
                    </button>
                    <button mat-menu-item class="delete-item" (click)="remove(p)"><mat-icon>delete</mat-icon>{{ 'common.delete' | translate }}</button>
                  </mat-menu>
                </div>
                @if (hasAttempts(p)) {
                  <ng-container *ngTemplateOutlet="cyclesTable; context: { $implicit: p }" />
                  @if (lastRecap(p); as r) {
                    <p class="recap-line">{{ 'woodpecker.recap.last' | translate: { n: r.number, date: (r.startedAt | date: 'mediumDate'), done: r.attempted, total: p.setSize, pct: (r.attempted ? (100 * r.solved / r.attempted | pct) : '–') } }}</p>
                  }
                  <div class="stats-row">
                    @if (p.completedAt && !recapsFull(p)) { <button mat-stroked-button class="recap-btn" [disabled]="busy() === p.id" (click)="recap(p)"><mat-icon>replay</mat-icon>{{ (openRecap(p) ? 'woodpecker.recap.continue' : 'woodpecker.recap.start') | translate: { n: openRecap(p)?.number } }}</button> }
                    <button mat-stroked-button class="stats-btn" (click)="openStats(p)"><mat-icon>bar_chart</mat-icon>{{ 'woodpecker.statistics' | translate }}</button>
                  </div>
                }
              </mat-card>
            }
          </div>
        </details>
      }
      @if (!loading() && !loadFailed()) { <app-woodpecker-together [active]="active()" (started)="onStarted($event)" /> }
    </div>

    <ng-template #cyclesTable let-p>
      <div class="cycles-wrap">
        <table class="cycles">
          <thead><tr>
            <th>{{ 'woodpecker.col.cycle' | translate }}</th>
            <th class="num">{{ 'woodpecker.col.puzzles' | translate }}</th>
            <th class="num">{{ 'woodpecker.col.solved' | translate }}</th>
            <th class="num">{{ 'woodpecker.col.time' | translate }}</th>
            <th class="num">{{ 'woodpecker.col.days' | translate }}</th>
          </tr></thead>
          <tbody>
            @for (cy of asPlan(p).cycles; track cy.number) {
              <tr>
                <td>{{ cy.number }}@if (cy.colorsSwapped) { <span class="swap-mark" role="img" [title]="'woodpecker.swap.badge' | translate" [attr.aria-label]="'woodpecker.swap.badge' | translate"><mat-icon aria-hidden="true">swap_vert</mat-icon></span> }</td>
                <td class="num">{{ cy.attempted }}</td>
                <td class="num">{{ cy.attempted ? (100 * cy.solved / cy.attempted | pct) : '–' }}</td>
                <td class="num">{{ clock(cy.timeSeconds) }}</td>
                <td class="num">{{ usedDays(cy, asPlan(p).archivedAt) }}@if (cy.targetDays !== null) { / {{ cy.targetDays }}}</td>
              </tr>
            }
          </tbody>
        </table>
      </div>
    </ng-template>
  `,
  styles: [`
    /* c1-wp-woodpecker-seitenpolster-96vw: ohne 96vw — das zog am Handy/Tablet zusätzlich 2 vw je Seite ab (24/32 px
       statt 16 px, DESIGN 3.2); den Rand gibt das Polster. Kein border-box: sonst läge der Inhalt am Laptop 32 px schmaler als auf den
       übrigen Seiten. */
    .page { max-width: var(--page-max-width); margin: 0 auto; padding: 16px; }
    .header { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; }
    .header h1 { margin: 0; }
    .header-actions { display: flex; gap: .5rem; flex-wrap: wrap; }
    /* c1-wp-intro-hilfe-eigene-zeile: (?) steht im Satz (inline-flex, Abstand = das Leerzeichen im Markup; DESIGN 5.11),
       nicht als eigener Flex-Eintrag, der am Handy allein in eine Zeile rutscht. */
    .intro { margin: 8px 0 16px; }
    .intro-tail { white-space: nowrap; }
    .empty-state { text-align: center; padding: 2rem 1rem; }
    .plans, .archive-list { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(100%, 360px), 1fr)); gap: 16px; }
    .plan { display: flex; flex-direction: column; padding: 16px; gap: 8px; }
    .plan-head { display: flex; align-items: flex-start; gap: 8px; }
    .plan-title { flex: 1 1 auto; min-width: 0; }
    /* d6-rk-woodpecker-kartentitel-abgeschnitten: der Kursname ist der einzige Hinweis, welcher Kurs trainiert wird — am Handy
       bis zu zwei Zeilen statt einzeilig mit „…“ (den title-Tooltip gibt es am Touchgerät nicht). */
    .plan-title h2 { margin: 0; font-size: 1.1rem; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2;
      line-clamp: 2; overflow: hidden; overflow-wrap: anywhere; text-wrap: balance; }
    .plan-head button { flex: none; }
    .meta { display: flex; align-items: baseline; gap: 6px; font-size: .85rem; color: var(--mat-sys-on-surface-variant); }
    .meta .rh-dots { min-width: 0; }
    .chip { flex: none; font-size: .72rem; padding: 1px 7px; border-radius: 999px; background: color-mix(in srgb, currentColor 10%, transparent); }
    .chip.done { color: var(--rh-success); }
    :host-context(html.eink) .chip { border: 1px solid currentColor; }   /* die Tönung allein verschwindet auf E-Ink */
    .state p { margin: 4px 0; }
    .deadline { font-size: .85rem; color: var(--mat-sys-on-surface-variant); }
    .time-bar { margin-bottom: 4px; }
    .decide { align-self: flex-start; margin: 4px 0; }
    .deadline.over { color: var(--rh-warn); }
    .cycles-wrap { overflow-x: auto; }
    .cycles { width: 100%; border-collapse: collapse; font-size: .85rem; }
    .cycles th, .cycles td { padding: 4px 6px; text-align: left; white-space: nowrap; border-bottom: 1px solid var(--mat-sys-outline-variant); }
    .cycles th { font-weight: 500; color: var(--mat-sys-on-surface-variant); }
    .swap-mark { display: inline-flex; vertical-align: middle; margin-left: 2px; }
    .swap-mark mat-icon { font-size: 16px; width: 16px; height: 16px; }
    .swap-next { display: block; margin: 4px 0; }
    .cycles .num { text-align: right; font-variant-numeric: tabular-nums; }
    .actions { margin-top: auto; display: flex; flex-wrap: wrap; gap: 8px; align-items: flex-start; }
    .stats-row { display: flex; flex-wrap: wrap; gap: 8px; }
    .recap-line { margin: 4px 0; font-size: .85rem; color: var(--mat-sys-on-surface-variant); }
    .locked { display: flex; flex-direction: column; gap: 4px; max-width: 280px; }
    .reason { font-size: .8rem; color: var(--mat-sys-on-surface-variant); }
    /* 0.958.0 Archiv: zugeklappt, kompakte Karten im selben Raster, Titel eine Stufe kleiner. */
    .archive { margin-top: 24px; }
    .archive-summary { cursor: pointer; font-size: 1.05rem; font-weight: 500; padding: 10px 0; min-height: 44px;
      box-sizing: border-box; }
    .archived-plan { padding: 12px 16px; }
    .archived-plan h3 { margin: 0; font-size: 1rem; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2;
      line-clamp: 2; overflow: hidden; overflow-wrap: anywhere; }
    .mi-text { display: inline-flex; flex-direction: column; }
    .why { display: block; font-size: .8em; color: var(--mat-sys-on-surface-variant); }
    /* c1-wp-uebersicht-ultrawide: Kartenraster nimmt die Breitbild-Stufe (DESIGN 4.1); darunter unverändert. */
    @media (min-width: 2400px) {
      .page { max-width: min(var(--page-max-width-wide, 1880px), 96vw); }
    }
  `],
})
export class WoodpeckerListComponent implements OnInit {
  /** Einleitung ohne ihr letztes Wort (das hängt mit dem (?) in .intro-tail). */
  introHead(text: string): string { const i = text.trimEnd().lastIndexOf(' '); return i < 0 ? '' : text.slice(0, i + 1); }
  /** Letztes Wort der Einleitung. */
  introTail(text: string): string { const t = text.trimEnd(); const i = t.lastIndexOf(' '); return i < 0 ? t : t.slice(i + 1); }

  private service = inject(WoodpeckerService);
  private dialog = inject(MatDialog);
  private confirm = inject(ConfirmService);
  private snackbar = inject(SnackbarService);
  private translate = inject(TranslateService);
  private courses = inject(CourseService);
  private deadlinePrompt = inject(WoodpeckerDeadlinePrompt);
  private finisher = inject(WoodpeckerFinishService);
  private router = inject(Router);
  private route = inject(ActivatedRoute);
  private destroyed = false;
  /** Plan, dessen Statistik-Fenster gerade offen ist (kein zweites darüber). */
  private statsOpenFor: number | null = null;

  constructor() { inject(DestroyRef).onDestroy(() => { this.destroyed = true; }); }

  readonly plans = signal<WoodpeckerPlan[]>([]);
  /** Nicht archivierte Trainings (seit 0.958.0 höchstens eins; Altbestand kann mehrere haben). */
  readonly active = computed(() => this.plans().filter(p => !isArchivedWoodpeckerPlan(p)));
  /** Archivierte, zuletzt archiviertes zuerst. */
  readonly archived = computed(() => this.plans().filter(isArchivedWoodpeckerPlan)
    .sort((a, b) => (b.archivedAt ?? '').localeCompare(a.archivedAt ?? '')));
  readonly loading = signal(true);
  readonly loadFailed = signal(false);
  /** Lösbare Kurse vorhanden? null = (noch) unbekannt; nur geprüft, solange es kein Training gibt. */
  readonly hasCourses = signal<boolean | null>(null);
  /** Plan, für den gerade eine Aktion läuft. */
  readonly busy = signal<number | null>(null);

  ngOnInit(): void { this.load(); }

  load(): void {
    this.loading.set(true);
    this.loadFailed.set(false);
    this.service.list().subscribe({
      next: list => {
        this.plans.set(list);
        this.loading.set(false);
        if (this.active().length === 0) this.checkCourses();
        this.openStatsFromUrl();
        // 1.007.0: Frist um, nicht alles bearbeitet → einmal je Sitzung von selbst fragen.
        const due = this.active().find(p => this.deadlinePrompt.shouldAsk(p));
        if (due) this.deadlinePrompt.askIfDue(due).subscribe(plan => { if (plan) this.replace(plan); });
      },
      error: () => { this.loading.set(false); this.loadFailed.set(true); },
    });
  }

  /** `/woodpecker?stats=<planId>`: Statistik-Fenster nach dem Laden öffnen (nur eigene Pläne; unbekannte Id → Parameter weg). */
  private openStatsFromUrl(): void {
    const raw = this.route.snapshot.queryParamMap.get('stats');
    if (raw == null) return;
    const plan = this.plans().find(p => String(p.id) === raw);
    if (plan) this.openStats(plan, false);
    else this.setStatsParam(null);
  }

  /** Statistik-Fenster (dasselbe wie im Löser, ohne Pause); die Adresse trägt solange `?stats=<id>`. */
  openStats(p: WoodpeckerPlan, writeUrl = true): void {
    if (this.statsOpenFor != null) return;
    this.statsOpenFor = p.id;
    if (writeUrl) this.setStatsParam(p.id);
    WoodpeckerStatsDialogComponent.open(this.dialog, { plan: p, solving: false }).afterClosed().subscribe(() => {
      this.statsOpenFor = null;
      // Nach „Zurück“ im Browser ist die Seite schon verlassen — dann nichts an der fremden Adresse ändern.
      if (!this.destroyed && this.route.snapshot.queryParamMap.get('stats') === String(p.id)) this.setStatsParam(null);
    });
  }

  private setStatsParam(id: number | null): void {
    void this.router.navigate([], { relativeTo: this.route, queryParams: { stats: id }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  /** Gibt es überhaupt einen lösbaren Kurs? Dieselbe Auswahl wie im Dialog (keine Kalkulation, mindestens 1 Aufgabe). */
  private checkCourses(): void {
    this.courses.getCourses().subscribe({
      next: list => this.hasCourses.set(list.some(isWoodpeckerCourse)),
      error: () => this.hasCourses.set(null),   // unbekannt → „Neues Training“ wie bisher
    });
  }

  current(p: WoodpeckerPlan): WoodpeckerCycle { return p.cycles[p.cycles.length - 1]; }
  hasFinishedCycle(p: WoodpeckerPlan): boolean { return p.cycles.some(c => c.finishedAt != null); }
  hasAttempts(p: WoodpeckerPlan): boolean { return p.cycles.some(c => c.attempted > 0); }
  /** Typ für die Vorlagen-Variable der Zyklen-Tabelle (`ng-template let-p` ist `any`). */
  asPlan(p: WoodpeckerPlan): WoodpeckerPlan { return p; }
  left(c: WoodpeckerCycle): number { return daysLeft(c.deadline); }
  overdue(c: WoodpeckerCycle): boolean { return isOverdue(c.deadline); }
  nextDays(p: WoodpeckerPlan): number { return nextCycleDays(p); }
  readonly shownCycle = shownCycle;
  openEnded(p: WoodpeckerPlan): boolean { return isOpenEndedCycle(p); }
  /** Zyklus ohne Frist: voraussichtliches Ende, sobald das Tempo etwas aussagt. */
  eta(p: WoodpeckerPlan): string | null { return woodpeckerCycleStats(p)?.etaIso ?? null; }
  clock(seconds: number): string { return formatSecondsClock(seconds); }

  /** Anteil der verstrichenen Frist in Prozent (Zyklus 1: der Satz wächst, die Zeit läuft). */
  timePercent(c: WoodpeckerCycle): number {
    const start = new Date(c.startedAt).getTime(), end = new Date(c.deadline ?? c.startedAt).getTime();
    return Math.min(100, Math.max(0, 100 * (Date.now() - start) / (end - start)));
  }

  /** Verstrichene volle Tage des laufenden Zyklus (für die Beschriftung des Zeitbalkens), höchstens die Frist. */
  elapsedDays(c: WoodpeckerCycle): number {
    return Math.min(c.targetDays ?? Infinity, Math.max(0, Math.floor((Date.now() - new Date(c.startedAt).getTime()) / 86_400_000)));
  }

  /** Gebrauchte Tage eines Zyklus (aufgerundet; laufend = bis jetzt, archiviert mitten im Zyklus = bis zur Archivierung). */
  usedDays(c: WoodpeckerCycle, archivedAt?: string | null): number {
    const end = c.finishedAt ? new Date(c.finishedAt).getTime() : archivedAt ? new Date(archivedAt).getTime() : Date.now();
    return Math.max(1, Math.ceil((end - new Date(c.startedAt).getTime() - (c.pausedSeconds ?? 0) * 1000) / 86_400_000));
  }

  /** Neues Training; ein vorhandenes aktives archiviert der Dialog mit (Hinweis + `archiveCurrent`). */
  create(): void {
    const current = this.active();
    const data: WoodpeckerDialogData = { mode: 'create', current };
    this.dialog.open(WoodpeckerCreateDialogComponent, { data, width: '560px', maxWidth: '94vw', autoFocus: 'dialog' })
      .afterClosed().subscribe((plan: WoodpeckerPlan | null | undefined) => {
        this.together()?.reload();
        if (!plan) return;
        this.plans.update(list => [plan, ...list]);
        if (current.length > 0) this.refresh();   // die archivierten mit Zeitpunkt vom Server
      });
  }

  private readonly together = viewChild(WoodpeckerTogetherComponent);
  /** Aus einer Sammlung oder Einladung gestartet: das bisherige liegt jetzt im Archiv. */
  onStarted(plan: WoodpeckerPlan): void {
    this.plans.update(list => [plan, ...list]);
    this.refresh();
  }
  /** Gesammelten Satz als Sammlung sichern — zum Wiederholen oder Herausfordern. */
  saveCollection(p: WoodpeckerPlan): void {
    this.service.saveCollection({ planId: p.id }).subscribe({
      next: () => { this.snackbar.info(this.translate.instant('woodpecker.share.saved')); this.together()?.reload(); },
      error: err => this.snackbar.warn(apiErrorText(err, this.translate, 'woodpecker.saveFailed')),
    });
  }

  readonly openRecap = openRecap;
  lastRecap(p: WoodpeckerPlan): WoodpeckerRecap | null { return p.recaps?.[p.recaps.length - 1] ?? null; }
  /** 100 Runden gespielt, keine offen. */
  recapsFull(p: WoodpeckerPlan): boolean { return !openRecap(p) && (p.recaps?.length ?? 0) >= WOODPECKER_MAX_RECAPS; }
  /** Fertiges Training wiederholen (auch aus dem Archiv, ohne das aktive anzufassen): offene Runde fortsetzen oder neue beginnen. */
  recap(p: WoodpeckerPlan): void {
    const go = (plan: WoodpeckerPlan) => { const r = openRecap(plan); if (r) void this.router.navigate(['/woodpecker', plan.id, 'recap', r.id]); };
    if (openRecap(p)) { go(p); return; }
    this.busy.set(p.id);
    this.service.startRecap(p.id).subscribe({
      next: plan => { this.busy.set(null); this.replace(plan); go(plan); },
      error: err => { this.busy.set(null); this.snackbar.warn(apiErrorText(err, this.translate, 'woodpecker.saveFailed')); },
    });
  }

  /** Ins Archiv — mit Rückfrage (bleibt lesbar, ein neues Training wird möglich). */
  archive(p: WoodpeckerPlan): void {
    this.confirm.ask('woodpecker.archiveConfirm', { name: p.name }, { confirm: this.translate.instant('woodpecker.archive') })
      .subscribe(ok => { if (ok) this.run(p, this.service.archive(p.id)); });
  }

  /** Aus dem Archiv holen (nur ohne aktives Training; der Server prüft es auch). */
  restore(p: WoodpeckerPlan): void {
    if (this.active().length > 0) return;
    this.run(p, this.service.unarchive(p.id));
  }

  /** Liste still neu holen (ohne Ladekreis), z. B. nach dem Anlegen mit Archivieren. */
  private refresh(): void {
    this.service.list().subscribe({ next: list => this.plans.set(list), error: () => { /* Stand bleibt */ } });
  }

  changeStart(p: WoodpeckerPlan): void {
    const data: WoodpeckerDialogData = { mode: 'start', plan: p };
    this.dialog.open(WoodpeckerCreateDialogComponent, { data, width: '440px', maxWidth: '94vw', autoFocus: 'dialog' })
      .afterClosed().subscribe((plan: WoodpeckerPlan | null | undefined) => { if (plan) this.replace(plan); });
  }

  finishSet(p: WoodpeckerPlan): void {
    if (this.busy() !== null) return;
    this.busy.set(p.id);
    void this.finisher.finish(p).then(plan => { this.busy.set(null); if (plan) this.replace(plan); });
  }

  /** „Verlängern oder abschließen?“ auf Knopfdruck (nach „Später“). */
  decide(p: WoodpeckerPlan): void {
    this.deadlinePrompt.open(p).subscribe(plan => { if (plan) this.replace(plan); });
  }

  /** Schalter „Mit vertauschten Farben“ je Plan, solange der Zyklus noch nicht begonnen hat; ohne Eintrag gilt die Vorbelegung. */
  private readonly swapChoice = signal<Record<number, boolean>>({});
  swapNext(p: WoodpeckerPlan): boolean { return this.swapChoice()[p.id] ?? !!p.nextSwapColors; }
  chooseSwap(p: WoodpeckerPlan, on: boolean): void { this.swapChoice.update(m => ({ ...m, [p.id]: on })); }

  startNext(p: WoodpeckerPlan): void { this.run(p, this.service.startNextCycle(p.id, this.swapNext(p))); }

  /** Jeden zweiten Zyklus mit vertauschten Farben vorbelegen — wirkt nur auf Zyklen, die noch kommen. */
  toggleSwapSetting(p: WoodpeckerPlan): void { this.run(p, this.service.updateSwap(p.id, !p.swapEverySecond)); }

  remove(p: WoodpeckerPlan): void {
    this.confirm.ask('woodpecker.deleteConfirm', { name: p.name }).subscribe(ok => {
      if (!ok) return;
      this.service.delete(p.id).subscribe({
        next: () => this.plans.update(list => list.filter(x => x.id !== p.id)),
        error: err => this.snackbar.warn(apiErrorText(err, this.translate, 'woodpecker.saveFailed')),
      });
    });
  }

  private run(p: WoodpeckerPlan, call: ReturnType<WoodpeckerService['get']>): void {
    this.busy.set(p.id);
    call.subscribe({
      next: plan => { this.busy.set(null); this.replace(plan); },
      error: err => { this.busy.set(null); this.snackbar.warn(apiErrorText(err, this.translate, 'woodpecker.saveFailed')); },
    });
  }

  private replace(plan: WoodpeckerPlan): void {
    this.swapChoice.update(({ [plan.id]: _, ...rest }) => rest);   // neuer Stand: wieder die Vorbelegung
    this.plans.update(list => list.map(x => x.id === plan.id ? plan : x));
  }
}
