import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { DatePipe } from '@angular/common';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { GoldIconComponent } from '../../shared/gold-icon/gold-icon.component';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { combineLatest, filter, map, switchMap } from 'rxjs';
import { apiErrorText } from '../../core/api-error';
import { SnackbarService } from '../../core/snackbar.service';
import { ConfirmService } from '../../shared/confirm-dialog/confirm-dialog.component';
import { HelpHintComponent } from '../../shared/help-hint/help-hint.component';
import { IconLabelDirective } from '../../shared/icon-label/icon-label.directive';
import { LoadErrorComponent } from '../../shared/load-error/load-error.component';
import { LoadingSpinnerComponent } from '../../shared/loading-spinner/loading-spinner.component';
import { UserVideoDownloadMenuComponent } from './user-video-download-menu.component';
import { UserVideoDownloadService } from './user-video-download.service';
import { UserVideoPlayerComponent } from './user-video-player.component';
import { UserVideoListItem, UserVideosService } from './user-videos.service';
import {
  applyProgressChange, chapterHeading, formatBytes, formatDuration, groupVideos, isNotConfigured, lessonTitle, progressPercent,
} from './user-videos.util';

/**
 * `/my-videos` „Meine Videos“ (Video-Archiv): eigene, mit RepCheck gesicherte Kurs-Videos und die aus geteilten Kursen
 * („Geteilt“ in der Metazeile, nur ansehen), gruppiert nach Quelle → Kurs → Kapitel. Eine Zeile ist ein Link auf `/my-videos?v=<id>` (`/my-videos/:id` leitet dorthin), der den Player oben auf der Seite öffnet — so trägt
 * ein Deep-Link und Mittelklick öffnet in neuem Tab. Löschen per Rückfrage. Kein MenuRegistry-Eintrag: das Menü zeigt
 * den Punkt nur, wenn es Videos gibt (Navbar, `summary`).
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-user-videos-page',
  standalone: true,
  imports: [GoldIconComponent, DatePipe, RouterLink, MatButtonModule, MatCardModule, MatIconModule, TranslatePipe, HelpHintComponent, IconLabelDirective,
    LoadErrorComponent, LoadingSpinnerComponent, UserVideoPlayerComponent, UserVideoDownloadMenuComponent],
  template: `
    <div class="page">
      <div class="header">
        <h1>{{ 'userVideos.title' | translate }}<span class="rh-nowrap">&nbsp;<app-help-hint [text]="'userVideos.intro' | translate" /></span></h1>
      </div>

      @if (missing()) {
        <p class="missing" role="alert"><mat-icon aria-hidden="true">error_outline</mat-icon>{{ 'userVideos.notFound' | translate }}</p>
      }
      @if (loading()) {
        <app-loading-spinner />
      } @else if (error() !== null) {
        <app-load-error [error]="error()" [messageKey]="notConfigured() ? 'userVideos.notConfigured' : 'common.loadFailed'"
                        (retry)="load()" />
      } @else if (videos().length === 0) {
        <div class="empty-state">
          <app-gold-icon name="video-lesson" />
          <p>{{ 'userVideos.empty' | translate }}</p>
          <p class="empty-hint">{{ 'userVideos.emptyHint' | translate }}</p>
        </div>
      } @else {
        <p class="summary rh-dots">
          @if (own().length > 0) {
            <span>{{ (own().length === 1 ? 'userVideos.summaryOne' : 'userVideos.summary') | translate:{ count: own().length, size: bytes(totalBytes()) } }}</span>
          }
          @if (sharedCount() > 0) { <span class="summary-shared">{{ 'userVideos.summaryShared' | translate:{ count: sharedCount() } }}</span> }
        </p>

        @if (selectedId(); as id) {
          <mat-card class="player-card" #playerCard>
            <mat-card-content>
              <div class="player-head">
                <h2 class="player-title">{{ selectedTitle() }}</h2>
                <a mat-icon-button routerLink="/my-videos" class="player-close" [appIconLabel]="'userVideos.closePlayer' | translate">
                  <mat-icon>close</mat-icon>
                </a>
              </div>
              <app-user-video-player [videoId]="id" (notFound)="onMissing(id)" />
            </mat-card-content>
          </mat-card>
        }

        @for (s of groups(); track s.source) {
          <section class="source">
            <h2 class="source-title">{{ s.name }}</h2>
            @for (c of s.courses; track c.key) {
              <mat-card class="course">
                <mat-card-content>
                  <div class="course-head">
                    <h3 class="course-title">{{ c.courseTitle || ('userVideos.noCourse' | translate) }}</h3>
                    @if (hasOwn(c)) {
                      <button mat-button type="button" class="course-download-all" (click)="downloadAll(c)">
                        <mat-icon>download</mat-icon>{{ 'userVideos.download.all' | translate }}
                      </button>
                    }
                  </div>
                  @for (ch of c.chapters; track ch.key) {
                    @if (c.chapters.length > 1 || ch.key !== '') {
                      <h4 class="chapter-title">{{ chapterHeading(ch) || ('userVideos.noChapter' | translate) }}</h4>
                    }
                    <ul class="lessons">
                      @for (v of ch.videos; track v.id) {
                        <li class="lesson rh-tile" [class.selected]="selectedId() === v.id">
                          <a class="lesson-link rh-tile-target" routerLink="/my-videos" [queryParams]="{ v: v.id }"
                             [attr.aria-current]="selectedId() === v.id ? 'true' : null">
                            @if (v.progress?.watched) {
                              <mat-icon class="lesson-icon watched" aria-hidden="true">check_circle</mat-icon>
                            } @else {
                              <mat-icon class="lesson-icon" aria-hidden="true">{{ selectedId() === v.id ? 'play_circle' : 'smart_display' }}</mat-icon>
                            }
                            <span class="lesson-text">
                              <span class="lesson-name">{{ label(v) }}</span>
                              <span class="lesson-meta rh-dots">
                                @if (duration(v.durationSec); as d) { <span>{{ d }}</span> }
                                @if (bytes(v.sizeBytes); as b) { <span>{{ b }}</span> }
                                @if (v.height) { <span>{{ v.height }}p</span> }
                                @if (v.subtitleLangs.length) { <span>{{ 'userVideos.subtitles' | translate }}</span> }
                                @if (v.createdAt) { <span>{{ v.createdAt | date:'mediumDate' }}</span> }
                                @if (v.shared) {
                                  <span class="lesson-shared"><mat-icon aria-hidden="true">group</mat-icon>{{ 'userVideos.shared' | translate }}</span>
                                }
                                @if (v.progress?.watched) { <span class="lesson-watched">{{ 'userVideos.progress.watched' | translate }}</span> }
                              </span>
                              @if (percent(v); as pct) {
                                <span class="lesson-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" [attr.aria-valuenow]="pct"
                                      [attr.aria-label]="'userVideos.progress.percent' | translate:{ pct: pct }">
                                  <span class="lesson-bar-fill" [style.width.%]="pct"></span>
                                </span>
                              }
                            </span>
                          </a>
                          @if (!v.shared) {
                            <app-user-video-download-menu [video]="v" [label]="label(v)" />
                            <button mat-icon-button type="button" class="lesson-delete" (click)="remove(v)" [disabled]="deleting() === v.id"
                                    [appIconLabel]="'userVideos.deleteLabel' | translate:{ title: label(v) }">
                              <mat-icon>delete</mat-icon>
                            </button>
                          }
                        </li>
                      }
                    </ul>
                  }
                </mat-card-content>
              </mat-card>
            }
          </section>
        }
      }
    </div>
  `,
  styles: [`
    .page { padding: 1rem; max-width: min(var(--page-max-width, 1200px), 96vw); margin: 0 auto; }
    .header { display: flex; justify-content: space-between; align-items: center; gap: 12px; }
    .header h1 { margin: 0; }
    .summary { margin: 4px 0 16px; color: var(--mat-sys-on-surface-variant); }
    .empty-state { text-align: center; padding: 2rem 1rem; color: color-mix(in srgb, var(--rh-ink) 60%, transparent); }
    .empty-state p { margin: 0 0 .5rem; }
    .empty-state .empty-hint { font-size: .9em; max-width: 60ch; margin-inline: auto; text-wrap: balance; }
    .missing { display: flex; align-items: center; gap: 8px; margin: 4px 0 1rem; color: var(--rh-error, var(--mat-sys-error)); }
    .missing mat-icon { flex: none; }
    .player-card { margin-bottom: 1.5rem; scroll-margin-top: 72px; }
    .player-head { display: flex; align-items: flex-start; gap: 8px; margin-bottom: 8px; }
    .player-title { flex: 1 1 auto; align-self: center; min-width: 0; margin: 0; font-size: 1.125rem; overflow-wrap: anywhere; }
    .player-close { flex: none; }
    .source { margin-bottom: 1.5rem; }
    .source-title { margin: 0 0 8px; }
    .course { margin-bottom: 12px; }
    .course-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; margin: 0 0 4px; }
    .course-title { margin: 0; font-size: 1.05rem; overflow-wrap: anywhere; min-width: 0; }
    .course-download-all { flex: none; }
    .chapter-title { margin: 12px 0 2px; font-size: .9rem; font-weight: 600; color: var(--mat-sys-on-surface-variant); }
    .lessons { list-style: none; margin: 0; padding: 0; }
    .lesson { display: flex; align-items: center; gap: 4px; border-radius: 8px; }
    .lesson.selected { background: color-mix(in srgb, var(--mat-sys-primary) 10%, transparent); }
    .lesson-link {
      flex: 1 1 auto; min-width: 0; display: flex; align-items: center; gap: 10px; min-height: 48px; padding: 6px 8px;
      color: inherit; text-decoration: none;
    }
    .lesson-icon { flex: none; color: var(--mat-sys-primary); }
    .lesson-text { display: flex; flex-direction: column; min-width: 0; }
    .lesson-name { overflow-wrap: anywhere; }
    .lesson-meta { font-size: .8rem; color: var(--mat-sys-on-surface-variant); font-variant-numeric: tabular-nums; }
    .lesson-delete { flex: none; }
    .lesson-icon.watched { color: var(--rh-success); }
    .lesson-watched { color: var(--rh-success); font-weight: 600; }
    .lesson-shared mat-icon { font-size: 14px; width: 14px; height: 14px; margin-inline-end: 4px; vertical-align: -2px; }
    .lesson-bar {
      display: block; height: 4px; margin-top: 4px; max-width: 280px; border-radius: 2px; overflow: hidden;
      background: color-mix(in srgb, currentcolor 14%, transparent); outline: 1px solid color-mix(in srgb, currentcolor 22%, transparent);
    }
    .lesson-bar-fill { display: block; height: 100%; background: var(--mat-sys-primary); }
  `],
})
export class UserVideosPageComponent {
  private readonly svc = inject(UserVideosService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly confirm = inject(ConfirmService);
  private readonly snackbar = inject(SnackbarService);
  private readonly translate = inject(TranslateService);
  private readonly downloads = inject(UserVideoDownloadService);

  readonly loading = signal(true);
  readonly error = signal<unknown>(null);
  readonly notConfigured = computed(() => isNotConfigured(this.error()));
  readonly videos = signal<UserVideoListItem[]>([]);
  readonly deleting = signal<number | null>(null);
  /** Der Link zeigte auf ein Video, das es nicht (mehr) gibt — bis ein anderes gewählt wird. */
  readonly missing = signal(false);
  /** Hat ein toter Link die Liste schon einmal aufgefrischt? Mehr als ein Mal je Seitenaufruf bringt nichts. */
  private refreshed = false;
  readonly groups = computed(() => groupVideos(this.videos()));
  readonly own = computed(() => this.videos().filter(v => !v.shared));
  readonly sharedCount = computed(() => this.videos().length - this.own().length);
  readonly totalBytes = computed(() => this.own().reduce((n, v) => n + (v.sizeBytes ?? 0), 0));

  /** Gewähltes Video aus `/my-videos/:id` oder `?v=`. */
  readonly selectedId = toSignal(combineLatest([this.route.paramMap, this.route.queryParamMap]).pipe(
    map(([p, q]) => {
      const n = Number(p.get('id') ?? q.get('v'));
      return Number.isInteger(n) && n > 0 ? n : null;
    }),
  ), { initialValue: null });
  readonly selectedTitle = computed(() => {
    const id = this.selectedId();
    const v = this.videos().find(x => x.id === id);
    return v ? this.label(v) : '';
  });

  private readonly playerCard = viewChild('playerCard', { read: ElementRef });

  readonly chapterHeading = chapterHeading;

  constructor() {
    this.load();
    // Stand aus dem Player live nachziehen: Häkchen und Balken in der Liste.
    this.svc.progressChanged$.pipe(takeUntilDestroyed())
      .subscribe(c => this.videos.update(list => applyProgressChange(list, c)));
    // Neu gewähltes Video ins Bild holen (der Player steht über der Liste).
    effect(() => {
      const el = this.playerCard()?.nativeElement as HTMLElement | undefined;
      if (!this.selectedId() || !el) return;
      untracked(() => this.missing.set(false));
      untracked(() => el.scrollIntoView?.({ block: 'start', behavior: 'smooth' }));
    });
  }

  load(): void {
    this.loading.set(true);
    this.error.set(null);
    this.svc.list().subscribe({
      next: list => {
        this.videos.set(list ?? []);
        this.loading.set(false);
        // Ohne Videos gibt es keinen Player, der das gewählte vermissen könnte.
        const id = this.selectedId();
        if (id && !list?.length) this.onMissing(id);
      },
      error: err => { this.error.set(err ?? true); this.loading.set(false); },
    });
  }

  /**
   * Das Video gibt es nicht (mehr): sagen, die Auswahl aus der Adresse nehmen (damit Player und Abruf wegfallen) und die Liste
   * höchstens einmal auffrischen — nur, wenn sie das Video noch führt.
   */
  onMissing(id: number): void {
    this.missing.set(true);
    void this.router.navigate(['/my-videos'], { queryParams: { v: null }, queryParamsHandling: 'merge', replaceUrl: true });
    if (this.refreshed || !this.videos().some(v => v.id === id)) return;
    this.refreshed = true;
    this.svc.list().subscribe({
      next: list => this.videos.set(list ?? []),
      error: () => { /* still: die geladene Liste bleibt stehen */ },
    });
  }

  label(v: UserVideoListItem): string {
    return lessonTitle(v)
      ?? (v.lessonNo != null ? this.translate.instant('userVideos.lesson', { no: v.lessonNo }) : this.translate.instant('userVideos.untitled'));
  }

  duration(sec: number | null): string { return formatDuration(sec); }

  percent(v: UserVideoListItem): number | null { return progressPercent(v.progress, v.durationSec); }

  hasOwn(c: { chapters: readonly { videos: readonly UserVideoListItem[] }[] }): boolean {
    return c.chapters.some(ch => ch.videos.some(v => !v.shared));
  }

  /** Die eigenen Videos eines Kurses nacheinander herunterladen (in Listen-Reihenfolge). */
  downloadAll(c: { chapters: readonly { videos: readonly UserVideoListItem[] }[] }): void {
    this.downloads.downloadAll(c.chapters.flatMap(ch => ch.videos).filter(v => !v.shared));
  }

  bytes(n: number | null): string { return formatBytes(n, this.translate.getCurrentLang?.() || null); }

  remove(v: UserVideoListItem): void {
    this.confirm.ask('userVideos.deleteConfirm', { title: this.label(v) }).pipe(
      filter(ok => ok),
      switchMap(() => { this.deleting.set(v.id); return this.svc.delete(v.id); }),
    ).subscribe({
      next: () => {
        this.deleting.set(null);
        this.videos.update(list => list.filter(x => x.id !== v.id));
        this.snackbar.quick(this.translate.instant('userVideos.deleted'));
        if (this.selectedId() === v.id) void this.router.navigate(['/my-videos']);
      },
      error: err => {
        this.deleting.set(null);
        this.snackbar.warn(apiErrorText(err, this.translate, 'userVideos.deleteFailed'));
      },
    });
  }
}
