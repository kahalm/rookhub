import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { HttpErrorResponse } from '@angular/common/http';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { TranslatePipe } from '@ngx-translate/core';
import { PositionSetupComponent } from '../position-setup.component';
import {
  BoardHomography, Corners, Pt, cropPlan, rotateCorners, rotatePlacement, rotateSquare, squareSizes, toCrop,
} from '../../../shared/chess/board-homography';
import { BoardPhotoCornersComponent } from './board-photo-corners.component';
import { WorkPhoto, a1IsLight, cutOut, openPhoto } from './board-photo-image';
import { BoardPhotoResult, BoardPhotoService, BoardPhotoStatus } from './board-photo.service';
import { BoardSearchService } from './board-search.service';
import { ZoomPaneComponent } from './zoom-pane.component';

export interface BoardPhotoDialogData {
  /** Schon vorhandenes Foto (z. B. geteilt): der Dialog beginnt mit den Ecken. */
  photo?: Blob;
}

/** Feldgröße auf dem Foto (Pixel), ab der gewarnt bzw. gar nicht erst gelesen wird. Der Testsatz las mit kleinsten Feldern
 *  von 23 px noch brauchbar; darunter gibt es keine Messung, unter 15 px im Mittel sind Figuren nicht zu unterscheiden. */
export const SMALL_SQUARE = 20;
export const MIN_SQUARE = 15;

/** Zwei Knöpfe und zwei Sätze brauchen nicht die Breite des Prüfschritts. */
export const PICK_WIDTH = '560px';

type Step = 'pick' | 'corners' | 'reading' | 'result';

const LIMITS = ['monthlyBudget', 'dailyLimit', 'notAvailable'];
const KNOWN_ERRORS = [...LIMITS, 'unsupportedImage', 'invalidCorners', 'tooLarge', 'refused', 'failed'];

/**
 * „Stellung aus Bild“ (Analysebrett): Foto → die App schlägt die vier Ecken vor (sonst antippen) → Claude liest den Brettausschnitt → Foto und erkannte
 * Stellung nebeneinander prüfen und im Stellungs-Editor nachbessern → übernehmen. Schließt mit der vollen FEN.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-board-photo-dialog',
  standalone: true,
  imports: [MatDialogModule, MatButtonModule, MatIconModule, MatProgressSpinnerModule, TranslatePipe, PositionSetupComponent,
    BoardPhotoCornersComponent, ZoomPaneComponent],
  template: `
    <h2 mat-dialog-title>{{ 'analysis.boardPhoto.title' | translate }}</h2>
    <mat-dialog-content class="bp-content">
      @if (blocked(); as b) { <p class="bp-error" role="alert"><mat-icon>block</mat-icon><span>{{ 'analysis.boardPhoto.error.' + b | translate: limitParams() }}</span></p> }
      @if (error(); as e) { <p class="bp-error" role="alert"><mat-icon>error_outline</mat-icon><span>{{ 'analysis.boardPhoto.error.' + e | translate: limitParams() }}</span></p> }

      @switch (step()) {
        @case ('pick') {
          <p class="hint">{{ 'analysis.boardPhoto.pickHint' | translate }}</p>
          <div class="bp-pick">
            <input #camera type="file" accept="image/*" capture="environment" hidden (change)="onFile($event)" />
            <input #picker type="file" accept="image/jpeg,image/png,image/webp" hidden (change)="onFile($event)" />
            @if (hasCamera) {
              <button mat-flat-button color="primary" type="button" class="bp-camera" (click)="camera.click()" [disabled]="opening() || !!blocked()">
                <mat-icon>photo_camera</mat-icon> {{ 'scoresheet.takePhoto' | translate }}
              </button>
              <button mat-stroked-button type="button" class="bp-choose" (click)="picker.click()" [disabled]="opening() || !!blocked()">
                <mat-icon>image</mat-icon> {{ 'scoresheet.choosePhoto' | translate }}
              </button>
            } @else {
              <button mat-flat-button color="primary" type="button" class="bp-choose" (click)="picker.click()" [disabled]="opening() || !!blocked()">
                <mat-icon>image</mat-icon> {{ 'scoresheet.choosePhoto' | translate }}
              </button>
            }
            @if (opening()) { <mat-spinner diameter="28" /> }
          </div>
          <p class="hint">{{ 'analysis.boardPhoto.privacy' | translate }}</p>
        }
        @case ('corners') {
          <div class="hint bp-hint" role="status">
            @if (points().length === 4) {
              {{ (search() === 'found' ? 'analysis.boardPhoto.foundHint' : 'analysis.boardPhoto.checkHint') | translate }}
            } @else if (search() === 'running') {
              <mat-spinner diameter="20" /> <span>{{ 'analysis.boardPhoto.searching' | translate }}</span>
            } @else {
              <span>@if (search() === 'none') { <strong class="bp-none">{{ 'analysis.boardPhoto.notFound' | translate }}</strong> }
                {{ 'analysis.boardPhoto.cornersHint' | translate: { n: points().length } }}</span>
            }
          </div>
          <app-board-photo-corners [photo]="photo()!" [(points)]="points" />
          @if (points().length === 4) {
            @if (!homography()) { <p class="bp-warn">{{ 'analysis.boardPhoto.badCorners' | translate }}</p> }
            @else if (tooSmall()) { <p class="bp-error">{{ 'analysis.boardPhoto.tooSmall' | translate }}</p> }
            @else if (small()) { <p class="bp-warn">{{ 'analysis.boardPhoto.small' | translate }}</p> }
            @if (a1Light()) { <p class="bp-warn">{{ 'analysis.boardPhoto.a1Light' | translate }}</p> }
          }
          <p class="hint">{{ 'analysis.boardPhoto.privacy' | translate }}</p>
        }
        @case ('reading') {
          <div class="bp-reading" role="status"><mat-spinner diameter="40" /><p>{{ 'analysis.boardPhoto.reading' | translate }}</p></div>
        }
        @case ('result') {
          <p class="hint">{{ 'analysis.boardPhoto.resultHint' | translate }}</p>
          @for (w of warnings(); track w.code) {
            <p class="bp-warn"><mat-icon>warning_amber</mat-icon><span>{{ 'analysis.boardPhoto.warning.' + w.code | translate: { squares: w.squares.join(', ') } }}</span></p>
          }
          @if (open().length) {
            <div class="bp-open">
              <span>{{ 'analysis.boardPhoto.toCheck' | translate: { n: open().length } }}</span>
              @for (u of open(); track u.square) {
                <button mat-stroked-button type="button" class="bp-chip" [class.on]="selected() === u.square"
                        [attr.aria-pressed]="selected() === u.square" (click)="selected.set(u.square)">{{ u.square }}</button>
              }
            </div>
          }
          @if (selectedOpen(); as u) {
            <div class="bp-field">
              <span><strong>{{ u.square }}</strong> · {{ 'analysis.boardPhoto.reason.' + u.reason | translate }}</span>
              @for (a of u.alternatives; track a) {
                <button mat-stroked-button type="button" class="bp-alt" (click)="take(u.square, a)">
                  @if (a === '.') { {{ 'analysis.boardPhoto.emptySquare' | translate }} }
                  @else { <img [src]="pieceSrc(a)" [alt]="a" width="28" height="28" /> }
                </button>
              }
              <button mat-stroked-button type="button" class="bp-ok" (click)="done(u.square)"><mat-icon>check</mat-icon> {{ 'analysis.boardPhoto.fine' | translate }}</button>
            </div>
          }
          <div class="bp-both">
            <app-zoom-pane [title]="'analysis.boardPhoto.photo' | translate">
              <svg class="bp-photo" [attr.viewBox]="'0 0 ' + crop()!.width + ' ' + crop()!.height" role="img"
                   [attr.aria-label]="'analysis.boardPhoto.photo' | translate" (click)="tapPhoto($event)">
                <svg:image [attr.href]="crop()!.url" x="0" y="0" [attr.width]="crop()!.width" [attr.height]="crop()!.height" />
                @for (q of quads(); track q.square) {
                  <svg:polygon class="bp-q-back" [attr.points]="q.points" /><svg:polygon class="bp-q" [attr.points]="q.points" />
                }
                @if (selectedQuad(); as q) {
                  <svg:polygon class="bp-sel-back" [attr.points]="q" /><svg:polygon class="bp-sel" [attr.points]="q" />
                }
              </svg>
            </app-zoom-pane>
            <app-zoom-pane [title]="'analysis.boardPhoto.position' | translate">
              <app-position-setup [initialFen]="fen()" [orientation]="orientation()" [hideActions]="true" [marks]="marks()"
                                  (squareTap)="selected.set($event)" (apply)="ref.close($event)" />
            </app-zoom-pane>
          </div>
          <div class="bp-below">
            <button mat-stroked-button type="button" class="bp-rotate-result" (click)="rotateResult()"><mat-icon>rotate_90_degrees_cw</mat-icon> {{ 'analysis.boardPhoto.rotate' | translate }}</button>
            <span class="hint">{{ 'analysis.boardPhoto.sideHint' | translate }}</span>
          </div>
        }
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end" class="bp-actions">
      @if (step() === 'corners') {
        <button mat-button type="button" class="bp-reset" (click)="cornersView()?.reset()" [disabled]="!points().length">
          <mat-icon>undo</mat-icon> {{ 'analysis.boardPhoto.resetCorners' | translate }}</button>
        <button mat-button type="button" class="bp-rotate" (click)="rotate()" [disabled]="points().length < 4">
          <mat-icon>rotate_90_degrees_cw</mat-icon> {{ 'analysis.boardPhoto.rotate' | translate }}</button>
      }
      @if (step() === 'result') {
        <button mat-button type="button" class="bp-back" (click)="step.set('corners')"><mat-icon>arrow_back</mat-icon> {{ 'analysis.boardPhoto.backToCorners' | translate }}</button>
      }
      <button mat-button mat-dialog-close class="bp-cancel">{{ 'common.cancel' | translate }}</button>
      @if (step() === 'corners') {
        <button mat-flat-button color="primary" type="button" class="bp-read" (click)="read()" [disabled]="!canRead()">
          <mat-icon>document_scanner</mat-icon> {{ 'analysis.boardPhoto.read' | translate }}</button>
      }
      @if (step() === 'result') {
        <button mat-flat-button color="primary" type="button" class="bp-apply" (click)="setup()?.applyPosition()">
          <mat-icon>check</mat-icon> {{ 'analysis.setup.apply' | translate }}</button>
      }
    </mat-dialog-actions>
  `,
  styles: [`
    .bp-content { max-height: calc(100dvh - 9rem); }
    .hint { margin: 0 0 8px; color: var(--mat-sys-on-surface-variant); font-size: .9rem; }
    .bp-hint { display: flex; align-items: center; gap: 8px; min-height: 2.8em; }
    .bp-hint mat-spinner { flex: none; }
    app-board-photo-corners { display: block; margin-bottom: 8px; }
    .bp-pick, .bp-open, .bp-field, .bp-below { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 8px 0; }
    .bp-warn, .bp-error { display: flex; align-items: flex-start; gap: 8px; margin: 8px 0; }
    .bp-warn { color: var(--rh-warn); }
    .bp-error { color: var(--rh-error); }
    .bp-reading { display: flex; flex-direction: column; align-items: center; gap: 16px; padding: 48px 0; text-align: center; }
    .bp-chip { min-width: 48px; padding: 0 10px; border-style: dashed; }
    .bp-chip.on { border-style: solid; outline: 2px solid var(--rh-accent); }
    .bp-field { min-height: 48px; }
    .bp-alt img { display: block; }
    /* Die Brettspalte richtet sich nach der Fensterhöhe (Brett + zwei Figurenleisten = Breite × 4/3), damit das Brett möglichst
       ganz zu sehen ist; die Breite begrenzen und nicht --ps-board-size, sonst wirkte der Zoom darauf nicht. */
    .bp-both { display: grid; grid-template-columns: minmax(0, 1fr) min(50%, max(21rem, calc((95vh - 27rem) * .75))); gap: 16px; align-items: start; }
    .bp-both > :first-child { position: sticky; top: 0; }
    .bp-photo { display: block; width: 100%; height: auto; cursor: pointer; }
    polygon { fill: none; vector-effect: non-scaling-stroke; stroke-linejoin: round; }
    .bp-q-back { stroke: var(--rh-photo-edge); stroke-width: 4; opacity: .6; }
    .bp-q { stroke: var(--rh-photo-check); stroke-width: 2; stroke-dasharray: 5 3; }
    .bp-sel-back { stroke: var(--rh-photo-edge); stroke-width: 7; }
    .bp-sel { stroke: var(--rh-photo-selected); stroke-width: 4; }
    .bp-below .hint { margin: 0; }
    .bp-actions { flex-wrap: wrap; }
    @media (max-width: 719px) { .bp-both { grid-template-columns: minmax(0, 1fr); } .bp-both > :first-child { position: static; } }
  `],
})
export class BoardPhotoDialogComponent {
  readonly ref = inject<MatDialogRef<BoardPhotoDialogComponent, string>>(MatDialogRef);
  private readonly data = inject<BoardPhotoDialogData | null>(MAT_DIALOG_DATA, { optional: true });
  private readonly service = inject(BoardPhotoService);
  private readonly finder = inject(BoardSearchService);
  private readonly destroyRef = inject(DestroyRef);

  readonly setup = viewChild(PositionSetupComponent);
  readonly cornersView = viewChild(BoardPhotoCornersComponent);

  /** Am Desktop öffneten beide Knöpfe denselben Dateidialog: „Foto aufnehmen“ nur, wo der Finger die Haupteingabe ist. */
  readonly hasCamera = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  readonly step = signal<Step>('pick');
  readonly opening = signal(false);
  readonly error = signal<string | null>(null);
  readonly status = signal<BoardPhotoStatus | null>(null);
  readonly blocked = computed(() => {
    const s = this.status();
    return !s ? null : s.available ? s.blocked : 'notAvailable';
  });
  readonly limitParams = computed(() => ({ limit: this.status()?.dailyLimit ?? '' }));

  readonly photo = signal<WorkPhoto | null>(null);
  readonly points = signal<Pt[]>([]);
  /** Brettsuche: `none` = nicht sicher gefunden; `idle` = keine (mehr), der Benutzer setzt die Ecken selbst. */
  readonly search = signal<'idle' | 'running' | 'found' | 'none'>('idle');
  private searchAbort: AbortController | null = null;
  readonly homography = computed(() => this.points().length === 4 ? BoardHomography.from(this.points() as Corners) : null);
  private readonly sizes = computed(() => { const h = this.homography(); return h ? squareSizes(h) : null; });
  readonly small = computed(() => (this.sizes()?.min ?? Infinity) < SMALL_SQUARE);
  readonly tooSmall = computed(() => (this.sizes()?.avg ?? Infinity) < MIN_SQUARE);
  readonly a1Light = computed(() => { const h = this.homography(), p = this.photo(); return !!h && !!p && a1IsLight(p.canvas, h) === true; });
  readonly canRead = computed(() => !!this.homography() && !this.tooSmall() && !this.blocked());

  /** Der gelesene Ausschnitt mit seinen Ecken (in Ausschnitt-Pixeln). */
  readonly crop = signal<{ url: string; width: number; height: number; corners: Corners } | null>(null);
  readonly fen = signal('8/8/8/8/8/8/8/8 w - - 0 1');
  readonly orientation = signal<'white' | 'black'>('white');
  readonly warnings = signal<BoardPhotoResult['warnings']>([]);
  readonly open = signal<BoardPhotoResult['uncertain']>([]);
  readonly selected = signal<string | null>(null);
  readonly selectedOpen = computed(() => this.open().find(u => u.square === this.selected()) ?? null);
  private readonly cropHomography = computed(() => { const c = this.crop(); return c ? BoardHomography.from(c.corners) : null; });
  readonly quads = computed(() => this.open().map(u => ({ square: u.square, points: this.quad(u.square) })));
  readonly selectedQuad = computed(() => { const s = this.selected(); return s ? this.quad(s) : null; });
  readonly marks = computed(() => {
    const m = new Map(this.open().map(u => [u.square, 'ps-check']));
    const s = this.selected();
    if (s) m.set(s, ((m.get(s) ?? '') + ' ps-selected').trim());
    return m;
  });

  constructor() {
    this.refreshStatus();
    if (this.data?.photo) void this.openFile(this.data.photo);
    effect(() => {
      const pick = this.step() === 'pick';
      // Sobald ein Bild da ist, nicht durch einen Klick daneben schließen: die Lesung kostet und wäre weg.
      this.ref.disableClose = !pick;
      if (!window.matchMedia('(max-width: 719px)').matches) this.ref.updateSize(pick ? PICK_WIDTH : '1080px');
    });
    // Wer selbst tippt, hat Vorrang: Suche aus, ihr Ergebnis käme nur dazwischen. „Von vorn“ verwirft auch den Vorschlag.
    effect(() => {
      const n = this.points().length, s = this.search();
      if (n && s === 'running') this.stopSearch();
      else if (!n && s === 'found') this.search.set('idle');
    });
    this.destroyRef.onDestroy(() => {
      this.searchAbort?.abort();
      for (const url of [this.photo()?.url, this.crop()?.url]) if (url) URL.revokeObjectURL(url);
    });
  }

  private refreshStatus(): void {
    this.service.status().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({ next: s => this.status.set(s), error: () => { /* der Server sagt es beim Lesen */ } });
  }

  onFile(ev: Event): void {
    const input = ev.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';   // dieselbe Datei darf nochmals gewählt werden
    if (file) void this.openFile(file);
  }

  async openFile(file: Blob): Promise<void> {
    this.error.set(null);
    this.opening.set(true);
    try {
      const photo = await openPhoto(file);
      if (this.destroyRef.destroyed) { URL.revokeObjectURL(photo.url); return; }
      this.photo.set(photo);
      this.points.set([]);
      this.step.set('corners');
      void this.suggest(photo);
    } catch {
      this.error.set('unsupportedImage');
    } finally {
      this.opening.set(false);
    }
  }

  /** Das Gitter vorschlagen. Gelesen wird erst auf Knopfdruck. */
  private async suggest(photo: WorkPhoto): Promise<void> {
    this.stopSearch();
    const abort = this.searchAbort = new AbortController();
    this.search.set('running');
    const found = await this.finder.find(photo.canvas, abort.signal).catch(() => null);
    if (abort.signal.aborted || this.points().length) return;
    if (found) this.points.set(found);
    this.search.set(found ? 'found' : 'none');
  }

  private stopSearch(): void { this.searchAbort?.abort(); this.search.set('idle'); }

  rotate(): void { this.points.update(p => rotateCorners(p as Corners)); }

  async read(): Promise<void> {
    const photo = this.photo(), corners = this.points() as Corners;
    const plan = photo && this.canRead() ? cropPlan(corners, photo.width, photo.height) : null;
    if (!photo || !plan) return;
    this.error.set(null);
    this.step.set('reading');
    try {
      const cut = await cutOut(photo.canvas, plan);
      const inCrop = corners.map(p => toCrop(p, plan)) as Corners;
      this.service.read(cut.blob, inCrop).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
        next: r => this.show(r, cut, inCrop),
        error: (e: HttpErrorResponse) => this.fail(e),
      });
    } catch { this.fail(null); }
  }

  private fail(e: HttpErrorResponse | null): void {
    const reason = e?.error?.reason as string | undefined;
    const known = reason && KNOWN_ERRORS.includes(reason) ? reason : 'failed';
    this.step.set('corners');
    if (LIMITS.includes(known)) this.refreshStatus();
    this.error.set(known);
  }

  private show(r: BoardPhotoResult, cut: { blob: Blob; width: number; height: number }, corners: Corners): void {
    const old = this.crop()?.url;
    if (old) URL.revokeObjectURL(old);
    this.crop.set({ url: URL.createObjectURL(cut.blob), width: cut.width, height: cut.height, corners });
    this.warnings.set(r.warnings);
    this.open.set(r.uncertain);
    this.selected.set(r.uncertain[0]?.square ?? null);
    this.fen.set(`${r.placement} w - - 0 1`);
    this.orientation.set(facing(corners));
    this.step.set('result');
  }

  tapPhoto(e: MouseEvent): void {
    const m = (e.currentTarget as SVGSVGElement).getScreenCTM();
    if (!m) return;
    const s = this.cropHomography()?.squareAt({ x: (e.clientX - m.e) / m.a, y: (e.clientY - m.f) / m.d });
    if (s) this.selected.set(s);
  }

  /** Eine andere Möglichkeit übernehmen. */
  take(square: string, letter: string): void { this.setup()?.put(square, letter); this.done(square); }

  /** Feld geprüft: Markierung weg, das nächste zeigen. */
  done(square: string): void {
    const i = this.open().findIndex(u => u.square === square);
    const rest = this.open().filter(u => u.square !== square);
    this.open.set(rest);
    this.selected.set(rest[Math.min(i, rest.length - 1)]?.square ?? null);
  }

  /** Die Felder waren falsch benannt (a1 an der falschen Ecke): alles um 90° umbenennen, ohne neu zu lesen. */
  rotateResult(): void {
    const c = this.crop(), setup = this.setup();
    if (!c || !setup) return;
    const corners = rotateCorners(c.corners);
    this.crop.set({ ...c, corners });
    this.points.update(p => rotateCorners(p as Corners));
    this.open.update(list => list.map(u => ({ ...u, square: rotateSquare(u.square) })));
    this.warnings.update(list => list.filter(w => w.code !== 'pawnOnBackRank'));   // galt für die alten Feldnamen
    this.selected.update(s => s ? rotateSquare(s) : s);
    this.fen.set(`${rotatePlacement(setup.placement())} ${setup.side} - - 0 1`);
    this.orientation.set(facing(corners));
  }

  pieceSrc(letter: string): string {
    return `/piece/cburnett/${letter === letter.toUpperCase() ? 'w' : 'b'}${letter.toUpperCase()}.svg`;
  }

  private quad(square: string): string {
    return this.cropHomography()?.quad(square).map(p => `${p.x},${p.y}`).join(' ') ?? '';
  }
}

/** Das Brett so herum zeigen, wie es auf dem Foto steht: Weiß unten, wenn die 1. Reihe im Bild weiter unten liegt. */
function facing([a1, a8, h8, h1]: Corners): 'white' | 'black' { return a1.y + h1.y >= a8.y + h8.y ? 'white' : 'black'; }
