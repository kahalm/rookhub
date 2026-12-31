import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { IconLabelDirective } from '../../../shared/icon-label/icon-label.directive';
import { RoomSettings } from './room-rules';

/** Leiste über dem Raum: wie viele da sind, welche Regeln gelten, Link, Regeln ändern, Beenden. */
@Component({
  selector: 'app-room-bar',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatIconModule, TranslatePipe, IconLabelDirective],
  template: `
    <section class="bar" [attr.aria-label]="'analysisRoom.title' | translate">
      <mat-icon aria-hidden="true">groups</mat-icon>
      <div class="text">
        <b role="status">{{ (people() === 1 ? 'analysisRoom.bar.openOne' : 'analysisRoom.bar.open') | translate: { count: people() } }}</b>
        @let s = settings();
        <small class="rules rh-dots">
          <span>{{ (s.lead === 'all' ? 'analysisRoom.bar.lead.all' : s.lead === 'me' ? 'analysisRoom.youLead' : leader() ? 'analysisRoom.leader' : 'analysisRoom.noLeader') | translate: { name: leader() } }}</span>
          <span>{{ 'analysisRoom.bar.follow.' + s.follow | translate }}</span>
          <span>{{ 'analysisRoom.bar.engine.' + s.engine | translate }}</span>
          <span>{{ 'analysisRoom.bar.write.' + s.write | translate }}</span>
        </small>
      </div>
      <div class="actions">
        <button mat-icon-button type="button" class="share-btn" (click)="share.emit()" [appIconLabel]="'analysisRoom.shareButton' | translate"><mat-icon>link</mat-icon></button>
        @if (canManage()) {
          <button mat-icon-button type="button" class="rules-btn" (click)="rules.emit()" [appIconLabel]="'analysisRoom.rules.change' | translate"><mat-icon>rule</mat-icon></button>
        }
        @if (canEnd()) { <button mat-stroked-button type="button" class="end-btn" (click)="end.emit()">{{ 'analysisRoom.end.button' | translate }}</button> }
      </div>
    </section>
  `,
  styles: [`
    :host { display: block; }
    .bar { display: flex; align-items: center; gap: 12px; margin-bottom: 12px; padding: 8px 12px; border-radius: 8px;
      background: var(--mat-sys-surface-container-high); color: var(--mat-sys-on-surface); border-inline-start: 4px solid var(--rh-accent); }
    .bar > mat-icon { flex: none; }
    .text { flex: 1 1 0; min-width: 0; }
    .rules { font-size: 0.8125rem; color: var(--mat-sys-on-surface-variant); }
    .actions { flex: none; display: flex; align-items: center; gap: 4px; }
    @media (max-width: 599px) {
      .bar { flex-wrap: wrap; gap: 4px 12px; }
      .actions { width: 100%; justify-content: flex-end; }
    }
  `],
})
export class RoomBarComponent {
  readonly people = input.required<number>();
  readonly settings = input.required<RoomSettings>();
  readonly leader = input<string | null>(null);
  readonly canManage = input(false);
  readonly canEnd = input(false);
  readonly share = output<void>();
  readonly rules = output<void>();
  readonly end = output<void>();
}
