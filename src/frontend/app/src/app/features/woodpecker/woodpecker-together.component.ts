import { ChangeDetectionStrategy, Component, inject, input, OnInit, output, signal } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { Observable } from 'rxjs';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatDialog } from '@angular/material/dialog';
import { MatIconModule } from '@angular/material/icon';
import { MatMenuModule } from '@angular/material/menu';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { apiErrorText } from '../../core/api-error';
import { SnackbarService } from '../../core/snackbar.service';
import { formatSecondsClock } from '../../shared/clock-format.util';
import { ConfirmService } from '../../shared/confirm-dialog/confirm-dialog.component';
import { PctPipe } from '../../shared/format/pct';
import { IconLabelDirective } from '../../shared/icon-label/icon-label.directive';
import { WoodpeckerShareDialogComponent, WoodpeckerShareDialogData } from './woodpecker-share-dialog.component';
import { WoodpeckerChallengeDetail, WoodpeckerChallenges, WoodpeckerCollection, WoodpeckerInvite, WoodpeckerPlan, WoodpeckerRunning, WoodpeckerService } from './woodpecker.service';

/** Unter den Trainings auf `/woodpecker`: Einladungen, laufende Herausforderungen (Vergleich erst beim Aufklappen) und die eigenen
 *  Sammlungen. Lädt still — ohne Inhalt oder bei einem Fehler bleibt der Bereich weg, die Trainings sind wichtiger. */
@Component({
  selector: 'app-woodpecker-together',
  imports: [DecimalPipe, MatButtonModule, MatCardModule, MatIconModule, MatMenuModule, TranslatePipe, PctPipe, IconLabelDirective],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @for (i of challenges().invites; track i.id) {
      <mat-card appearance="outlined" class="invite">
        <h2>{{ 'woodpecker.share.inviteFrom' | translate: { name: i.fromUsername, title: i.title } }}</h2>
        <p>{{ (i.count === 1 ? 'woodpecker.puzzlesOne' : 'woodpecker.puzzles') | translate: { count: (i.count | number) } }}</p>
        <div class="row">
          @if (i.count) {
            <button mat-flat-button color="primary" class="accept" [disabled]="busy()" (click)="accept(i)">{{ 'woodpecker.share.accept' | translate }}</button>
            <button mat-stroked-button [disabled]="busy()" (click)="decline(i, true)">{{ 'woodpecker.share.saveOnly' | translate }}</button>
          }
          <button mat-button [disabled]="busy()" (click)="decline(i, false)">{{ 'woodpecker.share.decline' | translate }}</button>
        </div>
      </mat-card>
    }
    @if (challenges().running.length) {
      <h2 class="section">{{ 'woodpecker.share.challenges' | translate }}</h2>
      @for (c of challenges().running; track c.id) {
        <details class="item challenge" (toggle)="open(c, $any($event.target).open)">
          <summary>{{ c.title }} <span class="quiet">· {{ (c.members === 1 ? 'woodpecker.share.membersOne' : 'woodpecker.share.members') | translate: { n: c.members } }}</span></summary>
          @if (details()[c.id]; as d) {
            <div class="wrap rh-scroll-hint-x"><table>
              <thead><tr>
                <th>{{ 'woodpecker.share.who' | translate }}</th><th class="num">{{ 'woodpecker.col.cycle' | translate }}</th>
                <th class="num">{{ 'woodpecker.col.puzzles' | translate }}</th><th class="num">{{ 'woodpecker.col.solved' | translate }}</th>
                <th class="num">{{ 'woodpecker.col.time' | translate }}</th><th>{{ 'woodpecker.share.versus' | translate }}</th>
              </tr></thead>
              <tbody>
                @for (m of d.members; track m.username) {
                  @for (cy of m.cycles; track cy.number) {
                    <tr [class.me]="m.isMe">
                      <td [attr.title]="$first ? m.username : null">{{ $first ? m.username : '' }}</td><td class="num">{{ cy.number }}</td>
                      <td class="num">{{ 'woodpecker.recap.of' | translate: { done: cy.attempted, total: cy.total } }}@if (cy.finished) { ✓ }</td>
                      <td class="num">{{ cy.attempted ? (100 * cy.solved / cy.attempted | pct) : '–' }}</td>
                      <td class="num">{{ clock(cy.timeSeconds) }}</td>
                      <td>@if (cy.versusMe; as v) { {{ (v.count === 1 ? 'woodpecker.share.commonOne' : 'woodpecker.share.common') | translate: { n: v.count } }}
                        <div class="rh-dots versus"><span>{{ 'woodpecker.share.pair' | translate: { a: (100 * v.solved / v.count | pct), b: (100 * v.thenSolved / v.count | pct) } }}</span><span>{{ 'woodpecker.share.pair' | translate: { a: clock(v.timeSeconds), b: clock(v.thenTimeSeconds) } }}</span></div> } @else { – }</td>
                    </tr>
                  } @empty {
                    <tr [class.me]="m.isMe"><td [attr.title]="m.username">{{ m.username }}</td><td colspan="5" class="quiet">{{ 'woodpecker.share.notStarted' | translate }}</td></tr>
                  }
                }
              </tbody>
            </table></div>
            <p class="quiet">{{ 'woodpecker.share.versusNote' | translate }}</p>
            @if (d.pending.length) { <p class="quiet">{{ 'woodpecker.share.pending' | translate: { names: d.pending.join(', ') } }}</p> }
            <button mat-stroked-button class="leave" [disabled]="busy()" (click)="leave(c)">{{ 'woodpecker.share.leave' | translate }}</button>
          }
        </details>
      }
    }
    @if (collections().length) {
      <details class="collections">
        <summary class="section">{{ 'woodpecker.share.collections' | translate: { n: collections().length } }}</summary>
        @for (c of collections(); track c.id) {
          <div class="item collection">
            <div class="c-text"><span class="c-name">{{ c.name }}</span>
              <span class="quiet">{{ (c.playable === c.count ? (c.count === 1 ? 'woodpecker.puzzlesOne' : 'woodpecker.puzzles') : 'woodpecker.share.playableShort') | translate: { count: (c.count | number), n: (c.playable | number), total: (c.count | number) } }}</span></div>
            <button mat-stroked-button class="start" [disabled]="busy() || !c.playable" (click)="start(c)">{{ 'woodpecker.share.start' | translate }}</button>
            <button mat-icon-button [matMenuTriggerFor]="menu" [appIconLabel]="'common.moreActions' | translate"><mat-icon>more_vert</mat-icon></button>
            <mat-menu #menu="matMenu">
              <button mat-menu-item class="invite-item" [disabled]="!c.canShare" (click)="dialog('invite', c)"><mat-icon>send</mat-icon>
                <span class="mi-text">{{ 'woodpecker.share.invite' | translate }}@if (!c.canShare) { <span class="why">{{ 'woodpecker.share.inviteBlocked' | translate }}</span> }</span></button>
              <button mat-menu-item (click)="dialog('rename', c)"><mat-icon>edit</mat-icon>{{ 'woodpecker.share.rename' | translate }}</button>
              <button mat-menu-item class="delete-item" (click)="remove(c)"><mat-icon>delete</mat-icon>{{ 'common.delete' | translate }}</button>
            </mat-menu>
          </div>
        }
      </details>
    }
  `,
  styles: [`
    :host { display: block; }
    .invite { padding: 16px; margin-top: 16px; }
    .invite h2 { margin: 0 0 4px; font-size: 1.05rem; font-weight: 500; overflow-wrap: anywhere; }
    p { margin: 4px 0; }
    .quiet { font-size: .85rem; color: var(--mat-sys-on-surface-variant); }
    .row { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 8px; }
    .section { margin: 24px 0 4px; font-size: 1rem; font-weight: 500; }
    summary { display: list-item; cursor: pointer; padding-block: 10px; min-height: 24px; overflow-wrap: anywhere; }
    .item { border-bottom: 1px solid var(--mat-sys-outline-variant); padding-block: 4px; }
    .collection { display: flex; align-items: center; gap: 8px; }
    .c-text { flex: 1 1 auto; min-width: 0; }
    .c-name { display: block; overflow-wrap: anywhere; }
    .collection button { flex: none; }
    .why { display: block; font-size: .8rem; line-height: 1.3; white-space: normal; }
    .wrap { overflow-x: auto; }
    table { border-collapse: collapse; font-size: .85rem; }
    th, td { padding: 4px 8px; text-align: left; white-space: nowrap; font-variant-numeric: tabular-nums; border-bottom: 1px solid var(--mat-sys-outline-variant); }
    th { font-weight: 500; color: var(--mat-sys-on-surface-variant); }
    /* Der Name bleibt beim Wischen stehen (Seitenfläche als Grund, sonst scheinen die Zahlen durch). */
    th:first-child, td:first-child { position: sticky; left: 0; z-index: 1; max-width: min(176px, 45vw); overflow: hidden; text-overflow: ellipsis;
      background: var(--mat-sys-surface); }
    .num { text-align: right; }
    .me td:first-child { font-weight: 500; }
    .leave { margin-block: 8px; }
  `],
})
export class WoodpeckerTogetherComponent implements OnInit {
  /** Trainings, die ein neuer Start archiviert. */
  readonly active = input.required<readonly WoodpeckerPlan[]>();
  readonly started = output<WoodpeckerPlan>();
  private readonly service = inject(WoodpeckerService);
  private readonly matDialog = inject(MatDialog);
  private readonly confirm = inject(ConfirmService);
  private readonly snackbar = inject(SnackbarService);
  private readonly translate = inject(TranslateService);

  readonly challenges = signal<WoodpeckerChallenges>({ invites: [], running: [] });
  readonly collections = signal<WoodpeckerCollection[]>([]);
  readonly details = signal<Record<number, WoodpeckerChallengeDetail>>({});
  readonly busy = signal(false);

  ngOnInit(): void { this.reload(); }
  reload(): void {
    this.service.getCollections().subscribe({ next: c => this.collections.set(c), error: () => { /* Stand bleibt */ } });
    this.service.getChallenges().subscribe({ next: c => this.challenges.set(c), error: () => { /* Stand bleibt */ } });
  }

  open(c: WoodpeckerRunning, isOpen: boolean): void {
    if (isOpen) this.service.getChallenge(c.id).subscribe({ next: d => this.details.update(m => ({ ...m, [c.id]: d })), error: err => this.warn(err) });
  }

  /** Vor der Annahme steht, was die anderen sehen und welches Training ins Archiv wandert. */
  accept(i: WoodpeckerInvite): void {
    this.confirmStart('woodpecker.share.acceptConfirm', { n: i.count }, 'woodpecker.share.accept', archive => this.service.acceptChallenge(i.id, archive));
  }

  start(c: WoodpeckerCollection): void {
    this.confirmStart('woodpecker.share.startConfirm', { name: c.name, n: c.playable }, 'woodpecker.share.start', archive => this.service.startCollection(c.id, archive));
  }

  decline(i: WoodpeckerInvite, keep: boolean): void { this.run(this.service.declineChallenge(i.id, keep)); }

  leave(c: WoodpeckerRunning): void {
    this.confirm.ask(c.isOwner ? 'woodpecker.share.leaveOwnerConfirm' : 'woodpecker.share.leaveConfirm', {}, { confirm: this.translate.instant('woodpecker.share.leave') })
      .subscribe(ok => { if (ok) this.run(this.service.leaveChallenge(c.id)); });
  }

  remove(c: WoodpeckerCollection): void {
    this.confirm.ask('woodpecker.share.deleteConfirm', { name: c.name }).subscribe(ok => { if (ok) this.run(this.service.deleteCollection(c.id)); });
  }

  dialog(mode: WoodpeckerShareDialogData['mode'], collection: WoodpeckerCollection): void {
    this.matDialog.open(WoodpeckerShareDialogComponent, { data: { mode, collection }, width: '480px', maxWidth: '94vw', autoFocus: 'dialog' })
      .afterClosed().subscribe(changed => { if (changed) { this.details.set({}); this.reload(); } });
  }

  clock(seconds: number): string { return formatSecondsClock(seconds); }

  private confirmStart(key: string, params: Record<string, unknown>, button: string, call: (archive: boolean) => Observable<WoodpeckerPlan>): void {
    const names = this.active().map(p => p.name).join(', ');
    const text = this.translate.instant(key, params) + (names ? ' ' + this.translate.instant('woodpecker.create.archiveNote', { name: names }) : '');
    this.confirm.ask(text, undefined, { confirm: this.translate.instant(names ? 'woodpecker.create.submitArchive' : button) })
      .subscribe(ok => { if (ok) this.run(call(!!names), plan => this.started.emit(plan)); });
  }

  private run<T>(call: Observable<T>, then?: (value: T) => void): void {
    this.busy.set(true);
    call.subscribe({
      next: value => { this.busy.set(false); then?.(value); this.reload(); },
      error: err => { this.busy.set(false); this.warn(err); this.reload(); },
    });
  }

  private warn(err: unknown): void { this.snackbar.warn(apiErrorText(err, this.translate, 'woodpecker.saveFailed')); }
}
