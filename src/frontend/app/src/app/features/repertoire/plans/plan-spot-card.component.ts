import { ChangeDetectionStrategy, Component, computed, inject, input } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { ChessBoardComponent } from '../../../shared/pgn-viewer/chess-board.component';
import { SanPipe } from '../../../shared/chess/san.pipe';
import { CountPipe } from '../../../shared/format/count';
import { IconLabelDirective } from '../../../shared/icon-label/icon-label.directive';
import { PlanChapter, PlanSpot } from './plans.models';
import { PlanPins } from './plan-pins.store';
import { fenAt, lastMoveAt, sequence } from './plans.util';

/**
 * Eine Belegstelle als Karte: kleines Brett nach dem Zug, die Zugfolge ab dem gemeinsamen Anfang (der Zug selbst
 * hervorgehoben), darunter Linienzahl und Name der ersten Linie. Auf der Seite „Pläne“ trägt sie den Knopf „Anpinnen“.
 */
@Component({
  selector: 'app-plan-spot-card',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [ChessBoardComponent, SanPipe, CountPipe, TranslatePipe, MatButtonModule, MatIconModule, IconLabelDirective],
  template: `
    <div class="board">
      <app-chess-board [fen]="spotFen()" [lastMove]="lastMove()" [flipped]="chapter().color === 'b'" fullscreenMode="none" />
    </div>
    <div class="seq">
      @if (from() > 0) { <span class="lead">… </span> }
      @for (p of parts(); track p.ply) {
        <span [class.hit]="p.ply === spot().ply">{{ p.text }}{{ p.san | san }}</span>{{ ' ' }}
      }
    </div>
    <div class="foot rh-dots">
      <span class="n">{{ (spot().lines === 1 ? 'plans.linesOne' : 'plans.lines') | translate: { count: spot().lines | count } }}</span>
      @let name = lineName() || ('repertoire.lines.lineN' | translate: { n: lineNumber() });
      @let shown = variation() ? ('plans.variationOf' | translate: { name }) : name;
      <span class="line"><span class="name" [attr.title]="shown">{{ shown }}</span></span>
    </div>
    @if (pins) {
      <button mat-icon-button type="button" class="pin" [class.on]="pins.isAt(spot())" [attr.aria-pressed]="pins.isAt(spot())"
              [disabled]="pins.full && !pins.isPinned(spot())" (click)="pins.toggle(spot())"
              [appIconLabel]="(pins.isAt(spot()) ? 'plans.pins.unpin' : pins.full && !pins.isPinned(spot()) ? 'plans.pins.full' : 'plans.pins.pin') | translate">
        <mat-icon>push_pin</mat-icon>
      </button>
    }
  `,
  styles: [`
    :host {
      display: flex; flex-direction: column; min-width: 0; padding: 8px; border-radius: 12px;
      background: var(--mat-sys-surface-container); position: relative;
    }
    .board { width: 100%; aspect-ratio: 1; }
    .board app-chess-board { display: block; width: 100%; }
    .seq { margin-top: 6px; font-size: 13px; line-height: 1.5; overflow-wrap: anywhere; }
    .lead { color: color-mix(in srgb, var(--rh-ink) 60%, transparent); }
    .hit {
      padding: 0 4px; border-radius: 4px; font-weight: 600;
      background: color-mix(in srgb, var(--rh-accent) 22%, transparent);
    }
    .foot {
      flex-wrap: nowrap; margin-top: auto; padding-top: 6px; font-size: 12px;
      color: color-mix(in srgb, var(--rh-ink) 60%, transparent);
    }
    .foot { padding-right: 40px; min-height: 26px; }
    /* 4 px Abstand: Die Tippfläche (48 px) ragt so weit über den Knopf (40 px) und schöbe am Handy sonst die Seite quer. */
    .pin { position: absolute; right: 4px; bottom: 4px; --mat-icon-button-state-layer-size: 40px; padding: 8px; }
    .pin mat-icon { font-size: 20px; width: 20px; height: 20px; }
    .pin.on { color: var(--rh-accent); }
    .n { flex: none; }
    /* Der Trennpunkt hängt links außerhalb von .line; gekürzt wird deshalb erst innen. */
    .line { display: flex; }
    .name { min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  `],
})
export class PlanSpotCardComponent {
  readonly chapter = input.required<PlanChapter>();
  readonly spot = input.required<PlanSpot>();
  /** Nur auf der Seite „Pläne“ vorhanden; ohne sie ist die Karte reine Anzeige. */
  protected readonly pins = inject(PlanPins, { optional: true });

  readonly spotFen = computed(() => fenAt(this.chapter(), this.spot().line, this.spot().ply));
  readonly lastMove = computed(() => lastMoveAt(this.chapter(), this.spot().line, this.spot().ply));
  /** Erster gezeigter Halbzug: nach dem gemeinsamen Anfang, höchstens aber der Zug selbst. */
  readonly from = computed(() => Math.min(this.chapter().commonPlies, this.spot().ply));
  readonly parts = computed(() => sequence(this.chapter(), this.spot().line, this.from(), this.spot().ply));
  readonly lineName = computed(() => {
    const name = this.chapter().lines[this.spot().line]?.name ?? '';
    return name === '?' ? '' : name;
  });
  /** Nummer der Linie; liefert der Server sie (noch) nicht, zählt die Stelle im Kapitel — nie „Linie {{n}}“. */
  readonly lineNumber = computed(() => this.chapter().lines[this.spot().line]?.number ?? this.spot().line + 1);
  readonly variation = computed(() => this.chapter().lines[this.spot().line]?.variation === true);
}
