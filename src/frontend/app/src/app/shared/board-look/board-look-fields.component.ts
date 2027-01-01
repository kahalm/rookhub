import { ChangeDetectionStrategy, Component, computed, inject, model } from '@angular/core';
import { MatSelectModule } from '@angular/material/select';
import { TranslatePipe } from '@ngx-translate/core';
import { EinkService } from '../../core/eink.service';
import { BOARD_THEMES, PIECE_SETS, boardThemeColors, knownPieceSet } from './board-look';

/**
 * Vorschau (2 × 4 Felder mit Figuren) + Auswahl „Figuren“ und „Brett-Design“ — EIN Baustein für die
 * Puzzle-Einstellungen (/puzzles, Endlos, Buch-Puzzles) und die Brett-Einstellung an jedem anderen Brett
 * (`BoardLookDialogComponent`, 1.090.0). Ändert nur seine beiden `model()`-Werte; gespeichert wird im Dialog.
 */
@Component({
  selector: 'app-board-look-fields',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatSelectModule, TranslatePipe],
  template: `
    <div class="blf-preview" data-testid="board-look-preview">
      @for (sq of previewSquares; track $index) {
        <div class="blf-sq" [class.blf-l]="sq.light" [class.blf-d]="!sq.light" [style.background-color]="sq.light ? colors().light : colors().dark">
          <img class="blf-piece" [src]="'/piece/' + effectivePieceSet() + '/' + sq.piece + '.svg'" [alt]="sq.piece" loading="lazy">
        </div>
      }
    </div>

    <div class="blf-row">
      <span class="blf-label">{{ 'puzzles.settings.pieces' | translate }}</span>
      <mat-select class="blf-select" data-testid="board-look-pieces"
                  [value]="pieceSet()" (valueChange)="pieceSet.set($event)"
                  [aria-label]="'puzzles.settings.pieces' | translate">
        @for (ps of pieceSets; track ps.key) {
          <mat-option [value]="ps.key">{{ ps.labelKey ? (ps.labelKey | translate) : ps.name }}</mat-option>
        }
      </mat-select>
    </div>

    <div class="blf-row">
      <span class="blf-label">{{ 'puzzles.settings.board' | translate }}</span>
      <mat-select class="blf-select" data-testid="board-look-board"
                  [value]="boardTheme()" (valueChange)="boardTheme.set($event)"
                  [aria-label]="'puzzles.settings.board' | translate">
        @for (bt of boardThemes; track bt.key) {
          <mat-option [value]="bt.key">{{ bt.labelKey | translate }}</mat-option>
        }
      </mat-select>
    </div>
    @if (eink.enabled()) { <p class="blf-note" role="note">{{ 'puzzles.theme.einkBoard' | translate }}</p> }
  `,
  styles: [`
    :host { display: block; }
    .blf-preview {
      display: grid;
      grid-template-columns: repeat(4, 52px);
      width: fit-content;
      margin: 0 auto 16px;
      border-radius: 4px;
      overflow: hidden;
      box-shadow: 0 2px 6px rgba(0,0,0,0.2);
    }
    .blf-sq {
      width: 52px; height: 52px;
      display: flex; align-items: center; justify-content: center;
    }
    .blf-piece { width: 44px; height: 44px; object-fit: contain; }
    /* Am Handy kleinere Vorschau, damit die Umschalter weiter unten früher ins Bild kommen. */
    @media (max-width: 599px) {
      .blf-preview { grid-template-columns: repeat(4, 36px); margin-bottom: 8px; }
      .blf-sq { width: 36px; height: 36px; }
      .blf-piece { width: 30px; height: 30px; }
    }
    .blf-row {
      display: flex; align-items: center; justify-content: space-between;
      padding: 10px 0; gap: 16px;
      border-bottom: 1px solid rgba(128,128,128,0.12);
    }
    .blf-note { margin: 8px 0; font-size: .85rem; color: var(--mat-sys-on-surface-variant); }
    .blf-label { font-size: 14px; flex: 1; }
    .blf-select { width: min(176px, 57%); flex-shrink: 0; }   /* = .psd-select der Puzzle-Einstellungen, damit die Felder fluchten */
    @media (max-width: 299.98px) { .blf-row { flex-wrap: wrap; gap: 8px; } .blf-label { flex: 1 0 100%; } }   /* Handy mit UI-Größe ab 150 % (DESIGN 3.7) */
  `],
})
export class BoardLookFieldsComponent {
  readonly boardTheme = model.required<string>();
  readonly pieceSet = model.required<string>();

  /** Im E-Ink-Modus übersteuert `_eink.scss` jedes Brett-Design; die Wahl gilt weiter für andere Geräte. */
  readonly eink = inject(EinkService);
  readonly pieceSets = PIECE_SETS;
  readonly boardThemes = BOARD_THEMES;

  readonly previewSquares = [
    { piece: 'wK', light: true  }, { piece: 'wQ', light: false },
    { piece: 'wR', light: true  }, { piece: 'wN', light: false },
    { piece: 'bK', light: false }, { piece: 'bQ', light: true  },
    { piece: 'bR', light: false }, { piece: 'bN', light: true  },
  ];

  readonly effectivePieceSet = computed(() => knownPieceSet(this.pieceSet()));
  readonly colors = computed(() => boardThemeColors(this.boardTheme()));
}
