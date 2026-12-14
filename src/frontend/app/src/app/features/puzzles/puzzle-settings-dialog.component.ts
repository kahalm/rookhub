import { Component, Inject, ChangeDetectionStrategy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { TranslatePipe } from '@ngx-translate/core';
import { ThemeMode } from './board-theme.util';
import { BoardLookFieldsComponent } from '../../shared/board-look/board-look-fields.component';

export interface PuzzleSettingsDialogData {
  mode: 'standard' | 'endless' | 'book';
  boardTheme: string;
  pieceSet: string;
  themeMode: ThemeMode;
  visualizationMode: number;
  vizArrowEnabled: boolean;
  stockfishDepth?: number;
  difficulty?: string;
  excludeSolved?: boolean;
  worstTags?: boolean;
  isLoggedIn?: boolean;
  /** Off-Path-Warnung: ab N Zügen gegen Stockfish warnen, wenn nicht mind. +2 (0 = nie). */
  offPathWarnMoves?: number;
  /** Anarchy/Crazy: „en passant forciert" (nur relevant/angezeigt bei themeMode='crazy'). */
  enPassantForced?: boolean;
}

export interface PuzzleSettingsDialogResult {
  boardTheme: string;
  pieceSet: string;
  themeMode: ThemeMode;
  visualizationMode: number;
  vizArrowEnabled: boolean;
  stockfishDepth?: number;
  difficulty?: string;
  excludeSolved?: boolean;
  worstTags?: boolean;
  offPathWarnMoves?: number;
  enPassantForced?: boolean;
}

@Component({
  changeDetection: ChangeDetectionStrategy.Default,
  selector: 'app-puzzle-settings-dialog',
  standalone: true,
  imports: [
    CommonModule, FormsModule, MatDialogModule, MatButtonModule, MatIconModule,
    MatSelectModule, MatSlideToggleModule, TranslatePipe, BoardLookFieldsComponent
  ],
  template: `
    <!-- d7-rk-dialog-titel-uneinheitlich: Standardtitel ohne eigene Schrift; kein ✕, unten steht „Abbrechen“. -->
    <h2 mat-dialog-title>{{ 'puzzles.settings.title' | translate }}</h2>

    <mat-dialog-content class="psd-content rh-scroll-hint">
      <!-- Vorschau + Figuren + Brett-Design: derselbe Baustein wie „Brett & Figuren“ an jedem anderen Brett (1.090.0). -->
      <app-board-look-fields [(boardTheme)]="boardThemeEdit" [(pieceSet)]="pieceSetEdit" />

      <div class="psd-rows">
        <div class="psd-row">
          <!-- d12-rk-einstellungen-modus-unklar: nennt den Gegenstand („Optik je Puzzle“) statt nur „Modus“. -->
          <span class="psd-label">
            {{ 'puzzles.settings.mode' | translate }}
            @if (themeModeEdit !== 'fixed') { <span class="psd-sublabel psd-mode-hint">{{ 'puzzles.settings.modeHint' | translate }}</span> }
          </span>
          <mat-select [(ngModel)]="themeModeEdit" class="psd-select">
            <mat-option value="fixed">{{ 'puzzles.settings.modeFixed' | translate }}</mat-option>
            <mat-option value="random">{{ 'puzzles.settings.modeRandom' | translate }}</mat-option>
            <mat-option value="crazy">{{ 'puzzles.settings.modeCrazy' | translate }}</mat-option>
          </mat-select>
        </div>

        @if (themeModeEdit === 'crazy') {
          <div class="psd-row psd-toggle-row">
            <span class="psd-label">
              {{ 'puzzles.settings.enPassantForced' | translate }}
              <span class="psd-sublabel">{{ 'puzzles.settings.enPassantForcedHint' | translate }}</span>
            </span>
            <mat-slide-toggle [(ngModel)]="enPassantForcedEdit"></mat-slide-toggle>
          </div>
        }

        <div class="psd-row">
          <span class="psd-label">
            {{ 'puzzles.settings.visualization' | translate }}
            <button type="button" class="psd-info-btn" (click)="showVizInfo = !showVizInfo" [class.active]="showVizInfo"
                    [attr.aria-label]="'puzzles.settings.showExplanation' | translate" [attr.aria-expanded]="showVizInfo">
              <mat-icon>help_outline</mat-icon>
            </button>
          </span>
          <mat-select [(ngModel)]="visualizationModeEdit" class="psd-select">
            @for (opt of vizLevelOptions; track opt.value) {
              <mat-option [value]="opt.value">{{ opt.label | translate }}</mat-option>
            }
          </mat-select>
        </div>
        @if (showVizInfo) {
          <div class="psd-viz-info">
            @for (opt of vizLevelOptions; track opt.value) {
              <div class="psd-viz-info-row" [class.current]="visualizationModeEdit === opt.value">
                <span class="psd-viz-name">{{ opt.label | translate }}</span>
                <span class="psd-viz-desc">{{ opt.description | translate }}</span>
              </div>
            }
          </div>
        }

        @if (visualizationModeEdit > 0) {
          <div class="psd-row psd-toggle-row">
            <span class="psd-label">{{ 'puzzles.settings.vizArrow' | translate }}</span>
            <mat-slide-toggle [(ngModel)]="vizArrowEnabledEdit"></mat-slide-toggle>
          </div>
        }

        @if (data.mode !== 'endless') {
          <div class="psd-row">
            <!-- d9-rk-einstellungen-info-statt-hilfesymbol: Klartext statt „Stockfish-Tiefe“, Wirkung in der Unterzeile. -->
            <span class="psd-label">
              {{ 'puzzles.settings.stockfishDepth' | translate }}
              <span class="psd-sublabel">{{ 'puzzles.settings.stockfishDepthHint' | translate }}</span>
            </span>
            <input class="psd-number-input" type="number" [(ngModel)]="stockfishDepthEdit" min="1" max="24" step="1">
          </div>
        }

        <div class="psd-row">
          <span class="psd-label">
            {{ 'puzzles.settings.offPathWarn' | translate }}
            <span class="psd-sublabel">{{ 'puzzles.settings.offPathWarnHint' | translate }}</span>
          </span>
          <input class="psd-number-input" type="number" [(ngModel)]="offPathWarnMovesEdit" min="0" max="20" step="1">
        </div>

        @if (data.mode === 'standard') {
          <div class="psd-row">
            <span class="psd-label">
              {{ 'puzzles.filters.difficulty' | translate }}
              <button type="button" class="psd-info-btn" (click)="showDifficultyInfo = !showDifficultyInfo" [class.active]="showDifficultyInfo"
                      [attr.aria-label]="'puzzles.settings.showExplanation' | translate" [attr.aria-expanded]="showDifficultyInfo">
                <mat-icon>help_outline</mat-icon>
              </button>
            </span>
            <mat-select [(ngModel)]="difficultyEdit" class="psd-select">
              <mat-option value="sehr_leicht">{{ 'puzzles.difficulty.veryEasy' | translate }}</mat-option>
              <mat-option value="leicht">{{ 'puzzles.difficulty.easy' | translate }}</mat-option>
              <mat-option value="normal">{{ 'puzzles.difficulty.normal' | translate }}</mat-option>
              <mat-option value="schwer">{{ 'puzzles.difficulty.hard' | translate }}</mat-option>
              <mat-option value="sehr_schwer">{{ 'puzzles.difficulty.veryHard' | translate }}</mat-option>
            </mat-select>
          </div>
          @if (showDifficultyInfo) {
            <div class="psd-viz-info">
              @for (opt of difficultyInfoOptions; track opt.value) {
                <div class="psd-viz-info-row" [class.current]="difficultyEdit === opt.value">
                  <span class="psd-viz-name">{{ opt.label | translate }}</span>
                  <span class="psd-viz-desc">{{ opt.description | translate }}</span>
                </div>
              }
            </div>
          }
        }

        @if (data.mode === 'standard' && data.isLoggedIn) {
          <div class="psd-row psd-toggle-row">
            <span class="psd-label">{{ 'puzzles.filters.skipSolved' | translate }}</span>
            <mat-slide-toggle [(ngModel)]="excludeSolvedEdit"></mat-slide-toggle>
          </div>
          <div class="psd-row psd-toggle-row">
            <span class="psd-label">
              {{ 'puzzles.filters.worstTags' | translate }}
              <span class="psd-sublabel">{{ 'puzzles.filters.worstTagsHint' | translate }}</span>
            </span>
            <mat-slide-toggle [(ngModel)]="worstTagsEdit"></mat-slide-toggle>
          </div>
        }
      </div>
    </mat-dialog-content>

    <mat-dialog-actions align="end">
      <button mat-button [mat-dialog-close]="null">{{ 'common.cancel' | translate }}</button>
      <button mat-flat-button color="primary" (click)="save()">{{ 'common.save' | translate }}</button>
    </mat-dialog-actions>
  `,
  styles: [`
    /* d7-rk-einstellungen-dialog-scroll-ohne-hinweis: Weiterscroll-Schatten über die globale Klasse rh-scroll-hint
       (styles.scss, DESIGN 5.6). */
    .psd-rows { display: flex; flex-direction: column; }
    .psd-row {
      display: flex; align-items: center; justify-content: space-between;
      padding: 10px 0; gap: 16px;
      border-bottom: 1px solid rgba(128,128,128,0.12);
    }
    .psd-row:last-child { border-bottom: none; }
    .psd-label { font-size: 14px; flex: 1; }
    /* Handy mit UI-Größe ab 150 % (DESIGN 3.7) */
    @media (max-width: 299.98px) { .psd-row { flex-wrap: wrap; gap: 8px; } .psd-label { flex: 1 0 100%; } }
    /* UI-Sweep 2026-11-10 (d10-rk-puzzle-einstellungen-unterzeile-blass): Hinweisfarbe per Token statt Deckkraft (4,5:1). */
    .psd-sublabel { display: block; font-size: 12px; margin-top: 2px; color: var(--mat-sys-on-surface-variant); }
    /* d13-rk-puzzle-einstellungen-optik-gekuerzt: 140 px kürzten „Wie oben eingestellt“; gleiche Breite wie .blf-select
       (board-look-fields), damit die Felder fluchten. Der Anteil lässt der Beschriftung bei großer UI-Schrift Platz. */
    .psd-select { width: min(176px, 57%); flex-shrink: 0; }
    .psd-toggle-row { gap: 16px; }
    /* UI-Sweep 2026-11-10 (d10-rk-puzzle-einstellungen-zahlenfeld-klein): Tippziel 44 px, 16 px Schrift gegen iOS-Zoom. */
    .psd-number-input {
      width: 72px; min-height: 44px; box-sizing: border-box; padding: 8px; flex-shrink: 0;
      border: 1px solid var(--mat-sys-outline); border-radius: 4px;
      font-size: 16px; text-align: center; background: transparent;
      color: inherit;
    }
    .psd-info-btn {
      background: none; border: none; padding: 0; cursor: pointer;
      vertical-align: middle; color: inherit; opacity: 0.5;
      line-height: 1; display: inline-flex; align-items: center;
      margin-left: 4px;
    }
    .psd-info-btn mat-icon { font-size: 16px; width: 16px; height: 16px; }
    .psd-info-btn:hover, .psd-info-btn.active { opacity: 1; color: var(--mat-sys-primary); }
    .psd-viz-info {
      margin: 0 0 8px; padding: 10px 12px;
      background: rgba(128,128,128,0.06); border-radius: 6px;
      display: flex; flex-direction: column; gap: 6px;
    }
    .psd-viz-info-row {
      display: flex; gap: 8px; font-size: 13px;
      align-items: baseline;
    }
    .psd-viz-info-row.current .psd-viz-name { font-weight: 600; color: var(--mat-sys-primary); }
    .psd-viz-name { font-weight: 500; min-width: 72px; flex-shrink: 0; }
    .psd-viz-desc { line-height: 1.4; color: var(--mat-sys-on-surface-variant); }   /* UI-Sweep 2026-11-10 (d10-rk-puzzle-einstellungen-unterzeile-blass): wie .psd-sublabel */
  `]
})
export class PuzzleSettingsDialogComponent {
  boardThemeEdit: string;
  pieceSetEdit: string;
  themeModeEdit: ThemeMode;
  visualizationModeEdit: number;
  vizArrowEnabledEdit: boolean;
  stockfishDepthEdit: number;
  difficultyEdit: string;
  excludeSolvedEdit: boolean;
  worstTagsEdit: boolean;
  offPathWarnMovesEdit: number;
  enPassantForcedEdit: boolean;
  showVizInfo = false;
  showDifficultyInfo = false;

  constructor(
    private dialogRef: MatDialogRef<PuzzleSettingsDialogComponent>,
    @Inject(MAT_DIALOG_DATA) public data: PuzzleSettingsDialogData
  ) {
    this.boardThemeEdit = data.boardTheme;
    this.pieceSetEdit = data.pieceSet;
    this.themeModeEdit = data.themeMode;
    this.visualizationModeEdit = data.visualizationMode;
    this.vizArrowEnabledEdit = data.vizArrowEnabled;
    this.stockfishDepthEdit = data.stockfishDepth ?? 16;
    this.difficultyEdit = data.difficulty ?? 'normal';
    this.excludeSolvedEdit = data.excludeSolved ?? false;
    this.worstTagsEdit = data.worstTags ?? false;
    this.offPathWarnMovesEdit = data.offPathWarnMoves ?? 3;
    this.enPassantForcedEdit = data.enPassantForced ?? true;
  }

  get vizLevelOptions(): { value: number; label: string; description: string }[] {
    // label/description sind i18n-Keys; im Template via `| translate` aufgelöst.
    return [0, 1, 2, 3, 4].map(v => ({
      value: v,
      label: `puzzles.viz.level${v}Name`,
      description: `puzzles.viz.level${v}Desc`,
    }));
  }

  get difficultyInfoOptions(): { value: string; label: string; description: string }[] {
    // label/description sind i18n-Keys; im Template via `| translate` aufgelöst.
    return [
      { value: 'sehr_leicht', label: 'puzzles.difficulty.veryEasy',  description: 'puzzles.difficulty.veryEasyDesc' },
      { value: 'leicht',      label: 'puzzles.difficulty.easy',      description: 'puzzles.difficulty.easyDesc' },
      { value: 'normal',      label: 'puzzles.difficulty.normal',    description: 'puzzles.difficulty.normalDesc' },
      { value: 'schwer',      label: 'puzzles.difficulty.hard',      description: 'puzzles.difficulty.hardDesc' },
      { value: 'sehr_schwer', label: 'puzzles.difficulty.veryHard',  description: 'puzzles.difficulty.veryHardDesc' },
    ];
  }

  save(): void {
    this.dialogRef.close({
      boardTheme: this.boardThemeEdit,
      pieceSet: this.pieceSetEdit,
      themeMode: this.themeModeEdit,
      visualizationMode: this.visualizationModeEdit,
      vizArrowEnabled: this.vizArrowEnabledEdit,
      stockfishDepth: this.stockfishDepthEdit,
      difficulty: this.difficultyEdit,
      excludeSolved: this.excludeSolvedEdit,
      worstTags: this.worstTagsEdit,
      offPathWarnMoves: this.offPathWarnMovesEdit,
      enPassantForced: this.enPassantForcedEdit,
    } as PuzzleSettingsDialogResult);
  }
}
