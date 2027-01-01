import { Component, DestroyRef, inject, OnInit, ChangeDetectionStrategy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { MatCardModule } from '@angular/material/card';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatListModule } from '@angular/material/list';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { IconLabelDirective } from '../../shared/icon-label/icon-label.directive';
import { CdkDragDrop, DragDropModule, moveItemInArray } from '@angular/cdk/drag-drop';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { forkJoin, of, timer } from 'rxjs';
import { catchError, distinctUntilChanged, filter, map, switchMap, take } from 'rxjs/operators';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AuthService } from '../../core/auth.service';
import { Subscription } from '../../core/models';
import { DashboardService, DashboardCourse } from '../../core/dashboard.service';
import { DashboardCacheService, DashboardSnapshot } from '../../core/dashboard-cache.service';
import { DashboardLayoutService } from '../../core/dashboard-layout.service';
import { MenuService } from '../../core/menu.service';
import { InAppNotificationService } from '../../core/in-app-notification.service';
import { FavoritesService } from '../../core/favorites.service';
import { ChessableService, ChessableAdminImport } from '../chessable/chessable.service';
import { chessableQueueLabel } from '../chessable/chessable-progress.util';
import { SnackbarService } from '../../core/snackbar.service';
import { ConfirmService } from '../../shared/confirm-dialog/confirm-dialog.component';
import { ActivityTimerTileComponent } from '../training-goals/activity-timer-tile.component';
import { GoldIconComponent } from '../../shared/gold-icon/gold-icon.component';
import { GoldIconName } from '../../shared/gold-icon/gold-icons';
import { formatPct } from '../../shared/format/pct';
import { CountPipe } from '../../shared/format/count';
import { activeWoodpeckerPlan, shownCycle, WoodpeckerPlan, WoodpeckerService } from '../woodpecker/woodpecker.service';
import { WoodpeckerTileComponent } from './woodpecker-tile.component';
import { HandoffService } from '../../core/handoff.service';
import { YearReviewEntryComponent } from '../year-review/year-review-entry.component';
import { reviewSeasonYear } from '../year-review/year-review.service';

/** Zwischenstand samt Woodpecker-Plan: der Typ bleibt hier, weil `core/` nichts aus `features/` importiert (F8-013);
 *  der Cache speichert das Objekt als JSON, Felder kommen unverändert zurück. Fehlt das Feld (älterer Snapshot) = unbekannt. */
type DashboardSnapshotWithWoodpecker = DashboardSnapshot & { woodpeckerPlan?: WoodpeckerPlan | null };

/** Ein Schnellzugriff-Button auf einer Kachel: Router-Ziel (`link`) ODER ein Sprung auf eine andere Oberfläche (`action`). */
interface TileButton { labelKey: string; link?: string; action?: () => void; }

/**
 * Untertitel einer Kachel: ein Schlüssel, oder mehrere Angaben (`parts`), die das Template mit „ · “ als `::before`
 * der folgenden Angabe trennt (DESIGN 5.13) — der Trenner steht so nie im Übersetzungstext und hängt beim Umbruch
 * nie allein am Zeilenende (UI-Sweep b1, b1-rk-dash-puzzles-pipe).
 */
export interface TileSubtitle {
  key: string;
  params?: Record<string, unknown>;
  parts?: { key: string; params?: Record<string, unknown> }[];
}

/** Definition einer Dashboard-Kachel (Modul). Inhalt/Eignung/Untertitel werden lazy ausgewertet. */
interface TileDef {
  id: string;
  icon: GoldIconName;
  titleKey: string;
  /** Ob die Kachel für diesen Nutzer überhaupt in Frage kommt (Menü-Sichtbarkeit / Admin). */
  eligible: () => boolean;
  /** Untertitel-i18n-Key + optionale Parameter (z. B. Zähler), live ausgewertet. */
  subtitle: () => TileSubtitle;
  buttons: TileButton[];
}

/** Kuratierter Standard (UI-Welle 3): nur der Trainings-Kern ist anfänglich sichtbar —
 *  Puzzles, Punktepartie, Wochenpost, angepinnte Kurse, Woodpecker, Kurse, Trainingsziele. Alles andere (auch
 *  Repertoires/Bestenlisten) ist über „Anpassen" zuschaltbar; wer schon personalisiert
 *  hat, behält seinen gespeicherten Stand.
 *
 *  Die Punktepartie steht hier, weil sie seit 0.459.0 OHNE Anmeldung läuft und damit zum Einstieg
 *  gehört — genau wie die Puzzles. Die Regel „neue Features kommen NICHT in DEFAULT_VISIBLE" gilt
 *  weiter; sie hat hier eine bewusste Ausnahme bekommen, keine stillschweigende.
 *
 *  Zweite bewusste Ausnahme (0.955.0): Woodpecker. Die Kachel folgt dem Muster der angepinnten Kurse — sie erscheint
 *  nur, wenn der Nutzer ein LAUFENDES Training hat (sonst nur im Anpassen-Modus), drängt sich also niemandem auf, der
 *  das Training nicht selbst angelegt hat; wer es angelegt hat, soll es ohne „Anpassen“ auf der Startseite sehen.
 *
 *  Dritte bewusste Ausnahme (0.983.0): LeagueHub. Die Kachel gibt es nur für Konten mit dem Recht `league.view`
 *  (Nutzerwunsch: wer Zugriff hat, sieht sie ohne „Anpassen“); allen anderen bleibt sie ganz verborgen. Sie steht am
 *  Ende, hinter dem Trainings-Kern. */
const DEFAULT_VISIBLE = [
  'puzzles', 'guess', 'weekly', 'pinnedCourses', 'woodpecker', 'courses', 'trainingGoals', 'leagueHub',
];
/** Kanonische Reihenfolge ALLER bekannten Kacheln: Standard-sichtbare zuerst, Rest dahinter
 *  (der Rest ist im Standard ausgeblendet, im Bearbeitungsmodus aber zuschaltbar). */
const DEFAULT_ORDER = [
  ...DEFAULT_VISIBLE,
  'repertoires', 'leaderboards',
  'activityTimer', 'favorites', 'friends', 'games', 'stats', 'analysis', 'messages', 'chessableQueue',
];
/** Im Standard ausgeblendete Kacheln (alles außer DEFAULT_VISIBLE). */
const DEFAULT_HIDDEN = DEFAULT_ORDER.filter(id => !DEFAULT_VISIBLE.includes(id));

@Component({
  changeDetection: ChangeDetectionStrategy.Default,
  selector: 'app-dashboard',
  standalone: true,
  imports: [
    GoldIconComponent, CommonModule, RouterModule, MatCardModule, MatButtonModule, MatIconModule,
    MatListModule, MatProgressBarModule, IconLabelDirective, DragDropModule, TranslatePipe,
    ActivityTimerTileComponent, WoodpeckerTileComponent, YearReviewEntryComponent, CountPipe,
  ],
  template: `
    <div class="dashboard">
      <div class="header">
        <h1>{{ 'dashboard.welcome' | translate:{ username: auth.currentUser?.username } }}</h1>
        <div class="header-actions">
          @if (editing) {
            <button mat-button (click)="applyDefault()">
              <mat-icon>restart_alt</mat-icon> {{ 'dashboard.edit.default' | translate }}
            </button>
            <button mat-flat-button color="primary" (click)="toggleEdit()">
              <mat-icon>done</mat-icon> {{ 'dashboard.edit.done' | translate }}
            </button>
          } @else {
            <button mat-stroked-button (click)="toggleEdit()">
              <mat-icon>tune</mat-icon> {{ 'dashboard.edit.customize' | translate }}
            </button>
          }
        </div>
      </div>

      @if (editing) {
        <p class="edit-hint">{{ 'dashboard.edit.hint' | translate }}</p>
      }

      @if (reviewYear && !editing) { <app-year-review-entry [year]="reviewYear" /> }

      <div class="dashboard-grid" [class.grid-editing]="editing"
           cdkDropList cdkDropListOrientation="mixed" [cdkDropListDisabled]="!editing" (cdkDropListDropped)="drop($event)">
        @for (tile of visibleTiles; track tile.id; let first = $first; let last = $last) {
          @let sub = tile.subtitle();
          <!-- UI-Sweep 2026-10-11 (r2-rk-dash-stretch): ab zwei angepinnten Kursen geht die Kachel über die volle
               Breite (Kurse nebeneinander) — sonst streckte sie die Nachbarkacheln ihrer Rasterzeile auf ~440 px. -->
          <!-- Ganze Kachel klickbar (DESIGN 5.2): die Fläche gehört der ersten Aktion der Kachel (Woodpecker: siehe
               woodpecker-tile). Nicht im Anpassen-Modus (dort Griff, Auf/Ab, Auge) und nicht bei den Sammel-Kacheln:
               bei den angepinnten Kursen ist jede Kurs-Zeile selbst die Einheit, die Uhr-Kachel hat kein Sprungziel. -->
          <mat-card cdkDrag [cdkDragDisabled]="!editing" [class.rh-tile]="!editing && wholeTile(tile)"
                    [class.tile-off]="editing && !isEnabled(tile)" [class.tile-editing]="editing"
                    [class.tile-wide]="tile.id === 'pinnedCourses' && pinnedCourses.length > 1">
            @if (editing) {
              <!-- Transparentes Schild: fängt NUR Klicks auf den Kachel-Buttons ab (keine
                   versehentliche Navigation). Bewusst KEIN cdkDragHandle mehr — sonst fängt es
                   auf dem Handy jede Berührung als Drag ab und die Seite lässt sich nicht scrollen.
                   Gezogen wird ausschließlich am dedizierten Griff in den Steuerelementen. -->
              <div class="tile-shield"></div>
              <div class="tile-controls">
                <button mat-icon-button class="tc-btn tc-drag" cdkDragHandle
                        [appIconLabel]="'dashboard.edit.dragAria' | translate">
                  <mat-icon>drag_indicator</mat-icon>
                </button>
                <button mat-icon-button class="tc-btn" [disabled]="first" (click)="moveUp(tile)"
                        [appIconLabel]="'dashboard.edit.moveUp' | translate">
                  <mat-icon>arrow_upward</mat-icon>
                </button>
                <button mat-icon-button class="tc-btn" [disabled]="last" (click)="moveDown(tile)"
                        [appIconLabel]="'dashboard.edit.moveDown' | translate">
                  <mat-icon>arrow_downward</mat-icon>
                </button>
                <button mat-icon-button class="tc-btn tc-eye" (click)="toggle(tile)"
                        [appIconLabel]="(isEnabled(tile) ? 'dashboard.edit.hideAria' : 'dashboard.edit.showAria') | translate">
                  <mat-icon>{{ isEnabled(tile) ? 'visibility' : 'visibility_off' }}</mat-icon>
                </button>
              </div>
            }
            <mat-card-header>
              <app-gold-icon mat-card-avatar [name]="tile.icon" [size]="40" />
              <mat-card-title>{{ tile.titleKey | translate }}</mat-card-title>
              @if (sub.parts; as parts) {
                <mat-card-subtitle>@for (p of parts; track p.key; let pFirst = $first) {@if (!pFirst) {&ngsp;}<span class="sub-part">{{ p.key | translate:p.params }}</span>}</mat-card-subtitle>
              } @else {
                <mat-card-subtitle>{{ sub.key | translate:sub.params }}</mat-card-subtitle>
              }
            </mat-card-header>
            @if (tile.id === 'pinnedCourses') {
              <mat-card-content class="pinned-courses">
                @if (pinnedCourses.length === 0) {
                  <p class="pinned-empty">{{ 'dashboard.pinnedCourses.empty' | translate }}</p>
                } @else {
                  @for (c of pinnedCourses; track c.bookId) {
                    @let done = c.puzzleCount > 0 && c.solvedCount >= c.puzzleCount;
                    <!-- Die Kurs-Zeile ist als Ganzes klickbar: Ziel = der Name (Kurs-Detailseite), die zwei
                         Start-Knöpfe bleiben eigene Ziele (DESIGN 5.2). -->
                    <div class="pinned-course" [class.rh-tile]="!editing">
                      <div class="pc-header">
                        <!-- Name klickbar → Kurs-Detailseite (Kapitel-Verwaltung/Metadaten). -->
                        <a class="pc-name rh-tile-target" [routerLink]="['/courses', c.bookId]"
                           [title]="c.displayName">{{ c.displayName }}</a>
                        <span class="pc-prog" [class.pc-prog-done]="done">
                          @if (done) { <mat-icon class="pc-done-icon">emoji_events</mat-icon> }
                          {{ c.solvedCount | count }}/{{ c.puzzleCount | count }}
                        </span>
                      </div>
                      <mat-progress-bar class="pc-bar" mode="determinate" [value]="c.progressPercent"></mat-progress-bar>
                      <div class="pc-actions">
                        <button mat-flat-button color="primary" class="pc-btn pc-btn-primary"
                                [routerLink]="['/courses', c.bookId, 'sequential']" [disabled]="c.puzzleCount === 0">
                          <mat-icon>format_list_numbered</mat-icon>{{ 'courses.sequential' | translate }}
                        </button>
                        <button mat-stroked-button class="pc-btn"
                                [routerLink]="['/courses', c.bookId, 'random']" [disabled]="c.puzzleCount === 0">
                          <mat-icon>shuffle</mat-icon>{{ 'courses.random' | translate }}
                        </button>
                      </div>
                    </div>
                  }
                }
              </mat-card-content>
              <mat-card-actions>
                <a mat-button routerLink="/courses">{{ 'dashboard.pinnedCourses.viewAll' | translate }}</a>
              </mat-card-actions>
            } @else if (tile.id === 'woodpecker') {
              <app-woodpecker-tile [plan]="woodpeckerPlan" (planChange)="setWoodpeckerPlan($event)" />
            } @else if (tile.id === 'activityTimer') {
              <mat-card-content>
                <app-activity-timer-tile></app-activity-timer-tile>
              </mat-card-content>
            } @else {
              <mat-card-actions>
                @for (b of tile.buttons; track b.labelKey; let firstBtn = $first) {
                  @if (b.action; as act) {
                    <!-- Sprung auf eine andere Oberfläche (LeagueHub): Knopf statt Link, der Einmal-Code entsteht erst
                         beim Klick; das Symbol sagt, dass man RookHub verlässt (wie im Menü). -->
                    <button mat-button class="tile-jump" [class.rh-tile-target]="firstBtn" (click)="act()">
                      <mat-icon>open_in_new</mat-icon>{{ b.labelKey | translate }}
                    </button>
                  } @else {
                    <!-- Echte Links (Mittelklick, „in neuem Tab öffnen“); der erste trägt die Fläche der Kachel. -->
                    <a mat-button [class.rh-tile-target]="firstBtn" [routerLink]="b.link">{{ b.labelKey | translate }}</a>
                  }
                }
              </mat-card-actions>
            }
          </mat-card>
        }
      </div>

      @if (auth.has('chessable.admin') && chessableActive.length > 0) {
        <h2>{{ 'dashboard.chessableQueue.heading' | translate }}</h2>
        <mat-list>
          @for (imp of chessableActive; track imp.id) {
            <mat-list-item class="imp-row">
              <mat-icon matListItemIcon>cloud_download</mat-icon>
              <span matListItemTitle class="imp-name" [title]="imp.courseName || imp.bid">{{ imp.courseName || imp.bid }}</span>
              <span matListItemLine class="imp-meta rh-dots"><span>{{ imp.username }}</span><span>{{ imp.statusLabel }}</span></span>
              <button mat-icon-button color="warn" matListItemMeta (click)="cancelChessableImport(imp)"
                      [appIconLabel]="'dashboard.chessableQueue.cancel' | translate">
                <mat-icon>cancel</mat-icon>
              </button>
            </mat-list-item>
          }
        </mat-list>
      }

      @if (subscriptions.length > 0) {
        <h2>{{ 'dashboard.subscribedTournaments' | translate }}</h2>
        <mat-list>
          @for (sub of subscriptions; track sub.id) {
            <a mat-list-item [routerLink]="['/tournaments', sub.crawlerTournamentId]" class="tournament-link">
              <mat-icon matListItemIcon>emoji_events</mat-icon>
              <span matListItemTitle>{{ sub.tournamentName }}</span>
              <span matListItemLine>{{ 'dashboard.subscribedAt' | translate:{ date: (sub.subscribedAt | date) } }}</span>
            </a>
          }
        </mat-list>
      }
    </div>
  `,
  styles: [`
    .dashboard { padding: 2rem; max-width: 1200px; margin: 0 auto; }
    /* UI-Sweep u1 (u1-rk-dashboard-5spalten): Breitbild-Stufe ab 2400 px (DESIGN 4.1) — 5 Kachelspalten statt 3 in
       1 200 px; darunter bleibt die Breite unverändert. */
    @media (min-width: 2400px) {
      .dashboard { max-width: min(var(--page-max-width-wide, 1880px), 96vw); }
    }
    .header { display: flex; align-items: center; justify-content: space-between; gap: 1rem; flex-wrap: wrap; }
    .header-actions { display: flex; gap: 0.5rem; }
    .header-actions button mat-icon { margin-right: 0.25rem; }
    .edit-hint { color: color-mix(in srgb, var(--rh-ink) 60%, transparent); margin: 0.75rem 0 0.5rem; }
    .dashboard-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(300px, 100%), 1fr)); gap: 1rem; margin: 1rem 0; }
    /* b1-rk-dash-raster-angepinnte-kurse: ab 2400 px feste 5 Spuren — die volle Zeile der Kurs-Kachel hielt sonst alle
       auto-fit-Spuren offen (6 schmale Spalten statt 5, Zeilen endeten halb). Steht HINTER der Grundregel (gleiche
       Spezifität — davor gewann auto-fit, Nachprüfung b1). */
    @media (min-width: 2400px) {
      .dashboard-grid { grid-template-columns: repeat(5, minmax(0, 1fr)); }
    }
    /* b1-rk-dash-puzzles-pipe (DESIGN 5.13): Trenner „ · “ als ::before der folgenden Angabe; das Leerzeichen davor
       steht im Markup (&ngsp;), dort bricht die Zeile — der Punkt beginnt dann die neue Zeile, hängt nie am Ende. */
    .sub-part + .sub-part::before { content: '· '; }
    /* Kacheln einer Rasterzeile sind gleich hoch (stretch), die Aktionszeile sitzt am Kartenboden — sonst stehen
       „Spielen“ und „Puzzles lösen“ verschieden tief, sobald eine Beschreibung zweizeilig ist (UI-Review dash-links).
       Bewusst kein grid-auto-rows: 1fr — die Kurs-Kachel ist hoch und zöge jede Zeile mit. */
    .dashboard-grid { align-items: stretch; }
    .dashboard-grid > mat-card { display: flex; flex-direction: column; }
    .dashboard-grid > mat-card > mat-card-actions { margin-top: auto; }
    /* UI-Sweep a1 (a1-rk-dash-puzzles-knoepfe-umbruch): Knöpfe brechen als Ganzes in die nächste Zeile statt in sich
       (schmale Kachel der 5-Spalten-Breitstufe); (a1-rk-dash-play-versatz) ohne Material-Mindestbreite, damit ein
       kurzes Wort („Play“) nicht zentriert eingerückt steht — linksbündig wie die Nachbarkacheln. */
    .dashboard-grid > mat-card > mat-card-actions { flex-wrap: wrap; }
    .dashboard-grid > mat-card > mat-card-actions > button, .dashboard-grid > mat-card > mat-card-actions > a { min-width: 0; white-space: nowrap; }
    /* UI-Sweep 2026-10-11 (r2-rk-dash-stretch): die hohe Kachel steht allein in ihrer Zeile, die Kurse darin im Raster. */
    .dashboard-grid > mat-card.tile-wide { grid-column: 1 / -1; }
    /* b1-rk-dash-raster-angepinnte-kurse: kleine Kacheln füllen die Lücke vor der breiten Kurs-Kachel (Tablet: sonst
       „Wochenpost“ allein mit leerer Zelle daneben). Nicht beim Anpassen — dort zählt die gespeicherte Reihenfolge,
       und das Ziehen braucht Bild = DOM-Reihenfolge. */
    .dashboard-grid:not(.grid-editing) { grid-auto-flow: row dense; }
    /* UI-Sweep z2 (z2-rk-dash-kurse-raster): auto-fit statt auto-fill — keine leere vierte Spur, die Kurse teilen sich die Breite. */
    mat-card.tile-wide .pinned-courses { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(260px, 100%), 1fr)); gap: 1rem 1.5rem; }
    mat-card.tile-wide .pinned-course + .pinned-course { border-top: none; padding-top: 0; }
    /* Bearbeitungsmodus: gleiche Rasteransicht, dazu das Schild als Overlay und die Steuerleiste in einer eigenen Zeile über dem Kopf. */
    mat-card.tile-editing { position: relative; }
    /* Ausgeblendet: gestrichelt und flach statt abgeblasst — Text und Knöpfe bleiben lesbar (DESIGN 7). */
    mat-card.tile-off { border: 1px dashed var(--mat-sys-outline); background: var(--mat-sys-surface); box-shadow: none; }
    mat-card.tile-off, .tile-off mat-card-title, .tile-off mat-card-subtitle { color: var(--mat-sys-on-surface-variant); }
    /* Gemischte Töne im Inhalt (--rh-ink) rechnen von der vollen Textfarbe aus, sonst dämpfen sie doppelt (DESIGN 3.1). */
    mat-card.tile-off { --rh-ink: var(--mat-sys-on-surface); }
    .tile-off .pinned-empty, .tile-off .pc-prog:not(.pc-prog-done) { color: var(--mat-sys-on-surface-variant); }
    .tile-controls .tc-drag { cursor: grab; }
    .tile-controls .tc-drag:active { cursor: grabbing; }
    .cdk-drag-preview .tc-drag { cursor: grabbing; }
    /* Ebene 2: Materials Knopfbeschriftung liegt selbst auf z-index 1 — bei Gleichstand gewann sie (später im Markup),
       ein Klick genau auf den Knopftext navigierte trotz Schild. */
    .tile-shield { position: absolute; inset: 0; z-index: 2; border-radius: inherit; }
    .tile-controls { position: relative; align-self: flex-end; margin: 6px 6px 0; z-index: 3; display: flex; align-items: center; gap: 0;
      background: color-mix(in srgb, var(--mat-sys-surface-container-high, #2a2a2a) 92%, transparent);
      border: 1px solid color-mix(in srgb, currentColor 12%, transparent);
      border-radius: 999px; padding: 3px; box-shadow: 0 2px 6px rgba(0,0,0,0.22); }
    /* Material 3: NICHT die äußere Größe klemmen, sondern die MDC-Tokens setzen — sonst bleibt
       der 48px-State-Layer/Touch-Target darunter und überlappt die Nachbarbuttons. */
    .tile-controls .tc-btn {
      --mdc-icon-button-state-layer-size: 32px;
      --mdc-icon-button-icon-size: 18px;
      width: 32px; height: 32px; padding: 0;
    }
    @media (pointer: coarse), (max-width: 599.98px) {
      .tile-controls .tc-btn { --mdc-icon-button-state-layer-size: 44px; width: 44px; height: 44px; }
    }
    .tile-controls .tc-btn mat-icon { font-size: 18px; width: 18px; height: 18px; line-height: 18px; }
    .tile-controls .tc-btn[disabled] { opacity: 0.35; }
    .tile-controls .tc-drag mat-icon { opacity: 0.7; }
    .tile-controls .tc-eye { color: var(--mat-sys-primary, #82b1ff); }
    .cdk-drag-preview { box-shadow: 0 5px 16px rgba(0,0,0,0.3); border-radius: 8px; }
    .cdk-drag-placeholder { opacity: 0.3; }
    .cdk-drag-animating { transition: transform 200ms cubic-bezier(0, 0, 0.2, 1); }
    .dashboard-grid.cdk-drop-list-dragging mat-card:not(.cdk-drag-placeholder) { transition: transform 200ms cubic-bezier(0, 0, 0.2, 1); }
    .tournament-link { cursor: pointer; text-decoration: none; color: inherit; }
    .tournament-link:hover { background: color-mix(in srgb, currentColor 4%, transparent); }
    /* Chessable-Importe: der Kursname darf zwei Zeilen haben; Materials feste Zeilenhöhe und Grundlinien-Stützen entfallen dafür. */
    .imp-row.mat-mdc-list-item { height: auto; min-height: 64px; }
    .imp-row.mat-mdc-list-item .imp-name { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; white-space: normal;
      overflow-wrap: anywhere; line-height: 1.3; margin: 12px 0 0; }
    .imp-row.mat-mdc-list-item .imp-meta { display: flex; white-space: normal; margin-bottom: 10px; }
    .imp-row.mat-mdc-list-item .imp-name::before, .imp-row.mat-mdc-list-item .imp-name::after,
    .imp-row.mat-mdc-list-item .imp-meta::before { content: none; }
    /* Angepinnte-Kurse-Kachel: je Kurs Titel + Fortschrittsbalken + zwei Start-Buttons. */
    .pinned-courses { display: flex; flex-direction: column; gap: 0.9rem; padding-top: 0.25rem; }
    .pinned-empty { color: color-mix(in srgb, var(--rh-ink) 55%, transparent); font-style: italic; margin: 0; font-size: 0.9rem; }
    .pinned-course { display: flex; flex-direction: column; gap: 0.5rem; }
    .pinned-course + .pinned-course { border-top: 1px solid color-mix(in srgb, currentColor 10%, transparent); padding-top: 0.75rem; }
    .pc-header { display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; }
    .pc-name { font-weight: 600; font-size: 0.92rem; line-height: 1.3; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: inherit; text-decoration: none; }
    .pc-name:hover, .pc-name:focus-visible { text-decoration: underline; }
    .pc-prog { font-variant-numeric: tabular-nums; font-size: 0.8rem; color: color-mix(in srgb, var(--rh-ink) 60%, transparent); white-space: nowrap; display: inline-flex; align-items: center; gap: 0.25rem; }
    .pc-prog-done { color: color-mix(in srgb, #f9a825 85%, var(--rh-ink)); font-weight: 600; }
    .pc-done-icon { font-size: 16px; width: 16px; height: 16px; }
    .pc-bar { border-radius: 999px; overflow: hidden; height: 6px; }
    .pc-bar ::ng-deep .mdc-linear-progress__buffer { border-radius: 999px; }
    .pc-actions { display: flex; gap: 0.5rem; margin-top: 0.15rem; }
    .pc-btn { flex: 1; min-width: 0; }
    @media (max-width: 299.98px) { .pc-actions { flex-wrap: wrap; } .pc-btn { flex-basis: 100%; } }   /* Handy mit UI-Größe ab 150 % (DESIGN 3.7) */
    /* Schmale Kurs-Zeile (Handy unter 390 px, Rasterspalte ab 260 px): „Der Reihe nach“ bleibt einzeilig im Knopf. */
    .pinned-course { container-type: inline-size; }
    @container (max-width: 359.98px) { .pc-btn { padding: 0 12px; --mat-button-filled-icon-offset: -2px; --mat-button-outlined-icon-offset: -2px; } }
    @container (max-width: 319.98px) { .pc-btn { padding: 0 8px; } .pc-btn mat-icon { display: none; } }
    .pc-btn mat-icon { font-size: 18px; width: 18px; height: 18px; margin-right: 4px; vertical-align: middle; }
    @media (max-width: 768px) {
      .dashboard { padding: 0.75rem; }
      h1 { font-size: 1.4rem; }
      h2 { font-size: 1.125rem; }
    }
  `]
})
export class DashboardComponent implements OnInit {
  private destroyRef = inject(DestroyRef);
  private confirm = inject(ConfirmService);
  private snackbar = inject(SnackbarService);
  private woodpecker = inject(WoodpeckerService);
  private handoff = inject(HandoffService);

  /** Jahresrückblick: Einstieg nur im Dezember und Januar, sonst `null`. */
  readonly reviewYear = reviewSeasonYear();
  repertoireCount = 0;
  courseCount = 0;
  /** Vom Nutzer angepinnte Kurse (Schnellstart-Kachel). */
  pinnedCourses: DashboardCourse[] = [];
  subscriptionCount = 0;
  friendCount = 0;
  favoriteCount = 0;
  puzzleSolved = 0;
  puzzleAccuracy = 0;
  puzzleElo = 1500;
  subscriptions: Subscription[] = [];
  /** Laufendes Woodpecker-Training (`activeWoodpeckerPlan`) — `null` = keins (Kachel dann nur im Anpassen-Modus). */
  woodpeckerPlan: WoodpeckerPlan | null = null;

  /** Admin: aktive Chessable-Importe aller User (laufend/pausiert), live gepollt. */
  chessableActive: (ChessableAdminImport & { statusLabel: string })[] = [];

  /** Bearbeitungsmodus: Kacheln per Drag & Drop sortieren + ein-/ausblenden. */
  editing = false;
  /** Aktuelle Sichtbarkeitsmenge der Menü-Keys (steuert die Kachel-Eignung). */
  private menuKeys = new Set<string>();
  /** Volle Reihenfolge aller bekannten Kachel-IDs (persistiert). */
  private order: string[] = [...DEFAULT_ORDER];
  /** Ausgeblendete Kachel-IDs (persistiert). */
  private hidden = new Set<string>();

  /** Statische Kacheldefinitionen; Closures greifen lazy auf die Live-Felder zu. */
  private readonly tileMap: Record<string, TileDef> = {
    puzzles: {
      id: 'puzzles', icon: 'puzzle', titleKey: 'dashboard.puzzles.title',
      eligible: () => this.menuKeys.has('puzzles'),
      // a1-rk-dash-prozent-komma: Prozent in der Oberflächensprache („78,6 %“ / „78.6%“), nicht roh in den Text.
      // b1-rk-dash-puzzles-pipe: zwei Angaben statt „Elo … | … gelöst“ in einem Text — Trenner „ · “ per CSS.
      subtitle: () => ({ key: 'dashboard.puzzles.elo', parts: [
        { key: 'dashboard.puzzles.elo', params: { elo: this.puzzleElo } },
        { key: 'dashboard.puzzles.solved', params: { solved: this.puzzleSolved,
          accuracy: formatPct(this.puzzleAccuracy, this.translate.currentLang() || null, 1) } },
      ] }),
      buttons: [
        { labelKey: 'dashboard.puzzles.solve', link: '/puzzles' },
        { labelKey: 'dashboard.puzzles.daily', link: '/puzzles/daily/today' },
        { labelKey: 'dashboard.puzzles.endless', link: '/puzzles/endless' },
      ],
    },
    trainingGoals: {
      // d4-rk-dashboard-gleiches-symbol-punktepartie-trainingsziele: eigenes Symbol — `track_changes` (🎯) trägt die Punktepartie.
      id: 'trainingGoals', icon: 'checklist', titleKey: 'dashboard.trainingGoals.title',
      eligible: () => this.menuKeys.has('training-goals'),
      subtitle: () => ({ key: 'dashboard.trainingGoals.subtitle' }),
      buttons: [{ labelKey: 'dashboard.trainingGoals.open', link: '/training-goals' }],
    },
    activityTimer: {
      id: 'activityTimer', icon: 'timer', titleKey: 'dashboard.activityTimer.title',
      eligible: () => this.menuKeys.has('training-goals'),
      subtitle: () => ({ key: 'dashboard.activityTimer.subtitle' }),
      buttons: [],   // eigener Inhalt via <app-activity-timer-tile>
    },
    courses: {
      id: 'courses', icon: 'course', titleKey: 'dashboard.courses.title',
      eligible: () => this.menuKeys.has('courses'),
      // a1-rk-dash-mehrzahl: Einzahl über das Schlüsselpaar …/…One (DESIGN 5.13).
      subtitle: () => ({ key: this.courseCount === 1 ? 'dashboard.courses.countOne' : 'dashboard.courses.count', params: { count: this.courseCount } }),
      buttons: [{ labelKey: 'dashboard.courses.open', link: '/courses' }],
    },
    pinnedCourses: {
      id: 'pinnedCourses', icon: 'pin', titleKey: 'dashboard.pinnedCourses.title',
      // Zeigt sich normal nur, wenn ≥1 Kurs angepinnt ist; im Bearbeitungsmodus immer (positionierbar),
      // dann mit Leer-Hinweis. Inhalt wird im Template gesondert gerendert (Liste + je 2 Start-Buttons).
      eligible: () => this.menuKeys.has('courses') && (this.editing || this.pinnedCourses.length > 0),
      subtitle: () => ({ key: 'dashboard.pinnedCourses.subtitle', params: { count: this.pinnedCourses.length } }),
      buttons: [],
    },
    woodpecker: {
      // Wie die angepinnten Kurse: sichtbar nur mit laufendem Training (im Anpassen-Modus immer, dann mit Leer-Satz).
      // Menüpunkt `woodpecker` aus → nie. Inhalt rendert <app-woodpecker-tile>.
      id: 'woodpecker', icon: 'sync', titleKey: 'woodpecker.title',
      eligible: () => this.menuKeys.has('woodpecker') && (this.editing || this.woodpeckerPlan !== null),
      subtitle: () => {
        const p = this.woodpeckerPlan;
        if (!p) return { key: 'dashboard.woodpecker.subtitle' };
        return { key: 'woodpecker.cycleOf', parts: [
          { key: 'woodpecker.cycleOf', params: { n: shownCycle(p), max: p.maxCycles } },
          { key: 'woodpecker.status.' + p.status },
        ] };
      },
      buttons: [],
    },
    leaderboards: {
      id: 'leaderboards', icon: 'trophy', titleKey: 'dashboard.leaderboards.title',
      eligible: () => this.menuKeys.has('leaderboards'),
      subtitle: () => ({ key: 'dashboard.leaderboards.subtitle' }),
      buttons: [{ labelKey: 'dashboard.leaderboards.view', link: '/leaderboards' }],
    },

    friends: {
      id: 'friends', icon: 'community', titleKey: 'dashboard.friends.title',
      eligible: () => this.menuKeys.has('friends'),
      subtitle: () => ({ key: this.friendCount === 1 ? 'dashboard.friends.countOne' : 'dashboard.friends.count', params: { count: this.friendCount } }),
      buttons: [{ labelKey: 'dashboard.friends.manage', link: '/friends' }],
    },
    repertoires: {
      id: 'repertoires', icon: 'repertoire', titleKey: 'dashboard.repertoires.title',
      eligible: () => this.menuKeys.has('repertoires'),
      subtitle: () => ({ key: this.repertoireCount === 1 ? 'dashboard.repertoires.countOne' : 'dashboard.repertoires.count', params: { count: this.repertoireCount } }),
      buttons: [
        { labelKey: 'dashboard.repertoires.viewAll', link: '/repertoires' },
        { labelKey: 'repertoire.mergedTree.title', link: '/repertoires/tree' },
      ],
    },
    games: {
      id: 'games', icon: 'rook', titleKey: 'dashboard.games.title',
      eligible: () => this.menuKeys.has('games'),
      subtitle: () => ({ key: 'dashboard.games.subtitle' }),
      buttons: [{ labelKey: 'dashboard.games.open', link: '/games' }],
    },
    favorites: {
      id: 'favorites', icon: 'heart', titleKey: 'dashboard.favorites.title',
      eligible: () => this.menuKeys.has('favorites'),
      subtitle: () => ({ key: this.favoriteCount === 1 ? 'dashboard.favorites.countOne' : 'dashboard.favorites.count', params: { count: this.favoriteCount } }),
      buttons: [{ labelKey: 'dashboard.favorites.open', link: '/favorites' }],
    },
    weekly: {
      id: 'weekly', icon: 'calendar', titleKey: 'dashboard.weekly.title',
      eligible: () => this.menuKeys.has('weekly'),
      subtitle: () => ({ key: 'dashboard.weekly.subtitle' }),
      buttons: [{ labelKey: 'dashboard.weekly.view', link: '/weekly' }],
    },
    stats: {
      id: 'stats', icon: 'analytics', titleKey: 'dashboard.stats.title',
      eligible: () => this.menuKeys.has('stats'),
      subtitle: () => ({ key: 'dashboard.stats.subtitle' }),
      buttons: [{ labelKey: 'dashboard.stats.view', link: '/stats' }],
    },
    analysis: {
      id: 'analysis', icon: 'analysis', titleKey: 'dashboard.analysis.title',
      eligible: () => this.menuKeys.has('analysis'),
      subtitle: () => ({ key: 'dashboard.analysis.subtitle' }),
      buttons: [{ labelKey: 'dashboard.analysis.open', link: '/analysis' }],
    },
    guess: {
      // d3-rk-punktepartie-benennung: Zielscheibe wie das Menü (🎯) — sports_esports trägt schon die Kachel „Partien“.
      id: 'guess', icon: 'target', titleKey: 'dashboard.guess.title',
      eligible: () => this.menuKeys.has('guess'),
      subtitle: () => ({ key: 'dashboard.guess.subtitle' }),
      buttons: [{ labelKey: 'dashboard.guess.open', link: '/guess' }],
    },
    messages: {
      id: 'messages', icon: 'mail', titleKey: 'dashboard.messages.title',
      eligible: () => true, // /messages ist für jeden eingeloggten Nutzer erreichbar
      subtitle: () => ({ key: 'dashboard.messages.subtitle' }),
      buttons: [{ labelKey: 'dashboard.messages.open', link: '/messages' }],
    },
    leagueHub: {
      // Nur mit Zugriff auf LeagueHub: Recht `league.view` (Admins erfüllen jedes Recht; `has` liest den Live-Stand als
      // Signal, ein Entzug wirkt ohne neues Anmelden) — dieselbe Bedingung, mit der LeagueHub seine Seiten freigibt —
      // und nur, wo sich die Adresse bilden lässt (auf localhost/IP `null`, dann keine Kachel wie kein Menüeintrag).
      id: 'leagueHub', icon: 'verified', titleKey: 'nav.leagueHub',
      eligible: () => !!this.handoff.leagueHubUrl && this.auth.has('league.view'),
      subtitle: () => ({ key: 'dashboard.leagueHub.subtitle' }),
      buttons: [{ labelKey: 'dashboard.leagueHub.open', action: () => void this.handoff.jumpToLeagueHub() }],
    },
    chessableQueue: {
      id: 'chessableQueue', icon: 'cloud-download', titleKey: 'dashboard.chessableQueue.title',
      eligible: () => this.auth.has('chessable.admin'),
      subtitle: () => ({
        key: this.chessableActive.length === 1 ? 'dashboard.chessableQueue.countOne' : 'dashboard.chessableQueue.count',
        params: { count: this.chessableActive.length },
      }),
      buttons: [{ labelKey: 'dashboard.chessableQueue.view', link: '/chessable' }],
    },
  };

  constructor(
    public auth: AuthService,
    private dashboardService: DashboardService,
    private cache: DashboardCacheService,
    private layout: DashboardLayoutService,
    private menu: MenuService,
    private chessable: ChessableService,
    private translate: TranslateService,
    private notif: InAppNotificationService,
    private favorites: FavoritesService,
  ) {}

  // ----- Kachel-Layout -----------------------------------------------------

  /** Geeignete Kacheln in gespeicherter Reihenfolge (neue/unbekannte IDs übersprungen). */
  get tiles(): TileDef[] {
    return this.order.map(id => this.tileMap[id]).filter((t): t is TileDef => !!t && t.eligible());
  }

  /** Im Bearbeitungsmodus alle geeigneten Kacheln, sonst nur die aktivierten. */
  get visibleTiles(): TileDef[] {
    const ordered = this.tiles;
    return this.editing ? ordered : ordered.filter(t => this.isEnabled(t));
  }

  isEnabled(tile: TileDef): boolean {
    return !this.hidden.has(tile.id);
  }

  /** Ob die Kachel als Ganzes klickbar ist (DESIGN 5.2): nicht die Sammel-Kachel der angepinnten Kurse (dort ist jede
   *  Kurs-Zeile die Einheit) und nicht die Uhr-Kachel (Bedienfeld ohne Sprungziel). */
  wholeTile(tile: TileDef): boolean {
    return tile.id !== 'pinnedCourses' && tile.id !== 'activityTimer';
  }

  /** Woodpecker-Stand setzen (eigener Abruf oder neuer Stand aus der Kachel, z. B. gestarteter Zyklus) und den
   *  vorhandenen Zwischenstand nur ergänzen — ohne Snapshot schreibt ihn gleich der forkJoin (samt diesem Plan), sonst
   *  stünden dort die Vorgabewerte der übrigen Kacheln. */
  setWoodpeckerPlan(plan: WoodpeckerPlan | null): void {
    this.woodpeckerPlan = plan;
    const snap = this.cache.load();
    if (snap) this.cache.save({ ...snap, woodpeckerPlan: plan } as DashboardSnapshotWithWoodpecker);
  }

  toggleEdit(): void {
    this.editing = !this.editing;
  }

  toggle(tile: TileDef): void {
    if (this.hidden.has(tile.id)) this.hidden.delete(tile.id);
    else this.hidden.add(tile.id);
    this.persist();
  }

  drop(event: CdkDragDrop<TileDef[]>): void {
    if (event.previousIndex === event.currentIndex) return;
    const ids = this.tiles.map(t => t.id); // geeignete Kacheln in aktueller Reihenfolge
    moveItemInArray(ids, event.previousIndex, event.currentIndex);
    this.commitOrder(ids);
  }

  /** Kachel per Pfeil eine Position nach oben/unten schieben (Alternative zu Drag & Drop). */
  moveUp(tile: TileDef): void { this.shift(tile, -1); }
  moveDown(tile: TileDef): void { this.shift(tile, 1); }

  private shift(tile: TileDef, delta: number): void {
    const ids = this.tiles.map(t => t.id);
    const i = ids.indexOf(tile.id);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    this.commitOrder(ids);
  }

  /** Geeignete Kacheln neu sortiert + nicht-geeignete (bewahrt) → persistieren. */
  private commitOrder(orderedEligibleIds: string[]): void {
    const ineligible = this.order.filter(id => !orderedEligibleIds.includes(id));
    this.order = [...orderedEligibleIds, ...ineligible];
    this.persist();
  }

  /** „Standard"-Knopf: kuratierten Default anwenden (DEFAULT_VISIBLE sichtbar in fester Reihenfolge,
   *  Rest ausgeblendet) und persistieren. */
  applyDefault(): void {
    this.order = [...DEFAULT_ORDER];
    this.hidden = new Set<string>(DEFAULT_HIDDEN);
    this.persist();
  }

  private persist(): void {
    this.layout.save({ order: this.order, hidden: [...this.hidden] });
  }

  // ----- Init --------------------------------------------------------------

  ngOnInit(): void {
    // Gespeichertes Layout laden: bekannte IDs in gespeicherter Reihenfolge zuerst,
    // danach noch nicht gesehene (neu hinzugekommene) Kacheln in Standardreihenfolge anhängen.
    const saved = this.layout.load();
    const known = new Set(DEFAULT_ORDER);
    if (saved.order.length === 0) {
      // Kein gespeichertes Layout → kuratierter Standard (DEFAULT_VISIBLE sichtbar, Rest aus).
      this.order = [...DEFAULT_ORDER];
      this.hidden = new Set(DEFAULT_HIDDEN);
    } else {
      // Vorhandenes Layout respektieren; neu hinzugekommene Kacheln hinten anhängen.
      const fromSaved = saved.order.filter(id => known.has(id));
      const appended = DEFAULT_ORDER.filter(id => !fromSaved.includes(id));
      this.order = [...fromSaved, ...appended];
      this.hidden = new Set(saved.hidden.filter(id => known.has(id)));
    }

    // Zwischenstand aus dem letzten Aufruf sofort anzeigen (Repertoire-/Kurs-Zähler,
    // angepinnte Kurse, Elo/Solved). Ist rein optional; die forkJoin-Antwort überschreibt
    // gleich mit den frischen Werten.
    const cached = this.cache.load() as DashboardSnapshotWithWoodpecker | null;
    if (cached) {
      this.repertoireCount = cached.repertoireCount;
      this.courseCount = cached.courseCount;
      this.pinnedCourses = cached.pinnedCourses ?? [];
      this.subscriptions = cached.subscriptions ?? [];
      this.subscriptionCount = cached.subscriptionCount;
      this.friendCount = cached.friendCount;
      this.favoriteCount = cached.favoriteCount;
      this.puzzleSolved = cached.puzzleSolved;
      this.puzzleAccuracy = cached.puzzleAccuracy;
      this.puzzleElo = cached.puzzleElo;
      // „Heute bearbeitet“ (`todayAttempted`, 0.993.0) gilt nur frisch vom Server: aus dem Zwischenstand — womöglich
      // von gestern — stünde sonst „Tagesziel erreicht“ auf der Kachel, bis (offline: ohne dass je) die Antwort kommt.
      // Ohne das Feld zeigt die Kachel kein Tagesziel; der Abruf unten bringt es nach.
      this.woodpeckerPlan = cached.woodpeckerPlan ? { ...cached.woodpeckerPlan, todayAttempted: undefined } : null;
    }

    // Menü-Sichtbarkeit live nachziehen (steuert, welche Kacheln überhaupt erscheinen).
    this.menu.visible$.pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(set => this.menuKeys = set);

    // Woodpecker: eigener Abruf (nicht im forkJoin — `GET /api/woodpecker` übernimmt bei jedem Lesen die Kurs-Versuche
    // und soll die übrigen Kacheln nicht aufhalten), und nur, wenn der Menüpunkt sichtbar ist. Scheitert er, bleibt der
    // Stand aus dem Zwischenspeicher stehen (wie oben, F5-006).
    this.menu.visible$.pipe(
      map(set => set.has('woodpecker')), distinctUntilChanged(), filter(Boolean), take(1),
      switchMap(() => this.woodpecker.list().pipe(catchError(() => of(null)))),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe(plans => {
      if (plans) this.setWoodpeckerPlan(activeWoodpeckerPlan(plans));
    });

    // Freundeszahl reaktiv nachziehen, wenn eine Benachrichtigung eintrifft. Scheitert der Abruf, bleibt die
    // bisherige Zahl stehen (null statt [] — wie im forkJoin unten; sonst sprang die Kachel auf „0“, G3-006).
    this.notif.arrived$.pipe(
      takeUntilDestroyed(this.destroyRef)
    ).subscribe(() => this.dashboardService.getFriends().pipe(catchError(() => of(null)))
      .subscribe(friends => { if (friends) this.friendCount = friends.length; }));

    // Chessable-Admin (F5-005: Recht chessable.admin, wie der Server): aktive Queue laufend anzeigen (sofort + alle 10 s).
    if (this.auth.has('chessable.admin')) {
      timer(0, 10000).pipe(
        switchMap(() => this.chessable.getActiveImportsAdmin().pipe(catchError(() => of([] as ChessableAdminImport[])))),
        takeUntilDestroyed(this.destroyRef),
      ).subscribe(list => this.chessableActive = list.map(imp => ({ ...imp, statusLabel: chessableQueueLabel(imp, this.translate) })));
    }

    // Scheitert ein Zweig (offline, 500), liefert er null statt Leerwerten: dann bleibt der Wert aus dem
    // Zwischenstand stehen, statt von 0/[]/1500 überschrieben zu werden — sonst verschwänden offline die
    // angepinnten Kurse, und der Nullstand würde auch noch als Snapshot fürs nächste Öffnen gespeichert.
    forkJoin({
      repertoires: this.dashboardService.getRepertoires().pipe(catchError(() => of(null))),
      courses: this.dashboardService.getCourses().pipe(catchError(() => of(null))),
      subscriptions: this.dashboardService.getSubscriptions().pipe(catchError(() => of(null))),
      friends: this.dashboardService.getFriends().pipe(catchError(() => of(null))),
      puzzleStats: this.dashboardService.getPuzzleStats().pipe(catchError(() => of(null))),
      favorites: this.favorites.count().pipe(catchError(() => of(null))),
    }).pipe(
      takeUntilDestroyed(this.destroyRef)
    ).subscribe(({ repertoires, courses, subscriptions, friends, puzzleStats, favorites }) => {
      if (repertoires) this.repertoireCount = repertoires.length;
      if (courses) {
        this.courseCount = courses.length;
        this.pinnedCourses = courses.filter(c => c.isPinned)
          .sort((a, b) => a.displayName.localeCompare(b.displayName));
      }
      if (subscriptions) {
        this.subscriptions = subscriptions;
        this.subscriptionCount = subscriptions.length;
      }
      if (friends) this.friendCount = friends.length;
      if (favorites !== null) this.favoriteCount = favorites;
      if (puzzleStats) {
        this.puzzleSolved = puzzleStats.solved || 0;
        this.puzzleAccuracy = puzzleStats.accuracy || 0;
        this.puzzleElo = puzzleStats.puzzleElo || 1500;
      }
      // Nichts frisch geladen (z. B. ganz offline) → den letzten guten Snapshot nicht anfassen.
      if ([repertoires, courses, subscriptions, friends, puzzleStats, favorites].every(v => v === null)) return;
      // Frischen Snapshot fürs nächste Öffnen ablegen (per User in localStorage); gescheiterte Zweige
      // behalten darin ihren alten Wert.
      const snapshot: DashboardSnapshotWithWoodpecker = {
        repertoireCount: this.repertoireCount,
        courseCount: this.courseCount,
        pinnedCourses: this.pinnedCourses,
        subscriptions: this.subscriptions,
        subscriptionCount: this.subscriptionCount,
        friendCount: this.friendCount,
        favoriteCount: this.favoriteCount,
        puzzleSolved: this.puzzleSolved,
        puzzleAccuracy: this.puzzleAccuracy,
        puzzleElo: this.puzzleElo,
        woodpeckerPlan: this.woodpeckerPlan,
      };
      this.cache.save(snapshot);
    });
  }

  /** Admin: bricht einen aktiven Import (beliebiger User) nach Rückfrage ab. Geht über den Admin-Endpunkt, der
   *  auch mit abgeschaltetem Chessable-Import antwortet — ein hängender Import ließ sich sonst nirgends abräumen. */
  cancelChessableImport(imp: ChessableAdminImport): void {
    this.confirm.ask('dashboard.chessableQueue.cancelConfirm', { name: imp.courseName || imp.bid, user: imp.username }, { confirm: this.translate.instant('dashboard.chessableQueue.cancel') })
      .pipe(
        filter(ok => ok),
        switchMap(() => this.chessable.cancelImportAdmin(imp.id)),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: () => this.chessableActive = this.chessableActive.filter(x => x.id !== imp.id),
        error: () => this.snackbar.warn(this.translate.instant('dashboard.chessableQueue.cancelFailed')),
      });
  }
}
