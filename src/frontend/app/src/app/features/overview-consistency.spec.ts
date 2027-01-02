import { Component, Type } from '@angular/core';
import { RepertoireListComponent } from './repertoire/repertoire-list.component';
import { CourseListComponent } from './courses/course-list.component';
import { CourseCardComponent } from './courses/course-card.component';
import { ReprocessBannerComponent } from '../shared/reprocess-banner/reprocess-banner.component';
import { TestBed } from '@angular/core/testing';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { provideTranslateService } from '@ngx-translate/core';
import { HelpHintComponent } from '../shared/help-hint/help-hint.component';
import { inFrame } from '../testing/phone-frame';
import { StaleBadgeComponent } from '../shared/reprocess-banner/stale-badge.component';

/**
 * Gleichartige Übersichten (DESIGN 8, „Gleichartige Übersichten“, 30.11.2026): /repertoires und /courses tragen
 * DASSELBE Aktualisieren-Banner (samt „Update läuft – noch N von M“) und DIESELBE (!)-Markierung an der Karte — keine
 * Kopie, kein Eigenbau. Gemeldet, nachdem Banner und Karten-Symbole der Kurse anders aussahen als bei den Repertoires.
 * Eine neue gleichartige Übersicht kommt hier mit in die Liste.
 * Seit #71 zeigt /repertoires Zeilen (_row-list.scss) statt Karten: gemeinsam bleiben Kopf, Banner und (!)-Markierung.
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
    ['Kurs-Karte', '/base/src/app/features/courses/course-card.component.ts'],
  ];
  const read = async (url: string) => {
    const r = await fetch(url);
    expect(r.ok).withContext(url).toBeTrue();
    return r.text();
  };
  const template = (src: string) => src.slice(src.indexOf('template: `'), src.indexOf('styles: ['));

  it('Kurse: Kopf .overview-head mit Suche IM Kopf, danach das Banner, dann die Liste', async () => {
    const t = template(await read('/base/src/app/features/courses/course-list.component.ts'));
    const order = ['overview-head', 'class="list-search"', '<app-reprocess-banner', 'overview-grid'].map(x => t.indexOf(x));
    expect(order[0]).toBeGreaterThan(-1);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(t.split('class="list-search"').length - 1).withContext('genau ein Suchfeld').toBe(1);
  });

  // DESIGN 5.3 „Listen-Seiten“ (#71).
  it('Listen-Seiten: Reiter, darunter Suche in der Leiste, dann Zeilen, die ganz klickbar sind', async () => {
    for (const url of ['repertoire/repertoire-list.component.ts', 'games/games-list.component.ts']) {
      const t = template(await read('/base/src/app/features/' + url));
      const order = ['row-tabs', 'row-bar', 'list-search', 'row-item row-head', 'row-item rh-tile', 'rh-tile-target', 'row-action'].map(x => t.indexOf(x));
      expect(order[0]).withContext(url).toBeGreaterThan(-1);
      expect(order).withContext(url).toEqual([...order].sort((a, b) => a - b));
    }
    // Die Linien-Seite verteilt dieselben Bausteine auf Kopf, Seite und Liste.
    for (const [url, ...parts] of [['repertoire-detail-head', 'row-tabs', 'tab-count'], ['repertoire-detail', 'app-repertoire-detail-head', 'row-bar', 'list-search', 'app-repertoire-lines'],
      ['repertoire-lines', 'row-item rh-tile', 'rh-tile-target', 'row-title', 'row-meta', 'row-action']]) {
      const t = template(await read(`/base/src/app/features/repertoire/${url}.component.ts`));
      const order = parts.map(x => t.indexOf(x));
      expect(order[0]).withContext(url).toBeGreaterThan(-1);
      expect(order).withContext(url).toEqual([...order].sort((a, b) => a - b));
    }
  });

  for (const [name, url] of sources) {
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

  for (const [name, url] of sources) {
    it(`${name}: Container beginnt 16 px unter der Kopfleiste, Titel und Abschnittskopf ohne eigene Maße`, async () => {
      const src = await read(url);
      const css = src.slice(src.indexOf('styles: ['));
      expect(css).toMatch(/\.(courses|repertoire)-container \{[^}]*padding: 16px;/);
      expect(css).toMatch(/\.(courses|repertoire)-container \{[^}]*margin: 0 auto;/);
      expect(css).toMatch(/\.(courses|repertoire)-container \{ padding-top: 8px; \}/);
      expect(css).not.toMatch(/\bh[12] \{/);
      const t = template(src);
      expect(t).toContain('class="overview-section-head"');
      expect(t).not.toContain('section-hint');
    });
  }

  for (const [name, url] of cardSources) {
    it(`${name}: Unterzeile und Hauptaktion über die gemeinsamen Klassen, Kartensymbole ohne eigene Größe`, async () => {
      const src = await read(url);
      const t = template(src);
      expect(t).toMatch(/class="[^"]*\boverview-card-meta\b/);
      expect(t).toMatch(/mat-flat-button color="primary" class="[^"]*\boverview-card-primary\b/);
      const css = src.slice(src.indexOf('styles: ['));
      expect(css).not.toMatch(/\.(util-actions|rep-actions|offline-toggle)[^{]*(mat-icon|icon-button)[^{]*\{/);
      expect(css).not.toMatch(/\.offline-toggle \{[^}]*(width|height|font-size)/);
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

  it('Unterzeile der Karte: 0,8 rem und leiser als der Titel; Hauptaktion 32 px hoch', () => {
    const host = document.createElement('div');
    host.innerHTML = '<div class="mat-mdc-card"><div class="overview-card-title">T</div>'
      + '<div class="mat-mdc-card-subtitle overview-card-meta">1 Datei</div>'
      + '<a class="mat-mdc-unelevated-button overview-card-primary" style="display:inline-flex">Öffnen</a></div>';
    document.body.appendChild(host);
    try {
      const rootPx = parseFloat(getComputedStyle(document.documentElement).fontSize);
      const meta = getComputedStyle(host.querySelector('.overview-card-meta')!);
      expect(parseFloat(meta.fontSize)).toBeCloseTo(rootPx * 0.8, 0);
      expect(meta.fontWeight).toBe('400');
      expect(meta.color).not.toBe(getComputedStyle(host.querySelector('.overview-card-title')!).color);
      expect(getComputedStyle(host.querySelector('.overview-card-primary')!).height).toBe('32px');
    } finally { host.remove(); }
  });

  it('d14: Abzeichen der Karten über .overview-card-chip, ohne eigene Farben', async () => {
    for (const [name, url] of cardSources) {
      const src = await read(url);
      expect(template(src)).withContext(name).toContain('overview-card-chip');
      expect(src).withContext(name).not.toMatch(/\.(theme|kind)-chip[^{]*\{[^}]*(background|(?<!-)color)/);
    }
  });

  it('d14: Kartenknopf mit Symbol — links so viel Luft wie rechts (Symbol klebte am Rand)', () => {
    @Component({ imports: [MatButtonModule, MatIconModule], template: `<div class="mat-mdc-card">
      <button mat-flat-button class="overview-card-primary"><mat-icon>x</mat-icon>Öffnen</button>
      <button mat-stroked-button class="overview-card-primary"><mat-icon>x</mat-icon>Öffnen</button></div>` })
    class HostComponent {}
    const el = TestBed.createComponent(HostComponent).nativeElement as HTMLElement;
    for (const b of Array.from(el.querySelectorAll('button'))) {
      const icon = b.querySelector('mat-icon')!.getBoundingClientRect(), label = b.querySelector('.mdc-button__label')!.getBoundingClientRect();
      const box = b.getBoundingClientRect();
      expect(icon.left - box.left).toBeGreaterThanOrEqual(8);
      expect(Math.abs((icon.left - box.left) - (box.right - label.right))).toBeLessThanOrEqual(2);
    }
  });

  it('Titel am Handy 1,6 rem, im niedrigen Fenster 1,5 rem — für beide Seiten aus .overview-head', () => {
    const text = globalRules().map(r => r.cssText.replace(/\s+/g, ' '));
    const phone = text.findIndex(t => /@media \(max-width: 599\.98px\).*\.overview-head h1 \{[^}]*font-size: 1\.6rem/.test(t));
    const low = text.findIndex(t => /@media \(max-width: 768px\) and \(max-height: 720px\).*\.overview-head h1 \{[^}]*font-size: 1\.5rem/.test(t));
    expect(phone).toBeGreaterThan(-1);
    expect(low).withContext('hinter der Handy-Regel').toBeGreaterThan(phone);
  });

  // d15: Übersichten mit eigenem Kopf teilen Titelgröße und „kein Symbol vor dem Titel“ über .overview-title.
  for (const [name, url, cssUrl] of [
    ['Aufgabenblätter', 'worksheets/worksheet-list.component.html', 'worksheets/worksheet-list.component.scss'],
    ['E-Books', 'ebooks/ebook-list.component.html', 'ebooks/ebook-list.component.scss'],
    ['Partien', 'games/games-list.component.ts', 'games/games-list.component.ts'],
    ['Trainerstunden', 'training-videos/training-videos-list.component.ts', 'training-videos/training-videos-list.component.ts'],
  ]) {
    it(`d15 ${name}: h1.overview-title ohne eigene Schriftgröße und ohne Symbol davor`, async () => {
      expect(await read('/base/src/app/features/' + url)).toMatch(/<h1 class="overview-title">\{\{/);
      expect(await read('/base/src/app/features/' + cssUrl)).not.toMatch(/\bh1 \{[^}]*font-size/);
    });
  }

  // d15: Die Hilfe des Seitenkopfs trägt auf diesen sechs Seiten (DESIGN 8.1) das ⓘ, nie das Standard-?.
  for (const [name, url, keys] of [
    ['Repertoires', 'repertoire/repertoire-list.component.ts', ['repertoire.list.sectionReviewHint', 'repertoire.list.sectionSharedWithMeHint']],
    ['Kurse', 'courses/course-list.component.ts', ['courses.intro']],
    ['Partien', 'games/games-list.component.ts', ['games.hint']],
    ['Aufgabenblätter', 'worksheets/worksheet-list.component.html', ['worksheets.list.hint', 'worksheets.list.hintMore']],
    ['E-Books', 'ebooks/ebook-list.component.html', ['ebooks.intro', 'ebooks.introMore']],
    ['Trainerstunden', 'training-videos/training-videos-list.component.ts', ['trainingVideos.intro']],
  ] as [string, string, string[]][]) {
    it(`d15 ${name}: Hilfe im Seitenkopf mit icon="info_outline"`, async () => {
      const hints = (await read('/base/src/app/features/' + url)).match(/<app-help-hint\b[^>]*>/g) ?? [];
      for (const key of keys) {
        const own = hints.filter(h => h.includes(`'${key}'`));
        expect(own.length).withContext(key).toBeGreaterThan(0);
        for (const h of own) expect(h).withContext(key).toContain('icon="info_outline"');
      }
    });
  }

  // d15: Erklärsatz der Übersicht nur im Symbol am Titel (DESIGN 5.1), nie als Zeile darunter. Die leere Partienliste zeigt ihn.
  for (const [name, url, key] of [
    ['Kurse', 'courses/course-list.component.ts', 'courses.intro'],
    ['Aufgabenblätter', 'worksheets/worksheet-list.component.html', 'worksheets.list.hint'],
    ['E-Books', 'ebooks/ebook-list.component.html', 'ebooks.intro'],
    ['Trainerstunden', 'training-videos/training-videos-list.component.ts', 'trainingVideos.intro'],
  ]) {
    it(`d15 ${name}: Erklärsatz nur im Hilfesymbol, nicht sichtbar`, async () => {
      const src = await read('/base/src/app/features/' + url);
      expect(src).toContain(`'${key}'`);
      expect(src.replace(/<app-help-hint\b[^>]*>/g, '')).not.toContain(`'${key}'`);
    });
  }

  it('d15: h1.overview-title am Handy 1,6 rem, im niedrigen Fenster 1,5 rem', () => {
    const h1 = document.createElement('h1');
    h1.className = 'overview-title';
    const size = (w: number, h: number) => inFrame(h1, w, e => parseFloat(e.ownerDocument.defaultView!.getComputedStyle(e).fontSize), h);
    expect(size(390, 844)).toBeCloseTo(25.6, 1);
    expect(size(480, 640)).toBeCloseTo(24, 1);
    expect(size(1200, 844)).toBeCloseTo(32, 1);
  });

  it('d16: ⓘ am Titel überall im selben Abstand und auf Höhe der Schriftmitte', () => {
    @Component({ imports: [HelpHintComponent], template: `
      <div class="overview-head"><div class="title-row"><h1><span class="t">Kurse</span></h1><app-help-hint icon="info_outline" text="x" /></div></div>
      <h1 class="overview-title"><span class="t">Partien</span><span class="rh-nowrap">&nbsp;<app-help-hint icon="info_outline" text="x" /></span></h1>` })
    class HostComponent {}
    TestBed.configureTestingModule({ providers: [provideTranslateService({ fallbackLang: 'en' })] });
    const fixture = TestBed.createComponent(HostComponent);
    fixture.detectChanges();
    for (const [w, h] of [[1200, 844], [390, 844], [480, 640]]) {
      inFrame(fixture.nativeElement as HTMLElement, w, root => {
        const [a, b] = Array.from(root.querySelectorAll('app-help-hint')).map((hint, i) => {
          const text = root.querySelectorAll('.t')[i].getBoundingClientRect(), box = hint.getBoundingClientRect();
          return { gap: box.left - text.right, mid: (box.top + box.bottom - text.top - text.bottom) / 2 };
        });
        expect(Math.abs(a.gap - b.gap)).withContext(w + ' px Abstand').toBeLessThanOrEqual(1);
        expect(Math.abs(a.mid - b.mid)).withContext(w + ' px Höhe').toBeLessThanOrEqual(1);
      }, h);
    }
  });

  it('d16: Partien und E-Books halten das ⓘ beim letzten Wort des Titels', async () => {
    for (const url of ['games/games-list.component.ts', 'ebooks/ebook-list.component.html'])
      expect(await read('/base/src/app/features/' + url)).withContext(url).toMatch(/<h1 class="overview-title">[^\n]*<span class="rh-nowrap">&nbsp;<app-help-hint/);
  });

  it('d15: leere Knopfgruppe im Kopf hält keinen Abstand (Offline-Liste), mit Knopf ist sie da', () => {
    const host = document.createElement('div');
    host.innerHTML = '<div class="overview-head"><div class="header-actions"><!----></div></div><div class="overview-head"><div class="header-actions"><button>x</button></div></div>';
    document.body.appendChild(host);
    try {
      expect(Array.from(host.querySelectorAll('.header-actions')).map(e => getComputedStyle(e).display)).toEqual(['none', 'flex']);
    } finally { host.remove(); }
  });
});
