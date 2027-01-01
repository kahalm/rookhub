import { CommonModule } from '@angular/common';
import {
  ChangeDetectionStrategy, Component, EventEmitter, Input, Output, inject, signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { SnackbarService } from '@rh/core/snackbar.service';
import { Router } from '@angular/router';
import { AuthService } from '@rh/core/auth.service';
import { requireAccount } from '../../core/require-account';
import { CalendarEvent, buildIcs, downloadIcs, icsFileName } from '@rh/core/ics';
import { directoryCalendarEvent } from './directory-calendar-event';
import { TournamentListService } from '../../core/tournament-list.service';
import { formatTournamentDates, formatTournamentDay } from '../../core/tournament-date';
import { ReportEntryDialogComponent, ReportEntryDialogData } from './report-entry-dialog.component';
import { TournamentDirectoryService } from './tournament-directory.service';
import { DirectoryEntry, DirectoryIgnoredChange, isPlaceholderLocation, SameNameMark } from './tournament-directory.model';
import { Subject } from 'rxjs';
import { DirectoryNamePipe } from './directory-name.pipe';
import { CountPipe } from '@rh/shared/format/count';
import { TILE_TOOLTIP_DELAY_MS } from '@rh/shared/icon-label/icon-label.directive';

/**
 * Die Kurzansicht EINES Turniers — Name, Termin, Ort, Merkmale und vier Aktionen.
 *
 * <p><b>Warum eine Komponente fuer drei Ansichten.</b> Liste, Karte und Kalender zeigen dasselbe
 * Turnier, und vorher zeigten sie es dreimal verschieden: die Liste als Karte mit Lesezeichen, die
 * Karte als von Hand gebautes Popup ohne Aktionen, der Kalender als nackter Knopf mit dem Namen.
 * Wer auf der Karte ein Turnier fand, musste erst auf die Detailseite, um es zu merken. Dieselbe
 * Kurzansicht ueberall heisst: dieselben vier Symbole ueberall — merken, in den Kalender
 * uebertragen, ausblenden, melden.</p>
 *
 * <p><b>Die vier Aktionen macht die Komponente SELBST.</b> Alle vier betreffen genau dieses
 * Turnier und nichts sonst; sie in drei Elternkomponenten je viermal zu verdrahten waere
 * derselbe Code dreimal. Nach draussen geht nur, was den Eltern gehoert: der Sprung auf die
 * Detailseite (die Liste merkt vorher ihren Filterzustand) und die Nachricht, dass sich der
 * Ausblend-Zustand geaendert hat (die Liste laesst die Zeile dann fallen).</p>
 */
@Component({
  selector: 'app-tournament-card',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  // MatDialogModule gehoert hierher und nicht in die Eltern: die Karte oeffnet den
  // Melde-Dialog selbst, und sie steht in drei verschiedenen Eltern (Liste, Karten-Popup,
  // Kalender-Fenster) — auf deren Importe darf sie sich nicht verlassen.
  imports: [
    DirectoryNamePipe,
    CountPipe,
    CommonModule, MatButtonModule, MatDialogModule, MatIconModule, MatTooltipModule,
    TranslatePipe,
  ],
  template: `
    <!-- Ganze Karte klickbar (DESIGN 5.2): die Fläche gehört dem Namen (Detailseite), die vier Aktionen und die Angaben
         mit Tooltip bleiben eigene Ziele. In der Kalender-Liste ist die umgebende mat-card die Kachel (samt ihrem
         Polster), im Karten-Popup und im Kalenderfenster (overview) diese Karte selbst. -->
    <div class="tc" [class.rh-tile]="overview" [class.tc-overview]="overview" [class.cancelled]="entry.cancelled"
         [class.ignored]="ignored()">
      <div class="tc-head">
        <!-- Der Zeiger über der Karte gilt als „über dem Namen“: Tooltip verzögert und über dem Namen. -->
        <button type="button" class="tc-name rh-tile-target" (click)="selected.emit(entry)"
                [matTooltip]="'tournamentDirectory.card.openDetail' | translate" [matTooltipShowDelay]="tooltipDelay"
                matTooltipPosition="above">
          {{ entry | directoryName }}
        </button>
      </div>

      <div class="tc-line">
        <mat-icon inline>event</mat-icon>
        <span>{{ dateText }}</span>
      </div>

      @if (entry.location) {
        <div class="tc-line">
          <mat-icon inline>place</mat-icon>
          @if (various) {
            <!-- „various" aus chess-results ist kein Ort (UI-Sweep 2026-10-11, r2-t-various): uebersetzt und kursiv. -->
            <span class="tc-various">{{ 'tournamentDirectory.variousVenues' | translate }}</span>
          } @else {
            <span>{{ entry.location }}</span>
          }
          @if (entry.geoSource === 'Region' && !various) {
            <mat-icon inline class="approx"
                      [matTooltip]="'tournamentDirectory.approximate' | translate">help_outline</mat-icon>
          }
        </div>
      }

      <!-- Bei mehreren Spielorten sagen, WELCHER gemeint ist — sonst zeigen n Punkte auf der
           Karte n-mal denselben Text und man weiss nicht, worauf man geklickt hat. -->
      @if (venueName && entry.venues.length > 1) {
        <div class="tc-line">
          <mat-icon inline>my_location</mat-icon>
          <span>{{ 'tournamentDirectory.map.thisVenue' | translate: { name: venueName } }}</span>
        </div>
      }

      <div class="tc-meta">
        @if (entry.distanceKm !== null) {
          <span class="badge">{{ 'tournamentDirectory.distance' | translate: { km: entry.distanceKm | count } }}</span>
        }
        <!-- „Unbekannt" ohne Bezug sagte nicht, dass die Bedenkzeit gemeint ist — dann lieber kein Chip (t-chip-unknown). -->
        @if (entry.speed !== 'Unknown') {
          <span class="badge">{{ 'tournamentDirectory.speed.' + entry.speed | translate }}</span>
        }
        @if (entry.kind === 'Team') {
          <span class="badge">{{ 'tournamentDirectory.kind.Team' | translate }}</span>
        }
        @for (group of entry.ageGroups; track group) {
          <span class="badge">{{ 'tournamentDirectory.age.' + group | translate }}</span>
        }
        @if (entry.gender !== 'Open') {
          <span class="badge">{{ 'tournamentDirectory.gender.' + entry.gender | translate }}</span>
        }
        @if (entry.playerCount) {
          <span class="badge">{{ (entry.playerCount === 1 ? 'tournamentDirectory.playersOne' : 'tournamentDirectory.players') | translate: { count: entry.playerCount } }}</span>
        }
        @if (entry.groupSize > 1) {
          <span class="badge">{{ 'tournamentDirectory.groupCount' | translate: { count: entry.groupSize } }}</span>
        }
        <!-- Gleichnamiges Turnier am selben Tag als eigene Karte daneben (UI-Sweep 2026-10-11, r2-t-dup-cards): sagen,
             dass es vermutlich eine weitere Gruppe ist — sonst sind die beiden Karten nicht zu unterscheiden. -->
        @if (sameName && entry.groupSize <= 1) {
          <span class="badge same-name" [matTooltip]="'tournamentDirectory.card.sameNameHint' | translate">{{ 'tournamentDirectory.card.sameName' | translate: sameName }}</span>
        }
        @if (entry.cancelled) {
          <span class="badge warn">{{ 'tournamentDirectory.cancelled' | translate }}</span>
        }
        <!-- Nur mit dem Schalter „Unplausible Zeitraeume zeigen" in der Antwort (UX-039): der
             Hinweis sagt, warum dieser Eintrag sonst fehlt und dem Zeitraum nicht zu trauen ist. -->
        @if (entry.implausible) {
          <span class="badge warn implausible">{{ 'tournamentDirectory.card.implausible' | translate }}</span>
        }
        @if (ignored()) {
          <span class="badge">{{ 'tournamentDirectory.card.ignored' | translate }}</span>
        }
      </div>

      <div class="tc-actions">
        <!-- Merken setzt eine chess-results-Nummer voraus (Abo + Crawl-Auftrag tragen sie). Ein
             FIDE-Turnier hat keine, und ein Knopf, der ins Leere fuehrt, ist schlimmer als ein
             fehlender. -->
        <!-- Vorgelesen wird, was der Tooltip zeigt, plus der Turniername: der Knopf sagt so
             seinen Zustand („Merken aufheben" = schon gemerkt) und zu welchem Eintrag er gehoert —
             auf Seite 1 stehen bis zu 50 Karten mit denselben vier Symbolen. Bewusst KEIN
             aria-pressed dazu: ein wechselnder Name plus „gedrueckt" liest sich doppeldeutig
             („Merken aufheben, gedrueckt" — ist es jetzt gemerkt oder nicht?). -->
        @if (bookmarkable) {
          @let bookmarkText = (subscribed() ? 'tournamentDirectory.bookmarkRemove' : 'tournamentDirectory.bookmark') | translate;
          <button mat-icon-button class="tc-act" (click)="bookmark()" [disabled]="busy()"
                  [matTooltip]="bookmarkText"
                  [attr.aria-label]="'tournamentDirectory.card.actionAria' | translate: { action: bookmarkText, name: entry.name }">
            <mat-icon [class.on]="subscribed()">{{ subscribed() ? 'bookmark' : 'bookmark_add' }}</mat-icon>
            <span class="tc-act-label" aria-hidden="true">{{ (subscribed() ? 'tournamentDirectory.card.short.bookmarked' : 'tournamentDirectory.bookmark') | translate }}</span>
          </button>
        } @else {
          <span class="tc-act tc-slot" aria-hidden="true"></span>
        }

        @if (entry.startDate) {
          <button mat-icon-button class="tc-act" (click)="addToCalendar()"
                  [matTooltip]="'tournamentDirectory.detail.toCalendar' | translate"
                  [attr.aria-label]="'tournamentDirectory.card.actionAria' | translate: { action: ('tournamentDirectory.detail.toCalendar' | translate), name: entry.name }">
            <mat-icon>event_available</mat-icon>
            <span class="tc-act-label" aria-hidden="true">{{ 'common.datePicker.calendarLabel' | translate }}</span>
          </button>
        } @else {
          <span class="tc-act tc-slot" aria-hidden="true"></span>
        }

        @if (loggedIn) {
          @let ignoreText = (ignored() ? 'tournamentDirectory.card.show' : 'tournamentDirectory.card.hide') | translate;
          <button mat-icon-button class="tc-act" (click)="toggleIgnore()" [disabled]="busy()"
                  [matTooltip]="ignoreText"
                  [attr.aria-label]="'tournamentDirectory.card.actionAria' | translate: { action: ignoreText, name: entry.name }">
            <mat-icon>{{ ignored() ? 'visibility' : 'visibility_off' }}</mat-icon>
            <span class="tc-act-label" aria-hidden="true">{{ (ignored() ? 'tournamentDirectory.card.short.show' : 'tournamentDirectory.card.short.hide') | translate }}</span>
          </button>
        } @else {
          <!-- d3-t-turnierkarte-slot-fehlt-anon: abgemeldet hält der Platz „Ausblenden" leer — Kalender und Melden stehen
               an derselben Stelle wie angemeldet (DESIGN 8.2: vier feste Plätze). -->
          <span class="tc-act tc-slot" aria-hidden="true"></span>
        }

        <button mat-icon-button class="tc-act" (click)="report()"
                [matTooltip]="'tournamentDirectory.report.cta' | translate"
                [attr.aria-label]="'tournamentDirectory.card.actionAria' | translate: { action: ('tournamentDirectory.report.cta' | translate), name: entry.name }">
          <mat-icon>flag</mat-icon>
          <span class="tc-act-label" aria-hidden="true">{{ 'tournamentDirectory.card.short.report' | translate }}</span>
        </button>
      </div>
    </div>
  `,
  styles: [`
    /* Die Karte fuellt ihre Zelle (t-card-actions): nur so sitzt die Aktionsleiste per margin-top: auto an der
       UNTERKANTE, und Nachbarkarten derselben Rasterzeile haben ihre Symbole auf einer Hoehe. */
    :host { display: flex; flex-direction: column; flex: 1 1 auto; }

    .tc {
      display: flex;
      flex-direction: column;
      flex: 1 1 auto;
      gap: 0.3rem;
    }

    .tc.cancelled, .tc.ignored { opacity: 0.6; }

    /* Der Name ist die EINZIGE Flaeche, die zur Detailseite fuehrt. Als Knopf ohne Padding war
       er bei einzeiligen Namen ~20 px hoch — halb so hoch wie das 40-px-Beruehrziel, ein knapp
       daneben gesetzter Tipp traf nichts. Padding vergroessert die Trefferflaeche, das negative
       Margin gleicht es aus, sodass Text und Kartenlayout genau bleiben, wo sie waren.
       position: relative hebt den Knopf in der Malreihenfolge ueber die Datumszeile darunter —
       sonst bekaeme deren Box die Tipps im ueberlappenden Streifen und die untere Haelfte des
       Zugewinns waere wirkungslos. */
    .tc-name {
      display: block;
      width: 100%;
      box-sizing: border-box;
      position: relative;
      font: inherit;
      font-weight: 500;
      text-align: left;
      background: none;
      border: 0;
      padding: 0.6rem 0;
      margin: -0.6rem 0;
      color: inherit;
      cursor: pointer;
    }

    /* Unterstrichen, solange der Zeiger irgendwo über der Fläche der Karte steht; den Fokusring trägt die Kachel (DESIGN 5.2). */
    .tc-name:hover { text-decoration: underline; }

    /* z3-t-karte-ortssymbol: Symbol an der ersten Zeile und nie gequetscht — bei zweizeiliger Adresse rutschte es sonst
       schmaler in die Mitte und die Textkante sprang von Karte zu Karte. */
    .tc-line {
      display: flex;
      align-items: flex-start;
      gap: 0.35rem;
      font-size: 0.85rem;
      color: color-mix(in srgb, var(--rh-ink) 75%, transparent);
    }
    .tc-line > mat-icon { flex: 0 0 auto; margin-top: 2px; }

    .approx { opacity: 0.65; }
    .tc-various { font-style: italic; }

    .tc-meta {
      display: flex;
      flex-wrap: wrap;
      gap: 0.3rem;
      margin-top: 0.2rem;
    }

    .badge {
      font-size: 0.72rem;
      padding: 1px 7px;
      border-radius: 999px;
      background: color-mix(in srgb, currentColor 10%, transparent);
    }

    .badge.warn { background: color-mix(in srgb, var(--mat-sys-error) 22%, transparent); }

    /* Die Aktionsleiste sitzt am unteren Rand und rueckt nach rechts — in der Liste stehen so
       alle Karten mit ihren Symbolen auf einer Linie, unabhaengig davon, wie viele Zeilen der
       Turniername braucht. */
    .tc-actions {
      display: flex;
      justify-content: flex-end;
      gap: 0.1rem;
      margin-top: auto;
      padding-top: 0.2rem;
    }

    /* „Gemerkt" muss man SEHEN, ohne den Nachbarknopf zum Vergleich zu haben: gefuellte Marke,
       Akzentfarbe und ein getoenter Grund. Nur ein anderes Glyph (bookmark vs. bookmark_add) ist
       auf 24 px kein Unterschied, den man ohne Vergleich erkennt. */
    .tc-actions .on { color: var(--mat-sys-primary); }

    /* Feste Plaetze Merken | Kalender | Ausblenden | Melden: fehlt eine Aktion (FIDE-Turnier ohne chess-results-
       Nummer, kein Startdatum), haelt ein leerer Platz die anderen an ihrer Stelle (t-card-actions). */
    .tc-slot { display: inline-block; width: 40px; height: 40px; flex: none; }
    .tc-act-label { display: none; }

    /* Am Handy steht unter jedem Symbol ein kurzes Wort, Tippflaeche mindestens 44 x 44 (t-card-labels). */
    @media (max-width: 599.98px) {
      /* Gleich breite Spalten statt space-between (d2-t-card-slot-mobile): „Ausblenden" ist breiter als die anderen,
         mit space-between verteilten sich die Abstaende je Karte anders und ohne „Merken" rutschten Kalender und
         Ausblenden seitlich. Je Karte gleich viele Plaetze (angemeldet vier, ohne Konto drei) — jedes Symbol steht
         in jeder Karte an derselben Stelle. */
      .tc-actions { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); gap: 0.1rem; }
      .tc-actions .tc-act {
        width: 100%; min-width: 0; height: auto; min-height: 48px; padding: 4px 6px;
        border-radius: 12px; display: inline-flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px;
      }
      .tc-actions .tc-act ::ng-deep .mat-mdc-button-persistent-ripple,
      .tc-actions .tc-act ::ng-deep .mat-mdc-button-ripple { border-radius: 12px; }
      .tc-act-label { display: block; font-size: 11px; line-height: 1.2; white-space: nowrap; }
      .tc-slot { width: 100%; }
    }
    @media (max-width: 299.98px) { .tc-actions { grid-auto-flow: row; grid-template-columns: repeat(2, minmax(0, 1fr)); } }   /* Handy mit UI-Größe ab 150 % (DESIGN 3.7) */
    .tc-actions button:has(.on) {
      background: color-mix(in srgb, var(--mat-sys-primary) 16%, transparent);
    }

    /* Im Karten-Popup und im Kalender-Fenster ist der Platz knapp: kleinere Symbole, kein
       zusaetzlicher Abstand oben. */
    .tc-overview .tc-actions { margin-top: 0.3rem; padding-top: 0; }
    .tc-overview .tc-name { font-size: 0.95rem; }
  `],
})
export class TournamentCardComponent {
  private readonly directory = inject(TournamentDirectoryService);
  private readonly tournaments = inject(TournamentListService);
  private readonly dialog = inject(MatDialog);
  private readonly snackbar = inject(SnackbarService);
  private readonly translate = inject(TranslateService);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  /** Tooltip am Namen (Hauptziel der ganz klickbaren Karte) verzögert, siehe Template. */
  readonly tooltipDelay = TILE_TOOLTIP_DELAY_MS;

  /** Ohne Anmeldung (Kalender seit 0.643.0 offen) gibt es nichts auszublenden — der Knopf faellt weg. */
  get loggedIn(): boolean { return this.auth.isLoggedIn; }

  @Input({ required: true }) entry!: DirectoryEntry;

  /** Gedrängte Fassung für Karten-Popup und Kalender-Fenster. */
  @Input() overview = false;

  /** Gleichnamiges Turnier am selben Tag als eigene Karte: Stelle unter den Doppelgängern (z2-t-cal-gleichnamig). */
  @Input() sameName: SameNameMark | null = null;

  /** Ort ist nur ein Platzhalter wie „various" (r2-t-various). */
  get various(): boolean { return isPlaceholderLocation(this.entry.location); }

  /** Bei mehreren Spielorten: der Ort, dessen Punkt angeklickt wurde. */
  @Input() venueName: string | null = null;

  @Output() selected = new EventEmitter<DirectoryEntry>();

  /**
   * Der Ausblend-Zustand hat sich geaendert. Die Liste laesst die Zeile daraufhin fallen, wenn
   * ihr Filter Ausgeblendete nicht mitanzeigt — sonst bliebe eine Zeile stehen, die beim
   * naechsten Laden verschwindet. Beim Ausblenden traegt das Ereignis `undone` fuer „Rueckgaengig" (UX-041).
   */
  @Output() ignoredChanged = new EventEmitter<DirectoryIgnoredChange>();

  /**
   * „Gemerkt" hat sich geaendert. Gebraucht von der KARTE: der Punkt zeigt diesen Zustand mit an
   * und muss sich sofort umfaerben — die Ausschnitts-Daten neu zu laden wuerde stattdessen das
   * gerade offene Popup zuschlagen.
   */
  @Output() subscribedChanged = new EventEmitter<{ entry: DirectoryEntry; subscribed: boolean }>();

  /**
   * Eigene Signale fuer die drei Zustaende, die diese Komponente selbst aendert. Sie werden aus
   * dem Eintrag vorbelegt und danach hier gefuehrt: der Eintrag gehoert der Elternliste, und ihn
   * zu mutieren erreichte deren Anzeige ohnehin nicht (OnPush).
   */
  readonly busy = signal(false);
  private readonly subscribedOverride = signal<boolean | null>(null);
  private readonly ignoredOverride = signal<boolean | null>(null);

  subscribed(): boolean {
    return this.subscribedOverride() ?? this.entry.subscribed;
  }

  ignored(): boolean {
    return this.ignoredOverride() ?? this.entry.ignored;
  }

  /** Laesst sich dieses Turnier merken? Nur mit chess-results-Nummer (Abo + Crawl-Auftrag). */
  get bookmarkable(): boolean {
    return this.entry.chessResultsId !== null;
  }

  get dateText(): string {
    const start = this.entry.startDate;
    const end = this.entry.endDate;
    // Sprachgerecht statt „2026-12-18" (Codereview F6-010, siehe tournament-date.ts).
    const lang = this.translate.currentLang();
    if (!start) return formatTournamentDay(end, lang);

    // Sind die Spieltermine bekannt, sagen sie mehr als der Zeitraum: eine Liga laeuft von
    // September bis April, gespielt wird an elf Tagen.
    const rounds = this.entry.roundDates ?? [];
    if (rounds.length > 1) {
      // Der Bereich im selben Stil wie ohne Spieltermine („11. Okt. 2026 – 11. Apr. 2027"), nicht „… bis …"
      // (UI-Sweep 2026-10-11, r2-t-date-format).
      return this.translate.instant('tournamentDirectory.card.rounds', {
        count: rounds.length,
        range: formatTournamentDates(rounds[0].date, rounds[rounds.length - 1].date, lang),
      });
    }
    return formatTournamentDates(start, end, lang);
  }

  /**
   * „Merken" legt ein Abo an UND holt das Turnier (siehe `bookmarkAndImport`) — Termin- und
   * Ortsaenderungen werden dann gemeldet, und die Ergebnisse stehen bereit statt erst zum
   * Spielbeginn.
   */
  /**
   * Der Merken-Knopf ist ein UMSCHALTER: derselbe Knopf legt das Abo an und loest es wieder.
   *
   * <p>Vorher tat ein zweiter Klick gar nichts (`if (this.subscribed()) return`) — wer sich
   * vertippt hatte, musste das Abo woanders suchen. Ein Symbol, das seinen Zustand zeigt, muss
   * ihn auch zuruecknehmen koennen.</p>
   *
   * <p>Merken setzt eine chess-results-Nummer voraus: das Abo traegt sie, und der Crawl-Auftrag
   * braucht sie. Ein FIDE-Turnier hat keine — der Knopf erscheint dort gar nicht (siehe
   * `bookmarkable`), diese Pruefung ist der zweite Riegel.</p>
   */
  bookmark(): void {
    const chessResultsId = this.entry.chessResultsId;
    if (chessResultsId === null || this.busy()) return;
    // Die Merkliste gehoert einem Konto — ohne Anmeldung zur Maske, danach zurueck hierher.
    if (!requireAccount(this.auth, this.router)) return;
    if (this.subscribed()) {
      this.removeBookmark(chessResultsId);
      return;
    }
    this.busy.set(true);

    this.tournaments.bookmarkAndImport(chessResultsId, this.entry.name).subscribe({
      next: ({ job }) => {
        this.busy.set(false);
        this.subscribedOverride.set(true);
        this.subscribedChanged.emit({ entry: this.entry, subscribed: true });
        this.snackbar.success(this.translate.instant(
          job ? 'tournamentDirectory.bookmarkedImporting' : 'tournamentDirectory.bookmarked'));
      },
      error: () => {
        this.busy.set(false);
        this.snackbar.warn(this.translate.instant('tournamentDirectory.bookmarkError'));
      },
    });
  }

  /**
   * Merken zuruecknehmen. Das schon GEHOLTE Turnier bleibt bestehen — geloescht wird nur der
   * Vermerk „melde mir Termin- und Ortsaenderungen"; die Teilnehmerliste eines Turniers gehoert
   * nicht einem Nutzer.
   */
  private removeBookmark(chessResultsId: string): void {
    this.busy.set(true);
    this.tournaments.unsubscribeByTournament(chessResultsId).subscribe({
      next: () => {
        this.busy.set(false);
        this.subscribedOverride.set(false);
        this.subscribedChanged.emit({ entry: this.entry, subscribed: false });
        this.snackbar.success(this.translate.instant('tournamentDirectory.bookmarkRemoved'));
      },
      error: () => {
        this.busy.set(false);
        this.snackbar.warn(this.translate.instant('tournamentDirectory.bookmarkRemoveError'));
      },
    });
  }

  /** Der Termin geht an den Kalender des Geraets — ueber keinen fremden Dienst. */
  addToCalendar(): void {
    const event = this.calendarEvent();
    if (!event) return;

    if (!downloadIcs(buildIcs(event), icsFileName(this.entry.name))) {
      this.snackbar.warn(this.translate.instant('tournamentDirectory.detail.calendarFailed'));
    }
  }

  toggleIgnore(): void {
    if (this.busy()) return;
    const next = !this.ignored();
    this.busy.set(true);

    this.directory.setIgnored(this.entry.id, next).subscribe({
      next: () => {
        this.busy.set(false);
        this.ignoredOverride.set(next);
        if (!next) {
          this.snackbar.success(this.translate.instant('tournamentDirectory.card.shown'));
          this.ignoredChanged.emit({ entry: this.entry, ignored: false });
          return;
        }
        // UX-041: die Liste nimmt die Karte sofort heraus — ein Fehltipp waere ohne „Rueckgaengig" endgueltig
        // (wie in der Merkliste). Die Karte kann danach schon zerstoert sein; `undone` erreicht die Liste trotzdem.
        const undone = new Subject<void>();
        this.snackbar.success(this.translate.instant('tournamentDirectory.card.hidden'),
          { action: 'common.undo', duration: 6000 })
          .onAction().subscribe(() => this.undoIgnore(undone));
        this.ignoredChanged.emit({ entry: this.entry, ignored: true, undone: undone.asObservable() });
      },
      error: () => {
        this.busy.set(false);
        this.snackbar.warn(this.translate.instant('tournamentDirectory.card.hideError'));
      },
    });
  }

  /** „Rueckgaengig" nach dem Ausblenden: wieder einblenden und das melden. */
  private undoIgnore(undone: Subject<void>): void {
    this.directory.setIgnored(this.entry.id, false).subscribe({
      next: () => {
        this.ignoredOverride.set(false);
        undone.next();
        undone.complete();
        this.ignoredChanged.emit({ entry: this.entry, ignored: false });
      },
      error: () => this.snackbar.warn(this.translate.instant('common.error')),
    });
  }

  report(): void {
    // Die Meldung geht als Nachricht an das Admin-Team und braucht einen Absender.
    if (!requireAccount(this.auth, this.router)) return;
    const data: ReportEntryDialogData = { entry: this.entry };
    this.dialog.open(ReportEntryDialogComponent, { data, width: '560px', maxHeight: '90vh' });
  }

  /**
   * Der Termin, wie er in den Kalender geht — `null` ohne Startdatum (dann fehlt der Knopf).
   * Dieselbe Abbildung wie auf der Detailseite ({@link directoryCalendarEvent}).
   */
  calendarEvent(): CalendarEvent | null {
    return directoryCalendarEvent(this.entry, this.translate);
  }
}
