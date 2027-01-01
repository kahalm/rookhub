import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, HostListener, InjectionToken, OnInit, computed, effect, inject, input, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatCardModule } from '@angular/material/card';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { Move } from 'chess.js';
import { BoardArrow, ChessBoardComponent, UserBoardMove } from '../../../shared/pgn-viewer/chess-board.component';
import { OpenRoomButtonComponent } from '../../analysis/room/open-room-button.component';
import { RoomLaunch, pgnRoomTitle } from '../../analysis/room/room-launch';
import { MoveListComponent } from '../../../shared/pgn-viewer/move-list.component';
import { mediaSignal } from '../../../shared/layout/wide-media';
import { isBoardHotkey } from '../../../shared/keyboard.util';
import { PreferencesService } from '../../../core/preferences.service';
import { SanPipe } from '../../../shared/chess/san.pipe';
import { EngineLineComponent, EngineLinePick } from '../engine-line.component';
import { LIVE_LINES, LiveEngineSession, LiveMove } from '../live-engine-session';
import { positionsOf } from './summary-markdown.util';
import { MarkPositionButtonComponent } from '../../../shared/mark-position/mark-position-button.component';
import { MarkOrigin } from '../../../shared/mark-position/marked-positions.service';
import { SummaryEvalFrameComponent } from './summary-eval-frame.component';
import { SummaryEvalIndex, evalAt } from './summary-evals.util';
import { SpokenMovesDirective } from '../../../shared/chess/spoken-moves.directive';
import { shortcutOf, available } from '../../../shared/shortcuts/shortcuts';
import { offerShortcuts } from '../../../shared/shortcuts/shortcut.service';
import { ConfirmJumpDirective } from '../../../shared/move-nav/confirm-jump.directive';

/** Sprung, mit dem ein Brett startet (Blatt am Handy): Halbzug der Partie oder Zugfolge ab Partieanfang wie `showLine`. */
export type SummaryJump = { ply: number; flipped?: boolean } | { line: LiveMove[]; at: number; flipped?: boolean };

/** Erzeugt die Engine-Sitzung des Bretts — in Specs durch eine Attrappe ersetzbar. */
export const SUMMARY_ENGINE_SESSION = new InjectionToken<() => LiveEngineSession>('SUMMARY_ENGINE_SESSION', {
  providedIn: 'root', factory: () => () => new LiveEngineSession(),
});

/**
 * Seitenbrett der Partie-Zusammenfassung (Wunsch 2026-11-09: „neben der …/summary die Partie sehen und durchklicken"):
 * Brett, Blättern und Zugliste der Hauptlinie. Die Halbzug-Zählung ist die der Diagramme (`ply` 0 = Anfangsstellung), sie
 * kommt aus demselben `positionsOf`; `showPly` ist der Sprung von einem Diagramm. Ab 900 px klebt das Brett neben dem
 * Text, darunter steht es unter dem Text.
 *
 * Varianten (Wunsch 2026-11-09): aus dem Text (`showLine`) oder selbst gezogen, ab jeder Stellung. Sie leben nur in diesem
 * Signal — nichts wird gespeichert, ein Neuladen oder Blättern in der Partie verwirft sie (Entscheidung User).
 *
 * Engine (Wunsch 2026-11-13, „freizug mit engine“): der Knopf `memory` schaltet Stockfish im Browser zu
 * ({@link LiveEngineSession}, dieselbe Technik wie die Live-Engine der Partieseite). Er rechnet die Stellung auf dem Brett —
 * Partie oder eigene Variante — mit Pfeil für den besten Zug; läuft ohne Anmeldung (die Engine ist eine statische Datei der
 * App). Am Handy steht dieselbe Komponente im Blatt über dem Text (`inSheet`, `SummaryBoardSheetComponent`), dort mit
 * Engine von Anfang an.
 *
 * „+“ (Wunsch 2026-11-14, „summary um den (+) knopf erweitern“): derselbe Knopf wie auf der Partieseite
 * (`app-mark-position-button`) markiert die Stellung auf dem Brett — Partiestellung mit Halbzug, eine Variante (aus dem Text
 * oder selbst gezogen) mit Abzweig und ihren Zügen. Welche Partie, sagt `markSource` (die Seite setzt es je Ansicht).
 */
@Component({
  selector: 'app-summary-game-board',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [SpokenMovesDirective, ConfirmJumpDirective, EngineLineComponent, ChessBoardComponent, SummaryEvalFrameComponent, MoveListComponent, MarkPositionButtonComponent, OpenRoomButtonComponent, MatButtonModule, MatCardModule, MatIconModule, TranslatePipe, SanPipe],
  host: { '[class.in-sheet]': 'inSheet()', '[class.flow]': 'pageFlow()' },
  template: `
    <mat-card class="side-card" [attr.aria-label]="'playerCard.replayGame' | translate">
      <div class="board-box">
        <!-- Bewertung der tiefen Analyse (Wunsch 2026-11-30): Leiste rechts, Zahl darunter; in einer Variante nur, wenn sie in
             eine Partiestellung zurückführt. Platz bleibt frei, damit das Brett beim Blättern nicht springt. -->
        <app-summary-eval-frame [value]="currentEval()" [flipped]="isFlipped() !== turned()" [reserve]="evals().size > 0">
          <app-chess-board [(turned)]="turned" [fen]="currentFen()" [lastMove]="currentLastMove()" [flipped]="isFlipped()" [arrows]="arrows()"
                           [playable]="true" (userMove)="onUserMove($event)" />
        </app-summary-eval-frame>
      </div>
      <div class="nav" role="group" [attr.aria-label]="'playerCard.movesGroup' | translate">
        <button mat-icon-button type="button" class="nav-start" [disabled]="variation() ? variation()!.at === 0 : ply() === 0" appConfirmJump="start" (jump)="toStart()"
                [attr.aria-label]="'playerCard.toStart' | translate"><mat-icon>first_page</mat-icon></button>
        <button mat-icon-button type="button" class="nav-back" [disabled]="!variation() && ply() === 0" (click)="back()"
                [attr.aria-label]="'playerCard.stepBack' | translate"><mat-icon>chevron_left</mat-icon></button>
        <button mat-icon-button type="button" class="nav-forward" [disabled]="atEnd()" (click)="forward()"
                [attr.aria-label]="'playerCard.stepForward' | translate"><mat-icon>chevron_right</mat-icon></button>
        <button mat-icon-button type="button" class="nav-end" [disabled]="atEnd()" appConfirmJump="end" (jump)="toEnd()"
                [attr.aria-label]="'playerCard.toEnd' | translate"><mat-icon>last_page</mat-icon></button>
        <button mat-icon-button type="button" class="nav-engine" [class.on]="engineOn()" (click)="toggleEngine()"
                [attr.aria-pressed]="engineOn()" [attr.aria-label]="'games.live.toggle' | translate"
                [attr.title]="'games.live.toggle' | translate"><mat-icon>memory</mat-icon></button>
        <!-- „+“ wie auf der Partieseite: markiert die Stellung auf dem Brett, auch die einer Variante. -->
        <app-mark-position-button class="nav-mark" [fen]="currentFen()" [origin]="markOrigin()" />
        <!-- „Gemeinsam analysieren“ (1.103.0): Partie bis zur Stellung auf dem Brett, auch in einer Variante. -->
        <app-open-room-button class="nav-room" kind="icon" [launch]="roomLaunch" />
      </div>
      @if (engine(); as s) {
        <div class="engine" aria-live="polite">
          <div class="engine-head">
            <span>{{ 'games.live.browser' | translate }}</span>
            @if (s.depth() > 0) { <span class="depth">{{ 'games.live.depth' | translate: { depth: s.depth() } }}</span> }
          </div>
          <ol class="engine-lines">
            <!-- Feste Zeilenzahl: beim Zugwechsel leert die Sitzung die Linien, ohne Platzhalter sprang die Zugliste darunter. -->
            @for (i of slots; track i) {
              @if (s.lines()[i]; as l) {
                <!-- Züge klickbar (1.107.0): die Linie wird zur Variante ab der Stellung auf dem Brett. -->
                <li><span class="line-eval" [class.white]="l.positive">{{ l.evalText }}</span> <span class="line-san"><app-engine-line [fen]="currentFen()" [san]="l.san" (picked)="pickEngineLine($event)" /></span></li>
              } @else {
                <li class="empty" aria-hidden="true">&nbsp;</li>
              }
            }
          </ol>
        </div>
      }
      @if (variation(); as v) {
        <div class="variation" role="group" [attr.aria-label]="'games.summary.variation' | translate">
          <span class="var-label">{{ 'games.summary.variation' | translate }}</span>
          @for (m of variationMoves(); track $index) {
            <button type="button" class="var-move" appSpokenMoves [class.active]="$index + 1 === v.at" (click)="goToVariation($index + 1)">{{ m.number }}{{ m.san | san }}</button>
          }
          <button mat-button type="button" class="var-exit" (click)="exitVariation()"><mat-icon>undo</mat-icon> {{ 'games.summary.backToGame' | translate }}</button>
        </div>
      }
      <div class="moves" [class.rh-scroll-hint-y]="!pageFlow()">
        <app-move-list [moves]="moves()" [currentMoveIndex]="ply() - 1" (moveClicked)="goTo($event + 1)" />
      </div>
    </mat-card>
  `,
  styles: [`
    :host { display: block; min-width: 0; margin-top: 16px; }
    .side-card { padding: 12px; }
    .board-box { width: min(100%, 480px, max(240px, calc(100vh - 160px))); margin: 0 auto; }
    .nav { display: flex; justify-content: center; align-items: center; gap: 4px; margin: 4px 0; max-width: 100%; }
    @media (max-width: 319.98px) { .nav { flex-wrap: wrap; } }   /* Handy mit UI-Größe ab 125 % */
    .nav-back, .nav-forward { --mat-icon-button-state-layer-size: 44px; }
    .nav-engine.on { color: var(--rh-accent); }
    /* Mit dem „+“ sind es sechs Knöpfe: am Handy rücken die Nebenknöpfe auf 36 px zusammen (wie Partieseite und
       Analysebrett, DESIGN 5.12), ◀ ▶ bleiben 44 px. */
    @media (max-width: 480px) {
      .nav ::ng-deep .mat-mdc-icon-button:not(.nav-back):not(.nav-forward) {
        width: 36px; height: 36px; padding: 6px; --mat-icon-button-state-layer-size: 36px;
      }
      .nav ::ng-deep .mat-mdc-icon-button:not(.nav-back):not(.nav-forward) .mat-mdc-button-touch-target { width: 36px; height: 36px; }
    }
    /* Bis 320 px Seitenbreite eine Zeile: ohne Abstände, und die Leiste darf ins Polster der Karte. */
    @media (min-width: 320px) and (max-width: 359.98px) {
      .nav { gap: 0; }
      :host(:not(.in-sheet)) .nav { margin-inline: -8px; max-width: none; }
    }
    .engine { margin: 2px 0 6px; font-size: 0.875rem; min-width: 0; }
    .engine-head { display: flex; gap: 8px; color: var(--mat-sys-on-surface-variant); font-size: 0.8rem; }
    .engine-lines { list-style: none; margin: 2px 0 0; padding: 0; }
    .engine-lines li { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; line-height: 1.5; }
    .line-eval { display: inline-block; min-width: 3.5em; font-weight: 600; }
    .variation { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 6px; margin: 4px 0; padding: 4px 8px; border-radius: 6px;
      background: color-mix(in srgb, var(--rh-accent) 8%, transparent); }
    .var-label { font-size: 0.8rem; color: var(--mat-sys-on-surface-variant); }
    .var-move { all: unset; cursor: pointer; padding: 0 3px; border-radius: 3px; }
    .var-move:hover, .var-move:focus-visible { background: color-mix(in srgb, currentColor 12%, transparent); }
    .var-move.active { font-weight: 700; color: var(--rh-accent); }
    .var-exit { margin-left: auto; }
    .moves { max-height: 40vh; overflow-y: auto; --rh-scroll-bg: var(--mat-card-elevated-container-color, var(--mat-sys-surface-container-low)); }
    app-move-list { display: block; }
    /* Ab 900 px wie Analysebrett und Löser (DESIGN 5.12): neben dem Text, klebt, nie höher als das Fenster —
       das Brett gibt der Höhe nach, die Zugliste scrollt in ihrem Kasten. */
    @media (min-width: 900px) {
      :host(:not(.in-sheet)) { position: sticky; top: 12px; align-self: start; margin-top: 0; }
      :host(:not(.in-sheet)) .side-card { max-height: calc(100vh - 24px); box-sizing: border-box; }
      :host(:not(.in-sheet)) .board-box { width: min(100%, max(240px, calc(100vh - 250px))); flex: 0 0 auto; }
      /* Einspaltig steht die Kopfkarte darüber: Brett kleiner, damit die Knopfleiste im Bild bleibt (DESIGN 5.12). */
      :host(.flow:not(.in-sheet)) .board-box { width: min(100%, max(240px, calc(100vh - 336px))); }
      :host(:not(.in-sheet)) .nav { flex: 0 0 auto; }
      :host(:not(.in-sheet)) .moves { flex: 0 1 auto; min-height: 72px; max-height: none; }
    }
    /* Im Blatt am Handy (Wunsch 2026-11-13): ohne eigene Karte, das Brett lässt Platz für Engine und Zugliste darunter. */
    :host(.in-sheet) { margin-top: 0; }
    :host(.in-sheet) .side-card { padding: 0; box-shadow: none; background: transparent; }
    :host(.in-sheet) .board-box { width: min(100%, 440px, max(220px, calc(100dvh - 340px))); }
    :host(.in-sheet) .moves { max-height: 28dvh; --rh-scroll-bg: var(--mat-dialog-container-color, var(--mat-sys-surface)); }
    /* Einspaltige Seite (Meister-/Lichess-Partie): nichts klebt, die Zugliste läuft mit der Seite (DESIGN 5.3). */
    :host(.flow) { position: static; }
    :host(.flow) .side-card { max-height: none; }
    :host(.flow) .moves { max-height: none; min-height: 0; overflow: visible; }
  `],
})
export class SummaryGameBoardComponent implements OnInit {
  readonly preferences = inject(PreferencesService);
  private readonly translate = inject(TranslateService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly engineFactory = inject(SUMMARY_ENGINE_SESSION);

  readonly pgn = input.required<string>();
  /** „Gemeinsam analysieren“: ganze Partie, Stelle = Brett (Variante: Abzweig + ihre gespielten Züge). */
  readonly roomLaunch = (): RoomLaunch => {
    const v = this.variation();
    const lang = this.translate.currentLang() || 'de';
    return {
      title: pgnRoomTitle(this.pgn(), lang, round => this.translate.instant('tournaments.pairings.roundLabel', { round })),
      pgn: this.pgn(), ply: v ? v.base : this.ply(), extraUci: v ? v.line.slice(0, v.at).map(m => m.uci) : [],
    };
  };
  /** Blickrichtung wie die Diagramme der Seite; ein Sprung von einem Diagramm übernimmt dessen Richtung. */
  readonly flipped = input(false);
  /** Im Blatt am Handy: nicht kleben, nicht scrollen, Tasten im eigenen Dialog. */
  readonly inSheet = input(false);
  /** Einspaltige Seite: nicht kleben, Zugliste ohne eigenen Rollkasten. */
  readonly flow = input(false);
  private readonly narrow = mediaSignal('(max-width: 899.98px)');
  /** Die Zugliste läuft mit der Seite: einspaltige Seite, oder unter 900 px, wo das Brett unter dem Text steht. */
  readonly pageFlow = computed(() => this.flow() || (!this.inSheet() && this.narrow()));
  /** Startstellung (Blatt am Handy), wie `showPly` bzw. `showLine`. */
  readonly jump = input<SummaryJump | null>(null);
  /** Engine schon beim Start an (Blatt am Handy). */
  readonly engineAtStart = input(false);
  /** Welche Partie der „+“-Knopf als Herkunft mitschickt (wie `markSource` der Partieseite); leer = nur die Stellung. */
  readonly markSource = input<Partial<MarkOrigin>>({});
  /** Bewertungen der tiefen Analyse je Stellung (`summaryEvalIndex`); leer = keine Leiste, keine Zahl. */
  readonly evals = input<SummaryEvalIndex>(new Map());

  readonly positions = computed(() => positionsOf(this.pgn()));
  readonly lastPly = computed(() => this.positions().sans.length);
  /** Halbzüge auf dem Brett, 0 = Anfangsstellung (wie `ply` der Diagramme). */
  readonly ply = signal(0);
  private readonly flipOverride = signal<boolean | null>(null);
  /** Über den Knopf in der Brettzeile gedreht — die Bewertungsleiste dreht mit. */
  readonly turned = signal(false);
  readonly isFlipped = computed(() => this.flipOverride() ?? this.flipped());

  /** Für die Zugliste: sie braucht nur Zug, Farbe und die Stellung davor (Zugnummer). */
  readonly moves = computed(() => {
    const { sans, fens } = this.positions();
    return sans.map((san, i) => ({ san, color: fens[i].split(' ')[1], before: fens[i] }) as unknown as Move);
  });

  /** Variante auf dem Brett: Abzweig `base` (= `ply`), ihre Züge, und wie viele davon stehen (0 = die Abzweigstellung). */
  readonly variation = signal<{ base: number; line: LiveMove[]; at: number } | null>(null);

  readonly currentFen = computed(() => {
    const v = this.variation();
    return v && v.at > 0 ? v.line[v.at - 1].fen : this.positions().fens[this.ply()];
  });
  /** Bewertung der Stellung auf dem Brett — über die FEN, so trägt auch eine Variante, die in die Partie zurückführt, eine. */
  readonly currentEval = computed(() => evalAt(this.evals(), this.currentFen()));
  readonly currentLastMove = computed<[string, string] | undefined>(() => {
    const v = this.variation();
    if (v && v.at > 0) return [v.line[v.at - 1].from, v.line[v.at - 1].to];
    return this.positions().lastMoves[this.ply()];
  });
  readonly atEnd = computed(() => {
    const v = this.variation();
    return v ? v.at === v.line.length : this.ply() === this.lastPly();
  });
  /** Züge der Variante mit Zugnummer: Weiß immer, Schwarz nur am Anfang. */
  readonly variationMoves = computed(() => {
    const v = this.variation();
    if (!v) return [];
    return v.line.map((m, i) => {
      const [, turn, , , , full] = (i ? v.line[i - 1].fen : this.positions().fens[v.base]).split(' ');
      return { san: m.san, number: turn === 'w' ? `${full}.` : i === 0 ? `${full}…` : '' };
    });
  });

  /**
   * Herkunft der Stellung auf dem Brett für den „+“-Knopf — dieselben Felder wie die Partieseite (`SharedGameComponent.markOrigin`):
   * in der Partie der Halbzug, in einer Variante (ab dem ersten eigenen Zug) Abzweig + ihre Züge bis zur Stellung, ohne Halbzug.
   */
  readonly markOrigin = computed<MarkOrigin>(() => {
    const v = this.variation();
    return v && v.at > 0
      ? { ...this.markSource(), context: 'analysis', ply: null, variationFromPly: v.base, variationUci: v.line.slice(0, v.at).map(m => m.uci).join(' ') }
      : { ...this.markSource(), context: 'analysis', ply: this.ply() };
  });

  /** Laufende Engine-Sitzung; `null` = aus (dann rechnet nichts im Hintergrund). */
  readonly engine = signal<LiveEngineSession | null>(null);
  readonly engineOn = computed(() => this.engine() !== null);
  readonly slots = Array.from({ length: LIVE_LINES }, (_, i) => i);
  readonly arrows = computed<BoardArrow[]>(() => this.engine()?.arrows() ?? []);

  constructor() {
    // Die Stellung auf dem Brett rechnen — ohne eigene Nebenvariante der Sitzung heißt `sync` genau „rechne diese FEN“.
    effect(() => { const s = this.engine(); const fen = this.currentFen(); if (s && fen) s.sync(0, fen); });
    inject(DestroyRef).onDestroy(() => this.engine()?.destroy());
    offerShortcuts(() => available([true, 'previous', 'next'], [!!this.variation() && !this.inSheet(), 'out']));
  }

  ngOnInit(): void {
    const j = this.jump();
    if (j) {
      if ('line' in j) this.showLine(j.line, j.at, j.flipped); else this.showPly(j.ply, j.flipped);
    }
    if (this.engineAtStart()) this.toggleEngine();
  }

  /** Engine an/aus; aus beendet die Sitzung (kein Rechnen im Hintergrund). */
  toggleEngine(): void {
    const s = this.engine();
    if (s) { s.destroy(); this.engine.set(null); } else this.engine.set(this.engineFactory());
  }

  /** Blättern in der Partie verwirft eine Variante. */
  goTo(ply: number): void {
    this.variation.set(null);
    this.ply.set(Math.max(0, Math.min(this.lastPly(), ply)));
  }

  goToVariation(at: number): void {
    this.variation.update(v => v && { ...v, at: Math.max(0, Math.min(v.line.length, at)) });
  }

  /** Zurück zur Partie, an die Abzweigstelle. */
  exitVariation(): void {
    this.variation.set(null);
  }

  toStart(): void { if (this.variation()) this.goToVariation(0); else this.goTo(0); }
  toEnd(): void { const v = this.variation(); if (v) this.goToVariation(v.line.length); else this.goTo(this.lastPly()); }
  forward(): void { const v = this.variation(); if (v) this.goToVariation(v.at + 1); else this.goTo(this.ply() + 1); }
  /** Am Anfang der Variante führt ← zurück in die Partie. */
  back(): void {
    const v = this.variation();
    if (!v) this.goTo(this.ply() - 1);
    else if (v.at > 0) this.goToVariation(v.at - 1);
    else this.exitVariation();
  }

  /** Eigener Zug: der nächste Zug der Linie läuft einfach weiter, jeder andere beginnt bzw. kürzt eine Variante. */
  onUserMove(m: UserBoardMove): void {
    const move: LiveMove = { san: m.san, uci: m.from + m.to + (m.promotion ?? ''), fen: m.fen, from: m.from, to: m.to };
    const v = this.variation();
    if (v) {
      if (v.line[v.at]?.san === m.san) this.goToVariation(v.at + 1);
      else this.variation.set({ ...v, line: [...v.line.slice(0, v.at), move], at: v.at + 1 });
    } else if (this.positions().sans[this.ply()] === m.san) {
      this.goTo(this.ply() + 1);
    } else {
      this.variation.set({ base: this.ply(), line: [move], at: 1 });
    }
  }

  /** Zug einer Engine-Linie angeklickt (1.107.0): die Linie hängt sich an die Stellung auf dem Brett — in der Partie als neue
   *  Variante ab hier, in einer Variante an deren gezeigte Züge. */
  pickEngineLine(e: EngineLinePick): void {
    if (!e.line.length) return;
    const v = this.variation();
    if (v) this.variation.set({ base: v.base, line: [...v.line.slice(0, v.at), ...e.line], at: v.at + e.at });
    else this.variation.set({ base: this.ply(), line: e.line, at: e.at });
  }

  /** Sprung von einem Diagramm. Steht das Brett unter dem Text, holt er es ins Bild. */
  showPly(ply: number, flipped?: boolean): void {
    this.goTo(ply);
    this.view(flipped);
    this.reveal();
  }

  /** Blickrichtung eines Sprungs: genau die gezeigte — eine frühere Drehung am Seitenbrett zählt dann nicht mehr. */
  private view(flipped?: boolean): void {
    if (flipped === undefined) return;
    this.flipOverride.set(flipped);
    this.turned.set(false);
  }

  /** Sprung von einem Zug im Text: `line` läuft ab Partieanfang; solange sie der Partie folgt, ist es ein Partiezug, sonst Variante ab dem Abzweig. */
  showLine(line: LiveMove[], at: number, flipped?: boolean): void {
    const { sans } = this.positions();
    let base = 0;
    while (base < line.length && base < sans.length && line[base].san === sans[base]) base++;
    if (at <= base) {
      this.goTo(at);
    } else {
      this.ply.set(base);
      this.variation.set({ base, line: line.slice(base), at: at - base });
    }
    this.view(flipped);
    this.reveal();
  }

  private reveal(): void {
    if (!this.inSheet() && window.matchMedia('(max-width: 899.98px)').matches) this.host.nativeElement.scrollIntoView({ block: 'nearest' });
  }

  @HostListener('document:keydown', ['$event'])
  onKeydown(event: KeyboardEvent): void {
    const id = shortcutOf(event);
    if (id === 'out' && this.variation() && isBoardHotkey(event, this.inSheet() ? this.host.nativeElement : null)) {
      // Esc: aus der Variante zurück zur Partie (1.107.0) — im Blatt nicht, dort schließt Esc das Blatt.
      if (this.inSheet()) return;
      event.preventDefault(); this.exitVariation(); return;
    }
    if ((id !== 'previous' && id !== 'next') || !isBoardHotkey(event, this.inSheet() ? this.host.nativeElement : null)) return;
    event.preventDefault();
    if (id === 'previous') this.back(); else this.forward();
  }
}
