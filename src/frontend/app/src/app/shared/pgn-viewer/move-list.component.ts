import {
  Component, Input, Output, EventEmitter, OnChanges,
  SimpleChanges, ElementRef, ViewChild, ChangeDetectionStrategy, input, inject, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Move } from 'chess.js';
import { TranslateService } from '@ngx-translate/core';
import { SanPipe } from '../chess/san.pipe';
import { localizeSan } from '../chess/keyboard-move.util';
import { figurineNotation, spokenNotation } from '../chess/san-notation';
import { contrastText } from '../contrast-text.util';
import { shortClock } from './clock.util';
import { MoveTime, moveTimeTitle, moveTimes, pliesFrom, spentText } from './move-time.util';
import { PgnVariationItem, PgnVariationMap, PgnVariationMove } from './pgn-variations';

/** Ein Stück Kommentartext; mit `move` ein anklickbarer Zug, dessen Stellung `fen` ist (`arrows` = seine `[%cal]`-Pfeile). */
export interface MoveListCommentSegment {
  text?: string; move?: string; fen?: string; from?: string; to?: string;
  arrows?: { from: string; to: string; brush?: string }[];
}

/** Ein Zeichen hinter einem Zug der Liste: Symbol, Farbe des Schilds, Klartext für den Tooltip. */
export interface MoveListMark {
  symbol: string;
  color: string;
  label?: string;
}

@Component({
  changeDetection: ChangeDetectionStrategy.Default,
  selector: 'app-move-list',
  standalone: true,
  // UI-Sweep 2026-10-11 (r2-rg-notation): Züge in den Figurenbuchstaben der Oberflächensprache.
  imports: [CommonModule, SanPipe],
  template: `
    <ng-template #commentTpl let-idx>
      @for (seg of segmentsFor(idx); track $index) {
        @if (seg.move) {
          <button type="button" class="cmt-move" [attr.aria-label]="figurine() ? (seg.move | san:'spokenText') : null"
                  (click)="commentMoveClicked.emit(seg)">{{ seg.move | san:'text' }}</button>
        } @else {
          <span>{{ seg.text }}</span>
        }
      }
    </ng-template>
    <!-- Varianten als Baum (1.051.1): je Variante ein Absatz, Untervarianten eingerückt mit Linie links darunter, danach
         geht die Variante mit Zugnummer weiter; jeder Zug ist ein Knopf (Brett-Vorschau), Kommentare kursiv an ihrer Stelle. -->
    <ng-template #varTpl let-lines let-depth="depth">
      @for (line of lines; track $index) {
        <div class="var-line" [class.var-nested]="depth > 0" [class.var-deep]="depth > 4">
          @for (it of line; track $index) {
            @if (it.kind === 'move') {
              <button type="button" class="var-move" [class.active]="it === variationAt() || (it === activeVariationMove && variationPreviewActive())"
                      [attr.aria-label]="figurine() ? (it.label | san:'spokenText') : null"
                      (click)="onVariationMove(it)">{{ it.label | san:'text' }}</button>@if (it.mark; as m) {<span class="mark" [style.background]="m.color" [style.color]="markText(m.color)">{{ m.symbol }}</span>}@if (it.evalText) {<span class="var-eval">{{ it.evalText }}</span>}
            } @else if (it.kind === 'comment') {
              <span class="var-cmt">{{ it.text }}</span>
            } @else {
              <ng-container *ngTemplateOutlet="varTpl; context: { $implicit: it.lines, depth: depth + 1 }"></ng-container>
            }
          }
        </div>
      }
    </ng-template>
    <ng-template #markTpl let-i>
      @if (marks()?.[i]; as m) {
        <span class="mark" [style.background]="m.color" [style.color]="markText(m.color)" [attr.title]="m.label ?? null">{{ m.symbol }}</span>
      }
    </ng-template>
    <ng-template #clkTpl let-i>
      @if (times[i]; as t) {
        <!-- Zeit für den Zug (1.078.0, vorher die Restzeit): aus den [%clk] der Partie, notierte Minuten geglättet
             (move-time.util); der Tooltip nennt dazu die Restzeit. Vorleser hören „Zeit für den Zug 0:45". -->
        <span class="clk" [attr.title]="clockTitle(t)" [attr.aria-label]="clockLabel(t)">{{ clockText(t) }}</span>
      }
    </ng-template>
    <!-- F8-018: Liste mit EINER Tab-Station (roving tabindex) — Pfeiltasten wandern von Zug zu Zug, Enter/Leertaste wählt. -->
    <div class="move-list" [class.rh-scroll-hint-y]="scrollHint()" #moveListEl role="listbox" [attr.aria-label]="label()" (keydown)="onKeydown($event)">
      @if (comments[-1]) {
        <div class="comment-row comment-intro" role="none">
          <ng-container *ngTemplateOutlet="commentTpl; context: { $implicit: -1 }"></ng-container>
        </div>
      }
      @if (variations()?.[-1]; as vs) {
        <div class="var-block" role="none">
          <ng-container *ngTemplateOutlet="varTpl; context: { $implicit: vs, depth: 0 }"></ng-container>
        </div>
      }
      @for (pair of movePairs; track $index) {
        <div class="move-row" role="none" [class.row-active]="isRowActive(pair)">
          <span class="move-number" role="none">{{ pair.number }}.</span>
          @if (pair.white !== undefined) {
            <button type="button" class="move" role="option" [class.active]="pair.whiteIndex === currentMoveIndex" [class.fork]="onVariation()"
                    [attr.data-index]="pair.whiteIndex" [attr.tabindex]="pair.whiteIndex === tabStop() ? 0 : -1"
                    [attr.aria-selected]="pair.whiteIndex === currentMoveIndex"
                    [attr.aria-current]="pair.whiteIndex === currentMoveIndex ? 'true' : null"
                    [attr.aria-label]="figurine() ? spokenMove(pair.white!, pair.whiteIndex) : null"
                    (click)="onMoveClick(pair.whiteIndex, $event)">{{ pair.white | san }}@if (notes()?.[pair.whiteIndex]; as n) {<span class="note">{{ n }}</span>}<ng-container *ngTemplateOutlet="markTpl; context: { $implicit: pair.whiteIndex }"></ng-container><ng-container *ngTemplateOutlet="clkTpl; context: { $implicit: pair.whiteIndex }"></ng-container></button>
          } @else {
            <span class="move-empty" role="none"></span>
          }
          @if (pair.black) {
            <button type="button" class="move" role="option" [class.active]="pair.blackIndex === currentMoveIndex" [class.fork]="onVariation()"
                    [attr.data-index]="pair.blackIndex" [attr.tabindex]="pair.blackIndex === tabStop() ? 0 : -1"
                    [attr.aria-selected]="pair.blackIndex === currentMoveIndex"
                    [attr.aria-current]="pair.blackIndex === currentMoveIndex ? 'true' : null"
                    [attr.aria-label]="figurine() ? spokenMove(pair.black!, pair.blackIndex!) : null"
                    (click)="onMoveClick(pair.blackIndex!, $event)">{{ pair.black | san }}@if (notes()?.[pair.blackIndex!]; as n) {<span class="note">{{ n }}</span>}<ng-container *ngTemplateOutlet="markTpl; context: { $implicit: pair.blackIndex }"></ng-container><ng-container *ngTemplateOutlet="clkTpl; context: { $implicit: pair.blackIndex }"></ng-container></button>
          } @else {
            <span class="move-empty" role="none"></span>
          }
        </div>
        @let ci = commentIndex(pair);
        @if (ci !== null) {
          @if (comments[ci]) {
            <div class="comment-row" role="none">
              <ng-container *ngTemplateOutlet="commentTpl; context: { $implicit: ci }"></ng-container>
            </div>
          }
          @if (variations()?.[ci]; as vs) {
            <div class="var-block" role="none">
              <ng-container *ngTemplateOutlet="varTpl; context: { $implicit: vs, depth: 0 }"></ng-container>
            </div>
          }
        }
      }
    </div>
  `,
  styles: [`
    /* Zugliste wie ein Partieformular: Nummern-Spalte links abgesetzt, Züge in der Textschrift mit Tabellenziffern
       (die Monospace-Schrift war nirgends geladen und fiel auf die Systemschrift zurück), kompakte Zeilen. */
    .move-list {
      font-size: 14px;
      font-variant-numeric: tabular-nums;
      overflow-y: auto;
      height: 100%;
      padding: 0;
    }
    .move-row {
      display: grid;
      grid-template-columns: 40px 1fr 1fr;
      align-items: stretch;
      border-bottom: 1px solid color-mix(in srgb, currentColor 6%, transparent);
    }
    .move-row.row-active .move-number {
      color: inherit;
      background: color-mix(in srgb, currentColor 10%, transparent);
    }
    .move-number {
      display: flex; align-items: center; justify-content: center;
      color: var(--mat-sys-on-surface-variant);
      background: color-mix(in srgb, currentColor 4%, transparent);
      font-size: 12px;
      user-select: none;
    }
    .move {
      /* Ein <button> (F8-018: per Tastatur erreichbar, aktiver Zug mit aria-current), sieht aber aus wie der
         frühere <span>: Knopf-Vorgaben zurücksetzen, font VOR line-height (die Kurzform setzt sie mit). */
      font: inherit; color: inherit; background: none; border: 0; margin: 0;
      display: block; width: 100%; box-sizing: border-box; text-align: left;
      cursor: pointer;
      padding: 4px 12px;
      font-weight: 500;
      line-height: 1.5;
    }
    .move:hover { background: color-mix(in srgb, currentColor 10%, transparent); }
    /* Sichtbarer Fokus (F8-018) in der Schriftfarbe — auf dem farbigen aktiven Zug also hell. */
    .move:focus-visible { outline: 2px solid currentColor; outline-offset: -3px; }
    .move.active { background: var(--rh-accent); color: var(--mat-sys-on-primary, #fff); --rh-ink: var(--mat-sys-on-primary, #fff); }
    /* Steht eine Variante auf dem Brett, ist ihr Zug der kräftige; der Partiezug davor bleibt nur blass markiert. */
    .move.active.fork { background: color-mix(in srgb, var(--rh-accent) 22%, transparent); color: inherit; --rh-ink: var(--mat-sys-on-surface); }
    .move-empty { display: block; }
    /* Zug-Klasse aus der Engine-Auswertung (0.836.0): kleines farbiges Schild hinter dem Zug, die Schrift schwarz oder
       weiß je nach Schildfarbe (markText) — lesbar auf hellem, dunklem und dem farbigen aktiven Grund. */
    .note { margin-left: 1px; font-weight: 700; }
    .mark {
      display: inline-block; margin-left: 6px; padding: 0 5px; border-radius: 8px;
      font-size: 11px; font-weight: 700; line-height: 16px; vertical-align: 1px;
    }
    /* Zeit für den Zug (1.015.0 Restzeit, seit 1.078.0 verbrauchte Zeit): rechts im Zug, klein, in der Schriftfarbe abgeschwächt (auf dem aktiven Zug hell). */
    .clk {
      float: right; margin-left: 6px; font-size: 11px; font-weight: 400; line-height: 21px;
      color: color-mix(in srgb, var(--rh-ink) 62%, transparent);
    }
    .comment-intro { padding: 6px; }
    .cmt-move {
      font: inherit; font-style: normal; font-weight: 600; cursor: pointer;
      color: var(--mat-sys-primary, #1565c0);
      background: color-mix(in srgb, currentColor 10%, transparent);
      border: 1px solid color-mix(in srgb, currentColor 35%, transparent);
      border-radius: 4px; padding: 0 4px; margin: 0 1px; white-space: nowrap;
    }
    .cmt-move:hover { background: color-mix(in srgb, currentColor 22%, transparent); }
    /* Varianten (1.051.1): kleiner und gedämpft unter dem Zug, Züge als Textknöpfe in Textfarbe (aufrecht, 500),
       Kommentare kursiv in on-surface-variant; Untervarianten eingerückt mit Linie links, ab Ebene 5 ohne weitere
       Einrückung (Handy-Breite). Lange Varianten brechen um, nie waagrechter Scroll. */
    .var-block {
      padding: 4px 10px 6px 50px;
      border-bottom: 1px solid color-mix(in srgb, currentColor 6%, transparent);
      font-size: 13px; line-height: 1.6;
      overflow-wrap: anywhere;
    }
    .var-line + .var-line { margin-top: 2px; }
    .var-nested {
      margin: 2px 0 2px 4px; padding-left: 10px;
      border-left: 2px solid color-mix(in srgb, currentColor 18%, transparent);
    }
    .var-nested .var-nested:not(.var-deep) { margin-left: 6px; }
    .var-move {
      font: inherit; font-weight: 500; color: inherit; background: none; border: 0; cursor: pointer;
      padding: 0 3px; margin: 0 1px; border-radius: 3px; white-space: nowrap;
      text-decoration: underline dotted color-mix(in srgb, currentColor 40%, transparent); text-underline-offset: 3px;
    }
    .var-move:hover { background: color-mix(in srgb, var(--rh-accent) 16%, transparent); }
    .var-move:focus-visible { outline: 2px solid currentColor; outline-offset: 0; }
    .var-move.active { background: var(--rh-accent); color: var(--mat-sys-on-primary); text-decoration: none; }
    .var-eval { margin: 0 3px; font-size: 11px; font-variant-numeric: tabular-nums; color: color-mix(in srgb, var(--rh-ink) 62%, transparent); }
    .var-cmt {
      font-style: italic; margin: 0 4px;
      color: var(--mat-sys-on-surface-variant, color-mix(in srgb, var(--rh-ink) 70%, transparent));
    }
    .comment-row {
      padding: 4px 10px 6px 50px;
      border-bottom: 1px solid color-mix(in srgb, currentColor 6%, transparent);
      color: color-mix(in srgb, var(--rh-ink) 60%, transparent);
      font-style: italic;
      font-size: 12px;
      font-family: 'Roboto', sans-serif;
      line-height: 1.5;
    }
  `]
})
export class MoveListComponent implements OnChanges {
  @Input() moves: Move[] = [];
  @Input() currentMoveIndex = -1;
  @Input() comments: { [moveIndex: number]: string } = {};
  /** Optional: Kommentare in Stücken mit anklickbaren Zügen (Schlüssel wie `comments`). Ohne → reiner Text. */
  @Input() commentSegments: { [moveIndex: number]: MoveListCommentSegment[] } | null = null;
  /** Optional (0.836.0): Zeichen der Engine-Auswertung je Zug („??", „!" …), Schlüssel = Zugindex. */
  readonly marks = input<Readonly<Record<number, MoveListMark>> | null>(null);
  /** Optional (1.015.0): Restzeit auf der Uhr nach dem Zug in Sekunden (`[%clk]`), Schlüssel = Zugindex. Gezeigt wird
   *  seit 1.078.0 die daraus berechnete Zeit FÜR den Zug ({@link moveTimes}), die Restzeit steht im Tooltip. */
  readonly clocks = input<Readonly<Record<number, number>> | null>(null);
  /** PGN-Kopf `TimeControl` (`180+2`, `5400+30` …); fehlt er, gilt klassisch 90 min + 30 s, +30 min nach Zug 40. */
  readonly timeControl = input<string | null | undefined>(null);
  /** Zeit für den Zug je Zugindex (aus {@link clocks}, {@link timeControl}, {@link moves}). */
  times: (MoveTime | null)[] = [];
  /** Optional (1.051.1): Varianten als Baum je Hauptzug-Index (Alternativen zum Halbzug, -1 = vor dem ersten Zug),
   *  aus `parseGameVariations`. Ein Zug darin meldet sich über `commentMoveClicked`. */
  readonly variations = input<PgnVariationMap | null>(null);
  /** Der zuletzt angeklickte Variantenzug — markiert, solange der Aufrufer seine Vorschau zeigt
   *  ({@link variationPreviewActive}); ein Zugwechsel in der Hauptlinie vergisst ihn. */
  activeVariationMove: PgnVariationItem | null = null;
  readonly variationPreviewActive = input(true);
  /** Optional: Variantenzug, den das Brett gerade zeigt — markiert auch beim Weiterblättern (statt des zuletzt angeklickten). */
  readonly variationAt = input<PgnVariationItem | null>(null);
  readonly onVariation = computed(() => !!this.variationAt() || this.variationPreviewActive());
  /** Optional: eigenes Zug-Symbol und Bewertung am Zug („!", „?! ±"), Schlüssel = Zugindex. */
  readonly notes = input<Readonly<Record<number, string>> | null>(null);
  /** Weiterscroll-Schatten, wenn die Liste selbst der Rollkasten neben dem Brett ist (DESIGN 5.3). */
  readonly scrollHint = input(false);
  @Output() moveClicked = new EventEmitter<number>();
  /** Ein Zug aus {@link variations} wurde gewählt. */
  @Output() variationClicked = new EventEmitter<PgnVariationMove>();
  /** Ein anklickbarer Zug in einem Kommentar wurde gewählt (Vorschau seiner Stellung). */
  @Output() commentMoveClicked = new EventEmitter<MoveListCommentSegment>();

  @ViewChild('moveListEl') moveListEl!: ElementRef<HTMLElement>;

  private readonly translate = inject(TranslateService, { optional: true });
  /** Hohe Liste, die unten aus dem Bildschirm ragt: den aktiven Zug im sichtbaren Teil halten. */
  @Input() onScreen = false;

  /** Name der Liste für Vorleser. */
  label(): string | null { return this.translate?.instant('moveList.label') ?? null; }

  /** Zug, auf den die Pfeiltasten zuletzt gewandert sind — `null` = die Tab-Station folgt dem aktiven Zug. */
  private focusIndex: number | null = null;

  /** Die EINE Tab-Station der Liste (roving tabindex, F8-018): der zuletzt angesteuerte, sonst der aktive, sonst der erste Zug. */
  tabStop(): number {
    const last = this.moves.length - 1;
    if (this.focusIndex !== null && this.focusIndex <= last) return this.focusIndex;
    return this.currentMoveIndex >= 0 && this.currentMoveIndex <= last ? this.currentMoveIndex : 0;
  }

  /** Pfeiltasten (←/↑ zurück, →/↓ vor), Pos1/Ende wandern zwischen den Zügen; Enter/Leertaste wählt (Knopf-Klick).
   *  Die Taste geht nicht weiter — sonst blätterte die Seite (globale ←/→) das Brett zusätzlich. */
  onKeydown(event: KeyboardEvent): void {
    const target = event.target as HTMLElement | null;
    const raw = target?.getAttribute?.('data-index');
    if (raw === null || raw === undefined || !this.moves.length) return;
    const from = Number(raw);
    const last = this.moves.length - 1;
    let to: number;
    switch (event.key) {
      case 'ArrowRight': case 'ArrowDown': to = Math.min(from + 1, last); break;
      case 'ArrowLeft': case 'ArrowUp': to = Math.max(from - 1, 0); break;
      case 'Home': to = 0; break;
      case 'End': to = last; break;
      default: return;
    }
    event.preventDefault();
    event.stopPropagation();
    this.focusIndex = to;
    const next = this.moveListEl?.nativeElement.querySelector<HTMLElement>(`.move[data-index="${to}"]`);
    if (next) {
      next.focus({ preventScroll: true });
      scrollIntoContainer(next);
    }
  }

  movePairs: { number: number; white?: string; whiteIndex: number; black?: string; blackIndex?: number }[] = [];

  readonly figurine = figurineNotation;
  /** `aria-label` eines Zugknopfs bei Figurensymbolen: Zug in Buchstaben, dazu alles, was der Knopf sonst zeigt. */
  spokenMove(san: string, index: number): string {
    const move = localizeSan(san, this.translate?.currentLang(), spokenNotation()) + (this.notes()?.[index] ?? '') + (this.marks()?.[index]?.symbol ?? '');
    const time = this.times[index];
    return time ? `${move} ${this.clockLabel(time) ?? ''}` : move;
  }

  clockText(t: MoveTime): string { return spentText(t.spent); }
  clockLabel(t: MoveTime): string | null {
    return this.translate?.instant('moveList.clock', { time: spentText(t.spent) }) ?? null;
  }
  /** Tooltip: Zeit für den Zug, geschätzt oder gemessen, dazu die Restzeit (sofern notiert). */
  clockTitle(t: MoveTime): string | null {
    const { key, params } = moveTimeTitle(t, shortClock);
    return this.translate?.instant(key, params) ?? null;
  }

  /** Schrift fürs Zeichen-Schild: Schwarz oder Weiß, was auf `color` (#rrggbb) mehr Kontrast hat (Gelb → Schwarz). */
  markText(color: string): string { return contrastText(color); }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['moves'] || changes['comments'] || changes['variations']) {
      this.buildPairs();
    }
    if (changes['moves'] || changes['clocks'] || changes['timeControl']) {
      const clocks = this.clocks();
      this.times = clocks && this.moves.length
        ? moveTimes(pliesFrom(this.moves[0]?.before, this.moves.length), clocks, this.timeControl()) : [];
    }
    if (changes['currentMoveIndex']) {
      this.activeVariationMove = null;
      this.focusIndex = null;   // die Tab-Station folgt wieder dem aktiven Zug
      // Erster Aufbau: springen. Ein weicher Lauf geht verloren, wenn gleichzeitig das Vollbild aufgeht.
      const first = changes['currentMoveIndex'].firstChange || (!!changes['moves'] && !changes['moves'].previousValue?.length);
      this.scrollToActive(first ? 'instant' : 'smooth');
    }
  }

  isRowActive(pair: { whiteIndex: number; blackIndex?: number }): boolean {
    if (this.currentMoveIndex < 0) return false;   // Grundstellung: Zeilen ohne weißen Zug tragen ebenfalls -1
    return pair.whiteIndex === this.currentMoveIndex || pair.blackIndex === this.currentMoveIndex;
  }

  /** Index des Kommentars, der unter dieser Zeile steht (Weiß vor Schwarz); `null` = keiner. Eine Zeile
   *  trägt höchstens EINEN Kommentar — hat Weiß einen, steht Schwarz in einer eigenen Zeile darunter. */
  commentIndex(pair: { whiteIndex: number; blackIndex?: number; white?: string }): number | null {
    if (pair.white !== undefined && this.hasAnnotation(pair.whiteIndex)) return pair.whiteIndex;
    if (pair.blackIndex !== undefined && this.hasAnnotation(pair.blackIndex)) return pair.blackIndex;
    return null;
  }

  /** Steht unter diesem Halbzug etwas — Kommentar oder Varianten? */
  private hasAnnotation(index: number): boolean {
    return !!this.comments[index] || !!this.variations()?.[index]?.length;
  }

  /** Klick auf einen Zug einer Variante: Stellung + Pfeile wie bei einem Kommentar-Zug melden. */
  onVariationMove(m: PgnVariationMove): void {
    this.activeVariationMove = m;
    this.variationClicked.emit(m);
    this.commentMoveClicked.emit({
      move: m.san, fen: m.fen, from: m.from, to: m.to,
      arrows: (m.shapes ?? []).filter(s => s.dest).map(s => ({ from: s.orig, to: s.dest!, brush: s.brush })),
    });
  }

  segmentsFor(index: number): MoveListCommentSegment[] {
    return this.commentSegments?.[index] ?? [{ text: this.comments[index] }];
  }

  /** Klick auf einen Zug. Ein ZEIGER-Klick (Maus/Touch, `detail > 0`) lässt den Fokus nicht auf dem Knopf liegen —
   *  sonst machte die nächste Pfeiltaste dort einen Fokusring sichtbar, der stehen bleibt, während die Markierung
   *  weiterwandert, und Leertaste/Enter lösten den alten Zug erneut aus (das Brett spränge zurück). So bleibt die
   *  Maus beim Verhalten des früheren <span>. Enter/Leertaste (`detail` 0) behalten den Fokus; er folgt dann dem
   *  aktiven Zug (scrollToActive). Codereview F8-018, Nacharbeit. */
  onMoveClick(index: number, event: MouseEvent): void {
    if (event.detail > 0) (event.currentTarget as HTMLElement | null)?.blur();
    this.moveClicked.emit(index);
  }

  private buildPairs(): void {
    this.movePairs = [];
    let i = 0;
    while (i < this.moves.length) {
      const m = this.moves[i];
      const num = this.fullMoveNumber(m, i);
      if (m.color === 'b') {
        this.movePairs.push({ number: num, white: undefined, whiteIndex: -1, black: m.san, blackIndex: i });
        i += 1;
      } else {
        const black = this.moves[i + 1];
        // Kommentar/Varianten hinter dem weißen Zug → Schwarz bekommt eine eigene Zeile, sonst ginge einer verloren.
        const hasBlack = !!black && black.color === 'b' && !this.hasAnnotation(i);
        this.movePairs.push({
          number: num,
          white: m.san,
          whiteIndex: i,
          black: hasBlack ? black!.san : undefined,
          blackIndex: hasBlack ? i + 1 : undefined,
        });
        i += hasBlack ? 2 : 1;
      }
    }
  }

  private fullMoveNumber(m: Move, fallbackIndex: number): number {
    const before = (m as unknown as { before?: string }).before;
    const n = before ? parseInt(before.split(' ')[5], 10) : NaN;
    return Number.isFinite(n) ? n : Math.floor(fallbackIndex / 2) + 1;
  }

  private scrollToActive(behavior: ScrollBehavior): void {
    setTimeout(() => {
      const el = this.moveListEl?.nativeElement;
      if (!el) return;
      const active = el.querySelector('.move.active') as HTMLElement | null;
      if (!active) return;
      // Steht eine Variante auf dem Brett, zählt ihr Zug: der Partiezug davor kann weit darüber stehen.
      scrollIntoContainer(el.querySelector<HTMLElement>('.var-move.active') ?? active, behavior, this.onScreen);
      // Liegt der Fokus auf einem Zug DIESER Liste, folgt er dem aktiven Zug (F8-018, Nacharbeit) — sonst bliebe der
      // Fokusring beim zuerst angesprungenen Zug stehen, während → die Markierung weiterschiebt, und Enter/Leertaste
      // sprängen dorthin zurück. Fokus anderswo (Eingabefeld, Knopf außerhalb) bleibt unberührt; das Brett bewegt
      // sich nicht (preventScroll).
      const focused = document.activeElement;
      if (focused !== active && focused instanceof HTMLElement && focused.classList.contains('move') && el.contains(focused)) {
        active.focus({ preventScroll: true });
      }
    });
  }
}

/**
 * Bringt `el` in den sichtbaren Bereich seines NÄCHSTEN scrollbaren Vorfahren — und nur dort.
 *
 * Vorher stand hier `scrollIntoView({ block: 'nearest' })`, und das scrollt JEDEN scrollbaren
 * Vorfahren mit, das Dokument eingeschlossen. Am Handy steht die Zugliste unter dem Brett, der
 * aktive Zug liegt beim Blättern oft unterhalb des Bildschirmrands — also schob jeder Zug die ganze
 * Seite und damit das Brett nach oben (gemeldet 2026-09-23). Gibt es keinen scrollbaren Vorfahren
 * außer der Seite, passiert NICHTS: das Brett darf sich beim Navigieren nie bewegen.
 */
export function scrollIntoContainer(el: HTMLElement, behavior: ScrollBehavior = 'smooth', onScreen = false): void {
  const container = scrollParentOf(el);
  if (!container) return;
  const c = container.getBoundingClientRect();
  const a = el.getBoundingClientRect();
  // Reicht der Kasten unter den Bildschirmrand, zählt auf Wunsch nur sein sichtbarer Teil — sofern der etwas zeigt.
  const end = onScreen && window.innerHeight - c.top > 120 ? Math.min(c.bottom, window.innerHeight) : c.bottom;
  const bottom = end - (parseFloat(getComputedStyle(container).scrollPaddingBottom) || 0);   // klebende Fußzeile
  const delta = a.top < c.top ? a.top - c.top : a.bottom > bottom ? a.bottom - bottom : 0;
  if (delta !== 0) container.scrollTo({ top: container.scrollTop + delta, behavior });
}

/** Der nächste Vorfahre, der wirklich scrollt (overflow auto/scroll UND Überhang) — nie `html`/`body`. */
export function scrollParentOf(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
    const overflowY = getComputedStyle(p).overflowY;
    if ((overflowY === 'auto' || overflowY === 'scroll') && p.scrollHeight > p.clientHeight) return p;
  }
  return null;
}
