import {
  Component, ElementRef, EventEmitter, Input, input, inject, OnDestroy, OnInit, Output, ViewChild, ChangeDetectionStrategy, OnChanges, SimpleChanges} from '@angular/core';
import { CommonModule } from '@angular/common';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatMenuModule } from '@angular/material/menu';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { Chessground } from 'chessground';
import { refreshBoundsOnPointerDown } from '../../shared/chess/chessground-bounds';
import { Api } from 'chessground/api';
import { Color, Key, Role, Piece } from 'chessground/types';
import { Chess } from 'chess.js';
import { IconLabelDirective } from '../../shared/icon-label/icon-label.directive';
import { sideToMove } from '../../shared/chess/fen-side';
import { wrongSideInCheck } from '../../shared/chess/legal-moves';
import { injectBoardLook } from '../../shared/board-look/inject-board-look';
import { knownPieceSet } from '../../shared/board-look/board-look';
import { markSmallBoard, snappedBoardWidth } from '../../shared/chess/board-overlay.component';

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
const EMPTY_BOARD = '8/8/8/8/8/8/8/8';

/** Aktiver „Stempel": eine zu setzende Figur oder der Radierer. */
type Brush = { role: Role; color: Color } | 'trash' | null;

const ROLES: Role[] = ['king', 'queen', 'rook', 'bishop', 'knight', 'pawn'];
const ROLE_LETTER: Record<Role, string> = {
  king: 'K', queen: 'Q', rook: 'R', bishop: 'B', knight: 'N', pawn: 'P'
};

/** Rochade-Rechte aus der reinen Brett-FEN ableiten (König+Turm auf Grundfeldern). */
export function deriveCastling(boardFen: string): string {
  const ranks = boardFen.split(' ')[0].split('/');
  if (ranks.length !== 8) return '-';
  const expand = (r: string): string[] => {
    const out: string[] = [];
    for (const ch of r) {
      if (/[1-8]/.test(ch)) for (let i = 0; i < +ch; i++) out.push('');
      else out.push(ch);
    }
    return out.length === 8 ? out : [];
  };
  const rank8 = expand(ranks[0]);   // schwarze Grundreihe
  const rank1 = expand(ranks[7]);   // weiße Grundreihe
  if (rank1.length !== 8 || rank8.length !== 8) return '-';
  let c = '';
  if (rank1[4] === 'K' && rank1[7] === 'R') c += 'K';
  if (rank1[4] === 'K' && rank1[0] === 'R') c += 'Q';
  if (rank8[4] === 'k' && rank8[7] === 'r') c += 'k';
  if (rank8[4] === 'k' && rank8[0] === 'r') c += 'q';
  return c || '-';
}

/** Volle FEN aus Brett-Platzierung + Zugrecht bauen (Rochade abgeleitet, kein e.p.). */
export function composeFen(boardFen: string, side: 'w' | 'b'): string {
  const placement = boardFen.split(' ')[0];
  return `${placement} ${side} ${deriveCastling(placement)} - 0 1`;
}

/**
 * „Stellung aufbauen": eigenständiger Brett-Editor über chessground im Frei-Modus.
 * Figuren-Palette (Antippen wählt einen Stempel, dann Feld antippen = setzen; Maus-Drag
 * zieht sie direkt aufs Brett), Radierer, vorhandene Figuren per Drag verschieben bzw.
 * vom Brett ziehen = löschen. Emittiert beim „Übernehmen" die validierte volle FEN.
 */
@Component({
  changeDetection: ChangeDetectionStrategy.Default,
  selector: 'app-position-setup',
  standalone: true,
  imports: [IconLabelDirective,
    CommonModule, MatButtonModule, MatIconModule, MatButtonToggleModule, MatMenuModule,
    TranslatePipe
  ],
  template: `
    <div class="ps-editor">
      <div class="ps-spares">
        @for (r of roles; track r) {
          <div class="sp" [class.active]="isBrush('black', r)"
               (pointerdown)="grabSpare($event, 'black', r)"
               [style.backgroundImage]="pieceUrl('black', r)"
               [attr.aria-label]="'black ' + r"></div>
        }
      </div>

      <div [class]="'ps-board-wrap board-theme-' + look().boardTheme + ' piece-set-' + look().pieceSet">
        <div #board class="ps-board"></div>
      </div>

      <div class="ps-spares">
        @for (r of roles; track r) {
          <div class="sp" [class.active]="isBrush('white', r)"
               (pointerdown)="grabSpare($event, 'white', r)"
               [style.backgroundImage]="pieceUrl('white', r)"
               [attr.aria-label]="'white ' + r"></div>
        }
      </div>

      <div class="ps-tools">
        <button mat-icon-button [class.active]="brush === 'trash'" (click)="toggleTrash()"
                [appIconLabel]="'analysis.setup.erase' | translate"><mat-icon>delete</mat-icon></button>
        <mat-button-toggle-group [value]="side" (change)="side = $event.value" hideSingleSelectionIndicator="true">
          <!-- Unter 26 rem Zeilenbreite (Handy-Dialog „Stellung korrigieren“) Kurztexte „Weiß | Schwarz“, sonst stehen Drehen
               und ⋮ allein in Zeile 2 (d8-rk-stellung-korrigieren-mobil-symbolzeile); der Langtext bleibt als aria-label. -->
          <mat-button-toggle value="w" [aria-label]="'common.whiteToMove' | translate">
            <span class="ps-long">{{ 'common.whiteToMove' | translate }}</span><span class="ps-short">{{ 'analysis.setup.white' | translate }}</span>
          </mat-button-toggle>
          <mat-button-toggle value="b" [aria-label]="'common.blackToMove' | translate">
            <span class="ps-long">{{ 'common.blackToMove' | translate }}</span><span class="ps-short">{{ 'analysis.setup.black' | translate }}</span>
          </mat-button-toggle>
        </mat-button-toggle-group>
        <span class="ps-spacer"></span>
        <button mat-icon-button (click)="flip()" [appIconLabel]="'analysis.flip' | translate"><mat-icon>cached</mat-icon></button>
        <!-- „Grundstellung“ und „Brett leeren“ mit Text im ⋮ (d7-rk-stellung-korrigieren-x-knopf-unklar): das ✕ allein
             sah wie „Schließen“ aus, leerte aber das Brett, und die Zeile brach in 26 rem um. -->
        <button mat-icon-button class="ps-more" [matMenuTriggerFor]="psMenu"
                [appIconLabel]="'common.moreActions' | translate"><mat-icon>more_vert</mat-icon></button>
        <mat-menu #psMenu="matMenu">
          <button mat-menu-item class="ps-startpos" (click)="setStart()">
            <mat-icon>restart_alt</mat-icon><span>{{ 'analysis.setup.startpos' | translate }}</span>
          </button>
          <button mat-menu-item class="ps-clear" (click)="clearBoard()">
            <mat-icon>layers_clear</mat-icon><span>{{ 'analysis.setup.clear' | translate }}</span>
          </button>
        </mat-menu>
      </div>

      @if (error) { <p class="ps-error">{{ error }}</p> }

      @if (!hideActions()) {
        <div class="ps-actions">
          <button mat-flat-button color="primary" (click)="applyPosition()">
            <mat-icon>check</mat-icon> {{ 'analysis.setup.apply' | translate }}
          </button>
          <button mat-stroked-button (click)="cancel.emit()">
            <mat-icon>close</mat-icon> {{ 'common.cancel' | translate }}
          </button>
        </div>
      }
    </div>
  `,
  styles: [`
    .ps-editor { display: flex; flex-direction: column; gap: 8px; width: 100%; }
    /* --ps-board-size (d7, Dialog „Stellung korrigieren“): Brett und Figurenleisten schmaler als der Editor, damit die
       Werkzeugzeile darunter die volle Breite behält und nicht umbricht. Ohne Angabe 100 %. */
    /* --ps-tools-size: Breite von Werkzeugzeile, Fehlertext und Knöpfen; das Analysebrett setzt sie auf die Brettbreite,
       damit alles an denselben Kanten steht. */
    /* --ps-rest: was chessground vom Platz nicht bemalt (fitBoard); Leisten und Knöpfe enden damit an den Kanten des
       gezeichneten Bretts. */
    .ps-tools, .ps-error, .ps-actions { width: calc(var(--ps-tools-size, 100%) - var(--ps-rest, 0px)); margin-inline: auto; }
    .ps-spares { display: flex; width: calc(var(--ps-board-size, 100%) - var(--ps-rest, 0px)); margin-inline: auto;
      /* Fester Mittelton wie ein Brettfeld, hell und dunkel gleich: trägt schwarze UND weiße Figuren. */
      background: var(--rh-board-gray-d); border-radius: 6px; }
    .sp {
      flex: 1 1 0; aspect-ratio: 1; cursor: pointer;
      background-size: 88%; background-repeat: no-repeat; background-position: center;
      border-radius: 6px; touch-action: none;
    }
    .sp:hover { background-color: color-mix(in srgb, var(--rh-board-gray-l) 35%, transparent); }
    .sp.active { background-color: var(--rh-board-gray-l); box-shadow: inset 0 0 0 3px black; }
    .ps-board-wrap { width: var(--ps-board-size, 100%); margin-inline: auto; }
    .ps-board { width: calc(100% - var(--ps-rest, 0px)); margin-inline: auto; aspect-ratio: 1 / 1; }
    /* Je 4 px über/unter den 40-px-Symbolknöpfen: ihre Touch-Fläche (48 px) ragte sonst unter die Zeile — im Dialog
       „Stellung korrigieren“ scrollte der Inhalt dadurch um 3–4 px (d7). */
    .ps-tools { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; min-height: 48px; container-type: inline-size; }
    .ps-short { display: none; }
    @container (max-width: 26rem) {
      .ps-long { display: none; }
      .ps-short { display: inline; }
    }
    .ps-tools > button { margin-block: 4px; }
    .ps-tools .active { background: color-mix(in srgb, var(--rh-accent) 22%, transparent); border-radius: 50%; }
    .ps-spacer { flex: 1 1 auto; }
    .ps-error { color: var(--rh-error); margin-block: 0; font-size: .85rem; }
    .ps-actions { display: flex; gap: 8px; }
  `]
})
export class PositionSetupComponent implements OnInit, OnChanges, OnDestroy {
  /** Startstellung des Editors (volle FEN; Zugrecht wird übernommen). */
  @Input() initialFen = START_FEN;
  @Input() orientation: Color = 'white';
  /** `false` (E-Book-Diagramm korrigieren, 0.798.0): nur je ein König pro Farbe verlangen statt einer regelgerechten
   *  Stellung — Buchdiagramme sind manchmal Teilstellungen oder Studien, die chess.js ablehnt. */
  @Input() requireLegal = true;
  /** `true` (Dialog „Stellung korrigieren“, d7): eigene Knopfzeile weglassen — der Dialog setzt „Abbrechen“/„Übernehmen“
   *  in `mat-dialog-actions` (bleibt sichtbar, während der Inhalt scrollt) und ruft {@link applyPosition} selbst. */
  readonly hideActions = input(false);

  /** Hervorgehobene Felder (Feld → CSS-Klassen, „Stellung aus Bild“): Klassen stehen in `styles.scss` (`square.ps-…`). */
  readonly marks = input<ReadonlyMap<string, string>>(new Map());

  /** Angetipptes Feld — auch wenn kein Stempel gewählt ist. */
  @Output() squareTap = new EventEmitter<string>();
  /** Volle, validierte FEN. */
  @Output() apply = new EventEmitter<string>();
  @Output() cancel = new EventEmitter<void>();

  @ViewChild('board', { static: true }) boardEl!: ElementRef<HTMLDivElement>;
  private readonly translate = inject(TranslateService);
  /** Brett + Figuren (auch die Ersatzfiguren am Rand) wie in der Nutzer-Einstellung (bis 1.090.0 fest brown/cburnett). */
  readonly look = injectBoardLook();
  private ground?: Api;
  /** Brettmaße vor jedem Tipp frisch messen (verschobenes Brett, 2026-12-01) — Abmeldung. */
  private offFreshBounds?: () => void;
  private resizeObserver?: ResizeObserver;
  private resizeRaf?: number;

  readonly roles = ROLES;
  brush: Brush = null;
  side: 'w' | 'b' = 'w';
  error = '';

  /**
   * Eine NEUE Ausgangsstellung übernehmen, wenn der Aufrufer sie wechselt.
   *
   * <p>Ohne das las die Komponente `initialFen` nur beim Aufbau: wer in der Rekonstruktion zwischen
   * zwei Stellungs-Teilen hin und her klickte, sah immer dasselbe Brett (gemeldet 2026-09-20) —
   * Angular behält die Instanz, weil sich nur die Eingabe ändert, nicht der Zweig der Vorlage.</p>
   */
  ngOnChanges(changes: SimpleChanges): void {
    if (!this.ground) return;
    if (changes['marks']) this.drawMarks();
    if (changes['orientation'] && !changes['orientation'].firstChange) this.ground.set({ orientation: this.orientation });
    if (!changes['initialFen'] || changes['initialFen'].firstChange) return;
    this.side = sideToMove(this.initialFen);
    this.error = '';
    this.ground.set({ fen: this.initialFen });
  }

  ngOnInit(): void {
    this.side = sideToMove(this.initialFen);
    this.fitBoard();
    this.ground = Chessground(this.boardEl.nativeElement, {
      fen: this.initialFen,
      orientation: this.orientation,
      coordinates: true,
      viewOnly: false,
      animation: { enabled: false },
      highlight: { lastMove: false, check: false },
      movable: { free: true, color: 'both', showDests: false },
      draggable: { enabled: true, deleteOnDropOff: true, showGhost: true },
      selectable: { enabled: false },
      drawable: { enabled: false },
      events: {
        // Antippen eines Feldes setzt/löscht den aktiven Stempel (kein Zug: selectable aus).
        select: (key: Key) => { this.stamp(key); this.squareTap.emit(key); },
      },
    });
    this.drawMarks();
    this.offFreshBounds = refreshBoundsOnPointerDown(this.boardEl.nativeElement, () => this.ground);
    requestAnimationFrame(() => this.redraw());
    // Erst im nächsten Frame: synchron änderte es die beobachtete Größe noch einmal („ResizeObserver loop …“).
    this.resizeObserver = new ResizeObserver(() => {
      if (this.resizeRaf !== undefined) cancelAnimationFrame(this.resizeRaf);
      this.resizeRaf = requestAnimationFrame(() => { this.resizeRaf = undefined; this.redraw(); });
    });
    this.resizeObserver.observe(this.boardEl.nativeElement.parentElement!);
  }

  /** Brett und Leisten auf die Breite stellen, die chessground zeichnet (DESIGN 5.12 „Brett rastet ein“). */
  private fitBoard(): void {
    const el = this.boardEl.nativeElement;
    const room = parseFloat(getComputedStyle(el.parentElement!).width);   // Layoutbreite, ohne die Öffnungsanimation des Dialogs
    if (!(room > 0)) return;
    const rest = Math.max(0, room - snappedBoardWidth(room) - 1 / 32);
    el.closest<HTMLElement>('.ps-editor')!.style.setProperty('--ps-rest', `${rest.toFixed(3)}px`);
    el.classList.toggle('cg-mini', room < 200);
    markSmallBoard(el, room);
  }

  /** Brett neu vermessen — z. B. wenn ein Dialog fertig aufgegangen ist (0.803.6): während der Öffnungsanimation
   *  (scale ≈ 0,8) misst Chessground das Brett zu klein und legt die Figuren daneben. */
  redraw(): void {
    if (!this.ground) return;
    this.fitBoard();
    this.ground.redrawAll();
  }

  ngOnDestroy(): void {
    if (this.resizeRaf !== undefined) cancelAnimationFrame(this.resizeRaf);
    this.resizeObserver?.disconnect();
    this.offFreshBounds?.();
    this.ground?.destroy();
  }

  private drawMarks(): void {
    this.ground?.set({ highlight: { custom: new Map(this.marks()) as Map<Key, string> } });
  }

  /** Figurenteil der FEN, wie das Brett gerade steht. */
  placement(): string { return this.ground?.getFen().split(' ')[0] ?? this.initialFen.split(' ')[0]; }

  /** Feld setzen: FEN-Buchstabe oder `.` für leer. */
  put(square: string, letter: string): void {
    const role = ROLES.find(r => ROLE_LETTER[r] === letter.toUpperCase());
    const piece = role ? { role, color: letter === letter.toUpperCase() ? 'white' as const : 'black' as const } : undefined;
    this.ground?.setPieces(new Map<Key, Piece | undefined>([[square as Key, piece]]));
  }

  private stamp(key: Key): void {
    if (!this.ground || !this.brush) return;
    if (this.brush === 'trash') {
      this.ground.setPieces(new Map<Key, Piece | undefined>([[key, undefined]]));
    } else {
      this.ground.newPiece({ role: this.brush.role, color: this.brush.color }, key);
    }
  }

  isBrush(color: Color, role: Role): boolean {
    return this.brush !== null && this.brush !== 'trash' &&
      this.brush.color === color && this.brush.role === role;
  }

  grabSpare(ev: PointerEvent, color: Color, role: Role): void {
    ev.preventDefault();
    this.brush = { role, color };
    // Maus: Figur direkt aufs Brett ziehen. Touch: Antippen = Stempel wählen, dann Feld tippen.
    if (ev.pointerType === 'mouse') {
      try { this.ground?.dragNewPiece({ role, color }, ev); } catch { /* Drag optional */ }
    }
  }

  toggleTrash(): void {
    this.brush = this.brush === 'trash' ? null : 'trash';
  }

  flip(): void {
    this.orientation = this.orientation === 'white' ? 'black' : 'white';
    this.ground?.toggleOrientation();
  }

  setStart(): void {
    this.side = 'w';
    this.error = '';
    this.ground?.set({ fen: START_FEN });
  }

  clearBoard(): void {
    this.error = '';
    this.ground?.set({ fen: EMPTY_BOARD });
  }

  pieceUrl(color: Color, role: Role): string {
    const name = (color === 'white' ? 'w' : 'b') + ROLE_LETTER[role];
    return `url('/piece/${knownPieceSet(this.look().pieceSet)}/${name}.svg')`;
  }

  applyPosition(): void {
    if (!this.ground) return;
    const fen = composeFen(this.ground.getFen(), this.side);
    const placement = fen.split(' ')[0];
    const kings = (k: string) => placement.split('').filter(ch => ch === k).length;
    if (kings('K') !== 1 || kings('k') !== 1) { this.fail('analysis.setup.needKings'); return; }
    if (this.requireLegal) {
      // Eigene Texte statt der englischen Meldung von chess.js („Invalid FEN: some pawns are on the edge rows“).
      const ranks = placement.split('/');
      if (/p/i.test(ranks[0] + ranks[7])) { this.fail('analysis.setup.pawnsOnEdge'); return; }
      try { new Chess(fen); } catch { this.fail('analysis.invalidFen'); return; }
      if (wrongSideInCheck(fen)) { this.fail('analysis.setup.wrongSideInCheck'); return; }
    }
    this.error = '';
    this.apply.emit(fen);
  }

  private fail(key: string): void { this.error = this.translate.instant(key); }
}
