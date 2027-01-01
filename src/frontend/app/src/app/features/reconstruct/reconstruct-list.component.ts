import { Component, OnInit, inject, ChangeDetectionStrategy, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatMenuModule } from '@angular/material/menu';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { SnackbarService } from '../../core/snackbar.service';
import { ConfirmService } from '../../shared/confirm-dialog/confirm-dialog.component';
import { ReconstructService, ReconstructionListItem } from './reconstruct.service';
import { IconLabelDirective } from '../../shared/icon-label/icon-label.directive';
import { HelpHintComponent } from '../../shared/help-hint/help-hint.component';

/**
 * Übersicht der Partien, die gerade rekonstruiert werden — anlegen, öffnen, löschen.
 *
 * <p>Der Fortschritt steht als Zahl auf der Karte: wie viele Halbzüge ab der Grundstellung schon
 * lückenlos stehen und wie viele Lücken noch offen sind. Das ist die Frage, die man an eine halb
 * zusammengesetzte Partie hat; die Zahl der Teile allein beantwortet sie nicht.</p>
 */
@Component({
  changeDetection: ChangeDetectionStrategy.Default,
  selector: 'app-reconstruct-list',
  standalone: true,
  imports: [IconLabelDirective, CommonModule, FormsModule, RouterLink, MatButtonModule, MatCardModule,
    MatFormFieldModule, MatIconModule, MatInputModule, MatMenuModule, TranslatePipe, HelpHintComponent],
  template: `
    <div class="page">
      <div class="header">
        <div>
          <h1>{{ 'reconstruct.title' | translate }}</h1>
          <p class="muted">{{ 'reconstruct.intro' | translate }}<span class="rh-nowrap">&nbsp;<app-help-hint [text]="'reconstruct.introMore' | translate" /></span></p>
        </div>
      </div>

      <mat-card class="new-card">
        <mat-form-field appearance="outline" class="grow" subscriptSizing="dynamic">
          <!-- z2-rk-recon-anlegen-plus: das Feld sagt selbst, dass hier eine neue Rekonstruktion entsteht. -->
          <mat-label>{{ 'reconstruct.createLabel' | translate }}</mat-label>
          <input matInput [(ngModel)]="newTitle" (keyup.enter)="create()"
                 [placeholder]="'reconstruct.newTitlePlaceholder' | translate" maxlength="200">
          <!-- Handy (d2-rk-recon-list-lead): „Anlegen" als ＋ im Feld statt in einer eigenen Zeile. -->
          <button matSuffix mat-icon-button class="create-suffix" [disabled]="busy() || !newTitle.trim()" (click)="create()"
                  [appIconLabel]="'reconstruct.create' | translate">
            <mat-icon>add</mat-icon>
          </button>
          <!-- b1-rk-recon-anlegen-ohne-grund: gesperrtes „Anlegen" nennt seinen Grund sichtbar (DESIGN 5.4). -->
          @if (!newTitle.trim()) { <mat-hint class="create-hint">{{ 'reconstruct.createHint' | translate }}</mat-hint> }
        </mat-form-field>
        <button mat-flat-button color="primary" class="create-btn" [disabled]="busy() || !newTitle.trim()" (click)="create()">
          <mat-icon>add</mat-icon> {{ 'reconstruct.create' | translate }}
        </button>
      </mat-card>

      @if (loading()) {
        <p class="muted">{{ 'common.loading' | translate }}</p>
      } @else if (items().length === 0) {
        <!-- b1-rk-recon-leer-kontrast: ohne .muted — .empty-state blasst selbst ab (DESIGN 5.10, sonst 45 %). -->
        <p class="empty-state">{{ 'reconstruct.empty' | translate }}</p>
      } @else {
        <div class="grid">
          @for (item of items(); track item.id) {
            <!-- Ganze Karte klickbar (DESIGN 5.2): die Fläche gehört dem Titel-Link; „Öffnen“ führt an dasselbe Ziel,
                 Löschen bleibt eigenes Ziel. -->
            <mat-card class="item rh-tile">
              <a class="item-title rh-tile-target" [routerLink]="['/reconstruct', item.id]">{{ item.title }}</a>
              @if (item.white || item.black) {
                <div class="muted">{{ item.white || '?' }} – {{ item.black || '?' }}</div>
              }
              <div class="chips">
                <span class="chip">{{ (item.partCount === 1 ? 'reconstruct.partsCountOne' : 'reconstruct.partsCount') | translate:{ count: item.partCount } }}</span>
                <span class="chip ok">{{ 'reconstruct.knownPlies' | translate:{ count: item.knownPlies } }}</span>
                @if (item.gaps > 0) {
                  <span class="chip warn">{{ (item.gaps === 1 ? 'reconstruct.gapsOne' : 'reconstruct.gaps') | translate:{ count: item.gaps } }}</span>
                }
              </div>
              <div class="actions">
                <a mat-button [routerLink]="['/reconstruct', item.id]">
                  <mat-icon>edit</mat-icon> {{ 'reconstruct.open' | translate }}
                </a>
                <button mat-icon-button [matMenuTriggerFor]="itemMenu" [appIconLabel]="'common.moreActions' | translate">
                  <mat-icon>more_vert</mat-icon>
                </button>
                <mat-menu #itemMenu="matMenu">
                  <button mat-menu-item class="delete-item" [disabled]="busy()" (click)="remove(item)">
                    <mat-icon>delete</mat-icon>
                    <span>{{ 'common.delete' | translate }}</span>
                  </button>
                </mat-menu>
              </div>
            </mat-card>
          }
        </div>
      }
    </div>
  `,
  styles: [`
    .page { max-width: min(var(--page-max-width), 96vw); margin: 0 auto; padding: 1rem; }
    /* b1-rk-recon-breitstufe: Kartenraster ab 2400 px in der breiten Seitenbreite (DESIGN 4.1). */
    @media (min-width: 2400px) {
      .page { max-width: min(var(--page-max-width-wide, 1880px), 96vw); }
    }
    h1 { margin: 0 0 0.25rem; }
    .muted { opacity: 0.75; }
    .empty-state { margin-top: 1rem; }
    /* flex-direction MUSS hier stehen: mat-card ist selbst ein Flexbox in SPALTEN-Richtung, und
       ohne diese Zeile wirkte \`flex: 1 1 260px\` unten auf die HOEHE — das Titelfeld stand als
       212 x 260 px grosser Kasten da statt als Textzeile. */
    /* b1-rk-recon-anlegen-ohne-grund: Feld mit dynamischem Hinweis (statt fester Hinweiszeile, die per negativem Rand
       versteckt war); der Knopf richtet sich am 56-px-Feld aus, nicht an Feld + Hinweis. */
    .new-card { display: flex; flex-direction: row; gap: 0.75rem; align-items: flex-start;
                padding: 0.75rem 1rem; margin: 1rem 0; flex-wrap: wrap; }
    .grow { flex: 1 1 260px; }
    .create-btn { margin-top: 8px; }
    .grid { display: grid; gap: 0.75rem; grid-template-columns: repeat(auto-fill, minmax(min(280px, 100%), 1fr)); }
    .item { padding: 0.75rem 1rem; }
    /* a1-rk-recon-titel-linkfarbe: Titel in der Textfarbe wie die übrigen Kartentitel (nicht Browser-Blau/-Lila);
       der Link zeigt sich per Hover/Fokus in der Akzentfarbe (DESIGN 3.1). */
    .item-title { color: inherit; font-weight: 600; font-size: 1.05rem; text-decoration: none; }
    .item-title:hover, .item-title:focus-visible { color: var(--mat-sys-primary); text-decoration: underline; }
    .chips { display: flex; gap: 0.4rem; flex-wrap: wrap; margin: 0.5rem 0; }
    .chip { font-size: 0.8rem; padding: 2px 8px; border-radius: 10px;
            background: color-mix(in srgb, currentColor 12%, transparent); }
    .chip.ok { background: color-mix(in srgb, var(--rh-success) 28%, transparent); }
    .chip.warn { background: color-mix(in srgb, var(--rh-warn) 30%, transparent); }
    .actions { display: flex; align-items: center; justify-content: space-between; }
    .create-suffix { display: none; }
    /* Freigegeben in der Hauptfarbe, nicht grau wie der Platzhalter (z2-rk-recon-anlegen-plus). */
    .create-suffix:not(:disabled) { color: var(--mat-sys-primary); }
    @media (max-width: 599.98px) {
      .create-suffix { display: inline-flex; }
      .create-btn { display: none; }
    }
    /* Niedrige Fenster (Boox 200 % = 480 × 640, DESIGN 4.6 „Niedrige Fenster“): die erste Rekonstruktion begann bei 47 %
       der Höhe — Seitenrand oben 8 px, Einleitung ohne Absatzränder, Anlege-Karte mit 8 px Abstand. */
    @media (max-width: 768px) and (max-height: 720px) {
      .page { padding-top: 0.5rem; }
      .header .muted { margin: 0.25rem 0 0; }
      .new-card { margin: 0.5rem 0; }
    }
  `],
})
export class ReconstructListComponent implements OnInit {
  private service = inject(ReconstructService);
  private snackbar = inject(SnackbarService);
  private confirm = inject(ConfirmService);
  private translate = inject(TranslateService);
  private router = inject(Router);

  // Signale, weil die Antworten ausserhalb der Angular-Zone eintreffen (fetch-HttpClient).
  readonly items = signal<ReconstructionListItem[]>([]);
  readonly loading = signal(true);
  readonly busy = signal(false);
  newTitle = '';

  ngOnInit(): void { this.load(); }

  private load(): void {
    this.loading.set(true);
    this.service.list().subscribe({
      next: rows => { this.items.set(rows); this.loading.set(false); },
      error: () => {
        this.loading.set(false);
        this.snackbar.warn(this.translate.instant('reconstruct.loadFailed'));
      },
    });
  }

  create(): void {
    const title = this.newTitle.trim();
    if (!title || this.busy()) return;
    this.busy.set(true);
    this.service.create({ title }).subscribe({
      next: created => {
        this.busy.set(false);
        this.newTitle = '';
        this.router.navigate(['/reconstruct', created.id]);
      },
      error: err => {
        this.busy.set(false);
        const reason = err?.error?.reason === 'too-many' ? 'reconstruct.tooMany' : 'reconstruct.saveFailed';
        this.snackbar.warn(this.translate.instant(reason));
      },
    });
  }

  remove(item: ReconstructionListItem): void {
    // Material-Dialog statt window.confirm: die native Rückfrage liegt im Vollbild hinter der Seite.
    this.confirm.ask('reconstruct.deleteConfirm', { title: item.title }).subscribe(ok => {
      if (!ok) return;
      this.busy.set(true);
      this.service.remove(item.id).subscribe({
        next: () => { this.busy.set(false); this.items.set(this.items().filter(i => i.id !== item.id)); },
        error: () => { this.busy.set(false); this.snackbar.warn(this.translate.instant('reconstruct.saveFailed')); },
      });
    });
  }
}
