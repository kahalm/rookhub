import { Component, Input, Output, EventEmitter, ChangeDetectionStrategy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { IconLabelDirective } from '../../shared/icon-label/icon-label.directive';
import { TranslatePipe } from '@ngx-translate/core';
import { PuzzleTagsComponent } from './puzzle-tags.component';
import { SendToWorksheetComponent } from '../worksheets/send-to-worksheet.component';
import { CourseTranslateMenuComponent } from '../courses/course-translate-menu.component';

/**
 * DIE eine Aktionszeile unter der Status-Card — für alle drei Puzzle-Modi (Standard/Endless/
 * Buch-Kurs-Daily). Ersetzt die früheren Einzel-Karten/-Zeilen (Rating-Card, „Letztes
 * ansehen/lieben", Endlos-Knopf, Bottom-Actions): sichtbar bleiben Rating + Tags-Toggle,
 * kontextuelle Knöpfe des Modus (ng-content, z. B. „An Freund schicken" nach dem Lösen) und
 * Teilen; alles Seltene (Letztes ansehen/lieben, Endlos-Modus, Einstellungen) liegt im ⋮-Menü.
 *
 * UI-Welle 2 (docs/todo-archiv.md „Überladung"): pro Screen eine primäre Aktion, Rest gestuft.
 */
@Component({
  selector: 'app-puzzle-action-bar',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    CommonModule, MatButtonModule, MatIconModule, MatMenuModule, MatTooltipModule, IconLabelDirective,
    TranslatePipe, PuzzleTagsComponent, SendToWorksheetComponent, CourseTranslateMenuComponent,
  ],
  template: `
    <div class="pab-row">
      @if (rating !== null) {
        <span class="pab-rating" [matTooltip]="ratingLabelKey | translate">
          <mat-icon inline>star</mat-icon>{{ rating }}
        </span>
      }
      @if (levelText) { <span class="pab-level">{{ levelText }}</span> }
      <app-puzzle-tags [tags]="tags" />
      <ng-content />
      <!-- Teilen + ⋮ als EINE Einheit rechts: bricht die Zeile, wandern beide zusammen — das ⋮ steht nie allein
           in einer Zeile (a1-rk-puzzle-menue-allein-tablet, DESIGN 5.5). -->
      <span class="pab-actions">
        <button mat-icon-button class="pab-share" (click)="shareClicked.emit()"
                [appIconLabel]="shareLabelKey | translate">
          <mat-icon>share</mat-icon>
        </button>
        <button mat-icon-button class="pab-more" [matMenuTriggerFor]="moreMenu"
                [appIconLabel]="'common.showMore' | translate">
          <mat-icon>more_vert</mat-icon>
        </button>
      </span>
      <mat-menu #moreMenu="matMenu" class="nav-main-menu">
        @if (hasLast) {
          <button mat-menu-item (click)="reviewLastClicked.emit()">
            <mat-icon>history</mat-icon><span>{{ reviewLastKey | translate }}</span>
          </button>
        }
        @if (hasLast && canLoveLast) {
          <button mat-menu-item class="pab-love" [class.pab-loved]="lastLoved"
                  (click)="loveLastClicked.emit()">
            <mat-icon>{{ lastLoved ? 'favorite' : 'favorite_border' }}</mat-icon>
            <span>{{ (lastLoved ? 'favorites.unloveLast' : 'favorites.loveLast') | translate }}</span>
          </button>
        }
        @if (hasLast && canWorksheetLast) {
          <!-- Neben dem Herz: dasselbe Puzzle aufs Aufgabenblatt (Zwischenablage o. benanntes Blatt). -->
          <app-send-to-worksheet labelKey="worksheets.send.lastPuzzle"
                                 (pick)="worksheetLastPicked.emit($event)" />
        }
        @if (showEndless) {
          <button mat-menu-item (click)="endlessClicked.emit()">
            <mat-icon>all_inclusive</mat-icon><span>{{ 'puzzles.actions.endlessMode' | translate }}</span>
          </button>
        }
        @if (solveModeChoice) {
          <!-- Spielweise umschalten: wirkt ab dem nächsten Puzzle (siehe toggleSolveMode). -->
          <button mat-menu-item (click)="solveModeToggle.emit()">
            <mat-icon>{{ solveModeChoice === 'easy' ? 'pan_tool' : 'psychology' }}</mat-icon>
            <span>{{ 'solveMode.switch' | translate }}:
              {{ (solveModeChoice === 'easy' ? 'solveMode.easy' : 'solveMode.training') | translate }}</span>
          </button>
        }
        @if (translateBookId) {
          <!-- Kurs-Löser: Übersetzung des Kurses anfordern, ohne das Brett zu verlassen. -->
          <app-course-translate-menu [bookId]="translateBookId" />
        }
        <button mat-menu-item (click)="settingsClicked.emit()">
          <mat-icon>settings</mat-icon><span>{{ 'puzzles.settings.title' | translate }}</span>
        </button>
      </mat-menu>
    </div>
  `,
  styles: [`
    /* b1-rk-puzzle-teilen-eigene-zeile: die Zeile ist Container „pab“ — wird sie schmal (Seitenspalte 396 px, Handy),
       zeigt „An Freund schicken“ (challenge-friends) nur noch sein Symbol, damit Teilen + ⋮ in der Zeile bleiben. */
    .pab-row {
      container: pab / inline-size;
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 0.25rem 0.5rem;
      padding: 0 0.25rem;
    }
    .pab-rating {
      display: inline-flex;
      align-items: center;
      gap: 2px;
      font-weight: 600;
      white-space: nowrap;
    }
    .pab-level {
      font-size: 0.85em;
      color: color-mix(in srgb, var(--rh-ink) 60%, transparent);
      white-space: nowrap;
    }
    .pab-actions { display: inline-flex; align-items: center; flex: none; margin-left: auto; }
    .pab-loved mat-icon { color: #e91e63; }
  `],
})
export class PuzzleActionBarComponent {
  /** Puzzle-Rating als Zahl; null = keine Rating-Pille (Endless zeigt es schon in den Quick-Stats). */
  @Input() rating: number | null = null;
  /** Tooltip-Key der Rating-Pille. */
  @Input() ratingLabelKey = 'puzzles.info.rating';
  /** Optionaler Zusatztext neben dem Rating (z. B. Level-Fenster). */
  @Input() levelText = '';
  /** Space-separierter Themen-String — rendert den vorhandenen Tags-Toggle (leer = nichts). */
  @Input() tags = '';
  /** Gibt es ein „letztes gelöstes Puzzle" (⋮: ansehen/lieben)? */
  @Input() hasLast = false;
  /** Darf der User das letzte Puzzle lieben (eingeloggt, Modus erlaubt Favoriten)? */
  @Input() canLoveLast = false;
  @Input() lastLoved = false;
  /** Darf das letzte Puzzle aufs Aufgabenblatt (eingeloggt — Blätter liegen am Server)? */
  @Input() canWorksheetLast = false;
  /** ⋮-Eintrag „Endlos-Modus" (nur Standard-Puzzle). */
  @Input() showEndless = false;
  @Input() shareLabelKey = 'solver.actions.share';
  @Input() reviewLastKey = 'solver.actions.reviewLast';

  /** Gewählte Spielweise des Bereichs — `null` blendet den Umschalter aus (Bereiche ohne
   *  Spielweisen-Abfrage, z. B. geteiltes Einzel-Puzzle mit fester Ansicht). */
  @Input() solveModeChoice: 'training' | 'easy' | null = null;
  /** Kurs, dessen Übersetzung das ⋮-Menü anbietet („Übersetzung anfordern"); `null` = kein Eintrag. */
  @Input() translateBookId: number | null = null;

  @Output() shareClicked = new EventEmitter<void>();
  /** ⋮-Eintrag „Spielweise" geklickt (Umschalten Training ↔ Einfach). */
  @Output() solveModeToggle = new EventEmitter<void>();
  @Output() settingsClicked = new EventEmitter<void>();
  @Output() reviewLastClicked = new EventEmitter<void>();
  @Output() loveLastClicked = new EventEmitter<void>();
  /** Ziel des Aufgabenblatts: `null` = Zwischenablage, sonst die Blatt-ID. */
  @Output() worksheetLastPicked = new EventEmitter<number | null>();
  @Output() endlessClicked = new EventEmitter<void>();
}
