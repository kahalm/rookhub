import {
  ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, effect, inject, input, output, signal, untracked, viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { Subscription, forkJoin } from 'rxjs';
import { LoadErrorComponent } from '../../shared/load-error/load-error.component';
import { LoadingSpinnerComponent } from '../../shared/loading-spinner/loading-spinner.component';
import { UserVideoDetail, UserVideosService } from './user-videos.service';
import { formatDuration, isNotConfigured, transcriptParagraphs } from './user-videos.util';

/**
 * Ein gesichertes Kurs-Video abspielen (Video-Archiv): `<video>` mit der Untertitel-Hauptspur als `<track>`, daneben
 * (breit) bzw. darunter (schmal) die Sprungmarken und das aufklappbare Transkript. Wiederverwendet auf „Meine Videos“
 * und im Panel „Videos zu diesem Kurs/Repertoire“. Lädt das Video selbst (`videoId`), samt Ausweis für `src`.
 * Kein Autoplay: abgespielt wird erst auf Klick (E-Ink und Datenvolumen).
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-user-video-player',
  standalone: true,
  imports: [MatButtonModule, MatIconModule, TranslatePipe, LoadErrorComponent, LoadingSpinnerComponent],
  template: `
    @if (loading()) {
      <app-loading-spinner />
    } @else if (error() !== null) {
      <app-load-error [error]="error()" [messageKey]="errorKey()" (retry)="load()" />
    } @else if (detail(); as d) {
      <div class="uv-player" [class.has-side]="hasSide()">
        <div class="uv-video-wrap">
          <video #v class="uv-video" controls playsinline preload="metadata" [attr.src]="src() || null" (error)="onVideoError()"
                 [attr.aria-label]="title()">
            @if (trackSrc(); as t) {
              <track kind="subtitles" [src]="t" [attr.srclang]="d.video.subtitleLangs[0]"
                     [attr.label]="d.video.subtitleLangs[0]" default />
            }
          </video>
          @if (videoFailed()) {
            <p class="uv-error" role="alert">{{ 'userVideos.player.failed' | translate }}</p>
          }
        </div>
        @if (hasSide()) {
          <div class="uv-side">
            @if (d.markers.length > 0) {
              <section class="uv-markers" [attr.aria-label]="'userVideos.player.markers' | translate">
                <h3 class="uv-side-title">{{ 'userVideos.player.markers' | translate }}</h3>
                <ol class="uv-marker-list">
                  @for (m of d.markers; track m.id) {
                    <li>
                      <button type="button" class="uv-marker" [class.current]="currentMarker() === m.id" (click)="m.startSec != null && seek(m.startSec)" [disabled]="m.startSec == null"
                              [attr.aria-current]="currentMarker() === m.id ? 'true' : null">
                        <span class="uv-time">{{ m.startSec != null ? clock(m.startSec) : '–' }}</span><span class="uv-marker-title">{{ m.title }}</span>
                      </button>
                    </li>
                  }
                </ol>
              </section>
            }
            @if (paragraphs().length > 0) {
              <button mat-stroked-button type="button" class="uv-transcript-toggle" (click)="transcriptOpen.set(!transcriptOpen())"
                      [attr.aria-expanded]="transcriptOpen()" [attr.aria-controls]="transcriptId">
                <mat-icon>{{ transcriptOpen() ? 'expand_less' : 'subject' }}</mat-icon>
                {{ (transcriptOpen() ? 'userVideos.player.hideTranscript' : 'userVideos.player.showTranscript') | translate }}
              </button>
              @if (transcriptOpen()) {
                <section class="uv-transcript" [id]="transcriptId" tabindex="0"
                         [attr.aria-label]="'userVideos.player.transcript' | translate">
                  @for (p of paragraphs(); track $index) { <p>{{ p }}</p> }
                </section>
              }
            }
          </div>
        }
      </div>
    }
  `,
  styles: [`
    :host { display: block; container-type: inline-size; }
    .uv-player { display: flex; flex-direction: column; gap: 12px; }
    @container (min-width: 760px) {
      .uv-player.has-side { display: grid; grid-template-columns: minmax(0, 2fr) minmax(220px, 1fr); align-items: start; }
      .uv-player.has-side .uv-side { max-height: min(70vh, 640px); overflow-y: auto; }
    }
    .uv-video { display: block; width: 100%; max-height: 75vh; background: black; border-radius: 6px; }
    .uv-error { color: var(--rh-error); margin: 6px 0 0; }
    .uv-side { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
    .uv-side-title { margin: 0 0 4px; font-size: 1rem; }
    .uv-marker-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
    .uv-marker {
      display: flex; gap: 10px; align-items: baseline; width: 100%; min-height: 44px; padding: 8px; text-align: start;
      border: 0; border-radius: 6px; background: none; color: inherit; font: inherit; cursor: pointer;
    }
    .uv-marker:hover { background: var(--rh-tile-hover, color-mix(in srgb, currentcolor 6%, transparent)); }
    .uv-marker:focus-visible { outline: 2px solid var(--mat-sys-primary); outline-offset: -2px; }
    .uv-marker.current { font-weight: 600; background: color-mix(in srgb, var(--mat-sys-primary) 12%, transparent); }
    .uv-time { flex: none; font-variant-numeric: tabular-nums; color: var(--mat-sys-on-surface-variant); min-width: 3.5em; }
    .uv-marker-title { min-width: 0; overflow-wrap: anywhere; }
    .uv-transcript-toggle { align-self: flex-start; min-height: 44px; }
    .uv-transcript { max-height: 50vh; overflow-y: auto; line-height: 1.5; padding-inline-end: 4px; }
    .uv-transcript p { margin: 0 0 .75em; }
    .uv-transcript:focus-visible { outline: 2px solid var(--mat-sys-primary); outline-offset: 2px; }
  `],
})
export class UserVideoPlayerComponent {
  private readonly svc = inject(UserVideosService);
  private static seq = 0;

  readonly videoId = input.required<number>();
  /** Der Server kennt das Video nicht (mehr) — z. B. damit die Seite die Liste neu lädt. */
  readonly notFound = output<void>();

  readonly loading = signal(true);
  readonly error = signal<unknown>(null);
  readonly errorKey = signal('common.loadFailed');
  readonly detail = signal<UserVideoDetail | null>(null);
  readonly token = signal<string | null>(null);
  readonly videoFailed = signal(false);
  readonly transcriptOpen = signal(false);
  readonly currentTime = signal(0);
  readonly transcriptId = `uv-transcript-${++UserVideoPlayerComponent.seq}`;

  readonly paragraphs = computed(() => transcriptParagraphs(this.detail()?.transcript));
  readonly hasSide = computed(() => (this.detail()?.markers.length ?? 0) > 0 || this.paragraphs().length > 0);
  readonly title = computed(() => {
    const v = this.detail()?.video;
    return v ? (v.lessonTitle || v.title || '') : '';
  });
  readonly src = computed(() => {
    const d = this.detail(), t = this.token();
    return d && t ? this.svc.videoUrl(d.video.id, t) : '';
  });
  readonly trackSrc = computed(() => {
    const d = this.detail(), t = this.token();
    return d && t && d.video.subtitleLangs?.length ? this.svc.subtitlesUrl(d.video.id, t) : null;
  });
  /** Sprungmarke, in der die Wiedergabe gerade steht. */
  readonly currentMarker = computed(() => {
    const ms = this.detail()?.markers ?? [];
    const t = this.currentTime();
    let cur: number | null = null;
    for (const m of ms) if (m.startSec != null && m.startSec <= t + 0.25 && (m.endSec == null || t < m.endSec)) cur = m.id;
    return cur;
  });

  private readonly video = viewChild<ElementRef<HTMLVideoElement>>('v');
  private sub: Subscription | null = null;

  constructor() {
    effect(() => {
      this.videoId();
      untracked(() => this.load());
    });
    effect(onCleanup => {
      const el = this.video()?.nativeElement;
      if (!el) return;
      const onTime = () => this.currentTime.set(el.currentTime);
      el.addEventListener('timeupdate', onTime);
      onCleanup(() => el.removeEventListener('timeupdate', onTime));
    });
    inject(DestroyRef).onDestroy(() => { this.sub?.unsubscribe(); this.video()?.nativeElement.pause(); });
  }

  load(): void {
    this.sub?.unsubscribe();
    this.loading.set(true);
    this.error.set(null);
    this.videoFailed.set(false);
    this.transcriptOpen.set(false);
    this.currentTime.set(0);
    this.sub = forkJoin({ detail: this.svc.get(this.videoId()), token: this.svc.accessToken() }).subscribe({
      next: ({ detail, token }) => {
        this.detail.set(detail);
        this.token.set(token);
        this.loading.set(false);
      },
      error: err => {
        const status = (err as { status?: number } | null)?.status;
        this.errorKey.set(isNotConfigured(err) ? 'userVideos.notConfigured' : status === 404 ? 'userVideos.notFound' : 'common.loadFailed');
        this.error.set(err ?? true);
        this.detail.set(null);
        this.loading.set(false);
        if (status === 404) this.notFound.emit();
      },
    });
  }

  /** Zur Sprungmarke und abspielen (der Klick ist die Nutzergeste). */
  seek(sec: number): void {
    const el = this.video()?.nativeElement;
    if (!el) return;
    el.currentTime = sec;
    this.currentTime.set(sec);
    void el.play()?.catch?.(() => { /* Browser blockt Abspielen: der Nutzer drückt dann selbst ▶ */ });
  }

  onVideoError(): void {
    if (!this.src()) return;
    this.videoFailed.set(true);
    this.svc.forgetToken();
  }

  clock(sec: number): string { return formatDuration(sec) || '0:00'; }
}
