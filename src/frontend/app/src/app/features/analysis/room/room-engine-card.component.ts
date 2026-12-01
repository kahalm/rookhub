import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatCardModule } from '@angular/material/card';
import { MatIconModule } from '@angular/material/icon';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { TranslatePipe } from '@ngx-translate/core';
import { HelpHintComponent } from '../../../shared/help-hint/help-hint.component';
import { SanPipe } from '../../../shared/chess/san.pipe';
import { EngineDisplayLine, uciLineToSan } from '../engine-lines.util';
import type { AnalysisLine } from '../analysis-engine.service';
import { RoomEngineLevel, SharedEngineLine, SharedEngineLines } from './analysis-room.models';

/** Bewertungstext einer geteilten Linie („+0.31“, „#-3“) — wie die eigene Engine-Karte. */
export function sharedEvalText(l: SharedEngineLine): string {
  if (l.mate != null) return '#' + l.mate;
  const v = (l.cp ?? 0) / 100;
  return (v > 0 ? '+' : '') + v.toFixed(2);
}

/** Geteilte Linien in die Form der eigenen Engine (für Pfeile und Bewertungsbalken). */
export function sharedToAnalysisLines(s: SharedEngineLines): AnalysisLine[] {
  return s.lines.map((l, i) => ({
    multipv: i + 1, depth: s.depth, scoreType: l.mate != null ? 'mate' as const : 'cp' as const,
    score: l.mate ?? l.cp ?? 0, evalText: sharedEvalText(l), pvUci: l.pv,
  }));
}

/** Geteilte Linien als Zeilen der Karte (SAN ab der Stellung, auf der der Empfänger gerade steht — dieselbe). */
export function sharedDisplayLines(fen: string, s: SharedEngineLines, maxPlies = 12): EngineDisplayLine[] {
  return s.lines.map(l => ({
    evalText: sharedEvalText(l),
    positive: l.mate != null ? l.mate > 0 : (l.cp ?? 0) >= 0,
    san: uciLineToSan(fen, l.pv, maxPlies),
  }));
}

/** Eigene Engine-Ausgabe in die Form zum Teilen (höchstens fünf Linien, je 24 Halbzüge — wie der Server). */
export function toSharedLines(lines: readonly AnalysisLine[]): SharedEngineLine[] {
  return lines.slice(0, 5).filter(l => l.pvUci.length > 0).map(l => ({
    ...(l.scoreType === 'mate' ? { mate: l.score } : { cp: Math.round(l.score) }), pv: l.pvUci.slice(0, 24),
  }));
}

/**
 * Engine im Analyseraum (Phase 3) — alles, was über die eigene Engine-Karte hinausgeht:
 * - Leitung/Besitz: Engine-Stufe für alle anderen („Frei“, „Nur Bewertung“, „Aus“);
 * - Leitung: „Meine Engine zeigen“ (die eigene Ausgabe geht gedrosselt an alle);
 * - alle anderen: die geteilten Linien als „Engine von X“ (nur zur selben Stellung) bzw. der Hinweis, dass die Engine aus ist.
 * Reine Darstellung; die Raumseite schickt die Operationen.
 */
@Component({
  selector: 'app-room-engine-card',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonToggleModule, MatCardModule, MatIconModule, MatSlideToggleModule, TranslatePipe, HelpHintComponent, SanPipe],
  template: `
    @if (canSetLevel() || canShare() || shared() || sharingElsewhere() || level() !== 'free') {
      <mat-card class="room-engine-card"><mat-card-content>
        @if (canSetLevel()) {
          <div class="level-row">
            <span class="level-label" id="room-engine-level">{{ 'analysisRoom.engine.level' | translate }}</span>
            <mat-button-toggle-group class="level" [value]="level()" (change)="levelChange.emit($event.value)"
                                     aria-labelledby="room-engine-level">
              <mat-button-toggle value="free">{{ 'analysisRoom.engine.free' | translate }}</mat-button-toggle>
              <mat-button-toggle value="eval">{{ 'analysisRoom.engine.eval' | translate }}</mat-button-toggle>
              <mat-button-toggle value="off">{{ 'analysisRoom.engine.off' | translate }}</mat-button-toggle>
            </mat-button-toggle-group>
            <app-help-hint [text]="'analysisRoom.engine.levelHint' | translate" />
          </div>
        } @else if (level() !== 'free') {
          <p class="locked" role="status"><mat-icon aria-hidden="true">lock</mat-icon>
            {{ (level() === 'off' ? 'analysisRoom.engine.lockedOff' : 'analysisRoom.engine.lockedEval') | translate }}</p>
        }
        @if (canShare()) {
          <mat-slide-toggle class="share-toggle" [checked]="sharing()" [disabled]="!ownEngineOn()" (change)="shareChange.emit($event.checked)">
            {{ 'analysisRoom.engine.share' | translate }}
          </mat-slide-toggle>
          <p class="hint">{{ (ownEngineOn() ? 'analysisRoom.engine.shareHint' : 'analysisRoom.engine.shareNeedsEngine') | translate }}</p>
        }
        @if (shared(); as s) {
          <h2 class="card-title">
            {{ 'analysisRoom.engine.sharedTitle' | translate: { name: s.name || '?' } }}
            <span class="depth">{{ 'analysis.depth' | translate }} {{ s.depth }}</span>
          </h2>
          <div class="lines">
            @for (l of lines(); track $index; let i = $index) {
              <div class="line-row">
                <span class="line-no" aria-hidden="true">{{ i + 1 }}</span>
                <span class="line-eval" [class.neg]="!l.positive">{{ l.evalText }}</span>
                <span class="line-san">{{ l.san | san:'text' }}</span>
              </div>
            }
          </div>
          <p class="hint">{{ 'analysisRoom.engine.sharedHint' | translate }}</p>
        } @else if (sharingElsewhere()) {
          <p class="hint">{{ 'analysisRoom.engine.sharedElsewhere' | translate }}</p>
        }
      </mat-card-content></mat-card>
    }
  `,
  styles: [`
    :host { display: block; }
    .level-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 8px; }
    .level-label { font-weight: 500; }
    .locked { display: flex; align-items: center; gap: 6px; margin: 0 0 4px; }
    .share-toggle { display: block; }
    .hint { margin: 4px 0 0; color: var(--mat-sys-on-surface-variant); font-size: 0.875rem; }
    .card-title { font-size: 1rem; margin: 8px 0 4px; display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; }
    .depth { font-size: 0.8rem; font-weight: 400; color: var(--mat-sys-on-surface-variant); }
    .lines { display: flex; flex-direction: column; gap: 4px; }
    .line-row { display: flex; gap: 8px; font-size: .9rem; }
    .line-no { flex: 0 0 auto; min-width: 16px; font-weight: 700; color: var(--mat-sys-on-surface-variant); font-variant-numeric: tabular-nums; }
    .line-eval { font-weight: 700; min-width: 48px; font-variant-numeric: tabular-nums; color: var(--rh-success); }
    .line-eval.neg { color: var(--rh-error); }
    .line-san { font-family: 'Courier New', monospace; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  `],
})
export class RoomEngineCardComponent {
  readonly level = input<RoomEngineLevel>('free');
  readonly canSetLevel = input(false);
  readonly canShare = input(false);
  readonly sharing = input(false);
  readonly ownEngineOn = input(false);
  /** Geteilte Linien eines anderen zu DIESER Stellung (sonst `null`). */
  readonly shared = input<SharedEngineLines | null>(null);
  readonly lines = input<EngineDisplayLine[]>([]);
  /** Jemand teilt, aber zu einer anderen Stellung. */
  readonly sharingElsewhere = input(false);
  readonly levelChange = output<RoomEngineLevel>();
  readonly shareChange = output<boolean>();
}
