import { ChangeDetectionStrategy, Component, computed, inject, input, model, output } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslatePipe } from '@ngx-translate/core';
import { IconLabelDirective } from '../../shared/icon-label/icon-label.directive';
import { SendToWorksheetComponent } from '../worksheets/send-to-worksheet.component';
import { CourseLine, CourseManageChapter } from './course.types';
import { CalcEdition } from './calc-editions.service';
import { FlashcardBoardComponent } from './flashcards/flashcard-board.component';
import { PreferencesService } from '../../core/preferences.service';
import { flatBoardTheme, lineLink, lineOrientation, lineSideKey } from './line-diagram.util';
import { CountPipe } from '../../shared/format/count';
import { stripSolution } from '../../shared/course-text';

/**
 * Eine Zeile der Kapitelliste auf der Kurs-Detailseite: Kopf (Aufklapper, Name bzw. Umbenennen-Feld, Zähler,
 * Kalkulationspunkte, Calc-Serie-Marke, Balken, ▶ und ⋮-Menü) und die aufgeklappten Linien. Reine Darstellung —
 * jede Aktion geht als Ereignis an {@link CourseDetailComponent}, die lädt, fragt nach und speichert (Zerlegung Z29).
 *
 * Aufgeklappt stehen die Linien als Raster kleiner Diagramme (statisches SVG, Seite am Zug unten, Brett-Design und
 * Figurensatz des Nutzers) statt als FEN-Text — Wunsch 02.12. zu Kurs 452. Jedes Diagramm wird erst gezeichnet, wenn es
 * ins Bild scrollt (`@defer (on viewport)`), damit Kapitel mit Hunderten Linien leicht bleiben. Die FEN steht im
 * Tooltip und hinter „FEN kopieren“.
 */
@Component({
  selector: 'app-chapter-row',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    DatePipe, FormsModule, RouterLink, MatButtonModule, MatCheckboxModule, MatIconModule, MatMenuModule, MatProgressBarModule,
    MatProgressSpinnerModule, MatTooltipModule, IconLabelDirective, TranslatePipe, SendToWorksheetComponent,
    FlashcardBoardComponent, CountPipe,
  ],
  templateUrl: './chapter-row.component.html',
  styleUrls: ['./chapter-row.component.scss'],
})
export class ChapterRowComponent {
  /** Kommentar unter dem Kapitel-Diagramm ohne angehängte Lösung — die Kachel steht VOR dem Lösen. */
  taskComment(comment: string | null | undefined): string { return comment ? stripSolution(comment) : ''; }

  readonly chapter = input.required<CourseManageChapter>();
  readonly bookId = input.required<number>();
  /** Kurstitel — für die Beschreibung eines aus dem Kapitel angelegten Aufgabenblatts. */
  readonly courseTitle = input('');
  /** Heute — Datum in der Herkunftsnotiz des neuen Blatts. */
  readonly today = new Date();
  /** Angezeigter Kapitelname (Übersetzung bzw. „ohne Kapitel"). */
  readonly label = input('');
  readonly isCalculation = input(false);
  readonly canManage = input(false);
  /** Linien-Editor möglich (`canManage`, kein Quell-PGN, kein Kalkulationsbuch). */
  readonly canEditLines = input(false);
  /** Kurs ohne lösbare Aufgaben — dann keine Kapitelbalken (siehe `CourseDetailComponent.isEmptyQuiz`). */
  readonly isEmptyQuiz = input(false);
  readonly canCreateWeekly = input(false);
  readonly busy = input(false);
  readonly expanded = input(false);
  readonly loadingLines = input(false);
  /** Geladene Linien (`undefined` = noch nicht geladen). */
  readonly lines = input<CourseLine[] | undefined>(undefined);
  /** Wird dieses Kapitel gerade umbenannt? Der Entwurf gehört der Seite (`renameDraft`, zweiseitig). */
  readonly renaming = input(false);
  readonly renameDraft = model('');
  /** Punkte der Selbstbewertung („14 / 24"); leer = nicht bewertet. */
  readonly calcScore = input('');
  readonly edition = input<CalcEdition | null>(null);
  readonly startLink = input<unknown[] | null>(null);
  readonly startParams = input<Record<string, unknown> | null>(null);

  /** Auswahlmodus der Seite: Häkchen je Linie, Diagramm schaltet statt zu öffnen. */
  readonly selecting = input(false);
  /** Ausgewählte Linien-IDs (kursweit; die Seite reicht bei jeder Änderung eine NEUE Menge herein). */
  readonly selectedIds = input<ReadonlySet<number>>(new Set<number>());

  readonly expandToggle = output<void>();
  private static nextId = 0;
  protected readonly expanderId = `chapter-expander-${ChapterRowComponent.nextId++}`;
  /** Häkchen an einer Linie gesetzt/entfernt. */
  readonly toggleLine = output<{ line: CourseLine; on: boolean }>();
  /** „Alle Linien dieses Kapitels“ gesetzt/entfernt. */
  readonly selectAll = output<{ lines: CourseLine[]; on: boolean }>();
  readonly addLines = output<void>();
  readonly startRename = output<void>();
  readonly commitRename = output<void>();
  readonly cancelRename = output<void>();
  readonly openEdition = output<void>();
  /** Kapitel aufs Aufgabenblatt (`null` = Zwischenablage). */
  readonly sendToWorksheet = output<number | null>();
  readonly createWeekly = output<void>();
  readonly downloadChapterPgn = output<void>();
  readonly resetChapter = output<void>();
  /** Alle Aufgaben des Kapitels als gelöst markieren. */
  readonly markSolved = output<void>();
  readonly deleteChapter = output<void>();
  readonly downloadLinePgn = output<CourseLine>();
  readonly copyLineFen = output<CourseLine>();
  readonly deleteLine = output<CourseLine>();

  private readonly prefs = inject(PreferencesService);
  /** Brett-Design + Figurensatz beim Aufklappen (die Diagramme sind reine Vorschau, kein eigener Einstellungsweg). */
  readonly look = computed(() => {
    this.lines();   // beim (Neu-)Laden der Linien frisch lesen
    return { boardTheme: flatBoardTheme(this.prefs.boardTheme), pieceSet: this.prefs.pieceSet || 'cburnett' };
  });

  /** Was sich aufs Blatt schicken lässt: Linien mit Lösung und Info-Linien (wie `itemsFromLines`); reine
   *  Stellungen ohne Züge stellen keine Frage und wären beim Senden ohnehin übersprungen. */
  selectable(line: CourseLine): boolean { return line.isInfoOnly || line.moveCount > 0; }
  readonly selectableLines = computed(() => (this.lines() ?? []).filter(l => this.selectable(l)));
  readonly allSelected = computed(() => {
    const ids = this.selectedIds();
    const list = this.selectableLines();
    return list.length > 0 && list.every(l => ids.has(l.id));
  });
  readonly someSelected = computed(() => {
    const ids = this.selectedIds();
    return !this.allSelected() && this.selectableLines().some(l => ids.has(l.id));
  });

  readonly orientation = lineOrientation;
  readonly sideKey = lineSideKey;
  link(line: CourseLine): unknown[] { return lineLink(this.bookId(), line, this.isCalculation()).link; }
  linkParams(line: CourseLine): Record<string, unknown> | null {
    return lineLink(this.bookId(), line, this.isCalculation()).params;
  }
}
