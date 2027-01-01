import { EndlessPuzzleComponent } from './endless-puzzle.component';
import { EndlessConfigComponent } from './endless-config.component';
import { EndlessHistoryComponent } from './endless-history.component';
import { inFrame } from '../../testing/phone-frame';
import { mountWithComponentStyles } from '../../testing/contrast';

/** Abstände im Endlos-Bereich (UI-Sweep z2) — geprüft an den kompilierten Stilen, ohne die große Komponente zu rendern.
 *  Die Regeln des Start-Bildschirms liegen seit der Zerlegung Z19 in EndlessConfigComponent. */
describe('Endlos-Abstände (UI-Sweep z2)', () => {
  const css = (cmp: unknown) => (((cmp as any).ɵcmp.styles as string[]).join('\n')).replace(/\s+/g, ' ');

  it('der Schalter „5 schwächste Themen" hat Luft zum Themenfeld und zur Trennlinie (z2-rk-endless-schwaechste-eng)', () => {
    const s = css(EndlessConfigComponent);
    expect(s).toMatch(/\.worst-tags-row[^{]*\{[^}]*margin-top: 8px/);
    expect(s).toMatch(/\.adv-row[^{]*\{[^}]*margin: 16px 0/);
  });

  it('Themen-Schnellwahl-Chips erben die App-Schrift (a1-rk-endless-chips-schrift)', () => {
    expect(css(EndlessConfigComponent)).toMatch(/\.theme-preset-chip[^{:]*\{[^}]*font-family: inherit/);
  });

  it('Sitzungszähler lesbar, Verlauf-Link mit voller Tippfläche (a1-rk-endless-verlauf-link-klein)', () => {
    const s = css(EndlessConfigComponent);
    expect(s).toMatch(/\.session-count[^{]*\{[^}]*color: color-mix\(in srgb, var\(--(?:%NS%)?rh-ink\) 65%, transparent\)/);
    const link = /\.history-link[^{ ]*\s?\{([^}]*)\}/.exec(s)![1];
    expect(link).toContain('font-size: 0.9rem');
    expect(link).not.toContain('min-height');
    expect(link).not.toContain('line-height');
  });

  it('der Umschalter Alle/Aktiv/Archiviert klebt nicht am Titel (z2-rk-endless-verlauf-filter)', () => {
    expect(css(EndlessHistoryComponent)).toMatch(/\.toolbar[^{]*\{[^}]*margin: 12px 0 16px/);
  });

  it('d16: auf Zeit am Handy zwei geordnete Zeilen — Uhr und Herzen oben, Wertung und Level darunter', () => {
    const pills = (clock: string) => `<div class="info-section"><div class="quick-stats">${clock}<span class="qs-pill qs-rating">1542</span>
      <span class="qs-pill qs-level">Level 12 (1500–1600)</span><div class="qs-hearts"><span class="heart-sm">x</span><span class="heart-sm">x</span><span class="heart-sm">x</span></div></div></div>`;
    const measure = (html: string, width: number, card = width) => {
      const unmount = mountWithComponentStyles(EndlessPuzzleComponent, html);
      try {
        return inFrame(document.querySelector<HTMLElement>('.info-section')!.parentElement!, width, root => {
          root.querySelector<HTMLElement>('.info-section')!.style.cssText = `flex: none; width: ${card}px`;
          const r = (s: string) => root.querySelector(s)!.getBoundingClientRect();
          const mid = (s: string) => r(s).top + r(s).height / 2;
          return { clock: root.querySelector('.qs-clock') ? mid('.qs-clock') : null, hearts: mid('.qs-hearts'), rating: mid('.qs-rating'), level: mid('.qs-level'),
            heartsRight: r('.qs-hearts').right, right: r('.quick-stats').right };
        });
      } finally { unmount(); }
    };
    // Auch die schmale Seitenspalte im breiten Fenster (1 920 px: rund 396 px).
    for (const [width, card] of [[374, 374], [412, 412], [1400, 396], [1920, 396], [1920, 480]]) {
      const m = measure(pills('<span class="qs-pill qs-clock">2:58</span>'), width, card);
      expect(Math.abs(m.clock! - m.hearts)).withContext(`${width} px oben`).toBeLessThan(4);
      expect(Math.abs(m.rating - m.level)).withContext(`${width} px unten`).toBeLessThan(4);
      expect(m.rating).toBeGreaterThan(m.clock! + 10);
      expect(m.right - m.heartsRight).toBeLessThan(14);
      const plain = measure(pills(''), width, card);
      expect(Math.abs(plain.rating - plain.hearts)).withContext('ohne Uhr bleibt eine Zeile').toBeLessThan(4);
    }
    for (const card of [521, 600, 736]) {
      const m = measure(pills('<span class="qs-pill qs-clock">12:58<span class="qs-bonus">+5 s</span></span>'), 1400, card);
      expect(Math.abs(m.clock! - m.hearts)).withContext(`Karte ${card} px: alles in einer Zeile`).toBeLessThan(4);
      expect(Math.abs(m.clock! - m.level)).withContext(`Karte ${card} px: alles in einer Zeile`).toBeLessThan(4);
    }
  });

  it('d4-rk-endless-brett-breiter-als-puzzle: am Handy kein eigener 0,5-rem-Seitenrand (1 rem wie Standard-/Buch-Löser)', () => {
    const s = css(EndlessPuzzleComponent);
    const at = s.indexOf('@media (max-width: 768px)');
    expect(at).toBeGreaterThan(-1);
    const block = s.slice(at, s.indexOf('}', s.indexOf('{', at) + 1) + 1);
    expect(block).not.toContain('.endless-page');
    expect(s).toMatch(/\.endless-page[^{]*\{ padding: 1rem;/);
  });
});
