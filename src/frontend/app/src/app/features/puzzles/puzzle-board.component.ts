import {
  Component, ElementRef, EventEmitter, HostListener, Input, OnChanges,
  OnDestroy, AfterViewInit, Output, SimpleChanges, ViewChild, ChangeDetectionStrategy, ChangeDetectorRef, inject, input } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Chessground } from 'chessground';
import { refreshBoundsOnPointerDown } from '../../shared/chess/chessground-bounds';
import { Api } from 'chessground/api';
import { Color, Key } from 'chessground/types';
import { DrawShape } from 'chessground/draw';
import { premove as premoveDests } from 'chessground/premove';
import { read as readFen } from 'chessground/fen';
import { Chess, Square } from 'chess.js';
import { paintCrazyPieces, clearCrazyPieces, CrazyPieceMode } from './board-theme.util';
import { injectBoardLook } from '../../shared/board-look/inject-board-look';
import {
  BoardFullscreenButtonComponent,
} from '../../shared/fullscreen/board-fullscreen-button.component';
import {
  PromotionPickerComponent, PromotionPiece,
} from '../../shared/promotion-picker/promotion-picker.component';
import { TranslatePipe } from '@ngx-translate/core';
import { parseKeyboardMove } from './keyboard-move.util';
import { boardAnimation, flashEinkRefresh, isBoardSwitch } from '../../core/eink';
import { whiteToMove } from '../../shared/chess/fen-side';
import {
  drawableSize, keyAtPoint, squareLeftPct, squareTopPct, vizDragThresholdPx,
} from './board-geometry.util';

/** Rückmeldung der Zug-Eingabe per Tastatur (i18n-Schlüssel + Parameter). */
interface KeyboardFeedback { key: string; params?: Record<string, string>; }

@Component({
  changeDetection: ChangeDetectionStrategy.Default,
  selector: 'app-puzzle-board',
  standalone: true,
  imports: [CommonModule, BoardFullscreenButtonComponent, PromotionPickerComponent, TranslatePipe],
  template: `
    <div #fsHost class="board-fs-host">
     @if (allowFullscreen) {
       <!-- Als Zeile ÜBER dem Brett (nicht als Overlay in der Ecke — das verdeckte das Eckfeld). -->
       <app-board-fullscreen-button [target]="fsHost" [look]="followsPrefs && lookButton()" />
     }
     <div class="board-wrapper" [class]="'board-theme-' + effectiveBoardTheme + ' piece-set-' + effectivePieceSet">
      <div #boardEl class="cg-wrap" role="img"
           [attr.aria-label]="('puzzles.keyboardMove.board' | translate) + ', '
             + ((turnColor === 'white' ? 'common.whiteToMove' : 'common.blackToMove') | translate)"></div>
      @if (vizSelectedSquare) {
        <!-- DOM-Overlay als verlässliche Viz-Auswahlmarkierung (unabhängig von chessground-SVG). -->
        <div class="viz-select-overlay"
             [style.left.%]="vizSelectOverlayLeft"
             [style.top.%]="vizSelectOverlayTop"></div>
      }
      @if (currentPieceMark) {
        <!-- Aktuelle Figur (Ein-Klick, 1.076.0): dezenter Rahmen um die zuletzt gezogene eigene Figur — ein Tipp auf ein
             Feld, das sie erreicht, zieht sie dorthin, ohne sie vorher anzutippen. -->
        <div class="current-piece-overlay"
             [style.left.%]="squareLeftPct(currentPieceMark)" [style.top.%]="squareTopPct(currentPieceMark)"></div>
      }
      @if (vizPremove) {
        <!-- Vorgemerkter Zug im Trainingsmodus (1.059.0): beide Felder getönt wie chessgrounds Premove; wird gespielt,
             sobald der Löser wieder am Zug ist. Antippen/Rechtsklick/Escape hebt ihn auf. -->
        <div class="viz-premove-overlay" data-premove="orig"
             [style.left.%]="squareLeftPct(vizPremove.orig)" [style.top.%]="squareTopPct(vizPremove.orig)"></div>
        <div class="viz-premove-overlay" data-premove="dest"
             [style.left.%]="squareLeftPct(vizPremove.dest)" [style.top.%]="squareTopPct(vizPremove.dest)"></div>
      }
      @if (pendingPromotion) {
        <app-promotion-picker
          [color]="promotionColor"
          [dest]="pendingPromotion.dest"
          [orientation]="orientation"
          [pieceSet]="effectivePieceSet"
          (choose)="selectPromotion($event)"
          (dismiss)="cancelPromotion()" />
      }
     </div>
     <!-- Zug-Eingabe per Tastatur (F2-004): unsichtbar, bis sie den Fokus hat (wie ein Sprunglink) — Maus- und
          Touch-Nutzer sehen nichts Neues, Tastatur- und Screenreader-Nutzer erreichen sie mit Tab. Derselbe Weg wie
          ein gezogener Zug: nur legale Züge, nur am Zug, dann moveMade (Umwandlung ohne Figur → Auswahl). -->
     <div class="kbd-move">
       <label class="kbd-label" [for]="kbdId">{{ 'puzzles.keyboardMove.label' | translate }}</label>
       <input #kbdInput class="kbd-input" type="text" [id]="kbdId" autocomplete="off" autocapitalize="off"
              spellcheck="false" enterkeyhint="go" [attr.aria-describedby]="kbdId + '-status'"
              [placeholder]="'puzzles.keyboardMove.placeholder' | translate"
              (keydown.enter)="submitKeyboardMove(kbdInput)" (input)="kbdFeedback = null" />
       <span class="kbd-status" [id]="kbdId + '-status'" role="status">{{
         kbdFeedback ? (kbdFeedback.key | translate: kbdFeedback.params) : '' }}</span>
     </div>
     <!-- Der letzte Zug für Screenreader (auch der des Gegners) -->
     <span class="sr-only" aria-live="polite">{{
       lastMove ? ('puzzles.keyboardMove.lastMove' | translate: { from: lastMove[0], to: lastMove[1] }) : '' }}</span>
     <!-- Vom Consumer in die Vollbild-Hülle projizierte Elemente (z. B. der Kalkulations-Timer).
          Mit data-fs-only sind sie NUR im Vollbild sichtbar (globale Regel in styles.scss) —
          nötig, weil der Browser im Vollbild ausschließlich diesen Teilbaum rendert. -->
     <ng-content />
    </div>
  `,
  styles: [`
    :host { display: block; width: 100%; }
    .board-fs-host { width: 100%; position: relative; }
    .board-wrapper { position: relative; }
    /* Vollbild: das Vollbild-ELEMENT (.board-fs-host) behält die vom Browser erzwungenen
       100% × 100% — dessen UA-Regeln sind !important und schlagen sogar Author-!important,
       eigene Größenangaben darauf verpuffen also. Zentriert wird darum das Brett DARIN:
       Quadrat aus der KLEINEREN Bildschirmseite, drumherum schwarze Balken. Der Wrapper bleibt
       damit exakt die Brettfläche — nur so rechnen die absolut positionierten Auflagen
       (Umwandlungs-Auswahl, Viz-Ring) weiter gegen das Brett statt gegen den Bildschirm. */
    .board-fs-host:fullscreen {
      display: flex;
      align-items: center;
      justify-content: center;
      background: #000;
    }
    .board-fs-host:fullscreen .board-wrapper {
      flex: 0 0 auto;
      width: min(100vw, 100vh);
      height: min(100vw, 100vh);
      max-width: 100%;
      max-height: 100%;
    }
    .board-fs-host:fullscreen::backdrop { background: #000; }
    .cg-wrap {
      position: relative;
      display: block;
      overflow: hidden;
    }
    .viz-select-overlay {
      position: absolute;
      width: 12.5%; height: 12.5%;
      box-sizing: border-box;
      border: 0.6vmin solid #15781b;
      /* Untere Grenze, falls vmin sehr klein wird (Mobile Hochkant) — mindestens 4px. */
      border-width: max(0.6vmin, 4px);
      border-radius: 50%;
      pointer-events: none;
      z-index: 50;
      box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.4) inset;
    }
    /* Zug-Eingabe per Tastatur (F2-004): versteckt wie ein Sprunglink, sichtbar sobald sie den Fokus hat. */
    .kbd-move {
      display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px;
      margin-top: 6px; font-size: 0.875rem;
    }
    .kbd-move:not(:focus-within), .sr-only {
      position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; border: 0;
      overflow: hidden; clip-path: inset(50%); white-space: nowrap;
    }
    .kbd-input {
      font: inherit; width: 10em; padding: 4px 6px; color: inherit; background: transparent;
      border: 1px solid color-mix(in srgb, currentColor 40%, transparent); border-radius: 4px;
    }
    .viz-premove-overlay {
      position: absolute;
      width: 12.5%; height: 12.5%;
      background: var(--rh-info);
      opacity: 0.45;
      pointer-events: none;
      z-index: 49;
    }
    .current-piece-overlay {
      position: absolute;
      width: 12.5%; height: 12.5%;
      box-sizing: border-box;
      border: max(0.35vmin, 2px) solid var(--rh-info);
      opacity: 0.7;
      pointer-events: none;
      z-index: 48;
    }
    .kbd-status { flex-basis: 100%; }
    /* Im Vollbild liegt das Feld unten links über dem schwarzen Balken (sonst schwarz auf schwarz neben dem Brett). */
    .board-fs-host:fullscreen .kbd-move:focus-within {
      position: absolute; left: 8px; bottom: 8px; z-index: 60;
      padding: 6px 10px; border-radius: 6px; background: #fff; color: #000;
    }
  `]
})
export class PuzzleBoardComponent implements AfterViewInit, OnChanges, OnDestroy {
  /** Eingaben, die Stellung oder Zug-Interaktion bestimmen — nur sie lösen in ngOnChanges ein `ground.set` aus. */
  static readonly PositionInputs = ['fen', 'orientation', 'turnColor', 'dests', 'lastMove', 'viewOnly', 'check', 'premovable',
    'visualization', 'moveColor'] as const;

  @Input() fen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  @Input() orientation: Color = 'white';
  @Input() turnColor: Color = 'white';
  @Input() dests: Map<Key, Key[]> = new Map();
  @Input() lastMove?: [Key, Key];
  @Input() viewOnly = false;
  @Input() check = false;
  @Input() premovable = false;
  /**
   * Weiterziehen per Klick (Nutzerwunsch 30.11.2026: „Turm, dann c8, dann f8 anklicken“): Nach einem per Klick
   * eingegebenen Zug bleibt die gezogene Figur ausgewählt, solange das Brett Vorzüge annimmt (`premovable`). Ein Klick
   * auf ein Feld, das sie (Vorzug-Geometrie wie bei chessground, Hindernisse egal) erreicht, wird ihr Vorzug; eine
   * eigene Figur wählt wie gewohnt diese, ein unerreichbares Feld verhält sich wie ohne Auswahl. Nur die Löser-Bretter
   * (Puzzles, Endless, Buch-Puzzles, E-Book-Lösen) schalten das ein; Ziehen und Tastatur bleiben unverändert.
   */
  @Input() premoveChain = false;
  /** Welche Seite ziehen darf (auch vorziehen); ohne Angabe die Seite der Brett-Ausrichtung. Das E-Book-Brett dreht
   *  sein Brett auf Wunsch, ohne die Farbe des Lösers zu tauschen (1.011.0). */
  readonly moveColor = input<Color | undefined>(undefined);
  private get mover(): Color { return this.moveColor() ?? this.orientation; }
  /** Festes Brett-Design/Figurensatz — die Puzzle-Löser setzen es (Optik je Puzzle: fest/zufällig/verrückt, eigener
   *  Einstellungs-Dialog). Leer = Einstellung des Nutzers, folgt ihr sofort, und die Knopfzeile zeigt „Brett & Figuren“
   *  (z. B. „Linien durchsehen“ im Kurs, 1.090.0). */
  @Input() boardTheme?: string | null;
  @Input() pieceSet?: string | null;
  private readonly userLook = injectBoardLook();
  /** „Brett & Figuren“ trotz Nutzer-Optik weglassen — die Kalkulation hat die Auswahl in ihren eigenen Einstellungen. */
  readonly lookButton = input(true);
  get followsPrefs(): boolean { return !this.boardTheme && !this.pieceSet; }
  get effectiveBoardTheme(): string {
    return this.boardTheme || this.userLook().boardTheme;
  }
  get effectivePieceSet(): string {
    return this.pieceSet || this.userLook().pieceSet;
  }
  /** Crazy-Figuren-Modus: 'piece' (je Figur) oder 'square' (Feld bestimmt den Stil, `?anarchy=max+1`). */
  @Input() crazyPieceMode: CrazyPieceMode = 'piece';
  /** Vollbild-Knopf in der Brett-Ecke anbieten (Standard: ja). */
  @Input() allowFullscreen = true;
  /** Umwandlung ohne Auswahl immer zur Dame (Kinderseite: ein Schritt weniger, Unterverwandlung
   *  kommt dort nicht vor). Standard: Auswahl anzeigen. */
  @Input() autoQueen = false;
  /** Diese Figur bleibt ausgewaehlt (KidHub-Sternenjagd: nur eine Figur — das Kind tippt nur das Zielfeld). Nach einem
   *  Klick daneben, der die Auswahl aufhebt, wird sie gleich wieder ausgewaehlt. `undefined` = wie bisher. */
  @Input() autoSelect?: Key;
  /** Visualisierungs-Level (0 = aus, >=1 = aktiv): Brett bleibt eingefroren, Klicks (Von→Nach)
   *  werden als Koordinaten erfasst und als moveMade emittiert (kein figurenbasiertes Ziehen). */
  @Input() visualization = 0;
  /** Tatsaechliche chess.js-FEN (im Viz-Modus weicht `fen` als frozen-Brett davon ab).
   *  Wird im Viz-Modus für Promotion-Erkennung und Legalitäts-Check beim 2. Klick genutzt. */
  @Input() actualFen?: string;
  /** Letzter Gegnerzug als Pfeil (nur im Viz-Modus 1-4 gesetzt; via setAutoShapes gerendert). */
  @Input() vizOpponentArrow?: [Key, Key];
  /** Pfeilfarbe für den Gegnerzug (chessground-Brush). Crazy-Modus nutzt 'green', Viz-Modus 'red'. */
  @Input() vizOpponentArrowBrush = 'red';
  /** Board-Annotationen zum aktuellen Review-Zug (Chessable [%cal]/[%csl] → Pfeile/Feld-Markierungen).
   *  Nur im Review/Info-Modus gesetzt; via setAutoShapes zusammen mit dem Gegnerzug-Pfeil gerendert. */
  @Input() reviewShapes: DrawShape[] = [];
  /** Kennung der gerade gezeigten Aufgabe (Puzzle, Buchlinie, Arbeitsblatt-Aufgabe …). Wechselt sie, verschwindet die
   *  Feld-Auswahl des Trainingsmodus (grüner Ring + gemerktes Ausgangsfeld) — sonst stand sie auf dem nächsten Puzzle
   *  noch da (User 03.12.), und der nächste Tipp zog vom alten Feld. Rechtsklick-Felder/-Pfeile räumt chessground schon
   *  selbst ab (`set({ fen })` leert `drawable.shapes`); Markierungen der App (`reviewShapes` …) bleiben unberührt. */
  @Input() taskKey: unknown;

  @Output() moveMade = new EventEmitter<{ orig: Key; dest: Key; promotion?: string }>();

  @ViewChild('boardEl') boardEl!: ElementRef<HTMLElement>;

  private ground?: Api;
  private resizeObserver?: ResizeObserver;
  /** Brettmaße vor jedem Klick frisch messen (verschobenes Brett, 2026-12-01) — Abmeldung. */
  private offFreshBounds?: () => void;
  private hideObserver?: ResizeObserver;
  private premoveTimer?: ReturnType<typeof setTimeout>;
  private destroyed = false;
  private initAttempts = 0;
  private pendingPremove?: { orig: Key; dest: Key };
  /** Weiterziehen (premoveChain): Zielfeld des letzten Klick-Zugs, bis die nächste Stellung entscheidet, ob die
   *  Figur im Griff bleibt. */
  private chainPending?: Key;
  /** Weiterziehen: die gerade im Griff gehaltene Figur (chessground-Auswahl bzw. Viz-Auswahl). */
  private chainHeld?: Key;
  /** Letztes Antippen ohne Viz-Modus: Feld + damals gewählte Figur (erkennt Klick-Züge gegenüber Ziehen). */
  private chainClick?: { key: Key; selected?: Key };
  /**
   * Ein-Klick (Nutzerwunsch 01.12.2026: „wenn die aktuell gefahrene Figur dahin weiterfahren kann, soll sie das“): die
   * zuletzt gezogene eigene Figur (jeder Zugweg, eine Umwandlung zählt als die neue Figur). Ist der Löser wieder am Zug
   * und tippt ein Feld an, das sie legal erreicht, zieht sie dorthin, ohne vorher angetippt zu werden. Eine angetippte
   * eigene Figur hat Vorrang (normale Auswahl), eine geschlagene Figur ist keine aktuelle mehr. Nur mit `premoveChain`.
   */
  private currentPiece?: Key;
  /** Feld der aktuellen Figur, solange der Löser am Zug ist (dezenter Rahmen im Template), sonst null. */
  currentPieceMark: Key | null = null;
  private vizFrom?: Key;
  /**
   * Vorgemerkter Zug im Trainingsmodus (Viz-Brett, Nutzerwunsch 30.11.2026 „Premove im Endless-Trainingsmodus“):
   * solange der Löser NICHT am Zug ist (`premovable`, d. h. der Antwortzug läuft — 400 ms), wird ein angetippter oder
   * gezogener Zug nicht verworfen, sondern hier gemerkt und beim Übergang zurück an den Löser als ganz normaler Zug
   * gemeldet. Ist er dann illegal (die Antwort hat die Figur geschlagen, den Weg verstellt …), fällt er wortlos weg —
   * wie ein illegaler Premove bei chessground; ein legaler, aber falscher Zug zählt wie jeder andere Fehlzug.
   */
  vizPremove: { orig: Key; dest: Key } | null = null;
  /** Weiterziehen: der vorgemerkte Viz-Zug wurde angetippt (nicht gezogen) → nach dem Ausführen bleibt die Figur im Griff. */
  private vizPremoveByTap = false;
  private vizPremoveTimer?: ReturnType<typeof setTimeout>;
  /** Aktuell im Viz-Modus angetapptes Feld — rendert den grünen Overlay-Ring oben drüber. */
  vizSelectedSquare: Key | null = null;
  // Geste-Tracking im Viz-Modus (Tap vs. Ziehen). Nur EINE Geste gleichzeitig,
  // identifiziert über die pointerId (Multi-Touch-fest).
  private vizPointerId?: number;
  private vizPointerStartKey?: Key;
  private vizPointerStartX = 0;
  private vizPointerStartY = 0;

  // Umwandlungs-Dialog: Sichtbarkeit HAENGT an pendingPromotion (ein Zustand statt zweier,
  // die auseinanderlaufen koennen). Positionierung, Figurengrafik und der Ghost-Tap-Schutz
  // liegen in PromotionPickerComponent - dieselbe, die auch das Analysebrett benutzt.
  pendingPromotion: { orig: Key; dest: Key } | null = null;
  promotionColor: 'w' | 'b' = 'w';
  /**
   * Umwandlungs-Auswahl und Viz-Ring kommen aus chessgrounds eigenem Zug-Ereignis bzw. aus den
   * eigenen Pointer-Listenern — kein Template-Ereignis, also markiert Angular nichts. Unter einer
   * OnPush-Seite (Repertoire-Trainer, Abweichungs-Trainer, KidHub) zeichnete das Brett die Auswahl
   * dann nie (Angular 22: die nicht markierte OnPush-Elternansicht wird übersprungen).
   */
  private readonly cdr = inject(ChangeDetectorRef);
  /** Ein-Klick: jeder gemeldete Zug macht sein Zielfeld zur aktuellen Figur (alle Zugwege laufen über moveMade). */
  private readonly currentPieceSub = this.moveMade.subscribe(m => {
    if (!this.premoveChain) return;
    this.currentPiece = m.dest;
    this.currentPieceMark = null;
  });

  // Zug-Eingabe per Tastatur (F2-004)
  private static nextKbdId = 0;
  readonly kbdId = `kbd-move-${PuzzleBoardComponent.nextKbdId++}`;
  /** Rückmeldung unter dem Eingabefeld (Live-Region); null = nichts zu sagen. */
  kbdFeedback: KeyboardFeedback | null = null;

  ngAfterViewInit(): void {
    this.ensureChessgroundCss();
    this.initBoard();
    this.offFreshBounds = refreshBoundsOnPointerDown(this.boardEl.nativeElement, () => this.ground);
    // Eigene Capture-Listener für den Visualisierungs-Modus: erfassen jede Geste als
    // Brett-Koordinate (unabhängig davon, welche Figur auf dem eingefrorenen Brett steht).
    // pointerdown merkt sich das Startfeld, pointerup entscheidet Tap vs. Ziehen.
    this.boardEl.nativeElement.addEventListener('pointerdown', this.onVizPointerDown, true);
    this.boardEl.nativeElement.addEventListener('pointerup', this.onVizPointerUp, true);
    this.boardEl.nativeElement.addEventListener('pointercancel', this.onVizPointerCancel, true);
    this.boardEl.nativeElement.addEventListener('pointerdown', this.onChainPointerDown, true);
  }

  /**
   * Weiterziehen ohne Viz-Modus: merkt sich vor chessground (Capture-Phase, Pointer- vor Maus-/Touch-Ereignis), welches
   * Feld bei welcher Auswahl angetippt wurde — so ist ein Zug „per Klick“, wenn das angetippte Feld das Ziel und die
   * vorher gewählte Figur der Ursprung ist. Jedes Antippen beendet den Griff; tippt man dabei eine eigene Figur an,
   * wird die gehaltene Figur zuerst abgewählt, sonst machte chessground daraus einen Vorzug auf die eigene Figur.
   */
  private onChainPointerDown = (ev: PointerEvent): void => {
    if (this.visualization || !this.ground || ev.button > 0) return;
    const key = this.keyFromPointer(ev);
    const cur = key ? this.oneClickOrigin(key) : undefined;
    if (cur && key) {
      // Ein-Klick: die aktuelle Figur VOR chessground auswählen — chessground macht aus diesem Tipp dann ihren Zug
      // (gewählte Figur + erreichbares Feld), Umwandlung und Klick-Kette laufen wie nach „Figur, dann Ziel“.
      this.ground.selectSquare(cur);
      this.chainClick = { key, selected: cur };
      this.chainPending = undefined;
      this.chainHeld = undefined;
      return;
    }
    this.chainClick = key ? { key, selected: this.ground.state.selected } : undefined;
    this.chainPending = undefined;
    const held = this.chainHeld;
    if (!held) return;
    this.chainHeld = undefined;
    if (key && this.ground.state.selected === held && this.ground.state.pieces.get(key)?.color === this.mover) {
      // Auch die gehaltene Figur selbst (Meldung 01.12.2026, Handy, Endless auf Zeit: „Premove ging nicht“): wer
      // gewohnt Figur → Ziel tippt, tippt die schon gehaltene Figur erneut an. chessground hob die Auswahl damit auf
      // (Tipp auf die ausgewählte Figur = abwählen), das Ziel danach ging ins Leere. Erst abwählen → chessground
      // wählt sie mit diesem Tipp neu aus, sie bleibt im Griff.
      this.ground.selectSquare(null);
      this.chainClick = { key };
    }
  };

  /** Ist der Löser gerade selbst am Zug (keine Vorzug-Phase, nicht Nur-Anschauen)? */
  private get solverToMove(): boolean {
    if (this.viewOnly || this.premovable) return false;
    return this.visualization > 0 || this.turnColor === this.mover;
  }

  /** Ein-Klick ohne Viz-Modus: zieht ein Tipp auf `key` die aktuelle Figur? Dann ihr Feld, sonst undefined. */
  private oneClickOrigin(key: Key): Key | undefined {
    const cur = this.currentPiece;
    const g = this.ground;
    if (!cur || !g || !this.premoveChain || !this.solverToMove || key === cur) return undefined;
    if (g.state.selected && g.state.selected !== cur) return undefined;      // bewusst andere Figur gewählt
    if (g.state.pieces.get(key)?.color === this.mover) return undefined;   // eigene Figur: normale Auswahl
    return this.dests.get(cur)?.includes(key) ? cur : undefined;
  }

  /**
   * Ein-Klick: nach jeder neuen Stellung prüfen, ob die aktuelle Figur noch steht (geschlagen, Stellung gewechselt,
   * Lösen vorbei → weg) und ob ihr Rahmen gezeigt wird (nur, wenn der Löser am Zug ist).
   */
  private settleCurrentPiece(changes: SimpleChanges): void {
    const key = this.currentPiece;
    const viz = this.visualization > 0;
    const fenChange = changes[viz ? 'actualFen' : 'fen'];
    const switched = !!fenChange && !fenChange.firstChange
      && isBoardSwitch(fenChange.previousValue, (viz ? this.actualFen : this.fen) ?? '');
    const own = !!key && (viz ? this.actualPieceColor(key) === this.mover
                              : this.ground?.state.pieces.get(key)?.color === this.mover);
    if (!key || !this.premoveChain || this.viewOnly || !own || switched || 'orientation' in changes) {
      this.currentPiece = undefined;
    }
    const mark = this.currentPiece && this.solverToMove ? this.currentPiece : null;
    if (mark !== this.currentPieceMark) {
      this.currentPieceMark = mark;
      this.cdr.markForCheck();
    }
  }

  /** Nimmt das Brett gerade Vorzüge zum Weiterziehen an? */
  private get chainOpen(): boolean {
    if (!this.premoveChain || !this.premovable || this.viewOnly) return false;
    return this.visualization > 0 || this.turnColor !== this.mover;
  }

  /**
   * Nach einer neuen Stellung: Kam sie aus einem Klick-Zug und nimmt das Brett jetzt Vorzüge an, bleibt die gezogene
   * Figur ausgewählt (chessground zeigt dann ihre Vorzug-Ziele). Endet die Vorzug-Phase, ohne dass weitergezogen wurde,
   * wird die gehaltene Figur wieder abgewählt — am Zug soll ein Klick nichts Unerwartetes ziehen.
   */
  private settlePremoveChain(): void {
    const open = this.chainOpen;
    const viz = this.visualization > 0;
    const pending = this.chainPending;
    if (pending) {
      this.chainPending = undefined;
      if (!open) return;
      if (viz) {
        if (this.vizPremove || this.vizFrom || this.actualPieceColor(pending) !== this.mover) return;
        this.vizFrom = pending;
        this.chainHeld = pending;
        this.markVizSelection(pending);
        return;
      }
      const g = this.ground;
      if (!g || g.state.premovable.current || g.state.pieces.get(pending)?.color !== this.mover) return;
      if (g.state.selected) g.selectSquare(null);
      g.selectSquare(pending);
      if (g.state.selected === pending) this.chainHeld = pending;
      return;
    }
    const held = this.chainHeld;
    if (!held || open) return;
    this.chainHeld = undefined;
    if (viz) {
      if (this.vizFrom === held) { this.vizFrom = undefined; this.clearVizSelection(); }
    } else if (this.ground?.state.selected === held) {
      this.ground.selectSquare(null);
    }
  }

  /** Erreicht die gehaltene Figur `dest` als Vorzug (Figuren-Geometrie in der tatsächlichen Stellung)? */
  private vizChainReaches(orig: Key, dest: Key): boolean {
    if (!this.actualFen) return false;
    try {
      return premoveDests(readFen(this.actualFen.split(' ')[0]), orig, true).includes(dest);
    } catch {
      return false;
    }
  }

  /**
   * Rechnet einen Pointer-Event in ein Brettfeld um. Ohne `clampToBoard` → null außerhalb des
   * Bretts; mit `clampToBoard` → das nächstgelegene Randfeld (für Drag-Release knapp daneben,
   * das dank setPointerCapture außerhalb des Bretts ankommen kann).
   */
  private keyFromPointer(ev: PointerEvent, clampToBoard = false): Key | null {
    return keyAtPoint(this.boardEl.nativeElement.getBoundingClientRect(), ev.clientX, ev.clientY, this.orientation,
                      clampToBoard);
  }

  /** Drag-Schwelle in px, skaliert an der aktuellen Feldgröße (mobil-tauglich). */
  private vizDragThresholdPx(): number {
    return vizDragThresholdPx(this.boardEl.nativeElement.getBoundingClientRect().width);
  }

  private resetVizGesture(): void {
    this.vizPointerId = undefined;
    this.vizPointerStartKey = undefined;
  }

  private onVizPointerDown = (ev: PointerEvent): void => {
    if (!this.visualization || !this.ground) return;
    // Rechtsklick/Sekundärtaste NICHT abfangen: Chessground zeichnet damit Pfeile/Kreise
    // (auch im Viz-Modus). preventDefault würde sonst den kompatiblen mousedown unterdrücken,
    // auf dem chessgrounds drawable hört → im Viz-Modus ließen sich keine Pfeile ziehen.
    if (ev.button > 0) {
      if (ev.button === 2 && this.vizPremove) this.cancelVizPremove();   // Rechtsklick hebt den Vorzug auf
      return;
    }
    ev.preventDefault();
    ev.stopPropagation();              // verhindert, dass Chessground den Klick (Figur wählen) verarbeitet
    // Nur EINE Geste gleichzeitig verfolgen — ein zweiter (Multi-Touch-)Finger wird ignoriert,
    // damit er die Start-Koordinaten der laufenden Geste nicht überschreibt.
    if (this.vizPointerId !== undefined) return;
    const key = this.keyFromPointer(ev);
    if (!key) return;                  // Start außerhalb des Bretts → keine Geste
    this.vizPointerId = ev.pointerId;
    this.vizPointerStartKey = key;
    this.vizPointerStartX = ev.clientX;
    this.vizPointerStartY = ev.clientY;
    // Pointer einfangen, damit das pointerup auch dann ankommt, wenn der Finger das Brett
    // beim Ziehen kurz verlässt.
    try { this.boardEl.nativeElement.setPointerCapture(ev.pointerId); } catch { /* nicht unterstützt */ }
  };

  private onVizPointerUp = (ev: PointerEvent): void => {
    if (!this.visualization || !this.ground) return;
    // Rechtsklick-Loslassen durchreichen (Pfeil-Zeichnen, siehe onVizPointerDown).
    if (ev.button > 0) return;
    ev.preventDefault();
    ev.stopPropagation();
    // Nur das pointerup der aktiven Geste behandeln (Multi-Touch-fest).
    if (this.vizPointerId === undefined || ev.pointerId !== this.vizPointerId) return;
    const startKey = this.vizPointerStartKey;
    const startX = this.vizPointerStartX;
    const startY = this.vizPointerStartY;
    this.resetVizGesture();
    if (!startKey) return;
    // Drag-Release knapp neben dem Brett (durch Pointer-Capture möglich) aufs nächste Randfeld clampen.
    const endKey = this.keyFromPointer(ev, true) ?? startKey;
    const movedFar = Math.hypot(ev.clientX - startX, ev.clientY - startY) >= this.vizDragThresholdPx();
    // Ziehgeste (Finger merklich bewegt UND auf einem anderen Feld losgelassen) → Start→Ziel
    // direkt als Zug werten, damit „Figur ziehen" im Viz-Modus genauso geht wie Antippen.
    if (movedFar && endKey !== startKey) {
      this.handleVizDrag(startKey, endKey);
    } else {
      this.handleVizTap(startKey);
    }
  };

  private onVizPointerCancel = (ev: PointerEvent): void => {
    // Vom OS abgebrochene Geste (Scroll/Palm/App-Wechsel) → State sauber zurücksetzen,
    // sonst bliebe die laufende Geste „hängen".
    if (ev.pointerId === this.vizPointerId) this.resetVizGesture();
  };

  /** Zwei-Tap-Auswahl: 1. Tap wählt das Ausgangsfeld, 2. Tap das Zielfeld. */
  private handleVizTap(key: Key): void {
    // Ein Tipp, während ein Vorzug wartet, hebt ihn auf (wie bei chessground) — und wählt nichts Neues aus.
    if (this.vizPremove) { this.cancelVizPremove(); return; }
    const held = this.chainHeld;
    this.chainHeld = undefined;
    this.chainPending = undefined;
    // Weiterziehen: ein Feld, das die gehaltene Figur nicht erreicht (und keine eigene Figur), verhält sich wie ohne
    // Auswahl — es wird neu ausgewählt. Erreichbares Feld bzw. eigene Figur laufen den gewohnten Weg (Vorzug / Auswahl).
    if (held && this.vizFrom === held && key !== held && this.vizPremoveOpen
        && this.actualPieceColor(key) !== this.mover && !this.vizChainReaches(held, key)) {
      this.vizFrom = key;
      this.markVizSelection(key);
      return;
    }
    // Ein-Klick im Trainingsmodus: nichts gewählt, am Zug, Feld ohne eigene Figur, die aktuelle Figur zieht legal hin.
    const cur = this.currentPiece;
    if (!this.vizFrom && cur && this.premoveChain && this.solverToMove && key !== cur
        && this.actualPieceColor(key) !== this.mover
        && this.isVizLegalMove(cur, key, this.detectVizPromotion(cur, key))) {
      this.commitVizMove(cur, key, key, true);
      return;
    }
    if (!this.vizFrom || (held && key === held && this.vizFrom === held)) {
      // Erneuter Tipp auf die gehaltene Figur wählt sie (bewusst) aus, statt sie abzuwählen — wie ohne Trainingsmodus.
      this.vizFrom = key;
      this.markVizSelection(key);
      return;
    }
    if (key === this.vizFrom) {                    // gleiches Feld → Auswahl aufheben
      this.vizFrom = undefined;
      this.clearVizSelection();
      return;
    }
    // Illegaler 2. Tap → das eben getippte Feld wird neues Ausgangsfeld (gewohntes Tap-Verhalten).
    this.commitVizMove(this.vizFrom, key, key, true);
  }

  /** Ziehgeste Start→Ziel. Illegal → Startfeld bleibt ausgewählt (Orientierung bleibt erhalten). */
  private handleVizDrag(orig: Key, dest: Key): void {
    this.chainHeld = undefined;
    this.chainPending = undefined;
    this.commitVizMove(orig, dest, orig);
  }

  /**
   * Gemeinsamer Zug-Commit für Tap (2. Tap) und Drag: Promotion-Erkennung, Legalitäts-Check,
   * Auswahl-Reset und Emit. `reselectOnIllegal` legt fest, welches Feld bei illegalem Zug
   * neu ausgewählt wird (Tap: das Zielfeld; Drag: das Startfeld).
   * Promotion-Erkennung läuft über die tatsächliche chess.js-Stellung (das eingefrorene Brett
   * weiß nichts vom Bauern, der durch bisherige Viz-Züge auf die 7. Reihe gekommen ist).
   */
  private commitVizMove(orig: Key, dest: Key, reselectOnIllegal: Key, byTap = false): void {
    if (this.vizPremoveOpen) { this.queueVizPremove(orig, dest, reselectOnIllegal, byTap); return; }
    const promo = this.detectVizPromotion(orig, dest);
    if (!this.isVizLegalMove(orig, dest, promo)) {
      this.vizFrom = reselectOnIllegal;
      this.markVizSelection(reselectOnIllegal);
      return;
    }
    this.vizFrom = undefined;
    this.clearVizSelection();
    if (promo) {
      this.showVizPromotionDialog(orig, dest);
      return;
    }
    if (byTap && this.premoveChain) this.chainPending = dest;
    this.moveMade.emit({ orig, dest });
  }

  /** Nimmt das Viz-Brett gerade Vorzüge an? Nur mit `premovable` (der Löser wartet auf die Antwort) und nicht
   *  im Nur-Anschauen. Der Kalkulations-Modus setzt `premovable` nie → unverändert. */
  private get vizPremoveOpen(): boolean {
    return this.visualization > 0 && this.premovable && !this.viewOnly;
  }

  /** Farbe der Figur auf `key` in der tatsächlichen Stellung (`actualFen`), sonst null. */
  private actualPieceColor(key: Key): Color | null {
    if (!this.actualFen) return null;
    try {
      const piece = new Chess(this.actualFen).get(key as Square);
      return piece ? (piece.color === 'w' ? 'white' : 'black') : null;
    } catch {
      return null;
    }
  }

  /**
   * Vorzug merken. Plausibel ist er nur, wenn auf `orig` eine eigene Figur steht und `dest` nicht von einer
   * eigenen besetzt ist (die Antwort des Gegners kann eigene Figuren nicht bewegen) — sonst wie ein illegaler Zug:
   * `reselectOnIllegal` wird ausgewählt. Ob der Zug wirklich geht, entscheidet erst die Stellung nach der Antwort.
   */
  private queueVizPremove(orig: Key, dest: Key, reselectOnIllegal: Key, byTap = false): void {
    const own = this.mover;
    if (this.actualPieceColor(orig) !== own || this.actualPieceColor(dest) === own) {
      this.vizFrom = reselectOnIllegal;
      this.markVizSelection(reselectOnIllegal);
      return;
    }
    this.vizFrom = undefined;
    this.clearVizSelection();
    this.vizPremove = { orig, dest };
    this.vizPremoveByTap = byTap && this.premoveChain;
    this.cdr.markForCheck();
  }

  /** Vorzug verwerfen (Tipp, Rechtsklick, Escape, Ende des Lösens). */
  cancelVizPremove(): void {
    if (this.vizPremoveTimer) { clearTimeout(this.vizPremoveTimer); this.vizPremoveTimer = undefined; }
    this.vizPremoveByTap = false;
    if (!this.vizPremove) return;
    this.vizPremove = null;
    this.cdr.markForCheck();
  }

  /** Jeden vorgemerkten Zug (Trainingsmodus wie chessground) samt gehaltener Figur verwerfen — der Aufrufer nimmt die
   *  Stellung zurück, statt zu antworten (E-Book-Brett: Zurücksetzen, Mausrutscher, anderes Diagramm). */
  cancelPremoves(): void {
    this.cancelVizPremove();
    if (this.premoveTimer) { clearTimeout(this.premoveTimer); this.premoveTimer = undefined; }
    this.ground?.cancelPremove();
    this.chainPending = undefined;
    this.currentPiece = undefined;
    const held = this.chainHeld;
    this.chainHeld = undefined;
    if (!held) return;
    if (this.vizFrom === held) { this.vizFrom = undefined; this.clearVizSelection(); }
    else if (this.ground?.state.selected === held) this.ground.selectSquare(null);
  }

  /**
   * Nach jeder Eingabe-Änderung: Lösen vorbei (Nur-Anschauen, Viz aus — gelöst, gescheitert, nächstes Puzzle) →
   * Vorzug weg; der Löser ist wieder am Zug (`premovable` aus) → Vorzug spielen. Gespielt wird im nächsten Takt
   * (nicht mitten in ngOnChanges) und nur, wenn das Brett dann noch Züge annimmt.
   */
  private settleVizPremove(): void {
    if (!this.vizPremove) return;
    if (this.viewOnly || !this.visualization) { this.cancelVizPremove(); return; }
    if (this.premovable || this.vizPremoveTimer) return;
    this.vizPremoveTimer = setTimeout(() => {
      this.vizPremoveTimer = undefined;
      const p = this.vizPremove;
      const byTap = this.vizPremoveByTap;
      this.vizPremove = null;
      this.vizPremoveByTap = false;
      this.cdr.markForCheck();
      if (!p || this.destroyed || this.viewOnly || !this.visualization || this.premovable) return;
      const promo = this.detectVizPromotion(p.orig, p.dest);
      if (!this.isVizLegalMove(p.orig, p.dest, promo)) return;   // nach der Antwort illegal → wortlos verworfen
      if (promo) { this.showVizPromotionDialog(p.orig, p.dest); return; }
      // Angetippter Vorzug → die Figur bleibt danach im Griff, die Klick-Kette geht weiter (wie nach einem Tipp-Zug).
      if (byTap) this.chainPending = p.dest;
      this.moveMade.emit({ orig: p.orig, dest: p.dest });
    }, 0);
  }

  /** Linker Offset (in %) eines Feldes auf dem Brett (Auflagen wie der Vorzug). */
  squareLeftPct(key: Key): number { return squareLeftPct(key, this.orientation); }

  /** Oberer Offset (in %) eines Feldes auf dem Brett. */
  squareTopPct(key: Key): number { return squareTopPct(key, this.orientation); }

  /**
   * Markiert die Viz-Auswahl visuell. Der primäre Marker ist ein DOM-Overlay-`<div>`
   * (über `vizSelectedSquare` ans Template gebunden) — komplett unabhängig von
   * chessgrounds SVG-Drawable-Layer, damit auf jedem Gerät verlässlich ein dicker
   * grüner Ring um das angetappte Feld erscheint. Zusätzlich noch chessgrounds
   * `selectSquare`/`setShapes` als Bonus, falls die Theme/Brushes greifen.
   */
  private markVizSelection(key: Key): void {
    this.vizSelectedSquare = key;
    this.cdr.markForCheck();
    if (!this.ground) return;
    this.ground.setShapes([{ orig: key, brush: 'green', modifiers: { lineWidth: 22 } }]);
    try { this.ground.selectSquare(key, true); } catch { /* alte chessground-Version */ }
  }

  private clearVizSelection(): void {
    this.vizSelectedSquare = null;
    this.cdr.markForCheck();
    if (!this.ground) return;
    this.ground.setShapes([]);
    try { this.ground.selectSquare(null); } catch { /* alte chessground-Version */ }
  }

  /**
   * Trainingsmodus-Auswahl (Ring + `vizFrom`) gehört zur laufenden Aufgabe: Lösen vorbei (Viz aus — gelöst, aufgegeben,
   * Ansehen) oder andere Aufgabe (`taskKey`) → weg. Wie beim Vorzug (`settleVizPremove`); bis 1.097.4 blieb der Ring
   * nach „Aufgeben“ stehen und wanderte aufs nächste Puzzle mit.
   */
  private settleVizSelection(changes: SimpleChanges): void {
    if (!this.vizFrom && !this.vizSelectedSquare) return;
    const task = changes['taskKey'];
    const newTask = !!task && !task.firstChange && task.previousValue !== task.currentValue;
    if (!newTask && this.visualization > 0) return;
    this.vizFrom = undefined;
    this.clearVizSelection();
  }

  private applyAutoSelect(): void {
    const key = this.autoSelect;
    if (!key || !this.ground || this.destroyed || this.viewOnly || this.visualization > 0) return;
    if (this.ground.state.selected === key || this.ground.state.pieces.get(key) === undefined) return;
    // Erst abwaehlen: mit einer anderen Auswahl hielte chessground das Feld fuer ein Zugziel.
    if (this.ground.state.selected) this.ground.selectSquare(null);
    this.ground.selectSquare(key);
  }

  /** Markierungen, die auf ein noch ungemessenes Brett gesetzt werden sollten (siehe applyAutoShapes). */
  private shapesPending = false;

  private applyAutoShapes(): void {
    if (!this.ground) return;
    // Ungemessenes/verborgenes Brett: chessground rechnet Markierungen aus den gemerkten Brettmaßen — 0 × 0 ergibt
    // `<line x1="NaN">` / `translate(NaN,NaN)` (KidHub Sternenjagd, Design-Runde d3). Wie chess-board.applyArrows:
    // alte Markierungen weg, merken, nach dem nächsten Messen (ResizeObserver/redrawAll) nachholen.
    const board = this.boardEl?.nativeElement?.querySelector?.('cg-board') as HTMLElement | null;
    const rect = board?.getBoundingClientRect();
    if (rect && (rect.width === 0 || rect.height === 0)) {
      if (this.ground.state.drawable.autoShapes.length > 0) this.ground.setAutoShapes([]);
      this.shapesPending = true;
      return;
    }
    this.shapesPending = false;
    // chessground merkt sich die Brettmaße (memo) — beim ersten Aufruf auf dem ungemessenen Brett 0 × 0. Wurde danach
    // noch nicht neu gezeichnet, rechnete customSvg (KidHub-Sterne) weiter damit: `translate(NaN,NaN)`. Frisch messen.
    (this.ground.state.dom?.bounds as { clear?: () => void } | undefined)?.clear?.();
    // Alle Auto-Shapes in EINEM setAutoShapes-Aufruf zusammenführen:
    //  • Review-Annotationen (Chessable-Pfeile/Feld-Markierungen zum aktuellen Zug),
    //  • Gegnerzug-Pfeil (Viz-Modus: Board eingefroren; Crazy-Modus: Zug schlecht erkennbar).
    const shapes: DrawShape[] = this.reviewShapes ? [...this.reviewShapes] : [];
    if (this.vizOpponentArrow) {
      shapes.push({ orig: this.vizOpponentArrow[0], dest: this.vizOpponentArrow[1], brush: this.vizOpponentArrowBrush });
    }
    this.ground.setAutoShapes(shapes);
  }

  /** Linker Offset (in %) des Overlay-Rings — abhängig von Orientation und Feldkoordinate. */
  get vizSelectOverlayLeft(): number {
    return this.vizSelectedSquare ? squareLeftPct(this.vizSelectedSquare, this.orientation) : 0;
  }

  /** Top-Offset (in %) des Overlay-Rings — abhängig von Orientation und Feldkoordinate. */
  get vizSelectOverlayTop(): number {
    return this.vizSelectedSquare ? squareTopPct(this.vizSelectedSquare, this.orientation) : 0;
  }

  /** Erkennt einen Bauern-Promotion-Zug im Viz-Modus (anhand actualFen, nicht des frozen Bretts). */
  private detectVizPromotion(orig: Key, dest: Key): boolean {
    if (!this.actualFen) return false;
    const destRank = dest[1];
    if (destRank !== '1' && destRank !== '8') return false;
    try {
      const c = new Chess(this.actualFen);
      const piece = c.get(orig as Square);
      return piece?.type === 'p';
    } catch {
      return false;
    }
  }

  /** Prüft ob (orig→dest) ein legaler Zug in der aktuellen chess.js-Stellung ist. */
  private isVizLegalMove(orig: Key, dest: Key, promotion: boolean): boolean {
    if (!this.actualFen) return true;          // ohne FEN-Info nicht filtern (Fallback)
    try {
      const c = new Chess(this.actualFen);
      const mv = c.move({ from: orig as Square, to: dest as Square, promotion: promotion ? 'q' : undefined });
      return mv !== null;
    } catch {
      return false;
    }
  }

  /** Promotion-Dialog im Viz-Modus — Farbe/Orientierung kommen aus actualFen statt aus dem frozen Brett. */
  private showVizPromotionDialog(orig: Key, dest: Key): void {
    this.pendingPromotion = { orig, dest };
    let color: 'w' | 'b' = this.orientation === 'white' ? 'w' : 'b';
    if (this.actualFen) {
      try {
        const piece = new Chess(this.actualFen).get(orig as Square);
        if (piece) color = piece.color;
      } catch { /* fallback to orientation */ }
    }
    this.promotionColor = color;
    this.cdr.markForCheck();
  }

  /** Enter im Eingabefeld: Zug ausführen; gelungen → Feld leeren (der Fokus bleibt für den nächsten Zug). */
  submitKeyboardMove(input: HTMLInputElement): void {
    if (!input.value.trim()) return;
    if (this.keyboardMove(input.value)) input.value = '';
  }

  /**
   * Ein getippter Zug (F2-004) geht denselben Weg wie ein gezogener: legal in der Stellung und vom Brett gerade
   * angenommen — dann `moveMade`. Ohne Viz-Modus heißt das wie bei chessground: die Seite der Brett-Ausrichtung ist
   * am Zug und der Zug steht in `dests`. Im Viz-Modus zählt wie beim Antippen nur die Legalität in der
   * tatsächlichen Stellung (`actualFen`) — der Kalkulations-Modus gibt dort Züge BEIDER Seiten ein, und die Löser
   * prüfen selbst, ob sie gerade einen Zug erwarten. Eine Umwandlung ohne genannte Figur öffnet die Auswahl (bzw.
   * wird mit `autoQueen` gleich zur Dame). Gibt zurück, ob der Zug angenommen wurde.
   */
  keyboardMove(text: string): boolean {
    if (this.pendingPromotion) return false;
    const viz = this.visualization > 0;
    const fen = viz ? (this.actualFen ?? this.fen) : this.fen;
    const sideToMove: Color = whiteToMove(fen) ? 'white' : 'black';
    // Viz-Brett während der Antwort (Vorzug-Phase): getippt wird nicht vorgemerkt — SAN ist erst in der Stellung
    // nach der Antwort eindeutig. Bisher hieß es dort „ungültiger Zug“, jetzt ehrlich „nicht am Zug“.
    const myTurn = !this.viewOnly && (viz ? !this.premovable : this.turnColor === this.mover);
    if (!myTurn) {
      this.kbdFeedback = { key: 'puzzles.keyboardMove.notYourTurn' };
      return false;
    }
    const lang = typeof document !== 'undefined' ? document.documentElement.lang : 'en';
    const mv = parseKeyboardMove(fen, text, lang);
    if (!mv || (!viz && !this.dests.get(mv.orig)?.includes(mv.dest))) {
      this.kbdFeedback = { key: 'puzzles.keyboardMove.invalid', params: { move: text.trim() } };
      return false;
    }
    this.kbdFeedback = null;
    if (viz && this.vizFrom) { this.vizFrom = undefined; this.clearVizSelection(); }
    if (mv.needsPromotion) {
      if (this.autoQueen) {
        this.moveMade.emit({ orig: mv.orig, dest: mv.dest, promotion: 'q' });
      } else {
        this.pendingPromotion = { orig: mv.orig, dest: mv.dest };
        this.promotionColor = sideToMove === 'white' ? 'w' : 'b';
      }
      return true;
    }
    this.moveMade.emit(mv.promotion
      ? { orig: mv.orig, dest: mv.dest, promotion: mv.promotion }
      : { orig: mv.orig, dest: mv.dest });
    return true;
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    // Escape kann kein Ghost-Tap sein, greift also bewusst auch im Guard-Fenster der
    // Auswahl-Komponente - anders als ein Klick auf den Hintergrund.
    if (this.pendingPromotion) {
      this.cancelPromotion();
    }
    this.cancelVizPremove();
  }

  /**
   * Inject critical chessground CSS rules into <head> as a <style> element.
   * Angular loads the global stylesheet with media="print" (deferred), so
   * chessground base CSS (display:block, position:absolute on custom elements)
   * is NOT available when Chessground first reads getBoundingClientRect().
   * This ensures the rules are immediately available.
   */
  private ensureChessgroundCss(): void {
    if (document.getElementById('cg-critical-css')) return;
    const style = document.createElement('style');
    style.id = 'cg-critical-css';
    style.textContent = `
      .cg-wrap { position: relative; display: block; }
      cg-container { position: absolute; width: 100%; height: 100%; display: block; top: 0; }
      cg-board { position: absolute; top: 0; left: 0; width: 100%; height: 100%; display: block; }
      cg-board square { position: absolute; top: 0; left: 0; width: 12.5%; height: 12.5%; }
      cg-board piece { position: absolute; top: 0; left: 0; width: 12.5%; height: 12.5%; z-index: 2; will-change: transform; }
    `;
    document.head.appendChild(style);
  }

  private initBoard(): void {
    const el = this.boardEl.nativeElement;
    const hostWidth = (el.parentElement as HTMLElement)?.clientWidth || el.clientWidth;

    if (hostWidth === 0 && this.initAttempts < 10) {
      this.initAttempts++;
      requestAnimationFrame(() => this.initBoard());
      return;
    }

    const size = hostWidth || 400;
    el.style.width = `${size}px`;
    el.style.height = `${size}px`;

    // VOR Chessground() anlegen: ResizeObserver melden in Anlegereihenfolge, dieser also vor chessgrounds eigenem.
    // Schrumpft das Brett auf 0 (verborgen, Umbau des Layouts beim Fensterwechsel), rechnet chessground `0 / 0` und
    // malte vorhandene Markierungen mit `translate(NaN,NaN)` / `<line x1="NaN">` (KidHub, UI-Sweep 23.10.2026 trotz
    // kidBoardSize). Darum die Markierungen hier zuerst wegnehmen; der zweite Observer unten holt sie nach dem Messen nach.
    this.hideObserver = new ResizeObserver(entries => {
      const r = entries[entries.length - 1]?.contentRect;
      if (!this.ground || !r || drawableSize(r.width, r.height)) return;
      this.holdBackShapes();
    });
    this.hideObserver.observe(el);

    // IMPORTANT: Never init with viewOnly:true - Chessground only binds
    // mouse/touch event listeners during init, and skips them when viewOnly=true.
    // Later toggling viewOnly via .set() does NOT re-bind the listeners.
    // Instead, control interactivity via movable.color/dests.
    this.ground = Chessground(el, {
      fen: this.fen,
      orientation: this.orientation,
      turnColor: this.turnColor,
      viewOnly: false,
      check: this.check,
      lastMove: this.lastMove as Key[] | undefined,
      animation: boardAnimation(200),  // E-Ink-Modus: aus (docs/DESIGN.md 3.6)
      highlight: { lastMove: true, check: true },
      coordinates: true,
      movable: {
        free: false,
        // Im Viz-Modus chessgrounds eigene Interaktion abschalten — unser
        // pointerdown-Capture übernimmt die Klicks. Sonst frisst chessground
        // den Tap auf dem Handy und unsere Selection wird wieder geleert.
        color: (this.viewOnly || this.visualization > 0) ? undefined : this.mover,
        dests: (this.viewOnly || this.visualization > 0) ? undefined : this.dests,
        showDests: true
      },
      premovable: {
        enabled: this.premovable && this.visualization === 0,
        showDests: true
      },
      // Pfeile/Kreise per Rechtsklick-Ziehen (wie im Analysemodus), auch im viewOnly-Zustand.
      drawable: { enabled: true, visible: true },
      events: {
        move: (orig: Key, dest: Key) => {
          const byClick = this.chainClick?.selected === orig && this.chainClick?.key === dest;
          this.chainClick = undefined;
          if (this.isPromotion(orig, dest)) {
            this.showPromotionDialog(orig, dest);
          } else {
            if (byClick && this.premoveChain) this.chainPending = dest;
            this.moveMade.emit({ orig, dest });
          }
        }
      }
    });

    // Dauer-Auswahl (autoSelect): nach jedem Tippen/Ziehen wieder auswaehlen, wenn chessground sie aufgehoben hat.
    el.addEventListener('pointerup', () => setTimeout(() => this.applyAutoSelect()));
    this.applyAutoSelect();

    // Markierungen, die schon VOR dem Aufbau des Bretts gesetzt waren (KidHub-Sternenjagd: die Sterne stehen ab dem
    // ersten Bild) — ngOnChanges laeuft davor und findet noch kein Brett.
    this.applyAutoShapes();

    // After init, force a redraw to ensure correct dimensions
    requestAnimationFrame(() => this.redrawBoard());

    // Breite nachziehen + neu aufbauen im nächsten Bild, nicht im Callback: Die Brettgröße ändert die Höhe des
    // beobachteten Elternteils, im Callback gäbe das „ResizeObserver loop completed with undelivered notifications".
    let resizeQueued = false;
    this.resizeObserver = new ResizeObserver(() => {
      if (resizeQueued) return;
      resizeQueued = true;
      requestAnimationFrame(() => {
        resizeQueued = false;
        if (this.destroyed) return;
        const hostEl = el.parentElement as HTMLElement;
        const w = hostEl?.clientWidth || el.clientWidth;
        if (w > 0 && w !== el.clientWidth) {
          el.style.width = `${w}px`;
          el.style.height = `${w}px`;
        }
        this.redrawBoard();
      });
    });
    this.resizeObserver.observe(el.parentElement || el);
  }

  /**
   * `redrawAll` nur auf ein Brett, das chessground auch vermessen kann. redrawAll baut cg-board neu, misst frisch und
   * malt die gesetzten Markierungen SOFORT mit. Ist das Brett unter 8 Gerätepixel breit (UI-Sweep 28.10.: Fenster kurz
   * 1 × 1 bzw. 4 × 4 px), rundet chessground den Container auf 0 × 0 ab, und die Sterne der Sternenjagd standen bei
   * `translate(NaN,NaN)`, unsichtbar auch nach dem Wiederherstellen, weil chessground beim Größerwerden keine SVGs
   * neu malt. Darum dann Markierungen zurückhalten und nicht neu aufbauen; sonst nach jedem Neuaufbau die Markierungen
   * mit den frischen Maßen neu setzen.
   */
  private redrawBoard(): void {
    if (!this.ground || this.destroyed) return;
    const r = this.boardEl.nativeElement.getBoundingClientRect();
    if (!drawableSize(r.width, r.height)) {
      this.holdBackShapes();
      return;
    }
    this.ground.redrawAll();
    this.repaintCrazyPieces();   // redrawAll baut die Figuren neu → erneut würfeln/malen
    this.applyAutoShapes();
  }

  /** Markierungen vom (zu kleinen) Brett nehmen und merken; applyAutoShapes holt sie nach dem Messen nach. */
  private holdBackShapes(): void {
    if (this.ground && this.ground.state.drawable.autoShapes.length > 0) this.ground.setAutoShapes([]);
    this.shapesPending = true;
  }

  /**
   * Crazy-Modus: jede Figur einzeln zufällig einfärben (statt „alle Bauern gleich"). Wird nach jedem
   * Brett-Render aufgerufen; bei anderem Figurenset werden etwaige Inline-Hintergründe wieder entfernt.
   * rAF, damit chessground die <piece>-Elemente schon angelegt/verschoben hat.
   */
  private repaintCrazyPieces(): void {
    const root = this.boardEl?.nativeElement;
    if (!root) return;
    requestAnimationFrame(() => {
      if (this.destroyed) return;
      if (this.effectivePieceSet !== '_crazy') { clearCrazyPieces(root); return; }
      paintCrazyPieces(root, this.crazyPieceMode, this.orientation);
      // Square-Modus: nach der chessground-Zug-Animation (~200ms) erneut malen, damit die Figur den
      // Stil ihres ZIEL-Feldes annimmt (während des Gleitens steht sie noch auf dem Startfeld-Stil).
      if (this.crazyPieceMode === 'square') {
        setTimeout(() => { if (!this.destroyed) paintCrazyPieces(root, 'square', this.orientation); }, 230);
      }
    });
  }

  ngOnChanges(changes: SimpleChanges): void {
    // Trainingsmodus: vorgemerkten Zug spielen bzw. verwerfen (im nächsten Takt, siehe settleVizPremove).
    this.settleVizPremove();
    if (!this.ground) return;
    this.settleVizSelection(changes);
    // E-Ink: bei einer ganz anderen Stellung/Drehung erst schwarz/weiß über das Brett, gegen Nachbilder (core/eink.ts).
    if ((changes['fen'] && !changes['fen'].firstChange && isBoardSwitch(changes['fen'].previousValue, this.fen))
        || (changes['orientation'] && !changes['orientation'].firstChange)) {
      flashEinkRefresh(this.boardEl?.nativeElement);
    }

    // Check for pending premove before updating the board
    // When transitioning from premovable to interactive (user's turn), execute premove
    const wasPremovable = changes['premovable']?.previousValue;
    const isNowInteractive = !this.viewOnly && !this.premovable;
    const hasPremove = this.ground.state.premovable.current;

    // Im Viz-Modus uebernimmt unser eigener `onVizPointer`-Handler die Klick-Erfassung.
    // Wenn chessground gleichzeitig auch noch movable ist, kann ein Tap auf eine Figur
    // chessgrounds Auswahl-Logik triggern und unsere Shapes/Selection sofort wieder
    // ueberschreiben — am Handy hat das die Sichtbarkeit des Klicks zerstoert.
    const vizActive = this.visualization > 0;
    const interactionDisabled = this.viewOnly || vizActive;

    // Stellung + Interaktion NUR neu setzen, wenn sich etwas davon geändert hat. Ändern sich bloß Markierungen
    // (`reviewShapes` …), würde `set({ fen })` die noch ALTE Bindung zurückschreiben: zwischen dem Loslassen einer Figur
    // und der Zug-Meldung (chessground ruft sie 1 ms später) prüft Angular einmal — lieferte der Aufrufer dabei ein neues
    // Markierungs-Array, sprang die gezogene Figur aufs Ausgangsfeld zurück und glitt dann wieder hin (Trainer 0.886.0).
    if (PuzzleBoardComponent.PositionInputs.some(k => k in changes)) {
      this.ground.set({
        fen: this.fen,
        orientation: this.orientation,
        turnColor: this.turnColor,
        check: this.check,
        lastMove: this.lastMove as Key[] | undefined,
        movable: {
          free: false,
          color: interactionDisabled ? undefined : this.mover,
          dests: interactionDisabled ? undefined : this.dests,
          showDests: true
        },
        premovable: {
          enabled: this.premovable && !vizActive
        }
      });
    }

    this.applyAutoSelect();
    // Weiterziehen: nur eine neue Stellung bzw. Interaktion entscheidet über den Griff (nicht bloße Markierungen).
    if (PuzzleBoardComponent.PositionInputs.some(k => k in changes)) this.settlePremoveChain();
    if (PuzzleBoardComponent.PositionInputs.some(k => k in changes) || 'actualFen' in changes) {
      this.settleCurrentPiece(changes);
    }

    if ('vizOpponentArrow' in changes || 'visualization' in changes || 'vizOpponentArrowBrush' in changes || 'reviewShapes' in changes) {
      this.applyAutoShapes();
    }

    // Figuren nach jedem Render neu einfärben (Crazy = pro Stück eigenes Set; sonst Inline-Reset).
    this.repaintCrazyPieces();

    // Execute pending premove when transitioning from THINKING to PLAYING
    if (wasPremovable && isNowInteractive && hasPremove) {
      const [orig, dest] = hasPremove;
      // Weiterziehen: war das letzte Antippen genau dieser Vorzug (gehaltene Figur → Zielfeld), bleibt die Figur nach
      // dem Ausführen wieder im Griff — wie nach einem Klick-Zug. Sonst endete die Klick-Kette nach dem ersten Vorzug.
      const byClick = this.premoveChain && this.chainClick?.selected === orig && this.chainClick?.key === dest;
      this.chainClick = undefined;
      // Cancel the premove visual, then emit the move
      this.ground.cancelPremove();
      if (this.premoveTimer) clearTimeout(this.premoveTimer);
      this.premoveTimer = setTimeout(() => {
        this.premoveTimer = undefined;
        // Guard: Component zwischenzeitlich zerstoert / Board weg -> nicht emittieren.
        if (this.destroyed || !this.ground) return;
        // In der neuen Stellung illegal (die Antwort hat die Figur geschlagen, den Weg verstellt …) → wortlos verwerfen,
        // wie chessground selbst. Seit Vorzüge schon während des Eröffnungszugs gehen (SETUP), kommt das öfter vor; der
        // Löser hätte den Zug sonst als Fehlzug ins Protokoll geschrieben.
        if (!this.dests.get(orig)?.includes(dest)) return;
        // Premove ist noch nicht ausgeführt → Bauer steht auf orig, nicht auf dest.
        if (this.isPromotion(orig, dest, true)) {
          this.showPromotionDialog(orig, dest);
        } else {
          if (byClick) this.chainPending = dest;
          this.moveMade.emit({ orig, dest });
        }
      }, 50);
    }
  }

  // --- Promotion logic ---

  /**
   * Erkennt einen Bauern-Umwandlungszug. <paramref name="fromOrigin"/>=false (Normalfall,
   * chessground-`move`-Event): der Zug ist bereits ausgeführt → der Bauer steht auf <c>dest</c>.
   * <paramref name="fromOrigin"/>=true (Premove-Ausführung): der Premove ist noch NICHT angewandt →
   * der Bauer steht noch auf <c>orig</c> (dest ist leer bzw. trägt eine zu schlagende Figur). Ohne
   * diese Unterscheidung bekamen premovte Umwandlungen keinen Figuren-Auswahldialog und wurden ohne
   * Umwandlungsfigur (also als illegaler/falscher Zug) gemeldet.
   */
  private isPromotion(orig: Key, dest: Key, fromOrigin = false): boolean {
    if (!this.ground) return false;
    const destRank = dest[1];
    if (destRank !== '1' && destRank !== '8') return false;
    const piece = this.ground.state.pieces.get(fromOrigin ? orig : dest);
    return piece?.role === 'pawn';
  }

  private showPromotionDialog(orig: Key, dest: Key): void {
    if (this.autoQueen) {
      this.moveMade.emit({ orig, dest, promotion: 'q' });
      return;
    }
    this.pendingPromotion = { orig, dest };
    // Bei einem premovten Umwandlungszug steht der Bauer noch auf orig (dest leer/geschlagen) →
    // Farbe von dort ableiten, sonst vom bereits gezogenen Bauern auf dest.
    const piece = this.ground?.state.pieces.get(dest) ?? this.ground?.state.pieces.get(orig);
    this.promotionColor = piece?.color === 'white' ? 'w' : 'b';
    this.cdr.markForCheck();
  }

  selectPromotion(piece: PromotionPiece): void {
    if (!this.pendingPromotion) return;
    const { orig, dest } = this.pendingPromotion;
    this.pendingPromotion = null;
    this.moveMade.emit({ orig, dest, promotion: piece });
  }

  cancelPromotion(): void {
    if (!this.pendingPromotion) return;
    // Brett zuruecksetzen: chessground hat den Zug optisch bereits ausgefuehrt.
    this.pendingPromotion = null;
    // Restore previous position
    if (this.ground) {
      this.ground.set({
        fen: this.fen,
        lastMove: this.lastMove as Key[] | undefined,
        turnColor: this.turnColor,
        check: this.check,
        movable: {
          free: false,
          color: this.viewOnly ? undefined : this.mover,
          dests: this.viewOnly ? undefined : this.dests,
          showDests: true
        }
      });
    }
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.currentPieceSub.unsubscribe();
    if (this.premoveTimer) clearTimeout(this.premoveTimer);
    if (this.vizPremoveTimer) clearTimeout(this.vizPremoveTimer);
    this.boardEl?.nativeElement?.removeEventListener('pointerdown', this.onVizPointerDown, true);
    this.boardEl?.nativeElement?.removeEventListener('pointerup', this.onVizPointerUp, true);
    this.boardEl?.nativeElement?.removeEventListener('pointercancel', this.onVizPointerCancel, true);
    this.boardEl?.nativeElement?.removeEventListener('pointerdown', this.onChainPointerDown, true);
    this.resizeObserver?.disconnect();
    this.hideObserver?.disconnect();
    this.offFreshBounds?.();
    this.ground?.destroy();
  }
}
