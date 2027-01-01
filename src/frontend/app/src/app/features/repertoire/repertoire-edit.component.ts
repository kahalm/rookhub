import { Component, Input, Output, EventEmitter, ChangeDetectionStrategy, input } from '@angular/core';
import { apiErrorText } from '../../core/api-error';
import { CommonModule } from '@angular/common';
import { RouterLink } from '@angular/router';
import { RepertoireService } from '../../core/repertoire.service';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonModule } from '@angular/material/button';
import { MatListModule } from '@angular/material/list';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { HelpHintComponent } from '../../shared/help-hint/help-hint.component';
import { IconLabelDirective } from '../../shared/icon-label/icon-label.directive';
import { forkJoin, of, catchError, map } from 'rxjs';
import { RepertoireFile } from '../../core/models';
import { SnackbarService } from '../../core/snackbar.service';
import { ConfirmService } from '../../shared/confirm-dialog/confirm-dialog.component';
import { downloadBlob } from '../../shared/download.util';
import { formatBytes } from '../../shared/format/bytes';

@Component({
  changeDetection: ChangeDetectionStrategy.Default,
  selector: 'app-repertoire-edit',
  standalone: true,
  imports: [CommonModule, MatIconModule, MatButtonModule, MatListModule, MatSlideToggleModule, TranslatePipe, IconLabelDirective, HelpHintComponent, RouterLink],
  template: `
    <div class="edit-container">
      @if (ownEditsLocked()) {
        <p class="lock-note">
          <mat-icon>lock</mat-icon>
          <span>{{ 'repertoire.lock.filesLocked' | translate }}
            @if (chessable()) { {{ 'repertoire.lock.chessableHint' | translate }} }</span>
        </p>
      }
      <div class="upload-col">
      <div class="upload-area" [class.dragover]="dragActive" [class.disabled]="ownEditsLocked()"
           [attr.aria-disabled]="ownEditsLocked()"
           (dragover)="onDragOver($event)"
           (dragleave)="dragActive = false"
           (drop)="onDrop($event)"
           (click)="ownEditsLocked() || fileInput.click()">
        <mat-icon>cloud_upload</mat-icon>
        <p>{{ 'repertoire.edit.uploadHint' | translate }}</p>
        <input #fileInput type="file" accept=".pgn" multiple (change)="onFileSelect($event)" hidden>
      </div>
      <!-- 1.174.0 „Linien aus Baum": Partien mit Varianten beim Hochladen in einzelne Linien zerlegen (Standard aus). -->
      <div class="split-option">
        <mat-slide-toggle [disabled]="ownEditsLocked()" [checked]="splitLines" (change)="splitLines = $event.checked" data-testid="split-lines">
          {{ 'repertoire.edit.splitLines' | translate }}
        </mat-slide-toggle>
        <p class="split-hint">{{ 'repertoire.edit.splitLinesHint' | translate }}<span class="rh-nowrap">&nbsp;<app-help-hint [text]="'repertoire.edit.splitLinesHelp' | translate" /></span></p>
      </div>
      </div>

      <section class="files">
      <h3>{{ 'repertoire.edit.files' | translate: { count: files.length } }}</h3>
      <mat-list>
        @for (file of files; track file.id) {
          <mat-list-item>
            <mat-icon matListItemIcon>description</mat-icon>
            <span matListItemTitle>{{ file.fileName }}</span>
            <span matListItemLine><span class="rh-dots"><span>{{ size(file.fileSize) }}</span><span>{{ file.uploadedAt | date }}</span></span></span>
            <div matListItemMeta class="file-actions">
              <button mat-icon-button (click)="downloadFile(file.id, file.fileName)"
                      [appIconLabel]="'common.downloadPgn' | translate">
                <mat-icon>download</mat-icon>
              </button>
              <button mat-icon-button color="warn" class="delete-file" [disabled]="ownEditsLocked()" (click)="deleteFile(file.id)"
                      [appIconLabel]="'common.delete' | translate">
                <mat-icon>delete</mat-icon>
              </button>
            </div>
          </mat-list-item>
        } @empty {
          @if (chessableCourseId()) {
            <!-- Kurs-Id bekannt, aber noch kein PGN: beide Wege nennen (RepCheck findet das Repertoire über die Kurs-Id). -->
            <div class="chessable-empty">
              <p>{{ 'repertoire.edit.chessableEmpty' | translate }}</p>
              <ul>
                <li>{{ 'courses.importHint.stepFetch' | translate }}</li>
                <li>{{ 'repertoire.edit.chessableUpload' | translate }}</li>
              </ul>
              <a mat-stroked-button class="setup-repcheck" routerLink="/help" fragment="extension">
                <mat-icon>extension</mat-icon> {{ 'remembered.setupRepCheck' | translate }}
              </a>
              <button mat-stroked-button type="button" class="choose-pgn" [disabled]="ownEditsLocked()" (click)="fileInput.click()">
                <mat-icon>upload_file</mat-icon> {{ 'repertoire.edit.choosePgn' | translate }}
              </button>
            </div>
          } @else {
            <p class="empty-state">{{ 'repertoire.edit.empty' | translate }}</p>
          }
        }
      </mat-list>
      </section>
    </div>
  `,
  styles: [`
    .edit-container { padding: 8px 0; }
    /* a1-rk-dropzone-rahmen-hell: Rand aus der Textfarbe statt fest #ccc (hell vorher ≈ 1,5:1, jetzt 50 % ≈ 3,3:1 hell
       und ≈ 4:1 dunkel); Symbol 60 % (55-%-Regel). Beim Darüberziehen Rand in Primär. */
    .upload-area {
      border: 2px dashed color-mix(in srgb, currentColor 50%, transparent); border-radius: 8px; padding: 2rem;
      text-align: center; cursor: pointer; margin: 0 0 1rem;
      transition: border-color 0.2s;
    }
    .upload-area:hover, .upload-area.dragover { border-color: var(--mat-sys-primary); }
    .upload-area.disabled { cursor: default; opacity: 0.5; border-color: color-mix(in srgb, currentColor 50%, transparent); }
    .lock-note { display: flex; align-items: flex-start; gap: 8px; margin: 0 0 1rem; padding: 10px 12px; border-radius: 8px;
      font-size: 0.9rem; line-height: 20px; background: color-mix(in srgb, currentColor 7%, transparent); grid-column: 1 / -1; }
    .lock-note mat-icon { flex: 0 0 auto; font-size: 20px; width: 20px; height: 20px; }
    .upload-area mat-icon { font-size: 48px; width: 48px; height: 48px; color: color-mix(in srgb, var(--rh-ink) 60%, transparent); }
    .files h3 { margin-top: 0; }
    /* Material setzt Symbol und Endbereich zweizeiliger Einträge oben an (für kurzen Text gedacht) — hier mittig zur Zeile. */
    .files .file-actions { display: flex; align-self: center; margin-top: 0; }
    .files mat-icon[matListItemIcon] { align-self: center; margin-top: 0; }
    /* Ein langer Dateiname bricht um, die Zeile wächst mit (Material: eine Zeile mit „…“, feste Höhe). */
    .files .mat-mdc-list-item.mdc-list-item { height: auto; min-height: 64px; padding-top: 8px; padding-bottom: 8px; }
    .files .mdc-list-item__primary-text { margin: 0; white-space: normal; overflow: visible; text-overflow: clip; overflow-wrap: anywhere; line-height: 1.4; }
    .files .mdc-list-item__primary-text::before, .files .mdc-list-item__primary-text::after { display: none; }
    /* Materials Zeile hat einen 20 px hohen Stützkasten davor: als Block rutschte die Angabe darunter und war abgeschnitten. */
    .files .rh-dots { display: inline-flex; max-width: 100%; }
    .split-option { margin: 0 0 1rem; }
    .split-hint { margin: 4px 0 0; font-size: 0.85rem; color: color-mix(in srgb, var(--rh-ink) 70%, transparent); }
    /* a1-rk-repertoire-edit-breite: ab 900 px Ablage links, Dateiliste rechts — beide in der Kopfbreite. */
    @media (min-width: 900px) {
      .edit-container { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); gap: 1.5rem; align-items: start; }
    }
    .empty-state { color: var(--mat-sys-on-surface-variant); }
    .chessable-empty { line-height: 1.4; }
    .chessable-empty p { margin: 0 0 8px; }
    .chessable-empty ul { margin: 0 0 12px; padding-left: 1.4rem; }
    .chessable-empty li { margin: 4px 0; }
    .chessable-empty a, .chessable-empty button { margin: 0 8px 8px 0; }
  `]
})
export class RepertoireEditComponent {
  @Input() repertoireId!: number;
  @Input() files: RepertoireFile[] = [];
  /** „Eigene Änderungen sperren“: kein Hochladen und Löschen von Hand (der Server antwortet 409 own_edits_locked). */
  readonly ownEditsLocked = input(false);
  /** Chessable-Repertoire: dessen Aktualisierungen kommen trotz Sperre an. */
  readonly chessable = input(false);
  /** Verknüpfter Chessable-Kurs — nur für den Hinweis bei leerer Dateiliste. */
  readonly chessableCourseId = input<string | null>(null);

  @Output() fileUploaded = new EventEmitter<void>();
  @Output() fileDeleted = new EventEmitter<void>();

  constructor(private repertoireService: RepertoireService, private snackbar: SnackbarService, private translate: TranslateService, private confirm: ConfirmService) {}

  /** „Varianten in einzelne Linien aufteilen" — gilt für die nächsten Uploads dieser Ansicht, Standard aus. */
  splitLines = false;

  /** Datei wird gerade über die Ablage gezogen (Rand in Primär). */
  dragActive = false;

  onDragOver(event: DragEvent): void {
    event.preventDefault();
    this.dragActive = !this.ownEditsLocked();
  }

  onDrop(event: DragEvent): void {
    event.preventDefault();
    this.dragActive = false;
    if (event.dataTransfer?.files) {
      this.uploadFiles(event.dataTransfer.files);
    }
  }

  onFileSelect(event: Event): void {
    const input = event.target as HTMLInputElement;
    if (input.files) {
      this.uploadFiles(input.files);
    }
    // Input zuruecksetzen, damit dieselbe Datei erneut ausgewaehlt werden kann.
    input.value = '';
  }

  private uploadFiles(files: FileList): void {
    const list = Array.from(files);
    // Gesperrt: auch Ablegen lädt nichts (der Klick ist schon im Template abgefangen).
    if (list.length === 0 || this.ownEditsLocked()) return;

    // Client-seitige Validierung: der versteckte Input filtert nur per accept=".pgn",
    // Drag&Drop umgeht das. Nur .pgn-Dateien bis 10 MB hochladen.
    const MAX_BYTES = 10 * 1024 * 1024;
    const valid = list.filter(f => f.name.toLowerCase().endsWith('.pgn') && f.size <= MAX_BYTES);
    const rejected = list.length - valid.length;
    if (rejected > 0)
      this.snackbar.info(this.translate.instant(rejected === 1 ? 'repertoire.edit.filesSkippedOne' : 'repertoire.edit.filesSkipped', { count: rejected }));
    if (valid.length === 0) return;

    // Alle Uploads buendeln und den Reload (fileUploaded) GENAU EINMAL nach Abschluss
    // ausloesen statt nach jedem einzelnen Erfolg (vorher: N Reloads + kombinierter
    // PGN-Reload pro Datei). Teilfehler werden pro Datei abgefangen, damit ein
    // fehlgeschlagener Upload die erfolgreichen nicht verwirft.
    const uploads = valid.map(file => {
      const formData = new FormData();
      formData.append('file', file);
      return this.repertoireService.uploadFile(this.repertoireId, formData, this.splitLines).pipe(
        map((res) => ({ name: file.name, ok: true, lines: (res as { lines?: number } | null)?.lines ?? 0,
          dropped: (res as { droppedLines?: number } | null)?.droppedLines ?? 0 })),
        catchError((err) => of({ name: file.name, ok: false, lines: 0, dropped: 0,
          locked: err?.error?.code === 'own_edits_locked' ? apiErrorText(err, this.translate, 'repertoire.edit.uploadFailed') : null }))
      );
    });

    forkJoin(uploads).subscribe(results => {
      const ok = results.filter(r => r.ok).length;
      const failed = results.length - ok;
      const split = this.splitLines && ok > 0
        ? ' · ' + this.translate.instant('repertoire.edit.uploadSplit', {
            lines: results.reduce((s, r) => s + r.lines, 0), dropped: results.reduce((s, r) => s + r.dropped, 0) })
        : '';
      const msg = (failed === 0
        ? this.translate.instant(ok === 1 ? 'repertoire.edit.uploadSuccessOne' : 'repertoire.edit.uploadSuccess', { count: ok })
        : this.translate.instant('repertoire.edit.uploadPartial', { ok, failed })) + split;
      // Inzwischen gesperrt (anderer Tab/Gerät): den Grund nennen statt nur „fehlgeschlagen“.
      const locked = results.map(r => 'locked' in r ? r.locked : null).find(Boolean);
      this.snackbar.info(locked || msg);
      this.fileUploaded.emit();
    });
  }

  downloadFile(fileId: number, fileName: string): void {
    this.repertoireService.downloadFile(this.repertoireId, fileId).subscribe({
      next: blob => { if (!downloadBlob(blob, fileName)) this.snackbar.info(this.translate.instant('repertoire.edit.downloadFailed')); },
      error: () => this.snackbar.info(this.translate.instant('repertoire.edit.downloadFailed')),
    });
  }

  deleteFile(fileId: number): void {
    this.confirm.ask('repertoire.edit.deleteConfirm').subscribe(ok => {
      if (!ok) return;
      this.repertoireService.deleteFile(this.repertoireId, fileId).subscribe({
        next: () => this.fileDeleted.emit(),
        // Nutzeraktion: ein Fehlschlag wird gemeldet, die Datei bleibt sichtbar stehen (F1-006).
        error: err => this.snackbar.warn(apiErrorText(err, this.translate, 'repertoire.edit.deleteFailed')),
      });
    });
  }

  size(bytes: number): string { return formatBytes(bytes, this.translate.currentLang()); }
}
