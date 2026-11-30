import type { MatTabGroup } from '@angular/material/tabs';

/**
 * Rückt den aktiven Reiter einer blätternden Reiterleiste wieder vollständig in den Blick (Design-Check d12).
 *
 * Material scrollt den gewählten Reiter nur beim WECHSEL des Index in den Blick. Wird die Leiste per `?tab=` geöffnet,
 * während die Reiter noch wachsen (per `@if` nachgereichte Reiter, übersetzte Beschriftungen, Webfonts), klemmt
 * Material danach nur die Scrollweite — der aktive Reiter bleibt angeschnitten am Rand stehen. Nach dem Rendern bzw.
 * nach `document.fonts.ready` aufrufen.
 */
export function scrollActiveTabIntoView(group: MatTabGroup | null | undefined): void {
  const header = group?._tabHeader;
  if (!group || !header) return;
  header.updatePagination();
  const index = group.selectedIndex ?? 0;
  if (index >= 0) header._scrollToLabel(index);
}

/** Wie {@link scrollActiveTabIntoView}, zusätzlich noch einmal, sobald die Webfonts geladen sind. */
export function scrollActiveTabIntoViewWhenSettled(group: () => MatTabGroup | null | undefined): void {
  scrollActiveTabIntoView(group());
  const fonts = typeof document !== 'undefined' ? (document as Document & { fonts?: FontFaceSet }).fonts : undefined;
  fonts?.ready.then(() => scrollActiveTabIntoView(group())).catch(() => { /* ohne Fonts-API reicht der erste Lauf */ });
}

/**
 * Hält den aktiven Reiter im Blick, solange die Reiterleiste noch wächst: beobachtet die Breite der Beschriftungen
 * (nachgeladene Übersetzungen, Webfonts, nachgereichte Reiter) und der Leiste selbst und rückt nach jeder Änderung neu ein. Blättert der
 * Nutzer selbst, ändert sich die Breite nicht — sein Scrollstand bleibt. Gibt eine Aufräumfunktion zurück.
 */
export function keepActiveTabInView(group: MatTabGroup, host: Element): () => void {
  scrollActiveTabIntoViewWhenSettled(() => group);
  const watched = [host.querySelector('.mat-mdc-tab-labels'), host.querySelector('.mat-mdc-tab-label-container')]
    .filter((e): e is Element => !!e);
  if (!watched.length || typeof ResizeObserver === 'undefined') return () => { /* nichts zu beobachten */ };
  let frame = 0;
  const ro = new ResizeObserver(() => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => scrollActiveTabIntoView(group));
  });
  watched.forEach(e => ro.observe(e));
  return () => { cancelAnimationFrame(frame); ro.disconnect(); };
}
