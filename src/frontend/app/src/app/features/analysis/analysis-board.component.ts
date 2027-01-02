import {
  Component, ElementRef, EventEmitter, Input, OnChanges, OnDestroy, OnInit,
  Output, SimpleChanges, ViewChild, ChangeDetectionStrategy, input, output } from '@angular/core';
import { injectBoardLook } from '../../shared/board-look/inject-board-look';
import { Chessground } from 'chessground';
import { Api } from 'chessground/api';
import { Color, Key } from 'chessground/types';
import { DrawBrush, DrawShape } from 'chessground/draw';
import { BoardOverlayComponent, boardDimsTarget, markSmallBoard, snappedBoardWidth } from '../../shared/chess/board-overlay.component';
import { PromotionPickerComponent, PromotionPiece } from '../../shared/promotion-picker/promotion-picker.component';
import {
  BoardFullscreenButtonComponent,
} from '../../shared/fullscreen/board-fullscreen-button.component';
import { boardAnimation, flashEinkRefresh, isBoardSwitch } from '../../core/eink';
import { refreshBoundsOnPointerDown } from '../../shared/chess/chessground-bounds';

/**
 * Interaktives Analyse-Brett (chessground): beide Seiten spielbar (movable.color = turnColor),
 * benutzergezeichnete Pfeile/Kreise (drawable), Engine-Pfeile via autoShapes.
 * Bauernumwandlung über den gemeinsamen `PromotionPickerComponent` (Auswahl statt Auto-Dame).
 */
@Component({
  changeDetection: ChangeDetectionStrategy.Default,
  selector: 'app-analysis-board',
  standalone: true,
  imports: [BoardOverlayComponent, PromotionPickerComponent, BoardFullscreenButtonComponent],
  template: `
    <div #fsHost class="ab-fs-host">
     <app-board-fullscreen-button [target]="fsHost" [flippable]="flippable()" [fen]="fenTool() ? fen : null" (flip)="flip.emit()" />
     <div [class]="'ab-wrap board-theme-' + look().boardTheme + ' piece-set-' + look().pieceSet">
      <div #board class="ab-board"></div>
      @if (promo) {
        <app-board-overlay>
          <app-promotion-picker
            [color]="promo.color" [dest]="promo.dest" [orientation]="orientation" [pieceSet]="look().pieceSet"
            (choose)="confirmPromotion($event)" (dismiss)="cancelPromotion()" />
        </app-board-overlay>
      }
     </div>
    </div>
  `,
  styles: [`
    .ab-fs-host { width: 100%; }
    .ab-wrap { width: 100%; position: relative; }
    .ab-board { width: 100%; aspect-ratio: 1 / 1; margin: 0 auto; }
    /* Vollbild: die Größe des Vollbild-Elements erzwingt der Browser (UA-!important schlägt
       Author-!important) — zentriert wird darum das Brett DARIN, Quadrat aus der kleineren
       Bildschirmseite mit schwarzen Balken. Der Wrapper bleibt die Brettfläche; die
       Umwandlungs-Auswahl liegt in app-board-overlay genau auf dem gezeichneten Brett. */
    .ab-fs-host:fullscreen {
      display: flex;
      align-items: center;
      justify-content: center;
      background: #000;
    }
    .ab-fs-host:fullscreen .ab-wrap {
      flex: 0 0 auto;
      width: min(100vw, 100vh);
      height: min(100vw, 100vh);
      max-width: 100%;
      max-height: 100%;
    }
    .ab-fs-host:fullscreen::backdrop { background: #000; }
  `]
})
export class AnalysisBoardComponent implements OnInit, OnChanges, OnDestroy {
  /** Brett-Design + Figuren aus der Nutzer-Einstellung (bis 1.090.0 fest brown/cburnett); „Brett & Figuren“ in der
   *  Knopfzeile ändert sie, das Brett folgt sofort. */
  readonly look = injectBoardLook();
  @Input() fen = '';
  @Input() orientation: Color = 'white';
  /** „Brett drehen“ in der Brettzeile; meldet nur `flip`, die Seite dreht `orientation`. Aus, wo sie einen eigenen Knopf hat. */
  readonly flippable = input(false);
  readonly flip = output<void>();
  /** „FEN kopieren“ in der Brettzeile. Aus, wo die Seite es schon im ⋮-Menü hat. */
  readonly fenTool = input(false);
  @Input() turnColor: Color = 'white';
  @Input() dests: Map<Key, Key[]> = new Map();
  @Input() lastMove?: [Key, Key];
  @Input() check = false;
  /** Engine-Pfeile (autoShapes) — koexistieren mit vom User gezeichneten Pfeilen. */
  @Input() shapes: DrawShape[] = [];
  /**
   * Analyseraum (Phase 2): die EIGENEN gezeichneten Formen dieser Stellung. `null` (Vorgabe, Analysebrett) = chessground
   * verwaltet sie selbst (Klick aufs Brett löscht). Gesetzt = das Brett zeigt genau diese, löscht nie selbst (ein Klick
   * zum Ziehen soll keine geteilten Pfeile wegnehmen) und meldet jede Zeichnung über {@link userShapesChange}.
   */
  readonly userShapes = input<DrawShape[] | null>(null);
  /** Farbe der eigenen Zeichnungen (alle vier Pinsel); `null` = chessground-Farben. */
  readonly drawColor = input<string | null>(null);
  /** Zusätzliche Pinsel für {@link shapes} (Name → Farbe), z. B. die Teilnehmerfarben `p0`…`p7`. */
  readonly extraBrushes = input<Record<string, string> | null>(null);
  /** Zeichnen erlaubt (Zuschauer im Analyseraum: nein). */
  readonly drawEnabled = input(true);
  @Output() moveMade = new EventEmitter<{ orig: Key; dest: Key; promotion?: string }>();
  readonly userShapesChange = output<DrawShape[]>();

  @ViewChild('board', { static: true }) boardEl!: ElementRef<HTMLDivElement>;
  private ground?: Api;
  /** Was der Nutzer selbst eingezeichnet hat (Rechtsklick). */
  drawn(): readonly DrawShape[] { return this.ground?.state.drawable.shapes ?? []; }
  private resizeObserver?: ResizeObserver;
  /** Brettmaße vor jedem Klick frisch messen (verschobenes Brett, 2026-12-01) — Abmeldung. */
  private offFreshBounds?: () => void;
  /**
   * a1-rk-svg-nan-pfeile: chessground rechnet Pfeil-Koordinaten aus den (gemerkten) Brettmaßen — bei 0 × 0 (noch nicht
   * gelayoutet oder verborgen) ergibt das NaN, und der Browser meldet „<line> attribute x1: Expected length, NaN“.
   * Pfeile werden deshalb erst gesetzt, wenn das Brett eine Breite hat und chessground sie frisch gemessen hat.
   */
  private boardMeasured = false;
  private shapesPending = false;
  private resizeRaf?: number;

  /** Offener Umwandlungs-Dialog (orig/dest des Zugs + Farbe des Bauern). */
  promo: { orig: Key; dest: Key; color: 'w' | 'b' } | null = null;

  ngOnInit(): void {
    this.fitBoard();
    this.ground = Chessground(this.boardEl.nativeElement, {
      addDimensionsCssVarsTo: boardDimsTarget(this.boardEl.nativeElement),   // Maße für app-board-overlay und Bewertungsleiste
      fen: this.fen,
      orientation: this.orientation,
      turnColor: this.turnColor,
      viewOnly: false,
      check: this.check,
      lastMove: this.lastMove as Key[] | undefined,
      animation: boardAnimation(180),  // E-Ink-Modus: aus (docs/DESIGN.md 3.6)
      highlight: { lastMove: true, check: true },
      coordinates: true,
      movable: { free: false, color: this.turnColor, dests: this.dests, showDests: true },
      drawable: {
        enabled: this.drawEnabled(), visible: true, eraseOnClick: this.userShapes() === null, brushes: this.brushes(),
        shapes: this.userShapes() ?? [],
        onChange: shapes => { if (this.userShapes() !== null) this.userShapesChange.emit(shapes.map(x => ({ ...x }))); },
      },
      events: {
        move: (orig: Key, dest: Key) => {
          if (this.isPromotion(dest)) {
            this.openPromotion(orig, dest);
          } else {
            this.moveMade.emit({ orig, dest });
          }
        }
      },
    });
    this.offFreshBounds = refreshBoundsOnPointerDown(this.boardEl.nativeElement, () => this.ground);
    this.applyShapes();
    requestAnimationFrame(() => { this.fitBoard(); this.ground?.redrawAll(); });

    // chessground legt Figuren per Pixel-Transform ab: ändert sich die Brettgröße (Vollbild,
    // Fensterbreite), müssen sie neu gezeichnet werden — sonst kleben sie auf alten Koordinaten.
    // Neuzeichnen erst im nächsten Frame: synchron im Observer ändert es die beobachtete Größe noch einmal
    // („ResizeObserver loop completed with undelivered notifications“).
    this.resizeObserver = new ResizeObserver(() => {
      if (this.resizeRaf !== undefined) cancelAnimationFrame(this.resizeRaf);
      this.resizeRaf = requestAnimationFrame(() => { this.resizeRaf = undefined; this.onResize(); });
    });
    this.resizeObserver.observe(this.boardEl.nativeElement);
    this.resizeObserver.observe(this.boardEl.nativeElement.parentElement!);   // schmaler um < 8 px merkt sonst nur die Hülle
  }

  /** Ein Bauer steht nach dem (von chessground bereits angewandten) Zug auf Reihe 1/8. */
  private isPromotion(dest: Key): boolean {
    const piece = this.ground?.state.pieces.get(dest);
    if (!piece || piece.role !== 'pawn') return false;
    return dest[1] === '1' || dest[1] === '8';
  }

  private openPromotion(orig: Key, dest: Key): void {
    const piece = this.ground?.state.pieces.get(dest);
    this.promo = { orig, dest, color: piece?.color === 'black' ? 'b' : 'w' };
    this.applyShapes();
  }

  confirmPromotion(piece: PromotionPiece): void {
    if (!this.promo) return;
    const { orig, dest } = this.promo;
    this.promo = null;
    this.applyShapes();
    this.moveMade.emit({ orig, dest, promotion: piece });
  }

  /** Abbruch: den von chessground visuell vorweggenommenen Zug zurücksetzen. */
  cancelPromotion(): void {
    this.promo = null;
    this.applyShapes();
    this.ground?.set({
      fen: this.fen,
      turnColor: this.turnColor,
      check: this.check,
      lastMove: this.lastMove as Key[] | undefined,
      movable: { free: false, color: this.turnColor, dests: this.dests, showDests: true },
    });
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (!this.ground) return;
    // E-Ink: bei einer ganz anderen Stellung/Drehung erst schwarz/weiß über das Brett, gegen Nachbilder (core/eink.ts).
    if ((changes['fen'] && !changes['fen'].firstChange && isBoardSwitch(changes['fen'].previousValue, this.fen))
        || (changes['orientation'] && !changes['orientation'].firstChange)) {
      flashEinkRefresh(this.boardEl?.nativeElement);
    }
    // Brett-State nur aktualisieren, wenn er sich wirklich ändert. WICHTIG: Engine-Updates
    // ändern nur `shapes` (häufig, ~10×/s) — würde man dabei jedes Mal set() aufrufen, würde
    // das laufende Rechtsklick-Zeichnen ständig unterbrochen/verworfen (= „Pfeile gehen nicht").
    if (changes['fen'] || changes['orientation'] || changes['turnColor'] ||
        changes['check'] || changes['lastMove'] || changes['dests']) {
      this.ground.set({
        fen: this.fen,
        orientation: this.orientation,
        turnColor: this.turnColor,
        check: this.check,
        lastMove: this.lastMove as Key[] | undefined,
        movable: { free: false, color: this.turnColor, dests: this.dests, showDests: true },
      });
    }
    if (changes['drawColor'] || changes['extraBrushes'] || changes['drawEnabled']) {
      this.ground.set({ drawable: { enabled: this.drawEnabled(), brushes: this.brushes() } });
    }
    // chessground leert die eigenen Formen bei jeder neuen Stellung (set mit fen) — im Analyseraum gleich wieder setzen.
    const own = this.userShapes();
    if (own !== null && (changes['userShapes'] || changes['fen'])) this.ground.setShapes(own);
    if (changes['shapes'] || changes['extraBrushes']) this.applyShapes();
  }

  /** Pinsel: die vier von chessground (im Analyseraum alle in der eigenen Farbe) plus {@link extraBrushes}. */
  private brushes(): Record<string, DrawBrush> & { green: DrawBrush; red: DrawBrush; blue: DrawBrush; yellow: DrawBrush } {
    // Der Schlüssel trägt die Farbe mit: chessground legt Pfeilspitzen je Schlüssel einmal an und färbt sie nie um.
    const drawColor = this.drawColor();
    const tint = drawColor?.replace(/[^0-9a-z]/gi, '');
    const own = (key: string, color: string): DrawBrush =>
      ({ key: tint ? `${key}${tint}` : key, color: drawColor ?? color, opacity: 1, lineWidth: 10 });
    const out: Record<string, DrawBrush> & { green: DrawBrush; red: DrawBrush; blue: DrawBrush; yellow: DrawBrush } = {
      green: own('g', '#15781B'), red: own('r', '#882020'), blue: own('b', '#003088'), yellow: own('y', '#e68f00'),
      paleBlue: { key: 'pb', color: '#003088', opacity: 0.4, lineWidth: 15 },
      paleGreen: { key: 'pg', color: '#15781B', opacity: 0.4, lineWidth: 15 },
      paleRed: { key: 'pr', color: '#882020', opacity: 0.4, lineWidth: 15 },
      paleGrey: { key: 'pgr', color: '#4a4a4a', opacity: 0.35, lineWidth: 15 },
      purple: { key: 'purple', color: '#68217a', opacity: 0.65, lineWidth: 10 },
      pink: { key: 'pink', color: '#ee2080', opacity: 0.5, lineWidth: 10 },
      white: { key: 'white', color: 'white', opacity: 1, lineWidth: 10 },
    };
    for (const [name, color] of Object.entries(this.extraBrushes() ?? {})) {
      out[name] = { key: `x${name}${color.replace(/[^0-9a-z]/gi, '')}`, color, opacity: 0.85, lineWidth: 10 };
    }
    return out;
  }

  private applyShapes(): void {
    if (!this.ground) return;
    if (!this.boardMeasured) {
      if (this.boardWidth() === 0) {
        // Ungemessenes Brett: nur merken, der ResizeObserver holt es nach.
        this.shapesPending = true;
        return;
      }
      // chessground merkt sich die Maße bis zum nächsten redrawAll — erst frisch messen lassen.
      this.ground.redrawAll();
      this.boardMeasured = true;
    }
    this.shapesPending = false;
    // Offene Umwandlungs-Auswahl: keine Pfeile, sie lägen neben und unter den vier Figuren.
    this.ground.setAutoShapes(this.promo ? [] : this.shapes ?? []);
  }

  private onResize(): void {
    if (!this.ground) return;
    if (this.boardWidth() === 0) {
      // Verborgen: Pfeile wegnehmen, bis das Brett wieder eine Größe hat.
      if (this.boardMeasured && (this.shapes?.length ?? 0) > 0) {
        this.ground.setAutoShapes([]);
        this.shapesPending = true;
      }
      this.boardMeasured = false;
      return;
    }
    this.fitBoard();
    this.ground.redrawAll();
    this.boardMeasured = true;
    if (this.shapesPending) this.applyShapes();
  }

  /** Brett so breit, wie chessground zeichnet, als Abzug von 100 %: eine feste Breite hielte schrumpfende Spalten auf. */
  private fitBoard(): void {
    const el = this.boardEl.nativeElement;
    const room = parseFloat(getComputedStyle(el.parentElement!).width);
    const rest = room - snappedBoardWidth(room) - 1 / 32;
    const width = rest > 0 ? `calc(100% - ${rest.toFixed(3)}px)` : '';
    if (el.style.width !== width) el.style.width = width;
    markSmallBoard(el, room);
  }

  private boardWidth(): number {
    const el = this.boardEl.nativeElement;
    const board = el.querySelector('cg-board') as HTMLElement | null;
    return (board ?? el).getBoundingClientRect().width;
  }

  ngOnDestroy(): void {
    if (this.resizeRaf !== undefined) cancelAnimationFrame(this.resizeRaf);
    this.resizeObserver?.disconnect();
    this.offFreshBounds?.();
    this.ground?.destroy();
  }
}
