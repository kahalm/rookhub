import { ChangeDetectionStrategy, Component, inject, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { SnackbarService } from '../../../core/snackbar.service';
import { IconLabelDirective } from '../../../shared/icon-label/icon-label.directive';
import { RepertoireShareService } from './repertoire-share.service';
import { RepertoireShareTarget } from './repertoire-share.util';

/**
 * Knopf „Teilen“ der Repertoire-Ansichten (Linie ansehen, Baum, Trainer; Wunsch 05.12.2026) — DESIGN 5.4 „Aktion mit
 * Arten“: ein Knopf mit `share` öffnet ein Menü „Gemeinsam analysieren“ · „Link kopieren“ · „PGN kopieren“. `target`
 * liefert BEIM KLICK, was gerade zu sehen ist (die Stelle stimmt auch nach dem Blättern). Offline bleiben Raum gesperrt
 * (Grund als leise Zeile) und der Link wird zum Analysebrett-Link; PGN geht immer.
 */
@Component({
  selector: 'app-repertoire-share-button',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatIconModule, MatMenuModule, TranslatePipe, IconLabelDirective],
  template: `
    @switch (kind()) {
      @case ('icon') {
        <button mat-icon-button type="button" class="rep-share-btn" [matMenuTriggerFor]="shareMenu" (menuOpened)="opened.emit()" [disabled]="disabled()"
                [appIconLabel]="'repertoire.shareMenu.button' | translate"><mat-icon>share</mat-icon></button>
      }
      @case ('text') {
        <button mat-button type="button" class="rep-share-btn" [matMenuTriggerFor]="shareMenu" (menuOpened)="opened.emit()" [disabled]="disabled()">
          <mat-icon>share</mat-icon>{{ 'repertoire.shareMenu.button' | translate }}
        </button>
      }
      @default {
        <button mat-stroked-button type="button" class="rep-share-btn" [matMenuTriggerFor]="shareMenu" (menuOpened)="opened.emit()" [disabled]="disabled()"
                [attr.aria-label]="'repertoire.shareMenu.button' | translate" [attr.title]="'repertoire.shareMenu.button' | translate">
          <mat-icon>share</mat-icon><span class="rep-share-label">{{ 'repertoire.shareMenu.button' | translate }}</span>
        </button>
      }
    }
    <mat-menu #shareMenu="matMenu" class="rep-share-menu">
      @if (loading()) { <p class="share-loading why" role="status">{{ 'common.loading' | translate }}</p> }
      <button mat-menu-item type="button" class="share-room" (click)="room()" [disabled]="offline() || loading()">
        <mat-icon>groups</mat-icon>
        <span class="item-text">{{ 'analysisRoom.start' | translate }}
          @if (offline()) { <span class="why">{{ 'repertoire.shareMenu.offline' | translate }}</span> }
        </span>
      </button>
      <button mat-menu-item type="button" class="share-link" (click)="link()" [disabled]="loading()">
        <mat-icon>link</mat-icon>
        <span class="item-text">{{ 'repertoire.shareMenu.link' | translate }}
          <span class="why">{{ 'repertoire.shareMenu.linkHint' | translate }}</span>
        </span>
      </button>
      <button mat-menu-item type="button" class="share-pgn" (click)="pgn()" [disabled]="loading()">
        <mat-icon>content_copy</mat-icon>{{ 'repertoire.shareMenu.pgn' | translate }}
      </button>
    </mat-menu>
  `,
  styles: [`
    :host { display: contents; }
    .rep-share-label { margin-left: 4px; }
    /* Menüeintrag mit leiser zweiter Zeile (DESIGN 5.4 „Aktion mit Arten“, .why). */
    .item-text { display: flex; flex-direction: column; line-height: 1.3; padding: 6px 0; }
    .share-loading { margin: 0; padding: 4px 16px; }
    .why { font-size: .8rem; color: var(--mat-sys-on-surface-variant); }
    /* Wie „Abfragen“ im Repertoire-Kopf (DESIGN 5.4): am Handy nur das Symbol, Name im aria-label/title. */
    @media (max-width: 599.98px) {
      :host(.compact) .rep-share-label { display: none; }
      :host(.compact) .rep-share-btn { min-width: 48px; padding: 0 12px; }
      :host(.compact) .rep-share-btn mat-icon { margin: 0; }
    }
  `],
})
export class RepertoireShareButtonComponent {
  private readonly share = inject(RepertoireShareService);
  private readonly snackbar = inject(SnackbarService);
  private readonly translate = inject(TranslateService);
  /** Was gerade zu sehen ist — erst beim Klick gelesen; `null` = nichts Lesbares. */
  readonly target = input.required<() => RepertoireShareTarget | null>();
  readonly kind = input<'stroked' | 'text' | 'icon'>('stroked');
  readonly disabled = input(false);
  /** Ohne Server (Offline-Training): kein Raum, Link = Analysebrett. */
  readonly offline = input(false);
  /** Was geteilt wird, kommt noch: die Einträge sind so lange gesperrt. */
  readonly loading = input(false);
  /** Das Menü geht auf. */
  readonly opened = output<void>();

  private current(): RepertoireShareTarget | null {
    const t = this.target()();
    if (!t) this.snackbar.info(this.translate.instant('repertoire.shareMenu.unreadable'));
    return t;
  }

  room(): void {
    const t = this.current();
    if (t) this.share.openRoom(t);
  }

  link(): void {
    const t = this.current();
    if (t) this.share.shareLink(t, this.offline());
  }

  pgn(): void {
    const t = this.current();
    if (t) this.share.copyPgn(t);
  }
}
