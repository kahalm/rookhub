import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, signal } from '@angular/core';
import { DomSanitizer } from '@angular/platform-browser';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { SnackbarService } from '../../../core/snackbar.service';
import { downloadBlob } from '../../../shared/download.util';
import { ShareImageResult, canShareImages, shareImage, slidePng } from './slide-export';
import { Slide } from './slides';

type ImageFormat = 'story' | 'post';
type Svgs = readonly string[];
const same = (a: Svgs, b: Svgs) => a.length === b.length && a.every((s, i) => s === b[i]);

/** Alle Folien als GIF und je Folie ein Bild zum Teilen oder Speichern, hochkant (Story) oder quadratisch (Post). */
@Component({
  selector: 'app-slide-gallery',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatButtonToggleModule, MatIconModule, MatProgressBarModule, TranslatePipe],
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
        @if (canShareGif) {
          <button mat-flat-button type="button" class="share-gif" [disabled]="gifDone() !== null" (click)="shareGif()">
            <mat-icon>share</mat-icon>{{ 'yearReview.images.gif.share' | translate }}
          </button>
        }
        <button mat-stroked-button type="button" class="save-gif" [disabled]="gifDone() !== null" (click)="saveGif()">
          <mat-icon>download</mat-icon>{{ 'yearReview.images.gif.save' | translate }}
        </button>
      </div>
    </section>
    <div class="grid">
      @for (s of items(); track s.slide.id) {
        <figure>
          <div class="image" [innerHTML]="s.html"></div>
          <figcaption>{{ s.slide.title }}</figcaption>
          <div class="actions">
            @if (canShare) {
              <button mat-flat-button type="button" [disabled]="busy() === s.slide.id" (click)="share(s.slide)">
                <mat-icon>share</mat-icon>{{ 'yearReview.images.share' | translate }}
              </button>
            }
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
    .grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(220px, 100%), 1fr)); gap: 24px 16px; }
    @media (max-width: 599.98px) { .grid { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 20px 12px; } }
    figure { margin: 0; min-width: 0; display: flex; flex-direction: column; gap: 8px; }
    .image { border-radius: 8px; overflow: hidden; background: black; }
    .image ::ng-deep svg { display: block; width: 100%; height: auto; }
    figcaption { font-weight: 500; flex: 1; overflow-wrap: anywhere; }
    .actions { display: flex; flex-wrap: wrap; gap: 8px; }
  `],
})
export class SlideGalleryComponent {
  readonly slides = input.required<readonly Slide[]>();
  readonly year = input.required<number>();

  readonly format = signal<ImageFormat>('story');
  readonly busy = signal<string | null>(null);
  readonly canShare = canShareImages();
  readonly canShareGif = canShareImages(navigator, 'image/gif');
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
  /** Was ins GIF kommt. Nach Inhalt verglichen: solange die Seite auf Wertungen wartet, kommen alle paar Sekunden neue, gleiche Folien. */
  readonly svgs = computed<Svgs>(() => this.items().map(i => i.svg), { equal: same });
  /** Fertige GIFs samt den Folien, aus denen sie sind: gelten nur, solange die noch dieselben sind. */
  private readonly gifs = new Map<ImageFormat, { svgs: Svgs; blob: Blob }>();
  private gifRun: AbortController | null = null;

  constructor() {
    effect(() => { this.slides(); this.images.clear(); });
    // Andere Folien, Sprache oder anderes Format: was gerade entsteht, ist veraltet.
    effect(() => { this.svgs(); this.stopGif(); });
    inject(DestroyRef).onDestroy(() => this.stopGif());
  }

  async saveGif(): Promise<void> {
    const gif = await this.gif();
    if (gif && !downloadBlob(gif.blob, gif.name)) this.failed();
  }

  async shareGif(): Promise<void> {
    const gif = await this.gif();
    if (!gif) return;
    const title = this.translate.instant('yearReview.title');
    this.shared(await shareImage(gif.blob, gif.name, title), 'yearReview.images.gif.tapAgain');
  }

  /** `null` = gescheitert (gemeldet) oder inzwischen veraltet. */
  private async gif(): Promise<{ blob: Blob; name: string } | null> {
    const format = this.format(), svgs = this.svgs(), name = `year-${this.year()}-${format}.gif`, ready = this.gifs.get(format);
    if (ready && same(ready.svgs, svgs)) return { blob: ready.blob, name };
    this.stopGif();
    const run = this.gifRun = new AbortController(), stale = () => run.signal.aborted || this.svgs() !== svgs;
    this.gifDone.set(0);
    try {
      const blob = await this.makeGif(svgs, format, run.signal, done => { if (!stale()) this.gifDone.set(done); });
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
    const image = await this.image(slide);
    if (!image) return;
    this.shared(await shareImage(image, this.name(slide), slide.title), 'yearReview.images.tapAgain');
  }

  private shared(result: ShareImageResult, tapAgain: string): void {
    if (result === 'retry') this.snack.info(this.translate.instant(tapAgain));
    else if (result === 'failed') this.failed();
  }

  private async image(slide: Slide): Promise<Blob | null> {
    const format = this.format(), key = slide.id + format, ready = this.images.get(key);
    if (ready) return ready;
    this.busy.set(slide.id);
    try {
      const blob = await slidePng(slide.svg(format), format);
      this.images.set(key, blob);
      return blob;
    } catch {
      this.failed();
      return null;
    } finally {
      this.busy.set(null);
    }
  }

  private name(slide: Slide): string { return `year-${this.year()}-${slide.id}-${this.format()}.png`; }
  private failed(): void { this.snack.warn(this.translate.instant('yearReview.images.failed')); }
}
