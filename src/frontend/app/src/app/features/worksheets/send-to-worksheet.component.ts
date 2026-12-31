import { ChangeDetectionStrategy, ChangeDetectorRef, Component, EventEmitter, Input, Output, inject, input } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MatButtonModule } from '@angular/material/button';
import { MatDividerModule } from '@angular/material/divider';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { WorksheetService, WorksheetSummary } from './worksheet.service';
import { SnackbarService } from '../../core/snackbar.service';
import { IconLabelDirective } from '../../shared/icon-label/icon-label.directive';

/**
 * Menü-Eintrag „An Aufgabenblatt senden" mit Ziel-Untermenü: ZWISCHENABLAGE zuerst (der
 * Standardweg — dort sammelt man, sortiert und wirft weg, bevor gedruckt wird), darunter die
 * benannten Blätter für alle, die schon wissen, wohin es soll. Gibt der Host {@link newName} mit
 * (Kapitel- bzw. Kursname), steht direkt unter der Zwischenablage „Neu: <Name>“: legt ein Blatt mit
 * diesem Namen an und meldet dessen ID über `pick` — der Host sendet wie an ein vorhandenes Blatt.
 *
 * <p>Gehört IN ein `<mat-menu>` (Kurs, Kapitel, Puzzle-⋮). Der Host selbst darf dabei keine Box
 * aufspannen — `display: contents` lässt die Menüzeile direkt im Menü hängen, sonst bricht die
 * Material-Tastaturnavigation.</p>
 *
 * <p>Die Zielliste kommt erst beim Aufklappen (und danach aus dem Service-Gedächtnis) — ein Menü,
 * das bei jedem Öffnen der Kurs-Seite Blätter nachlädt, kostet bei jedem Klick eine Anfrage.</p>
 */
@Component({
  // Default + markForCheck: Angular 22 refresht nach HTTP-Antworten keine unmarkierte View.
  changeDetection: ChangeDetectionStrategy.Default,
  selector: 'app-send-to-worksheet',
  standalone: true,
  imports: [IconLabelDirective,
    CommonModule, MatButtonModule, MatMenuModule, MatIconModule, MatDividerModule, TranslatePipe,
  ],
  template: `
    @if (asButton && labeled()) {
      <!-- Beschrifteter Hauptknopf (Auswahlleiste der Kursseite) — gleiches Ziel-Menü. -->
      <button mat-flat-button color="primary" class="stw-labeled" [matMenuTriggerFor]="targetMenu" [disabled]="disabled"
              (menuOpened)="loadTargets()">
        <mat-icon>post_add</mat-icon>{{ labelKey | translate }}
      </button>
    } @else if (asButton) {
      <!-- Eigenständiger Knopf (Werkzeugleisten) statt Menüzeile — gleiches Ziel-Menü. -->
      <button mat-icon-button [matMenuTriggerFor]="targetMenu" [disabled]="disabled"
              (menuOpened)="loadTargets()"
              [appIconLabel]="labelKey | translate">
        <mat-icon>post_add</mat-icon>
      </button>
    } @else {
      <button mat-menu-item [matMenuTriggerFor]="targetMenu" [disabled]="disabled"
              (menuOpened)="loadTargets()">
        <mat-icon>post_add</mat-icon>
        <span>{{ labelKey | translate }}</span>
      </button>
    }

    <!-- nav-submenu: am Handy EINE Fläche mit dem ⋮-Menü (DESIGN 5.5) — nur als Menüzeile, nicht am eigenen Knopf. -->
    <mat-menu #targetMenu="matMenu" [class]="asButton ? '' : 'nav-submenu'">
      <button mat-menu-item (click)="pick.emit(null)">
        <mat-icon>content_paste</mat-icon>
        <span>{{ 'worksheets.clipboard' | translate }}</span>
      </button>
      @if (newLabel) {
        <button mat-menu-item class="stw-new" [disabled]="creating" (click)="createAndPick()">
          <mat-icon>note_add</mat-icon>
          <span>{{ 'worksheets.send.newNamed' | translate: { name: newLabel } }}</span>
        </button>
      }
      @if (named.length > 0) {
        <mat-divider />
        @for (w of named; track w.id) {
          <button mat-menu-item (click)="pick.emit(w.id)">
            <mat-icon>description</mat-icon>
            <span>{{ w.name }}</span>
            <span class="stw-count">{{ w.itemCount }}</span>
          </button>
        }
      }
    </mat-menu>
  `,
  styles: [`
    :host { display: contents; }
    .stw-count { margin-left: 0.5rem; opacity: 0.6; font-size: 0.85em; }
  `],
})
export class SendToWorksheetComponent {
  /** Beschriftung der Menüzeile — je Ort anders („Kapitel", „ganzer Kurs", „letztes Puzzle"). */
  @Input() labelKey = 'worksheets.send.menu';
  @Input() disabled = false;
  /** `true` = eigenständiger Icon-Knopf für Werkzeugleisten; sonst Zeile in einem `<mat-menu>`. */
  @Input() asButton = false;
  /** Mit `asButton`: beschrifteter Knopf (Symbol + Text) statt reinem Symbolknopf. */
  readonly labeled = input(false);
  /** Name für ein NEUES Blatt („Neu: <Name>“ unter der Zwischenablage); leer/fehlend = kein Eintrag. */
  readonly newName = input<string | null | undefined>(null);
  /** Beschreibung (Besitzer-Notiz) des neuen Blatts, z. B. „Aus Kurs …, Kapitel …“. */
  readonly newDescription = input<string | null | undefined>(null);

  /** Gewähltes Ziel: `null` = Zwischenablage, sonst die Blatt-ID. */
  @Output() pick = new EventEmitter<number | null>();

  named: WorksheetSummary[] = [];
  private worksheets = inject(WorksheetService);
  private cdr = inject(ChangeDetectorRef);
  private snackbar = inject(SnackbarService);
  private translate = inject(TranslateService);
  /** Läuft das Anlegen gerade? Verhindert Doppelklick → zwei gleichnamige Blätter. */
  creating = false;

  get newLabel(): string { return (this.newName() ?? '').trim(); }

  /** Blatt mit {@link newName} anlegen und dann wie ein gewähltes Blatt melden. */
  createAndPick(): void {
    const name = this.newLabel;
    if (!name || this.creating) return;
    this.creating = true;
    this.worksheets.create(name, undefined, (this.newDescription() ?? '').trim() || undefined).subscribe({
      next: sheet => { this.creating = false; this.pick.emit(sheet.id); this.cdr.markForCheck(); },
      error: () => {
        this.creating = false;
        this.snackbar.warn(this.translate.instant('worksheets.send.error'));
        this.cdr.markForCheck();
      },
    });
  }

  loadTargets(): void {
    this.worksheets.targetList().subscribe({
      next: list => { this.named = list.filter(w => !w.isClipboard); this.cdr.markForCheck(); },
      error: () => { this.named = []; this.cdr.markForCheck(); },   // ohne Liste bleibt die Zwischenablage
    });
  }
}
