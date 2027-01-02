import {
  AfterViewChecked, ChangeDetectionStrategy, ChangeDetectorRef, Component, ElementRef, EventEmitter, Input, OnChanges, OnDestroy,
  Output, SimpleChanges, ViewChild, inject, input, signal,
} from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { MatMenuModule, MatMenuTrigger } from '@angular/material/menu';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { shortClock } from '../../shared/pgn-viewer/clock.util';
import { MoveTime, moveTimeTitle, spentText } from '../../shared/pgn-viewer/move-time.util';
import { GameClockTimes, clockTimesByNode } from './analysis-clock-times';
import { SanPipe } from '../../shared/chess/san.pipe';
import { numberedMove } from '../../shared/chess/move-number';
import { AnalysisNode, MoveRow, MoveTableItem, VariationBlock, buildMoveTable, isMainline } from './analysis-tree';
import { localizeSan, localizeSanText } from '../../shared/chess/keyboard-move.util';
import { figurineNotation, spokenNotation } from '../../shared/chess/san-notation';
import { ShortcutKeyPipe } from '../../shared/shortcuts/shortcut-key.pipe';

export type MoveTreeAction = 'star' | 'promote' | 'mainline' | 'delete';

/** Markierung „hier steht X“ (Analyseraum, Phase 2): Initiale in der festen Farbe des Teilnehmers. */
export interface MoveTreeMarker { id: string; label: string; name: string; color: string; }

/** So lange muss ein Finger auf einem Zug liegen, bis das Menü aufgeht (iOS kennt kein `contextmenu` bei langem Druck). */
const LONG_PRESS_MS = 500;
/** Bewegt sich der Finger weiter, ist es ein Wischen (Liste scrollen), kein langer Druck. */
const LONG_PRESS_SLOP_PX = 10;

/**
 * Die Zugliste des Analysebretts als Zugbaum (0.604.0, Wunsch 2026-09-29 mit Screenshot des Lichess-Analysebretts: „so
 * hätt ichs bei uns auch gern in der Analyse — inkl. der Variationen + Hauptlinie — + Rechtsklick Variante hochstufen/
 * löschen"): die Hauptlinie als Tabelle Zugnummer | Weiß | Schwarz mit der zuletzt gesehenen Bewertung je Zug, Varianten
 * als Block, der die Tabelle unterbricht, Untervarianten in Klammern. Rechtsklick (am Handy: lange drücken) öffnet ein
 * Menü: Stern, Variante hochstufen, zur Hauptvariante machen, ab hier löschen.
 *
 * Der Baum gehört dem Analysebrett und wird dort verändert — `version` sagt dieser Ansicht, dass sie neu aufbauen soll.
 */
@Component({
  selector: 'app-analysis-move-tree',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [NgTemplateOutlet, MatMenuModule, MatIconModule, TranslatePipe, ShortcutKeyPipe, SanPipe],
  template: `
    <!-- F2-012: Züge per Tab erreichbar (roving: der aktuelle Zug trägt tabindex 0), Enter/Leertaste wählt, Kontextmenü-Taste
         bzw. Umschalt+F10 öffnet die Varianten-Aktionen. -->
    <div class="tree rh-scroll-hint-y" #list role="group" [attr.aria-label]="'analysis.tree.label' | translate">
      @if (markersAt(root).length > 0 || shown(root.comment)) {
        <!-- Ausgangsstellung: wer dort steht (Analyseraum) und der Kommentar zur Stellung vor dem ersten Zug. -->
        <div class="root-row">
          <span class="root-label">{{ 'gameAnalysis.startPosition' | translate }}</span>
          <ng-container *ngTemplateOutlet="marks; context: { $implicit: root }" />
          @if (shown(root.comment); as rc) { <span class="row-cmt-text">{{ rc }}</span> }
        </div>
      }
      @for (item of items; track $index) {
        @if (item.kind === 'row') {
          @let r = asRow(item);
          <div class="row">
            <span class="no">{{ r.number }}</span>
            <ng-container *ngTemplateOutlet="cell; context: { $implicit: r.white }" />
            <ng-container *ngTemplateOutlet="cell; context: { $implicit: r.black }" />
          </div>
          @if (inlineComments()) {
            @for (c of rowComments(r); track $index) {
              <div class="row-cmt"><span class="row-cmt-move">{{ c.label | san:'text' }}</span>&ngsp;<span class="row-cmt-text">{{ c.text }}</span></div>
            }
          }
        } @else {
          @let v = asBlock(item);
          <div class="vars">
            @for (line of v.lines; track $index) {
              <div class="var-line">
                @for (t of line; track $index) {
                  @if (t.kind === 'move') {
                    <span class="vmove" [class.active]="t.node === current" [class.starred]="t.node.starred"
                          role="button" [attr.tabindex]="t.node === focusNode() ? 0 : -1" [attr.aria-current]="t.node === current ? 'step' : null"
                          [attr.aria-label]="figurine() ? spokenVariationMove(t.node, t.label) : null"
                          (keydown)="onKey($event, t.node)"
                          (click)="pick(t.node)" (contextmenu)="onContextMenu($event, t.node)"
                          (pointerdown)="onPointerDown($event, t.node)" (pointermove)="onPointerMove($event)"
                          (pointerup)="clearPress()" (pointercancel)="clearPress()">{{ t.label | san:'text' }}{{ t.node.glyph ?? '' }}@if (t.node.addedBy) {<span class="new" [title]="'analysisRoom.addedHere' | translate"></span><span class="sr-only">{{ 'analysisRoom.addedHere' | translate }}</span>}@if (!hideEngine() && t.node.verdict; as vd) {<span class="vd" [style.color]="vd.color" [title]="verdictTitle(vd)">{{ vd.symbol }}</span>}@if (t.node.evaluation) {<span class="ann"> {{ t.node.evaluation }}</span>}@if (t.node.starred) {<span class="star">★</span>}@if (!hideEngine() && t.node.evalText) {<span class="vev"> {{ t.node.evalText }}</span>}@if (shown(t.node.comment); as tc) {<span class="cmt"> {{ tc }}</span>}</span><ng-container *ngTemplateOutlet="marks; context: { $implicit: t.node }" />
                  } @else if (t.kind === 'open') {
                    <span class="paren">(</span>
                  } @else {
                    <span class="paren">)</span>
                  }
                  <!-- Umbruch zwischen den Zügen, nicht mitten im Zug und nicht vor der schließenden Klammer -->
                  @if (t.kind !== 'open' && line[$index + 1]?.kind !== 'close') { <wbr> }
                }
              </div>
            }
          </div>
        }
      }
    </div>

    <ng-template #cell let-c>
      @if (c === 'gap') {
        <span class="cell gap">…</span>
      } @else if (c) {
        <span class="cell move" [class.active]="c === current" [class.starred]="c.starred"
              role="button" [attr.tabindex]="c === focusNode() ? 0 : -1" [attr.aria-current]="c === current ? 'step' : null"
              [attr.aria-label]="figurine() ? spokenCell(c) : null"
              (keydown)="onKey($event, c)"
              (click)="pick(c)" (contextmenu)="onContextMenu($event, c)"
              (pointerdown)="onPointerDown($event, c)" (pointermove)="onPointerMove($event)"
              (pointerup)="clearPress()" (pointercancel)="clearPress()">
          <span class="san">{{ c.san | san }}{{ c.glyph ?? '' }}@if (c.addedBy) {<span class="new" [title]="'analysisRoom.addedHere' | translate"></span><span class="sr-only">{{ 'analysisRoom.addedHere' | translate }}</span>}@if (!hideEngine() && c.verdict; as vd) {<span class="vd" [style.color]="vd.color" [title]="verdictTitle(vd)">{{ vd.symbol }}</span>}@if (c.evaluation) {<span class="ann"> {{ c.evaluation }}</span>}@if (c.starred) {<span class="star">★</span>}</span>
          @if (!hideEngine() && c.evalText) { <span class="ev">{{ c.evalText }}</span> }
          <!-- Zeit für den Zug der geladenen Partie (1.078.0, wie die Zugliste der Partieseite; Restzeit im Tooltip) -->
          @if (times.get(c); as t) { <span class="clk" [attr.title]="clockTitle(t)" [attr.aria-label]="clockLabel(t)">{{ clockText(t) }}</span> }
          @if (!inlineComments() && shown(c.comment); as cc) { <mat-icon class="cmt-icon" [title]="cc" aria-hidden="true">chat_bubble_outline</mat-icon><span class="sr-only">{{ cc }}</span> }
          <ng-container *ngTemplateOutlet="marks; context: { $implicit: c }" />
        </span>
      } @else {
        <span class="cell"></span>
      }
    </ng-template>

    <!-- Wer steht hier (Analyseraum): Initiale in der Farbe des Teilnehmers; Klick springt dorthin. -->
    <ng-template #marks let-n>
      @let ms = markersAt(n);
      @if (ms.length > 0) {
        <span class="mks">
          @for (m of ms; track m.id) {
            <button type="button" class="mk" [style.background-color]="m.color" [title]="m.name"
                    [attr.aria-label]="'analysisRoom.people.jump' | translate: { name: m.name }"
                    (click)="$event.stopPropagation(); markerClick.emit(m.id)" (keydown)="$event.stopPropagation()"
                    (pointerdown)="$event.stopPropagation()" (contextmenu)="$event.stopPropagation()">{{ m.label }}</button>
          }
        </span>
      }
    </ng-template>

    <!-- Anker des Menüs: steht genau dort, wo geklickt bzw. gedrückt wurde. -->
    <span class="ctx-anchor" [style.left.px]="menuAt().x" [style.top.px]="menuAt().y"
          [matMenuTriggerFor]="ctxMenu" #trigger="matMenuTrigger"></span>
    <mat-menu #ctxMenu="matMenu">
      @if (menuNode(); as n) {
        @if (canStar()) {
          <button mat-menu-item type="button" (click)="act('star', n)">
            <mat-icon>{{ n.starred ? 'star' : 'star_border' }}</mat-icon>
            {{ (n.starred ? 'analysis.star.remove' : 'analysis.star.add') | translate: { key: 'star' | shortcutKey } }}
          </button>
        }
        @if (!onMainline(n)) {
          <button mat-menu-item type="button" (click)="act('promote', n)">
            <mat-icon>arrow_upward</mat-icon> {{ 'analysis.tree.promote' | translate }}
          </button>
          <button mat-menu-item type="button" (click)="act('mainline', n)">
            <mat-icon>vertical_align_top</mat-icon> {{ 'analysis.tree.makeMainline' | translate }}
          </button>
        }
        <button mat-menu-item type="button" (click)="act('delete', n)">
          <mat-icon>delete_outline</mat-icon> {{ 'analysis.tree.deleteFrom' | translate }}
        </button>
      }
    </mat-menu>
  `,
  styles: [`
    :host { display: block; }
    .tree { max-height: 420px; overflow-y: auto; border-radius: 4px; font-variant-numeric: tabular-nums;
      --rh-scroll-bg: var(--mat-card-elevated-container-color, var(--mat-sys-surface-container-low)); }
    /* Einspaltig (Analysebrett und Analyseraum bis 899,98 px) läuft die Liste mit der Seite (DESIGN 5.3). */
    @media (max-width: 899.98px) { .tree { max-height: none; overflow: visible; background: none; } }
    .row { display: grid; grid-template-columns: 2.6em 1fr 1fr; align-items: stretch; }
    .no { color: var(--mat-sys-on-surface-variant); font-size: .85rem; padding: 4px 6px; text-align: center;
      background: color-mix(in srgb, currentColor 5%, transparent); }
    .cell { display: flex; align-items: baseline; justify-content: space-between; gap: 6px; padding: 4px 8px; min-width: 0;
      font-family: 'Courier New', 'RookHub Symbols', monospace; }
    .cell.gap { color: var(--mat-sys-on-surface-variant); }
    .move, .vmove { cursor: pointer; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none;
      touch-action: manipulation; }
    .move:hover, .vmove:hover { background: color-mix(in srgb, currentColor 8%, transparent); }
    .move.active, .vmove.active { background: var(--mat-sys-primary); color: var(--mat-sys-on-primary); --rh-ink: var(--mat-sys-on-primary); }
    /* b1-rk-zugbaum-bewertung-aktiv-dunkel: die Bewertung im gewählten Zug folgt der Schrift der Markierung (on-primary),
       statt fest weiß — dunkel ist die Markierung hellblau, dort war Weiß kaum lesbar (≈ 1,6:1). */
    .move.active .ev { color: color-mix(in srgb, var(--mat-sys-on-primary) 85%, transparent); }
    .san { font-weight: 600; white-space: nowrap; }
    /* Eigene Anmerkungen (0.855.2): Stellungsbewertung leiser, Kommentar kursiv. */
    .ann { font-weight: 500; opacity: 0.8; }
    .cmt { font-style: italic; font-weight: 400; opacity: 0.75; }
    /* Urteil der Engine über den eigenen Zug (0.860.1) und Bewertung in Varianten. */
    .vd { font-weight: 800; margin-left: 1px; }
    .vev { font-weight: 400; font-size: 0.85em; opacity: 0.7; font-variant-numeric: tabular-nums; }
    .cmt-icon { font-size: 14px; width: 14px; height: 14px; opacity: 0.7; vertical-align: -2px; }
    .clk { margin-left: auto; font-size: .72rem; font-family: Roboto, sans-serif; white-space: nowrap;
      color: color-mix(in srgb, var(--rh-ink) 62%, transparent); }
    .ev + .clk { margin-left: 0; }
    .ev { font-size: .78rem; color: color-mix(in srgb, var(--rh-ink) 55%, transparent); white-space: nowrap; }
    /* Im Analyseraum neu dazugekommen. */
    .new { display: inline-block; width: 6px; height: 6px; margin-left: 3px; border-radius: 50%; background: currentColor; vertical-align: super; }
    .star { color: #f9a825; font-size: .75rem; margin-left: 2px; }
    .vars { padding: 4px 8px 6px 10px; border-left: 2px solid color-mix(in srgb, currentColor 18%, transparent);
      background: color-mix(in srgb, currentColor 4%, transparent); font-size: .88rem; }
    .var-line { line-height: 1.8; overflow-wrap: anywhere; }
    .var-line + .var-line { border-top: 1px dashed color-mix(in srgb, currentColor 12%, transparent); }
    .vmove { font-family: 'Courier New', 'RookHub Symbols', monospace; padding: 1px 3px; border-radius: 3px; margin-right: .2em; }
    .paren { color: var(--mat-sys-on-surface-variant); margin-right: .2em; }
    .ctx-anchor { position: fixed; width: 0; height: 0; pointer-events: none; }
    .move:focus-visible, .vmove:focus-visible { outline: 2px solid var(--mat-sys-primary); outline-offset: -2px; }
    /* Kommentar am Hauptzug: sichtbar nur als Symbol, für Vorleser als Text (F2-012). */
    .sr-only { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); white-space: nowrap; }
    /* Analyseraum (Phase 2): Marken der anderen — Initiale weiß auf der Teilnehmerfarbe (≥ 4,5:1); E-Ink: weiß mit
       schwarzem Rahmen, die Initiale trägt die Unterscheidung (DESIGN 3.6, nie nur Farbe). */
    .mks { display: inline-flex; gap: 2px; margin-left: 4px; vertical-align: middle; flex: none; }
    .mk { min-width: 20px; height: 20px; padding: 0 4px; border-radius: 10px; border: 1px solid transparent; color: white;
      font: 700 .72rem/18px Roboto, sans-serif; cursor: pointer; box-sizing: border-box; }
    .mk:focus-visible { outline: 2px solid var(--mat-sys-primary); outline-offset: 1px; }
    :host-context(html.eink) .mk { background: white !important; color: black; border: 2px solid black; line-height: 16px; }
    @media (pointer: coarse) { .mk { min-width: 28px; height: 28px; line-height: 26px; border-radius: 14px; } }
    .root-row { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 6px; padding: 4px 8px; font-size: .85rem; }
    .root-label { color: color-mix(in srgb, var(--rh-ink) 60%, transparent); }
    .row-cmt { padding: 2px 8px 4px 2.9em; font-size: .85rem; font-style: italic; overflow-wrap: anywhere; }
    .row-cmt-move { font-style: normal; font-weight: 600; font-family: 'Courier New', monospace; }
    .row-cmt-text { color: color-mix(in srgb, var(--rh-ink) 75%, transparent); overflow-wrap: anywhere; }
  `],
})
export class AnalysisMoveTreeComponent implements OnChanges, AfterViewChecked, OnDestroy {
  /** Tooltip am Urteil: der bessere Zug („→ Nf3"). */
  verdictTitle(v: { better: string | null }): string {
    return v.better ? '→ ' + localizeSan(v.better, this.translate?.currentLang()) : '';
  }

  private readonly cdr = inject(ChangeDetectorRef);

  readonly figurine = figurineNotation;

  /** `aria-label` eines Zugs der Hauptlinie bei Figurensymbolen — ersetzt den Inhalt, nennt also alles Sichtbare. */
  spokenCell(node: AnalysisNode): string {
    const time = this.times.get(node);
    return this.spokenLabel(node, localizeSan(node.san, this.translate?.currentLang(), spokenNotation()),
      time ? this.clockLabel(time) : null, this.inlineComments() ? '' : this.shown(node.comment));
  }

  /** Dasselbe für einen Variantenzug (`label` trägt die Zugnummer). */
  spokenVariationMove(node: AnalysisNode, label: string): string {
    return this.spokenLabel(node, localizeSanText(label, this.translate?.currentLang(), spokenNotation()),
      null, this.shown(node.comment));
  }

  private spokenLabel(node: AnalysisNode, move: string, clock: string | null, comment: string): string {
    const engine = !this.hideEngine();
    return [
      move + (node.glyph ?? '') + (engine ? node.verdict?.symbol ?? '' : ''),
      node.evaluation, node.starred ? '★' : '', engine ? node.evalText : '', clock, comment,
    ].filter(Boolean).join(' ');
  }

  @Input({ required: true }) root!: AnalysisNode;
  /** Der Knoten, dessen Stellung auf dem Brett steht (die Wurzel = Ausgangsstellung). */
  @Input({ required: true }) current!: AnalysisNode;
  /** Zählt jede Änderung am Baum (Zug, Variante, Stern, Bewertung) — der Baum selbst wird an Ort und Stelle verändert. */
  @Input() version = 0;
  /** Stern im Rechtsklick-Menü anbieten (ohne Engine nicht, 0.859.0 — dort gibt es das „+"). */
  readonly canStar = input(true);
  /** „Ohne Engine" (0.860.1): Bewertungen und Urteile der Engine nicht zeigen, solange sie aus ist. */
  readonly hideEngine = input(false);
  /** Zeit je Zug der geladenen Partie (aus ihren `[%clk]`, 1.078.0); `null` = keine Uhren. */
  readonly clockTimes = input<GameClockTimes | null>(null);
  /** {@link clockTimes} an den Knoten des aktuellen Baums. */
  times = new Map<AnalysisNode, MoveTime>();
  private readonly translate = inject(TranslateService, { optional: true });

  clockText(t: MoveTime): string { return spentText(t.spent); }
  clockLabel(t: MoveTime): string | null {
    return this.translate?.instant('moveList.clock', { time: spentText(t.spent) }) ?? null;
  }
  clockTitle(t: MoveTime): string | null {
    const { key, params } = moveTimeTitle(t, shortClock);
    return this.translate?.instant(key, params) ?? null;
  }

  /** Analyseraum (Phase 2): wer wo steht — je Knoten die Marken der anderen. */
  readonly markers = input<ReadonlyMap<AnalysisNode, MoveTreeMarker[]> | null>(null);
  /** Kommentare der Hauptlinie als eigene Zeile unter dem Zug statt nur als Symbol (Analyseraum). */
  readonly inlineComments = input(false);

  /** Kommentar ohne Brett-Befehle (`[%cal …]`, `[%csl …]` aus einem gespeicherten Analyseraum, 1.084.0). */
  shown(comment: string | undefined): string {
    return (comment ?? '').replace(/\[%[^\]]*\]/g, '').trim();
  }

  markersAt(node: AnalysisNode | null | undefined): MoveTreeMarker[] {
    return (node && this.markers()?.get(node)) || [];
  }

  /** Kommentare zu den Zügen einer Zeile (Hauptlinie), mit Zugnummer davor. */
  rowComments(r: MoveRow): { label: string; text: string }[] {
    const out: { label: string; text: string }[] = [];
    for (const [c, white] of [[r.white, true], [r.black, false]] as const) {
      const text = c && c !== 'gap' ? this.shown(c.comment) : '';
      if (c && c !== 'gap' && text) out.push({ label: numberedMove(r.number, white, c.san), text });
    }
    return out;
  }

  @Output() readonly markerClick = new EventEmitter<string>();
  @Output() readonly select = new EventEmitter<AnalysisNode>();
  @Output() readonly action = new EventEmitter<{ kind: MoveTreeAction; node: AnalysisNode }>();

  @ViewChild('trigger') private trigger?: MatMenuTrigger;
  @ViewChild('list') private list?: ElementRef<HTMLElement>;

  items: MoveTableItem[] = [];
  readonly menuNode = signal<AnalysisNode | null>(null);
  readonly menuAt = signal({ x: 0, y: 0 });

  private pressTimer: ReturnType<typeof setTimeout> | null = null;
  private pressStart: { x: number; y: number } | null = null;
  private suppressClickUntil = 0;
  private menuOpenedAt = 0;
  private scrolledTo: AnalysisNode | null = null;

  ngOnChanges(changes: SimpleChanges): void {
    // Nur der aktuelle Zug gewechselt: die Tabelle bleibt, es wandert nur die Markierung.
    if (changes['root'] || changes['version']) this.items = this.root ? buildMoveTable(this.root) : [];
    if (changes['root'] || changes['version'] || changes['clockTimes']) this.times = clockTimesByNode(this.root, this.clockTimes());
  }

  /** Den aktuellen Zug in der Liste sichtbar halten — nur die Liste scrollt, nie die Seite. */
  ngAfterViewChecked(): void {
    if (this.scrolledTo === this.current) return;
    this.scrolledTo = this.current;
    const list = this.list?.nativeElement;
    const active = list?.querySelector<HTMLElement>('.active');
    if (!list || !active) return;
    const top = active.offsetTop - list.offsetTop;
    const bottom = top + active.offsetHeight;
    if (top < list.scrollTop) list.scrollTop = top - 4;
    else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight + 4;
  }

  ngOnDestroy(): void { this.clearPress(); }

  asRow(item: MoveTableItem): MoveRow { return item as MoveRow; }
  asBlock(item: MoveTableItem): VariationBlock { return item as VariationBlock; }
  onMainline(node: AnalysisNode): boolean { return isMainline(node); }

  /** Der Zug, der per Tab erreichbar ist: der aktuelle — in der Ausgangsstellung der erste Zug. */
  focusNode(): AnalysisNode | null {
    return this.current && this.current !== this.root ? this.current : this.root?.children[0] ?? null;
  }

  /** Tastatur am Zug (F2-012): Enter/Leertaste = wählen, Kontextmenü-Taste oder Umschalt+F10 = Aktionen. */
  onKey(e: KeyboardEvent, node: AnalysisNode): void {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      this.select.emit(node);
    } else if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
      e.preventDefault();
      const r = (e.target as HTMLElement | null)?.getBoundingClientRect?.();
      this.openMenu(node, r ? r.left : 0, r ? r.bottom : 0);
    }
  }

  pick(node: AnalysisNode): void {
    if (Date.now() < this.suppressClickUntil) return;   // der Finger hob sich nach einem langen Druck
    this.select.emit(node);
  }

  act(kind: MoveTreeAction, node: AnalysisNode): void { this.action.emit({ kind, node }); }

  /** Rechtsklick — und am Android-Handy auch der lange Druck, dort schickt der Browser selbst ein `contextmenu`. */
  onContextMenu(e: MouseEvent, node: AnalysisNode): void {
    e.preventDefault();
    this.clearPress();
    if (Date.now() - this.menuOpenedAt < 800) return;   // der eigene lange Druck war schneller
    this.openMenu(node, e.clientX, e.clientY);
  }

  onPointerDown(e: PointerEvent, node: AnalysisNode): void {
    if (e.pointerType !== 'touch') return;
    this.clearPress();
    const x = e.clientX, y = e.clientY;
    this.pressStart = { x, y };
    this.pressTimer = setTimeout(() => {
      this.pressTimer = null;
      this.pressStart = null;
      this.suppressClickUntil = Date.now() + 800;
      this.openMenu(node, x, y);
    }, LONG_PRESS_MS);
  }

  onPointerMove(e: PointerEvent): void {
    const s = this.pressStart;
    if (s && Math.hypot(e.clientX - s.x, e.clientY - s.y) > LONG_PRESS_SLOP_PX) this.clearPress();
  }

  clearPress(): void {
    if (this.pressTimer) clearTimeout(this.pressTimer);
    this.pressTimer = null;
    this.pressStart = null;
  }

  private openMenu(node: AnalysisNode, x: number, y: number): void {
    this.menuOpenedAt = Date.now();
    this.menuNode.set(node);
    this.menuAt.set({ x, y });
    this.cdr.detectChanges();   // der Anker muss stehen, bevor das Menü an ihm ausgerichtet wird
    if (this.trigger?.menuOpen) this.trigger.updatePosition();
    else this.trigger?.openMenu();
  }
}
