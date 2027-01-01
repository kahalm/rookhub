import { Component, Inject, OnInit, ChangeDetectionStrategy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { TranslatePipe } from '@ngx-translate/core';
import { forkJoin, of } from 'rxjs';
import { RepertoireTrainingService, SrLevel } from './repertoire-training.service';

/** Übersetzungsschlüssel je Einheit: Einzahl, Mehrzahl. */
const UNIT_KEYS: Record<SrLevel['unit'], readonly [string, string]> = {
  h: ['srConfig.unit.hOne', 'srConfig.unit.h'],
  d: ['common.day', 'common.days'],
  w: ['srConfig.unit.wOne', 'srConfig.unit.w'],
  mo: ['srConfig.unit.moOne', 'srConfig.unit.mo'],
};

/**
 * Bearbeitet die 9 SR-Intervalle: entweder die globalen Nutzer-Defaults oder — bei aktivem Schalter
 * — einen pro-Repertoire-Override. Richtig → nächste Stufe, falsch → Stufe 1; das Intervall der
 * jeweiligen Stufe bestimmt, wann die Linie wieder fällig wird.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.Default,
  selector: 'app-sr-config-dialog',
  standalone: true,
  imports: [
    CommonModule, FormsModule, MatDialogModule, MatButtonModule, MatIconModule,
    MatInputModule, MatSelectModule, MatSlideToggleModule, MatProgressSpinnerModule, TranslatePipe,
  ],
  template: `
    <h2 mat-dialog-title>{{ 'srConfig.title' | translate }}</h2>
    <mat-dialog-content class="rh-scroll-hint">
      @if (loading) {
        <div class="load"><mat-spinner diameter="32"></mat-spinner></div>
      } @else {
        <mat-slide-toggle [(ngModel)]="override" (change)="onToggle()">
          {{ 'srConfig.overrideForRepertoire' | translate }}
        </mat-slide-toggle>
        <p class="hint">{{ (override ? 'srConfig.hintRepertoire' : 'srConfig.hintGlobal') | translate }}</p>

        <div class="rows">
          @for (lvl of levels; track $index) {
            <div class="row">
              <span class="lv">{{ 'srConfig.level' | translate }} {{ $index + 1 }}</span>
              <mat-form-field appearance="outline" class="num" subscriptSizing="dynamic">
                <input matInput type="number" min="0.1" step="0.5" [(ngModel)]="lvl.value">
              </mat-form-field>
              <mat-form-field appearance="outline" class="unit" subscriptSizing="dynamic">
                <mat-select [(ngModel)]="lvl.unit">
                  <!-- Geschlossen passt die Einheit zur Zahl daneben („1 Woche“), die Liste bleibt in der Mehrzahl (DESIGN 5.13). -->
                  <mat-select-trigger>{{ unitKey(lvl) | translate }}</mat-select-trigger>
                  @for (u of units; track u) { <mat-option [value]="u">{{ unitKeys[u][1] | translate }}</mat-option> }
                </mat-select>
              </mat-form-field>
            </div>
          }
        </div>
        <button mat-button class="reset" (click)="resetDefaults()">
          <mat-icon>restart_alt</mat-icon> {{ 'srConfig.resetDefaults' | translate }}
        </button>
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close>{{ 'common.cancel' | translate }}</button>
      <button mat-flat-button color="primary" (click)="save()" [disabled]="saving || loading">
        {{ 'common.save' | translate }}
      </button>
    </mat-dialog-actions>
  `,
  styles: [`
    .load { display: flex; justify-content: center; padding: 24px; }
    /* Im Dialog ist currentColor schon on-surface-variant — der Anteil davon war doppelt abgeblasst (d8-rk-dialog-hinweis-kontrast, DESIGN 5.6). */
    .hint { color: var(--mat-sys-on-surface-variant); font-size: .85rem; margin: 6px 0 12px; }
    .rows { display: flex; flex-direction: column; gap: 6px; }
    .row { display: flex; align-items: center; gap: 10px; }
    .lv { width: 70px; font-size: .9rem; }
    .num { width: 90px; } .unit { width: 130px; }
    @media (max-width: 299.98px) { .row { flex-wrap: wrap; } .lv { width: 100%; } .num { width: 64px; } .unit { flex: 1 1 80px; width: auto; } }   /* Handy mit UI-Größe ab 150 % (DESIGN 3.7) */
    .reset { margin-top: 8px; }
  `],
})
export class SrConfigDialogComponent implements OnInit {
  readonly units: readonly SrLevel['unit'][] = ['h', 'd', 'w', 'mo'];
  readonly unitKeys = UNIT_KEYS;
  loading = true;
  saving = false;
  override = false;
  levels: SrLevel[] = [];
  private userLevels: SrLevel[] = [];
  private hadOverride = false;
  private defaults: SrLevel[] = [];

  constructor(
    @Inject(MAT_DIALOG_DATA) public data: { repertoireId: number },
    private training: RepertoireTrainingService,
    private ref: MatDialogRef<SrConfigDialogComponent>,
  ) {}

  ngOnInit(): void {
    this.training.getConfig(this.data.repertoireId).subscribe({
      next: cfg => {
        this.userLevels = cfg.user.map(l => ({ ...l }));
        this.defaults = cfg.effective.map(l => ({ ...l }));   // Fallback-Basis für „Standard"
        this.hadOverride = cfg.repertoire != null;
        this.override = this.hadOverride;
        this.levels = (cfg.repertoire ?? cfg.user).map(l => ({ ...l }));
        this.loading = false;
      },
      error: () => { this.loading = false; },
    });
  }

  unitKey(l: SrLevel): string { return UNIT_KEYS[l.unit][Number(l.value) === 1 ? 0 : 1]; }

  onToggle(): void {
    // Beim Umschalten die passende Ausgangsbasis in die editierbaren Felder laden.
    this.levels = (this.override ? this.levels : this.userLevels).map(l => ({ ...l }));
  }

  resetDefaults(): void {
    this.levels = this.defaults.map(l => ({ ...l }));
  }

  save(): void {
    this.saving = true;
    const clean = this.levels.map(l => ({ value: Number(l.value) || 0, unit: l.unit }));
    if (this.override) {
      this.training.setRepertoireConfig(this.data.repertoireId, clean).subscribe({
        next: () => this.ref.close(true),
        error: () => { this.saving = false; },
      });
    } else {
      // Globale Defaults setzen; einen etwaigen Repertoire-Override aufheben.
      forkJoin({
        user: this.training.setUserConfig(clean),
        rep: this.hadOverride ? this.training.setRepertoireConfig(this.data.repertoireId, null) : of(void 0),
      }).subscribe({
        next: () => this.ref.close(true),
        error: () => { this.saving = false; },
      });
    }
  }
}
