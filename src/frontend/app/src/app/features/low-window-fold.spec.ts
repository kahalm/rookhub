import { ClubSummaryLinkComponent } from './games/summary/club-summary-link.component';
import { GameEditComponent } from './games/game-edit.component';
import { Type } from '@angular/core';
import { GamesListComponent } from './games/games-list.component';
import { MasterGamesComponent } from './master-games/master-games.component';
import { SharedGameComponent } from './games/shared-game.component';
import { GameRecapComponent } from './games/game-recap.component';
import { WorksheetListComponent } from './worksheets/worksheet-list.component';
import { WorksheetDetailComponent } from './worksheets/worksheet-detail.component';
import { EbookListComponent } from './ebooks/ebook-list.component';
import { GuessListComponent } from './guess/guess-list.component';
import { ReconstructListComponent } from './reconstruct/reconstruct-list.component';
import { ReprocessBannerComponent } from '../shared/reprocess-banner/reprocess-banner.component';
import { FriendsComponent } from './friends/friends.component';
import { GuessLichessSearchComponent } from './guess/guess-lichess-search.component';
import { RepertoireListComponent } from './repertoire/repertoire-list.component';
import { CourseListComponent } from './courses/course-list.component';
import { CourseDetailComponent } from './courses/course-detail.component';
import { FlashcardsComponent } from './courses/flashcards/flashcards.component';
import { NavbarComponent } from '../shell/navbar.component';
import { RepertoireDetailComponent } from './repertoire/repertoire-detail.component';
import { RepertoirePlansComponent } from './repertoire/plans/repertoire-plans.component';

/**
 * 0.808.x · Boox 200 % Falz (DESIGN 4.6 „Niedrige Fenster“): Boox Tab X C mit UI-Größe 200 % rechnet 480 × 640 CSS-px —
 * der Vorlauf lag auf diesen Seiten bei 42–54 %, die Lernkarte ragte unter die Falz. Eine globale Regel (styles.scss)
 * und je Seite eine Abfrage `(max-width: 768px) and (max-height: 720px)`. Gelesen werden die KOMPILIERTEN Stile.
 */
const LOW = '(max-width: 768px) and (max-height: 720px)';

function css(cmp: Type<unknown>): string {
  return ((cmp as unknown as { ɵcmp: { styles: string[] } }).ɵcmp.styles).join('\n')
    .replace(/%NS%/g, '').replace(/\[_ngcontent-%COMP%\]/g, '').replace(/\s+/g, ' ');
}

/** Anfänge aller Blöcke, die im niedrigen Fenster gelten: die Abfrage allein oder als Teil einer Liste („Handy, niedriges Fenster“). */
function lowStarts(all: string): number[] {
  return Array.from(all.matchAll(/@media ([^{]+)\{/g)).filter(m => m[1].split(',').some(c => c.trim() === LOW)).map(m => m.index);
}

/** Inhalt aller Blöcke der Niedrig-Abfrage, in Reihenfolge. */
function lowBlocks(cmp: Type<unknown>): string {
  const all = css(cmp);
  return lowStarts(all).map(at => {
    const open = all.indexOf('{', at);
    let depth = 1, i = open + 1;
    for (; i < all.length && depth > 0; i++) depth += all[i] === '{' ? 1 : all[i] === '}' ? -1 : 0;
    return all.slice(open + 1, i - 1);
  }).join(' ');
}

/** Die Niedrig-Regel steht NACH der Grundregel desselben Selektors (gleiche Spezifität — die spätere gewinnt). */
function lowAfterBase(cmp: Type<unknown>, selector: string): boolean {
  const all = css(cmp);
  const base = all.indexOf(`${selector} {`);
  return base >= 0 && Math.max(...lowStarts(all)) > base;
}

describe('Niedrige Fenster (Boox 200 %): gemeinsame Regel in styles.scss', () => {
  function lowRuleText(): string {
    const out: string[] = [];
    for (const sheet of Array.from(document.styleSheets)) {
      let rules: CSSRuleList;
      try { rules = sheet.cssRules; } catch { continue; }
      for (const r of Array.from(rules)) {
        if (r instanceof CSSMediaRule && /max-width: 768px\) and \(max-height: 720px/.test(r.conditionText)
            && r.cssText.includes('app-navbar')) out.push(r.cssText);
      }
    }
    return out.join('\n').replace(/\s+/g, ' ');
  }

  it('App-Kopf 48 px, Suchfelder 44 px, Reiter 40 px, h1 1,5 rem, h2 1,125 rem — nur hinter app-navbar/trn-navbar', () => {
    const t = lowRuleText();
    expect(t).withContext('Regel geladen').not.toBe('');
    expect(t).toMatch(/:is\(app-navbar, ?trn-navbar\) mat-toolbar \{[^}]*--mat-toolbar-mobile-height: 48px/);
    expect(t).toMatch(/:is\(app-navbar, ?trn-navbar\) ~ main \{[^}]*--mat-form-field-container-height: 44px/);
    expect(t).toMatch(/~ main \{[^}]*--mat-tab-container-height: 40px/);
    expect(t).toMatch(/~ main h1 \{[^}]*font-size: 1\.5rem/);
    expect(t).toMatch(/~ main h2 \{[^}]*font-size: 1\.125rem/);
  });

  it('wirkt nur im niedrigen, schmalen Fenster — Handy hochkant 390 × 844 und Laptop bleiben unberührt', () => {
    const t = lowRuleText();
    const cond = /@media ([^{]+)\{/.exec(t)![1].trim();
    // Die Bedingung selbst gegen die Prüfansichten: nur 480 × 640 (Boox 200 %) und 375 × 667 (kleines Handy) passen.
    const fits = (w: number, h: number) => w <= 768 && h <= 720;
    expect(cond).toContain('max-width: 768px');
    expect(cond).toContain('max-height: 720px');
    expect(fits(480, 640)).toBeTrue();
    expect(fits(390, 844)).toBeFalse();
    expect(fits(1366, 768)).toBeFalse();
    expect(fits(820, 1180)).toBeFalse();
  });

  it('wirkt: unter einem app-navbar-Geschwister bekommt h1 in einem 480 × 640-Fenster 24 px (iframe)', async () => {
    const frame = document.createElement('iframe');
    frame.style.cssText = 'width:480px;height:640px;border:0;position:absolute;left:-9999px';
    document.body.appendChild(frame);
    try {
      const doc = frame.contentDocument!;
      const rule = lowRuleText();
      doc.open();
      doc.write(`<!doctype html><style>${rule}</style><app-navbar></app-navbar><main><h1>Titel</h1></main>`
        + '<div class="other"><h1>Anders</h1></div>');
      doc.close();
      await new Promise(r => setTimeout(r, 0));
      const [inMain, outside] = Array.from(doc.querySelectorAll('h1')) as HTMLElement[];
      expect(frame.contentWindow!.getComputedStyle(inMain).fontSize).toBe('24px');
      expect(frame.contentWindow!.getComputedStyle(outside).fontSize).toBe('32px');
      frame.style.height = '900px';
      await new Promise(r => setTimeout(r, 50));
      expect(frame.contentWindow!.getComputedStyle(inMain).fontSize).withContext('900 px hoch: keine Wirkung').toBe('32px');
    } finally {
      frame.remove();
    }
  });
});

describe('Niedrige Fenster (Boox 200 %): Seiten', () => {
  it('Gespeicherte Partien: oben 8 px, Hinweis und Leiste knapper (d13)', () => {
    const b = lowBlocks(GamesListComponent);
    expect(b).toMatch(/\.games-page \{ ?padding-top: 8px/);
    expect(b).toMatch(/\.hint \{ ?margin-bottom: 8px/);
    // Die Leiste teilen sich die Listen-Seiten (_row-list.scss).
    const shared = Array.from(document.styleSheets).flatMap(s => { try { return Array.from(s.cssRules); } catch { return []; } })
      .filter(r => r instanceof CSSMediaRule && /max-height: 720px/.test(r.conditionText)).map(r => r.cssText.replace(/\s+/g, ' ')).join(' ');
    expect(shared).toMatch(/\.row-bar \{ ?gap: 4px 8px; margin: 6px 0/);
    expect(lowAfterBase(GamesListComponent, '.hint')).toBeTrue();
  });

  // Erklärsatz im ⓘ am Titel gilt seit d13 auf jeder Breite (games-list.component.spec.ts).
  it('d5-rk-games-erster-blick-vorlauf: Engine-Zeile knapper', () => {
    const b = lowBlocks(GamesListComponent);
    expect(b).toMatch(/\.no-engine \{ ?margin: 4px 0; font-size: 0?\.8125rem/);
    expect(lowAfterBase(GamesListComponent, '.no-engine')).toBeTrue();
  });

  it('d13-rk-meisterpartien-filter-vorlauf: oben 8 px, Einleitungssatz im ? am Titel', () => {
    const b = lowBlocks(MasterGamesComponent);
    expect(b).toMatch(/\.mg-page \{ ?padding-top: 8px/);
    expect(b).toMatch(/\.intro \{ ?display: none/);
    expect(b).toMatch(/\.title-hint \{ ?display: inline-flex/);
    expect(lowAfterBase(MasterGamesComponent, '.intro')).toBeTrue();
  });

  it('d12-rk-partie-boox-zusammenfassung-vorlauf-boox: Zusammenfassungs-Status nur Sanduhr + Uhr + ⓘ, Text sichtbar verborgen', () => {
    const b = lowBlocks(ClubSummaryLinkComponent);
    expect(b).toMatch(/\.summary-wait\.short \.wait-label \{ ?position: absolute; width: 1px; height: 1px;/);
    expect(b).toMatch(/\.wait-info\.low-only \{ ?display: inline-flex/);
    expect(lowAfterBase(ClubSummaryLinkComponent, '.wait-info.low-only')).toBeTrue();
  });

  it('d15-rk-korrektur-vorlauf-niedriges-fenster: Partie korrigieren mit 4 px vor dem Brett', () => {
    const b = lowBlocks(GameEditComponent);
    expect(b).toMatch(/\.edit-page \{ ?padding-top: 4px/);
    expect(b).toMatch(/\.header \{ ?margin-bottom: 4px/);
    expect(b).toMatch(/\.headers \{ ?margin-bottom: 4px/);
    for (const s of ['.edit-page', '.header', '.headers']) expect(lowAfterBase(GameEditComponent, s)).toBeTrue();
  });

  it('Partieseite: Kopf 8 px Polster, „Kurz erzählt“ 0,875 rem mit 6 px Polster', () => {
    expect(lowBlocks(SharedGameComponent)).toMatch(/\.header \{ ?padding-block: 8px/);
    expect(lowAfterBase(SharedGameComponent, '.header')).toBeTrue();
    const r = lowBlocks(GameRecapComponent);
    expect(r).toMatch(/\.recap \{[^}]*padding-block: 6px[^}]*font-size: 0\.875rem/);
  });

  it('Aufgabenblätter: Zwischenablage und Abschnittstitel mit 8 px Abstand', () => {
    const b = lowBlocks(WorksheetListComponent);
    expect(b).toMatch(/\.wl-page \{ ?padding-top: 8px/);
    expect(b).toMatch(/\.wl-clip \{ ?margin-bottom: 0\.5rem/);
    expect(b).toMatch(/\.wl-section-title \{ ?margin: 0\.5rem 0 0\.375rem/);
    expect(lowAfterBase(WorksheetListComponent, '.wl-section-title')).toBeTrue();
  });

  it('Aufgabenblatt: Drucken und Link kopieren als Symbolknöpfe (Beschriftung aus), oben 8 px', () => {
    const b = lowBlocks(WorksheetDetailComponent);
    expect(b).toMatch(/\.wd-btn-label \{ ?display: none/);
    expect(b).toMatch(/\.wd-print, \.wd-copy \{ ?min-width: 44px/);
    expect(b).toMatch(/\.wd-page \{ ?padding-top: 8px/);
  });

  it('E-Books: Anmelde-Banner 0,875 rem, oben 8 px', () => {
    const b = lowBlocks(EbookListComponent);
    expect(b).toMatch(/\.eb-page \{ ?padding-top: 0\.5rem/);
    expect(b).toMatch(/\.eb-anon \{[^}]*font-size: 0\.875rem/);
  });

  it('Punktepartie: Abstände in Kopf, Weiterspielen und Reitern 0–6 px', () => {
    const b = lowBlocks(GuessListComponent);
    expect(b).toMatch(/\.gl-container \{ ?margin-top: 4px/);
    expect(b).toMatch(/\.run \{ ?margin-bottom: 4px/);
    expect(b).toMatch(/\.mat-mdc-tab-body-content \{ ?padding-top: 0/);
    expect(lowAfterBase(GuessListComponent, '.run')).toBeTrue();
  });

  it('Rekonstruktion: Einleitung ohne Absatzränder, Anlege-Karte 8 px', () => {
    const b = lowBlocks(ReconstructListComponent);
    expect(b).toMatch(/\.header \.muted \{ ?margin: 0\.25rem 0 0/);
    expect(b).toMatch(/\.new-card \{ ?margin: 0\.5rem 0/);
  });

  it('Kurse und Repertoires: oben 8 statt 16 px (Kopf/Abschnittskopf knapper in src/_overview.scss)', () => {
    expect(lowBlocks(CourseListComponent)).toMatch(/\.courses-container \{ ?padding-top: 8px/);
    expect(lowBlocks(RepertoireListComponent)).toMatch(/\.repertoire-container \{ ?padding-top: 8px/);
    expect(lowAfterBase(CourseListComponent, '.courses-container')).toBeTrue();
    expect(lowAfterBase(RepertoireListComponent, '.repertoire-container')).toBeTrue();
  });

  it('Aktualisieren-Banner: Knopf als 44-px-Symbolknopf in der Satzzeile, Text nur für Vorleser', () => {
    const b = lowBlocks(ReprocessBannerComponent);
    expect(b).toMatch(/\.rb-lead \{ ?flex: 1 1 0/);
    expect(b).toMatch(/\.rb-btn \{ ?min-width: 44px; width: 44px; min-height: 44px; height: 44px/);
    expect(b).toMatch(/\.rb-btn-label \{ ?position: absolute; width: 1px; height: 1px/);
    expect(lowAfterBase(ReprocessBannerComponent, '.reprocess-banner')).toBeTrue();
    expect(css(ReprocessBannerComponent).lastIndexOf(LOW)).toBeGreaterThan(css(ReprocessBannerComponent).indexOf('.rb-btn { order: 3'));
  });

  it('Freunde und Punktepartie: Abstände vor der Liste 0–8 px', () => {
    const f = lowBlocks(FriendsComponent);
    expect(f).toMatch(/\.friends-container \{ ?padding-top: 8px/);
    expect(f).toMatch(/\.friends-container > h1 \{ ?margin-bottom: 8px/);
    expect(css(FriendsComponent).lastIndexOf(LOW)).toBeGreaterThan(css(FriendsComponent).indexOf('@media (max-width: 768px) {'));
    expect(lowBlocks(GuessLichessSearchComponent)).toMatch(/\.lichess-search \{ ?margin-top: 0/);
    expect(lowAfterBase(GuessLichessSearchComponent, '.lichess-search')).toBeTrue();
  });

  it('Kursseite: „Zurück“ als ← vor dem Titel (Beschriftung aus), Titel 1,125 rem', () => {
    const b = lowBlocks(CourseDetailComponent);
    expect(b).toMatch(/\.back-label \{ ?display: none/);
    expect(b).toMatch(/\.topbar \{ ?flex-wrap: nowrap/);
    expect(b).toMatch(/\.page-title \{[^}]*font-size: 1\.125rem/);
  });

  it('Lernkarten: Karte richtet sich nach der Fensterhöhe (passt ganz über die Falz)', () => {
    const b = lowBlocks(FlashcardsComponent);
    // Sass verkürzt `calc()` innerhalb von `min()` — beide Schreibweisen sind gleichwertig.
    expect(b).toMatch(/\.fc-study-card, \.fc-fs-btn \{ ?width: min\(92vw, (calc\()?100vh - 230px\)/);
    expect(b).toMatch(/\.fc-flip-face \{ ?min-height: min\(92vw, (calc\()?100vh - 230px\)/);
  });

  it('Pläne: Seitenrand, Leiste und Zählerzeile knapp, Regler und Ankreuzfeld hinter dem Knopf', () => {
    const b = lowBlocks(RepertoirePlansComponent);
    expect(b).toMatch(/\.plans \{ ?padding-top: 0/);
    // 16 px über der Leiste: die Feldbeschriftung ragt rund 7 px über ihren Rahmen, so bleiben 8 px sichtbar (d15-Nachprüfung).
    expect(b).toMatch(/\.bar \{ ?margin-top: 16px; row-gap: 4px/);
    expect(b).toMatch(/\.facts \{[^}]*margin: 4px 0 8px/);
    expect(b).toMatch(/\.wide-tools \{ ?display: none/);
    expect(b).toMatch(/\.fold \{ ?display: inline-flex;[^}]*min-height: 40px/);
    for (const s of ['.facts', '.wide-tools', '.fold, .low-tools']) expect(lowAfterBase(RepertoirePlansComponent, s)).withContext(s).toBeTrue();
  });

  it('App-Kopf: Abzeichen an Glocke/Post rutschen in die 48-px-Leiste (nicht über den Fensterrand)', () => {
    expect(lowBlocks(NavbarComponent)).toMatch(/\.mat-badge-content \{ ?top: 4px; ?bottom: auto; ?margin-top: 0/);
  });
});

// d4-rk-repertoire-brett-winzig: das Repertoire-Brett (Baum/Lochfinder/Schwarz) war bei 480 × 640 nur ≈ 160 px groß —
// `100vh − 480px` ohne Untergrenze.
describe('Niedrige Fenster (Boox 200 %): Repertoire-Brett', () => {
  it('480 × 640 (iframe): Brett mindestens 300 px breit, ≈ Fensterhöhe − 300 px', async () => {
    const frame = document.createElement('iframe');
    frame.style.cssText = 'width:480px;height:640px;border:0;position:absolute;left:-9999px';
    document.body.appendChild(frame);
    try {
      const doc = frame.contentDocument!;
      doc.open();
      doc.write(`<!doctype html><style>${css(RepertoireDetailComponent)}</style>`
        + '<div class="viewer-layout"><div class="board-section"></div></div>');
      doc.close();
      await new Promise(r => setTimeout(r, 0));
      const board = doc.querySelector('.board-section') as HTMLElement;
      const w = board.getBoundingClientRect().width;
      expect(w).toBeGreaterThanOrEqual(300);
      expect(w).toBeCloseTo(340, -1);
    } finally {
      frame.remove();
    }
  });
});
