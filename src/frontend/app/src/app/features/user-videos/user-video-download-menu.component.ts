import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { TranslatePipe } from '@ngx-translate/core';
import { IconLabelDirective } from '../../shared/icon-label/icon-label.directive';
import { UserVideoDownloadService } from './user-video-download.service';
import { UserVideoListItem } from './user-videos.service';

/** Download-Knopf eines Videos: Menü mit mp4, Untertiteln und Transkript (die beiden letzten nur mit Untertiteln). */
@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-user-video-download-menu',
  standalone: true,
  imports: [MatButtonModule, MatIconModule, MatMenuModule, TranslatePipe, IconLabelDirective],
  template: `
    <button mat-icon-button type="button" class="uv-download" [matMenuTriggerFor]="menu"
            [appIconLabel]="'userVideos.download.menu' | translate:{ title: label() }">
      <mat-icon>download</mat-icon>
    </button>
    <mat-menu #menu="matMenu">
      <button mat-menu-item type="button" class="uv-dl-video" (click)="dl.download(video(), 'video')">
        <mat-icon>movie</mat-icon><span>{{ 'userVideos.download.video' | translate }}</span>
      </button>
      @if (video().subtitleLangs.length) {
        <button mat-menu-item type="button" class="uv-dl-subtitles" (click)="dl.download(video(), 'subtitles')">
          <mat-icon>closed_caption</mat-icon><span>{{ 'userVideos.download.subtitles' | translate }}</span>
        </button>
        <button mat-menu-item type="button" class="uv-dl-transcript" (click)="dl.download(video(), 'transcript')">
          <mat-icon>subject</mat-icon><span>{{ 'userVideos.download.transcript' | translate }}</span>
        </button>
      }
    </mat-menu>
  `,
  styles: [`:host { display: inline-flex; flex: none; }`],
})
export class UserVideoDownloadMenuComponent {
  readonly dl = inject(UserVideoDownloadService);
  readonly video = input.required<UserVideoListItem>();
  /** Name des Videos für die Beschriftung des Knopfs. */
  readonly label = input('');
}
