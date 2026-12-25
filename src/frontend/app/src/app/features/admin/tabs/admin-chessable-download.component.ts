import { Component, OnInit, OnDestroy, ChangeDetectionStrategy, ChangeDetectorRef, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatSelectModule } from '@angular/material/select';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatTooltipModule } from '@angular/material/tooltip';
import { IconLabelDirective } from '../../../shared/icon-label/icon-label.directive';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { catchError, exhaustMap, of, Subscription, timer } from 'rxjs';
import { SnackbarService } from '../../../core/snackbar.service';
import { HelpHintComponent } from '../../../shared/help-hint/help-hint.component';
import { LoadingSpinnerComponent } from '../../../shared/loading-spinner/loading-spinner.component';
import { LoadErrorComponent } from '../../../shared/load-error/load-error.component';
import { LatestRequest } from '../../../shared/latest-request.util';
import { ChessableService, ChessableCredentialedUser, ChessableCourse, ChessableImport, ChessableImportTarget, ChessableCourseInfo } from '../../chessable/chessable.service';
import { CHESSABLE_LINES_PER_MIN } from '../../chessable/chessable-progress.util';
import { apiErrorText } from '../../../core/api-error';

/**
 * Admin-Tab „Kurse von Usern holen": lädt im Namen eines Users (mit dessen Bearer) dessen
 * Chessable-Kursliste und importiert einzelne Kurse ins eigene Admin-Konto (Repertoire/Buch),
 * inkl. Größen-Schätzung + Live-Fortschritts-Polling. Aus <c>AdminComponent</c> ausgegliedert;
 * self-contained (nur ChessableService), lädt die User-Liste selbst beim Init.
 */
/** So viele Fehler in Folge verträgt die Nachfrage nach dem Fortschritt (alle 2,5 s), dann hört sie auf. */
export const DL_POLL_MAX_ERRORS = 20;

@Component({
  changeDetection: ChangeDetectionStrategy.Default,
  selector: 'app-admin-chessable-download',
  standalone: true,
  imports: [
    CommonModule, FormsModule, MatButtonModule, MatIconModule, MatFormFieldModule, MatSelectModule,
    MatCheckboxModule, MatTooltipModule, IconLabelDirective, MatSlideToggleModule, MatProgressSpinnerModule, TranslatePipe,
    HelpHintComponent, LoadingSpinnerComponent, LoadErrorComponent,
  ],
  templateUrl: './admin-chessable-download.component.html',
  styleUrl: './admin-chessable-download.component.scss',
})
export class AdminChessableDownloadComponent implements OnInit, OnDestroy {
  dlUsers: ChessableCredentialedUser[] = [];
  dlUsersLoading = false;
  dlShowExpired = false;
  dlTesting = false;
  dlSelectedUserId: number | null = null;
  dlCourses: ChessableCourse[] = [];
  dlHideLoaded = false;
  dlCoursesLoading = false;
  dlCoursesError: string | null = null;
  /** Letztes Laden der User-Liste gescheitert — bei leerer Liste statt „keine User mit Zugang" angezeigt. */
  dlUsersError = false;
  dlImports: Record<string, ChessableImport> = {};
  dlEstimates: Record<string, { info?: ChessableCourseInfo; loading: boolean; error?: string }> = {};
  private dlPollSubs: Record<string, Subscription> = {};
  /** Kursliste des GEWÄHLTEN Users: ein Wechsel bricht das Laden der vorigen ab — sonst stünden A's Kurse
   *  unter B, und „Importieren" holte sie mit B's Bearer. */
  private dlCoursesRequest = new LatestRequest();
  /** Admin-Seite OnPush + Angular 22: nach HTTP/Timer selbst markieren, sonst bleibt der Ladekreis stehen (UI-Sweep 10.11.2026). */
  private readonly cdr = inject(ChangeDetectorRef);

  constructor(
    private chessable: ChessableService,
    private snackbar: SnackbarService,
    private translate: TranslateService,
  ) {}

  ngOnInit(): void {
    this.loadDlUsers();
  }

  ngOnDestroy(): void {
    Object.values(this.dlPollSubs).forEach(s => s.unsubscribe());
  }

  loadDlUsers(): void {
    this.dlUsersLoading = true;
    this.chessable.getCredentialedUsersAdmin().subscribe({
      next: list => { this.dlUsers = list; this.dlUsersLoading = false; this.dlUsersError = false; this.cdr.markForCheck(); },
      error: () => { this.dlUsersLoading = false; this.dlUsersError = true; this.cdr.markForCheck(); },
    });
  }

  /** Der aktuell gewählte Download-User (oder undefined). */
  dlSelectedUser(): ChessableCredentialedUser | undefined {
    return this.dlUsers.find(u => u.userId === this.dlSelectedUserId);
  }

  /** Im Dropdown anzuzeigende User — ohne „auch abgelaufene" nur solche mit gültigem (nicht gesperrtem) Bearer. */
  dlVisibleUsers(): ChessableCredentialedUser[] {
    if (this.dlShowExpired) return this.dlUsers;
    return this.dlUsers.filter(u => !u.blocked);
  }

  /** „Auch abgelaufene anzeigen" umgeschaltet: ist der gewählte User nun ausgeblendet, Auswahl + Kursliste leeren. */
  onDlShowExpiredChange(): void {
    if (this.dlSelectedUserId != null && !this.dlVisibleUsers().some(u => u.userId === this.dlSelectedUserId)) {
      this.dlCoursesRequest.cancel();
      this.dlCoursesLoading = false;
      this.dlSelectedUserId = null;
      this.dlCourses = [];
      this.dlCoursesError = null;
    }
  }

  /** Anzuzeigende Kurse — bei aktivem „geladene ausblenden" ohne bereits als Repertoire/Buch importierte. */
  dlVisibleCourses(): ChessableCourse[] {
    if (!this.dlHideLoaded) return this.dlCourses;
    return this.dlCourses.filter(c => !c.importedRepertoire && !c.importedBook);
  }

  /** ADMIN: Bearer des gewählten Users testen — setzt bei Erfolg dessen Circuit-Breaker zurück und
   *  nimmt seine pausierten Importe wieder auf. */
  dlTestUser(): void {
    if (this.dlSelectedUserId == null) return;
    this.dlTesting = true;
    this.chessable.testUser(this.dlSelectedUserId).subscribe({
      next: r => {
        this.dlTesting = false;
        this.cdr.markForCheck();
        this.snackbar.info(this.translate.instant('chessable.testOk', { uid: r.uid, count: r.courseCount }));
        this.loadDlUsers(); // Blocked-Flag aktualisieren
      },
      error: err => {
        this.dlTesting = false;
        this.cdr.markForCheck();
        this.snackbar.info(apiErrorText(err, this.translate, 'chessable.testFailed'));
        this.loadDlUsers();
      },
    });
  }

  /** User gewählt → dessen Chessable-Kursliste laden. */
  onDlUserChange(): void {
    this.dlCoursesRequest.cancel();
    this.dlCoursesLoading = false;
    this.dlCourses = [];
    this.dlCoursesError = null;
    if (this.dlSelectedUserId != null) this.loadDlCourses(false);
  }

  loadDlCourses(refresh: boolean): void {
    if (this.dlSelectedUserId == null) return;
    this.dlCoursesLoading = true;
    this.dlCoursesError = null;
    this.dlCoursesRequest.run(this.chessable.getUserCoursesAdmin(this.dlSelectedUserId, refresh), {
      next: res => { this.dlCourses = res.courses; this.dlCoursesLoading = false; this.cdr.markForCheck(); },
      error: err => {
        this.dlCoursesError = apiErrorText(err, this.translate, 'admin.courseDl.loadError');
        this.dlCoursesLoading = false;
        this.cdr.markForCheck();
      },
    });
  }

  /** Geschätzte Rest-Holzeit (Min) eines laufenden Imports aus der bekannten Gesamt-Linienzahl;
   *  0 = unbekannt/fertig (Anzeige unterdrückt). Durchsatz: CHESSABLE_LINES_PER_MIN. */
  dlEtaMin(imp: ChessableImport): number {
    if (!imp.linesTotal || imp.linesTotal <= imp.linesDone) return 0;
    return Math.ceil((imp.linesTotal - imp.linesDone) / CHESSABLE_LINES_PER_MIN);
  }

  /** Geschätzte Holzeit (Min) aus einer Linienzahl; gecacht ⇒ 0 (quasi sofort). */
  estMinFromLines(totalLines: number): number {
    return Math.ceil(totalLines / CHESSABLE_LINES_PER_MIN);
  }

  /** On-demand: Gesamt-Linienzahl + grobe Zeit eines Kurses schätzen (1 getCourse-Call bzw. Cache). */
  dlEstimate(course: ChessableCourse): void {
    if (this.dlSelectedUserId == null) return;
    const bid = course.bid;
    if (this.dlEstimates[bid]?.loading) return;
    this.dlEstimates[bid] = { loading: true };
    this.chessable.estimateCourseForUser(this.dlSelectedUserId, bid).subscribe({
      next: info => { this.dlEstimates[bid] = { info, loading: false }; this.cdr.markForCheck(); },
      error: err => {
        this.dlEstimates[bid] = { loading: false, error: apiErrorText(err, this.translate, 'admin.courseDl.estimateError') };
        this.cdr.markForCheck();
      },
    });
  }

  dlImport(course: ChessableCourse, target: ChessableImportTarget): void {
    if (this.dlSelectedUserId == null) return;
    const bid = course.bid;
    this.dlImports[bid] = { ...(this.dlImports[bid] ?? {} as ChessableImport), status: 'running', phase: 'queued', bid, target } as ChessableImport;
    this.chessable.importForUserAdmin(this.dlSelectedUserId, bid, target, course.name).subscribe({
      next: imp => { this.dlImports[bid] = imp; this.cdr.markForCheck(); this.pollDlImport(bid, imp.id); },
      error: err => {
        delete this.dlImports[bid];
        this.cdr.markForCheck();
        this.snackbar.show(apiErrorText(err, this.translate, 'admin.courseDl.importError'), { duration: 3500 });
      },
    });
  }

  private pollDlImport(bid: string, id: number): void {
    this.dlPollSubs[bid]?.unsubscribe();
    let errors = 0;
    // exhaustMap: keine zweite Nachfrage, solange eine offen ist; ein Abmelden beendet auch die offene.
    this.dlPollSubs[bid] = timer(2500, 2500).pipe(
      exhaustMap(() => this.chessable.getImport(id).pipe(catchError(() => of(null)))),
    ).subscribe(imp => {
      if (!imp) {
        if (++errors < DL_POLL_MAX_ERRORS) return;
        this.dlPollSubs[bid]?.unsubscribe();
        delete this.dlPollSubs[bid];
        delete this.dlImports[bid];
        this.cdr.markForCheck();
        this.snackbar.show(this.translate.instant('common.loadFailed'));
        return;
      }
      errors = 0;
      this.dlImports[bid] = imp;
      // Nur bei ENDzuständen stoppen — 'paused' weiterpollen, sonst friert der Fortschritt ein,
      // wenn der Import (anderswo) fortgesetzt wird. Angeglichen an die Haupt-Chessable-Komponente.
      const terminal = imp.status === 'completed' || imp.status === 'failed' || imp.status === 'cancelled';
      if (terminal) { this.dlPollSubs[bid]?.unsubscribe(); delete this.dlPollSubs[bid]; }
      // Erfolgreich → das passende „erledigt"-Flag am Kurs setzen (Button verschwindet, Badge
      // erscheint — wie beim normalen Chessable-Feature) und den Live-Status entfernen.
      if (imp.status === 'completed') {
        const course = this.dlCourses.find(c => c.bid === bid);
        if (course) {
          if (imp.target === 'book') course.importedBook = true; else course.importedRepertoire = true;
        }
        delete this.dlImports[bid];
      }
      this.cdr.markForCheck();
    });
  }
}
