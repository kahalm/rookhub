import { Component, Inject, Optional, ChangeDetectionStrategy, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatDialogModule, MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MatSelectModule } from '@angular/material/select';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { TranslatePipe } from '@ngx-translate/core';
import { RepertoireKind, toRepertoireKind } from '../../core/repertoire.types';
import { DetectedColors, Repertoire } from '../../core/models';
import { ChapterColorChoice, TrainColor } from '../../shared/repertoire/repertoire-color.util';

@Component({
  changeDetection: ChangeDetectionStrategy.Default,
  selector: 'app-create-repertoire-dialog',
  standalone: true,
  imports: [CommonModule, FormsModule, MatDialogModule, MatFormFieldModule, MatInputModule, MatButtonModule, MatCheckboxModule, MatSelectModule, MatSlideToggleModule, TranslatePipe],
  template: `
    <h2 mat-dialog-title>{{ (editMode ? 'repertoire.dialog.editTitle' : 'repertoire.dialog.title') | translate }}</h2>
    <mat-dialog-content class="scroll-cue">
      <form class="dialog-form">
        <mat-form-field appearance="outline">
          <mat-label>{{ 'repertoire.dialog.name' | translate }}</mat-label>
          <input matInput [(ngModel)]="name" name="name" required maxlength="200">
        </mat-form-field>
        <mat-form-field appearance="outline">
          <mat-label>{{ 'repertoire.dialog.description' | translate }}</mat-label>
          <textarea matInput [(ngModel)]="description" name="description" rows="3" maxlength="1000"></textarea>
        </mat-form-field>
        <mat-form-field appearance="outline">
          <mat-label>{{ 'repertoire.dialog.kind' | translate }}</mat-label>
          <mat-select [(ngModel)]="kind" name="kind">
            <mat-option [value]="0">{{ 'repertoire.kind.none' | translate }}</mat-option>
            <mat-option [value]="1">{{ 'repertoire.kind.opening' | translate }}</mat-option>
            <mat-option [value]="2">{{ 'repertoire.kind.middlegame' | translate }}</mat-option>
            <mat-option [value]="3">{{ 'repertoire.kind.endgame' | translate }}</mat-option>
          </mat-select>
        </mat-form-field>
        <mat-form-field appearance="outline" subscriptSizing="dynamic" class="color">
          <mat-label>{{ 'repertoire.dialog.color' | translate }}</mat-label>
          <mat-select [(ngModel)]="color" name="color">
            <mat-option value="auto">{{ 'repertoire.dialog.colorAuto' | translate }}</mat-option>
            @if (onlyColor() !== 'b') { <mat-option value="w">{{ 'repertoire.holes.white' | translate }}</mat-option> }
            @if (onlyColor() !== 'w') { <mat-option value="b">{{ 'repertoire.holes.black' | translate }}</mat-option> }
          </mat-select>
          @if (otherChapters(); as n) {
            <mat-hint class="color-other">{{ (n === 1 ? (color === 'w' ? 'repertoire.dialog.colorOtherBlackOne' : 'repertoire.dialog.colorOtherWhiteOne')
              : (color === 'w' ? 'repertoire.dialog.colorOtherBlack' : 'repertoire.dialog.colorOtherWhite')) | translate: { count: n } }}</mat-hint>
          }
        </mat-form-field>
        <!-- subscriptSizing="dynamic": der dreizeilige Hinweis bekommt seinen Platz im Fluss, statt (feste Unterzeile)
             über die Checkbox darunter zu laufen (gemeldet 2026-10-07). -->
        <mat-form-field appearance="outline" subscriptSizing="dynamic" class="course-id">
          <mat-label>{{ 'repertoire.dialog.chessableCourseId' | translate }}</mat-label>
          <input matInput [(ngModel)]="chessableCourseId" name="chessableCourseId" maxlength="32" placeholder="12345">
          <mat-hint>{{ 'repertoire.dialog.chessableCourseIdHint' | translate }}</mat-hint>
        </mat-form-field>
        <mat-checkbox [(ngModel)]="isPublic" name="isPublic">{{ 'repertoire.dialog.public' | translate }}</mat-checkbox>
        <div class="uses" role="group" aria-labelledby="rep-uses">
          <p id="rep-uses" class="uses-title">{{ 'repertoire.dialog.uses' | translate }}</p>
          <mat-checkbox [(ngModel)]="useForReview" name="useForReview" aria-describedby="rep-use-review">{{ 'repertoire.dialog.useForReview' | translate }}</mat-checkbox>
          <p class="ext-note" id="rep-use-review">{{ 'repertoire.dialog.useForReviewHint' | translate }}</p>
          <mat-checkbox [(ngModel)]="useForExtension" name="useForExtension" aria-describedby="rep-use-repcheck">{{ 'repertoire.dialog.useForRepCheck' | translate }}</mat-checkbox>
          <p class="ext-note" id="rep-use-repcheck">{{ 'repertoire.dialog.useForRepCheckHint' | translate }}</p>
          <mat-checkbox [(ngModel)]="useForPreparation" name="useForPreparation" aria-describedby="rep-use-prep">{{ 'repertoire.dialog.useForPreparation' | translate }}</mat-checkbox>
          <p class="ext-note" id="rep-use-prep">{{ 'repertoire.dialog.useForPreparationHint' | translate }}</p>
        </div>
        @if (editMode) {
          <mat-slide-toggle class="lock-toggle" [checked]="ownEditsLocked" (change)="lock($event.checked)">
            {{ 'repertoire.lock.toggle' | translate }}
          </mat-slide-toggle>
          @if (ownEditsLocked) {
            <mat-slide-toggle class="own-lines-toggle" [checked]="ownLinesAllowed" (change)="ownLinesAllowed = $event.checked">
              {{ 'repertoire.lock.allowOwnLines' | translate }}
            </mat-slide-toggle>
          }
          <p class="lock-hint">{{ (ownEditsLocked && !ownLinesAllowed ? 'repertoire.lock.dialogHint' : 'repertoire.lock.dialogHintOwnLines') | translate }}
            @if (isChessable) { {{ 'repertoire.lock.chessableHint' | translate }} }
          </p>
        }
      </form>
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <!-- d12-rk-dialog-knopf-gesperrt-ohne-grund: gesperrter Hauptknopf nennt seinen Grund links (DESIGN 5.6). -->
      @if (!name.trim()) { <span class="why" role="status">{{ 'repertoire.dialog.needName' | translate }}</span> }
      <button mat-button (click)="dialogRef.close()">{{ 'common.cancel' | translate }}</button>
      <button mat-flat-button color="primary" [disabled]="!name.trim()" (click)="save()">
        {{ (editMode ? 'common.save' : 'repertoire.dialog.create') | translate }}
      </button>
    </mat-dialog-actions>
  `,
  // Die Unterlage scrollt (Material: max-height 65vh), aber Overlay-Rollbalken (Chrome unter Windows, Handys) zeigen das
  // nicht — der letzte Hinweis sah abgeschnitten aus. Deshalb ein Schatten am Rand, solange darüber/darunter noch etwas
  // kommt (background-attachment: local deckt ihn am Ende zu). Die Luft für das schwebende Label des ersten Felds kommt
  // global aus styles.scss (d7-rk-dialog-erstes-feld-label-abgeschnitten). Hinweistext im Ton von mat-hint: im Dialog ist
  // currentColor schon on-surface-variant, 60 % davon lagen bei ≈ 3,1:1 (d7-rk-dialog-hint-kontrast).
  styles: [`.dialog-form { display: flex; flex-direction: column; gap: 0.5rem; min-width: min(300px, 78vw); }
    mat-form-field { width: 100%; }
    /* Innenabstand der 40-px-Trefferfläche: Kästchen, Schalter und Felder stehen an einer Kante. */
    mat-checkbox { margin-left: -11px; }
    .color, .course-id { margin-bottom: 0.75rem; }
    .uses-title { margin: 0.25rem 0 0; font-weight: 500; }
    .ext-note { margin: 0 0 0.25rem 33px; font-size: 0.75rem; line-height: 1.3; color: var(--mat-sys-on-surface-variant); }
    .own-lines-toggle { margin-left: 24px; }
    .lock-hint { margin: 0; font-size: 0.75rem; line-height: 1.3; color: var(--mat-sys-on-surface-variant); }
    .scroll-cue {
      --cue-bg: var(--mat-dialog-container-color, var(--mat-sys-surface, #121316));
      background:
        linear-gradient(var(--cue-bg) 30%, transparent) top / 100% 24px no-repeat local,
        linear-gradient(transparent, var(--cue-bg) 70%) bottom / 100% 24px no-repeat local,
        radial-gradient(farthest-side at 50% 0, rgba(0, 0, 0, 0.45), transparent) top / 100% 10px no-repeat scroll,
        radial-gradient(farthest-side at 50% 100%, rgba(0, 0, 0, 0.45), transparent) bottom / 100% 10px no-repeat scroll;
    }`]
})
export class CreateRepertoireDialogComponent {
  name = '';
  description = '';
  isPublic = false;
  kind: RepertoireKind = 0;
  /** Default true: neue Repertoires werden standardmaessig von der Extension genutzt (abwaehlbar). */
  useForExtension = true;
  useForPreparation = true;
  useForReview = true;
  chessableCourseId = '';
  /** Trainingsfarbe des ganzen Repertoires; `auto` = je Kapitel erkannt. */
  color: ChapterColorChoice = 'auto';
  /** Kapitel je erkannter Farbe, reicht der Öffner beim Bearbeiten nach (`null` = unbekannt, dann kein Hinweis). */
  readonly detected = signal<DetectedColors | null>(null);
  /** Neues Schreibziel für diese Farbe: die andere steht nicht zur Wahl. */
  readonly onlyColor = signal<TrainColor | null>(null);
  editMode = false;
  ownEditsLocked = false;
  /** Trotz Sperre: eigene Züge gehen in die Ergänzungen, das Original bleibt unberührt. */
  ownLinesAllowed = true;
  /** Chessable-Repertoire (Stand beim Öffnen): deren Aktualisierungen kommen trotz Sperre an. */
  isChessable = false;

  constructor(
    public dialogRef: MatDialogRef<CreateRepertoireDialogComponent>,
    @Optional() @Inject(MAT_DIALOG_DATA) data: Repertoire | null
  ) {
    if (data) {
      this.editMode = true;
      this.name = data.name;
      this.description = data.description ?? '';
      this.isPublic = data.isPublic;
      this.color = data.color ?? 'auto';
      // UI-Sweep 2026-10-11 (r2-rg-rep-cards): die API liefert die Art als Namen — für die Auswahl in die Zahl wandeln.
      this.kind = toRepertoireKind(data.kind);
      this.useForExtension = data.useForExtension;
      this.useForPreparation = data.useForPreparation ?? data.useForExtension;
      this.useForReview = data.useForReview ?? true;
      this.chessableCourseId = data.chessableCourseId ?? '';
      this.ownEditsLocked = !!data.ownEditsLocked;
      this.ownLinesAllowed = !data.ownEditsLocked || !!data.ownLinesAllowed;
      this.isChessable = !!data.chessableCourseId;
    }
  }

  /** Kapitel, die als die andere Farbe erkannt sind und mit dieser Wahl umgestellt würden. */
  otherChapters(): number {
    const d = this.detected();
    return !d || this.color === 'auto' ? 0 : this.color === 'w' ? d.black : d.white;
  }

  lock(on: boolean): void {
    this.ownEditsLocked = on;
    if (on) this.ownLinesAllowed = true;
  }

  save(): void {
    const { name, description, isPublic, kind, useForExtension, useForPreparation, useForReview, color } = this;
    this.dialogRef.close({
      name, description, isPublic, kind, useForExtension, useForPreparation, useForReview, color,
      chessableCourseId: this.chessableCourseId || null, updateChessableCourseId: true,
      // Nur beim Bearbeiten: beim Anlegen kennt die API das Feld nicht.
      ...(this.editMode ? { ownEditsLocked: this.ownEditsLocked, ownLinesAllowed: this.ownLinesAllowed } : {}),
    });
  }
}
