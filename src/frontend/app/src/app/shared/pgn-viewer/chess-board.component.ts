import { DrawShape } from 'chessground/draw';
import {
  Component, ElementRef, EventEmitter, Input, OnChanges, OnDestroy, Output,
  AfterViewInit, SimpleChanges, ViewChild, ChangeDetectionStrategy, input, model, signal, viewChild } from '@angular/core';
import { injectBoardLook } from '../board-look/inject-board-look';
import { Chessground } from 'chessground';
import { refreshBoundsOnPointerDown } from '../chess/chessground-bounds';
import { BoardOverlayComponent, boardDimsTarget, markSmallBoard, snappedBoardWidth } from '../chess/board-overlay.component';
import { Api } from 'chessground/api';
import { Config } from 'chessground/config';
import { Key } from 'chessground/types';
import { BoardFullscreenButtonComponent } from '../fullscreen/board-fullscreen-button.component';
import { PromotionPickerComponent, PromotionPiece } from '../promotion-picker/promotion-picker.component';
import { BoardBadge } from './board-badge';
import { applyUserMove, isPromotionMove, legalDests, turnColorOf } from './board-moves.util';
import { boardAnimation, flashEinkRefresh, isBoardSwitch } from '../../core/eink';
import { isFullscreen, onFullscreenChange, requestFullscreen } from '../fullscreen/fullscreen.util';

/** Vom Nutzer auf einem `playable`-Brett ausgeführter Zug (FEN = Stellung DANACH). `promotion` = gewählte
 *  Umwandlungsfigur, nur bei einer Umwandlung gesetzt (SAN und FEN tragen sie schon). */
export interface UserBoardMove { from: string; to: string; san: string; fen: string; promotion?: PromotionPiece; }

/** Ein vom Aufrufer vorgegebener Pfeil (z. B. der beste Zug der Engine) — Chessground-„autoShape". `brush` =
 *  Chessground-Farbe (Vorgabe grün; die Live-Engine zeichnet blau, damit man sie von der Partie-Analyse trennt). */
export interface BoardArrow {
  from: string; to: string; brush?: string;
  /** Strichstärke (chessground-Einheiten, Vorgabe des Pinsels 10) — z. B. nach Häufigkeit (Repertoire-Baum). */
  lineWidth?: number;
  /** Kurzer Text an der Pfeilspitze (eine Zahl: wie oft). `from` = `to` zeichnet statt eines Pfeils einen Kreis ums Feld. */
  label?: string;
}

/** Ein vom Aufrufer eingekreistes Feld; `svg` = eigenes Zeichen statt des Kreises (Raster 0..100 über dem Feld). */
export interface BoardCircle { square: string; brush: string; svg?: string; }

@Component({
  changeDetection: ChangeDetectionStrategy.Default,
  selector: 'app-chess-board',
  standalone: true,
  imports: [BoardFullscreenButtonComponent, BoardOverlayComponent, PromotionPickerComponent],
  template: `
    <div #fsHost class="cb-fs-host">
      @if (fullscreenMode !== 'none') {
        <app-board-fullscreen-button [class.cb-flip-row]="fullscreenMode === 'flip'" [class.cb-external]="fullscreenMode === 'external'" [target]="fullscreenMode === 'flip' ? null : fsHost"
                                     [custom]="fullscreenMode === 'custom'" [look]="followsPrefs && fullscreenMode !== 'flip' && fullscreenMode !== 'external'"
                                     [fen]="fenTool() && fullscreenMode !== 'flip' && fullscreenMode !== 'external' ? fen : null"
                                     [flippable]="flipTool() && fullscreenMode !== 'external'" (flip)="turn()"
                                     (request)="fullscreenRequest.emit()" />
      }
      <!-- Bedienelemente des Aufrufers, die auch im Brett-Vollbild sichtbar sein müssen (dort ist nur dieser Teilbaum
           zu sehen), z. B. „Zurück" im Repertoire-Baum. Platzierung macht der Aufrufer. -->
      <ng-content select="[boardFsOverlay]" />
      <div class="cb-wrap">
        <div #boardEl [class]="'cg-square board-theme-' + effectiveBoardTheme + ' piece-set-' + effectivePieceSet"></div>
        @if (pendingPromotion(); as p) {
          <app-board-overlay>
            <app-promotion-picker [color]="p.color" [dest]="p.dest" [orientation]="viewColor"
                                  [pieceSet]="effectivePieceSet" (choose)="selectPromotion($event)" (dismiss)="cancelPromotion()" />
          </app-board-overlay>
        }
      </div>
    </div>
  `,
  styles: [`
    :host { display: block; width: 100%; }
    .cb-fs-host { width: 100%; }
    .cb-wrap { position: relative; width: 100%; }
    /* Vollbild: die Größe des Vollbild-Elements erzwingt der Browser (UA-!important schlägt
       Author-!important) — zentriert wird das Brett DARIN: Quadrat aus der kleineren
       Bildschirmseite, drumherum schwarze Balken. Die Brett-Pixelgröße zieht der
       ResizeObserver aus der Wrapper-Breite nach. */
    .cb-fs-host:fullscreen {
      display: flex;
      align-items: center;
      justify-content: center;
      background: #000;
    }
    .cb-fs-host:fullscreen .cb-wrap {
      flex: 0 0 auto;
      width: min(100vw, 100vh);
      height: min(100vw, 100vh);
      max-width: 100%;
      max-height: 100%;
    }
    .cb-fs-host:fullscreen::backdrop { background: #000; }
    /* Verschließ-Sicher: der Boden-Div bleibt immer quadratisch, egal welche width
       chess-board.component per JS setzt oder ob die JS-Größenberechnung verpasst wird.
       Ohne aspect-ratio zieht Chessground die Squares horizontal, das Brett wirkt
       gequetscht (siehe Games-Dialog-Bug 0.244.x). */
    .cg-square { aspect-ratio: 1 / 1; margin: 0 auto; }
    /* Kleine Bretter in Texten und Berichten (flip): auf Papier dreht niemand. */
    @media print { .cb-flip-row { display: none; } }
    /* external: keine Knopfzeile im Fluss, nur der Ausgang im Brett-Vollbild. */
    .cb-external { display: none; }
    .cb-fs-host:fullscreen .cb-external { display: flex; }
  `]
})
export class ChessBoardComponent implements AfterViewInit, OnChanges, OnDestroy {
  @Input() fen = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
  @Input() lastMove?: [string, string];
  @Input() flipped = false;
  /** Vom Nutzer über den Knopf in der Brettzeile gedreht — zusätzlich zu `flipped`. Nur bindbar machen, wo die Seite
   *  neben dem Brett etwas mitdrehen muss (Bewertungsleiste). */
  readonly turned = model(false);
  /** Kennung der gezeigten Aufgabe (wie am Puzzle-Brett): wechselt sie, steht das Brett wieder in der Vorgabe der Seite. */
  readonly taskKey = input<unknown>();
  /** „Brett drehen“ in der Brettzeile. Aus, wo die Seite selbst einen Drehknopf hat. */
  readonly flipTool = input(true);
  /** „FEN kopieren“ in der Brettzeile. Aus, wo die Seite es selbst anbietet. */
  readonly fenTool = input(true);
  /** Festes Brett-Design (styles.scss `.board-theme-*`). Leer = die Einstellung des Nutzers (`PreferencesService.boardLook`,
   *  folgt einer Änderung sofort) — seit 1.090.0 der Normalfall; nur Seiten mit eigener Optik (KidHub) setzen es. */
  @Input() boardTheme?: string | null;
  /** Fester Figurensatz (styles.scss `.piece-set-*`); leer = Einstellung des Nutzers (wie `boardTheme`). */
  @Input() pieceSet?: string | null;
  /** Opt-in: legale Züge der Seite am Zug per Drag/Klick erlauben; bei einer Umwandlung fragt das
   * Brett die Figur ab (geteilter Umwandlungs-Wähler, wie Puzzle- und Analysebrett).
   * Der Aufrufer MUSS auf (userMove) reagieren und die neue FEN zurückbinden — das Brett
   * selbst bleibt zustandslos (Anzeige der [fen]-Bindung). */
  @Input() playable = false;
  /** Auf einem `playable`-Brett auch per Antippen ziehen (Figur antippen, dann Zielfeld). Aus = nur Ziehen (Drag) — so
   *  bleibt ein Tipp aufs Brett frei für etwas anderes (Partieseite am Handy: Tipp = Zug vor/zurück, 0.654.0). */
  @Input() clickToMove = true;
  /** Umwandlung ohne Rückfrage in eine Dame (für Stellen, die das bewusst wollen). */
  @Input() autoQueen = false;
  /**
   * Pfeile, die der Aufrufer vorgibt (`setAutoShapes`) — getrennt von denen, die der Nutzer per Rechtsklick
   * zieht: die bleiben stehen, wenn sich diese Liste ändert.
   */
  @Input() arrows: readonly BoardArrow[] = [];
  /** Eingekreiste Felder, vorgegeben wie `arrows`. */
  readonly circles = input<readonly BoardCircle[]>([]);
  /**
   * Ein Symbol an einem Feld (seit 0.557.0: die Klasse des aktuellen Zugs am Zielfeld, wie chess.com beim Durchsehen) —
   * gezeichnet als Chessground-`customSvg` zusammen mit den Pfeilen, Inhalt im Raster 0..100 über dem Feld.
   */
  @Input() badge: BoardBadge | null = null;
  /** Fahrzeit der Figuren (Chessground-Animation). */
  static readonly AnimationMs = 200;
  /** Kurz nach der Ankunft, damit das Symbol nicht auf die letzten Pixel der Fahrt trifft. */
  static readonly BadgeSettleMs = 30;
  /** Wann zuletzt eine neue Stellung kam — solange die Figur fährt, wartet das Symbol. */
  private fenChangedAt = 0;
  private badgeTimer: number | null = null;
  @Output() userMove = new EventEmitter<UserBoardMove>();
  /** Ein Feld wurde angetippt (Feldname) — auch auf einem reinen Anzeige-Brett, z. B. um eine Figur zu wählen. */
  @Output() squareSelect = new EventEmitter<string>();
  /** Vollbild-Knopf über dem Brett: `board` = nur das Brett ins Vollbild (Vorgabe), `custom` = Knopf meldet
   *  `fullscreenRequest` und der Aufrufer zeigt eine eigene Vollbild-Ansicht (Live-Bretter, 1.036.0), `flip` = Knopfzeile nur mit
   *  „Brett drehen“, im Druck weg (kleine Bretter im Saisonbericht), `none` = keine Knopfzeile (z. B. das Brett IN dieser
   *  eigenen Ansicht, Mini-Vorschauen), `external` = ohne Knopfzeile, die Seite bietet die Werkzeuge selbst an und schaltet
   *  das Vollbild über `enterFullscreen()` ein (Gesamtbaum am Handy); im Vollbild bleibt der Ausgang. */
  @Input() fullscreenMode: 'board' | 'custom' | 'flip' | 'external' | 'none' = 'board';
  @Output() fullscreenRequest = new EventEmitter<void>();
  /** Brett-Vollbild an/aus (nur das eigene, nicht das App-Vollbild). */
  @Output() fullscreenChange = new EventEmitter<boolean>();
  private offFullscreen?: () => void;
  private wasFullscreen = false;

  /** Offene Umwandlungs-Auswahl. Ein Signal, weil der Zug aus einem Chessground-Callback kommt (kein
   *  Template-Ereignis) — so zeichnet Angular den Wähler auch unter einem OnPush-Elternteil. */
  readonly pendingPromotion = signal<{ orig: Key; dest: Key; color: 'w' | 'b' } | null>(null);

  @ViewChild('boardEl') boardEl!: ElementRef<HTMLElement>;
  private readonly fsHost = viewChild.required<ElementRef<HTMLElement>>('fsHost');

  /** Brett + Figuren der Nutzer-Einstellung (Signal, siehe `injectBoardLook`). */
  private readonly userLook = injectBoardLook();

  /** Was der Nutzer selbst eingezeichnet hat (Rechtsklick). */
  drawn(): readonly DrawShape[] { return this.ground?.state.drawable.shapes ?? []; }

  /** Folgt das Brett der Nutzer-Einstellung (kein festes Design/Figurensatz gesetzt)? Nur dann zeigt die Knopfzeile
   *  „Brett & Figuren“ — eine Änderung dort hätte sonst keine Wirkung. */
  get followsPrefs(): boolean { return !this.boardTheme && !this.pieceSet; }

  get effectiveBoardTheme(): string {
    return this.boardTheme || this.userLook().boardTheme;
  }

  get effectivePieceSet(): string {
    return this.pieceSet || this.userLook().pieceSet;
  }

  private ground?: Api;
  private resizeObserver?: ResizeObserver;
  /** Brettmaße vor jedem Klick frisch messen (verschobenes Brett, 2026-12-01) — Abmeldung. */
  private offFreshBounds?: () => void;
  private initAttempts = 0;
  private rafId?: number;
  /** Nachmess-Anlaeufe waehrend einer Dialog-Einblendung (siehe fitToHost). */
  private settleTimers: number[] = [];
  /** Zuletzt gesetzte Kantenlaenge — verhindert unnoetiges Neuzeichnen (siehe fitToHost). */
  private appliedWidth = 0;
  private destroyed = false;
  /**
   * a1-rk-svg-nan-pfeile: Pfeile, die auf ein Brett ohne Breite (noch nicht gelayoutet, verborgen) gesetzt werden
   * sollten. chessground rechnet sie aus den gemerkten Brettmaßen — 0 × 0 ergibt NaN-Koordinaten und die
   * Konsolenmeldung „<line> attribute x1: Expected length, NaN“. Nachgeholt wird nach dem nächsten Messen (fitToHost).
   */
  private arrowsPending = false;
  private roRafId?: number;

  ngAfterViewInit(): void {
    this.initBoard();
    this.offFullscreen = onFullscreenChange(() => {
      const now = isFullscreen(this.boardEl?.nativeElement?.closest('.cb-fs-host'));
      if (now !== this.wasFullscreen) { this.wasFullscreen = now; this.fullscreenChange.emit(now); }
    });
  }

  /** Stellung, Zugrecht und letzten Zug neu setzen — nach einem Nutzerzug, den der Aufrufer NICHT übernimmt (die
   *  gezogene Figur springt zurück; ohne neue `fen` gäbe es sonst keine Änderung, die das Brett zurückstellt). */
  resync(): void {
    this.ground?.set({ fen: this.fen, turnColor: turnColorOf(this.fen), lastMove: this.lastMove as Key[] | undefined,
      ...this.interactionConfig() });
    this.applyArrows();
  }

  /** Seite, die unten steht. */
  get viewColor(): 'white' | 'black' { return this.flipped !== this.turned() ? 'black' : 'white'; }

  /** Brett-Vollbild von außen einschalten (`fullscreenMode="external"`); braucht eine Nutzeraktion. */
  enterFullscreen(): void {
    void requestFullscreen(this.fsHost().nativeElement);
  }

  /** Nur die Ansicht drehen — Stellung, Zugrecht und Pfeile bleiben. */
  turn(): void {
    this.turned.update(t => !t);
    if (!this.ground) return;
    flashEinkRefresh(this.boardEl?.nativeElement);
    this.ground.set({ orientation: this.viewColor });
  }

  private initBoard(): void {
    // Während der Breite-0-Retries zerstört? Dann kein Chessground/ResizeObserver mehr
    // auf einem abgekoppelten Element aufbauen (würde sonst nie disconnected).
    if (this.destroyed) return;
    const el = this.boardEl.nativeElement;
    const hostWidth = (this.boardEl.nativeElement.parentElement as HTMLElement)?.clientWidth
      || el.clientWidth;

    if (hostWidth === 0 && this.initAttempts < 10) {
      this.initAttempts++;
      this.rafId = requestAnimationFrame(() => this.initBoard());
      return;
    }

    const size = snappedBoardWidth(hostWidth || 400);
    el.style.width = `${size}px`;
    el.style.height = `${size}px`;
    this.markMini(el, hostWidth || 400);

    // WICHTIG: NICHT mit viewOnly:true initialisieren — Chessground bindet die
    // Maus-/Touch-Listener (inkl. Rechtsklick-Zeichnen) nur beim Init und
    // überspringt sie bei viewOnly=true (bindBoard: `if (s.viewOnly) return;`).
    // Damit man auf diesem reinen Anzeige-Brett trotzdem Pfeile/Kreise per
    // Rechtsklick ziehen kann, initialisieren wir interaktiv, schalten aber
    // jegliche Figuren-Interaktion (Ziehen/Auswählen/Zug) aus.
    this.ground = Chessground(el, {
      addDimensionsCssVarsTo: boardDimsTarget(el),   // Maße für app-board-overlay und Leisten neben dem Brett
      fen: this.fen,
      viewOnly: false,
      turnColor: turnColorOf(this.fen),
      orientation: this.viewColor,
      lastMove: this.lastMove as Key[] | undefined,
      animation: boardAnimation(ChessBoardComponent.AnimationMs),  // E-Ink-Modus: aus (docs/DESIGN.md 3.6)
      highlight: { lastMove: true, check: true },
      coordinates: true,
      ...this.interactionConfig(),
      events: { select: key => this.squareSelect.emit(key) },
      // Pfeile/Kreise per Rechtsklick-Ziehen (wie im Analyse-/Puzzle-Brett).
      drawable: { enabled: true, visible: true },
    });
    this.offFreshBounds?.();
    this.offFreshBounds = refreshBoundsOnPointerDown(el, () => this.ground);
    this.applyArrows();

    // Nachmessen erst im nächsten Frame: fitToHost setzt die Brettgröße, und synchron im Observer ändert das die
    // beobachtete Hülle noch einmal („ResizeObserver loop completed with undelivered notifications“).
    this.resizeObserver = new ResizeObserver(() => {
      if (this.roRafId !== undefined) cancelAnimationFrame(this.roRafId);
      this.roRafId = requestAnimationFrame(() => { this.roRafId = undefined; this.fitToHost(); });
    });
    this.resizeObserver.observe(el.parentElement || el);
    // Nachmessen, bis die Groesse steht. Grund ist eine Falle, die JEDES Brett in einem DIALOG
    // trifft: Material faehrt den Dialog mit `transform: scale()` auf, und Chessground misst mit
    // `getBoundingClientRect()` — das liefert die SKALIERTE Groesse. Ein 300-px-Kasten misst
    // waehrend der Einblendung 240, und diese 240 schreibt Chessground als feste Pixelzahl in sein
    // inneres Element. Danach meldet der ResizeObserver nichts mehr: die Layout-Groesse des
    // Wrappers hat sich nie geaendert, nur seine Darstellung. Ergebnis war ein Brett, das
    // sechzig Pixel kleiner blieb als sein Kasten — Vollbild-Knopf daneben, Luecke darunter.
    // Drei Anlaeufe decken die Einblendung ab; jeder ist ein Vergleich und tut nichts, wenn es
    // passt.
    this.rafId = requestAnimationFrame(() => this.fitToHost());
    this.settleTimers = [200, 500].map(ms => window.setTimeout(() => this.fitToHost(), ms));
  }

  /**
   * Die Brettgroesse an den Wrapper angleichen und neu zeichnen (Chessground rechnet in Pixeln).
   *
   * <p>Gemessen werden muss das INNERE Element (`cg-container`), nicht unser aeusseres: Chessground
   * setzt seine Groesse EINMAL beim Aufbau als feste Pixelzahl, und keine spaetere Zeichnung
   * aendert sie. Unser Kasten wuchs also mit, das gezeichnete Brett nicht — im Stellungsfilter
   * gemessen: aussen 300 × 300, `cg-container` 240 × 240. Sichtbar war das als Vollbild-Knopf
   * sechzig Pixel neben dem Brett und einer gleich grossen Luecke darunter. Der frueher hier
   * stehende Vergleich gegen `el.clientWidth` sah nur den aeusseren Kasten und fand deshalb
   * nichts zu tun.</p>
   */
  private fitToHost(): void {
    const el = this.boardEl?.nativeElement;
    if (!el || this.destroyed) return;
    const hostEl = el.parentElement as HTMLElement;
    const w = hostEl?.clientWidth || el.clientWidth;
    if (w <= 0) return;
    const container = el.querySelector('cg-container') as HTMLElement | null;
    const ist = container?.clientWidth || el.clientWidth;
    // Chessground rastet auf ein Vielfaches von acht (acht Linien, ganze Felder): in einem
    // 300-px-Kasten steht es auf 296, und das ist RICHTIG. Nur diese Rasterung zu dulden haelt
    // das Nachmessen ruhig — ohne die Schranke rechnete jeder Anlauf 296 gegen 300 und zeichnete
    // das Brett endlos neu; ohne sie ganz wegzulassen bliebe ein wirklich verrutschtes Brett
    // (die 240 aus der Einblendung) fuer immer stehen.
    if (w === this.appliedWidth && Math.abs(ist - w) <= 8 && !this.measureStale()) { this.flushPendingArrows(false); return; }
    this.appliedWidth = w;
    const size = snappedBoardWidth(w);
    el.style.width = `${size}px`;
    el.style.height = `${size}px`;
    this.markMini(el, w);
    if (container) {
      container.style.width = `${size}px`;
      container.style.height = `${size}px`;
    }
    this.ground?.redrawAll();
    this.flushPendingArrows(true);
  }

  /**
   * Rechnet chessground noch mit einer anderen Brettbreite als der sichtbaren? Es merkt sich sein Maß und vergisst es bei
   * jedem Scrollen auf der Seite: scrollt die Zugliste, während der Dialog noch auffährt (`scale(0.8)`), misst es die
   * verkleinerte Breite. Der Rahmen stimmt dann, die Figuren stehen links oben zusammengeschoben (1.243.4, Meisterpartien).
   * Geprüft wird auch ihre Lage selbst: ein weiteres Scrollen kann das Maß schon wieder berichtigt haben.
   */
  private measureStale(): boolean {
    const board = this.boardEl.nativeElement.querySelector('cg-board');
    const known = this.ground?.state.dom?.bounds?.().width;
    if (!board || known === undefined) return false;
    const r = board.getBoundingClientRect();
    if (Math.abs(known - r.width) > 1) return true;
    const white = this.viewColor === 'white';
    return Array.from(board.querySelectorAll<HTMLElement & { cgKey?: string }>('piece:not(.anim):not(.dragging):not(.ghost):not(.fading)')).some(p => {
      if (!p.cgKey) return false;
      const file = p.cgKey.charCodeAt(0) - 97;
      return Math.abs(p.getBoundingClientRect().left - r.left - (white ? file : 7 - file) * r.width / 8) > 2;
    });
  }

  /** Mini-Brett (unter 200 px): ohne Koordinaten (`.cg-mini`, styles.scss) — auf 11–20 px breiten Feldern liegen sie
   *  unter bzw. über den Figuren (d13-rk-minibrett-koordinaten); wo der Text Felder nennt, holt `--rh-mini-coords: flex` sie zurück. Im Brett-Vollbild wird neu gemessen, dort sind sie da. */
  private markMini(el: HTMLElement, width: number): void {
    el.classList.toggle('cg-mini', width < 200);
    markSmallBoard(el, width);
    el.closest?.('.cb-fs-host')?.classList.toggle('cb-mini', width < 200);
  }

  /** Zurückgehaltene Pfeile setzen, sobald das Brett eine Breite hat (vorher frisch messen lassen). */
  private flushPendingArrows(redrawn: boolean): void {
    if (!this.arrowsPending || !this.ground || this.boardWidth() === 0) return;
    if (!redrawn) this.ground.redrawAll();
    this.applyArrows();
  }

  /** Gerenderte Breite des chessground-Bretts (0 = ungemessen oder verborgen). */
  private boardWidth(): number {
    const el = this.boardEl?.nativeElement;
    if (!el || typeof el.getBoundingClientRect !== 'function') return 0;
    const board = el.querySelector?.('cg-board') as HTMLElement | null;
    return (board ?? el).getBoundingClientRect().width;
  }

  ngOnChanges(changes: SimpleChanges): void {
    const turnedBack = this.turned() && !!changes['taskKey'] && !changes['taskKey'].firstChange;
    if (turnedBack) this.turned.set(false);
    // Neue Stellung oder gesperrt, während die Umwandlungs-Auswahl offen ist: sie gehört zur alten.
    if (changes['fen'] || changes['playable']) this.pendingPromotion.set(null);
    if (!this.ground) return;
    // E-Ink: bei einer ganz anderen Stellung erst schwarz/weiß über das Brett, gegen Nachbilder (core/eink.ts).
    const switched = changes['fen'] && !changes['fen'].firstChange && isBoardSwitch(changes['fen'].previousValue, this.fen);
    const turned = this.ground.state.orientation !== this.viewColor;
    if (switched || turned) {
      flashEinkRefresh(this.boardEl?.nativeElement);
    }
    if (turnedBack || changes['fen'] || changes['lastMove'] || changes['flipped'] || changes['turned'] || changes['playable'] || changes['clickToMove']) {
      this.ground.set({
        fen: this.fen,
        // MUSS mitgegeben werden: Chessground dreht `turnColor` nach jedem Nutzerzug selbst um und
        // stellt ihn beim Setzen einer FEN nicht wieder her (siehe `turnColorOf`). Ohne diese Zeile
        // steht er nach dem ersten geratenen Zug auf der Gegenseite, und `isMovable` weist jeden
        // weiteren Zug ab — das Brett markiert dann noch die Felder, fuehrt den Zug aber nicht aus.
        turnColor: turnColorOf(this.fen),
        orientation: this.viewColor,
        lastMove: this.lastMove as Key[] | undefined,
        ...this.interactionConfig(),
      });
    }
    if (changes['fen'] && !changes['fen'].firstChange) this.fenChangedAt = Date.now();
    if (changes['arrows'] || changes['circles'] || changes['badge'] || changes['fen']) this.applyArrows();
  }

  /**
   * Pfeile sofort, das Symbol erst, wenn die Figur angekommen ist (seit 0.558.2, gemeldet 2026-09-27: „erst erscheint
   * das Symbol am Zielfeld, dann fährt die Figur hin"). Die neue Stellung und das neue Symbol kommen in ZWEI
   * Prüfläufen an (das Symbol meldet der Rückblick erst, nachdem er die neue Stellung gesehen hat) — deshalb wird bei
   * jedem Stellungswechsel das alte Symbol sofort weggenommen und jedes Symbol, das in die Fahrzeit fällt, bis zu
   * ihrem Ende zurückgehalten.
   */
  private applyArrows(): void {
    if (this.badgeTimer !== null) { clearTimeout(this.badgeTimer); this.badgeTimer = null; }
    if (!this.ground) return;
    const hasShapes = (this.arrows?.length ?? 0) > 0 || this.circles().length > 0 || !!this.badge;
    if (hasShapes && this.boardWidth() === 0) {
      // Ungemessen/verborgen: alte Pfeile weg (sonst zeichnet chessground sie beim nächsten Rendern mit NaN), merken.
      if (this.ground.state.drawable.autoShapes.length > 0) this.ground.setAutoShapes([]);
      this.arrowsPending = true;
      return;
    }
    this.arrowsPending = false;
    const shapes: DrawShape[] = (this.arrows ?? []).map(a => ({
      orig: a.from as Key, brush: a.brush ?? 'green',
      ...(a.to !== a.from ? { dest: a.to as Key } : {}),
      ...(a.lineWidth != null ? { modifiers: { lineWidth: a.lineWidth } } : {}),
      ...(a.label != null ? { label: { text: a.label } } : {}),
    }));
    for (const c of this.circles()) shapes.push({ orig: c.square as Key, ...(c.svg ? { customSvg: { html: c.svg } } : { brush: c.brush }) });
    const badge = this.badge;
    const wait = badge ? this.fenChangedAt + ChessBoardComponent.AnimationMs + ChessBoardComponent.BadgeSettleMs - Date.now() : 0;
    if (badge && wait > 0) {
      this.ground?.setAutoShapes(shapes);
      this.badgeTimer = window.setTimeout(() => {
        this.badgeTimer = null;
        if (this.destroyed || this.badge !== badge) return;
        if (this.boardWidth() === 0) { this.arrowsPending = true; return; }
        this.ground?.setAutoShapes([...shapes, { orig: badge.square as Key, customSvg: { html: badge.svg } }]);
      }, wait);
      return;
    }
    if (badge) shapes.push({ orig: badge.square as Key, customSvg: { html: badge.svg } });
    this.ground?.setAutoShapes(shapes);
  }

  /** Figuren-Interaktion je nach `playable`: aus (reine Anzeige) oder legale Züge der Seite am Zug. */
  private interactionConfig(): Pick<Config, 'movable' | 'draggable' | 'selectable'> {
    const legal = this.playable ? legalDests(this.fen) : null;
    if (!legal) {
      return {
        movable: { free: false, color: undefined },
        draggable: { enabled: false },
        selectable: { enabled: false },
      };
    }
    return {
      movable: {
        free: false,
        color: legal.color,
        dests: legal.dests as Map<Key, Key[]>,
        events: { after: (orig, dest) => this.onBoardMove(orig, dest) },
      },
      draggable: { enabled: true },
      selectable: { enabled: this.clickToMove },
    };
  }

  private onBoardMove(orig: Key, dest: Key): void {
    if (isPromotionMove(this.fen, orig, dest)) {
      if (this.autoQueen) { this.emitMove(orig, dest, 'q'); return; }
      // Erst die Figur wählen lassen — der Bauer steht solange auf dem Zielfeld (Chessground hat ihn gezogen).
      this.pendingPromotion.set({ orig, dest, color: turnColorOf(this.fen) === 'white' ? 'w' : 'b' });
      return;
    }
    this.emitMove(orig, dest);
  }

  selectPromotion(piece: PromotionPiece): void {
    const p = this.pendingPromotion();
    if (!p) return;
    this.pendingPromotion.set(null);
    this.emitMove(p.orig, p.dest, piece);
  }

  /** Auswahl abgebrochen: den optisch schon gezogenen Bauern zurück — Brett wieder auf die Bindung. */
  cancelPromotion(): void {
    if (!this.pendingPromotion()) return;
    this.pendingPromotion.set(null);
    this.resetToBinding();
  }

  private emitMove(orig: Key, dest: Key, promotion?: PromotionPiece): void {
    const applied = applyUserMove(this.fen, orig, dest, promotion);
    if (!applied) {
      // Sollte bei dests-beschränkten Zügen nicht passieren — Brett auf die Bindung zurücksetzen.
      this.ground?.set({ fen: this.fen });
      return;
    }
    this.userMove.emit({ from: orig, to: dest, san: applied.san, fen: applied.fen, ...(promotion ? { promotion } : {}) });
  }

  /** Chessground auf die [fen]-Bindung zurück — inkl. `turnColor`, den es nach dem Nutzerzug selbst umgedreht hat. */
  private resetToBinding(): void {
    this.ground?.set({
      fen: this.fen,
      turnColor: turnColorOf(this.fen),
      lastMove: this.lastMove as Key[] | undefined,
      ...this.interactionConfig(),
    });
  }

  ngOnDestroy(): void {
    this.offFullscreen?.();
    this.destroyed = true;
    if (this.rafId !== undefined) cancelAnimationFrame(this.rafId);
    if (this.roRafId !== undefined) cancelAnimationFrame(this.roRafId);
    this.settleTimers.forEach(t => clearTimeout(t));
    this.settleTimers = [];
    if (this.badgeTimer !== null) clearTimeout(this.badgeTimer);
    this.resizeObserver?.disconnect();
    this.offFreshBounds?.();
    this.ground?.destroy();
  }
}
