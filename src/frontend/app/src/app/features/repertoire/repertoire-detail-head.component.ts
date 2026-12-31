import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatDividerModule } from '@angular/material/divider';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTabsModule } from '@angular/material/tabs';
import { TranslatePipe } from '@ngx-translate/core';
import { RepertoireDetail } from '../../core/models';
import { CountPipe } from '../../shared/format/count';
import { IconLabelDirective } from '../../shared/icon-label/icon-label.directive';
import type { RepertoireLinesComponent } from './repertoire-lines.component';
import { RepertoireShareButtonComponent } from './share/repertoire-share-button.component';
import { RepertoireShareTarget } from './share/repertoire-share.util';

export type ViewMode = 'lines' | 'tree' | 'holes' | 'edit';

/**
 * Kopf der Repertoire-Seite nach DESIGN 5.3 „Listen-Seiten“: Titel, „Lernen“ und „Abfragen“, alles Seltenere unter ⋮,
 * darunter die Ansichten als Reiter, die gewählte als Inhalt. Die Sammelaktionen im ⋮ gehören der Linienliste ({@link list}).
 */
@Component({
  // Der Stand der Linienliste (Markierungen, Sperre) wechselt ohne Signale; gelesen wird er nur im ⋮, dessen Öffnen neu prüft.
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-repertoire-detail-head',
  standalone: true,
  imports: [RouterLink, MatButtonModule, MatDividerModule, MatIconModule, MatMenuModule, MatTabsModule, TranslatePipe, CountPipe,
    IconLabelDirective, RepertoireShareButtonComponent],
  template: `
    <div class="detail-header" [class.off]="reading()">
      <div class="title-wrap">
        <!-- Feste Route statt history.back: trägt auch nach Direktaufruf (?line=…). -->
        <a mat-icon-button class="back-btn" [routerLink]="['/repertoires']" [appIconLabel]="'repertoire.detail.backToList' | translate">
          <mat-icon>arrow_back</mat-icon>
        </a>
        <div class="header-info">
          <h2 [attr.title]="repertoire().name">{{ repertoire().name }}</h2>
          @if (repertoire().description) { <span class="subtitle">{{ repertoire().description }}</span> }
        </div>
      </div>
      <div class="header-actions">
        @if (shareTarget(); as target) { <app-repertoire-share-button class="compact" [target]="target" /> }
        @if (hasContent()) {
          <a mat-stroked-button class="learn-btn wide-only" [routerLink]="['/repertoires', id(), 'train']" [queryParams]="{ mode: 'learn' }"
             [attr.title]="'repertoire.lines.sr.learnAll' | translate">
            <mat-icon>school</mat-icon>{{ 'repertoire.lines.sr.learnShort' | translate }}
          </a>
          <!-- Im Lochfinder ist „Löcher suchen“ die Hauptaktion, „Abfragen“ dort umrandet (5.4). -->
          <a [matButton]="mode() === 'holes' ? 'outlined' : 'filled'" class="train-btn" [routerLink]="['/repertoires', id(), 'train']"
             [attr.aria-label]="'repertoireTrainer.modeQuiz' | translate" [attr.title]="'repertoire.lines.sr.reviewAll' | translate">
            <mat-icon>replay</mat-icon><span class="train-label">{{ 'repertoireTrainer.modeQuiz' | translate }}</span>
          </a>
        }
        @if (hasContent() || copy()) {
          <!-- Offline bleibt nur „Lernen“, das ab Tablet-Breite schon im Kopf steht. -->
          <button mat-icon-button type="button" class="head-more" [class.phone-only]="offline()" [matMenuTriggerFor]="headMenu"
                  [appIconLabel]="'repertoire.lines.sr.courseActions' | translate"><mat-icon>more_vert</mat-icon></button>
        }
        <mat-menu #headMenu="matMenu">
          @if (hasContent()) {
            <a mat-menu-item class="phone-only learn-item" [routerLink]="['/repertoires', id(), 'train']" [queryParams]="{ mode: 'learn' }">
              <mat-icon>school</mat-icon><span>{{ 'repertoire.lines.sr.learnShort' | translate }}</span>
            </a>
          }
          @if (hasContent() && !offline()) {
            <a mat-menu-item class="flashcards-item" [routerLink]="['/repertoires', id(), 'flashcards']">
              <mat-icon>style</mat-icon><span>{{ 'repertoire.lines.sr.flashcardsShort' | translate }}</span>
            </a>
            @if (list(); as l) {
              @if (l.marked.size > 0) {
                <a mat-menu-item class="marked-item" [routerLink]="['/repertoires', id(), 'flashcards']" [queryParams]="{ marked: 1 }">
                  <mat-icon>style</mat-icon><span>{{ 'courses.flashcards.markedMenu' | translate }} ({{ l.marked.size | count }})</span>
                </a>
              }
              <button mat-menu-item class="pick-item" (click)="l.picking = !l.picking">
                <mat-icon>checklist</mat-icon><span>{{ (l.picking ? 'repertoire.lines.pickDone' : 'repertoire.lines.pickStart') | translate }}</span>
              </button>
            }
            <mat-divider />
            <a mat-menu-item class="decisions-btn" [routerLink]="['/repertoires', id(), 'decisions']">
              <mat-icon>alt_route</mat-icon><span>{{ 'repertoire.decisions.title' | translate }}</span>
            </a>
            <a mat-menu-item class="plans-btn" [routerLink]="['/repertoires', id(), 'plans']">
              <mat-icon>lightbulb</mat-icon><span>{{ 'plans.title' | translate }}</span>
            </a>
            @if (list(); as l) {
              <!-- Einstellung des Trainers je Nutzer und Repertoire (0.996.0), derselbe Dialog wie im Trainer. -->
              <button mat-menu-item class="train-order-item" (click)="l.openTrainOrder()"><mat-icon>sort</mat-icon><span>{{ 'repertoire.trainOrder.title' | translate }}</span></button>
              <button mat-menu-item class="subset-item" (click)="createSubset.emit(l.markedKeys())"><mat-icon>library_add</mat-icon><span>{{ 'repertoire.subset.action' | translate }}</span></button>
              <mat-divider />
              <!-- Mit Suche oder Stellung auf dem Brett gelten die Sammelaktionen nur für das Gefundene: das steht darüber. -->
              <div class="menu-label">{{ (l.filtered ? 'repertoire.lines.sr.scopeFound' : 'repertoire.lines.sr.scopeAll') | translate: { count: l.allKeys().length | count } }}</div>
              <button mat-menu-item [disabled]="l.busy" (click)="l.promote(l.allKeys())"><mat-icon>playlist_add</mat-icon><span>{{ 'repertoire.lines.sr.addToPool' | translate }}</span></button>
              <button mat-menu-item [disabled]="l.busy" (click)="l.makeDue(l.allKeys())"><mat-icon>bolt</mat-icon><span>{{ 'repertoire.lines.sr.makeDue' | translate }}</span></button>
              <button mat-menu-item [disabled]="l.busy" (click)="l.setPaused(l.allKeys(), true)"><mat-icon>pause_circle</mat-icon><span>{{ 'repertoire.lines.sr.pause' | translate }}</span></button>
              <button mat-menu-item [disabled]="l.busy" (click)="l.setPaused(l.allKeys(), false)"><mat-icon>play_circle</mat-icon><span>{{ 'repertoire.lines.sr.resume' | translate }}</span></button>
            }
          }
          @if (copy()) {
            <button mat-menu-item type="button" class="go-offline" (click)="openCopy.emit()">
              <mat-icon>cloud_off</mat-icon><span>{{ 'repertoire.offline.openCopy' | translate }}</span>
            </button>
          }
        </mat-menu>
      </div>
    </div>
    <nav mat-tab-nav-bar [mat-stretch-tabs]="false" class="mode-tabs row-tabs" [class.off]="reading()" [tabPanel]="panel" [attr.aria-label]="repertoire().name">
      <button mat-tab-link type="button" class="mode-lines" [active]="mode() === 'lines'" (click)="modeChange.emit('lines')">{{ 'repertoire.detail.modeLines' | translate }}@if (lineCount()) {&nbsp;<span class="tab-count">{{ lineCount() | count }}</span>}</button>
      <button mat-tab-link type="button" class="mode-tree" [active]="mode() === 'tree'" (click)="modeChange.emit('tree')">{{ 'repertoire.detail.modeTree' | translate }}</button>
      @if (!offline()) {
        <button mat-tab-link type="button" class="mode-holes" [active]="mode() === 'holes'" (click)="modeChange.emit('holes')">{{ 'repertoire.detail.modeHoles' | translate }}</button>
        @if (repertoire().isOwner !== false) {
          <button mat-tab-link type="button" class="mode-edit" [active]="mode() === 'edit'" (click)="modeChange.emit('edit')">{{ 'common.edit' | translate }}</button>
        }
      }
    </nav>
    <!-- Die Ansicht selbst steht als Inhalt hier drin: Reiter und Feld gehören in dieselbe Vorlage. -->
    <mat-tab-nav-panel #panel><ng-content /></mat-tab-nav-panel>
  `,
  styles: [`
    :host { display: block; }
    .mode-tabs { margin-bottom: 12px; }
    /* Beim Lesen einer Linie gehört das Fenster Brett und Text. */
    .detail-header.off, .mode-tabs.off { display: none; }
    .detail-header { display: flex; justify-content: space-between; align-items: center; gap: 8px; min-height: 48px; margin-bottom: 4px; }
    .title-wrap { display: flex; align-items: center; gap: 4px; flex: 1 1 0; min-width: 0; }
    .back-btn { flex: none; margin-left: -8px; }
    .header-info { display: flex; flex-direction: column; min-width: 0; }
    .header-info h2 { margin: 0; max-width: 100%; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .subtitle { color: var(--mat-sys-on-surface-variant); font-size: .875rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .header-actions { display: flex; align-items: center; gap: 8px; flex: none; justify-content: flex-end; }
    .menu-label { padding: 6px 16px 2px; font-size: .75rem; font-weight: 500; color: var(--mat-sys-on-surface-variant); }
    /* Am Handy ein Symbolknopf, der Name steht im aria-label. */
    @media (max-width: 767.98px) {
      .header-actions { gap: 0; }
      .header-info h2 { font-size: 1.15rem; line-height: 1.3; }
      .train-label { display: none; }
      .header-actions .train-btn { min-width: 48px; padding: 0 12px; }
      .header-actions .train-btn mat-icon { margin: 0; }
    }
    /* Unter 320 px (Handy mit UI-Größe 125–200 %, DESIGN 3.7) bricht der Kopf um, statt aus dem Fenster zu ragen. */
    @media (max-width: 319.98px) {
      .detail-header { flex-wrap: wrap; }
      .title-wrap { flex: 1 1 100%; }
      .header-actions { flex-wrap: wrap; margin-left: auto; }
    }
  `],
})
export class RepertoireDetailHeadComponent {
  readonly repertoire = input.required<RepertoireDetail>();
  /** Aus der Adresse, gilt schon vor der Antwort des Servers. */
  readonly id = input.required<number>();
  readonly mode = input.required<ViewMode>();
  /** Eine Linie ist offen: Titel und Reiter machen ihr Platz. */
  readonly reading = input(false);
  readonly lineCount = input(0);
  /** Es gibt etwas abzufragen. */
  readonly hasContent = input(true);
  readonly offline = input(false);
  /** Eine gespeicherte Kopie lässt sich öffnen. */
  readonly copy = input(false);
  /** Was „Teilen“ weitergibt; `null` = kein Knopf. */
  readonly shareTarget = input<(() => RepertoireShareTarget | null) | null>(null);
  /** Die Linienliste, solange sie zu sehen ist. */
  readonly list = input<RepertoireLinesComponent | undefined>();

  readonly modeChange = output<ViewMode>();
  readonly openCopy = output<void>();
  /** „Neues Repertoire aus Auswahl…“ mit den markierten Linien als Vorauswahl. */
  readonly createSubset = output<string[]>();
}
