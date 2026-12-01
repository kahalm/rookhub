import { signal } from '@angular/core';

/** Untergrenze der Kommentar-Höhe, auch wenn neben dem Brett kaum Platz bleibt (~5 Zeilen, wie die feste Kürzung). */
export const COMMENT_FIT_MIN_PX = 120;

/**
 * Zweispaltiger Buch-Löser (ab 900 px, Wunsch 2026-12-01): der Kommentar wächst in den freien Platz der Seitenspalte,
 * bis die Spalte so hoch ist wie die Brett-Spalte. Erst wenn er dann noch nicht ganz hineinpasst, scrollt der Text im
 * Kasten und „Im Fenster lesen“ erscheint ({@link overflowing}). Kontext- und Status-Karte behalten ihre Höhe.
 *
 * Gemessen wird per ResizeObserver (Brett-Spalte, Seitenspalte) und MutationObserver (Kommentar-Inhalt, Karten kommen
 * und gehen); das Ergebnis landet als `--rh-comment-max` auf der Seitenspalte und erbt bis zum Kommentartext.
 * Einspaltig (`singleColumn()`) misst er nichts — dort gilt die feste Kürzung nach Zeichenzahl.
 */
export class BookCommentFit {
  /** Text passt trotz Brett-Höhe nicht ganz hinein → scrollt im Kasten, Fenster-Link sichtbar. */
  readonly overflowing = signal(false);
  private ro: ResizeObserver | null = null;
  private mo: MutationObserver | null = null;
  private observed: Element[] = [];
  private frame = 0;

  constructor(private readonly host: () => HTMLElement | null, private readonly singleColumn: () => boolean) {}

  start(): void {
    const host = this.host();
    if (!host || this.ro || typeof ResizeObserver === 'undefined') return;
    this.ro = new ResizeObserver(() => this.schedule());
    // Nur Knoten/Text, keine Attribute: das Brett (chessground) schreibt bei jedem Zug Stil-Attribute.
    this.mo = new MutationObserver(muts => {
      if (muts.some(m => !(m.target as Element).closest?.('app-puzzle-board'))) this.schedule();
    });
    this.mo.observe(host, { childList: true, characterData: true, subtree: true });
    this.schedule();
  }

  stop(): void {
    cancelAnimationFrame(this.frame);
    this.ro?.disconnect();
    this.mo?.disconnect();
    this.ro = this.mo = null;
    this.observed = [];
  }

  private schedule(): void {
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => this.measure());
  }

  /** Höhe für den Kommentartext = Brett-Spalte − alles andere in der Seitenspalte (mindestens {@link COMMENT_FIT_MIN_PX}). */
  measure(): void {
    const host = this.host();
    const board = host?.querySelector<HTMLElement>('.board-section') ?? null;
    const info = host?.querySelector<HTMLElement>('.info-section') ?? null;
    this.watch([board, info].filter((e): e is HTMLElement => !!e));
    const text = info?.querySelector<HTMLElement>('.ctx-comment-text') ?? null;
    if (!board || !info || !text || this.singleColumn()) {
      info?.style.removeProperty('--rh-comment-max');
      this.overflowing.set(false);
      return;
    }
    const others = info.offsetHeight - text.clientHeight;
    const max = Math.max(COMMENT_FIT_MIN_PX, Math.floor(board.offsetHeight - others));
    info.style.setProperty('--rh-comment-max', `${max}px`);
    this.overflowing.set(text.scrollHeight > max + 1);
  }

  private watch(els: HTMLElement[]): void {
    if (!this.ro || (els.length === this.observed.length && els.every((e, i) => e === this.observed[i]))) return;
    this.ro.disconnect();
    els.forEach(e => this.ro!.observe(e));
    this.observed = els;
  }
}
