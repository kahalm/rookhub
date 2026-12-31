import { applyUiScale, currentUiScaleMode, layoutViewport, resetUiScaleForTests } from './ui-scale';
import { scaleMediaQuery, scaleViewportLengths } from './ui-zoom-viewport';

/** UI-Größe am Desktop (zoom): Media-Queries, vw/vh und matchMedia sehen das Fenster durch den Faktor geteilt (08.12.2026). */
describe('Fenstermaße unter zoom', () => {
  const added: HTMLElement[] = [];
  const add = <T extends HTMLElement>(el: T, parent: HTMLElement = document.body): T => { parent.appendChild(el); added.push(el); return el; };
  const style = (css: string) => add(Object.assign(document.createElement('style'), { textContent: css }), document.head);
  const microtask = () => new Promise(r => setTimeout(r));

  beforeEach(() => resetUiScaleForTests());
  afterEach(() => { resetUiScaleForTests(); added.splice(0).forEach(e => e.remove()); });

  it('rechnet Fensterlängen um, lässt url(), Zeichenketten, Namen und andere Einheiten', () => {
    expect(scaleViewportLengths('width: min(96vw, 820px, calc(100vh - 180px)); --b: clamp(1px, 30vw, 5dvh)', 1.5))
      .toBe('width: min(64vw, 820px, calc(66.6667vh - 180px)); --b: clamp(1px, 20vw, 3.3333dvh)');
    expect(scaleViewportLengths('margin: -3vw 1.5vmin .5vmax', 1.5)).toBe('margin: -2vw 1vmin 0.3333vmax');
    const keep = 'background: url("data:x,3vw 4vh"); content: "9vw"; animation: a-3vw 1s; color: #3vw; width: 50%';
    expect(scaleViewportLengths(keep, 1.5)).toBe(keep);
  });

  it('rechnet Media-Query-Grenzen um', () => {
    expect(scaleMediaQuery('(min-width: 769px) and (max-width: 1279.98px)', 1.5)).toBe('(min-width: 1153.5px) and (max-width: 1919.97px)');
    expect(scaleMediaQuery('(hover: none) and (pointer: coarse)', 1.5)).toBe('(hover: none) and (pointer: coarse)');
    expect(scaleMediaQuery('(width >= 900px) and (min-resolution: 2dppx)', 2)).toBe('(width >= 1800px) and (min-resolution: 2dppx)');
  });

  it('150 %: vorhandene und später geladene Stile, matchMedia, Dialogfenster — zurück auf 100 % wie vorher', async () => {
    const w = window.innerWidth;
    const css = (c: string) => `@media (min-width: ${w - 10}px) { .${c} { color: rgb(1, 2, 3); } } .${c} { width: 60vw; }`;
    const early = style(css('zv-a'));
    const before = early.sheet!.cssRules[0].cssText + early.sheet!.cssRules[1].cssText;
    const a = add(Object.assign(document.createElement('div'), { className: 'zv-a' }));
    const native = window.matchMedia;
    expect(getComputedStyle(a).color).toBe('rgb(1, 2, 3)');

    const sixty = a.getBoundingClientRect().width;                            // 60vw ohne den Platz der Rollleiste (styles.scss)

    applyUiScale(150);
    expect(currentUiScaleMode()).toBe('zoom');
    style(css('zv-b'));                                                       // Komponente kommt später dazu
    const b = add(Object.assign(document.createElement('div'), { className: 'zv-b' }));
    const overlay = add(Object.assign(document.createElement('div'), { className: 'cdk-overlay-container' }));
    await microtask();
    const pane = Object.assign(document.createElement('div'), { className: 'cdk-overlay-pane' });
    pane.style.maxWidth = '96vw';
    overlay.appendChild(pane);
    await microtask();
    for (const el of [a, b]) {
      expect(getComputedStyle(el).color).withContext(el.className).not.toBe('rgb(1, 2, 3)');
      expect(Math.abs(el.getBoundingClientRect().width - sixty)).withContext(el.className).toBeLessThan(1);   // 60 % des Fensters, nicht 90 %
    }
    expect(window.matchMedia(`(min-width: ${w - 10}px)`).matches).toBeFalse();
    expect(pane.style.maxWidth).toBe('64vw');
    pane.style.maxWidth = '90vw';                                             // CDK setzt neu
    await microtask();
    expect(pane.style.maxWidth).toBe('60vw');
    expect(layoutViewport().w).toBeCloseTo(w / 1.5, 3);

    applyUiScale(200);                                                        // vom Original aus, nicht aufeinander
    expect(early.sheet!.cssRules[1].cssText).toContain('30vw');
    applyUiScale(100);
    expect(early.sheet!.cssRules[0].cssText + early.sheet!.cssRules[1].cssText).toBe(before);
    expect(window.matchMedia).toBe(native);
    expect(getComputedStyle(a).color).toBe('rgb(1, 2, 3)');
    expect(layoutViewport().w).toBe(w);
  });

  it('Menüs sind bei jeder UI-Größe so hoch wie das Fenster minus 16 px, nicht durch den Faktor doppelt geteilt (d15)', () => {
    const panel = add(Object.assign(document.createElement('div'), { className: 'mat-mdc-menu-panel' }));
    const maxHeight = () => parseFloat(getComputedStyle(panel).maxHeight);
    expect(maxHeight()).toBeCloseTo(window.innerHeight - 16, 0);
    applyUiScale(200);
    expect(currentUiScaleMode()).toBe('zoom');
    expect(maxHeight()).toBeCloseTo(window.innerHeight / 2 - 16, 0);
  });

  it('bei 100 % wird kein Stylesheet angefasst', () => {
    const s = style('.zv-c { width: 60vw; }');
    applyUiScale(100);
    expect(s.sheet!.cssRules[0].cssText).toContain('60vw');
    expect(document.documentElement.style.zoom).toBe('');
  });
});
