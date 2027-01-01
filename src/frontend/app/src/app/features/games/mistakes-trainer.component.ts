import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, EventEmitter, HostListener, Input, Output, inject, input } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { RouterLink } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { buildStagedHints, classifyMoveFromFen } from '../puzzles/puzzle-hints.util';
import { EvalScore, MOVE_CLASS_COLORS, MoveClass, formatEval } from './game-review.util';
import { Mistake } from './mistakes.util';
import { MistakesSession, TriedRating } from './mistakes-session';
import { MarkPositionButtonComponent } from '../../shared/mark-position/mark-position-button.component';
import { MarkOrigin } from '../../shared/mark-position/marked-positions.service';
import { IconLabelDirective } from '../../shared/icon-label/icon-label.directive';
import { ClubMistakeComparison, MistakeComparisonComponent } from './mistake-comparison.component';
import { LiveMove } from './live-engine-session';
import { MistakeLiveEvalComponent } from './mistake-live-eval.component';
import { isBoardHotkey } from '../../shared/keyboard.util';
import { SanPipe } from '../../shared/chess/san.pipe';
import { localizeSan } from '../../shared/chess/keyboard-move.util';
import { sanNotation } from '../../shared/chess/san-notation';
import { isFirstKey } from '../../shared/shortcuts/shortcuts';
import { offerShortcuts } from '../../shared/shortcuts/shortcut.service';
import { ShortcutKeyPipe } from '../../shared/shortcuts/shortcut-key.pipe';
import { contrastText } from '../../shared/contrast-text.util';
import { formatDecimal } from '../../shared/format/count';

/**
 * „Eigene Fehler nachspielen" — die Leiste am Brett der Partie-Seite (seit 0.969.0 am breiten Bildschirm RECHTS
 * daneben, am Handy darunter): Aufgabe, Rückmeldung, Knöpfe. Gespielt wird auf dem Brett der Seite selbst (gleiche Größe, gleiches Thema); den Zustand hält
 * {@link MistakesSession}, die Seite bindet ihr Brett daran. Bis 0.518.0 war der Trainer ein Dialog mit
 * eigenem, kleinem Brett — gewünscht 2026-09-24: „verwende das gleiche Brett wie die Analyse".
 */
@Component({
  selector: 'app-mistakes-trainer',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.Default,
  imports: [NgTemplateOutlet, IconLabelDirective, MatButtonModule, MatIconModule, MatTooltipModule, RouterLink, ShortcutKeyPipe, TranslatePipe, SanPipe, MarkPositionButtonComponent, MistakeComparisonComponent, MistakeLiveEvalComponent],
  template: `
    <ng-template #closeButton>
      <button mat-icon-button class="close" (click)="closed.emit()"
              [appIconLabel]="'common.close' | translate">
        <mat-icon>close</mat-icon>
      </button>
    </ng-template>
    @if (!closeInHead()) {
      <div class="top">
        <div class="top-main">
          @if (showTitle()) { <span class="title">{{ (title || 'games.mistakes.title') | translate: titleParams }}</span> }
          @if (session.bothSides) {
            <span class="sides">
              @for (s of SIDES; track s) {
                <button mat-button [class.active]="session.side() === s" [attr.aria-pressed]="session.side() === s" (click)="session.chooseSide(s)">
                  {{ ('games.review.' + s) | translate }} ({{ (s === 'white' ? session.bySide.white : session.bySide.black).length }})
                </button>
              }
            </span>
          }
        </div>
        <ng-container *ngTemplateOutlet="closeButton" />
      </div>
    }

    @if (session.list().length === 0) {
      <p class="empty-state">{{ 'games.mistakes.none' | translate }}</p>
    } @else if (session.phase() === 'done') {
      <p class="summary">{{ 'games.mistakes.summary' | translate: { solved: session.solved(), total: session.list().length } }}</p>
      <div class="actions">
        <button mat-stroked-button (click)="session.restart()"><mat-icon>replay</mat-icon> {{ 'games.mistakes.again' | translate }}</button>
        <button mat-flat-button color="primary" class="forward" (click)="closed.emit()">{{ 'common.close' | translate }}</button>
      </div>
    } @else if (session.current(); as m) {
      <div class="head">
        <div class="head-main">
          <span class="progress">{{ 'games.mistakes.progress' | translate: { current: session.index() + 1, total: session.list().length } }}</span>
          <span class="badge" [style.background]="color(m.cls)" [style.color]="ink(m.cls)">{{ ('games.review.class.' + m.cls) | translate }}</span>
          <span class="evals">{{ fmt(m) }}</span>
        </div>
        <!-- „+" (0.749.0): die Aufgabenstellung als besonders gute Stellung markieren — mit der Lösung. -->
        <app-mark-position-button class="mark" [fen]="m.fenBefore" [origin]="origin(m)" />
        @if (closeInHead()) { <ng-container *ngTemplateOutlet="closeButton" /> }
      </div>
      <!-- Sammlung über mehrere Partien (0.748.0): aus welcher Partie die Aufgabe stammt — öffnet sie in einem neuen Tab. -->
      @if (m.gameLabel && m.gameId) {
        <a class="game" [routerLink]="['/games', m.gameId]" [queryParams]="{ ply: m.ply }" target="_blank" rel="noopener">{{ m.gameLabel }}</a>
      }

      <p class="prompt" [class.right]="session.phase() === 'right'" [class.wrong]="session.phase() === 'wrong'">
        @switch (session.phase()) {
          @case ('ask') { {{ 'games.mistakes.prompt' | translate: { san: (m.playedSan | san) } }} }
          @case ('checking') { {{ 'games.mistakes.checking' | translate: { san: (session.tried() | san) } }} }
          @case ('wrong') { {{ 'games.mistakes.wrong' | translate: { san: (session.tried() | san) } }} }
          @case ('right') {
            @if (session.foundBest()) { {{ 'games.mistakes.right' | translate: { san: (m.bestSan | san) } }} }
            @else { {{ 'games.mistakes.rightEquivalent' | translate: { san: (session.foundSan() | san), best: (m.bestSan | san) } }} }
          }
          @case ('shown') { {{ 'games.mistakes.shown' | translate: { san: (m.bestSan | san) } }} }
        }
      </p>
      @if (session.phase() === 'right' && session.foundByEngine()) {
        <p class="cost">{{ 'games.mistakes.checkedByEngine' | translate }}</p>
      }
      <!-- Tipps wie beim Puzzle (seit 0.526.2): Zugart → Figur → Zug, Stufe für Stufe. -->
      @if (session.hintLevel() > 0) {
        <ol class="hint-list">
          @for (h of hints(m).slice(0, session.hintLevel()); track $index) { <li>{{ h }}</li> }
        </ol>
      }
      @if (session.phase() === 'wrong' && session.checkFailed()) {
        <p class="cost">{{ 'games.mistakes.checkFailed' | translate }}</p>
      }
      @if (session.phase() === 'wrong') {
        <!-- Je Fall Zahlen aus EINER Rechnung (0.972.1) und dahinter, aus wessen Sicht sie zu lesen sind. -->
        @if (session.triedRating(); as r) {
          @let line = triedLine(r);
          <p class="cost tried-eval">{{ line.key | translate: line.params }}
            <!-- Nicht unter den Kandidaten (1.000.0): die Browser-Engine rechnet die Stellung nach dem Zug, live und
                 als schwache Analyse benannt; ohne Engine bleibt die Zeile ohne Wert. -->
            @if (r.kind === 'bound') { <app-mistake-live-eval class="live" [fen]="session.boardFen()" /> }
            <span class="eval-view">{{ (m.white ? 'games.mistakes.evalViewWhite' : 'games.mistakes.evalViewBlack') | translate }}
              @if (hasMate(r)) { {{ 'games.mistakes.evalViewMate' | translate }} }</span>
          </p>
        }
      }
      @if (session.phase() === 'right' || session.phase() === 'shown') {
        @if (others(m); as rest) {
          <p class="cost">{{ 'games.mistakes.alsoGood' | translate: { moves: rest } }}</p>
        }
        <p class="cost">{{ 'games.mistakes.cost' | translate: { san: (m.playedSan | san), percent: lost(m) } }}</p>
        <!-- Vereinspartie (0.908.0): erst NACH dem Urteil der Vergleich Partiezug ↔ bester Zug (vorher verriete er die Lösung). -->
        @if (comparisons) {
          <app-mistake-comparison [entry]="comparisons.get(m.ply) ?? null" [clubGameId]="clubGameId" [ownGameId]="ownGameId()" (showLine)="showLine.emit($event)" />
        }
      }

      <div class="actions">
        @if (session.phase() === 'wrong') {
          <!-- Leertaste = „Nochmal“ (0.969.0); der Tastenname steht im Tooltip (DESIGN 5.11: kein Dauertext, am Handy nichts). -->
          <button mat-stroked-button class="retry" (click)="session.retry()" [matTooltip]="'games.mistakes.retryKey' | translate: { key: 'advance' | shortcutKey }">
            <mat-icon>refresh</mat-icon> {{ 'games.mistakes.retry' | translate }}
          </button>
        }
        <!-- Nach dem Urteil (daneben, gezeigt oder gefunden): frei weiterrechnen mit der Live-Engine, bis zur nächsten
             Aufgabe (seit 0.526.2, gewünscht 2026-09-24). -->
        @if (analyzable && (session.phase() === 'wrong' || session.phase() === 'shown' || session.phase() === 'right')) {
          <button mat-stroked-button class="analyze" [class.on]="analyzing" (click)="analyze.emit()">
            <mat-icon>memory</mat-icon> {{ 'games.mistakes.analyze' | translate }}
          </button>
        }
        @if ((session.phase() === 'ask' || session.phase() === 'wrong') && session.hintLevel() < hints(m).length) {
          <button mat-stroked-button class="hint" (click)="session.showHint(hints(m).length)">
            <mat-icon>lightbulb</mat-icon>
            {{ (session.hintLevel() === 0 ? 'solver.hints.show' : 'solver.hints.next') | translate }}
            ({{ session.hintLevel() + 1 }}/{{ hints(m).length }})
          </button>
        }
        <!-- „Diesen Fehler nicht mehr zeigen" (0.748.0, Wunsch: „ich lerne nichts davon") — nur bei der eigenen Partie. -->
        @if (session.canDismiss && session.phase() !== 'checking') {
          <button mat-button class="dismiss" (click)="session.dismiss()" [matTooltip]="'games.mistakes.dismissHint' | translate">
            <mat-icon>visibility_off</mat-icon> {{ 'games.mistakes.dismiss' | translate }}
          </button>
        }
        @if (session.phase() === 'ask' || session.phase() === 'wrong' || session.phase() === 'checking') {
          <button mat-button (click)="session.showSolution()">{{ 'games.mistakes.show' | translate }}</button>
          <button mat-button class="forward" (click)="session.next()">{{ 'games.mistakes.skip' | translate }}</button>
        } @else {
          <button mat-flat-button color="primary" class="forward" (click)="session.next()">
            {{ (session.last() ? 'games.mistakes.finish' : 'common.next') | translate }}
          </button>
        }
      </div>
    }
  `,
  styles: [`
    :host {
      display: block; width: 100%; box-sizing: border-box; padding: 6px 12px 10px;
      border: 1px solid color-mix(in srgb, currentColor 14%, transparent); border-radius: 6px;
    }
    .top { display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: 4px 10px; }
    .top-main { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 10px; min-width: 0; }
    .title { display: flex; align-items: center; min-height: 40px; font-weight: 600; }   /* so hoch wie das ✕ daneben */
    .sides { display: flex; gap: 2px; }
    .sides button { min-width: 0; padding: 0 8px; font-size: 0.8rem; }
    .sides button:not(.active), .dismiss { --mat-button-text-label-text-color: var(--mat-sys-on-surface-variant); }
    .sides button.active { font-weight: 600; }
    .close { align-self: start; flex: none; }
    .head { display: flex; align-items: center; gap: 4px 8px; font-size: 0.85rem; }
    .head-main { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; flex: 1 1 auto; min-width: 0; }
    .badge { padding: 1px 8px; border-radius: 10px; font-weight: 600; }
    .game { display: inline-block; margin-top: 2px; font-size: 0.8rem; color: inherit; opacity: 0.75; }
    .head .mark { flex: none; }
    .evals { font-variant-numeric: tabular-nums; color: color-mix(in srgb, var(--rh-ink) 70%, transparent); }
    .prompt { margin: 6px 0 0; }
    .prompt.right { color: var(--rh-success); font-weight: 500; }
    .prompt.wrong { color: var(--rh-error); }
    .cost { margin: 2px 0 0; font-size: 0.85rem; color: color-mix(in srgb, var(--rh-ink) 70%, transparent); }
    .eval-view { display: block; }
    .empty-state, .summary { margin: 8px 0; }
    .actions { display: flex; align-items: center; gap: 8px; margin-top: 8px; flex-wrap: wrap; }
    /* Weiter/Überspringen immer rechts — ein Abstandhalter ließ den umbrochenen Knopf nach links springen. */
    .forward { margin-left: auto; }
    .analyze.on { color: #42a5f5; border-color: #42a5f5; }
    .hint-list { margin: 6px 0 0; padding-left: 20px; font-size: 0.85rem; }
    .hint-list li { margin: 2px 0; }
  `],
})
export class MistakesTrainerComponent {
  readonly SIDES: readonly ('white' | 'black')[] = ['white', 'black'];
  private readonly translate = inject(TranslateService);
  /** Die drei Tipp-Stufen je Aufgabe — einmal gerechnet (die Vorlage fragt bei jeder Prüfung). */
  private readonly hintCache = new Map<string, string[]>();

  constructor() { offerShortcuts(() => this.session?.phase() === 'wrong' ? ['advance'] : []); }

  @Input({ required: true }) session!: MistakesSession;
  /** Training beenden — die Seite zeigt wieder die Partie. */
  @Output() closed = new EventEmitter<void>();
  /** Läuft gerade die Analyse dieser Aufgabe (Knopf hervorgehoben)? */
  @Input() analyzing = false;
  /** „Analysieren": die Seite macht das Brett frei und schaltet die Live-Engine zu — bis zur nächsten Aufgabe. */
  @Output() analyze = new EventEmitter<void>();
  /** Gibt es den Knopf „Analysieren"? Die Sammlung über mehrere Partien hat keine Live-Engine-Leiste. */
  @Input() analyzable = true;
  /** Eigener Titel (Übersetzungsschlüssel) — die Sammlung nennt sich anders als das Training einer Partie. */
  @Input() title = '';
  /** `false`, wenn die Seite selbst schon so heißt (Sammlung über mehrere Partien). */
  readonly showTitle = input(true);
  /** Platzhalter des Titels (d3: „Fehler von {{player}} nachspielen“ auf der geteilten Partie eines anderen). */
  @Input() titleParams: Record<string, unknown> = {};
  /** Aus welcher Partie die Aufgaben stammen (für den „+"-Knopf); in der Sammlung trägt jede Aufgabe ihre `gameId`. */
  @Input() markSource: Partial<MarkOrigin> = {};
  /** Zugvergleiche je Halbzug (nur Vereinspartien, 0.908.0); `null` = gibt es hier nicht. */
  @Input() comparisons: ReadonlyMap<number, ClubMistakeComparison> | null = null;
  /** Klick auf einen Zug der Fehler-Erklärung (0.915.0) — die Seite zeigt die Folge auf ihrem Brett. */
  @Output() showLine = new EventEmitter<{ fen: string; line: LiveMove[]; at: number }>();
  /** Vereinspartie der Vergleiche — für den Link auf die volle Vergleichsseite. */
  @Input() clubGameId: number | null = null;
  /** Eigene Partie der Vergleiche (0.923.0). */
  readonly ownGameId = input<number | null>(null);
  private readonly originCache = new Map<Mistake, MarkOrigin>();

  /**
   * Leertaste = „Nochmal" (0.969.0), genau solange der Knopf dasteht (Phase `wrong`). Nicht in Eingabefeldern, offenen
   * Menüs/Dialogen (`isBoardHotkey`) und nicht, wenn der Fokus auf einem Knopf oder Link liegt — dort löst die Leertaste
   * schon dessen eigenen Klick aus (doppelt) bzw. gehört ihm. Die Seite selbst belegt die Leertaste nur NACH der Lösung
   * („nächste Aufgabe", Phasen `right`/`shown`) — die Phasen schließen sich aus.
   */
  @HostListener('window:keydown', ['$event'])
  onKeyDown(event: KeyboardEvent): void {
    if (!isFirstKey(event, 'advance') || event.repeat || event.shiftKey || this.session?.phase() !== 'wrong') return;
    if (!isBoardHotkey(event)) return;
    const target = event.target as Partial<Element> | null;
    if (typeof target?.closest === 'function' && target.closest('button, a, summary, [role="button"], [role="link"], [tabindex]:not([tabindex="-1"])')) return;
    event.preventDefault();
    this.session.retry();
  }

  /** Herkunft der Aufgabe für die Markierung — je Aufgabe einmal gebaut (stabiles Objekt fürs Signal-Input). */
  origin(m: Mistake): MarkOrigin {
    let o = this.originCache.get(m);
    if (!o) {
      o = m.gameId != null
        ? { context: 'mistake', savedGameId: m.gameId, ply: m.ply, bestUci: m.bestUci }
        : { ...this.markSource, context: 'mistake', ply: m.ply, bestUci: m.bestUci };
      this.originCache.set(m, o);
    }
    return o;
  }

  /** Ohne Titel und Farbwahl bliebe oben nur das ✕ — dann steht es in der Zeile „Fehler 1 von n“ (am Ende hat der Abschluss „Schließen“). */
  closeInHead(): boolean { return !this.showTitle() && !this.session.bothSides && this.session.list().length > 0; }

  color(c: MoveClass): string { return MOVE_CLASS_COLORS[c]; }
  ink(c: MoveClass): string { return contrastText(MOVE_CLASS_COLORS[c]); }
  fmt(m: Mistake): string { return `${formatEval(m.evalBefore)} → ${formatEval(m.evalAfter)}`; }

  /**
   * Die Zeile zum Fehlversuch — Schlüssel und Platzhalter je Fall (siehe {@link TriedRating}). Die Zahlen bleiben in
   * Weiß-Sicht wie überall auf der Partieseite (Kopfzeile, Kurve); die Vorlage hängt den Lese-Hinweis an.
   */
  triedLine(r: TriedRating): { key: string; params: Record<string, unknown> } {
    const san = localizeSan(this.session.tried(), this.translate.currentLang());
    const best = formatEval(r.best);
    switch (r.kind) {
      case 'listed': return { key: 'games.mistakes.triedEval', params: { san, eval: formatEval(r.tried), best } };
      case 'browser': return { key: 'games.mistakes.triedBrowser', params: { san, eval: formatEval(r.tried), best } };
      case 'bound': return r.count > 1
        ? { key: 'games.mistakes.triedBound', params: { san, n: r.count, worst: formatEval(r.worst), best } }
        : { key: 'games.mistakes.triedBoundOne', params: { san, best } };
    }
  }

  /** Steht in der Zeile eine Matt-Bewertung („#3", „#-3")? Dann erklärt der Hinweis auch deren Vorzeichen. */
  hasMate(r: TriedRating): boolean {
    const scores: EvalScore[] = r.kind === 'bound' ? [r.worst, r.best] : [r.tried, r.best];
    return scores.some(s => s.mate != null);
  }

  /** Tipps zur Aufgabe, dieselben wie beim Puzzle: zum Bestzug der Analyse aus der Stellung VOR dem Fehler. */
  hints(m: Mistake): string[] {
    const key = `${m.gameId ?? ''}:${m.ply}:${this.translate.currentLang() ?? ''}:${sanNotation()}`;
    let h = this.hintCache.get(key);
    if (!h) {
      h = buildStagedHints(classifyMoveFromFen(m.fenBefore, m.bestUci), (k, p) => this.translate.instant(k, p), this.translate.currentLang());
      this.hintCache.set(key, h);
    }
    return h;
  }
  lost(m: Mistake): string { return formatDecimal(m.lostPercent, 1, this.translate.currentLang()); }

  /** Die übrigen gleichwertigen Züge, außer dem gefundenen und dem schon genannten Bestzug. */
  others(m: Mistake): string {
    const skip = new Set([m.bestSan, this.session.foundSan()]);
    return (m.acceptSan ?? []).filter(s => !skip.has(s)).map(s => localizeSan(s, this.translate.currentLang())).join(', ');
  }
}
