import { ChangeDetectionStrategy, Component, DestroyRef, OnDestroy, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatIconModule } from '@angular/material/icon';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatSelectModule } from '@angular/material/select';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { EMPTY, Subscription, forkJoin, timer } from 'rxjs';
import { catchError, switchMap, takeWhile } from 'rxjs/operators';
import { HelpHintComponent } from '../../shared/help-hint/help-hint.component';
import { ScoresheetScan, ScoresheetService, ScoresheetStatus } from './scoresheet.service';
import { SheetReadingStatusComponent } from './sheet-workbench/sheet-reading-status.component';
import { formatQuietUntil } from './quiet-hours.util';
import { ConfirmService } from '../../shared/confirm-dialog/confirm-dialog.component';
import { SnackbarService } from '../../core/snackbar.service';
import { LoadErrorComponent } from '../../shared/load-error/load-error.component';
import { loadErrorKind } from '../../shared/load-error/load-error-cause';

/** So oft fragt die Seite nach, solange Claude liest. */
export const SCAN_POLL_MS = 3000;

/** Gemerkte Notationssprache (je Gerät — wer deutsche Formulare schreibt, tut das meistens). */
export const SCORESHEET_LANG_KEY = 'rookhub_scoresheet_lang';

/** Gemerkte eigene Seite beim Einlesen. */
export const SCORESHEET_SIDE_KEY = 'rookhub_scoresheet_side';

/** So viele Fotos darf ein Formular haben — Spiegel von `ScoresheetScanService.MaxPages`. */
export const MAX_PAGES = 3;

/**
 * „Partieformular einlesen" (0.529.0): Foto aufnehmen oder auswählen, Notationssprache wählen, einlesen.
 * Claude liest im Hintergrund; die Seite fragt nach, bis die Partie da ist, und führt dann zur Korrektur
 * bzw. zur Partie. Die letzten Einlesungen stehen darunter — wer die Seite verlässt, findet sie hier wieder.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.Default,
  selector: 'app-scoresheet-upload',
  standalone: true,
  imports: [SheetReadingStatusComponent, 
    CommonModule, FormsModule, RouterLink, MatButtonModule, MatCardModule, MatIconModule, MatFormFieldModule,
    MatSelectModule, MatProgressSpinnerModule, MatButtonToggleModule, TranslatePipe, HelpHintComponent, LoadErrorComponent,
  ],
  template: `
    <div class="sheet-page">
      <div class="header">
        <!-- d3-rk-scoresheet-hilfe-icon-abgesetzt-handy: das ⓘ steht IM Titel direkt hinter dem letzten Wort (wie bei der
             Punktepartie) — als Geschwister des h1 stand es am Handy ~130 px rechts vom umbrochenen Titel. -->
        <h1>{{ 'scoresheet.title' | translate }} <app-help-hint [text]="'scoresheet.help' | translate" /></h1>
      </div>
      <p class="hint">{{ 'scoresheet.hint' | translate }}</p>

      @if (statusError(); as err) {
        <mat-card class="load-card"><app-load-error [error]="err" (retry)="loadStatus()" /></mat-card>
      } @else if (status(); as st) {
        @if (!st.available) {
          <mat-card class="notice">
            <mat-icon>cloud_off</mat-icon>
            <p>{{ 'scoresheet.notConfigured' | translate }}</p>
          </mat-card>
        } @else {
          <mat-card class="upload">
            <div class="pick">
              <!-- Zwei Wege: „capture" öffnet am Handy direkt die Kamera, ohne die Galerie anzubieten —
                   deshalb daneben die gewöhnliche Dateiauswahl. -->
              <input #camera type="file" accept="image/*" capture="environment" hidden (change)="onFile($event)" />
              <input #picker type="file" accept="image/jpeg,image/png,image/webp" hidden (change)="onFile($event)" />
              <!-- Ein Formular über mehrere Blätter (0.600.0): nach der ersten Seite nehmen dieselben Knöpfe die nächste
                   dazu, bis MAX_PAGES. -->
              @if (pages().length < maxPages) {
                @if (hasCamera) {
                  <button mat-stroked-button type="button" (click)="camera.click()" [disabled]="uploading()">
                    <mat-icon>photo_camera</mat-icon>
                    {{ pages().length ? ('scoresheet.takePage' | translate: { n: pages().length + 1 }) : ('scoresheet.takePhoto' | translate) }}
                  </button>
                }
                <!-- Ohne Kamera der Hauptknopf, bis ein Foto da ist; dann ist es „Einlesen“. -->
                <button [matButton]="hasCamera || pages().length ? 'outlined' : 'filled'" type="button" (click)="picker.click()" [disabled]="uploading()">
                  <mat-icon>image</mat-icon>
                  {{ pages().length ? ('scoresheet.choosePage' | translate: { n: pages().length + 1 }) : ('scoresheet.choosePhoto' | translate) }}
                </button>
              }
            </div>

            @if (pages().length) {
              <div class="pages" [class.multi]="pages().length > 1">
                @for (p of pages(); track p.url; let i = $index) {
                  <figure class="page">
                    <img class="preview" [src]="p.url" [alt]="'scoresheet.previewAlt' | translate" />
                    <figcaption>
                      @if (pages().length > 1) { <span>{{ 'scoresheet.page' | translate: { n: i + 1 } }}</span> }
                      <button mat-icon-button type="button" class="remove" (click)="removePage(i)" [disabled]="uploading()"
                              [attr.aria-label]="'scoresheet.removePage' | translate" [title]="'scoresheet.removePage' | translate">
                        <mat-icon>close</mat-icon>
                      </button>
                    </figcaption>
                  </figure>
                }
              </div>
              @if (pages().length < maxPages) { <p class="more">{{ 'scoresheet.morePages' | translate: { max: maxPages } }}</p> }
            }

            <mat-form-field appearance="outline" class="lang" subscriptSizing="dynamic">
              <mat-label>{{ 'scoresheet.language' | translate }}</mat-label>
              <mat-select [(ngModel)]="language" (ngModelChange)="rememberLanguage($event)" name="language">
                <mat-option value="auto">{{ 'scoresheet.languageAuto' | translate }}</mat-option>
                @for (l of st.languages; track l.code) {
                  <mat-option [value]="l.code">{{ l.name }} <span class="pieces">({{ l.pieces }})</span></mat-option>
                }
              </mat-select>
            </mat-form-field>

            <!-- Die eigene Seite: dreht Partieseite, Teilen-Link und Vorschaubild (0.531.0). „automatisch" sucht den
                 Profilnamen unter den gelesenen Spielernamen. -->
            <div class="side">
              <span class="side-label">{{ 'scoresheet.side' | translate }}</span>
              <mat-button-toggle-group [value]="side" (change)="setSide($event.value)" hideSingleSelectionIndicator>
                <mat-button-toggle value="white">{{ 'scoresheet.sideWhite' | translate }}</mat-button-toggle>
                <mat-button-toggle value="black">{{ 'scoresheet.sideBlack' | translate }}</mat-button-toggle>
                <mat-button-toggle value="auto">{{ 'scoresheet.sideAuto' | translate }}</mat-button-toggle>
              </mat-button-toggle-group>
            </div>

            <div class="actions">
              <button mat-flat-button color="primary" (click)="upload()" [disabled]="!pages().length || uploading() || !canRead()">
                <mat-icon>{{ uploading() ? 'hourglass_top' : 'document_scanner' }}</mat-icon> {{ 'scoresheet.read' | translate }}
              </button>
              @if (!st.unlimited) {
                <span class="quota">{{ 'scoresheet.quota' | translate: { used: st.usedToday, limit: st.dailyLimit } }}
                  · {{ 'scoresheet.budget' | translate: { percent: st.budgetUsedPercent ?? 0 } }}</span>
              }
              <!-- Gesperrter Knopf → Grund DARUNTER in eigener leiser Zeile (DESIGN 5.4, z1-rk-scoresheet-grund,
                   a1-rk-scoresheet-grund-trenner: neben der Budgetzeile liefen beide Sätze ineinander). -->
              @if (!pages().length && !uploading() && canRead()) {
                <span class="quota need-photo">{{ 'scoresheet.needPhoto' | translate }}</span>
              }
            </div>
            @if (st.blocked) { <p class="error">{{ 'scoresheet.error.' + st.blocked | translate }}</p> }
            @if (nextTime(); as t) { <p class="error">{{ (st.blocked === 'failedLimit' ? 'scoresheet.againFrom' : 'scoresheet.nextAt') | translate: { time: t } }}</p> }
            @if (error(); as e) { <p class="error">{{ e }}</p> }
          </mat-card>
        }
      } @else {
        <div class="center"><mat-spinner diameter="36"></mat-spinner></div>
      }

      @if (current(); as scan) {
        <mat-card class="progress" [class.failed]="scan.status === 'failed'">
          @switch (scan.status) {
            @case ('done') {
              <div class="done">
                <mat-icon class="ok">task_alt</mat-icon>
                <div>
                  <strong>{{ 'scoresheet.doneTitle' | translate: { moves: scan.moveCount } }}</strong>
                  <div class="facts">
                    @if (scan.uncertainCount > 0) { <span class="warn">{{ 'scoresheet.uncertain' | translate: { count: scan.uncertainCount } }}</span> }
                    @if (scan.unresolvedCount > 0) { <span class="bad">{{ 'scoresheet.unresolved' | translate: { count: scan.unresolvedCount } }}</span> }
                    @if (scan.uncertainCount === 0 && scan.unresolvedCount === 0) { <span>{{ 'scoresheet.allClear' | translate }}</span> }
                  </div>
                </div>
              </div>
              <div class="actions">
                <a mat-flat-button color="primary" [routerLink]="['/games', scan.savedGameId, 'edit']">
                  <mat-icon>edit_note</mat-icon> {{ 'scoresheet.review' | translate }}
                </a>
                <a mat-stroked-button [routerLink]="['/games', scan.savedGameId]">
                  <mat-icon>play_arrow</mat-icon> {{ 'scoresheet.openGame' | translate }}
                </a>
              </div>
            }
            @case ('failed') {
              <div class="done">
                <mat-icon class="bad">error_outline</mat-icon>
                <span>{{ 'scoresheet.error.' + (scan.error || 'failed') | translate }}</span>
              </div>
            }
            @default {
              <div class="running">
                <mat-spinner diameter="28"></mat-spinner>
                <!-- 0.817.0: „Wartet auf den Leser" → ✓ + „Wird gelesen", je mit Uhr (geteilt mit LeagueHub). -->
                <app-sheet-reading-status [status]="scan.status" [createdAt]="scan.createdAt" [startedAt]="scan.startedAt" [queueAhead]="scan.queueAhead">
                  <div class="facts">{{ 'scoresheet.leaveHint' | translate }}</div>
                </app-sheet-reading-status>
              </div>
            }
          }
        </mat-card>
      }

      @if (recent().length > 0) {
        <h2>{{ 'scoresheet.recent' | translate }}</h2>
        <div class="recent">
          @for (s of recent(); track s.id) {
            <div class="row">
              <mat-icon class="state" [class.bad]="s.status === 'failed'" [class.ok]="s.status === 'done'">{{ stateIcon(s) }}</mat-icon>
              <span class="when">{{ s.createdAt | date:'short' }}</span>
              <span class="what">
                @if (s.status === 'done') {
                  {{ s.white || '?' }} – {{ s.black || '?' }} · {{ 'scoresheet.moves' | translate: { count: s.moveCount } }}
                  @if (s.uncertainCount > 0) { · <span class="warn">{{ 'scoresheet.uncertain' | translate: { count: s.uncertainCount } }}</span> }
                } @else if (s.status === 'failed') {
                  <span class="bad">{{ 'scoresheet.error.' + (s.error || 'failed') | translate }}</span>
                } @else {
                  {{ (s.status === 'pending' ? 'scoresheet.pending' : 'scoresheet.running') | translate }}
                }
              </span>
              @if (s.savedGameId) {
                <a mat-icon-button [routerLink]="['/games', s.savedGameId, 'edit']" [attr.aria-label]="'scoresheet.review' | translate">
                  <mat-icon>edit_note</mat-icon>
                </a>
              } @else { <span></span> }
              <!-- Nachlauf 0.840.0: eigene Einlesung löschen (DELETE /api/scoresheets/{id}), mit Rückfrage -->
              <button mat-icon-button type="button" class="delete" [disabled]="deleting() === s.id"
                      [attr.aria-label]="'scoresheet.delete' | translate" [attr.title]="'scoresheet.delete' | translate" (click)="remove(s)">
                <mat-icon>delete_outline</mat-icon>
              </button>
            </div>
          }
        </div>
      }
    </div>
  `,
  styles: [`
    .sheet-page { max-width: 760px; margin: 0 auto; padding: 16px; }
    .header { display: flex; align-items: center; gap: 4px; }
    .header h1 { margin: 0; text-wrap: balance; }
    .hint { color: color-mix(in srgb, var(--rh-ink) 60%, transparent); margin: 4px 0 16px; font-size: 0.9rem; }
    .center { display: flex; justify-content: center; padding: 32px; }
    .notice { display: flex; align-items: center; gap: 12px; padding: 16px; }
    .load-card { padding: 0 16px; }
    .upload { display: flex; flex-direction: column; gap: 12px; padding: 16px; }
    .pick { display: flex; flex-wrap: wrap; gap: 8px; }
    .preview { max-width: 100%; max-height: 360px; object-fit: contain; align-self: center; border-radius: 4px;
      border: 1px solid color-mix(in srgb, currentColor 15%, transparent); }
    .pages { display: flex; justify-content: center; gap: 12px; flex-wrap: wrap; }
    .page { margin: 0; display: flex; flex-direction: column; align-items: center; gap: 2px; min-width: 0; }
    .pages.multi .page { flex: 1 1 0; max-width: 240px; }
    .pages.multi .preview { max-height: 220px; }
    .page figcaption { display: flex; align-items: center; gap: 4px; font-size: 0.85rem; }
    .more { margin: 0; font-size: 0.85rem; color: color-mix(in srgb, var(--rh-ink) 60%, transparent); }
    .lang { width: 100%; max-width: 360px; }
    .pieces { opacity: 0.6; font-size: 0.85em; }
    .side { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; }
    .side-label { font-size: 0.9rem; }
    .actions { display: flex; flex-wrap: wrap; align-items: center; gap: 8px 12px; }
    .actions .need-photo { flex-basis: 100%; }
    .quota { font-size: 0.85rem; color: color-mix(in srgb, var(--rh-ink) 60%, transparent); }
    .error { color: var(--mat-sys-error, #c62828); margin: 0; }
    .progress { margin-top: 16px; padding: 16px; display: flex; flex-direction: column; gap: 12px; }
    .running, .done { display: flex; align-items: center; gap: 12px; }
    .facts { font-size: 0.85rem; display: flex; flex-wrap: wrap; gap: 8px; color: color-mix(in srgb, var(--rh-ink) 70%, transparent); }
    .ok { color: var(--rh-success); }
    .bad { color: var(--mat-sys-error, #c62828); }
    .warn { color: var(--rh-warn); }
    h2 { font-size: 1.05rem; margin: 24px 0 8px; }
    .recent { display: flex; flex-direction: column; }
    .row { display: grid; grid-template-columns: 28px 120px minmax(0, 1fr) 40px 40px; align-items: center; gap: 8px;
      padding: 4px 0; border-bottom: 1px solid color-mix(in srgb, currentColor 10%, transparent); }
    .when { font-size: 0.8rem; color: color-mix(in srgb, var(--rh-ink) 60%, transparent); }
    .what { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .state { opacity: 0.8; }
    @media (max-width: 520px) { .row { grid-template-columns: 28px minmax(0, 1fr) 40px 40px; } .when { display: none; } }
  `],
})
export class ScoresheetUploadComponent implements OnInit, OnDestroy {
  /** Am Desktop öffneten beide Knöpfe denselben Dateidialog: „Foto aufnehmen“ nur, wo der Finger die Haupteingabe ist. */
  readonly hasCamera = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  private service = inject(ScoresheetService);
  private translate = inject(TranslateService);
  private destroyRef = inject(DestroyRef);
  private confirm = inject(ConfirmService);
  private snackbar = inject(SnackbarService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  readonly status = signal<ScoresheetStatus | null>(null);
  /** Status konnte nicht geladen werden (Netz/Server) — dann „Erneut versuchen" statt „nicht eingerichtet" (F4-011). */
  readonly statusError = signal<unknown>(null);
  /** Die gewählten Fotos in Seitenreihenfolge, je mit Vorschau-Adresse (0.600.0: bis zu MAX_PAGES). */
  readonly pages = signal<{ file: File; url: string }[]>([]);
  readonly maxPages = MAX_PAGES;
  readonly uploading = signal(false);
  readonly error = signal<string | null>(null);
  readonly current = signal<ScoresheetScan | null>(null);
  readonly recent = signal<ScoresheetScan[]>([]);
  /** Id der Einlesung, die gerade gelöscht wird (Knopf gesperrt). */
  readonly deleting = signal<number | null>(null);
  /** Darf gerade eingelesen werden? Kostenbudget und Tageszahl — Admins nur das Gesamtbudget. */
  readonly canRead = computed(() => {
    const st = this.status();
    if (!st || st.blocked) return false;
    return !!st.unlimited || st.usedToday < st.dailyLimit;
  });

  /** Tageszahl oder Grenze der Fehlversuche erreicht: ab wann wieder („Mo., 20:14“ in der Sprache der Oberfläche) — sonst leer. */
  readonly nextTime = computed(() => {
    const st = this.status();
    if (!st || st.unlimited || (st.usedToday < st.dailyLimit && st.blocked !== 'failedLimit')) return '';
    return formatQuietUntil(st.nextAllowedAt, this.translate.currentLang());
  });

  language = 'auto';
  side: 'white' | 'black' | 'auto' = 'auto';
  private poll?: Subscription;

  ngOnInit(): void {
    try {
      this.language = localStorage.getItem(SCORESHEET_LANG_KEY) || 'auto';
      const side = localStorage.getItem(SCORESHEET_SIDE_KEY);
      if (side === 'white' || side === 'black' || side === 'auto') this.side = side;
    } catch { /* privat: Vorgabe */ }
    this.loadStatus();
    this.loadRecent();
    this.takeShared();
  }

  /** „Teilen → RookHub“ (0.883.0): Android hat Fotos an den Server geschickt, die Auswahlseite (`features/share-image/`,
   *  1.153.0) leitet mit `?share=<schlüssel>` hierher. Die Fotos kommen in die Auswahl, als hätte man sie gewählt; Lesen startet man selbst
   *  (Sprache und Seite stehen ja noch zur Wahl). Danach verschwindet der Parameter aus der Adresse. */
  private takeShared(): void {
    const q = this.route.snapshot.queryParamMap;
    const token = q.get('share');
    if (!token) return;
    void this.router.navigate([], { relativeTo: this.route, queryParams: { share: null }, queryParamsHandling: 'merge', replaceUrl: true });
    this.service.sharedInfo(token).pipe(
      switchMap(info => info.count > 0
        ? forkJoin(Array.from({ length: Math.min(info.count, MAX_PAGES) }, (_, i) => this.service.sharedPhoto(token, i)))
        : EMPTY),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe({
      next: files => {
        this.clearPages();
        this.pages.set(files.map(file => ({ file, url: URL.createObjectURL(file) })));
        this.service.sharedDone(token).subscribe({ error: () => { /* läuft ohnehin ab */ } });
      },
      error: (err: unknown) => this.error.set(this.translate.instant(
        err instanceof HttpErrorResponse && err.status === 404 ? 'scoresheet.shareExpired' : 'scoresheet.shareLoadFailed')),
    });
  }

  ngOnDestroy(): void {
    this.clearPages();
  }

  setSide(side: 'white' | 'black' | 'auto'): void {
    this.side = side;
    try { localStorage.setItem(SCORESHEET_SIDE_KEY, side); } catch { /* nur Bequemlichkeit */ }
  }

  rememberLanguage(code: string): void {
    try { localStorage.setItem(SCORESHEET_LANG_KEY, code); } catch { /* nur Bequemlichkeit */ }
  }

  onFile(event: Event): void {
    const input = event.target as HTMLInputElement;
    const f = input.files?.[0] ?? null;
    input.value = '';
    if (!f || this.pages().length >= MAX_PAGES) return;
    this.error.set(null);
    // Jedes weitere Foto ist die NÄCHSTE Seite — ein vertauschtes nimmt man heraus und fügt es neu an.
    this.pages.update(list => [...list, { file: f, url: URL.createObjectURL(f) }]);
  }

  removePage(i: number): void {
    const list = this.pages();
    if (i < 0 || i >= list.length) return;
    URL.revokeObjectURL(list[i].url);
    this.pages.set(list.filter((_, k) => k !== i));
  }

  upload(): void {
    const files = this.pages().map(p => p.file);
    if (!files.length || this.uploading()) return;
    this.uploading.set(true);
    this.error.set(null);
    this.service.upload(files, this.language, this.side).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: scan => {
        this.uploading.set(false);
        this.clearPages();
        this.follow(scan);
        this.loadStatus();
      },
      error: (err: HttpErrorResponse) => {
        this.uploading.set(false);
        // Eine 413 kommt vom Frontend-nginx (Rumpf über seiner Grenze) als HTML-Seite ohne `reason` — auch das heißt
        // „zu groß", nicht „fehlgeschlagen" (A6-020).
        const reason = err.error?.reason ?? (err.status === 413 ? 'tooLarge' : 'failed');
        this.error.set(this.translate.instant('scoresheet.error.' + reason));
      },
    });
  }

  /** Einer Einlesung folgen, bis sie fertig oder gescheitert ist. */
  private follow(scan: ScoresheetScan): void {
    this.current.set(scan);
    this.poll?.unsubscribe();
    // Ein Abruf, der nicht durchkommt (Funkloch am Handy), wird ÜBERSPRUNGEN — er beendete vorher das ganze Nachfragen,
    // und die Seite zeigte „wird gelesen", obwohl die Partie längst fertig war (gemeldet 2026-09-28).
    this.poll = timer(SCAN_POLL_MS, SCAN_POLL_MS).pipe(
      switchMap(() => this.service.scan(scan.id).pipe(catchError(() => EMPTY))),
      takeWhile(s => s.status === 'pending' || s.status === 'running', true),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe({
      next: s => {
        this.current.set(s);
        if (s.status === 'done' || s.status === 'failed') {
          this.loadRecent();
        }
      },
      error: () => { /* der nächste Abruf versucht es wieder */ },
    });
  }

  /** Eigene Einlesung nach Rückfrage löschen: 204 → aus der Liste; 404 → war schon weg, ebenfalls aus der Liste;
   *  409 `busy` → wird noch gelesen, bleibt stehen. */
  remove(s: ScoresheetScan): void {
    this.confirm.ask('scoresheet.deleteConfirm').subscribe(ok => {
      if (!ok) return;
      this.deleting.set(s.id);
      this.service.delete(s.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
        next: () => this.dropFromList(s.id, 'scoresheet.deleted'),
        error: (err: unknown) => {
          this.deleting.set(null);
          const status = err instanceof HttpErrorResponse ? err.status : 0;
          if (status === 404) this.dropFromList(s.id, 'scoresheet.deleteGone');
          else if (status === 409) this.snackbar.warn(this.translate.instant('scoresheet.deleteBusy'));
          else this.snackbar.warn(this.translate.instant('scoresheet.deleteFailed'));
        },
      });
    });
  }

  private dropFromList(id: number, messageKey: string): void {
    this.deleting.set(null);
    this.recent.set(this.recent().filter(x => x.id !== id));
    if (this.current()?.id === id) this.current.set(null);
    this.snackbar.info(this.translate.instant(messageKey));
  }

  stateIcon(s: ScoresheetScan): string {
    return s.status === 'done' ? 'task_alt' : s.status === 'failed' ? 'error_outline' : 'hourglass_top';
  }

  /** Status laden; auch „Erneut versuchen" nach einem Ladefehler. Fehlt der Endpunkt (4xx), gilt die Einlesung
   *  weiter als nicht eingerichtet; Netz-/Serverfehler zeigen dagegen den Ladefehler (Codereview F4-011). */
  loadStatus(): void {
    this.statusError.set(null);
    this.service.status().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: st => this.status.set(st),
      error: e => {
        if (loadErrorKind(e) === 'failed') this.statusError.set(e ?? true);
        else this.status.set({ available: false, dailyLimit: 0, usedToday: 0, languages: [] });
      },
    });
  }

  private loadRecent(): void {
    this.service.recent(10).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: list => {
        this.recent.set(list);
        // Wer mit einer laufenden Einlesung zurückkommt, sieht sie wieder oben.
        const open = list.find(s => s.status === 'pending' || s.status === 'running');
        if (open && !this.current()) this.follow(open);
      },
      error: () => this.recent.set([]),
    });
  }

  private clearPages(): void {
    for (const p of this.pages()) URL.revokeObjectURL(p.url);
    this.pages.set([]);
  }
}
