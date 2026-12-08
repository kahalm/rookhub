import { Type } from '@angular/core';
import { RepertoireListComponent } from './repertoire/repertoire-list.component';
import { CourseListComponent } from './courses/course-list.component';
import { CourseCardComponent } from './courses/course-card.component';
import { ReprocessBannerComponent } from '../shared/reprocess-banner/reprocess-banner.component';
import { StaleBadgeComponent } from '../shared/reprocess-banner/stale-badge.component';

/**
 * Gleichartige Übersichten (DESIGN 8, „Gleichartige Übersichten“, 30.11.2026): /repertoires und /courses tragen
 * DASSELBE Aktualisieren-Banner (samt „Update läuft – noch N von M“) und DIESELBE (!)-Markierung an der Karte — keine
 * Kopie, kein Eigenbau. Gemeldet, nachdem Banner und Karten-Symbole der Kurse anders aussahen als bei den Repertoires.
 * Eine neue gleichartige Übersicht kommt hier mit in die Liste.
 */
function deps(c: Type<unknown>): unknown[] {
  const d = (c as unknown as { ɵcmp: { dependencies?: unknown[] | (() => unknown[]) } }).ɵcmp.dependencies;
  return typeof d === 'function' ? d() : (d ?? []);
}

describe('Gleichartige Übersichten: ein Banner, ein Symbolsatz', () => {
  const overviews: [string, Type<unknown>][] = [['Repertoires', RepertoireListComponent], ['Kurse', CourseListComponent]];
  const cards: [string, Type<unknown>][] = [['Repertoire-Karte', RepertoireListComponent], ['Kurs-Karte', CourseCardComponent]];

  for (const [name, c] of overviews) {
    it(`${name}: nutzt das gemeinsame Aktualisieren-Banner`, () => {
      expect(deps(c)).toContain(ReprocessBannerComponent);
    });
  }

  for (const [name, c] of cards) {
    it(`${name}: (!) „braucht neuen Import“ über die gemeinsame Markierung`, () => {
      expect(deps(c)).toContain(StaleBadgeComponent);
    });
  }
});

/**
 * d12 (Design-Check 30.11.2026): Kopf, Raster, Kartentitel, Offline-Schalter und (!)-Abstand waren je Seite eigen.
 * Die Wache liest die Quelltexte (karma.conf.js liefert sie aus) und die geladenen globalen Regeln (src/_overview.scss).
 */
describe('Gleichartige Übersichten: ein Kopf, ein Raster, ein Kartentitel (d12)', () => {
  const sources: [string, string][] = [
    ['Repertoires', '/base/src/app/features/repertoire/repertoire-list.component.ts'],
    ['Kurse', '/base/src/app/features/courses/course-list.component.ts'],
  ];
  const cardSources: [string, string][] = [
    ['Repertoire-Karte', '/base/src/app/features/repertoire/repertoire-list.component.ts'],
    ['Kurs-Karte', '/base/src/app/features/courses/course-card.component.ts'],
  ];
  const read = async (url: string) => {
    const r = await fetch(url);
    expect(r.ok).withContext(url).toBeTrue();
    return r.text();
  };
  const template = (src: string) => src.slice(src.indexOf('template: `'), src.indexOf('styles: ['));

  for (const [name, url] of sources) {
    it(`${name}: Kopf .overview-head mit Suche IM Kopf, danach das Banner, dann die Liste`, async () => {
      const t = template(await read(url));
      const head = t.indexOf('overview-head');
      const search = t.indexOf('class="list-search"');
      const banner = t.indexOf('<app-reprocess-banner');
      const grid = t.indexOf('overview-grid');
      expect(head).withContext('Kopf').toBeGreaterThan(-1);
      expect(search).withContext('Suche im Kopf').toBeGreaterThan(head);
      expect(banner).withContext('Banner nach der Suche').toBeGreaterThan(search);
      expect(grid).withContext('Liste nach dem Banner').toBeGreaterThan(banner);
      expect(t.split('class="list-search"').length - 1).withContext('genau ein Suchfeld').toBe(1);
    });

    it(`${name}: Kartenraster nur über .overview-grid, kein eigener grid-template in der Komponente`, async () => {
      const src = await read(url);
      expect(src.slice(src.indexOf('styles: ['))).not.toMatch(/grid-template-columns:\s*repeat\(auto-fill/);
    });
  }

  for (const [name, url] of cardSources) {
    it(`${name}: Titel mit .overview-card-title, Offline-Schalter als Kartensymbol (cloud_download/cloud_done)`, async () => {
      const t = template(await read(url));
      expect(t).toContain('overview-card-title');
      const toggle = t.indexOf('class="offline-toggle"');
      expect(toggle).withContext('Offline-Symbolknopf').toBeGreaterThan(-1);
      expect(t.slice(toggle - 40, toggle)).toContain('mat-icon-button');
      expect(t.slice(toggle, toggle + 600)).toMatch(/'cloud_done' : 'cloud_download'/);
    });
  }

  function globalRules(): CSSRule[] {
    const out: CSSRule[] = [];
    for (const sheet of Array.from(document.styleSheets)) {
      let list: CSSRuleList; try { list = sheet.cssRules; } catch { continue; }
      out.push(...Array.from(list));
    }
    return out;
  }

  it('Raster: 16 px Abstand, 300-px-Spalten, ab 2400 px EINE Breitbild-Regel mit 360 px (hinter der Grundregel)', () => {
    const el = document.createElement('div');
    el.className = 'overview-grid';
    document.body.appendChild(el);
    try {
      const cs = getComputedStyle(el);
      expect(cs.display).toBe('grid');
      expect(cs.columnGap).toBe('16px');
    } finally { el.remove(); }
    const text = globalRules().map(r => r.cssText);
    const base = text.findIndex(t => /^\.overview-grid \{[^}]*minmax\(min\((300px, 100%|100%, 300px)\), 1fr\)/.test(t));
    const wide = text.findIndex(t => /@media \(min-width: 2400px\)[^]*\.overview-grid \{[^}]*minmax\(360px, 1fr\)/.test(t));
    expect(base).toBeGreaterThan(-1);
    expect(wide).toBeGreaterThan(base);
  });

  it('Kartentitel: 1 rem, halbfett — schlägt Materials title-large in der Karte', () => {
    const host = document.createElement('div');
    host.innerHTML = '<div class="mat-mdc-card"><div class="mat-mdc-card-title overview-card-title">T</div></div>';
    document.body.appendChild(host);
    try {
      const cs = getComputedStyle(host.querySelector('.overview-card-title')!);
      const rootPx = parseFloat(getComputedStyle(document.documentElement).fontSize);
      expect(parseFloat(cs.fontSize)).toBeCloseTo(rootPx, 0);
      expect(cs.fontWeight).toBe('600');
    } finally { host.remove(); }
  });
});
