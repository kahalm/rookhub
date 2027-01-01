import { ChangeDetectionStrategy, Component, OnInit, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { Chess } from 'chess.js';
import { apiErrorText } from '../../../core/api-error';
import { SnackbarService } from '../../../core/snackbar.service';
import { ConfirmService } from '../../../shared/confirm-dialog/confirm-dialog.component';
import { downloadBlob } from '../../../shared/download.util';
import { pgnFileName } from '../../../shared/pgn-export.util';
import { HelpHintComponent } from '../../../shared/help-hint/help-hint.component';
import { IconLabelDirective } from '../../../shared/icon-label/icon-label.directive';
import { LoadErrorComponent } from '../../../shared/load-error/load-error.component';
import { ChessBoardComponent } from '../../../shared/pgn-viewer/chess-board.component';
import { PromptService } from '../../../shared/prompt-dialog/prompt-dialog.component';
import { fromDto } from '../analysis-tree';
import { treeToPgn } from '../analysis-game-pgn';
import { nodeAtUciPath } from './analysis-room-state';
import { AnalysisRoomListItem } from './analysis-room.models';
import { AnalysisRoomService } from './analysis-room.service';
import { RoomShareDialogComponent } from './room-share-dialog.component';

/** Stellung nach dem UCI-Weg ab `startFen` (für das Mini-Brett); unlesbar → die Ausgangsstellung. */
export function fenAfter(startFen: string, path: readonly string[]): string {
  try {
    const c = new Chess(startFen);
    for (const u of path) c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u.length > 4 ? u[4] : undefined });
    return c.fen();
  } catch { return startFen; }
}

/**
 * „Meine Analyseräume“ (`/analysis/rooms`, 1.103.0): die eigenen Räume und die, denen das Konto beigetreten ist — zuletzt
 * aktive zuerst. Je Raum Mini-Brett (gemeinsame Stellung), Name, „Erstellt … · Zuletzt aktiv …“, Teilnehmer (gerade da),
 * Züge; Hauptaktion „Öffnen“, dazu im ⋮ Link teilen, PGN herunterladen, Umbenennen (Besitzer) und Löschen (Besitzer:
 * endgültig, sonst „Aus meiner Liste nehmen“). Räume mit Konto verfallen nicht mehr (Server).
 */
@Component({
  selector: 'app-my-rooms-page',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, RouterLink, MatButtonModule, MatIconModule, MatMenuModule, TranslatePipe, IconLabelDirective, LoadErrorComponent,
    ChessBoardComponent, HelpHintComponent],
  template: `
    <div class="rooms-page">
      <div class="header">
        <h1>{{ 'analysisRoom.mine.title' | translate }}</h1>
        <div class="header-actions">
          <a mat-stroked-button routerLink="/analysis"><mat-icon>biotech</mat-icon> {{ 'analysisRoom.toBoard' | translate }}</a>
        </div>
      </div>
      <p class="intro">{{ 'analysisRoom.mine.intro' | translate }}<span class="rh-nowrap">&nbsp;<app-help-hint [text]="'analysisRoom.mine.introHelp' | translate" /></span></p>
      @if (error(); as e) {
        <app-load-error [error]="e" (retry)="load()" />
      } @else if (rooms(); as list) {
        @if (list.length === 0) {
          <p class="empty">{{ 'analysisRoom.mine.empty' | translate }}</p>
        }
        <ul class="room-list">
          @for (r of list; track r.token) {
            <li class="room">
              <a class="thumb" [routerLink]="['/analysis/room', r.token]" [attr.aria-label]="name(r)">
                <app-chess-board [fen]="fen(r)" fullscreenMode="none" />
              </a>
              <div class="info">
                <a class="name" [routerLink]="['/analysis/room', r.token]">{{ name(r) }}</a>
                <p class="meta rh-dots">
                  <span>{{ 'analysisRoom.mine.created' | translate: { date: (r.createdAt | date:'mediumDate') } }}</span>
                  <span>{{ 'analysisRoom.mine.active' | translate: { date: (r.lastActivityAt | date:'short') } }}</span>
                </p>
                <p class="meta rh-dots">
                  <span>{{ (r.participants === 1 ? 'analysisRoom.mine.peopleOne' : 'analysisRoom.mine.people') | translate: { count: r.participants } }}</span>
                  @if (r.online > 0) { <strong class="online">{{ 'analysisRoom.mine.online' | translate: { count: r.online } }}</strong> }
                  <span>{{ (r.moves === 1 ? 'analysisRoom.mine.movesOne' : 'analysisRoom.mine.moves') | translate: { count: r.moves } }}</span>
                  @if (!r.isOwner) { <span>{{ 'analysisRoom.mine.joined' | translate }}</span> }
                </p>
              </div>
              <div class="actions">
                <a mat-flat-button color="primary" [routerLink]="['/analysis/room', r.token]"><mat-icon>login</mat-icon> {{ 'analysisRoom.mine.open' | translate }}</a>
                <button mat-icon-button type="button" [matMenuTriggerFor]="menu" [appIconLabel]="'common.moreActions' | translate">
                  <mat-icon>more_vert</mat-icon>
                </button>
                <mat-menu #menu="matMenu">
                  <button mat-menu-item type="button" class="share-item" (click)="share(r)"><mat-icon>share</mat-icon> {{ 'analysisRoom.shareButton' | translate }}</button>
                  <button mat-menu-item type="button" class="pgn-item" (click)="downloadPgn(r)"><mat-icon>download</mat-icon> {{ 'common.downloadPgn' | translate }}</button>
                  @if (r.isOwner) {
                    <button mat-menu-item type="button" class="rename-item" (click)="rename(r)"><mat-icon>edit</mat-icon> {{ 'analysisRoom.rename.title' | translate }}</button>
                    <button mat-menu-item type="button" class="delete-item" (click)="remove(r)"><mat-icon>delete</mat-icon> {{ 'common.delete' | translate }}</button>
                  } @else {
                    <button mat-menu-item type="button" class="delete-item" (click)="remove(r)"><mat-icon>playlist_remove</mat-icon> {{ 'analysisRoom.mine.leave' | translate }}</button>
                  }
                </mat-menu>
              </div>
            </li>
          }
        </ul>
      } @else {
        <p class="muted" role="status">{{ 'common.loading' | translate }}</p>
      }
    </div>
  `,
  styles: [`
    :host { display: block; }
    .rooms-page { max-width: 880px; margin: 0 auto; padding: 12px 16px 24px; box-sizing: border-box; }
    .header { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; }
    .header h1 { margin: 0; }
    .header-actions { display: flex; gap: .5rem; flex-wrap: wrap; }
    .intro, .meta, .empty, .muted { color: var(--mat-sys-on-surface-variant); }
    .intro { margin: 8px 0 16px; }
    .room-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 12px;
      container-type: inline-size; }
    .room { --thumb: 120px; --gap: 16px; display: flex; gap: var(--gap); align-items: flex-start; padding: 12px; border: 1px solid var(--mat-sys-outline-variant);
      border-radius: 12px; }
    .thumb { flex: none; width: var(--thumb); display: block; }
    .info { flex: 1 1 0; min-width: 0; display: flex; flex-direction: column; gap: 4px; }
    .name { font-weight: 600; font-size: 1.05rem; color: inherit; text-decoration: none; overflow-wrap: anywhere; }
    .name:hover { text-decoration: underline; }
    .meta { margin: 0; font-size: 0.875rem; }
    .online { color: var(--rh-success); font-weight: 600; }
    .actions { flex: none; align-self: center; display: flex; align-items: center; gap: 8px; }
    .delete-item mat-icon { color: var(--rh-error); }
    @media (max-width: 480px) { .room { --thumb: 88px; --gap: 12px; padding: 10px; } }
    /* Fenster unter 600 px (Liste = Fenster − 32 px Rand): die Knöpfe unter dem Text, eingerückt auf die Textspalte. */
    @container (max-width: 567.98px) {
      .room { flex-wrap: wrap; row-gap: 8px; }
      .actions { flex: 1 1 100%; flex-wrap: wrap; box-sizing: border-box; padding-left: calc(var(--thumb) + var(--gap)); }
    }
    @media (max-width: 299.98px) { .actions { padding-left: 0; } .info { flex-basis: 100%; } }   /* Handy mit UI-Größe ab 150 % (DESIGN 3.7) */
  `],
})
export class MyRoomsPageComponent implements OnInit {
  private readonly roomsApi = inject(AnalysisRoomService);
  private readonly translate = inject(TranslateService);
  private readonly snackbar = inject(SnackbarService);
  private readonly confirm = inject(ConfirmService);
  private readonly prompt = inject(PromptService);
  private readonly dialog = inject(MatDialog);
  readonly rooms = signal<AnalysisRoomListItem[] | null>(null);
  readonly error = signal<unknown>(null);
  private readonly fens = new Map<string, string>();

  ngOnInit(): void { this.load(); }

  load(): void {
    this.error.set(null);
    this.roomsApi.mine().subscribe({
      next: list => this.rooms.set(list),
      error: err => this.error.set(err),
    });
  }

  name(r: AnalysisRoomListItem): string { return r.title || this.translate.instant('analysisRoom.mine.untitled'); }

  fen(r: AnalysisRoomListItem): string {
    const k = `${r.token}|${r.pos.join(' ')}`;
    let f = this.fens.get(k);
    if (!f) { f = fenAfter(r.startFen, r.pos); this.fens.set(k, f); }
    return f;
  }

  share(r: AnalysisRoomListItem): void {
    // Den Bearbeitungsschlüssel kennt nur der Browser, der den Raum angelegt bzw. per Link betreten hat.
    this.dialog.open(RoomShareDialogComponent, {
      data: { token: r.token, editKey: this.roomsApi.storedKey(r.token), canEdit: r.isOwner, title: r.title },
      autoFocus: false, maxWidth: '94vw',
    });
  }

  downloadPgn(r: AnalysisRoomListItem): void {
    this.roomsApi.get(r.token, this.roomsApi.storedKey(r.token)).subscribe({
      next: dto => {
        const { root } = fromDto(dto.startFen, dto.tree);
        // Kommentare der Anmerkungen wie im Raum („Anna: … | Ben: …“) an ihre Knoten.
        const byPath = new Map<string, string[]>();
        const deleted = this.translate.instant('analysisRoom.deletedAccount');
        for (const c of dto.notes?.comments ?? []) {
          const k = c.path.join(' ');
          byPath.set(k, [...(byPath.get(k) ?? []), `${c.name || deleted}: ${c.text}`]);
        }
        for (const [k, texts] of byPath) {
          const node = nodeAtUciPath(root, k ? k.split(' ') : []);
          if (node) node.comment = texts.join(' | ');
        }
        const title = dto.title || this.translate.instant('analysisRoom.title');
        const pgn = treeToPgn(root, { white: '', black: '', event: title, round: '', site: 'RookHub', date: '', result: '*' });
        const blob = new Blob([pgn], { type: 'application/x-chess-pgn' });
        const file = pgnFileName(title, '');
        if (!downloadBlob(blob, file)) this.snackbar.warn(this.translate.instant('analysis.gameActions.downloadFailed'));
      },
      error: (err: HttpErrorResponse) => this.snackbar.warn(apiErrorText(err, this.translate, 'common.loadFailed')),
    });
  }

  rename(r: AnalysisRoomListItem): void {
    this.prompt.ask({
      title: this.translate.instant('analysisRoom.rename.title'),
      fields: [{ key: 'title', label: this.translate.instant('analysisRoom.titleLabel'), value: r.title ?? '' }],
    }).subscribe(v => {
      if (!v) return;
      const title = (v['title'] ?? '').trim().slice(0, 120);
      this.roomsApi.rename(r.token, title).subscribe({
        next: () => this.rooms.update(list => list?.map(x => x.token === r.token ? { ...x, title: title || null } : x) ?? null),
        error: (err: HttpErrorResponse) => this.snackbar.warn(apiErrorText(err, this.translate, 'analysisRoom.rename.failed')),
      });
    });
  }

  remove(r: AnalysisRoomListItem): void {
    const key = r.isOwner ? 'analysisRoom.mine.deleteConfirm' : 'analysisRoom.mine.leaveConfirm';
    this.confirm.ask(key, { name: this.name(r) },
      { confirm: this.translate.instant(r.isOwner ? 'common.delete' : 'analysisRoom.mine.leave') }).subscribe(ok => {
      if (!ok) return;
      this.roomsApi.remove(r.token).subscribe({
        next: () => this.rooms.update(list => list?.filter(x => x.token !== r.token) ?? null),
        error: (err: HttpErrorResponse) => this.snackbar.warn(apiErrorText(err, this.translate, 'analysisRoom.mine.deleteFailed')),
      });
    });
  }
}
