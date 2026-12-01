import { ChangeDetectionStrategy, Component, OnChanges, OnDestroy, SimpleChanges, inject, input, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { Chess } from 'chess.js';
import { Subscription } from 'rxjs';
import { AnalysisEngineService, AnalysisState } from './analysis-engine.service';
import { evalBar, terminalStateOf } from './analysis-readout';

/** Rechentiefe der Bewertung auf Knopfdruck: kurz und fest, damit die Zahl rasch kommt (Stockfish im Browser < 1–2 s). */
export const EVAL_PEEK_DEPTH = 14;
/** Spätestens dann gilt die bis dahin tiefste Zeile (langsame Geräte, z. B. E-Ink-Tablets). */
export const EVAL_PEEK_MAX_MS = 6000;

/** Ergebnis: Zahl („+0.35“, „#3“, „1-0“) und Anteil von Weiß an der Leiste. */
export interface EvalPeekResult { fen: string; text: string; whiteHeight: number; failed?: boolean; }

/**
 * „Bewertung zeigen“ (Training, Wunsch 2026-12-01): NUR die Bewertung der aktuellen Stellung — Zahl bzw. Matt-in-n und ein
 * Balken, keine Linien, kein Bestzug, keine Pfeile. Gilt nur für diese eine Stellung: ändert sich `fen`, ist sie wieder weg,
 * und für die nächste muss man erneut drücken. Eigene, kurze Suche ({@link EVAL_PEEK_DEPTH}) auf einer EIGENEN lokalen
 * Engine-Instanz — unabhängig davon, ob die Engine-Karte an ist. Im Analyseraum sieht sie nur, wer gedrückt hat (nichts geht
 * an den Server).
 */
@Component({
  selector: 'app-eval-peek',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatIconModule, MatProgressSpinnerModule, TranslatePipe],
  template: `
    @if (result(); as r) {
      <div class="peek-result" role="status" [attr.aria-label]="('analysis.evalPeek.result' | translate) + ' ' + r.text">
        <span class="peek-text">{{ r.text }}</span>
        @if (!r.failed) {
          <span class="peek-bar" aria-hidden="true"><span class="peek-white" [style.width.%]="r.whiteHeight"></span></span>
        }
      </div>
    } @else {
      <button mat-stroked-button type="button" class="peek-btn" [disabled]="loading() || !fen()" (click)="show()">
        @if (loading()) {
          <mat-progress-spinner mode="indeterminate" diameter="18" class="peek-spin" />
        } @else {
          <mat-icon>balance</mat-icon>
        }
        {{ (loading() ? 'analysis.evalPeek.loading' : 'analysis.evalPeek.show') | translate }}
      </button>
    }
  `,
  styles: [`
    :host { display: inline-flex; align-items: center; --peek-white: rgb(245 245 245); --peek-black: rgb(58 58 58); }
    .peek-btn mat-progress-spinner { display: inline-block; vertical-align: middle; margin-right: 6px; }
    .peek-result { display: inline-flex; align-items: center; gap: 10px; min-height: 40px; }
    .peek-text { font-weight: 600; font-variant-numeric: tabular-nums; min-width: 5ch; }
    .peek-bar { position: relative; display: inline-block; width: 120px; height: 10px; border-radius: 3px; overflow: hidden;
      background: var(--peek-black); border: 1px solid var(--mat-sys-outline); box-sizing: border-box; }
    .peek-white { position: absolute; left: 0; top: 0; bottom: 0; background: var(--peek-white); }
  `],
})
export class EvalPeekComponent implements OnChanges, OnDestroy {
  private readonly translate = inject(TranslateService);
  readonly fen = input<string>('');
  readonly loading = signal(false);
  readonly result = signal<EvalPeekResult | null>(null);

  /** Eigene Engine-Instanz (keine DI-Abhängigkeiten, wie der Vergleichsmodus) — Tests ersetzen sie. */
  createEngine: () => AnalysisEngineService = () => new AnalysisEngineService();
  private engine?: AnalysisEngineService;
  private sub?: Subscription;
  private timer?: ReturnType<typeof setTimeout>;
  private best: AnalysisState | null = null;

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['fen'] && changes['fen'].previousValue !== changes['fen'].currentValue) this.reset();
  }

  /** Bewertung der aktuellen Stellung holen. */
  show(): void {
    const fen = this.fen();
    if (!fen || this.loading()) return;
    let c: Chess;
    try { c = new Chess(fen); } catch { return; }
    if (c.moves().length === 0) {
      // Matt/Patt: das Ergebnis steht fest, keine Suche
      const bar = evalBar(null, terminalStateOf(c));
      this.result.set({ fen, text: bar.evalText, whiteHeight: bar.whiteHeight });
      return;
    }
    this.loading.set(true);
    this.best = null;
    const engine = this.engine ??= this.createEngine();
    engine.setDepth(EVAL_PEEK_DEPTH);
    engine.setMultiPv(1);
    this.sub?.unsubscribe();
    this.sub = engine.analysis$.subscribe(s => this.onState(fen, s));
    this.timer = setTimeout(() => this.finish(fen), EVAL_PEEK_MAX_MS);
    void engine.analyze(fen).catch(() => this.fail());
  }

  private onState(fen: string, s: AnalysisState): void {
    if (s.fen !== fen || fen !== this.fen()) return;
    if (s.lines.length > 0) this.best = s;
    if ((s.lines.length > 0 && s.depth >= EVAL_PEEK_DEPTH) || (!s.running && s.lines.length > 0)) this.finish(fen);
  }

  private finish(fen: string): void {
    clearTimeout(this.timer);
    this.sub?.unsubscribe();
    this.sub = undefined;
    this.engine?.stop();
    this.loading.set(false);
    const line = this.best?.lines[0];
    if (!line || fen !== this.fen()) {
      if (!line) this.fail();
      return;
    }
    const bar = evalBar(line, null);
    this.result.set({ fen, text: bar.evalText, whiteHeight: bar.whiteHeight });
  }

  private fail(): void {
    this.loading.set(false);
    this.result.set({ fen: this.fen(), text: this.translate.instant('analysis.evalPeek.failed'), whiteHeight: 50, failed: true });
  }

  /** Andere Stellung: Bewertung weg, laufende Suche abbrechen. */
  private reset(): void {
    clearTimeout(this.timer);
    this.sub?.unsubscribe();
    this.sub = undefined;
    if (this.loading()) this.engine?.stop();
    this.loading.set(false);
    this.result.set(null);
    this.best = null;
  }

  ngOnDestroy(): void {
    this.reset();
    this.engine?.destroy();
  }
}
