import { Component, HostListener, OnDestroy, OnInit, ChangeDetectionStrategy, signal, viewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { IconLabelDirective } from '../../shared/icon-label/icon-label.directive';
import { MatDialog, MatDialogModule } from '@angular/material/dialog';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { CourseService } from './course.service';
import { BookPuzzleDto } from '../puzzles/puzzle.service';
import { bookShareUrl } from '../puzzles/book-share-ref';
import { fenSideToMove, tryLoadFen } from '../../shared/chess/puzzle-move.util';
import { SnackbarService } from '../../core/snackbar.service';
import { SendToWorksheetComponent } from '../worksheets/send-to-worksheet.component';
import { WorksheetService } from '../worksheets/worksheet.service';
import { preMoveComment } from '../worksheets/worksheet-items.util';
import { AuthService } from '../../core/auth.service';
import { FavoritesService } from '../../core/favorites.service';
import { SharePuzzleDialogComponent } from '../puzzles/share-puzzle-dialog.component';
import { LoadingSpinnerComponent } from '../../shared/loading-spinner/loading-spinner.component';
import { LineWhyComponent } from '../puzzles/line-why.component';
import { LoadErrorComponent } from '../../shared/load-error/load-error.component';
import { groupByChapter } from '../../shared/lines/chapter-groups.util';
import { MarkSet } from '../../shared/lines/mark-set';
import { CourseLanguageService, CourseRef } from './course-language.service';
import { labelOr } from './course-language.util';
import { CourseLangPickerComponent, MachineNoteComponent } from './course-lang-picker.component';
import { isBoardHotkey } from '../../shared/keyboard.util';
import { ShortcutId, available, shortcutOf, LaterShortcuts } from '../../shared/shortcuts/shortcuts';
import { singleColumnSignal } from '../../shared/fullscreen/single-column';
import { HasPresentation, PresentView } from '../../shared/present/present-frame';
import { lineListKey } from '../../shared/reading/line-list-keys';
import { pathOfCursor, placeOf } from '../../shared/reading/own-moves';
import { ReadingCursor } from '../../shared/reading/reading-cursor';
import { LineStore } from '../lines/line-store';
import { injectLineStores } from '../lines/line-stores';
import { LineViewComponent } from '../lines/line-view.component';
import { courseReading, splitCourseComment } from './course-reading';
import { publicOrigin } from '../../core/partner-site';

/** Eine Gruppe von Linien unter einem Kapitel (name=null → „ohne Kapitel"). Die Gruppierung selbst
 *  liegt in `shared/lines/chapter-groups.util` — sie teilt sich diese Ansicht mit der
 *  Repertoire-Linienliste. */
interface ChapterGroup {
  /** Kapitel-SCHLÜSSEL (Original); null = „ohne Kapitel". */
  name: string | null;
  /** Angezeigter Name (Übersetzung, sonst das Original). */
  label: string | null;
  lines: BookPuzzleDto[];
}

/**
 * „Durchsehen"-Ansicht eines Kurses: die gewählte Linie in der gemeinsamen Brettansicht (`app-line-view`), alle Linien
 * (optional nur ein Kapitel) im Reiter „Linien“. Kein Quiz, kein Fortschritt, keine Zeitmessung; eigene Züge und
 * Notizen landen in der „Eigenen Analyse“, der Kurs bleibt, wie er ist.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.Default,
  selector: 'app-course-browse',
  standalone: true,
  imports: [
    CommonModule, RouterModule, MatButtonModule, MatIconModule, MatTooltipModule, IconLabelDirective,
    MatDialogModule, TranslatePipe, LoadingSpinnerComponent,
    SendToWorksheetComponent, CourseLangPickerComponent, MachineNoteComponent, LoadErrorComponent,
    LineWhyComponent, LineViewComponent],
  template: `
    @if (loading) {
      <app-loading-spinner />
    } @else if (loadError !== null || !selected || !store()) {
      <div class="plain">
        <a mat-button class="back-btn" [routerLink]="['/courses', bookId]" [queryParams]="backParams"><mat-icon>arrow_back</mat-icon>{{ 'courses.browse.backToCourse' | translate }}</a>
        @if (loadError !== null) { <app-load-error [error]="loadError" messageKey="courses.browse.loadFailed" (retry)="retryLoad()" /> }
        @else { <p class="empty-state">{{ 'courses.browse.empty' | translate }}</p> }
      </div>
    } @else {
      <app-line-view with-lines area="courses" [cursor]="reading" [store]="store()!" [title]="lineTitle(selected) || selected.round || bookTitle" [chips]="chips"
                     [flipped]="orientation === 'black'" [split]="splitComment" [playable]="playable">
        <!-- Eine Stufe hoch: zur Seite DIESES Kurses, ein Kapitel dort aufgeklappt, nicht zur Kursliste (Nutzerwunsch 29.11.). -->
        <a mat-icon-button class="back back-btn" [routerLink]="['/courses', bookId]" [queryParams]="backParams" [appIconLabel]="'courses.browse.backToCourse' | translate"><mat-icon>arrow_back</mat-icon></a>
        <div line-actions class="line-step">
          <button mat-icon-button type="button" class="prev-line" (click)="prevLine()" [disabled]="selectedIndex <= 0" [appIconLabel]="'courses.browse.prevLine' | translate"><mat-icon>chevron_left</mat-icon></button>
          <span>{{ 'repertoire.shareLine.lineOf' | translate: { n: selectedIndex + 1, total: lines.length } }}</span>
          <button mat-icon-button type="button" class="next-line" (click)="nextLine()" [disabled]="selectedIndex >= lines.length - 1" [appIconLabel]="'courses.browse.nextLine' | translate"><mat-icon>chevron_right</mat-icon></button>
          <button mat-icon-button type="button" class="autoplay" (click)="toggleAutoplay()" [disabled]="reading.line().moves.length === 0" [appIconLabel]="(autoplay() ? 'courses.browse.pause' : 'courses.browse.play') | translate">
            <mat-icon>{{ autoplay() ? 'pause' : 'play_arrow' }}</mat-icon>
          </button>
          <!-- Genau DIESE Stellung aufs Aufgabenblatt, auch mitten in der Linie. -->
          <app-send-to-worksheet [asButton]="true" labelKey="worksheets.send.position" (pick)="sendPositionToWorksheet($event)" />
        </div>
        <!-- Persönliche Taktiken (1.001.0): warum die Linie zu ihrer Partie gehört. -->
        <app-line-why line-lead class="browse-why" [why]="selected.why ?? null" />
        @if (selected.commentMachine) { <app-machine-note line-foot [clickable]="!!courseLang.source(langRef)" (original)="showOriginal()" /> }
        <section line-list class="line-list" [attr.aria-label]="'courses.browse.lines' | translate">
          <div class="list-tools">
            <app-course-lang-picker [languages]="courseLang.languages(langRef)" [value]="courseLang.effective(langRef)" (picked)="pickLanguage($event)" />
            <button mat-stroked-button type="button" class="fc-btn" (click)="printFlashcards()" [matTooltip]="'courses.flashcards.browseTooltip' | translate"><mat-icon>style</mat-icon>{{ 'courses.flashcards.button' | translate }}</button>
            @if (marked.size > 0) {
              <button mat-stroked-button type="button" class="fc-btn fc-btn--marked" (click)="openMarkedFlashcards()" [matTooltip]="'courses.flashcards.markedTooltip' | translate"><mat-icon>star</mat-icon>{{ 'courses.flashcards.markedButton' | translate }} ({{ marked.size }})</button>
            }
          </div>
          <!-- Einfache Liste statt role=listbox (F1-016): die Zeilen tragen Kästchen und Knöpfe, eine Listbox darf nur Optionen
               enthalten und verlangt Pfeiltasten-Bedienung. Die gewählte Linie meldet aria-current. -->
          @for (g of groups; track g.name) {
            @if (chapterName === undefined && groups.length > 1) {
              @if (foldChapters()) {
                <!-- Falz-Runde 16.10. (Handy 16–27 Bildschirme): einspaltig sind die Kapitel Aufklapper — offen ist das
                     Kapitel der gewählten Linie, die übrigen zeigen nur Kopf + Linienzahl (4.6 Regel 11). -->
                <button type="button" class="chapter-head chapter-toggle" [attr.aria-expanded]="isChapterOpen(g)"
                        (click)="toggleChapter(g)">
                  <span class="chapter-name">{{ g.label || ('courses.browse.noChapter' | translate) }}</span>
                  <span class="chapter-count">{{ (g.lines.length === 1 ? 'courses.browse.lineCountOne' : 'courses.browse.lineCount') | translate:{ count: g.lines.length } }}</span>
                  <mat-icon aria-hidden="true">{{ isChapterOpen(g) ? 'expand_less' : 'expand_more' }}</mat-icon>
                </button>
              } @else {
                <div class="chapter-head">{{ g.label || ('courses.browse.noChapter' | translate) }}</div>
              }
            }
            @for (line of (chapterLinesShown(g)); track line.id) {
              <div class="line-row" [class.active]="selected?.id === line.id">
                <!-- Persistente Flashcard-Markierung (Server, geräteübergreifend). -->
                <!-- Das Label ist die Trefferfläche (am Handy 44 × 44 px, d5-rk-browse-linienzeile-tippziel-klein). -->
                <label class="line-pick-hit">
                  <input type="checkbox" class="line-pick" [checked]="marked.has(line.id)"
                         (click)="toggleMark(line, $event)"
                         [matTooltip]="'courses.flashcards.pick' | translate"
                         [attr.aria-label]="'courses.flashcards.pick' | translate" />
                </label>
                <button type="button" class="line-item"
                        [attr.aria-current]="selected?.id === line.id ? 'true' : null"
                        (click)="selectLine(line)">
                  @if (!line.isInfoOnly) {
                    <span class="status-icon" [ngClass]="'status-' + lineStatus(line)">
                      @if (lineStatus(line) === 'solved') {
                        <mat-icon [matTooltip]="'courses.browse.solved' | translate">check_circle</mat-icon>
                        <span class="sr-only">{{ 'courses.browse.solved' | translate }}</span>
                      } @else if (lineStatus(line) === 'failed') {
                        <mat-icon [matTooltip]="'courses.browse.failed' | translate">cancel</mat-icon>
                        <span class="sr-only">{{ 'courses.browse.failed' | translate }}</span>
                      }
                    </span>
                  }
                  <span class="line-idx">{{ lineNumber(line) }}</span>
                  <!-- UI-Sweep 2026-10-11 (r2-rp-browse-list): zweizeilig statt abgeschnitten, voller Titel im title. -->
                  <span class="line-label" [attr.title]="lineLabel(line)">{{ lineLabel(line) || ('courses.browse.line' | translate) }}</span>
                  @if (line.isInfoOnly) {
                    <mat-icon class="info-badge" [matTooltip]="'courses.browse.infoLine' | translate">menu_book</mat-icon>
                  }
                </button>
                <div class="line-actions">
                  @if (isLoggedIn && !line.isInfoOnly) {
                    <button mat-icon-button class="line-action" (click)="toggleFavorite(line, $event)"
                            [class.faved]="isFavorite(line)"
                            [appIconLabel]="(isFavorite(line) ? 'courses.browse.unfavorite' : 'courses.browse.favorite') | translate"
                            [attr.aria-pressed]="isFavorite(line)">
                      <mat-icon>{{ isFavorite(line) ? 'favorite' : 'favorite_border' }}</mat-icon>
                    </button>
                  }
                  <button mat-icon-button class="line-action" (click)="shareLine(line, $event)"
                          [appIconLabel]="'courses.browse.share' | translate">
                    <mat-icon>share</mat-icon>
                  </button>
                </div>
              </div>
            }
          }
        </section>
      </app-line-view>
    }
  `,
  styles: [`
    .plain { max-width: min(var(--page-max-width), 96vw); margin: 16px auto; padding: 0 16px; box-sizing: border-box; }
    .empty-state { color: color-mix(in srgb, var(--rh-ink) 60%, transparent); font-style: italic; }
    .line-step { display: flex; align-items: center; font-size: 0.85rem; white-space: nowrap; }
    .list-tools { display: flex; flex-wrap: wrap; gap: 8px; padding-bottom: 8px; }
    .line-pick-hit { display: inline-flex; align-items: center; justify-content: center; flex: none;
      align-self: stretch; padding: 0 2px 0 6px; cursor: pointer; }
    .line-pick { margin: 0; cursor: pointer; accent-color: var(--mat-sys-primary); }
    .chapter-head {
      font-size: 0.72rem; font-weight: 700; text-transform: uppercase; letter-spacing: .04em;
      color: color-mix(in srgb, var(--rh-ink) 55%, transparent); padding: 10px 8px 4px;
    }
    .chapter-toggle {
      display: flex; align-items: center; gap: 8px; width: 100%; min-height: 44px; text-align: left; cursor: pointer;
      padding: 8px; background: none; border: 0; border-top: 1px solid color-mix(in srgb, currentColor 10%, transparent); font-family: inherit;
    }
    .chapter-toggle:first-child { border-top: 0; }
    .chapter-toggle .chapter-name { flex: 1 1 auto; min-width: 0; }
    .chapter-toggle .chapter-count { flex: none; font-weight: 400; text-transform: none; letter-spacing: 0; }
    .chapter-toggle mat-icon { flex: none; font-size: 20px; width: 20px; height: 20px; }
    .line-row {
      display: flex; align-items: center; border-radius: 6px;
    }
    .line-row:hover { background: color-mix(in srgb, currentColor 8%, transparent); }
    .line-row.active { background: color-mix(in srgb, var(--mat-sys-primary, #1565c0) 18%, transparent); }
    .line-item {
      display: flex; align-items: center; gap: 8px; flex: 1; min-width: 0; text-align: left;
      background: none; border: none; cursor: pointer; color: inherit;
      padding: 7px 8px; border-radius: 6px; font-size: 0.85rem;
    }
    .line-row.active .line-item { font-weight: 600; }
    .status-icon { display: inline-flex; width: 18px; flex: none; }
    /* Status für Screenreader (das Symbol ist aria-hidden, der Tooltip hängt an einem nicht fokussierbaren Element). */
    .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
    .status-icon mat-icon { font-size: 18px; width: 18px; height: 18px; }
    .status-icon.status-solved mat-icon { color: var(--rh-success); }
    .status-icon.status-failed mat-icon { color: color-mix(in srgb, var(--rh-error) 80%, var(--rh-ink)); }
    .line-idx { font-variant-numeric: tabular-nums; opacity: 0.55; min-width: 22px; text-align: right; }
    .line-label { flex: 1; min-width: 0; overflow: hidden; display: -webkit-box; -webkit-box-orient: vertical;
      -webkit-line-clamp: 2; line-clamp: 2; overflow-wrap: anywhere; line-height: 1.3; }
    @media (max-width: 299.98px) { .line-row { flex-wrap: wrap; } .line-item { flex: 1 0 100%; box-sizing: border-box; } .line-actions { margin-left: auto; } }   /* Handy mit UI-Größe ab 150 % (DESIGN 3.7) */
    .info-badge { font-size: 16px; width: 16px; height: 16px; opacity: 0.6; }
    .line-actions { display: flex; align-items: center; flex: none; padding-right: 2px; }
    /* Herz/Teilen sitzen auf der Textzeile: ohne padding 0 rechnete der Icon-Knopf sein Polster für 40 px
       und schob das Symbol in der 30-px-Box nach unten (r2-rp-browse-list). */
    .line-action {
      width: 30px; height: 30px; line-height: 30px; padding: 0;
      display: inline-flex; align-items: center; justify-content: center;
      --mdc-icon-button-state-layer-size: 30px; --mdc-icon-button-icon-size: 17px;
      color: var(--mat-sys-on-surface-variant);
    }
    .line-action mat-icon { font-size: 17px; width: 17px; height: 17px; }
    .line-action.faved mat-icon { color: #e53935; }
    /* d5-rk-browse-linienzeile-tippziel-klein (DESIGN: Tippziele ≥ 44 px): am Handy/Touch waren Linienzeilen ~31 px
       hoch, Kästchen 13 px und Herz/Teilen 30 px — jetzt 44-px-Zeile, Kästchen in 44 × 44 Trefferfläche, Knöpfe 44 px. */
    @media (pointer: coarse), (max-width: 599.98px) {
      .line-row { min-height: 44px; }
      .line-pick-hit { min-width: 44px; min-height: 44px; padding: 0; }
      .line-pick { width: 20px; height: 20px; }
      .line-action { width: 44px; height: 44px; line-height: 44px; --mdc-icon-button-state-layer-size: 44px; }
    }
  `]
})
export class CourseBrowseComponent implements OnInit, OnDestroy, HasPresentation {
  bookId!: number;
  /** undefined = ganzes Buch; sonst der (aufgelöste) Kapitelname (null = „ohne Kapitel"). */
  chapterName: string | null | undefined = undefined;
  /** Angezeigter Name des gefilterten Kapitels (Übersetzung aus der Kapitelliste, sonst das Original). */
  chapterDisplay: string | null = null;
  bookTitle = '';
  /** Gewählter Kapitel-Index (Route) — für das Neuladen in einer anderen Sprache. */
  private chapterIndex: number | null = null;
  /** Abfrage des Zurück-Pfeils: im Kapitel `?chapter=<Index>`, damit die Kursseite genau dieses Kapitel aufklappt. */
  get backParams(): Record<string, number> | null {
    return this.chapterIndex != null ? { chapter: this.chapterIndex } : null;
  }
  /** Dateiname des Kurses (aus den Linien) — Schlüssel für die Sprachwahl am Einzel-Puzzle. */
  private fileName: string | null = null;

  loading = true;
  /** Fehler des Erst-Ladens (Linien oder Kapitel, F1-014): `app-load-error` statt „keine Linien“. */
  loadError: unknown = null;
  lines: BookPuzzleDto[] = [];
  groups: ChapterGroup[] = [];

  /** Einspaltig (bis 899.98 px) werden die Kapitel zu Aufklappern (Falz-Runde 16.10.). */
  readonly foldChapters = singleColumnSignal();
  /** Ausdrücklich auf-/zugeklappte Kapitel (Schlüssel); `null` = noch nichts getippt → offen ist das Kapitel der Auswahl. */
  private openChapters: Set<string | null> | null = null;

  selected: BookPuzzleDto | null = null;
  selectedIndex = -1;

  readonly reading = new ReadingCursor();
  readonly splitComment = splitCourseComment;
  readonly store = signal<LineStore | null>(null);
  private readonly lineStores = injectLineStores(this.reading);
  orientation: 'white' | 'black' = 'white';
  /** Muster-Diagramme, die keine Regelstellung sind, lassen sich nur ansehen. */
  playable = true;

  readonly autoplay = signal(false);
  private autoplayTimer: ReturnType<typeof setInterval> | null = null;

  private readonly lineView = viewChild(LineViewComponent);
  presentView(): PresentView | null { return this.lineView()?.presentView() ?? null; }

  /** Bearbeitungsstatus je Linie (✓ gelöst / ✗ versucht-aber-nicht-gelöst) + favorisierte Linien. */
  private solvedIds = new Set<number>();
  private failedIds = new Set<number>();
  private favoriteIds = new MarkSet<number>();

  constructor(
    private route: ActivatedRoute,
    private router: Router,
    private courseService: CourseService,
    private snackbar: SnackbarService,
    private translate: TranslateService,
    private auth: AuthService,
    private favorites: FavoritesService,
    private dialog: MatDialog,
    private worksheets: WorksheetService,
    readonly courseLang: CourseLanguageService,
  ) {}

  /** Dieser Kurs für die Sprachwahl. */
  get langRef(): CourseRef {
    return { bookId: this.bookId, fileName: this.fileName };
  }

  /** Angezeigter Linien-Titel (Übersetzung, sonst das Original). */
  lineTitle(line: BookPuzzleDto): string | null {
    return labelOr(line.titleLabel, line.title);
  }

  /** Beschriftung in der Liste: Titel, sonst die Rundenangabe der PGN — außer sie wiederholt nur die Nummer davor („1 1“). */
  lineLabel(line: BookPuzzleDto): string | null {
    const title = this.lineTitle(line);
    if (title) return title;
    return line.round && line.round !== String(this.lineNumber(line)) ? line.round : null;
  }

  /** Sprache gewählt: merken und die Linien in ihr neu laden — Linie und Zug bleiben stehen. */
  pickLanguage(lang: string): void {
    this.courseLang.setChoice(this.langRef, lang);
    this.load(this.chapterIndex, true);
  }

  /** „maschinell übersetzt" angeklickt → aufs Original. */
  showOriginal(): void {
    const source = this.courseLang.source(this.langRef);
    if (source) this.pickLanguage(source);
  }

  get isLoggedIn(): boolean { return this.auth.isLoggedIn; }

  get chips(): string[] {
    const line = this.selected;
    return line ? [this.bookTitle, labelOr(line.chapterLabel, line.chapter) ?? ''].filter(Boolean) : [];
  }

  ngOnInit(): void {
    this.bookId = Number(this.route.snapshot.paramMap.get('bookId'));
    const chapIdxRaw = this.route.snapshot.paramMap.get('chapterIndex');
    const chapterIndex = chapIdxRaw != null ? Number(chapIdxRaw) : null;
    this.chapterIndex = chapterIndex;
    this.load(chapterIndex);
    this.loadStatus();
    // Welche Sprachen der Kurs hat (für die Auswahl) — still, die Linien nennen sie ohnehin mit.
    this.courseLang.ensureLanguages(this.bookId, () => this.courseService.getTranslations(this.bookId));
  }

  /** Lädt den Pro-Linien-Bearbeitungsstatus (✓/✗) + die favorisierten Buch-Linien des Users. */
  /**
   * Die Stellung, die gerade auf dem Brett steht (beliebiger Halbzug der Linie, auch eine
   * angeklickte Kommentar-Variante), aufs Aufgabenblatt schicken. Bewusst der Brett-Stand und
   * nicht die Aufgaben-Stellung der Linie: hier blättert man durch und findet das Diagramm, das
   * man drucken will.
   */
  sendPositionToWorksheet(target: number | null): void {
    const line = this.selected, c = this.reading;
    if (!line) return;
    // In einer Variante gibt es keine Lösung: dann bleibt die Aufgabe eine zum Rechnen.
    const main = !c.away(), at = c.index() + 1, fen = c.position().fen;
    // Steht das Brett genau auf der Aufgabenstellung der Linie, kommt der Kommentar mit, den der Löser dort
    // vor dem ersten eigenen Zug zeigt (ohne Lösung) — mitten in der Linie passte er nicht zur Stellung.
    const sp = typeof line.startPly === 'number' ? line.startPly : 0;
    const text = main && at === Math.max(sp + 1, 0) ? preMoveComment(line) : '';
    this.worksheets.sendAndNotify(target, [{
      fen,
      ...(text ? { text } : {}),
      // Ausrichtung = wer HIER am Zug ist (nicht die Sicht der Linie): auf dem Blatt und hinter
      // dem geteilten Link löst diese Seite die Aufgabe.
      orientation: fenSideToMove(fen) === 'w' ? 'white' : 'black',
      // Der Rest der Kurslinie, ohne selbst angehängte Züge.
      solutionMoves: main ? line.moves.split(' ').filter(Boolean).slice(at).join(' ') : '',
      sourceThemes: line.tags ?? '',
      source: 'Book',
      sourceId: line.id,
      bookId: this.bookId,
    }]);
  }

  private loadStatus(): void {
    this.courseService.getLineStatus(this.bookId).subscribe({
      next: s => { this.solvedIds = new Set(s.solvedIds); this.failedIds = new Set(s.failedIds); },
      error: () => {},
    });
    // Persistente Flashcard-Markierungen des Users in diesem Kurs.
    this.courseService.getFlashcardMarks(this.bookId).subscribe({
      next: m => this.marked.replace(m.lineIds),
      error: () => {},
    });
    if (this.isLoggedIn) {
      this.favorites.list(500).subscribe({
        next: favs => this.favoriteIds.replace(favs.filter(f => f.source === 'Book').map(f => f.puzzleId)),
        error: () => {},
      });
    }
  }

  ngOnDestroy(): void {
    this.stopAutoplay();
    this.closeLine();
  }

  /**
   * Linien laden — in der gewählten Sprache (`?lang=`). `keepPosition`: nach einem Sprachwechsel
   * dieselbe Linie und denselben Halbzug wieder aufschlagen (nur die Texte ändern sich).
   */
  private load(chapterIndex: number | null, keepPosition = false): void {
    const keep = keepPosition && this.selected ? { id: this.selected.id, path: pathOfCursor(this.reading) } : null;
    if (!keep) { this.loading = true; this.loadError = null; }
    // Sprachwechsel (keep): die Linien stehen schon — nur melden, nicht durch den Ladefehler ersetzen.
    const failed = (err: unknown) => {
      this.loading = false;
      if (keep) this.snackbar.info(this.translate.instant('courses.browse.loadFailed'), { action: 'common.ok', duration: 3000 });
      else this.loadError = err ?? true;
    };
    const lang = this.courseLang.requestLang(this.langRef);
    this.courseService.getBookPuzzles(this.bookId, lang).subscribe({
      next: puzzles => {
        this.bookTitle = puzzles.find(p => p.bookTitle)?.bookTitle || puzzles[0]?.bookFileName || '';
        this.fileName = puzzles[0]?.bookFileName ?? this.fileName;
        this.courseLang.rememberFile(this.bookId, this.fileName);
        this.courseLang.noteLines(this.langRef, puzzles);
        if (chapterIndex != null) {
          // Kapitelname über die Kapitel-Übersicht auflösen, dann Linien darauf filtern. Gefiltert wird
          // über den SCHLÜSSEL (Original), angezeigt das Label.
          this.courseService.getChapters(this.bookId, lang).subscribe({
            next: chapters => {
              const ch = chapters.find(c => c.index === chapterIndex);
              this.chapterName = ch ? ch.name : null;
              this.chapterDisplay = ch ? labelOr(ch.label, ch.name) : null;
              this.setLines(puzzles.filter(p => (p.chapter || null) === (this.chapterName ?? null)), keep);
              this.loading = false;
            },
            // Kapitel angefragt, aber nicht auflösbar: Ladefehler statt stillschweigend das ganze Buch (F1-014).
            error: err => failed(err),
          });
        } else {
          this.chapterName = undefined;
          this.chapterDisplay = null;
          this.setLines(puzzles, keep);
          this.loading = false;
        }
      },
      error: err => failed(err),
    });
  }

  /** „Erneut versuchen“ des Ladefehlers. */
  retryLoad(): void { this.load(this.chapterIndex); }

  private setLines(lines: BookPuzzleDto[], keep: { id: number; path: string[] } | null = null): void {
    this.lines = lines;
    this.groups = this.groupByChapter(lines);
    const again = keep ? lines.find(l => l.id === keep.id) : undefined;
    if (again) {
      this.selectLine(again);
      const at = placeOf(this.reading.lines(), keep!.path);
      if (at) this.reading.goTo(at.line, at.index);
    } else if (lines.length) {
      this.selectLine(lines[0]);
    }
  }

  /** Gruppiert die Linien nach Kapitel in Vorkommens-Reihenfolge (Server liefert bereits nach Round sortiert).
   *  Gruppiert wird über den SCHLÜSSEL (`chapter`), beschriftet mit dem Label der ersten Linie, die eins trägt. */
  private groupByChapter(lines: BookPuzzleDto[]): ChapterGroup[] {
    return groupByChapter(lines, line => line.chapter || null)
      .map(g => ({
        name: g.key,
        label: labelOr(g.lines.find(l => l.chapterLabel)?.chapterLabel, g.key),
        lines: g.lines,
      }));
  }

  /** Ist das Kapitel aufgeklappt? Ohne Aufklapper (breit, ein Kapitel, Kapitelfilter) immer. */
  isChapterOpen(g: ChapterGroup): boolean {
    if (!this.foldChapters() || this.chapterName !== undefined || this.groups.length <= 1) return true;
    if (this.openChapters) return this.openChapters.has(g.name);
    return !!this.selected && g.lines.includes(this.selected);
  }

  /** Die Linien eines Kapitels, die gerade in der Liste stehen (zugeklappt: keine). */
  chapterLinesShown(g: ChapterGroup): BookPuzzleDto[] {
    return this.isChapterOpen(g) ? g.lines : [];
  }

  toggleChapter(g: ChapterGroup): void {
    const open = new Set(this.groups.filter(x => this.isChapterOpen(x)).map(x => x.name));
    if (open.has(g.name)) open.delete(g.name); else open.add(g.name);
    this.openChapters = open;
  }

  /** 1-basierte laufende Nummer der Linie in der aktuellen (gefilterten) Liste. */
  lineNumber(line: BookPuzzleDto): number {
    return this.lines.indexOf(line) + 1;
  }

  /** Bearbeitungsstatus der Linie: gelöst (✓), versucht-aber-nicht-gelöst (✗) oder noch offen. */
  lineStatus(line: BookPuzzleDto): 'solved' | 'failed' | 'none' {
    if (this.solvedIds.has(line.id)) return 'solved';
    if (this.failedIds.has(line.id)) return 'failed';
    return 'none';
  }

  isFavorite(line: BookPuzzleDto): boolean {
    return this.favoriteIds.has(line.id);
  }

  /** Linie „lieben"/entlieben (optimistisch, Rollback bei Serverfehler; idempotent). */
  toggleFavorite(line: BookPuzzleDto, ev: Event): void {
    ev.stopPropagation();
    if (!this.isLoggedIn) return;
    // Optimistisch umschalten, bei Serverfehler zurueckrollen — dieselbe Mechanik wie bei den
    // Flashcard-Markierungen, deshalb derselbe Helfer (`MarkSet`). Der Favoriten-Tracker der
    // Loeser (`features/puzzles/favorite-tracker.ts`) bleibt bewusst eigen: er fuehrt ZWEI Ids
    // und uebernimmt die Server-Antwort als Wahrheit.
    this.favoriteIds.toggle(line.id, (id, next) =>
      next ? this.favorites.add('book', id) : this.favorites.remove('book', id));
  }

  /** Teilen-Dialog für eine Linie (Deep-Link auf das einzelne Buch-Puzzle + „An Freund schicken"). */
  shareLine(line: BookPuzzleDto, ev: Event): void {
    ev.stopPropagation();
    const url = bookShareUrl(publicOrigin(), line.id);
    this.dialog.open(SharePuzzleDialogComponent, {
      data: {
        url,
        puzzleId: line.id,
        source: 'book',
        needsShareLink: this.isLoggedIn && !!line.needsShareLink,
        canChallenge: this.isLoggedIn && !line.isInfoOnly,
      },
      width: '400px',
      maxWidth: '94vw',
    });
  }

  /** PERSISTENT als Flashcard markierte Linien (Server-Zustand, beim Laden geholt). */
  marked = new MarkSet<number>();

  /** Markierung umschalten — optimistisch, bei Fehler zurückrollen (siehe `MarkSet`). */
  toggleMark(line: { id: number }, event: Event): void {
    event.stopPropagation();
    this.marked.toggle(line.id, (id, next) => this.courseService.setFlashcardMark(this.bookId, id, next));
  }

  /** Eigener Bereich „nur markierte Flashcards" dieses Kurses. */
  openMarkedFlashcards(): void {
    this.router.navigate(['/courses', this.bookId, 'flashcards'], { queryParams: { marked: 1 } });
  }

  /** Aktuelle Ansicht (Kapitel bzw. ganzer Kurs) als Flashcards. */
  printFlashcards(): void {
    const queryParams: Record<string, string> = {};
    if (this.chapterName !== undefined) queryParams['chapter'] = this.chapterName || '';
    this.router.navigate(['/courses', this.bookId, 'flashcards'], { queryParams });
  }

  selectLine(line: BookPuzzleDto): void {
    this.stopAutoplay();
    this.selected = line;
    // Springt die Auswahl (Tasten, „Nächste Linie") in ein zugeklapptes Kapitel, klappt es auf.
    if (this.openChapters) this.openChapters.add(line.chapter || null);
    this.selectedIndex = this.lines.indexOf(line);
    // Orientierung aus der Seite am Zug in der Startstellung.
    this.orientation = fenSideToMove(line.fen) === 'w' ? 'white' : 'black';
    this.playable = !!tryLoadFen(line.fen);
    this.closeLine();
    const base = courseReading(line), title = [this.bookTitle, this.lineTitle(line) || line.round].filter(Boolean).join(' · ');
    const store = this.playable ? this.lineStores(base, title) : new LineStore(base);
    this.reading.load(store.lines());
    this.store.set(store);
  }

  private closeLine(): void {
    const store = this.store();
    this.store.set(null);
    store?.destroy();
  }

  /** Spielt die Linie ab, in der man steht; wer selbst blättert, hält sie an. */
  toggleAutoplay(): void {
    if (this.autoplay()) { this.stopAutoplay(); return; }
    const c = this.reading;
    if (c.atEnd()) c.first();
    this.autoplay.set(true);
    let shown = c.position();
    this.autoplayTimer = setInterval(() => {
      if (c.position() !== shown || c.atEnd()) { this.stopAutoplay(); return; }
      c.next();
      shown = c.position();
      if (c.atEnd()) this.stopAutoplay();
    }, 1100);
  }

  private stopAutoplay(): void {
    this.autoplay.set(false);
    if (this.autoplayTimer) { clearInterval(this.autoplayTimer); this.autoplayTimer = null; }
  }

  prevLine(): void {
    if (this.selectedIndex > 0) this.selectLine(this.lines[this.selectedIndex - 1]);
  }
  nextLine(): void {
    if (this.selectedIndex < this.lines.length - 1) this.selectLine(this.lines[this.selectedIndex + 1]);
  }

  @HostListener('window:keydown', ['$event'])
  onKeyDown(e: KeyboardEvent): void {
    // Nicht im offenen Menue („An Aufgabenblatt"): Pfeil runter waehlte dort das Ziel UND sprang zur naechsten
    // Linie — Enter schickte dann deren Stellung aufs Blatt.
    if (!isBoardHotkey(e) || !this.selected) return;
    const by = lineListKey(shortcutOf(e), this.reading, this.splitComment);
    if (!by) return;
    e.preventDefault();
    if (by < 0) this.prevLine(); else this.nextLine();
  }

  shortcuts(): ShortcutId[] {
    if (!this.selected) return [];
    return available([this.selectedIndex < this.lines.length - 1, 'nextLine'], [this.selectedIndex > 0, 'previousLine']);
  }
  laterShortcuts(): LaterShortcuts | null { return this.selected ? null : { when: 'line', keys: ['previous', 'next', 'first', 'last', 'nextLine', 'previousLine'] }; }
}
