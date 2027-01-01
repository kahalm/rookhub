/**
 * Reine Rechnungen des PDF-Lesers — ohne pdf.js, ohne DOM, damit sie sich prüfen lassen.
 */

/** Zoom-Stufen des Lesers (Faktor auf die 72-dpi-Seitenbreite); „Breite" liegt dazwischen und ist kein fester Schritt. */
export const ZOOM_STEPS: readonly number[] = [0.5, 0.65, 0.8, 1, 1.25, 1.5, 2, 2.5, 3, 4];

/** Nächste Stufe über bzw. unter dem aktuellen Faktor (am Rand bleibt es stehen). */
export function nextZoom(current: number, direction: 1 | -1): number {
  if (direction > 0) return ZOOM_STEPS.find(z => z > current + 1e-6) ?? current;
  for (let i = ZOOM_STEPS.length - 1; i >= 0; i--) if (ZOOM_STEPS[i] < current - 1e-6) return ZOOM_STEPS[i];
  return current;
}

/**
 * Größte Kastenbreite für „Breite füllen“ ab der Breitbild-Stufe (≥ 2400 px, c1-eb-reader-ultrawide-layout): eine
 * Seite über 2 300 px war ~3 000 px hoch, man sah nur ihr oberes Drittel. Darunter gilt die volle Kastenbreite.
 */
export const WIDE_FIT_MAX_WIDTH = 1400;

/**
 * Faktor, mit dem eine Seite von `pageWidth` (bei Faktor 1) genau `containerWidth` breit wird — abzüglich Rand.
 * `maxWidth` deckelt die Kastenbreite (Breitbild); die Seite steht dann mittig.
 */
export function fitWidthZoom(containerWidth: number, pageWidth: number, padding = 16, maxWidth = Infinity): number {
  if (pageWidth <= 0 || containerWidth <= 0) return 1;
  const z = (Math.min(containerWidth, maxWidth) - 2 * padding) / pageWidth;
  return Math.max(0.2, Math.min(6, Math.round(z * 1000) / 1000));
}

/**
 * Die „aktuelle" Seite beim Scrollen: die Seite, die die Mitte des Sichtfelds enthält — und solange die erste
 * Seite noch die obere Hälfte füllt, bleibt es die erste. `tops` sind die Oberkanten der Seiten im Scrollbereich
 * (aufsteigend), `heights` ihre Höhen; 1-basiert.
 */
export function currentPage(scrollTop: number, viewportHeight: number, tops: readonly number[], heights: readonly number[]): number {
  if (tops.length === 0) return 1;
  const probe = scrollTop + Math.min(viewportHeight, heights[0] ?? viewportHeight) / 2;
  let page = 1;
  for (let i = 0; i < tops.length; i++) {
    if (tops[i] <= probe) page = i + 1;
    else break;
  }
  return page;
}

/** Welche Seiten gerendert sein sollen: sichtbare plus `around` davor/danach (Vorlauf beim Scrollen). */
export function pagesToRender(scrollTop: number, viewportHeight: number, tops: readonly number[], heights: readonly number[], around = 1): Set<number> {
  const result = new Set<number>();
  const from = scrollTop - around * viewportHeight;
  const to = scrollTop + viewportHeight * (1 + around);
  for (let i = 0; i < tops.length; i++) {
    const top = tops[i];
    const bottom = top + (heights[i] ?? 0);
    if (bottom >= from && top <= to) result.add(i + 1);
  }
  if (result.size === 0 && tops.length > 0) result.add(currentPage(scrollTop, viewportHeight, tops, heights));
  return result;
}

/**
 * Lesestelle unabhängig von der Seitengröße (0.798.1): die Seite an der Oberkante des Sichtfelds (0-basiert) und wie weit
 * man in sie hineingescrollt ist (Anteil ihrer Höhe, 0–1). Ändert sich die Breite des Lesers (Brett vergrößert,
 * Fenster gezogen) oder der Zoom, werden alle Seiten anders hoch — derselbe `scrollTop` läge dann Seiten weiter
 * (gemeldet 15.10.2026: Brett vergrößert → Buch drei Seiten weiter). Vorher merken, danach mit `scrollTopForAnchor`
 * zurücksetzen. Der Zwischenraum unter einer Seite zählt noch zu ihr.
 */
export function readingAnchor(scrollTop: number, tops: readonly number[], heights: readonly number[]): { index: number; frac: number } {
  if (tops.length === 0) return { index: 0, frac: 0 };
  let index = 0;
  for (let i = 0; i < tops.length; i++) {
    if (tops[i] <= scrollTop) index = i;
    else break;
  }
  const h = heights[index] ?? 0;
  const frac = h > 0 ? Math.min(1, Math.max(0, (scrollTop - tops[index]) / h)) : 0;
  return { index, frac };
}

/** `scrollTop`, der die mit `readingAnchor` gemerkte Lesestelle im neuen Seitenlayout wieder an die Oberkante bringt. */
export function scrollTopForAnchor(anchor: { index: number; frac: number }, tops: readonly number[], heights: readonly number[]): number {
  if (tops.length === 0) return 0;
  const i = Math.min(Math.max(0, anchor.index), tops.length - 1);
  return Math.max(0, Math.round(tops[i] + anchor.frac * (heights[i] ?? 0)));
}

/** Seiteneingabe des Nutzers: ab 1, größer als `count` = letzte Seite; Unlesbares `null`. */
export function parsePageInput(raw: string, count: number): number | null {
  const n = Number.parseInt(raw.trim(), 10);
  if (!Number.isFinite(n) || n < 1) return null;
  return Math.min(n, Math.max(1, count));
}
