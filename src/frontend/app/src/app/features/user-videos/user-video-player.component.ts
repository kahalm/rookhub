import {
  ChangeDetectionStrategy, Component, DestroyRef, ElementRef, computed, effect, inject, input, output, signal, untracked, viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { Subscription, forkJoin } from 'rxjs';
import { apiErrorText } from '../../core/api-error';
import { SnackbarService } from '../../core/snackbar.service';
import { LoadErrorComponent } from '../../shared/load-error/load-error.component';
import { LoadingSpinnerComponent } from '../../shared/loading-spinner/loading-spinner.component';
import { UserVideoDetail, UserVideoProgress, UserVideoProgressInput, UserVideosService } from './user-videos.service';
import { formatDuration, isNotConfigured, resumePosition, transcriptParagraphs } from './user-videos.util';

/** Abstand der Takt-Meldungen des Abspielstands während der Wiedergabe. */
export const PROGRESS_SAVE_INTERVAL_MS = 10_000;

/**
 * Ein gesichertes Kurs-Video abspielen (Video-Archiv): `<video>` mit der Untertitel-Hauptspur als `<track>`, daneben
 * (breit) bzw. darunter (schmal) die Sprungmarken und das aufklappbare Transkript. Wiederverwendet auf „Meine Videos“
 * und im Panel „Videos zu diesem Kurs/Repertoire“. Lädt das Video selbst (`videoId`), samt Ausweis für `src`.
 * Kein Autoplay: abgespielt wird erst auf Klick (E-Ink und Datenvolumen).
 * Abspielstand (1.187.0): gemeldet alle 10 s während der Wiedergabe, bei Pause, Ende, Videowechsel und beim Verlassen der
 * Seite (pagehide/Tab im Hintergrund per keepalive). Beim Öffnen geht es an der gemerkten Stelle weiter (3 s davor), mit
 * Hinweis „Weiter ab 12:34“ und „Von vorne“; gesehene Videos starten von vorne, Häkchen + „Als ungesehen markieren“.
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
          @if (resumeFrom() !== null || progress()?.watched) {
            <div class="uv-progress-row">
              @if (resumeFrom() !== null) {
                <span class="uv-resume">
                  <mat-icon aria-hidden="true">history</mat-icon>{{ 'userVideos.progress.resumeAt' | translate:{ time: clock(resumeFrom() ?? 0) } }}
                </span>
                <button mat-button type="button" class="uv-from-start" (click)="fromStart()">
                  <mat-icon>replay</mat-icon>{{ 'userVideos.progress.fromStart' | translate }}
                </button>
              }
              @if (progress()?.watched) {
                <span class="uv-watched"><mat-icon aria-hidden="true">check_circle</mat-icon>{{ 'userVideos.progress.watched' | translate }}</span>
                <button mat-button type="button" class="uv-unwatch" (click)="markUnwatched()" [disabled]="clearing()">
                  {{ 'userVideos.progress.markUnwatched' | translate }}
                </button>
              }
            </div>
          }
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
    .uv-progress-row { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 12px; margin-top: 6px; font-size: .9rem; }
    .uv-resume, .uv-watched { display: inline-flex; align-items: center; gap: 4px; color: var(--mat-sys-on-surface-variant); }
    .uv-watched { color: var(--rh-success); font-weight: 600; }
    .uv-resume mat-icon, .uv-watched mat-icon { font-size: 18px; width: 18px; height: 18px; }
    .uv-from-start, .uv-unwatch { min-height: 44px; }
    .uv-side { display: flex; flex-direction: column; gap: 10px; min-width: 0; }
    .uv-side-title { margin: 0 0 4px; font-size: 1rem; }
    .uv-marker-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
    .uv-marker {
      display: flex; gap: 10px; align-items: baseline; width: 100%; min-height: 44px; padding: 12px 8px; text-align: start;
      border: 0; border-radius: 6px; background: none; color: inherit; font: inherit; line-height: 20px; cursor: pointer;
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
  private readonly snackbar = inject(SnackbarService);
  private readonly translate = inject(TranslateService);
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
  /** Gemerkter Stand des Kontos (null = nie angefangen bzw. als ungesehen markiert). */
  readonly progress = signal<UserVideoProgress | null>(null);
  /** Stelle, an der beim Öffnen weitergespielt wurde (Hinweis „Weiter ab …“), sonst null. */
  readonly resumeFrom = signal<number | null>(null);
  readonly clearing = signal(false);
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
  /** Zuletzt gemeldete Stelle + Zeitpunkt (Takt und Doppel-Meldungen vermeiden). */
  private lastSent: { id: number; pos: number; at: number } | null = null;

  constructor() {
    effect(() => {
      this.videoId();
      untracked(() => this.load());
    });
    effect(onCleanup => {
      const el = this.video()?.nativeElement;
      if (!el) return;
      const onTime = () => {
        this.currentTime.set(el.currentTime);
        if (!el.paused && Date.now() - (this.lastSent?.at ?? 0) >= PROGRESS_SAVE_INTERVAL_MS) this.saveProgress();
      };
      const onMeta = () => this.applyResume(el);
      const onPause = () => { if (!el.ended) this.saveProgress(); };
      const onEnded = () => { this.resumeFrom.set(null); this.saveProgress({ ended: true }); };
      el.addEventListener('timeupdate', onTime);
      el.addEventListener('loadedmetadata', onMeta);
      el.addEventListener('pause', onPause);
      el.addEventListener('ended', onEnded);
      if (el.readyState >= 1) onMeta();
      onCleanup(() => {
        el.removeEventListener('timeupdate', onTime);
        el.removeEventListener('loadedmetadata', onMeta);
        el.removeEventListener('pause', onPause);
        el.removeEventListener('ended', onEnded);
      });
    });
    // Seite verlassen bzw. Tab im Hintergrund: der HttpClient-Weg läuft dann nicht sicher zu Ende → keepalive.
    const onHide = () => this.saveProgress({ leaving: true });
    const onVisibility = () => { if (document.visibilityState === 'hidden') onHide(); };
    window.addEventListener('pagehide', onHide);
    document.addEventListener('visibilitychange', onVisibility);
    inject(DestroyRef).onDestroy(() => {
      window.removeEventListener('pagehide', onHide);
      document.removeEventListener('visibilitychange', onVisibility);
      this.saveProgress();
      this.sub?.unsubscribe();
      this.video()?.nativeElement.pause();
    });
  }

  load(): void {
    this.saveProgress();   // Videowechsel: Stand des bisherigen sichern
    this.sub?.unsubscribe();
    this.progress.set(null);
    this.resumeFrom.set(null);
    this.lastSent = null;
    this.loading.set(true);
    this.error.set(null);
    this.videoFailed.set(false);
    this.transcriptOpen.set(false);
    this.currentTime.set(0);
    this.sub = forkJoin({ detail: this.svc.get(this.videoId()), token: this.svc.accessToken() }).subscribe({
      next: ({ detail, token }) => {
        this.detail.set(detail);
        this.progress.set(detail.video.progress ?? null);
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

  /** Beim Laden der Metadaten an der gemerkten Stelle weiter (einmal je Video). */
  private applyResume(el: HTMLVideoElement): void {
    const d = this.detail();
    if (!d || this.lastSent?.id === d.video.id) return;
    const at = resumePosition(this.progress(), Number.isFinite(el.duration) ? el.duration : d.video.durationSec);
    // Ohne Abspielen nichts melden: die Ausgangsstelle gilt als schon gemeldet (sonst rutschte der Stand je Öffnen 3 s zurück).
    this.lastSent = { id: d.video.id, pos: at ?? 0, at: 0 };
    if (at == null) return;
    el.currentTime = at;
    this.currentTime.set(at);
    this.resumeFrom.set(at);
  }

  /** „Von vorne“: an den Anfang, Hinweis weg. */
  fromStart(): void {
    const el = this.video()?.nativeElement;
    if (el) el.currentTime = 0;
    this.currentTime.set(0);
    this.resumeFrom.set(null);
  }

  /** „Als ungesehen markieren“: Stand und Häkchen weg (Nutzeraktion → Fehler sichtbar). */
  markUnwatched(): void {
    const d = this.detail();
    if (!d || this.clearing()) return;
    this.clearing.set(true);
    this.svc.clearProgress(d.video.id).subscribe({
      next: () => {
        this.clearing.set(false);
        this.progress.set(null);
        const el = this.video()?.nativeElement;
        this.lastSent = { id: d.video.id, pos: el?.currentTime ?? 0, at: Date.now() };
      },
      error: err => {
        this.clearing.set(false);
        this.snackbar.warn(apiErrorText(err, this.translate, 'userVideos.progress.unmarkFailed'));
      },
    });
  }

  /**
   * Stand melden — nur wenn sich etwas getan hat (≥ 1 s seit der letzten Meldung oder Ende). Ein bloß geöffnetes, nie
   * gestartetes Video legt keinen Stand an. Hintergrund-Meldung: Fehler still, der nächste Takt meldet erneut.
   */
  saveProgress(opts: { ended?: boolean; leaving?: boolean } = {}): void {
    const d = this.detail();
    const el = this.video()?.nativeElement;
    if (!d || !el || this.lastSent?.id !== d.video.id) return;   // Metadaten noch nicht da: nichts Neues zu melden
    const pos = el.currentTime;
    if (!Number.isFinite(pos)) return;
    const ended = opts.ended === true;
    if (!ended && Math.abs(pos - this.lastSent.pos) < 1) return;
    if (!ended && pos < 1 && !this.progress()) return;
    const body: UserVideoProgressInput = { positionSec: pos, durationSec: Number.isFinite(el.duration) ? el.duration : null, ended };
    this.lastSent = { id: d.video.id, pos, at: Date.now() };
    const token = this.token();
    if (opts.leaving && token) {
      this.svc.sendProgressOnLeave(d.video.id, token, body);
      return;
    }
    this.svc.saveProgress(d.video.id, body).subscribe({
      next: p => { if (this.detail()?.video.id === d.video.id) this.progress.set(p); },
      error: () => { /* still: Hintergrund-Meldung, der nächste Takt versucht es erneut */ },
    });
  }

  onVideoError(): void {
    if (!this.src()) return;
    this.videoFailed.set(true);
    this.svc.forgetToken();
  }

  clock(sec: number): string { return formatDuration(sec) || '0:00'; }
}
