import { Component, EventEmitter, OnInit, Output, ChangeDetectionStrategy, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatSelectModule } from '@angular/material/select';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { MenuService } from '../../core/menu.service';
import { SnackbarService } from '../../core/snackbar.service';
import { HelpHintComponent } from '../../shared/help-hint/help-hint.component';
import { LoadErrorComponent } from '../../shared/load-error/load-error.component';
import { LoadingSpinnerComponent } from '../../shared/loading-spinner/loading-spinner.component';
import { TrainingGoalService, ChessableCourseSummary, ChessableTheme } from './training-goals.service';
import { formatDuration } from './duration.util';

/**
 * Karte „Chessable-Kurse: History + manuelle Themen-Zuordnung": listet die Chessable-Trainingszeit je
 * Kurs und erlaubt, jedem Kurs ein Thema (Eröffnung/Mittelspiel/Endspiel/Taktik) zuzuordnen. Aus
 * <c>TrainingGoalsComponent</c> ausgegliedert; lädt die Kursliste selbst und meldet Themen-Änderungen
 * über <c>(changed)</c>, weil sie die Themen-Aufschlüsselung des Eltern-Containers beeinflussen.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.Default,
  selector: 'app-chessable-themes-card',
  standalone: true,
  imports: [
    CommonModule, FormsModule, RouterLink, MatButtonModule, MatCardModule, MatCheckboxModule, MatFormFieldModule, MatSelectModule, MatTooltipModule,
    TranslatePipe, HelpHintComponent, LoadErrorComponent, LoadingSpinnerComponent,
  ],
  templateUrl: './chessable-themes-card.component.html',
  styles: [`
    /* Karten-Rhythmus: die Host-Elemente der Karten-Kindkomponenten bekommen den Abstand selbst —
       das mat-card-margin der Elternseite ist kapselungsbedingt wirkungslos, wodurch
       die letzten drei Karten der Trainingsziele stumpf aneinanderstießen (0px Abstand). */
    :host { display: block; margin-bottom: 16px; }
    /* Abstand zwischen Kartentitel und Inhalt wie auf der Seite darum (d14-rk-trainingsziele-titel-klebt). */
    mat-card-header + mat-card-content { padding-top: 8px; }
    .muted { color: color-mix(in srgb, var(--rh-ink) 60%, transparent); font-style: italic; }
    .filter-toggle { display: inline-flex; align-items: center; min-height: 44px; }
    .empty-state { display: flex; flex-direction: column; align-items: center; gap: 8px; text-align: center; padding: 2rem 1rem; }
    .empty-state p { margin: 0; max-width: 60ch; }
    .course-list { list-style: none; padding: 0; margin: 8px 0 0; }
    .course-list li { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; padding: 8px 0; border-bottom: 1px solid color-mix(in srgb, currentColor 8%, transparent); }
    .course-list .c-main { flex: 1; min-width: 160px; display: flex; flex-direction: column; }
    .course-list .c-name { font-weight: 600; overflow-wrap: anywhere; }
    .course-list .c-id { font-size: .72rem; color: color-mix(in srgb, var(--rh-ink) 60%, transparent); }
    .course-list .c-time { white-space: nowrap; font-variant-numeric: tabular-nums; }
    .course-list .c-time .unit { color: color-mix(in srgb, var(--rh-ink) 60%, transparent); font-size: .8em; }
    .course-list .c-lines { color: color-mix(in srgb, var(--rh-ink) 60%, transparent); font-size: .85em; }
    .course-list .c-auto { font-size: .75rem; color: color-mix(in srgb, var(--rh-ink) 60%, transparent); }
    .course-list .c-unassigned { font-size: .72rem; padding: 2px 8px; border-radius: 999px; background: color-mix(in srgb, var(--rh-warn) 18%, transparent); color: var(--rh-warn); }
    .course-list .c-theme { width: 190px; }
    .course-list .c-theme mat-form-field { margin-bottom: -1.25em; }
  `],
})
export class ChessableThemesCardComponent implements OnInit {
  /** Feuert nach einer Themen-Zuordnung → Eltern lädt Themen-Aufschlüsselung/History neu. */
  @Output() changed = new EventEmitter<void>();

  readonly chessableThemes: ChessableTheme[] = ['Opening', 'Middlegame', 'Endgame', 'Tactics'];
  chessableCourses: ChessableCourseSummary[] = [];
  chessableUnassignedOnly = false;
  loadingCourses = false;
  loadError: unknown = null;
  /** Erst mit der Antwort neu bestimmt: das angeklickte Kästchen bleibt beim Nachladen stehen und behält den Fokus. */
  showFilter = false;
  savingCourseId: string | null = null;

  private readonly menu = inject(MenuService);

  constructor(
    private service: TrainingGoalService,
    private snackbar: SnackbarService,
    private translate: TranslateService,
  ) {}

  /** /chessable trägt menuGuard — ohne den Menüpunkt führte „RepCheck holen“ nur zurück. */
  get canGetRepCheck(): boolean { return this.menu.isVisible('chessable'); }

  ngOnInit(): void {
    this.loadChessableCourses();
  }

  durValue(seconds: number): string { return formatDuration(seconds, this.translate.currentLang()).value; }
  durUnit(seconds: number): string { return formatDuration(seconds, this.translate.currentLang()).unitKey; }

  loadChessableCourses(): void {
    this.loadingCourses = true;
    this.loadError = null;
    this.service.listChessableCourses(this.chessableUnassignedOnly).subscribe({
      next: list => {
        this.chessableCourses = list;
        this.showFilter = list.length > 0 || this.chessableUnassignedOnly;
        this.loadingCourses = false;
      },
      error: e => { this.loadError = e ?? true; this.loadingCourses = false; },
    });
  }

  toggleUnassignedFilter(on: boolean): void {
    this.chessableUnassignedOnly = on;
    this.loadChessableCourses();
  }

  /** mat-select-Wert je Kurs: das manuell zugeordnete Thema (Großschreibung) oder null. */
  /** ⌀-Zeit je abgeschlossener Linie, hübsch formatiert (m:ss ab 60 s). */
  secPerLine(c: ChessableCourseSummary): string {
    if (!c.totalLines) return '';
    const s = Math.round(c.totalSeconds / c.totalLines);
    if (s < 60) return `⌀ ${s} s`;
    const m = Math.floor(s / 60);
    const rest = (s % 60).toString().padStart(2, '0');
    return `⌀ ${m}:${rest} min`;
  }

  selectedTheme(c: ChessableCourseSummary): ChessableTheme | null {
    if (!c.assignedTheme) return null;
    return (c.assignedTheme.charAt(0).toUpperCase() + c.assignedTheme.slice(1)) as ChessableTheme;
  }

  /** Thema eines Kurses setzen (null = manuelle Zuordnung entfernen); lädt die Liste + meldet Änderung. */
  assignTheme(c: ChessableCourseSummary, theme: ChessableTheme | null): void {
    this.savingCourseId = c.courseId;
    const req = theme
      ? this.service.setChessableCourseTheme(c.courseId, theme)
      : this.service.clearChessableCourseTheme(c.courseId);
    req.subscribe({
      next: () => {
        this.savingCourseId = null;
        this.snackbar.success(this.translate.instant('trainingGoals.chessable.saved'));
        this.loadChessableCourses();   // eigene Liste aktualisieren
        this.changed.emit();           // Eltern: Themen-Aufschlüsselung/History neu laden
      },
      error: () => { this.savingCourseId = null; this.snackbar.warn(this.translate.instant('trainingGoals.error')); },
    });
  }
}
