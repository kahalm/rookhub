import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { Subscription } from 'rxjs';
import { UserVideoDownloadMenuComponent } from './user-video-download-menu.component';
import { UserVideoDownloadService } from './user-video-download.service';
import { UserVideoPlayerComponent } from './user-video-player.component';
import { UserVideoListItem, UserVideosService } from './user-videos.service';
import { applyProgressChange, chapterHeading, formatDuration, groupByChapter, lessonTitle, progressPercent } from './user-videos.util';

/**
 * „Videos zu diesem Kurs/Repertoire“ (Video-Archiv): die gesicherten Videos, die zum RookHub-Kurs bzw. Repertoire
 * gehören — eigene und bei einem geteilten Kurs die seines Besitzers (Symbol „Geteilt“, ohne Herunterladen) — kompakt nach Kapitel/Lektion, ein Klick klappt den Player im Panel auf. Ohne Videos (oder wenn das Laden
 * scheitert: Nebeninfo der Seite, kein eigener Fehlerzustand) erscheint gar nichts.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-user-videos-panel',
  standalone: true,
  imports: [RouterLink, MatButtonModule, MatCardModule, MatIconModule, TranslatePipe, UserVideoPlayerComponent, UserVideoDownloadMenuComponent],
  template: `
    @if (videos().length > 0) {
      <mat-card class="uv-panel">
        <mat-card-content>
          <div class="uv-panel-head">
            <h2 class="uv-panel-title">
              {{ (kind() === 'course' ? 'userVideos.panel.course' : 'userVideos.panel.repertoire') | translate }}
              <span class="uv-count">{{ videos().length }}</span>
            </h2>
            <span class="uv-head-actions">
              @if (hasOwn()) {
                <button mat-button type="button" class="uv-download-all" (click)="downloadAll()">
                  <mat-icon>download</mat-icon>{{ 'userVideos.download.all' | translate }}
                </button>
              }
              <a mat-button routerLink="/my-videos" class="uv-all">{{ 'userVideos.panel.all' | translate }}</a>
            </span>
          </div>
          @if (openId(); as id) {
            <div class="uv-panel-player">
              <div class="uv-panel-player-head">
                <strong class="uv-panel-player-title">{{ openTitle() }}</strong>
                <button mat-button type="button" class="uv-panel-close" (click)="openId.set(null)">
                  <mat-icon>close</mat-icon>{{ 'userVideos.closePlayer' | translate }}
                </button>
              </div>
              <app-user-video-player [videoId]="id" />
            </div>
          }
          @for (ch of chapters(); track ch.key) {
            @if (chapters().length > 1 || ch.key !== '') {
              <h3 class="uv-chapter">{{ chapterHeading(ch) || ('userVideos.noChapter' | translate) }}</h3>
            }
            <ul class="uv-lessons">
              @for (v of ch.videos; track v.id) {
                <li class="uv-lesson-row">
                  <button type="button" class="uv-lesson" (click)="toggle(v.id)"
                          [attr.aria-expanded]="openId() === v.id" [class.open]="openId() === v.id">
                    <mat-icon aria-hidden="true">{{ openId() === v.id ? 'play_circle' : 'smart_display' }}</mat-icon>
                    <span class="uv-lesson-name">
                      {{ label(v) }}
                      @if (percent(v); as pct) {
                        <span class="uv-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" [attr.aria-valuenow]="pct"
                              [attr.aria-label]="'userVideos.progress.percent' | translate:{ pct: pct }">
                          <span class="uv-bar-fill" [style.width.%]="pct"></span>
                        </span>
                      }
                    </span>
                    @if (v.shared) {
                      <mat-icon class="uv-shared-icon" role="img" [attr.aria-label]="'userVideos.shared' | translate"
                                [attr.title]="'userVideos.shared' | translate">group</mat-icon>
                    }
                    @if (v.progress?.watched) {
                      <mat-icon class="uv-watched-icon" role="img" [attr.aria-label]="'userVideos.progress.watched' | translate"
                                [attr.title]="'userVideos.progress.watched' | translate">check_circle</mat-icon>
                    }
                    @if (duration(v.durationSec); as d) { <span class="uv-lesson-time">{{ d }}</span> }
                  </button>
                  @if (!v.shared) { <app-user-video-download-menu [video]="v" [label]="label(v)" /> } @else if (hasOwn()) { <span class="uv-dl-gap" aria-hidden="true"></span> }
                </li>
              }
            </ul>
          }
        </mat-card-content>
      </mat-card>
    }
  `,
  styles: [`
    :host { display: block; }
    .uv-panel-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
    .uv-panel-title { margin: 0; font-size: 1rem; font-weight: 600; display: flex; align-items: center; gap: 8px; }
    .uv-count {
      font-size: .72rem; font-weight: 700; padding: 1px 7px; border-radius: 10px;
      background: color-mix(in srgb, currentColor 12%, transparent);
    }
    .uv-panel-player { margin: 8px 0 12px; }
    .uv-panel-player-head { display: flex; align-items: center; gap: 8px; justify-content: space-between; flex-wrap: wrap; margin-bottom: 6px; }
    .uv-panel-player-title { min-width: 0; overflow-wrap: anywhere; }
    .uv-chapter { margin: 10px 0 2px; font-size: .9rem; font-weight: 600; color: var(--mat-sys-on-surface-variant); }
    .uv-lessons { list-style: none; margin: 0; padding: 0; }
    .uv-head-actions { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; }
    .uv-lesson-row { display: flex; align-items: center; gap: 4px; }
    .uv-lesson {
      display: flex; align-items: center; gap: 10px; flex: 1 1 auto; min-width: 0; min-height: 44px; padding: 4px 8px; text-align: start;
      border: 0; border-radius: 6px; background: none; color: inherit; font: inherit; cursor: pointer;
    }
    .uv-lesson mat-icon { flex: none; color: var(--mat-sys-primary); }
    .uv-lesson:hover { background: var(--rh-tile-hover, color-mix(in srgb, currentcolor 6%, transparent)); }
    .uv-lesson:focus-visible { outline: 2px solid var(--mat-sys-primary); outline-offset: -2px; }
    .uv-lesson.open { font-weight: 600; background: color-mix(in srgb, var(--mat-sys-primary) 10%, transparent); }
    .uv-lesson-name { flex: 1 1 auto; min-width: 0; overflow-wrap: anywhere; }
    .uv-lesson .uv-watched-icon { color: var(--rh-success); font-size: 20px; width: 20px; height: 20px; }
    .uv-lesson .uv-shared-icon { color: var(--mat-sys-on-surface-variant); font-size: 18px; width: 18px; height: 18px; }
    .uv-bar {
      display: block; height: 4px; margin-top: 4px; max-width: 240px; border-radius: 2px; overflow: hidden;
      background: color-mix(in srgb, currentcolor 14%, transparent); outline: 1px solid color-mix(in srgb, currentcolor 22%, transparent);
    }
    .uv-bar-fill { display: block; height: 100%; background: var(--mat-sys-primary); }
    /* Platz des Download-Knopfs (40 px), damit die Dauer in allen Zeilen an derselben Kante endet. */
    .uv-dl-gap { flex: none; width: 40px; }
    .uv-lesson-time { flex: none; font-size: .8rem; font-variant-numeric: tabular-nums; color: var(--mat-sys-on-surface-variant); }
  `],
  // Ohne Videos nimmt das Element auch keinen Abstand der Seite (gap, margin) ein.
  host: { '[style.display]': "videos().length ? null : 'none'" },
})
export class UserVideosPanelComponent {
  private readonly svc = inject(UserVideosService);
  private readonly translate = inject(TranslateService);
  private readonly downloads = inject(UserVideoDownloadService);

  /** Kurs (RookHub-Buch) oder Repertoire. */
  readonly kind = input.required<'course' | 'repertoire'>();
  /** `bookId` bzw. Repertoire-Id. */
  readonly refId = input.required<number>();

  readonly videos = signal<UserVideoListItem[]>([]);
  readonly openId = signal<number | null>(null);
  readonly hasOwn = computed(() => this.videos().some(v => !v.shared));
  readonly chapters = computed(() => groupByChapter(this.videos()));
  readonly openTitle = computed(() => {
    const v = this.videos().find(x => x.id === this.openId());
    return v ? this.label(v) : '';
  });
  readonly chapterHeading = chapterHeading;

  private sub: Subscription | null = null;

  constructor() {
    // Stand aus dem Player (oder einer anderen Ansicht) live nachziehen: Häkchen und Balken.
    this.svc.progressChanged$.pipe(takeUntilDestroyed())
      .subscribe(c => this.videos.update(list => applyProgressChange(list, c)));
    effect(onCleanup => {
      const kind = this.kind(), id = this.refId();
      untracked(() => {
        this.videos.set([]);
        this.openId.set(null);
        if (!Number.isInteger(id) || id <= 0) return;
        const req = kind === 'course' ? this.svc.forCourse(id) : this.svc.forRepertoire(id);
        // Nebeninfo: scheitert das Laden, bleibt das Panel einfach weg (die Seite selbst funktioniert).
        this.sub = req.subscribe({ next: list => this.videos.set(list ?? []), error: () => { /* still, siehe oben */ } });
      });
      onCleanup(() => this.sub?.unsubscribe());
    });
  }

  /** Die eigenen Videos des Kurses/Repertoires nacheinander herunterladen (Reihenfolge wie angezeigt). */
  downloadAll(): void {
    this.downloads.downloadAll(this.chapters().flatMap(ch => ch.videos).filter(v => !v.shared));
  }

  toggle(id: number): void {
    this.openId.set(this.openId() === id ? null : id);
  }

  label(v: UserVideoListItem): string {
    return lessonTitle(v)
      ?? (v.lessonNo != null ? this.translate.instant('userVideos.lesson', { no: v.lessonNo }) : this.translate.instant('userVideos.untitled'));
  }

  duration(sec: number | null): string { return formatDuration(sec); }

  percent(v: UserVideoListItem): number | null { return progressPercent(v.progress, v.durationSec); }
}
