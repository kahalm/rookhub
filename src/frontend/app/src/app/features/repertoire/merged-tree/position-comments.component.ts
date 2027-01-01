import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, afterRenderEffect, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { Router } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';
import { catchError, of } from 'rxjs';
import { PositionComment, PositionCommentPlace, RepertoireScope, RepertoireService } from '../../../core/repertoire.service';
import { SanPipe } from '../../../shared/chess/san.pipe';
import { pgnHeaderText } from '../../../shared/pgn-viewer/pgn-header.util';
import { LatestRequest } from '../../../shared/latest-request.util';
import { LoadErrorComponent } from '../../../shared/load-error/load-error.component';
import { PENDING_POLL_MAX, PENDING_POLL_MS } from '../position-repertoires.component';
import { LineKeyResolver } from '../repertoire-line-link';
import { readCommentPlacesOn, writeCommentPlacesOn } from './merged-tree.util';
import { PositionNotesService } from './position-notes.service';

/** So viele Kommentare stehen ohne „Alle anzeigen“ da, so viele Fundstellen ohne „mehr“. */
export const COMMENTS_SHOWN = 3;
export const PLACES_SHOWN = 3;

/**
 * Kommentare der gewählten Repertoires zur Stellung des Gesamtbaums, mit Herkunft. Eine Fundstelle öffnet ihre Linie im Repertoire
 * an dieser Stelle.
 *
 * Der Server liest dafür PGN: beim Durchklicken wird erst gefragt, wenn die Stellung kurz steht, und mit `lazy` erst auf Knopfdruck.
 */
@Component({
  selector: 'app-position-comments',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [MatButtonModule, MatIconModule, MatProgressSpinnerModule, TranslatePipe, SanPipe, LoadErrorComponent],
  template: `
    @if (embedded()) { <h2 class="title">{{ 'repertoire.mergedTree.comments.title' | translate }}</h2> }
    @if (!active()) {
      <button mat-button type="button" class="ask" (click)="asked.set(fen())">{{ 'repertoire.mergedTree.comments.ask' | translate }}</button>
    }
    @if (active()) {
      <div class="panel" [attr.aria-busy]="loading()">
        @if (loading()) {
          <p class="note"><mat-spinner diameter="16" /> {{ 'repertoire.mergedTree.comments.loading' | translate }}</p>
        } @else if (error(); as err) {
          <app-load-error [error]="err" messageKey="repertoire.mergedTree.comments.failed" (retry)="load(false)" />
        } @else {
          @for (c of shown(); track keyOf(c); let i = $index) {
            @let open = expanded().has(keyOf(c));
            <div class="comment">
              <p class="text" [class.short]="!open" [class.rh-own-comment]="own(c)" [attr.data-index]="i">@if (own(c)) {<mat-icon class="own" role="img" [attr.aria-label]="'reading.ownComment' | translate">edit_note</mat-icon>}@if (c.moveBefore; as m) {<span class="move">{{ m | san:'text' }}</span>{{ glued(c.text) ? '' : ' ' }}}{{ c.text }}@if (c.moveAfter; as m) {{{ ' ' }}<span class="move">{{ m | san:'text' }}</span>}</p>
              @let from = origin(c);
              @if (from.only; as p) {
                <button type="button" class="origin only" [disabled]="opening() === p" (click)="openLine(p)">
                  <span class="line">{{ (shownName(p.lineName) | san:'text') || ('positionInReps.unnamedLine' | translate) }}</span>
                  @if (p.kind === 'variation') { <span class="mark">{{ 'repertoire.mergedTree.comments.variation' | translate }}</span> }
                  <span class="common">{{ where(p) }}</span>
                  @if (opening() === p) { <mat-spinner diameter="14" /> }
                </button>
              } @else {
                <button type="button" class="origin" [attr.aria-expanded]="placesOn()" (click)="togglePlaces()">
                  <span class="common">{{ from.common || ('repertoire.mergedTree.comments.repertoires' | translate: { count: from.repertoires }) }}</span>
                  <span class="count">{{ 'repertoire.mergedTree.comments.lines' | translate: { count: from.lines } }}</span>
                  <mat-icon aria-hidden="true">{{ placesOn() ? 'expand_less' : 'expand_more' }}</mat-icon>
                </button>
              }
              @if (!from.only && placesOn()) {
              <ul class="places">
                @for (p of open ? c.places : c.places.slice(0, placesShown); track $index) {
                  <li>
                    <button type="button" class="place" [disabled]="opening() === p" (click)="openLine(p)">
                      <span class="line">{{ (shownName(p.lineName) | san:'text') || ('positionInReps.unnamedLine' | translate) }}</span>
                      @if (p.lineCount > 1) { <span class="others">{{ 'repertoire.mergedTree.comments.otherLines' | translate: { count: p.lineCount - 1 } }}</span> }
                      @if (p.kind === 'variation') { <span class="mark">{{ 'repertoire.mergedTree.comments.variation' | translate }}</span> }
                      @if (opening() === p) { <mat-spinner diameter="14" /> }
                      <span class="where">{{ where(p) }}</span>
                    </button>
                  </li>
                }
              </ul>
              }
              @if (open || cut().has(keyOf(c)) || (placesOn() && c.places.length > placesShown)) {
                <button mat-button type="button" class="more" [attr.aria-expanded]="open" (click)="toggle(keyOf(c))">
                  {{ (open ? 'repertoire.mergedTree.comments.less' : 'repertoire.mergedTree.comments.more') | translate }}
                </button>
              }
            </div>
          } @empty {
            <p class="note none">{{ 'repertoire.mergedTree.comments.none' | translate }}</p>
          }
          @if (comments().length > shown().length) {
            <button mat-button type="button" class="all" (click)="showAll.set(true)">
              {{ 'repertoire.mergedTree.comments.all' | translate: { count: comments().length } }}
            </button>
          }
          @if (truncated()) { <p class="note truncated">{{ 'repertoire.mergedTree.comments.truncated' | translate }}</p> }
          @if (pending(); as n) {
            <p class="note pending" role="status">{{ (n === 1 ? 'repertoire.mergedTree.comments.pendingOne' : 'repertoire.mergedTree.comments.pending') | translate: { count: n } }}</p>
          }
        }
      </div>
    }
  `,
  styles: [`
    :host { display: block; }
    .title { margin: 0; padding: 12px 0 4px; font-size: 0.92rem; font-weight: 500; line-height: 1.4; }
    .ask { min-height: 44px; margin-left: -12px; }
    .comment { padding: 10px 0; border-bottom: 1px solid color-mix(in srgb, currentColor 12%, transparent); }
    .comment:last-child { border-bottom: 0; }
    .text { margin: 0; line-height: 1.45; overflow-wrap: anywhere; }
    .own { width: 1.2em; height: 1.2em; margin-right: 4px; font-size: 1.2em; line-height: 1; vertical-align: text-bottom; }
    /* Vom Zug ergänzt, steht nicht im Kommentar selbst. */
    .move { font-weight: 500; white-space: nowrap; }
    .text.short { display: -webkit-box; -webkit-line-clamp: 4; -webkit-box-orient: vertical; overflow: hidden; }
    /* Eine Zeile: die einzige Linie oder was allen gemeinsam ist. Zu Langes kürzt sich, die Zahl der Linien bleibt stehen. */
    .origin { display: flex; align-items: center; gap: 8px; max-width: 100%; min-height: 28px; margin: 2px 0 -4px; padding: 0; border: 0; background: none;
      font: inherit; font-size: 0.8rem; text-align: left; color: color-mix(in srgb, var(--rh-ink) 65%, transparent); cursor: pointer; }
    .origin .line, .common { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .origin .line { flex: 0 1 auto; max-width: 60%; }
    .panel { container-type: inline-size; }
    /* Schmal (Handy, Tablet-Spalte) gibt es keinen Weg zum gekürzten Text: beides bricht um, Repertoire und Kapitel stehen darunter. */
    @container (max-width: 479.98px) {
      .origin.only { position: relative; flex-wrap: wrap; align-content: center; row-gap: 0; margin-bottom: 0; padding-right: 22px; line-height: 1.4; }
      /* Der Ladekreis hat rechts seinen festen Platz: als Teil der Zeile bräche er um und die Liste darunter spränge. */
      .origin.only mat-spinner { position: absolute; right: 0; top: calc(50% - 7px); }
      .origin.only .line { max-width: 100%; white-space: normal; overflow-wrap: anywhere; }
      .origin.only .common { flex-basis: 100%; white-space: normal; overflow-wrap: anywhere; }
    }
    .count, .origin .mark, .origin mat-icon { flex: none; }
    .count { margin-right: -6px; }
    .origin mat-icon { font-size: 18px; width: 18px; height: 18px; }
    .origin:hover { color: var(--rh-ink); }
    .origin:focus-visible { outline: 2px solid var(--mat-sys-primary); outline-offset: 2px; }
    @media (pointer: coarse) { .origin { min-height: 44px; } }
    .places { list-style: none; margin: 4px 0 0; padding: 0; font-size: 0.8rem; color: color-mix(in srgb, var(--rh-ink) 65%, transparent); }
    .place { display: flex; flex-wrap: wrap; align-items: center; align-content: center; column-gap: 8px; width: 100%; min-height: 44px; padding: 4px 0;
      border: 0; background: none; color: inherit; font: inherit; line-height: 1.4; text-align: left; overflow-wrap: anywhere; cursor: pointer; }
    .place:hover { background: color-mix(in srgb, currentColor 6%, transparent); }
    .place:focus-visible { outline: 2px solid var(--mat-sys-primary); outline-offset: -2px; }
    .line { min-width: 0; color: var(--rh-ink); text-decoration: underline; text-underline-offset: 2px; }
    .where { flex-basis: 100%; }
    .mark { padding: 0 7px; border: 1px solid color-mix(in srgb, currentColor 40%, transparent); border-radius: 9px; }
    .more, .all { min-height: 44px; }
    .more { margin: 0 0 -8px -12px; }
    .all { width: 100%; }
    .note { display: flex; align-items: center; gap: 8px; margin: 0; padding: 8px 0; font-size: 0.85rem; color: color-mix(in srgb, var(--rh-ink) 65%, transparent); }
  `],
})
export class PositionCommentsComponent {
  private readonly api = inject(RepertoireService);
  private readonly notes = inject(PositionNotesService);
  private readonly router = inject(Router);
  private readonly lineKeys = new LineKeyResolver(() => this.api);
  private readonly openRequest = new LatestRequest();
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly request = new LatestRequest();
  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  private polls = 0;

  readonly fen = input.required<string>();
  readonly scope = input.required<RepertoireScope | null>();
  /** Mit Überschrift (Reiter „Linien“ am Handy); fragt gleich, denn der Reiter wurde dafür geöffnet. */
  readonly embedded = input(false);
  /** Erst auf Knopfdruck fragen: in der Grundstellung läse der Server jede Linie. */
  readonly lazy = input(false);

  readonly placesShown = PLACES_SHOWN;
  /** Gilt für alle Kommentare und bleibt beim Weiterklicken. */
  readonly placesOn = signal(readCommentPlacesOn());
  /** PGN-Platzhalter („?“) zählen in der Anzeige als leer; an die Navigation geht der Rohwert. */
  readonly shownName = pgnHeaderText;
  /** Stellung, für die der Knopf gedrückt wurde. */
  readonly asked = signal<string | null>(null);
  readonly active = computed(() => !this.lazy() || this.asked() === this.fen());
  readonly comments = signal<readonly PositionComment[]>([]);
  readonly truncated = signal(false);
  readonly pending = signal(0);
  readonly loading = signal(false);
  readonly error = signal<unknown>(null);
  readonly showAll = signal(false);
  readonly shown = computed(() => this.showAll() ? this.comments() : this.comments().slice(0, COMMENTS_SHOWN));
  readonly expanded = signal<ReadonlySet<string>>(new Set());
  /** Kommentare (`keyOf`), die in vier Zeilen nicht passen. */
  readonly cut = signal<ReadonlySet<string>>(new Set());
  /** Fundstelle, deren Linie gerade gesucht wird. */
  readonly opening = signal<PositionCommentPlace | null>(null);
  private readonly width = signal(0);

  constructor() {
    effect(() => {
      this.fen();
      const go = this.active() && this.scope() !== null;
      untracked(() => { this.polls = 0; this.openRequest.cancel(); this.opening.set(null); if (go) this.load(false); else this.stop(); });
    });
    afterRenderEffect(() => {
      const shown = this.shown();
      this.width(); this.expanded(); this.loading(); this.error();
      const cut = new Set<string>();
      for (const el of this.host.nativeElement.querySelectorAll<HTMLElement>('.text.short'))
        if (el.scrollHeight > el.clientHeight + 1) cut.add(this.keyOf(shown[Number(el.dataset['index'])]));
      const before = untracked(this.cut);
      if (cut.size !== before.size || [...cut].some(t => !before.has(t))) this.cut.set(cut);
    });
    const resized = new ResizeObserver(entries => this.width.set(Math.round(entries[0].contentRect.width)));
    resized.observe(this.host.nativeElement);
    inject(DestroyRef).onDestroy(() => { resized.disconnect(); this.openRequest.cancel(); this.stop(); });
  }

  /** @param quiet Nachfrage wegen Repertoires im Aufbau: was dasteht, bleibt stehen. */
  load(quiet: boolean): void {
    const scope = this.scope();
    this.stop();
    if (!scope) return;
    if (!quiet) {
      this.loading.set(true);
      this.comments.set([]);
      this.expanded.set(new Set());
      this.showAll.set(false);
      this.truncated.set(false);
      this.pending.set(0);
    }
    this.error.set(null);
    this.request.run(this.embedded() || this.lazy() ? this.notes.get(this.fen(), scope) : this.notes.getSoon(this.fen(), scope), {
      next: r => {
        this.loading.set(false);
        this.comments.set(r.comments);
        this.truncated.set(r.truncated);
        this.pending.set(r.pendingRepertoires);
        if (r.pendingRepertoires > 0) this.askAgain();
      },
      error: err => {
        this.loading.set(false);
        // Ein stilles Nachfragen darf nichts wegnehmen.
        if (quiet) this.askAgain(); else this.error.set(err ?? true);
      },
    });
  }

  private askAgain(): void {
    if (this.polls >= PENDING_POLL_MAX) return;
    this.polls++;
    this.pollTimer = setTimeout(() => this.load(true), PENDING_POLL_MS);
  }

  private stop(): void {
    this.request.cancel();
    if (this.pollTimer) clearTimeout(this.pollTimer);
    this.pollTimer = null;
  }

  /** Derselbe Text kann mit verschiedenen Zügen davor oder danach vorkommen. */
  keyOf(c: PositionComment): string { return [c.moveBefore, c.text, c.moveAfter].join('|'); }

  own(c: PositionComment): boolean { return c.places.some(p => p.own); }

  /** Beginnt mit einem Satzzeichen, das ohne Leerzeichen an den Zug davor gehört. */
  glued(text: string): boolean { return /^[,;:.)]/.test(text); }

  toggle(key: string): void {
    this.expanded.update(set => { const next = new Set(set); if (!next.delete(key)) next.add(key); return next; });
  }

  togglePlaces(): void { this.placesOn.update(on => !on); writeCommentPlacesOn(this.placesOn()); }

  /** Die einzige Linie des Kommentars oder das, was allen Fundstellen gemeinsam ist: Repertoire, dann Kapitel. */
  origin(c: PositionComment): { only: PositionCommentPlace | null; common: string; repertoires: number; lines: number } {
    const [first] = c.places, all = (same: (p: PositionCommentPlace) => boolean) => c.places.every(same);
    const lines = c.places.reduce((n, p) => n + Math.max(p.lineCount, 1), 0);
    const repertoire = !!first && all(p => p.repertoireId === first.repertoireId);
    const chapter = repertoire && all(p => p.chapter === first.chapter);
    return {
      only: lines === 1 ? first : null, lines, repertoires: new Set(c.places.map(p => p.repertoireId)).size,
      common: chapter ? this.where(first) : repertoire ? first.repertoireName : '',
    };
  }

  openLine(p: PositionCommentPlace): void {
    this.opening.set(p);
    // Ohne Schlüssel geht das Repertoire ohne Linie auf und meldet seinen Ladefehler selbst.
    this.openRequest.run(this.lineKeys.resolve(p.repertoireId, p).pipe(catchError(() => of(''))), {
      next: key => {
        this.opening.set(null);
        void this.router.navigate(['/repertoires', p.repertoireId], key ? { queryParams: { line: key, ply: p.ply > 0 ? p.ply : null } } : {});
      },
    });
  }

  where(p: PositionCommentPlace): string { return [p.repertoireName, pgnHeaderText(p.chapter)].filter(Boolean).join(' · '); }
}
