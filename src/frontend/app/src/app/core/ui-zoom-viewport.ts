/**
 * Fenstermaße unter CSS-`zoom` (Desktop-Weg der UI-Größe, `core/ui-scale.ts`).
 *
 * `zoom: 1.5` auf `<html>` lässt der Seite nur 1366 / 1.5 = 910 CSS-px, aber Media-Queries und `vw`/`vh` rechnen weiter mit dem
 * ganzen Fenster: die Partieseite nahm bei 1366 px ihre drei Spalten (ab 1280 px) und war 1947 px breit, `100vh` war anderthalb
 * Fenster hoch (08.12.2026). Über 500 Media-Queries und 300 Fensterlängen einzeln umzuschreiben hieße, es an jeder neuen Stelle
 * wieder zu vergessen. Darum werden sie hier an EINER Stelle umgerechnet, in den geladenen Stylesheets (CSSOM):
 * Media-Query-Grenzen × Faktor, `vw`/`vh` (auch d/s/l, vmin/vmax) ÷ Faktor; dazu `matchMedia` und Fensterlängen, die Dialoge
 * direkt am CDK-Fenster setzen (`maxWidth: '96vw'`). So sieht die Seite dasselbe Fenster wie auf dem Touch-Weg (Meta-Viewport).
 *
 * Läuft nur bei zoom ≠ 1: bei 100 % und auf Touch-Geräten (Boox) wird kein Stylesheet angefasst.
 */

// Ohne Lookbehind: Safari vor 16.4 könnte sonst schon die Datei nicht lesen.
const VIEWPORT_LENGTH = /url\((?:"[^"]*"|'[^']*'|[^)]*)\)|"[^"]*"|'[^']*'|(^|[^\w.#-])(-?\d*\.?\d+)([dsl]?v(?:w|h|min|max))\b/g;
const MEDIA_LENGTH = /(\d*\.?\d+)(px|r?em)\b/g;
const round = (n: number) => String(Math.round(n * 10000) / 10000);

/** Fensterlängen in Deklarationen durch den Faktor teilen; url(…) und Zeichenketten bleiben. */
export function scaleViewportLengths(css: string, zoom: number): string {
  return css.replace(VIEWPORT_LENGTH, (all: string, before?: string, n?: string, unit?: string) =>
    (n === undefined ? all : before + round(Number(n) / zoom) + unit));
}

/** Längen einer Media-Query mit dem Faktor malnehmen (`(min-width: 1280px)` bei 1.5 → 1920px). */
export function scaleMediaQuery(query: string, zoom: number): string {
  return query.replace(MEDIA_LENGTH, (_: string, n: string, unit: string) => round(Number(n) * zoom) + unit);
}

/** Was vor dem Umrechnen dastand — Grundlage für eine andere Stufe und für den Weg zurück auf 100 %. */
const originals = new WeakMap<object, string>();
let zoomNow = 1;
let observer: MutationObserver | null = null;
let nativeMatchMedia: typeof window.matchMedia | null = null;

function convert(owner: object, current: string, scale: (text: string, zoom: number) => string, write: (text: string) => void): void {
  const original = originals.get(owner) ?? current;
  const next = zoomNow === 1 ? original : scale(original, zoomNow);
  if (next === current) return;
  originals.set(owner, original);
  write(next);
}

function convertRules(rules: CSSRuleList): void {
  for (const rule of Array.from(rules)) {
    if (rule instanceof CSSMediaRule) convert(rule, rule.media.mediaText, scaleMediaQuery, t => { rule.media.mediaText = t; });
    const style = (rule as CSSStyleRule).style as CSSStyleDeclaration | undefined;
    if (style) convert(rule, style.cssText, scaleViewportLengths, t => { style.cssText = t; });
    const inner = (rule as CSSGroupingRule).cssRules as CSSRuleList | undefined;
    if (inner?.length) convertRules(inner);
  }
}

function convertSheet(sheet: CSSStyleSheet | null): void {
  let rules: CSSRuleList | undefined;
  try { rules = sheet?.cssRules; } catch { /* fremde Herkunft (Schriften) */ }
  if (rules) convertRules(rules);
}

/** Von CDK direkt gesetzte Maße eines Overlay-Fensters. Schreibt CDK neu, ist das wieder ein Original. */
const PANE = 'cdk-overlay-pane';
const PANE_PROPS = ['width', 'height', 'min-width', 'min-height', 'max-width', 'max-height'] as const;
const written = new WeakMap<HTMLElement, Record<string, string>>();
function convertPane(pane: HTMLElement): void {
  const mine = written.get(pane) ?? {};
  for (const p of PANE_PROPS) {
    const value = pane.style.getPropertyValue(p);
    if (!value || mine[p] === value) continue;
    const next = scaleViewportLengths(value, zoomNow);
    if (next === value) continue;
    pane.style.setProperty(p, next);
    mine[p] = pane.style.getPropertyValue(p);
  }
  written.set(pane, mine);
}

/** Nur der Overlay-Behälter wird auf `style` beobachtet — im Rest der Seite schreiben die Bretter dauernd welche. */
function watchOverlays(container: HTMLElement): void {
  observer?.observe(container, { childList: true, subtree: true, attributes: true, attributeFilter: ['style'] });
  container.querySelectorAll<HTMLElement>(`.${PANE}`).forEach(convertPane);
}

function onMutations(records: MutationRecord[]): void {
  for (const r of records) {
    const target = r.target as HTMLElement;
    if (target instanceof HTMLStyleElement) convertSheet(target.sheet);          // Text nachträglich gesetzt
    if (r.type === 'attributes' && target.classList.contains(PANE)) convertPane(target);
    r.addedNodes.forEach(n => {
      if (n instanceof HTMLStyleElement) convertSheet(n.sheet);
      else if (n instanceof HTMLElement) {
        if (n.classList.contains('cdk-overlay-container')) watchOverlays(n);
        else if (n.classList.contains(PANE)) convertPane(n);
        else if (target !== document.body) n.querySelectorAll<HTMLElement>(`.${PANE}`).forEach(convertPane);
      }
    });
  }
}

const onLoad = (e: Event) => { if (e.target instanceof HTMLLinkElement) convertSheet(e.target.sheet); };

/** Faktor setzen (1 = alles zurück). */
export function setZoomViewport(zoom: number): void {
  if (zoom === zoomNow) return;
  zoomNow = zoom;
  Array.from(document.styleSheets).forEach(convertSheet);
  if (zoom === 1) {
    observer?.disconnect();
    observer = null;
    document.removeEventListener('load', onLoad, true);
    if (nativeMatchMedia) { window.matchMedia = nativeMatchMedia; nativeMatchMedia = null; }
    return;
  }
  if (observer) return;
  // Komponenten-Stile kommen mit der ersten Anzeige in den <head>; der Beobachter läuft als Mikrotask, also vor dem Zeichnen.
  observer = new MutationObserver(onMutations);
  observer.observe(document.head, { childList: true, subtree: true });
  observer.observe(document.body, { childList: true });
  document.querySelectorAll<HTMLElement>('.cdk-overlay-container').forEach(watchOverlays);
  document.addEventListener('load', onLoad, true);
  const native = nativeMatchMedia = window.matchMedia;
  window.matchMedia = (query: string) => native.call(window, zoomNow === 1 ? query : scaleMediaQuery(query, zoomNow));
}
