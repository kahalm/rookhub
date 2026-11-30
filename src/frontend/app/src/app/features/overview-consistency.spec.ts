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
