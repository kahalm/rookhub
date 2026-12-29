import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, Injector, TemplateRef, afterNextRender, computed, effect, inject, input, linkedSignal } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import { SanPipe } from '../chess/san.pipe';
import { scrollIntoContainer, scrollParentOf } from '../pgn-viewer/move-list.component';
import { CommentTextComponent } from './comment-text.component';
import { ReadingCursor } from './reading-cursor';
import { CommentSplitter, ReadingLine, firstComment, lineStart, moveLabel } from './reading.util';

/** Eine Zeile der Notation; `text` und `lines` stehen darunter. */
interface Row { number: number; white: number | null; black: number | null; text: string; lines: readonly number[] }
type Piece = { kind: 'move'; index: number; number: boolean } | { kind: 'text'; text: string; index: number } | { kind: 'lines'; ids: readonly number[] };

/**
 * Die Notation. `single`: nur die Linie, in der man steht (Handy). Sonst die Hauptlinie, Varianten zugeklappt unter ihrem Zug.
 * `inText`: Kommentare an ihrer Stelle; sonst nur ein Punkt am Zug.
 * `flow`: ein Lesetext, Züge laufen in der Zeile und Kommentare stehen als Absatz darunter.
 */
@Component({
  selector: 'app-reading-moves',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '[class.flow]': 'flow()' },
  imports: [NgTemplateOutlet, MatIconModule, TranslatePipe, SanPipe, CommentTextComponent],
  template: `
    <ng-template #mv let-id="id" let-i="i" let-number="number">
      @let m = cursor().lines()[id].moves[i];
      @let here = id === cursor().lineId() && i === cursor().index();
      <button type="button" class="m" [class.active]="here" [class.old]="id === 0 && known()?.[i]" [class.branch]="id === 0 && i === firstNew()" [attr.aria-current]="here ? 'true' : null" (click)="cursor().goTo(id, i)">
        {{ (number === null ? m.san : label(m, number)) | san:'text' }}
        @if (m.comment && !comments()) { <i class="dot" role="img" [attr.aria-label]="'reading.hasComment' | translate"></i> }
        @if (single() && m.alternatives.length) { <span class="fork"><mat-icon aria-hidden="true">call_split</mat-icon>{{ m.alternatives.length }}</span> }
      </button>
    </ng-template>

    <ng-template #block let-id="id">
      @let line = cursor().lines()[id];
      @let open = isOpen(id);
      <div class="variation" [class.here]="id === cursor().lineId()">
        <button type="button" class="head" [attr.aria-expanded]="open" (click)="toggle(id)">
          <mat-icon aria-hidden="true">{{ open ? 'expand_more' : 'chevron_right' }}</mat-icon>
          <span><b>{{ (open ? label(line.moves[0]) : start(line)) | san:'text' }}</b>
            @if (open && instead(line); as other) { {{ 'reading.instead' | translate:{ move: (other | san:'text') } }} }
            @else if (!open && preview(line)) { – {{ preview(line) }} }</span>
        </button>
        @if (open) {
          <div class="flow">
            @for (p of pieces(line); track $index) {
              @switch (p.kind) {
                @case ('move') { <ng-container *ngTemplateOutlet="mv; context: { id, i: p.index, number: p.number }" /> }
                @case ('text') { <span class="inline"><app-comment-text [cursor]="cursor()" [split]="split()" [text]="p.text" [line]="id" [index]="p.index" /></span> }
                @case ('lines') { @for (sub of p.ids; track sub) { <ng-container *ngTemplateOutlet="block; context: { id: sub }" /> } }
              }
            }
          </div>
        }
      </div>
    </ng-template>

    @if (flow()) {
      @for (b of paragraphs(); track $index) {
        @if (b.moves.length) { <div class="line">@for (p of b.moves; track p.index) { <ng-container *ngTemplateOutlet="mv; context: { id: shownId(), i: p.index, number: p.number }" /> }
          @if (note() && notes()?.has(b.last)) { <ng-container *ngTemplateOutlet="note()!; context: { $implicit: notes()!.get(b.last) }" /> }</div> }
        @if (b.text) { <p class="comment" [class.old]="b.index >= 0 && known()?.[b.index]"><app-comment-text [cursor]="cursor()" [split]="split()" [text]="b.text" [line]="shownId()" [index]="b.index" /></p> }
        @for (id of b.lines; track id) { <ng-container *ngTemplateOutlet="block; context: { id }" /> }
      }
    } @else {
    @if (inText() && shown().intro) { <p class="comment"><app-comment-text [cursor]="cursor()" [split]="split()" [text]="shown().intro" [line]="shownId()" [index]="-1" /></p> }
    @for (id of shown().loose; track id) { <ng-container *ngTemplateOutlet="block; context: { id }" /> }
    @for (r of rows(); track $index) {
      <div class="row">
        <span class="no">{{ r.number }}.</span>
        @if (r.white !== null) { <ng-container *ngTemplateOutlet="mv; context: { id: shownId(), i: r.white, number: null }" /> } @else { <span class="gap">…</span> }
        @if (r.black !== null) { <ng-container *ngTemplateOutlet="mv; context: { id: shownId(), i: r.black, number: null }" /> }
      </div>
      @if (r.text) { <p class="comment"><app-comment-text [cursor]="cursor()" [split]="split()" [text]="r.text" [line]="shownId()" [index]="(r.black ?? r.white)!" /></p> }
      @for (id of r.lines; track id) { <ng-container *ngTemplateOutlet="block; context: { id }" /> }
    }
    }
  `,
  styles: [`
    :host { display: block; overflow-wrap: anywhere; }
    .line { margin-left: -5px; }
    .line .m { min-height: 28px; padding: 1px 5px; }
    .line + .line { margin-top: 4px; }
    :host(.flow) .comment { margin-bottom: 8px; padding: 0; color: inherit; }
    :host(.flow) .comment.old { color: var(--mat-sys-on-surface-variant); }
    :host(.flow) .variation { margin-left: 0; }
    .row { display: grid; grid-template-columns: 40px 1fr 1fr; align-items: center; }
    .no, .gap { color: var(--mat-sys-on-surface-variant); font-variant-numeric: tabular-nums; }
    .gap { padding: 0 8px; }
    .m { position: relative; min-height: 34px; padding: 2px 8px; border: 0; border-radius: 4px; background: none; color: inherit; font: inherit;
      font-weight: 500; text-align: left; cursor: pointer; }
    .m:hover { background: color-mix(in srgb, currentColor 10%, transparent); }
    .m.active { background: var(--mat-sys-primary); color: var(--mat-sys-on-primary); }
    .m.old:not(.active) { opacity: 0.6; }
    .m.branch { font-weight: 700; text-decoration: underline 2px var(--rh-info); text-underline-offset: 4px; }
    .dot { display: inline-block; width: 6px; height: 6px; margin-left: 4px; border-radius: 50%; background: var(--mat-sys-primary); vertical-align: middle; }
    .m.active .dot { background: currentColor; }
    .fork { margin-left: 6px; font-size: 0.75rem; color: var(--mat-sys-on-surface-variant); }
    .m.active .fork { color: inherit; }
    .fork mat-icon { width: 14px; height: 14px; font-size: 14px; vertical-align: middle; }
    .comment { margin: 0; padding: 4px 8px 8px 48px; line-height: 1.5; color: var(--mat-sys-on-surface-variant); }
    .variation { margin: 0 0 4px 40px; border-left: 2px solid var(--mat-sys-outline-variant); }
    .variation .variation { margin-left: 8px; }
    .variation.here { border-color: var(--mat-sys-primary); background: color-mix(in srgb, var(--mat-sys-primary) 8%, transparent); }
    .head { display: flex; align-items: center; gap: 4px; width: 100%; min-height: 36px; padding: 4px 8px; border: 0; background: none;
      color: var(--mat-sys-on-surface-variant); font: inherit; text-align: left; cursor: pointer; }
    .head span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .head b { font-weight: 600; color: var(--mat-sys-on-surface); }
    .head mat-icon { flex: none; width: 20px; height: 20px; font-size: 20px; }
    .flow { padding: 0 8px 6px 12px; line-height: 1.7; }
    .flow .m { min-height: 0; padding: 3px 5px; }
    .inline { padding: 0 4px; color: var(--mat-sys-on-surface-variant); }
    button:focus-visible { outline: 2px solid var(--mat-sys-primary); outline-offset: -2px; }
    @media (pointer: coarse) { .m, .head { min-height: 44px; } .flow .m { min-height: 40px; min-width: 40px; } }
  `],
})
export class ReadingMovesComponent {
  readonly cursor = input.required<ReadingCursor>();
  readonly split = input<CommentSplitter>(text => [{ text }]);
  readonly inText = input(false);
  readonly single = input(false);
  readonly flow = input(false);
  /** Kommentare stehen im Text. */
  readonly comments = computed(() => this.flow() || this.inText());
  readonly known = input<readonly boolean[] | null>(null);
  /** Nur mit `flow`: Zusatz direkt hinter einem Zug der Hauptlinie (Index → Wert für die Vorlage). */
  readonly notes = input<ReadonlyMap<number, unknown> | null>(null);
  readonly note = input<TemplateRef<{ $implicit: unknown }> | null>(null);
  readonly firstNew = computed(() => this.known()?.indexOf(false) ?? -1);

  readonly label = moveLabel;
  readonly start = lineStart;
  readonly preview = firstComment;

  readonly shownId = computed(() => (this.single() ? this.cursor().lineId() : 0));
  readonly shown = computed(() => this.cursor().lines()[this.shownId()]);
  /** Fließtext: Züge am Stück, bis ein Kommentar oder eine Variante dazwischenkommt. */
  readonly paragraphs = computed(() => {
    const out: { moves: { index: number; number: boolean }[]; text: string; index: number; last: number; lines: readonly number[] }[] = [];
    const start = () => out[out.push({ moves: [], text: '', index: -1, last: -1, lines: [] }) - 1];
    const { intro, loose, moves } = this.shown();
    if (intro || loose.length) Object.assign(start(), { text: intro, lines: loose });
    let open: (typeof out)[number] | null = null;
    moves.forEach((m, index) => {
      open ??= start();
      open.moves.push({ index, number: !open.moves.length });
      open.last = index;
      if (!m.comment && !m.alternatives.length && !this.notes()?.has(index)) return;
      Object.assign(open, { text: m.comment, index, lines: m.alternatives });
      open = null;
    });
    return out;
  });
  readonly rows = computed(() => {
    const { moves } = this.shown();
    const inText = this.inText();
    const single = this.single();
    const rows: Row[] = [];
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      const breaks = (inText && !!m.comment) || (!single && m.alternatives.length > 0);
      const pair = m.white && !breaks && i + 1 < moves.length;
      const last = pair ? moves[i + 1] : m;
      rows.push({
        number: m.number, white: m.white ? i : null, black: m.white ? (pair ? i + 1 : null) : i,
        text: inText ? last.comment : '', lines: single ? [] : last.alternatives,
      });
      if (pair) i++;
    }
    return rows;
  });

  /** Aufgeklappte Varianten; eine neue Partie beginnt zugeklappt. */
  private readonly opened = linkedSignal<readonly ReadingLine[], ReadonlySet<number>>({ source: () => this.cursor().lines(), computation: () => new Set() });

  /** Wo man steht, ist immer offen. */
  isOpen(id: number): boolean { return this.opened().has(id) || this.cursor().trail().includes(id); }

  toggle(id: number): void {
    const open = this.isOpen(id);
    const next = new Set(this.opened());
    if (open) next.delete(id); else next.add(id);
    this.opened.set(next);
    const { parent, at } = this.cursor().lines()[id];
    if (open && this.cursor().trail().includes(id) && parent !== null) this.cursor().goTo(parent, at);
  }

  instead(line: ReadingLine): string {
    const other = line.parent === null ? undefined : this.cursor().lines()[line.parent].moves[line.at];
    return other ? moveLabel(other) : '';
  }

  pieces(line: ReadingLine): Piece[] {
    const out: Piece[] = [];
    if (this.comments() && line.intro) out.push({ kind: 'text', text: line.intro, index: -1 });
    let number = true;
    line.moves.forEach((m, index) => {
      out.push({ kind: 'move', index, number });
      number = false;
      if (this.comments() && m.comment) { out.push({ kind: 'text', text: m.comment, index }); number = true; }
      if (m.alternatives.length) { out.push({ kind: 'lines', ids: m.alternatives }); number = true; }
    });
    return out;
  }

  constructor() {
    const host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    const injector = inject(Injector), destroyRef = inject(DestroyRef);
    effect(() => {
      this.cursor().lineId();
      this.cursor().index();
      this.inText();
      this.cursor().lines();
      afterNextRender(() => {
        const active = host.querySelector<HTMLElement>('.m.active');
        if (active && this.flow()) showWithComment(active);
        else if (active) scrollIntoContainer(active);
      }, { injector });
    });
    // Wächst der Fuß darunter erst danach, deckte er den Zug sonst zu.
    afterNextRender(() => {
      if (!this.flow() || !host.parentElement) return;
      const resized = new ResizeObserver(() => { const active = host.querySelector<HTMLElement>('.m.active'); if (active) showWithComment(active); });
      resized.observe(host.parentElement);
      destroyRef.onDestroy(() => resized.disconnect());
    });
  }
}

/** Der Zug samt dem Absatz darunter soll zu sehen sein; passt beides nicht, zählt der Zug. */
function showWithComment(move: HTMLElement): void {
  const box = scrollParentOf(move);
  if (!box) return;
  const b = box.getBoundingClientRect(), m = move.getBoundingClientRect(), row = move.closest('.line'), next = row?.nextElementSibling;
  const last = row && [...row.querySelectorAll('.m')].at(-1) === move && next?.classList.contains('comment') ? next.getBoundingClientRect().bottom : m.bottom;
  const up = m.top - b.top - 8, down = Math.min(last - b.bottom + 8, up);
  if (up < 0 || down > 0) box.scrollTo({ top: box.scrollTop + (up < 0 ? up : down), behavior: 'smooth' });
}
