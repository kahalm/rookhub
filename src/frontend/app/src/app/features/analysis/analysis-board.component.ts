import {
  Component, ElementRef, EventEmitter, Input, OnChanges, OnDestroy, OnInit,
  Output, SimpleChanges, ViewChild, ChangeDetectionStrategy } from '@angular/core';
import { Chessground } from 'chessground';
import { Api } from 'chessground/api';
import { Color, Key } from 'chessground/types';
import { DrawShape } from 'chessground/draw';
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
  imports: [PromotionPickerComponent, BoardFullscreenButtonComponent],
  template: `
    <div #fsHost class="ab-fs-host">
     <app-board-fullscreen-button [target]="fsHost" />
     <div class="ab-wrap board-theme-brown piece-set-cburnett">
      <div #board class="ab-board"></div>
      @if (promo) {
        <app-promotion-picker
          [color]="promo.color" [dest]="promo.dest" [orientation]="orientation"
          (choose)="confirmPromotion($event)" (dismiss)="cancelPromotion()" />
      }
     </div>
    </div>
  `,
  styles: [`
    .ab-fs-host { width: 100%; }
    .ab-wrap { width: 100%; position: relative; }
    .ab-board { width: 100%; aspect-ratio: 1 / 1; }
    /* Vollbild: die Größe des Vollbild-Elements erzwingt der Browser (UA-!important schlägt
       Author-!important) — zentriert wird darum das Brett DARIN, Quadrat aus der kleineren
       Bildschirmseite mit schwarzen Balken. Der Wrapper bleibt exakt die Brettfläche, damit die
       absolut positionierte Umwandlungs-Auswahl weiter gegen das Brett rechnet. */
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
  @Input() fen = '';
  @Input() orientation: Color = 'white';
  @Input() turnColor: Color = 'white';
  @Input() dests: Map<Key, Key[]> = new Map();
  @Input() lastMove?: [Key, Key];
  @Input() check = false;
  /** Engine-Pfeile (autoShapes) — koexistieren mit vom User gezeichneten Pfeilen. */
  @Input() shapes: DrawShape[] = [];
  @Output() moveMade = new EventEmitter<{ orig: Key; dest: Key; promotion?: string }>();

  @ViewChild('board', { static: true }) boardEl!: ElementRef<HTMLDivElement>;
  private ground?: Api;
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
    this.ground = Chessground(this.boardEl.nativeElement, {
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
      drawable: { enabled: true, visible: true },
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
    requestAnimationFrame(() => this.ground?.redrawAll());

    // chessground legt Figuren per Pixel-Transform ab: ändert sich die Brettgröße (Vollbild,
    // Fensterbreite), müssen sie neu gezeichnet werden — sonst kleben sie auf alten Koordinaten.
    // Neuzeichnen erst im nächsten Frame: synchron im Observer ändert es die beobachtete Größe noch einmal
    // („ResizeObserver loop completed with undelivered notifications“).
    this.resizeObserver = new ResizeObserver(() => {
      if (this.resizeRaf !== undefined) cancelAnimationFrame(this.resizeRaf);
      this.resizeRaf = requestAnimationFrame(() => { this.resizeRaf = undefined; this.onResize(); });
    });
    this.resizeObserver.observe(this.boardEl.nativeElement);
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
  }

  confirmPromotion(piece: PromotionPiece): void {
    if (!this.promo) return;
    const { orig, dest } = this.promo;
    this.promo = null;
    this.moveMade.emit({ orig, dest, promotion: piece });
  }

  /** Abbruch: den von chessground visuell vorweggenommenen Zug zurücksetzen. */
  cancelPromotion(): void {
    this.promo = null;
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
    if (changes['shapes']) this.applyShapes();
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
    this.ground.setAutoShapes(this.shapes ?? []);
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
    this.ground.redrawAll();
    this.boardMeasured = true;
    if (this.shapesPending) this.applyShapes();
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
