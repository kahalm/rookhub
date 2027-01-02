import { Component, Input, Output, EventEmitter, OnChanges, OnInit, computed, signal, ChangeDetectionStrategy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterLink } from '@angular/router';
import { CountPipe } from '../../shared/format/count';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatMenuModule } from '@angular/material/menu';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { Observable } from 'rxjs';
import { RepertoireLine, lineTitle } from './repertoire-viewer.service';
import { getRepertoireOffline } from './repertoire-offline.util';
import { RepertoireTrainingService, LineStateDto } from './repertoire-training.service';
import {
  autoChapterColors, ChapterColorChoice, mergeChapterColorsFromServer, readChapterColorOverrides, readRepertoireColor, rootSideOf,
  setChapterColorOverride, storeRepertoireColor, TrainColor,
} from '../../shared/repertoire/repertoire-color.util';
import { groupByChapter } from '../../shared/lines/chapter-groups.util';
import { MarkSet } from '../../shared/lines/mark-set';
import { SanPipe } from '../../shared/chess/san.pipe';
import { pgnHeaderText } from '../../shared/pgn-viewer/pgn-header.util';
import { MatDialog } from '@angular/material/dialog';
import { injectOptional } from '../../core/inject-optional';
import { SnackbarService } from '../../core/snackbar.service';
import { ConfirmService } from '../../shared/confirm-dialog/confirm-dialog.component';
import { openTrainOrderDialog } from './train-order-dialog.component';
import { SpokenMovesDirective } from '../../shared/chess/spoken-moves.directive';

/** Ein Chapter-Bucket mit seinen Linien. Reihenfolge = erstes Auftreten im PGN (die Gruppierung
 *  selbst liegt in `shared/lines/chapter-groups.util`, geteilt mit der Kurs-Durchsicht). */
interface ChapterGroup {
  chapter: string;
  lines: RepertoireLine[];
  expanded: boolean;
}

type LineStatus = 'new' | 'due' | 'scheduled' | 'paused';
// (Flashcards-Auswahl: siehe `picked` in der Komponente — Linien-Schlüssel, nicht Indizes.)

@Component({
  changeDetection: ChangeDetectionStrategy.Default,
  selector: 'app-repertoire-lines',
  standalone: true,
  imports: [SpokenMovesDirective,
    CommonModule, RouterLink, CountPipe, MatIconModule, MatButtonModule, MatMenuModule,
    MatTooltipModule, TranslatePipe, SanPipe,
  ],
  template: `
      <div class="lines-list">
        @if (picking && !offline && repertoireId != null) {
          <div class="pick-bar" role="status">
            <span class="pick-count">{{ 'repertoire.lines.pickCount' | translate: { count: marked.size | count } }}</span>
            <a mat-button [routerLink]="['/repertoires', repertoireId, 'flashcards']" [queryParams]="{ marked: 1 }" [disabled]="marked.size === 0">
              <mat-icon>style</mat-icon>{{ 'repertoire.lines.sr.flashcardsShort' | translate }}
            </a>
            <button mat-button type="button" class="pick-done" (click)="picking = false">{{ 'repertoire.decisions.done' | translate }}</button>
          </div>
        }
        @if (chapterGroups().length === 0) {
          <div class="empty-state">{{ (filtered ? 'repertoire.lines.noMatch' : 'repertoire.lines.empty') | translate }}</div>
        } @else {
          @for (group of chapterGroups(); track group.chapter) {
            <div class="chapter-block">
              <div class="chapter-head">
                <button class="chapter-toggle" (click)="toggleChapter(group.chapter)"
                        [attr.aria-expanded]="group.expanded"
                        [attr.aria-label]="'repertoire.lines.toggleChapter' | translate">
                  <mat-icon>{{ group.expanded ? 'expand_more' : 'chevron_right' }}</mat-icon>
                  <!-- UI-Sweep 2026-10-11 (r2-rg-rep-question): „?" (PGN-Platzhalter) heißt „ohne Kapitel"; der
                       SCHLÜSSEL bleibt (Trainer, Kapitelfarben). -->
                  <span class="chapter-name">{{ chapterLabel(group.chapter) || ('repertoire.lines.noChapter' | translate) }}</span>
                  <span class="chapter-count">{{ (group.lines.length === 1 ? 'courses.detail.lineCountOne' : 'courses.detail.lineCount') | translate: { count: group.lines.length | count } }}</span>
                </button>
                @if (repertoireId != null) {
                  <!-- Nur wenn sich die Kapitel darin unterscheiden, sonst sagt es das gedrehte Brett. -->
                  @if (mixedColors()) {
                    <span class="chapter-color" [ngClass]="chapterColor(group)" [matTooltip]="colorTooltip(group) | translate">
                      {{ (chapterColor(group) === 'w' ? 'repertoire.lines.color.white' : 'repertoire.lines.color.black') | translate }}
                    </span>
                  }
                  @if (!offline || group.chapter) {
                  <button mat-icon-button [matMenuTriggerFor]="chapterMenu" [disabled]="busy"
                          [attr.aria-label]="'repertoire.lines.sr.chapterActions' | translate"><mat-icon>more_vert</mat-icon></button>
                  }
                  <mat-menu #chapterMenu="matMenu">
                    @if (group.chapter) {
                      <a mat-menu-item [routerLink]="['/repertoires', repertoireId, 'train']" [queryParams]="{ mode: 'learn', chapter: group.chapter }"><mat-icon>school</mat-icon>{{ 'repertoire.lines.sr.learn' | translate }}</a>
                      <a mat-menu-item [routerLink]="['/repertoires', repertoireId, 'train']" [queryParams]="{ chapter: group.chapter }"><mat-icon>fitness_center</mat-icon>{{ 'repertoire.lines.sr.review' | translate }}</a>
                    }
                    @if (!offline) {
                    <button mat-menu-item (click)="promote(chapterKeys(group))"><mat-icon>playlist_add</mat-icon>{{ 'repertoire.lines.sr.addToPool' | translate }}</button>
                    <button mat-menu-item (click)="makeDue(chapterKeys(group))"><mat-icon>bolt</mat-icon>{{ 'repertoire.lines.sr.makeDue' | translate }}</button>
                    <button mat-menu-item (click)="setPaused(chapterKeys(group), true)"><mat-icon>pause_circle</mat-icon>{{ 'repertoire.lines.sr.pause' | translate }}</button>
                    <button mat-menu-item (click)="setPaused(chapterKeys(group), false)"><mat-icon>play_circle</mat-icon>{{ 'repertoire.lines.sr.resume' | translate }}</button>
                    <button mat-menu-item class="chapter-reset" (click)="resetChapter(group)"><mat-icon>restart_alt</mat-icon>{{ 'repertoire.lines.sr.resetChapter' | translate }}</button>
                    <button mat-menu-item (click)="shareChapter.emit({ chapter: group.chapter, lines: group.lines })"><mat-icon>share</mat-icon>{{ 'repertoire.shareLine.chapterAction' | translate }}</button>
                    <div class="menu-label">{{ 'repertoire.lines.color.title' | translate }}</div>
                    <button mat-menu-item role="menuitemradio" class="color-auto" [attr.aria-checked]="chapterChoice(group) === 'auto'" (click)="setChapterColor(group, 'auto')">
                      <mat-icon>{{ chapterChoice(group) === 'auto' ? 'radio_button_checked' : 'radio_button_unchecked' }}</mat-icon>{{ 'repertoire.lines.color.auto' | translate }}
                    </button>
                    <button mat-menu-item role="menuitemradio" [attr.aria-checked]="chapterChoice(group) === 'w'" (click)="setChapterColor(group, 'w')">
                      <mat-icon>{{ chapterChoice(group) === 'w' ? 'radio_button_checked' : 'radio_button_unchecked' }}</mat-icon>{{ 'repertoire.lines.color.white' | translate }}
                    </button>
                    <button mat-menu-item role="menuitemradio" [attr.aria-checked]="chapterChoice(group) === 'b'" (click)="setChapterColor(group, 'b')">
                      <mat-icon>{{ chapterChoice(group) === 'b' ? 'radio_button_checked' : 'radio_button_unchecked' }}</mat-icon>{{ 'repertoire.lines.color.black' | translate }}
                    </button>
                    }
                  </mat-menu>
                }
              </div>
              @if (group.expanded) {
                <!-- b1-rk-repertoire-linien-handy-lang: je Kapitel höchstens LINES_PER_CHAPTER Linien, Rest auf Tipp. -->
                @for (line of shownLines(group); track line.gameIndex; let li = $index) {
                  @let state = status(line);
                  @let title = (lineTitle(line) | san:'text') || ('repertoire.lines.lineN' | translate:{ n: li + 1 });
                  <div class="line-item row-item rh-tile" [class.picking]="picking && !offline">
                    <!-- Markierung für Flashcards (Server, geräteübergreifend): Kästchen nur beim Auswählen, einzeln über ⋮. -->
                    @if (picking && !offline) {
                    <label class="line-pick-hit" [matTooltip]="'courses.flashcards.pick' | translate">
                      <input type="checkbox" class="line-pick" [checked]="marked.has(line.lineKey)"
                             (click)="toggleMark(line, $event)"
                             [attr.aria-label]="('courses.flashcards.pick' | translate) + ': ' + title" />
                    </label>
                    }
                    <button type="button" class="line-main row-main rh-tile-target" appSpokenMoves (click)="lineSelected.emit(line.gameIndex)">
                      <span class="row-headline">
                        <span class="line-players row-title">{{ title }}</span>
                        @if (line.own) { <span class="own-badge" [matTooltip]="'repertoire.tree.ownTip' | translate">{{ 'repertoire.tree.own' | translate }}</span> }
                        @if (!picking && marked.has(line.lineKey)) {
                          <mat-icon class="mark-badge" aria-hidden="false" [attr.aria-label]="'repertoire.lines.marked' | translate" [matTooltip]="'repertoire.lines.marked' | translate">style</mat-icon>
                        }
                        @if (line.opening) { <span class="line-opening">{{ line.opening }}</span> }
                      </span>
                      <span class="line-summary row-meta">{{ line.summary | san:'text' }}</span>
                    </button>
                    @if (line.isInfo) {
                      <span class="sr-badge info" [matTooltip]="'repertoire.lines.infoTooltip' | translate"><mat-icon aria-hidden="true">info</mat-icon>{{ 'repertoire.lines.info' | translate }}</span>
                    } @else {
                      <span class="sr-badge" [ngClass]="state" [matTooltip]="badgeTooltip(line) | translate">
                        <mat-icon aria-hidden="true">{{ STATE_ICON[state] }}</mat-icon>{{ 'repertoire.lines.sr.state.' + state | translate }}
                        @if (level(line); as lv) { <span class="sr-level">S{{ lv }}</span> }
                      </span>
                      @if (repertoireId != null) {
                        <a [matButton]="state === 'new' || state === 'due' ? 'tonal' : 'outlined'" class="line-action row-action" [routerLink]="['/repertoires', repertoireId, 'train']"
                           [queryParams]="state === 'new' ? { mode: 'learn', line: line.lineKey } : { line: line.lineKey }"
                           [attr.aria-label]="((state === 'new' ? 'repertoire.lines.sr.learn' : 'repertoire.lines.sr.addShort') | translate) + ': ' + title">
                          <mat-icon>{{ state === 'new' ? 'school' : 'fitness_center' }}</mat-icon><span class="act-label">{{ (state === 'new' ? 'repertoire.lines.sr.learn' : 'repertoire.lines.sr.addShort') | translate }}</span>
                        </a>
                      }
                    }
                    @if (repertoireId != null) {
                      <button mat-icon-button class="line-menu-btn" [matMenuTriggerFor]="lineMenu" [disabled]="busy"
                              (click)="$event.stopPropagation()"
                              [attr.aria-label]="'repertoire.lines.sr.lineActions' | translate"><mat-icon>more_vert</mat-icon></button>
                      <mat-menu #lineMenu="matMenu">
                        @if (!line.isInfo) {
                          <a mat-menu-item [routerLink]="['/repertoires', repertoireId, 'train']" [queryParams]="{ mode: 'learn', line: line.lineKey }"><mat-icon>school</mat-icon>{{ 'repertoire.lines.sr.learn' | translate }}</a>
                          @if (!offline) {
                          <button mat-menu-item (click)="promote([line.lineKey])"><mat-icon>playlist_add</mat-icon>{{ 'repertoire.lines.sr.addToPool' | translate }}</button>
                          <button mat-menu-item (click)="makeDue([line.lineKey])"><mat-icon>bolt</mat-icon>{{ 'repertoire.lines.sr.makeDue' | translate }}</button>
                          @if (state === 'paused') {
                            <button mat-menu-item (click)="setPaused([line.lineKey], false)"><mat-icon>play_circle</mat-icon>{{ 'repertoire.lines.sr.resume' | translate }}</button>
                          } @else {
                            <button mat-menu-item (click)="setPaused([line.lineKey], true)"><mat-icon>pause_circle</mat-icon>{{ 'repertoire.lines.sr.pause' | translate }}</button>
                          }
                          @if (state !== 'new') {
                            <button mat-menu-item class="line-reset" (click)="resetLine(line, title)"><mat-icon>restart_alt</mat-icon>{{ 'repertoire.lines.sr.resetChapter' | translate }}</button>
                          }
                          }
                        }
                        @if (!offline) {
                          <button mat-menu-item class="mark-item" (click)="toggleMark(line)"><mat-icon>style</mat-icon>{{ (marked.has(line.lineKey) ? 'repertoire.lines.unmark' : 'courses.flashcards.pick') | translate }}</button>
                          <button mat-menu-item (click)="shareLine.emit(line)"><mat-icon>share</mat-icon>{{ 'repertoire.shareLine.action' | translate }}</button>
                        }
                        <button mat-menu-item (click)="downloadLine.emit(line)"><mat-icon>download</mat-icon>{{ 'repertoire.downloadLine' | translate }}</button>
                      </mat-menu>
                    }
                  </div>
                }
                @if (hiddenCount(group) > 0) {
                  <button mat-button type="button" class="show-more" (click)="showAll(group.chapter)">
                    {{ (hiddenCount(group) === 1 ? 'repertoire.lines.showMoreOne' : 'repertoire.lines.showMore') | translate: { count: hiddenCount(group) } }}
                  </button>
                }
              }
            </div>
          }
        }
      </div>
  `,
  styles: [`
    /* b1-rk-linienliste-auswahl-klein: Tippziel 44 px (DESIGN 1.5), Kästchen 18 px mittig darin. */
    .line-pick-hit { flex: 0 0 auto; display: inline-flex; align-items: center; justify-content: center;
      min-width: 44px; min-height: 44px; cursor: pointer; }
    .line-pick { width: 18px; height: 18px; margin: 0; cursor: pointer; accent-color: var(--mat-sys-primary); }
    .show-more { display: block; margin: 4px auto 8px; }
    :host { display: block; height: 100%; }
    /* Die Liste richtet sich nach IHRER Breite: neben dem Brett ist sie auch am großen Bildschirm schmal. */
    .lines-list { overflow-y: auto; height: 100%; container-type: inline-size; }
    .pick-bar { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; min-height: 48px; padding: 0 4px 0 12px;
      position: sticky; top: 0; z-index: 3; background: var(--mat-sys-surface-container); }
    .pick-count { flex: 1; font-size: .875rem; }
    .chapter-block { margin-bottom: 8px; }
    .chapter-head { display: flex; align-items: center; gap: 4px; min-height: 48px; padding-right: 4px; border-radius: 6px;
      background: var(--mat-sys-surface-container-high); }
    .chapter-toggle { flex: 1; min-width: 0; display: flex; align-items: center; gap: 6px; min-height: 48px;
      background: none; border: none; border-radius: 6px; padding: 4px 6px; text-align: left; cursor: pointer; font: inherit; color: inherit; }
    .chapter-toggle:hover { background: color-mix(in srgb, currentColor 6%, transparent); }
    .chapter-toggle mat-icon { flex: none; }
    .chapter-name { font-weight: 500; flex: 1; min-width: 0; overflow-wrap: anywhere; hyphens: auto; }
    .chapter-count { flex: none; color: var(--mat-sys-on-surface-variant); font-size: .8125rem; }
    .chapter-color { flex: none; font-size: .6875rem; font-weight: 500; line-height: 1.6; padding: 0 8px; border-radius: 999px; border: 1px solid var(--mat-sys-outline); }
    .chapter-color.w { background: #f5f5f5; color: #222; }
    .chapter-color.b { background: #222; color: #f5f5f5; }
    .menu-label { padding: 6px 16px 2px; font-size: 11px; font-weight: 700; text-transform: uppercase;
      letter-spacing: .04em; opacity: .6; }
    .line-item { grid-template: 'main state act menu' / minmax(0, 1fr) 104px 112px 44px; column-gap: 8px; }
    .line-item.picking { grid-template: 'pick main state act menu' / 44px minmax(0, 1fr) 104px 112px 44px; padding-left: 0; }
    .line-pick-hit { grid-area: pick; }
    .line-main { grid-area: main; width: 100%; background: none; border: 0; font: inherit; color: inherit; text-align: left; cursor: pointer; }
    .sr-badge { grid-area: state; }
    .line-action { grid-area: act; }
    .line-menu-btn { grid-area: menu; }
    .line-players { flex: 0 1 auto; }
    .line-opening { flex: 1 1 0; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: .8125rem; color: var(--mat-sys-on-surface-variant); }
    .line-summary { color: var(--mat-sys-on-surface-variant); }
    .mark-badge { flex: none; width: 18px; height: 18px; font-size: 18px; color: var(--mat-sys-primary); }
    .own-badge { flex: none; padding: 0 7px; border: 1px solid color-mix(in srgb, currentColor 40%, transparent); border-radius: 999px; font-size: .6875rem; line-height: 1.6; }
    /* Stand: Symbol und Wort in einer Farbe, die Stufe leise dahinter. */
    .sr-badge { display: inline-flex; align-items: center; gap: 4px; justify-self: start; font-size: .8125rem; line-height: 1.4; white-space: nowrap; color: var(--mat-sys-on-surface-variant); }
    .sr-badge mat-icon { flex: none; width: 18px; height: 18px; font-size: 18px; }
    .sr-badge.due { color: var(--rh-warn); }
    .sr-badge.scheduled { color: var(--rh-success); }
    .sr-badge.info { color: var(--mat-sys-on-surface-variant); }
    .sr-level { color: var(--mat-sys-on-surface-variant); font-size: .75rem; }
    /* Schmale Liste (Handy, neben dem Brett am Tablet): der Stand als dritte Zeile, der Knopf nur mit Symbol. */
    @container (max-width: 519.98px) {
      .line-item { grid-template: 'main act menu' auto 'state act menu' auto / minmax(0, 1fr) auto 44px; column-gap: 4px; padding: 0 0 0 4px; align-content: center; }
      .line-item.picking { grid-template: 'pick main act menu' auto 'pick state act menu' auto / 44px minmax(0, 1fr) auto 44px; }
      .line-item .line-main { padding: 6px 0 0; }
      .line-item .sr-badge { padding-bottom: 6px; }
      .line-item .sr-badge mat-icon { width: 16px; height: 16px; font-size: 16px; }
      .act-label { display: none; }
      .line-item .line-action { min-width: 44px; padding: 0 10px; }
      .line-item .line-action mat-icon { margin: 0; }
    }
    /* Handy mit UI-Größe ab 150 % (DESIGN 3.7): Name und Züge über die ganze Breite, darunter Stand und Knöpfe. */
    @container (max-width: 259.98px) {
      .line-item { grid-template: 'main main main' auto 'state act menu' auto / minmax(0, 1fr) auto 44px; }
      .line-item.picking { grid-template: 'pick main main main' auto 'state state act menu' auto / 44px minmax(0, 1fr) auto 44px; }
      .sr-level, .line-item .sr-badge mat-icon, .chapter-count { display: none; }
    }
    .empty-state { color: var(--mat-sys-on-surface-variant); }
  `],
})
export class RepertoireLinesComponent implements OnInit, OnChanges {
  // `lines` liegt hinter einem Signal, damit das `chapterGroups`-computed darauf reagiert (die
  // Linien werden async nachgeladen; ein plain @Input() würde das computed nicht invalidieren).
  private linesSig = signal<RepertoireLine[]>([]);
  @Input() set lines(v: RepertoireLine[]) {
    this.linesSig.set(v ?? []);
    this.initCollapsed();
  }
  get lines(): RepertoireLine[] { return this.linesSig(); }
  /** Stellungsfilter aktiv: dann alle Treffer offen, ohne Kapitel-Zuklappen und ohne „Weitere …“. */
  private readonly filteredSig = signal(false);
  @Input() set filtered(v: boolean) { this.filteredSig.set(!!v); }
  get filtered(): boolean { return this.filteredSig(); }

  /** Ansicht aus der gespeicherten Kopie: Trainingsstand von dort, nichts, was den Server braucht. */
  @Input() offline = false;

  /** PERSISTENT als Flashcard markierte Linien (Linien-Schlüssel, Server-Zustand). */
  marked = new MarkSet<string>();
  private marksLoadedFor: number | null = null;

  /** Kästchen zum Markieren vor jeder Linie (⋮ im Kopf der Seite). */
  picking = false;

  /** Markierung umschalten — optimistisch, bei Fehler zurückrollen (siehe `MarkSet`). */
  toggleMark(line: RepertoireLine, event?: Event): void {
    event?.stopPropagation();
    const id = this.repertoireId;
    if (id == null) return;
    this.marked.toggle(line.lineKey, (key, next) => this.training.setFlashcardMark(id, key, next));
  }

  /** Markierungen laden, sobald die Repertoire-Id da ist (Input kann nach ngOnInit eintreffen). */
  private ensureMarksLoaded(): void {
    if (this.offline || this.repertoireId == null || this.marksLoadedFor === this.repertoireId) return;
    this.marksLoadedFor = this.repertoireId;
    this.training.getFlashcardMarks(this.repertoireId).subscribe({
      next: m => this.marked.replace(m.lineKeys),
      error: () => {},
    });
  }

  /** Repertoire-Id (für Deep-Links + SR-Aktionen). Ohne Id keine SR-UI. */
  @Input() repertoireId: number | null = null;

  @Output() lineSelected = new EventEmitter<number>();
  /** Trainingsfarbe eines Kapitels festgelegt — die Detailseite dreht ihr Brett danach (d3-rk-schwarz-repertoire-brett-nicht-gedreht). */
  @Output() chapterColorChanged = new EventEmitter<void>();
  /** „Diese Linie als öffentlichen Link teilen" — der Container baut das PGN + ruft die API. */
  @Output() shareLine = new EventEmitter<RepertoireLine>();
  @Output() downloadLine = new EventEmitter<RepertoireLine>();
  /** „Kapitel teilen" — alle Linien des Kapitels als EIN öffentlicher Link (je Linie eine Partie im PGN). */
  @Output() shareChapter = new EventEmitter<{ chapter: string; lines: RepertoireLine[] }>();
  busy = false;
  private readonly states = signal<Map<string, LineStateDto>>(new Map());
  private readonly collapsed = signal<Set<string>>(new Set());
  /** Startzustand der Kapitel schon gesetzt (einmal je Komponente, beim ersten vollen Linienstand). */
  private collapsedInit = false;
  /** Kapitel, in denen der Nutzer „Weitere … anzeigen“ getippt hat. */
  private showAllIn = signal<Set<string>>(new Set());
  /** Manuelle Trainingsfarb-Overrides je Kapitel (localStorage, pro Gerät). */
  private colorOverrides = signal<Record<string, TrainColor>>({});

  constructor(private training: RepertoireTrainingService) {}

  /** Für den Dialog „Reihenfolge im Training"; `null` nur in Specs, die die Komponente mit `new` bauen. */
  private readonly dialog = injectOptional(MatDialog);
  private readonly confirm = injectOptional(ConfirmService);
  private readonly snackbar = injectOptional(SnackbarService);
  private readonly translate = injectOptional(TranslateService);

  /** „Reihenfolge im Training" dieses Repertoires (⋮ der Linienleiste) — der geteilte Dialog lädt und speichert selbst. */
  openTrainOrder(): void {
    if (this.repertoireId == null || !this.dialog) return;
    openTrainOrderDialog(this.dialog, { repertoireId: this.repertoireId });
  }

  ngOnInit(): void {
    this.loadStates();
    this.ensureMarksLoaded();
    if (this.repertoireId != null) {
      const repId = this.repertoireId;
      this.colorOverrides.set(readChapterColorOverrides(repId));
      this.repertoireColor.set(readRepertoireColor(repId));
      // Kapitelfarben aus dem Konto (1.020.2) — nach dem Abmelden/auf neuem Gerät sonst wieder die Auto-Erkennung.
      // `?.`: Test-Doubles ohne die Methode; ein Fehler lässt den Gerätestand stehen.
      if (!this.offline) this.training.getConfig?.(repId)?.subscribe({
        next: cfg => {
          const recolored = storeRepertoireColor(repId, cfg?.repertoireColor);
          const changed = mergeChapterColorsFromServer(repId, cfg?.chapterColors) || recolored;
          // Immer neu lesen: seit dem Öffnen kann die Seite den Gerätestand geändert haben (`?trainColor=`, Farbe des Repertoires).
          this.colorOverrides.set(readChapterColorOverrides(repId));
          this.repertoireColor.set(readRepertoireColor(repId));
          if (changed) this.chapterColorChanged.emit();
        },
        error: () => { /* Gerätestand */ },
      });
    }
  }

  ngOnChanges(): void {
    this.ensureMarksLoaded();
  }

  private loadStates(): void {
    if (this.repertoireId == null) return;
    if (this.offline) {
      this.states.set(new Map((getRepertoireOffline(this.repertoireId)?.states ?? []).map(s => [s.lineKey, s])));
      return;
    }
    this.training.getLineStates(this.repertoireId).subscribe({
      next: list => this.states.set(new Map(list.map(s => [s.lineKey, s]))),
      error: () => {},
    });
  }

  readonly chapterGroups = computed<ChapterGroup[]>(() => {
    const collapsed = this.collapsed();
    const filtered = this.filteredSig();
    return groupByChapter(this.lines, line => line.chapter || '')
      .map(g => ({ chapter: g.key, lines: g.lines, expanded: filtered || !collapsed.has(g.key) }));
  });

  /**
   * b1-rk-repertoire-linien-handy-lang (DESIGN 4.6 Regel 11): ein großes Repertoire lief seit der Liste ohne eigenen
   * Scrollkasten am Handy über ≈ 14 Bildschirme. Ab COLLAPSE_FROM Linien in mehreren Kapiteln startet nur das erste
   * Kapitel offen (der Zähler im Kopf zeigt die Menge); einmalig — danach gilt, was der Nutzer auf-/zuklappt.
   */
  private initCollapsed(): void {
    if (this.collapsedInit || this.filteredSig() || !this.lines.length) return;
    this.collapsedInit = true;
    if (this.lines.length <= RepertoireLinesComponent.COLLAPSE_FROM) return;
    const keys = groupByChapter(this.lines, line => line.chapter || '').map(g => g.key);
    if (keys.length > 1) this.collapsed.set(new Set(keys.slice(1)));
  }

  static readonly COLLAPSE_FROM = 20;
  static readonly LINES_PER_CHAPTER = 15;

  /** Sichtbare Linien eines Kapitels: höchstens LINES_PER_CHAPTER, außer bei Filter oder nach „Weitere …“. */
  shownLines(group: ChapterGroup): RepertoireLine[] {
    if (this.filteredSig() || this.showAllIn().has(group.chapter)) return group.lines;
    return group.lines.slice(0, RepertoireLinesComponent.LINES_PER_CHAPTER);
  }

  hiddenCount(group: ChapterGroup): number {
    return group.lines.length - this.shownLines(group).length;
  }

  showAll(chapter: string): void {
    this.showAllIn.set(new Set(this.showAllIn()).add(chapter));
  }

  toggleChapter(chapter: string): void {
    const next = new Set(this.collapsed());
    if (next.has(chapter)) next.delete(chapter); else next.add(chapter);
    this.collapsed.set(next);
  }

  // ===== Trainingsfarbe je Kapitel =====

  /** Automatisch erkannte Trainingsfarbe je Kapitel (Mehrheit der `[ChessableColor]`-Köpfe, sonst der „Seite des letzten Zugs"). */
  private readonly autoColors = computed<Map<string, TrainColor>>(() =>
    autoChapterColors(this.lines.map(l => ({
      chapter: l.chapter, side: l.lastMoveSide, rootSide: rootSideOf(l.startFen), header: l.headerColor,
    }))));

  private readonly repertoireColor = signal<TrainColor | null>(null);

  /** Eigene Wahl für dieses Kapitel, `auto` = keine. */
  chapterChoice(group: ChapterGroup): ChapterColorChoice { return this.colorOverrides()[group.chapter] ?? 'auto'; }

  /** Effektive Trainingsfarbe eines Kapitels: manueller Override, sonst Farbe des Repertoires, sonst Auto-Erkennung. */
  chapterColor(group: ChapterGroup): TrainColor {
    return this.colorOverrides()[group.chapter] ?? this.repertoireColor() ?? this.autoColors().get(group.chapter) ?? 'w';
  }

  /** Werden die Kapitel mit verschiedenen Farben trainiert? */
  mixedColors(): boolean { return new Set(this.chapterGroups().map(g => this.chapterColor(g))).size > 1; }

  /** Tooltip der Farbmarke: woher die geltende Farbe kommt (dieselbe Rangfolge wie `chapterColor`). */
  colorTooltip(group: ChapterGroup): string {
    if (this.colorOverrides()[group.chapter]) return 'repertoire.lines.color.tooltipOwn';
    return this.repertoireColor() ? 'repertoire.lines.color.tooltipRepertoire' : 'repertoire.lines.color.tooltip';
  }

  /** Trainingsfarbe eines Kapitels dauerhaft festlegen, `auto` = Festlegung zurücknehmen. */
  setChapterColor(group: ChapterGroup, color: ChapterColorChoice): void {
    if (this.repertoireId == null) return;
    setChapterColorOverride(this.repertoireId, group.chapter, color, true);
    const { [group.chapter]: _, ...rest } = this.colorOverrides();
    this.colorOverrides.set(color === 'auto' ? rest : { ...rest, [group.chapter]: color });
    this.chapterColorChanged.emit();
  }

  // ===== SR-Status + Aktionen =====

  status(line: RepertoireLine): LineStatus {
    const st = this.states().get(line.lineKey);
    if (!st) return 'new';
    if (st.paused) return 'paused';
    if (!st.inPool) return 'new';
    return new Date(st.positionDueAt ?? st.dueAt).getTime() <= Date.now() ? 'due' : 'scheduled';
  }

  readonly STATE_ICON: Record<LineStatus, string> = { new: 'add_circle_outline', due: 'schedule', scheduled: 'check_circle', paused: 'pause_circle' };

  /** Stufe 1–9 der Linie, 0 = noch keine. */
  level(line: RepertoireLine): number {
    const st = this.states().get(line.lineKey);
    return this.status(line) === 'new' ? 0 : st?.positionLevel ?? st?.level ?? 0;
  }

  readonly lineTitle = lineTitle;

  /** Anzeige-Name eines Kapitels: der PGN-Platzhalter „?" zählt als „ohne Kapitel" (leer). */
  chapterLabel(chapter: string): string { return pgnHeaderText(chapter); }

  badgeTooltip(line: RepertoireLine): string {
    return 'repertoire.lines.sr.status.' + this.status(line);
  }

  // Info-Linien bleiben aus allen SR-Aktionen draußen (der Trainer fragt sie nicht ab).
  /** Alle markierten Linien, auch die von Suche oder Stellung gerade ausgeblendeten. */
  markedKeys(): string[] { return [...this.marked]; }

  allKeys(): string[] { return this.lines.filter(l => !l.isInfo).map(l => l.lineKey); }
  chapterKeys(group: ChapterGroup): string[] { return group.lines.filter(l => !l.isInfo).map(l => l.lineKey); }

  promote(keys: string[]): void {
    if (this.repertoireId == null || !keys.length) return;
    this.run(this.training.promote(this.repertoireId, keys));
  }
  makeDue(keys: string[]): void {
    if (this.repertoireId == null || !keys.length) return;
    this.run(this.training.makeDue(this.repertoireId, keys));
  }
  setPaused(keys: string[], paused: boolean): void {
    if (this.repertoireId == null || !keys.length) return;
    this.run(this.training.setPaused(this.repertoireId, keys, paused));
  }

  /** Fortschritt der Linien dieses Kapitels löschen (danach „noch nicht im Pool") — nach Rückfrage mit der Zahl der
   *  Linien: bei aktivem Stellungsfilter sind das nur die gezeigten. */
  resetChapter(group: ChapterGroup): void {
    const repId = this.repertoireId;
    const keys = this.chapterKeys(group);
    if (repId == null || !keys.length || !this.confirm) return;
    const chapter = this.chapterLabel(group.chapter) || this.translate?.instant('repertoire.lines.noChapter');
    this.confirm.ask(keys.length === 1 ? 'repertoire.lines.sr.resetChapterConfirmOne' : 'repertoire.lines.sr.resetChapterConfirm',
      { chapter, count: keys.length }, { confirm: this.translate?.instant('common.reset') }).subscribe(ok => {
      if (!ok) return;
      this.busy = true;
      this.training.resetLines(repId, keys).subscribe({
        next: () => { this.busy = false; this.loadStates(); },
        error: () => { this.busy = false; this.snackbar?.warn(this.translate?.instant('repertoireTrainer.resetFailed')); },
      });
    });
  }

  /** Fortschritt EINER Linie löschen, nach Rückfrage mit ihrem Namen. */
  resetLine(line: RepertoireLine, name: string): void {
    const repId = this.repertoireId;
    if (repId == null || !this.confirm) return;
    this.confirm.ask('repertoire.lines.sr.resetLineConfirm', { line: name }, { confirm: this.translate?.instant('common.reset') }).subscribe(ok => {
      if (!ok) return;
      this.busy = true;
      this.training.resetLines(repId, [line.lineKey]).subscribe({
        next: () => { this.busy = false; this.loadStates(); },
        error: () => { this.busy = false; this.snackbar?.warn(this.translate?.instant('repertoireTrainer.resetFailed')); },
      });
    });
  }

  private run(obs: Observable<unknown>): void {
    this.busy = true;
    obs.subscribe({ next: () => { this.busy = false; this.loadStates(); }, error: () => { this.busy = false; } });
  }
}
