import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, signal } from '@angular/core';
import { DomSanitizer } from '@angular/platform-browser';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatChipsModule } from '@angular/material/chips';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { SnackbarService } from '../../../core/snackbar.service';
import { copyImage } from '../../../shared/clipboard.util';
import { downloadBlob } from '../../../shared/download.util';
import { canShareImages, shareImage, slidePng } from './slide-export';
import { Slide } from './slides';

type ImageFormat = 'story' | 'post';
type Svgs = readonly string[];
const same = (a: Svgs, b: Svgs) => a.length === b.length && a.every((s, i) => s === b[i]);

/** Die gewählten Folien als GIF und je Folie ein Bild zum Teilen oder Speichern, hochkant (Story) oder quadratisch (Post). */
@Component({
  selector: 'app-slide-gallery',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatButtonToggleModule, MatChipsModule, MatIconModule, MatProgressBarModule, TranslatePipe],
  template: `
    <div class="head">
      <h2>{{ 'yearReview.images.title' | translate }}</h2>
      <mat-button-toggle-group [value]="format()" (change)="format.set($event.value)" [attr.aria-label]="'yearReview.images.format' | translate">
        <mat-button-toggle value="story">{{ 'yearReview.images.story' | translate }}</mat-button-toggle>
        <mat-button-toggle value="post">{{ 'yearReview.images.post' | translate }}</mat-button-toggle>
      </mat-button-toggle-group>
    </div>
    <section class="gif" [attr.aria-busy]="gifDone() !== null">
      <div class="about">
        <h3>{{ 'yearReview.images.gif.title' | translate }}</h3>
        <p role="status">
          @if (gifDone() === null) { {{ 'yearReview.images.gif.text' | translate }} }
          @else { {{ 'yearReview.images.gif.progress' | translate: { done: gifDone(), total: svgs().length } }} }
        </p>
        @if (gifDone() !== null) {
          <mat-progress-bar mode="determinate" [value]="100 * gifDone()! / svgs().length" [attr.aria-label]="'yearReview.images.gif.title' | translate" />
        }
      </div>
      <div class="actions">
        <button mat-flat-button type="button" class="share-gif" [disabled]="gifDone() !== null || !svgs().length" (click)="shareGif()">
          <mat-icon>share</mat-icon>{{ 'yearReview.images.gif.share' | translate }}
        </button>
        <button mat-stroked-button type="button" class="save-gif" [disabled]="gifDone() !== null || !svgs().length" (click)="saveGif()">
          <mat-icon>download</mat-icon>{{ 'yearReview.images.gif.save' | translate }}
        </button>
      </div>
      <div class="pick">
        <div class="picked">
          <span role="status">{{ (svgs().length ? 'yearReview.images.gif.picked' : 'yearReview.images.gif.none') | translate: { count: svgs().length, total: items().length } }}</span>
          @if (svgs().length < items().length) {
            <button mat-button type="button" class="all" (click)="off.set([])">{{ 'yearReview.images.gif.all' | translate }}</button>
          }
        </div>
        <mat-chip-listbox multiple [value]="picked()" (change)="pick($event.value)" [attr.aria-label]="'yearReview.images.gif.pick' | translate">
          @for (s of slides(); track s.id) { <mat-chip-option [value]="s.id">{{ s.title }}</mat-chip-option> }
        </mat-chip-listbox>
      </div>
    </section>
    <div class="grid">
      @for (s of items(); track s.slide.id) {
        <figure>
          <div class="image" [innerHTML]="s.html"></div>
          <figcaption>{{ s.slide.title }}</figcaption>
          <div class="actions">
            <button mat-flat-button type="button" [disabled]="busy() === s.slide.id" (click)="share(s.slide)">
              <mat-icon>share</mat-icon>{{ 'yearReview.images.share' | translate }}
            </button>
            <button mat-stroked-button type="button" [disabled]="busy() === s.slide.id" (click)="save(s.slide)">
              <mat-icon>download</mat-icon>{{ 'yearReview.images.save' | translate }}
            </button>
          </div>
        </figure>
      }
    </div>
  `,
  styles: [`
    .head { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px 16px; margin: 32px 0 16px; }
    h2 { margin: 0; }
    .gif { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 12px 24px; margin-bottom: 24px; }
    .about { flex: 1 1 280px; max-width: 70ch; }
    h3, .about p { margin: 0; }
    mat-progress-bar { margin-top: 8px; }
    .pick { flex: 1 1 100%; min-width: 0; }
    .picked { display: flex; align-items: center; flex-wrap: wrap; gap: 0 8px; min-height: 40px; }
    @media (pointer: coarse) {
      .picked { min-height: 44px; }
      .all { min-height: 44px; }
      mat-chip-option { --mat-chip-container-height: 44px; --mat-chip-container-shape-radius: 12px; }
    }
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(220px, 100%), 1fr)); gap: 24px 16px; }
    @media (max-width: 599.98px) { .grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 20px 12px; } }
    figure { margin: 0; min-width: 0; display: flex; flex-direction: column; gap: 8px; }
    .image { border-radius: 8px; overflow: hidden; background: black; }
    .image ::ng-deep svg { display: block; width: 100%; height: auto; }
    figcaption { font-weight: 500; flex: 1; overflow-wrap: anywhere; }
    .actions { display: flex; flex-wrap: wrap; gap: 8px; }
    @media (max-width: 599.98px) { figure .actions button { flex: 1 1 100%; padding-inline: 8px; white-space: nowrap; } }
    @media (max-width: 359.98px) { figure .actions mat-icon { display: none; } }
  `],
})
export class SlideGalleryComponent {
  readonly slides = input.required<readonly Slide[]>();
  readonly year = input.required<number>();

  readonly format = signal<ImageFormat>('story');
  readonly busy = signal<string | null>(null);
  private readonly canShare = canShareImages();
  private readonly canShareGif = canShareImages(navigator, 'image/gif');
  /** Abgewählte Folien des GIF, nach Kennung: gilt für beide Formate und jede Sprache, neue Folien sind an. */
  readonly off = signal<readonly string[]>([]);
  /** Fertige Folien des GIF, das gerade entsteht; `null` = es entsteht keines. */
  readonly gifDone = signal<number | null>(null);
  private readonly sanitizer = inject(DomSanitizer);
  private readonly snack = inject(SnackbarService);
  private readonly translate = inject(TranslateService);
  /** Fertige Bilder: ein zweites Antippen teilt sofort. */
  private readonly images = new Map<string, Blob>();
  readonly items = computed(() => this.slides().map(slide => {
    const svg = slide.svg(this.format());
    return { slide, svg, html: this.sanitizer.bypassSecurityTrustHtml(svg) };
  }));
  readonly picked = computed(() => this.slides().map(s => s.id as string).filter(id => !this.off().includes(id)));
  private readonly chosen = computed(() => this.items().filter(i => this.picked().includes(i.slide.id)));
  /** Was ins GIF kommt. Nach Inhalt verglichen: solange die Seite auf Wertungen wartet, kommen alle paar Sekunden neue, gleiche Folien. */
  readonly svgs = computed<Svgs>(() => this.chosen().map(i => i.svg), { equal: same });
  /** Fertige GIFs samt den Folien, aus denen sie sind: gelten nur, solange die noch dieselben sind. */
  private readonly gifs = new Map<ImageFormat, { svgs: Svgs; blob: Blob }>();
  private gifRun: AbortController | null = null;

  constructor() {
    effect(() => { this.slides(); this.images.clear(); });
    // Andere Folien, Auswahl, Sprache oder anderes Format: was gerade entsteht, ist veraltet.
    effect(() => { this.svgs(); this.stopGif(); });
    inject(DestroyRef).onDestroy(() => this.stopGif());
  }

  pick(ids: readonly string[]): void { this.off.set(this.slides().map(s => s.id as string).filter(id => !ids.includes(id))); }

  async saveGif(): Promise<void> {
    const gif = await this.gif();
    if (gif && !downloadBlob(gif.blob, gif.name)) this.failed();
  }

  async shareGif(): Promise<void> {
    const gif = await this.gif();
    if (gif) await this.deliver(gif.blob, gif.name, this.translate.instant('yearReview.title'), this.canShareGif, 'yearReview.images.gif.tapAgain');
  }

  /** `null` = gescheitert (gemeldet) oder inzwischen veraltet. */
  private async gif(): Promise<{ blob: Blob; name: string } | null> {
    const format = this.format(), svgs = this.svgs(), slides = this.chosen().map(i => ({ svg: i.svg, title: i.slide.id === 'title' })),
      name = `year-${this.year()}-${format}.gif`, ready = this.gifs.get(format);
    if (ready && same(ready.svgs, svgs)) return { blob: ready.blob, name };
    this.stopGif();
    const run = this.gifRun = new AbortController(), stale = () => run.signal.aborted || this.svgs() !== svgs;
    this.gifDone.set(0);
    try {
      const blob = await this.makeGif(slides, format, run.signal, done => { if (!stale()) this.gifDone.set(done); });
      if (stale()) return null;
      this.gifs.set(format, { svgs, blob });
      return { blob, name };
    } catch {
      if (!stale()) this.failed();
      return null;
    } finally {
      if (this.gifRun === run) this.stopGif();
    }
  }

  /** Erst auf Antippen geladen; im Test ersetzbar. */
  protected async makeGif(...args: Parameters<typeof import('./slide-gif').slidesGif>): Promise<Blob> {
    return (await import('./slide-gif')).slidesGif(...args);
  }

  private stopGif(): void {
    this.gifRun?.abort();
    this.gifRun = null;
    this.gifDone.set(null);
  }

  async save(slide: Slide): Promise<void> {
    const image = await this.image(slide);
    if (image && !downloadBlob(image, this.name(slide))) this.failed();
  }

  async share(slide: Slide): Promise<void> {
    const name = this.name(slide), drawing = this.image(slide);
    // Ohne Teilen-Menü in die Zwischenablage. Noch im Antippen anstoßen, das Bild kommt nach.
    const copied = !this.canShare && await copyImage(drawing.then(b => b ?? Promise.reject(new Error('no image'))));
    const image = await drawing;
    if (copied) this.snack.info(this.translate.instant('yearReview.images.copied'));
    else if (image) await this.deliver(image, name, slide.title, this.canShare, 'yearReview.images.tapAgain');
  }

  /** Teilen-Menü des Geräts; gibt es keines oder nimmt es die Datei nicht, wird sie gespeichert und das gesagt. */
  private async deliver(file: Blob, name: string, title: string, canShare: boolean, tapAgain: string): Promise<void> {
    const result = canShare ? await shareImage(file, name, title) : 'failed';
    if (result === 'retry') this.snack.info(this.translate.instant(tapAgain));
    else if (result === 'failed') {
      if (downloadBlob(file, name)) this.snack.warn(this.translate.instant('yearReview.images.savedInstead'));
      else this.failed();
    }
  }

  private async image(slide: Slide): Promise<Blob | null> {
    const format = this.format(), slides = this.slides(), key = slide.id + format, ready = this.images.get(key);
    if (ready) return ready;
    this.busy.set(slide.id);
    try {
      const blob = await this.makePng(slide.svg(format), format);
      if (this.slides() === slides) this.images.set(key, blob);
      return blob;
    } catch {
      this.failed();
      return null;
    } finally {
      this.busy.set(null);
    }
  }

  /** Im Test ersetzbar. */
  protected makePng(svg: string, format: ImageFormat): Promise<Blob> { return slidePng(svg, format); }
  private name(slide: Slide): string { return `year-${this.year()}-${slide.id}-${this.format()}.png`; }
  private failed(): void { this.snack.warn(this.translate.instant('yearReview.images.failed')); }
}
