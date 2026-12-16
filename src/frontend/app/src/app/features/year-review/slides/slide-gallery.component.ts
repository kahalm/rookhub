import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal } from '@angular/core';
import { DomSanitizer } from '@angular/platform-browser';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { SnackbarService } from '../../../core/snackbar.service';
import { downloadBlob } from '../../../shared/download.util';
import { canShareImages, shareImage, slidePng } from './slide-export';
import { Slide } from './slides';

type ImageFormat = 'story' | 'post';

/** Je Folie ein Bild zum Teilen oder Speichern, hochkant (Story) oder quadratisch (Post). */
@Component({
  selector: 'app-slide-gallery',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatButtonToggleModule, MatIconModule, TranslatePipe],
  template: `
    <div class="head">
      <h2>{{ 'yearReview.images.title' | translate }}</h2>
      <mat-button-toggle-group [value]="format()" (change)="format.set($event.value)" [attr.aria-label]="'yearReview.images.format' | translate">
        <mat-button-toggle value="story">{{ 'yearReview.images.story' | translate }}</mat-button-toggle>
        <mat-button-toggle value="post">{{ 'yearReview.images.post' | translate }}</mat-button-toggle>
      </mat-button-toggle-group>
    </div>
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
  private readonly sanitizer = inject(DomSanitizer);
  private readonly snack = inject(SnackbarService);
  private readonly translate = inject(TranslateService);
  /** Fertige Bilder: ein zweites Antippen teilt sofort. */
  private readonly images = new Map<string, Blob>();
  readonly items = computed(() => this.slides().map(slide => ({ slide, html: this.sanitizer.bypassSecurityTrustHtml(slide.svg(this.format())) })));

  constructor() {
    effect(() => { this.slides(); this.images.clear(); });
  }

  async save(slide: Slide): Promise<void> {
    const image = await this.image(slide);
    if (image && !downloadBlob(image, this.name(slide))) this.failed();
  }

  async share(slide: Slide): Promise<void> {
    const image = await this.image(slide);
    if (!image) return;
    const result = await shareImage(image, this.name(slide), slide.title);
    if (result === 'retry') this.snack.info(this.translate.instant('yearReview.images.tapAgain'));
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
