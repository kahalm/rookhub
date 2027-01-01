import { ChangeDetectionStrategy, Component, inject, input } from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import { KidsMoveService } from '../core/kids-move.service';

/**
 * Meldung nach dem Umzug auf die neue Adresse: ob die Sterne mitgekommen sind, und wenn nicht, wo sie liegen
 * (`KidsMoveService.notice`) — oder die Frage, ob sie dem angemeldeten Kind gehoeren. Ein Streifen unter der Kopfzeile, nie mitten im Spiel (`playing`).
 */
@Component({
  selector: 'kid-move-notice',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [TranslatePipe],
  template: `
    <!-- Der Rahmen steht immer: ein Vorleser meldet nur, was in einen schon vorhandenen Statusbereich kommt. -->
    <div role="status">
      @if (!playing() && move.notice(); as kind) {
        <div class="note" [class.good]="kind === 'done'">
          <span class="pic" aria-hidden="true">{{ kind === 'done' ? '🌟' : '🧳' }}</span>
          <span class="text">{{ 'kids.move.' + kind | translate: { name: move.name() } }}</span>
          @if (kind === 'failed' || kind === 'unsynced') {
            <button type="button" class="again" (click)="move.retry()">↻ {{ 'kids.retry' | translate }}</button>
          }
          @if (kind === 'whose' || kind === 'again') {
            <button type="button" class="again" (click)="move.reply(true)">{{ 'kids.move.yes' | translate }}</button>
            <button type="button" class="again" (click)="move.reply(false)">{{ 'kids.move.no' | translate }}</button>
          }
          <button type="button" class="close" (click)="move.dismiss()" [attr.aria-label]="'common.close' | translate"
            [title]="'common.close' | translate">✕</button>
        </div>
      }
    </div>
  `,
  styles: [`
    :host { display: block; padding: 0 16px; }
    .note {
      display: flex; flex-wrap: wrap; align-items: center; gap: 6px 12px; box-sizing: border-box; max-width: 640px;
      margin: 0 auto 8px; padding: 8px 8px 8px 16px; border-radius: 24px; background: var(--kid-info-bg); color: #1f2d3d;
      box-shadow: 0 4px 0 var(--kid-shadow); font-size: 1.05rem; font-weight: 700; line-height: 1.3;
    }
    .note.good { background: var(--kid-good-bg); color: var(--kid-good-fg); }
    .pic { flex: none; font-size: 1.6rem; line-height: 1; }
    .text { flex: 1 1 180px; min-width: 0; overflow-wrap: anywhere; }
    .again, .close { flex: none; font: inherit; cursor: pointer; min-height: 44px; border: 0; border-radius: 999px; }
    .again { padding: 0 18px; background: var(--kid-title); color: #fff; }
    .close { width: 44px; background: none; color: inherit; }
    .again:focus-visible, .close:focus-visible { outline: 3px solid var(--kid-title); outline-offset: 2px; }
    @media print { :host { display: none; } }
  `],
})
export class KidsMoveNoticeComponent {
  protected readonly move = inject(KidsMoveService);
  /** Mitten im Spiel: nicht zeigen, das Brett bliebe sonst nicht, wo es ist. */
  readonly playing = input(false);
}
