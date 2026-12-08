import { ChangeDetectionStrategy, Component, inject, OnInit, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatCheckboxModule } from '@angular/material/checkbox';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { apiErrorText } from '../../core/api-error';
import { FriendsService } from '../../core/friends.service';
import { Friend } from '../../core/models';
import { SnackbarService } from '../../core/snackbar.service';
import { LoadErrorComponent } from '../../shared/load-error/load-error.component';
import { WoodpeckerCollection, WoodpeckerService } from './woodpecker.service';

export interface WoodpeckerShareDialogData { mode: 'rename' | 'invite'; collection: WoodpeckerCollection }

/** Sammlung umbenennen bzw. Freunde auf sie herausfordern. Der Titel der Herausforderung ist ein eigenes Feld: der Name der
 *  Sammlung besteht oft aus Kursnamen, die ein Eingeladener nicht sehen soll. Schließt mit `true`, wenn etwas geändert ist. */
@Component({
  selector: 'app-woodpecker-share-dialog',
  imports: [RouterLink, MatButtonModule, MatCheckboxModule, MatDialogModule, MatFormFieldModule, MatInputModule, TranslatePipe, LoadErrorComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <h2 mat-dialog-title>{{ (data.mode === 'invite' ? 'woodpecker.share.invite' : 'woodpecker.share.rename') | translate }}</h2>
    <mat-dialog-content class="rh-scroll-hint">
      <mat-form-field appearance="outline" class="name" subscriptSizing="dynamic">
        <mat-label>{{ (data.mode === 'invite' ? 'woodpecker.share.challengeName' : 'woodpecker.share.name') | translate }}</mat-label>
        <input matInput [value]="name()" (input)="name.set($any($event.target).value)" [attr.maxlength]="data.mode === 'invite' ? 100 : 200" />
        @if (data.mode === 'invite') { <mat-hint>{{ 'woodpecker.share.challengeNameHint' | translate }}</mat-hint> }
      </mat-form-field>
      @if (data.mode === 'invite') {
        <p class="hint">{{ 'woodpecker.share.inviteHint' | translate }}</p>
        @if (failed()) {
          <app-load-error (retry)="load()" />
        } @else if (friends(); as list) {
          @for (f of list; track f.userId) {
            <mat-checkbox class="friend" [checked]="selected().includes(f.userId)" (change)="toggle(f.userId, $event.checked)">{{ f.displayName || f.username }}</mat-checkbox>
          } @empty {
            <p>{{ 'woodpecker.share.noFriends' | translate }} <a routerLink="/friends" mat-dialog-close>{{ 'woodpecker.share.toFriends' | translate }}</a></p>
          }
        }
      }
    </mat-dialog-content>
    <mat-dialog-actions align="end">
      <button mat-button mat-dialog-close [disabled]="busy()">{{ 'common.cancel' | translate }}</button>
      <button mat-flat-button color="primary" class="submit" [disabled]="busy() || !name().trim() || (data.mode === 'invite' && selected().length === 0)" (click)="submit()">
        {{ (data.mode === 'invite' ? 'common.send' : 'common.save') | translate }}
      </button>
    </mat-dialog-actions>
  `,
  styles: [`
    .name { width: 100%; margin-top: 8px; }
    .hint { margin: 12px 0 4px; font-size: .85rem; color: var(--mat-sys-on-surface-variant); }
    .friend { display: block; }
    :host ::ng-deep .friend .mdc-form-field { display: flex; width: 100%; min-height: 44px; }
    :host ::ng-deep .friend .mdc-label { flex: 1 1 auto; padding-block: 8px; }
  `],
})
export class WoodpeckerShareDialogComponent implements OnInit {
  readonly data = inject<WoodpeckerShareDialogData>(MAT_DIALOG_DATA);
  private readonly ref = inject(MatDialogRef<WoodpeckerShareDialogComponent, boolean>);
  private readonly service = inject(WoodpeckerService);
  private readonly friendsService = inject(FriendsService);
  private readonly snackbar = inject(SnackbarService);
  private readonly translate = inject(TranslateService);

  readonly name = signal(this.data.mode === 'invite' ? `Woodpecker ${this.data.collection.count}` : this.data.collection.name);
  readonly friends = signal<Friend[] | null>(null);
  readonly selected = signal<number[]>([]);
  readonly failed = signal(false);
  readonly busy = signal(false);

  ngOnInit(): void { if (this.data.mode === 'invite') this.load(); }
  load(): void {
    this.failed.set(false);
    this.friendsService.getFriends().subscribe({ next: f => this.friends.set(f), error: () => this.failed.set(true) });
  }
  toggle(id: number, on: boolean): void { this.selected.update(s => on ? [...s, id] : s.filter(x => x !== id)); }

  submit(): void {
    const { mode, collection } = this.data;
    this.busy.set(true);
    const error = (err: unknown) => { this.busy.set(false); this.snackbar.warn(apiErrorText(err, this.translate, 'woodpecker.saveFailed')); };
    if (mode === 'rename') {
      this.service.renameCollection(collection.id, this.name().trim()).subscribe({ next: () => this.ref.close(true), error });
      return;
    }
    this.service.invite(collection.id, this.name().trim(), this.selected()).subscribe({
      next: r => {
        this.snackbar.info(this.translate.instant(r.skipped ? 'woodpecker.share.sentSkipped' : 'woodpecker.share.sent', { n: r.sent, skipped: r.skipped }));
        this.ref.close(r.sent > 0);
      },
      error,
    });
  }
}
