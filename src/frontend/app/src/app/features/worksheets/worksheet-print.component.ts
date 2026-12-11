import { ChangeDetectionStrategy, ChangeDetectorRef, Component, DestroyRef, OnInit, inject } from '@angular/core';
import { apiErrorText } from '../../core/api-error';
import { SnackbarService } from '../../core/snackbar.service';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { FlashcardBoardComponent } from '../courses/flashcards/flashcard-board.component';
import { QrCodeComponent } from '../../shared/qr-code/qr-code.component';
import { Worksheet, WorksheetItem, WorksheetService, worksheetBoardTheme } from './worksheet.service';
import { whiteToMove as fenWhiteToMove } from '../../shared/chess/fen-side';
import { whiteToMoveView } from '../../shared/chess/color-mirror';

/** Eine Aufgabe auf dem Papier: Stellung, Nummer und die Worte des Erstellers — nie die Lösung. */
export interface PrintTask {
  /** Fortlaufende Nummer über das ganze Dokument (1-basiert). */
  no: number;
  fen: string;
  orientation: 'white' | 'black';
  whiteToMove: boolean;
  heading: string;
  text: string;
}

/** Aufgabe → Druckaufgabe (Stellung, Sicht, wer zieht, Worte — nie die Lösung). */
export function toPrintTask(item: WorksheetItem, no: number): PrintTask {
  return {
    no,
    fen: item.fen,
    orientation: item.orientation,
    whiteToMove: fenWhiteToMove(item.fen),
    heading: item.heading,
    text: item.text,
  };
}

/** Zerlegt die Aufgaben in Seiten; die letzte Seite bleibt bewusst unaufgefüllt. */
export function toSheets(tasks: PrintTask[], perSheet: number): PrintTask[][] {
  const size = perSheet > 0 ? perSheet : 6;
  const sheets: PrintTask[][] = [];
  for (let i = 0; i < tasks.length; i += size) sheets.push(tasks.slice(i, i + size));
  return sheets;
}

/** Raster einer A4-Seite (hochkant) für eine Dichte. */
export interface PrintLayout {
  cols: number;
  rows: number;
  /** Brettbreite im Druck (mm), inklusive Koordinaten-Rand. */
  boardMm: number;
  /** Schreiblinien je Aufgabe. */
  lines: number;
  /** Zeilen Begleittext, bevor abgeschnitten wird. */
  textLines: number;
  /** Kleinere Schrift im Aufgabenkopf (schmale Spalten). */
  dense: boolean;
}

/**
 * Raster je Dichte. Rechengrundlage: 186 × ~243 mm fürs Raster (A4 minus 12-mm-Ränder, Kopf- und
 * Fußzeile mit QR-Code), 4 mm Abstand. Zeilenhöhe = Kopf (~5 mm) + Brett + Text + Linien (je ~4 mm) —
 * bei 8/12/16 je Seite (vier Reihen à ~58 mm) bleibt neben dem Brett genau eine Schreiblinie.
 */
const LAYOUTS: Record<number, PrintLayout> = {
  1: { cols: 1, rows: 1, boardMm: 125, lines: 8, textLines: 8, dense: false },
  2: { cols: 1, rows: 2, boardMm: 76, lines: 5, textLines: 6, dense: false },
  4: { cols: 2, rows: 2, boardMm: 66, lines: 3, textLines: 4, dense: false },
  6: { cols: 2, rows: 3, boardMm: 58, lines: 2, textLines: 2, dense: false },
  8: { cols: 2, rows: 4, boardMm: 44, lines: 1, textLines: 1, dense: false },
  9: { cols: 3, rows: 3, boardMm: 52, lines: 2, textLines: 1, dense: true },
  12: { cols: 3, rows: 4, boardMm: 43, lines: 1, textLines: 1, dense: true },
  16: { cols: 4, rows: 4, boardMm: 40, lines: 1, textLines: 1, dense: true },
};

/** Raster der Dichte; Unbekanntes fällt auf sechs je Seite zurück (wie das Backend). */
export function printLayout(perPage: number): PrintLayout {
  return LAYOUTS[perPage] ?? LAYOUTS[6];
}

/** Schreiblinien je Aufgabe — je weniger Diagramme auf der Seite, desto mehr Platz für die Lösung. */
export function solutionLines(perPage: number): number[] {
  return Array.from({ length: printLayout(perPage).lines }, (_, i) => i);
}

/**
 * Die DRUCKANSICHT eines Aufgabenblatts (`/worksheets/:id/print`): die zusammengestellten
 * Stellungen als A4-Seiten, je nach Dichte 1 bis 16 Diagramme pro Seite, unter jeder Aufgabe
 * Schreiblinien für die Lösung.
 *
 * <p>Gedruckt wird ohne Lösungen — das Blatt soll man am Brett lösen können. Überschrift und
 * Begleittext stehen nur dort, wo der Ersteller sie selbst hingeschrieben hat.</p>
 *
 * <p>Die PDF macht der Browser („Drucken → Als PDF speichern"): dieselben Bretter wie in der App,
 * kein zweiter Renderweg, der auseinanderlaufen kann. Gezeichnet wird deshalb mit
 * <see cref="FlashcardBoardComponent"/> als Inline-SVG — chessground nutzt CSS-Hintergrundbilder für
 * die Figuren, und die druckt kein Browser standardmäßig (das Blatt wäre leer).</p>
 *
 * <p>`print=1` öffnet den Druckdialog von selbst — den Weg nehmen die Druck-Knöpfe in Übersicht
 * und Blatt.</p>
 */
@Component({
  // Default + markForCheck: Angular 22 refresht nach HTTP-Antworten keine unmarkierte View.
  changeDetection: ChangeDetectionStrategy.Default,
  selector: 'app-worksheet-print',
  standalone: true,
  imports: [
    CommonModule, RouterLink, MatButtonModule, MatIconModule, MatProgressSpinnerModule,
    TranslatePipe, FlashcardBoardComponent, QrCodeComponent,
  ],
  templateUrl: './worksheet-print.component.html',
  styleUrls: ['./worksheet-print.component.scss'],
})
export class WorksheetPrintComponent implements OnInit {
  id!: number;
  loading = true;
  error = false;
  sheetName = '';
  perPage = 6;
  /** Brett-Thema des Blatts (Standard schwarzweiß, siehe `worksheetBoardTheme`). */
  boardTheme = worksheetBoardTheme(null);
  sheets: PrintTask[][] = [];
  taskCount = 0;
  readonly today = new Date();

  /** Adresse hinter dem QR-Code in der Fußzeile; leer, solange das Blatt nicht geteilt ist. */
  shareUrl = '';
  /** Läuft gerade „Teilen einschalten" (nur am Schirm, der Knopf wird nicht gedruckt). */
  sharing = false;

  /**
   * Figurensatz des Ausdrucks: `merida` — kräftige Umrisse, satt gefüllte schwarze Figuren, also
   * der Satz, der dem klassischen Diagramm-Ausdruck (ChessBase & Co.) am nächsten kommt. Bewusst
   * UNABHÄNGIG vom Bildschirm-Satz des Profils: am Schirm entscheidet Geschmack, auf Papier
   * entscheidet, was bei 58 mm Kantenlänge in Graustufen noch lesbar bleibt.
   */
  readonly pieceSet = 'merida';

  /** Die Zwischenablage lässt sich nicht teilen — dort gibt es keinen QR-Code, nur den Hinweis. */
  isClipboard = false;

  private route = inject(ActivatedRoute);
  private destroyRef = inject(DestroyRef);
  private worksheets = inject(WorksheetService);
  private translate = inject(TranslateService);
  private snackbar = inject(SnackbarService);
  private cdr = inject(ChangeDetectorRef);

  get lines(): number[] { return solutionLines(this.perPage); }
  get layout(): PrintLayout { return printLayout(this.perPage); }

  ngOnInit(): void {
    // Wie im Blatt-Editor: derselbe Bauplan bleibt bei einem Wechsel von Blatt zu Blatt stehen,
    // die Adresse allein lädt nichts nach.
    this.route.paramMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(params => {
      this.id = Number(params.get('id'));
      const autoPrint = this.route.snapshot.queryParamMap.get('print') === '1';
      this.loading = true;
      this.error = false;
      this.worksheets.get(this.id).subscribe({
        next: sheet => this.finish(sheet, autoPrint),
        error: () => { this.loading = false; this.error = true; this.cdr.markForCheck(); },
      });
    });
  }

  private finish(sheet: Worksheet, autoPrint: boolean): void {
    this.sheetName = sheet.isClipboard ? this.translate.instant('worksheets.clipboard') : sheet.name;
    this.perPage = sheet.perPage;
    this.boardTheme = worksheetBoardTheme(sheet.boardTheme);
    this.isClipboard = sheet.isClipboard;
    this.shareUrl = sheet.shareToken ? this.worksheets.shareUrl(sheet.shareToken) : '';
    // Ausgeschaltete Aufgaben (Info-Linien starten so) stehen nicht auf dem Papier und zählen nicht für die Seiten.
    // „Alle Stellungen: Weiß am Zug“: Schwarz-am-Zug-Stellungen farbgespiegelt aufs Papier (gespeichert bleibt das Original).
    const tasks = sheet.items.filter(i => !i.isDisabled)
      .map((item, index) => toPrintTask(whiteToMoveView(item, !!sheet.allWhiteToMove), index + 1));
    this.sheets = toSheets(tasks, this.perPage);
    this.taskCount = tasks.length;
    this.loading = false;
    this.cdr.markForCheck();
    // Erst nach dem Rendern drucken; die Figuren sind SVG-Verweise und brauchen einen Moment.
    if (autoPrint && tasks.length > 0) setTimeout(() => this.print(), 500);
  }

  /**
   * „Teilen einschalten" direkt aus der Druckansicht: Wer hier steht, will drucken — und ein Blatt
   * ohne Link trägt keinen QR-Code. Der Knopf steht nur am Schirm (im Druck ausgeblendet).
   */
  enableShare(): void {
    if (this.sharing || this.isClipboard) return;
    this.sharing = true;
    this.worksheets.share(this.id).subscribe({
      next: token => {
        this.sharing = false;
        this.shareUrl = token ? this.worksheets.shareUrl(token) : '';
        this.cdr.markForCheck();
      },
      // Nutzeraktion: sagen, warum kein QR-Code kommt (F1-007).
      error: err => {
        this.sharing = false;
        this.snackbar.warn(apiErrorText(err, this.translate, 'worksheets.share.failed'));
        this.cdr.markForCheck();
      },
    });
  }

  print(): void {
    window.print();
  }
}
